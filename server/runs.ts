import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RunEntry, TerminalInfo } from '../shared/types.ts';
import { HOME } from './store.ts';

// What ran, for every Run button on the desktop and the phone. One log on this Mac, so a command
// run from the desktop shows Ran on the phone, and the other way round.
//
// Three ways in:
//   - a Run button on the desktop (runIn), known by where the button sits (ident);
//   - Run from the phone (runTask), known by its text;
//   - a command you typed into a Forkspace terminal yourself, which the shell reports (OSC 633;E).
// Each ends when the shell says so (OSC 133;D, with the real exit code). Shells without those
// marks end when they're back at the prompt, the same guess the desktop used to make.

const FILE = path.join(HOME, 'runs.json');
const KEEP = 300;

let log: RunEntry[] = (() => {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8')) as RunEntry[];
    // Nothing is still running after a restart: the shells went with it, finished or not.
    return list.map((e) => (e.state === 'running' ? { ...e, state: 'stopped' as const } : e));
  } catch {
    return [];
  }
})();

let emit: (list: RunEntry[]) => void = () => {};
export const setRunsEmit = (fn: (list: RunEntry[]) => void) => (emit = fn);

let peek: (id: string) => TerminalInfo | null = () => null;
export const setRunsPeek = (fn: (id: string) => TerminalInfo | null) => (peek = fn);

/** The same command, however it was spaced or prompted ("$ npm test" is "npm test"). */
export const normCmd = (c: string) =>
  c
    .split('\n')
    .map((l) => l.replace(/^\s*\$\s+/, ''))
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function changed() {
  if (log.length > KEEP) log = log.slice(-KEEP);
  emit(log);
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(FILE, JSON.stringify(log));
    } catch {}
  }, 500);
}

/** A run we sent ourselves, waiting for the shell to finish it. */
type Watch = { term: string; before: number; at: number; seen: boolean; marked: boolean; settle: number; multi: boolean };
const watches = new Map<string, Watch>();
let timer: ReturnType<typeof setInterval> | null = null;

function finish(e: RunEntry, code?: number, stopped = false) {
  watches.delete(e.id);
  if (e.state !== 'running') return;
  e.state = stopped ? 'stopped' : code ? 'failed' : 'done';
  e.code = code;
  e.ended = Date.now();
  changed();
}

/** Something we're about to send to a terminal. Call before writing, so its marks are ours. */
export function startRun(r: { boardId: string; rootId?: string; ident?: string; cmd: string }, term: TerminalInfo): RunEntry {
  const e: RunEntry = { id: crypto.randomBytes(6).toString('base64url'), boardId: r.boardId, rootId: r.rootId, ident: r.ident, cmd: r.cmd.trim(), at: Date.now(), state: 'running', term: term.id };
  log.push(e);
  watches.set(e.id, { term: term.id, before: term.finished ?? 0, at: Date.now(), seen: false, marked: false, settle: 0, multi: r.cmd.includes('\n') });
  timer ??= setInterval(tick, 1000);
  changed();
  return e;
}

const tagRoot = (t: TerminalInfo) => (t.tag?.startsWith('run:') ? t.tag.slice(4) : undefined);

/** The shell started a command (133;C). Ours when we just sent one there; else one you typed. */
export function commandStarted(t: TerminalInfo, cmd?: string) {
  const mine = [...watches.entries()].find(([, w]) => w.term === t.id && !w.marked);
  if (mine) {
    mine[1].marked = true;
    return;
  }
  if (!cmd?.trim()) return;
  // A line from a pasted block we sent already counts as that run.
  if (log.some((e) => e.term === t.id && e.state === 'running')) return;
  log.push({ id: crypto.randomBytes(6).toString('base64url'), boardId: t.boardId, rootId: tagRoot(t), cmd: cmd.trim(), at: Date.now(), state: 'running', term: t.id, typed: true });
  changed();
}

/** The shell finished a command (133;D) with this exit code. */
export function commandEnded(t: TerminalInfo, code: number) {
  const open = log.filter((e) => e.term === t.id && e.state === 'running');
  for (const e of open) {
    const w = watches.get(e.id);
    // A block of several lines ends after its last line: wait for the shell to settle.
    if (w?.multi) {
      w.marked = true;
      continue;
    }
    finish(e, code);
  }
}

/** The terminal closed (Fresh, or it exited): whatever ran there has stopped. */
export function terminalGone(id: string) {
  for (const e of log) if (e.term === id && e.state === 'running') finish(e, undefined, true);
}

function tick() {
  if (!watches.size) {
    if (timer) clearInterval(timer);
    timer = null;
    return;
  }
  for (const [id, w] of watches) {
    const e = log.find((x) => x.id === id);
    if (!e || e.state !== 'running') {
      watches.delete(id);
      continue;
    }
    const t = peek(w.term);
    if (!t || t.exited !== undefined) {
      finish(e, undefined, true);
      continue;
    }
    if (t.busy) w.marked = true;
    if ((t.finished ?? 0) > w.before) {
      w.marked = true;
      if (t.busy || t.running) w.settle = 0;
      else if (!w.multi || ++w.settle >= 2) finish(e, t.lastExit);
    } else if (w.marked) continue;
    // No shell marks (integration off, or another shell): back at the prompt means done.
    else if (t.running) w.seen = true;
    else if (w.seen || Date.now() - w.at > 3200) finish(e);
  }
}

export const runList = () => log;

/** Runs a task's buttons on the phone can match: its own, and ones typed in any shell of its project.
 * The phone apps know running, done and failed. One that was cut off didn't finish: failed, with no exit code. */
export const runsFor = (rootId: string, boardId: string, since: number) =>
  log.filter((e) => e.at >= since && (e.rootId === rootId || (!e.rootId && e.boardId === boardId))).map((e) => (e.state === 'stopped' ? { ...e, state: 'failed' as const } : e));
