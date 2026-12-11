import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import type { TerminalInfo } from '../shared/types.ts';
import { request, runInTerminal, toast } from './store.ts';

// One shell per task for the Run buttons on commands. Run opens the terminal panel at the bottom and
// runs it in the task's own tab, which starts in the task's folder and stays open, so a `cd` in one
// command carries to the next. Fresh in the panel starts that tab over.
//
// Each command remembers that it ran: Running while it goes, then a green Ran (or a red Failed, from
// the shell's real exit code) that stays, so you don't run the same thing twice by accident. Running
// it again takes a second click. A button only counts runs made after its own step started, so when
// an agent asks for the same command again later, that later one reads Run, not Ran.
//
// Each button is its own: it's known by where it sits (the tool call's id, or the message and code
// block), not by its text. The same `npm install` three times, for three folders, are three buttons;
// running one shows Running on that one only.

type Shell = { run: (cmd: string, id?: string) => void; rootId: string };
const ShellCtx = createContext<Shell | null>(null);
/** When the step showing these commands started. Runs before it belong to an earlier ask. */
export const RunSince = createContext(0);
/** Where the code blocks below sit (a message), so each block's Run button has its own id. */
export const RunScope = createContext('');
export const useTaskRun = () => useContext(ShellCtx)?.run ?? null;

const SHELL_LANGS = new Set(['', 'sh', 'bash', 'zsh', 'shell', 'console', 'terminal', 'fish']);
/** Shell code blocks only. A block with no language counts when it reads like one short command. */
export function runnable(code: string, lang: string) {
  const l = lang.trim().toLowerCase();
  if (!SHELL_LANGS.has(l)) return false;
  if (l) return true;
  const lines = code.trim().split('\n');
  return lines.length <= 3 && /^\$?\s*(npm|npx|yarn|pnpm|bun|node|git|cd|ls|make|cargo|go|python3?|pip|uv|docker|curl|brew|deno|tsc|vite|pytest|bundle|rails|swift|xcodebuild|open|cat|mkdir|rm|cp|mv|chmod|export|source|\.\/)\b/.test(lines[0]);
}
/** Drop prompt marks ("$ npm test") and trailing output-only lines from a pasted session. */
export const clean = (cmd: string) => {
  const lines = cmd.replace(/\s+$/, '').split('\n');
  return lines.some((l) => /^\s*\$ /.test(l))
    ? lines
        .filter((l) => /^\s*\$ /.test(l))
        .map((l) => l.replace(/^\s*\$ /, ''))
        .join('\n')
    : lines.join('\n');
};

// ---- What ran: per task tag + command, kept in this browser so it survives a reload. ----
/** at: when the run started. code: the exit code, when the shell reported one. */
export type RunState = { state: 'running' | 'done' | 'failed'; at: number; code?: number };
const KEY = 'forkspace.ran';
const runs = new Map<string, RunState>();
try {
  for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, RunState>)) runs.set(k, v.state === 'running' ? { ...v, state: 'done' } : v);
} catch {}
const subs = new Set<() => void>();
let version = 0;
/** One button's runs: by its id when it has one, else by its text. */
const runKey = (tag: string, ident: string) => `${tag}\n${ident.trim()}`;
const identOf = (cmd: string, id?: string) => (id ? `@${id}` : cmd);
function save() {
  version++;
  subs.forEach((f) => f());
  try {
    // Keep the latest 300 so it never grows without end.
    const keep = [...runs.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, 300);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {}
}
// Sent commands we're waiting on. Done when the shell is back at its prompt: we saw something running
// and now nothing is, or nothing ever showed up (cd, export, a quick echo).
// With shell integration the terminal counts finished commands and keeps the last exit code: done is
// when that count goes up and the shell is idle again (checked twice for a several line command).
type Watch = { boardId: string; termId: string; tag: string; cmd: string; at: number; seen: boolean; before: number; marked: boolean; settle: number };
const watching = new Map<string, Watch>();
let timer: ReturnType<typeof setInterval> | null = null;
const short = (cmd: string) => {
  const one = cmd.split('\n')[0].trim();
  return one.length > 48 ? `${one.slice(0, 47)}…` : one;
};
function finish(k: string, w: Watch, ended = false, code?: number) {
  watching.delete(k);
  const r = runs.get(k);
  if (r?.state !== 'running') return;
  const failed = !!code;
  runs.set(k, { state: failed ? 'failed' : 'done', at: r.at, code });
  save();
  if (!ended) toast(failed ? `✕ ${short(w.cmd)} failed (exit ${code})` : `✓ Ran ${short(w.cmd)}`);
}
async function tick() {
  if (!watching.size) {
    if (timer) clearInterval(timer);
    timer = null;
    return;
  }
  const boards = new Set([...watching.values()].map((w) => w.boardId));
  for (const boardId of boards) {
    let list: TerminalInfo[];
    try {
      list = await request<TerminalInfo[]>({ type: 'termList', boardId });
    } catch {
      continue;
    }
    for (const [k, w] of watching) {
      if (w.boardId !== boardId) continue;
      const t = list.find((x) => x.id === w.termId);
      if (!t || t.exited !== undefined) {
        finish(k, w, true);
        continue;
      }
      if (t.busy) w.marked = true;
      if ((t.finished ?? 0) > w.before) {
        w.marked = true;
        if (t.busy || t.running) w.settle = 0;
        else if (!w.cmd.includes('\n') || ++w.settle >= 2) finish(k, w, false, t.lastExit);
      } else if (w.marked) continue;
      // No shell marks (integration off, or another shell): back at the prompt means done.
      else if (t.running) w.seen = true;
      else if (w.seen || Date.now() - w.at > 3200) finish(k, w);
    }
  }
}
/** Clicked: show Running right away, while the terminal opens. */
const beforeStart = new Map<string, RunState | undefined>();
function markStarting(tag: string, ident: string) {
  const k = runKey(tag, ident);
  const before = runs.get(k);
  beforeStart.set(k, before);
  runs.set(k, { state: 'running', at: Date.now() });
  save();
  // If the terminal never takes it (say, something else is still running there), go back.
  setTimeout(() => {
    if (watching.has(k) || runs.get(k)?.state !== 'running') return;
    if (before) runs.set(k, before);
    else runs.delete(k);
    save();
  }, 8000);
}
/** The terminal turned it down (something else is still running). */
export function markRefused(tag: string, ident: string) {
  const k = runKey(tag, ident);
  if (watching.has(k)) return;
  const before = beforeStart.get(k);
  if (before) runs.set(k, before);
  else runs.delete(k);
  save();
}
/** The terminal sent it: show Running until the shell is back at its prompt. */
export function markRunning(boardId: string, term: TerminalInfo, tag: string, cmd: string, ident = cmd) {
  const k = runKey(tag, ident);
  const at = runs.get(k)?.state === 'running' ? runs.get(k)!.at : Date.now();
  runs.set(k, { state: 'running', at });
  save();
  watching.set(k, { boardId, termId: term.id, tag, cmd, at: Date.now(), seen: false, before: term.finished ?? 0, marked: false, settle: 0 });
  timer ??= setInterval(tick, 1000);
}
/** Fresh shell: anything still marked running there has stopped. */
export function settleTag(tag: string) {
  let changed = false;
  for (const [k, r] of runs)
    if (k.startsWith(`${tag}\n`) && r.state === 'running') {
      runs.set(k, { state: 'done', at: r.at });
      watching.delete(k);
      changed = true;
    }
  if (changed) save();
}
function useRunState(tag: string | null, ident: string, since: number) {
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => version,
  );
  const r = tag ? runs.get(runKey(tag, ident)) : undefined;
  // A run from before this step was for an earlier ask, not this one.
  return r && r.at >= since ? r : undefined;
}

const ago = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

/** Run, then Running, then a green Ran or a red Failed that stays. Either asks before running again. */
export function RunButton({ cmd, className, id }: { cmd: string; className: string; /** Where this button sits; buttons with the same text keep their own state. */ id?: string }) {
  const ctx = useContext(ShellCtx);
  const c = clean(cmd);
  const r = useRunState(ctx ? `run:${ctx.rootId}` : null, identOf(c, id), useContext(RunSince));
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(false), 3000);
    return () => clearTimeout(t);
  }, [confirm]);
  if (!ctx || !c.trim()) return null;
  const go = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (r?.state === 'running') return;
    if ((r?.state === 'done' || r?.state === 'failed') && !confirm) return setConfirm(true);
    setConfirm(false);
    ctx.run(cmd, id);
  };
  const state = confirm ? 'again' : (r?.state ?? 'idle');
  return (
    <button
      className={`${className} run-${state}`}
      onClick={go}
      title={
        state === 'running'
          ? `Running\n${c}`
          : state === 'done'
            ? `Ran ${ago(r!.at)}. Click to run it again.\n${c}`
            : state === 'failed'
              ? `Failed ${ago(r!.at)} (exit ${r!.code}). Click to run it again.\n${c}`
              : `Run it here\n${c}`
      }
      aria-label={state === 'done' ? 'Ran. Run again' : state === 'failed' ? 'Failed. Run again' : 'Run this command'}
    >
      {state === 'running' ? (
        <>
          <span className="spinner" /> Running
        </>
      ) : state === 'done' ? (
        <>
          <Icon name="check" size={11} /> Ran
        </>
      ) : state === 'failed' ? (
        <>
          <Icon name="x" size={10} /> Failed
        </>
      ) : state === 'again' ? (
        <>
          <Icon name="play" size={10} /> Run again?
        </>
      ) : (
        <>
          <Icon name="play" size={10} /> Run
        </>
      )}
    </button>
  );
}

export function TaskShell({ rootId, branchId, children }: { rootId: string; branchId: string; children: ReactNode }) {
  const run = (raw: string, id?: string) => {
    const cmd = clean(raw);
    if (!cmd.trim()) return;
    const ident = identOf(cmd, id);
    markStarting(`run:${rootId}`, ident);
    runInTerminal(branchId, `run:${rootId}`, cmd, ident);
  };
  return <ShellCtx.Provider value={{ run, rootId }}>{children}</ShellCtx.Provider>;
}
