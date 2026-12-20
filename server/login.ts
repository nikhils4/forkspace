import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { loggedOut } from '../shared/limits.ts';
import type { TurnNode } from '../shared/types.ts';
import { tryAgain } from './carryon.ts';
import { claudeBin } from './connections.ts';
import { emitToast } from './runner.ts';
import { getBranch, state } from './store.ts';
import { loadPty } from './terminal.ts';

// Claude Code got logged out, so every agent stops with "Not logged in · Please run /login".
// Log in runs `claude auth login` in a hidden terminal: it opens your browser, and once you're in
// it ends by itself. It also prints a link, for when the browser didn't open or you're on your
// phone: sign in there and the page gives you a code to paste back. Then the agents that
// stopped for this start again.

const run = promisify(execFile);
const WAIT = 10 * 60_000;
/** Steps that stopped for this in the last day start again. Older ones were left on purpose. */
const RECENT = 24 * 3600_000;

type Login = { url?: string; out: string; write: (s: string) => void; stop: () => void; done: Promise<void> };
let now: Login | null = null;

/** Is Claude Code logged in on this Mac? Undefined when it can't say (an older Claude Code). */
export async function isLoggedIn(): Promise<boolean | undefined> {
  try {
    const { stdout } = await run(claudeBin(), ['auth', 'status', '--json'], { timeout: 15_000, env: process.env, cwd: os.homedir() });
    const v = JSON.parse(stdout).loggedIn;
    return typeof v === 'boolean' ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The tip of each chat that stopped because Claude Code was logged out. */
export function stoppedForLogin(): TurnNode[] {
  const since = Date.now() - RECENT;
  return state.nodes.filter(
    (n): n is TurnNode => n.kind === 'turn' && n.status === 'error' && loggedOut(n.error) && (n.finishedAt ?? n.createdAt) > since && getBranch(n.branchId)?.headNodeId === n.id,
  );
}

/** Start each one again. How many did. */
export async function startAgain(): Promise<number> {
  let n = 0;
  for (const s of stoppedForLogin()) await tryAgain(s.id).then(() => n++, () => {});
  return n;
}

const said = (n: number) => (n ? ` Started ${n === 1 ? 'it' : `${n} agents`} again.` : '');

/**
 * Log in, then start again what stopped for it. Already logged in (in a terminal, say): starts
 * them again right away. Otherwise answers once the sign-in link is known, and finishes the rest
 * in the background.
 */
export async function logIn(): Promise<{ done?: boolean; url?: string; headless?: boolean }> {
  if ((await isLoggedIn()) === true) {
    const n = await startAgain();
    emitToast(`Claude Code is logged in.${said(n)}`);
    return { done: true };
  }
  const l = now ?? begin();
  // The link comes a moment after it starts. Without one, the browser still opened.
  await Promise.race([new Promise<void>((ok) => { const t = setInterval(() => (l.url || now !== l) && (clearInterval(t), ok()), 200); }), new Promise((ok) => setTimeout(ok, 8_000))]);
  if (now !== l && !l.url) await l.done;
  // On a server there's no browser to open: the link is the only way in.
  return { url: l.url, headless: process.env.FORKSPACE_IN_CONTAINER === '1' || undefined };
}

function begin(): Login {
  const pty = loadPty();
  if (!pty) throw new Error('Run claude in a terminal and type /login, then try again.');
  const p = pty.spawn(claudeBin(), ['auth', 'login'], { name: 'xterm-256color', cols: 2000, rows: 40, cwd: os.homedir(), env: process.env });
  let stopped = false;
  let late = false;
  let end!: () => void;
  const l: Login = {
    out: '',
    write: (s) => p.write(s),
    stop: () => ((stopped = true), p.kill()),
    done: new Promise((ok) => (end = ok)),
  };
  now = l;
  p.onData((d) => {
    l.out = (l.out + d).slice(-20_000);
    // Only a whole link: one cut off at the end of this piece of output waits for the rest.
    l.url ??= l.out.match(/https:\/\/[^\s\x07\x1b]+(?=[\s\x07\x1b])/)?.[0];
  });
  const timer = setTimeout(() => ((late = true), p.kill()), WAIT);
  p.onExit(async ({ exitCode }) => {
    clearTimeout(timer);
    if (now === l) now = null;
    end();
    if (stopped) return;
    if (late) return emitToast('Logging in to Claude Code timed out. Press Log in to try again.', 'error');
    // An older Claude Code can't say: finishing without an error is enough.
    if (exitCode === 0 && (await isLoggedIn()) !== false) {
      const n = await startAgain();
      emitToast(`Logged in to Claude Code.${said(n)}`);
    } else {
      const why = plain(l.out).split('\n').map((s) => s.trim()).filter((s) => s && !/^https:|paste code/i.test(s)).pop();
      emitToast(`Couldn't log in to Claude Code${why ? `: ${why}` : '.'}`, 'error');
    }
  });
  return l;
}

/** The code the sign-in page gave you, for when its browser couldn't send it back by itself. */
export function loginCode(code: string) {
  const c = code.trim();
  if (!now) throw new Error('No login is waiting. Press Log in again.');
  if (!/^[\w#.~-]{8,400}$/.test(c)) throw new Error("That doesn't look like the code from the sign-in page.");
  now.write(c + '\r');
}

export function cancelLogin() {
  now?.stop();
  now = null;
}

const plain = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
