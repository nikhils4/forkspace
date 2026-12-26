// @file mentions: the folder's file list for the picker, and the note an agent gets for what was mentioned.
import fs from 'node:fs';
import path from 'node:path';
import { parseMentions, rankMentions, withFolders } from '../shared/mentions.ts';
import * as g from './git.ts';

/** Most paths sent to the box. A bigger folder is searched here instead, as you type. */
export const MENTION_CAP = 20000;
/** Most files read for a list, git or not. */
const READ_CAP = 300_000;
const TTL = 15_000;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.venv', 'venv', '__pycache__', 'target', '.turbo', '.cache']);

/** Without git: a walk that stops at the cap and never follows links. */
function walk(root: string, cap: number): string[] {
  const out: string[] = [];
  const stack = [''];
  while (stack.length && out.length < cap) {
    const rel = stack.pop()!;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(p);
      } else if (e.isFile()) out.push(p);
      if (out.length >= cap) break;
    }
  }
  return out;
}

async function load(cwd: string): Promise<string[]> {
  let files: string[];
  try {
    // Tracked plus untracked files that aren't ignored, in one go.
    const out = await g.git(cwd, '-c', 'core.quotepath=off', 'ls-files', '-z', '-co', '--exclude-standard');
    files = out.split('\0').filter(Boolean).slice(0, READ_CAP);
  } catch {
    files = walk(cwd, READ_CAP);
  }
  return withFolders([...new Set(files)].sort());
}

const cache = new Map<string, { at: number; list: Promise<string[]> }>();

/** Every file and folder in a folder, relative to it. Kept for a few seconds. */
export function mentionPaths(cwd: string): Promise<string[]> {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < TTL) return hit.list;
  const list = load(cwd);
  cache.set(cwd, { at: Date.now(), list });
  list.catch(() => cache.delete(cwd));
  return list;
}

export interface MentionList {
  paths: string[];
  /** More than were sent: ask again with `q` to search them all. */
  truncated: boolean;
}

/** For the picker: the list (up to the cap), or with `q` the best matches from all of it. */
export async function mentionList(cwd: string, q?: string): Promise<MentionList> {
  const all = await mentionPaths(cwd);
  if (q !== undefined) return { paths: rankMentions(all, q, 50), truncated: false };
  return { paths: all.slice(0, MENTION_CAP), truncated: all.length > MENTION_CAP };
}

/** A mentioned path, only if it is inside the folder (after links are followed). */
export function resolveMention(cwd: string, rel: string): { rel: string; abs: string; dir: boolean } | null {
  if (!rel || path.isAbsolute(rel) || rel.includes('\0')) return null;
  let root: string;
  try {
    root = fs.realpathSync(cwd);
  } catch {
    return null;
  }
  const abs = path.resolve(root, rel);
  if (abs === root || !abs.startsWith(root + path.sep)) return null;
  let real: string;
  try {
    real = fs.realpathSync(abs);
  } catch {
    return null;
  }
  if (real === root || !real.startsWith(root + path.sep)) return null;
  const dir = fs.statSync(real).isDirectory();
  const clean = path.relative(root, abs).split(path.sep).join('/');
  return { rel: dir ? `${clean}/` : clean, abs: real, dir };
}

/** Small text files go in whole, like Claude Code does; bigger ones only by path. */
const INLINE_MAX = 4000;
const INLINE_TOTAL = 12000;

/** What the agent is told about the files a message mentions. Empty when there are none. */
export function mentionNote(cwd: string, text: string): string {
  const found = parseMentions(text)
    .map((p) => resolveMention(cwd, p))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .filter((m, i, a) => a.findIndex((x) => x.rel === m.rel) === i);
  if (!found.length) return '';
  let budget = INLINE_TOTAL;
  const inline: string[] = [];
  for (const m of found) {
    if (m.dir) continue;
    try {
      const size = fs.statSync(m.abs).size;
      if (size > INLINE_MAX || size > budget) continue;
      const buf = fs.readFileSync(m.abs);
      if (buf.includes(0)) continue;
      budget -= size;
      inline.push(`<file path="${m.rel}">\n${buf.toString('utf8').replace(/\n$/, '')}\n</file>`);
    } catch {}
  }
  const list = found.map((m) => `- ${m.rel}${m.dir ? ' (folder)' : ''}`).join('\n');
  return `\n\n[Files the person pointed at, relative to ${cwd}:\n${list}${inline.length ? `\nThe small ones, as they are now:\n${inline.join('\n')}` : ''}]`;
}
