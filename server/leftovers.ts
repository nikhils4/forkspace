// The agent processes Forkspace started, written down. If Forkspace dies hard (a crash, a power
// cut to the process), an agent finishes its whole turn on its own, with none of Forkspace's safety
// rules or questions around it. So the next start stops whatever is left before anything else.

import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { HOME } from './store.ts';

const run = promisify(execFile);
const FILE = path.join(HOME, 'agents.json');
/** An agent: its process, when that started, and the Forkspace that started it. */
type Proc = { pid: number; started: string; by: number };

/** pid, parent, start time and command of every process. */
const parse = (out: string) =>
  out
    .split('\n')
    .map((l) => l.match(/^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ pid: Number(m[1]), parent: Number(m[2]), started: m[3].replace(/\s+/g, ' '), cmd: m[4] }));
const PS = ['-axo', 'pid=,ppid=,lstart=,command='];
const ENV = { ...process.env, LC_ALL: 'C', TZ: 'UTC' };
const isAgent = (cmd: string) => /claude/i.test(cmd);

let noting: Promise<void> | null = null;
/** Write down the agents running under this Forkspace now. Called as agents start and end. */
export function noteAgents() {
  noting ??= new Promise<void>((r) => setTimeout(r, 400))
    .then(() => run('ps', PS, { env: ENV, maxBuffer: 16 * 1024 * 1024 }))
    .then(({ stdout }) => {
      const list: Proc[] = parse(stdout)
        .filter((p) => p.parent === process.pid && isAgent(p.cmd))
        .map(({ pid, started }) => ({ pid, started, by: process.pid }));
      fs.writeFileSync(FILE, JSON.stringify(list), { mode: 0o600 });
    })
    .catch(() => {})
    .finally(() => (noting = null));
  return noting;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let read: Proc[] | null | undefined;
/** What the last Forkspace wrote down. null: nothing (it was an older version, or this is the first start). */
function before() {
  if (read !== undefined) return read;
  try {
    const l = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    read = Array.isArray(l) ? l : null;
  } catch {
    read = null;
  }
  return read;
}
/** Can we be sure no agent of the last Forkspace is still at work? Not if it never wrote them down. */
export const leftoversKnown = () => before() !== null && !shared;
/** Another Forkspace, still running on this same folder, has agents at work. */
let shared = false;

/** Stop agents a dead Forkspace left running. Only ones it wrote down, still the same process, with nobody looking after them. */
export function stopLeftovers(): number {
  const was = before();
  if (!was?.length) return 0;
  let all: ReturnType<typeof parse>;
  try {
    all = parse(execFileSync('ps', PS, { env: ENV, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
  } catch {
    return 0;
  }
  shared = all.some((p) => was.some((w) => w.pid === p.pid && w.started === p.started && w.by === p.parent && w.by !== process.pid));
  const left = all.filter((p) => isAgent(p.cmd) && was.some((w) => w.pid === p.pid && w.started === p.started && w.by !== p.parent));
  end(all, left.map((p) => p.pid), true);
  return left.length;
}

/** End these and everything they started (a command half way through). `wait`: until they're gone, by force if needed. */
function end(all: ReturnType<typeof parse>, pids: number[], wait: boolean) {
  const tree: number[] = [];
  const add = (pid: number) => {
    for (const p of all) if (p.parent === pid) add(p.pid);
    tree.push(pid);
  };
  pids.forEach((p) => add(p));
  const kill = (sig: NodeJS.Signals) => {
    for (const pid of tree) {
      try {
        process.kill(pid, sig);
      } catch {}
    }
  };
  kill('SIGTERM');
  if (!wait || !tree.length) return;
  const t = Date.now();
  while (tree.some(alive) && Date.now() - t < 3000) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  if (tree.some(alive)) kill('SIGKILL');
}

/** Forkspace is stopping: its own agents stop with it, so none works on alone. */
export function stopOwn() {
  try {
    const all = parse(execFileSync('ps', PS, { env: ENV, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
    end(all, all.filter((p) => p.parent === process.pid && isAgent(p.cmd)).map((p) => p.pid), false);
  } catch {}
}
