import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import type { TurnEvent, TurnNode } from '../shared/types.ts';

// Files an agent changes with a shell command (sed -i, a heredoc, a script) instead of its edit
// tools. The chat shows edits as code windows; without this a shell edit is just a command line.
// Before each command we note the project's uncommitted files; after it, every file that changed
// becomes a small before/after pair, like an Edit call's, kept on the command's tool event.

type Snap = Map<string, string | null>;
export type ShellEdit = NonNullable<Extract<TurnEvent, { t: 'tool' }>['files']>[number];

const MAX_FILE = 256 * 1024;
const MAX_FILES = 8;
const MAX_LINES = 300;
const CONTEXT = 3;

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });

/** Uncommitted files, tracked or new, relative to the repo's top. */
function dirty(cwd: string): string[] {
  const out = git(cwd, 'status', '--porcelain', '-z', '--untracked-files=all').split('\0');
  const files: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const e = out[i];
    if (e.length < 4) continue;
    files.push(e.slice(3));
    if (e[0] === 'R' || e[0] === 'C') i++; // a rename names its old path next
  }
  return files.slice(0, 400);
}

function read(file: string): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_FILE) return null;
    const s = fs.readFileSync(file, 'utf8');
    return s.includes('\0') ? null : s;
  } catch {
    return null;
  }
}

/** The repo's top and its uncommitted files' contents, before a command. Null outside a git repo. */
export function snapshot(cwd: string): { top: string; files: Snap } | null {
  try {
    const top = git(cwd, 'rev-parse', '--show-toplevel').trim();
    const files: Snap = new Map();
    for (const f of dirty(top)) files.set(f, read(path.join(top, f)));
    return { top, files };
  } catch {
    return null;
  }
}

/** A changed file as the smallest before/after pair, with a few lines either side. */
function pair(before: string, after: string): { before: string; after: string } | null {
  const a = before.split('\n');
  const b = after.split('\n');
  let h = 0;
  while (h < a.length && h < b.length && a[h] === b[h]) h++;
  let t = 0;
  while (t < a.length - h && t < b.length - h && a[a.length - 1 - t] === b[b.length - 1 - t]) t++;
  const from = Math.max(0, h - CONTEXT);
  const aEnd = Math.min(a.length, a.length - t + CONTEXT);
  const bEnd = Math.min(b.length, b.length - t + CONTEXT);
  if (aEnd - from > MAX_LINES || bEnd - from > MAX_LINES) return null;
  return { before: a.slice(from, aEnd).join('\n'), after: b.slice(from, bEnd).join('\n') };
}

/** What a command changed, against the snapshot taken before it. */
export function changedSince(snap: { top: string; files: Snap }): ShellEdit[] {
  let now: string[];
  try {
    now = dirty(snap.top);
  } catch {
    return [];
  }
  const out: ShellEdit[] = [];
  for (const f of new Set([...now, ...snap.files.keys()])) {
    if (out.length >= MAX_FILES) break;
    const after = read(path.join(snap.top, f));
    if (after == null) continue; // gone, binary or too big
    let before: string | null;
    let isNew = false;
    if (snap.files.has(f)) before = snap.files.get(f)!;
    else {
      try {
        before = git(snap.top, 'show', `HEAD:${f}`);
      } catch {
        before = '';
        isNew = true;
      }
    }
    if (before == null || before === after) continue;
    if (isNew || !before) {
      const lines = after.split('\n');
      if (lines.length > MAX_LINES) continue;
      out.push({ path: path.join(snap.top, f), before: '', after, isNew: true });
      continue;
    }
    const p = pair(before, after);
    if (p) out.push({ path: path.join(snap.top, f), ...p, isNew: false });
  }
  return out;
}

/** Hooks that note the files around every shell command and keep what it changed on its event. */
export function shellEditHooks(node: TurnNode, cwd: string, changed: () => void): { pre: HookCallbackMatcher; post: HookCallbackMatcher } {
  const before = new Map<string, ReturnType<typeof snapshot>>();
  return {
    pre: {
      matcher: 'Bash',
      hooks: [
        async (input: any, id) => {
          const key = id ?? input?.tool_use_id;
          if (key) before.set(key, snapshot(cwd));
          return {};
        },
      ],
    },
    post: {
      matcher: 'Bash',
      hooks: [
        async (input: any, id) => {
          const key = id ?? input?.tool_use_id;
          const snap = key ? before.get(key) : null;
          if (key) before.delete(key);
          if (!snap) return {};
          const files = changedSince(snap);
          if (!files.length) return {};
          const ev = node.events.find((e) => e.t === 'tool' && e.id === key);
          if (ev && ev.t === 'tool') {
            ev.files = files;
            changed();
          }
          return {};
        },
      ],
    },
  };
}
