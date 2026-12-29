import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import type { RunEntry } from '../shared/types.ts';
import { onRuns, runInTerminal, toast } from './store.ts';

// One shell per task for the Run buttons on commands. Run opens the terminal panel at the bottom and
// runs it in the task's own tab, which starts in the task's folder and stays open, so a `cd` in one
// command carries to the next. Fresh in the panel starts that tab over.
//
// Each command remembers that it ran: Running while it goes, then a green Ran (or a red Failed, from
// the shell's real exit code, or Stopped when its terminal closed first) that stays, so you don't run the same thing twice by accident. The Mac
// keeps that, so a command run from the phone, or typed into a shell yourself, reads Ran here too. Running
// it again takes a second click. A button only counts runs made after its own step started, so when
// an agent asks for the same command again later, that later one reads Run, not Ran.
//
// Each button is its own: it's known by where it sits (the tool call's id, or the message and code
// block), not by its text. The same `npm install` three times, for three folders, are three buttons;
// running one shows Running on that one only.

type Shell = { run: (cmd: string, id?: string) => void; rootId: string; boardId?: string };
const ShellCtx = createContext<Shell | null>(null);
/** When the step showing these commands started. Runs before it belong to an earlier ask. */
export const RunSince = createContext(0);
/** Where the code blocks below sit (a message), so each block's Run button has its own id. */
export const RunScope = createContext('');
export const useTaskRun = () => useContext(ShellCtx)?.run ?? null;

const SHELL_LANGS = new Set(['', 'sh', 'bash', 'zsh', 'shell', 'console', 'terminal', 'fish']);
/** How a shell command starts: a known tool, a path, maybe after sudo or VAR=value. Same rule on the phones. */
const STARTS = /^\$?\s*(sudo\s+)?([A-Z_][A-Z0-9_]*=\S*\s+)*(\.{0,2}\/|~\/|(npm|npx|yarn|pnpm|bun|bunx|node|deno|tsx|git|gh|cd|ls|pwd|make|cmake|cargo|rustup|go|python3?|pip3?|uv|poetry|pipenv|conda|docker|docker-compose|podman|kubectl|helm|terraform|curl|wget|brew|tsc|vite|vitest|jest|playwright|eslint|prettier|pytest|bundle|rails|ruby|gem|rake|php|composer|swift|xcodebuild|xcrun|pod|flutter|dart|expo|eas|java|mvn|gradle|dotnet|open|code|cat|echo|printf|grep|rg|find|sed|awk|head|tail|touch|mkdir|rm|cp|mv|ln|chmod|chown|tar|unzip|zip|jq|kill|pkill|lsof|ps|env|which|export|source|unset|alias|ssh|scp|rsync|psql|mysql|sqlite3|redis-cli|mongosh|fly|flyctl|vercel|netlify|heroku|aws|gcloud|az|supabase|firebase|prisma|wrangler|turbo|nx|corepack|nvm|claude|ollama|launchctl|defaults)(\s|$))/;
/** Shell code blocks only. A block with no language counts when it reads like a command (up to 12 lines, # comments skipped). */
export function runnable(code: string, lang: string) {
  const l = lang.trim().toLowerCase();
  if (!SHELL_LANGS.has(l)) return false;
  if (l) return true;
  const lines = code.trim().split('\n');
  const first = lines.find((x) => x.trim() && !/^\s*#/.test(x));
  return lines.length <= 12 && !!first && STARTS.test(first);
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

// ---- What ran: kept on the Mac (server/runs.ts), so this window, other windows and the phone agree. ----
/** at: when the run started. code: the exit code, when the shell reported one. */
export type RunState = { state: RunEntry['state']; at: number; code?: number };
let server: RunEntry[] = [];
/** Clicked here, before the Mac has it: shows Running at once. */
const local = new Map<string, RunState>();
/** Runs this window started, so it can say when each one ends. */
const mine = new Set<string>();
const subs = new Set<() => void>();
let version = 0;
const bump = () => {
  version++;
  subs.forEach((f) => f());
};
/** One button's runs: by its id when it has one, else by its text. */
const runKey = (tag: string, ident: string) => `${tag}\n${ident.trim()}`;
const identOf = (cmd: string, id?: string) => (id ? `@${id}` : cmd);
/** The same command however it was spaced or prompted. Same rule as the Mac's. */
const norm = (c: string) =>
  c
    .split('\n')
    .map((l) => l.replace(/^\s*\$\s+/, ''))
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();
const short = (cmd: string) => {
  const one = cmd.split('\n')[0].trim();
  return one.length > 48 ? `${one.slice(0, 47)}…` : one;
};
onRuns((list) => {
  const was = new Map(server.map((e) => [e.id, e.state]));
  server = list;
  for (const e of list) {
    if (!mine.has(e.id) || e.state === 'running') continue;
    mine.delete(e.id);
    if (was.get(e.id) === 'running') toast(e.state === 'stopped' ? `${short(e.cmd)} was stopped before it finished` : e.state === 'failed' ? `✕ ${short(e.cmd)} failed (exit ${e.code})` : `✓ Ran ${short(e.cmd)}`);
  }
  // The Mac has caught up with a click: its own entry takes over.
  for (const [k, r] of local) if (list.some((e) => e.rootId && runKey(`run:${e.rootId}`, e.ident ?? e.cmd) === k && e.at >= r.at - 2000)) local.delete(k);
  bump();
});
/** Clicked: show Running right away, while the terminal opens. */
function markStarting(tag: string, ident: string) {
  const k = runKey(tag, ident);
  const at = Date.now();
  local.set(k, { state: 'running', at });
  bump();
  // If the terminal never takes it, go back.
  setTimeout(() => {
    if (local.get(k)?.at !== at) return;
    local.delete(k);
    bump();
  }, 8000);
}
/** The terminal turned it down (something else is still running). */
export function markRefused(tag: string, ident: string) {
  local.delete(runKey(tag, ident));
  bump();
}
/** The Mac logged it: say so here when it ends. */
export function markRunning(id: string) {
  mine.add(id);
}
function useRunState(tag: string | null, ident: string, since: number, cmd: string, boardId?: string) {
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => version,
  );
  if (!tag) return undefined;
  const rootId = tag.slice(4);
  const text = norm(cmd);
  let best: RunState | undefined;
  // A run from before this step was for an earlier ask, not this one.
  const take = (r: RunState) => {
    if (r.at >= since && (!best || r.at > best.at)) best = r;
  };
  const l = local.get(runKey(tag, ident));
  if (l) take(l);
  for (const e of server) {
    // This very button; or the same command run from the phone or typed in a shell of this project.
    const button = !!e.ident && e.rootId === rootId && e.ident === ident.trim();
    const same = !e.ident && (e.rootId === rootId || (!e.rootId && e.boardId === boardId)) && norm(e.cmd) === text;
    if (button || same) take({ state: e.state, at: e.at, code: e.code });
  }
  return best;
}

const ago = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

/** Run, then Running, then a green Ran, a red Failed or a grey Stopped that stays. Each asks before running again. */
export function RunButton({ cmd, className, id }: { cmd: string; className: string; /** Where this button sits; buttons with the same text keep their own state. */ id?: string }) {
  const ctx = useContext(ShellCtx);
  const c = clean(cmd);
  const r = useRunState(ctx ? `run:${ctx.rootId}` : null, identOf(c, id), useContext(RunSince), c, ctx?.boardId);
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
    if (r && !confirm) return setConfirm(true);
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
              : state === 'stopped'
                ? `Stopped before it finished, ${ago(r!.at)}. Click to run it again.\n${c}`
                : `Run it here\n${c}`
      }
      aria-label={state === 'done' ? 'Ran. Run again' : state === 'failed' ? 'Failed. Run again' : state === 'stopped' ? 'Stopped. Run again' : 'Run this command'}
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
      ) : state === 'stopped' ? (
        <>
          <Icon name="stop" size={10} /> Stopped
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

export function TaskShell({ rootId, branchId, boardId, children }: { rootId: string; branchId: string; boardId?: string; children: ReactNode }) {
  // The same object while the task is the same: a new one each redraw makes React look through the
  // whole chat for every Run button, on every streamed word.
  const value = useMemo(() => {
    const run = (raw: string, id?: string) => {
      const cmd = clean(raw);
      if (!cmd.trim()) return;
      const ident = identOf(cmd, id);
      markStarting(`run:${rootId}`, ident);
      runInTerminal(branchId, `run:${rootId}`, cmd, ident);
    };
    return { run, rootId, boardId };
  }, [rootId, branchId, boardId]);
  return <ShellCtx.Provider value={value}>{children}</ShellCtx.Provider>;
}
