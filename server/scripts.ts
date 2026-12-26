import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { RunScript } from '../shared/types.ts';

// Project scripts, set by you in project settings.
// Setup: shell commands Forkspace runs in a new agent's own copy of the code, before its first message,
// so it starts with dependencies installed and files like .env in place. Only ever from your saved
// settings: nothing in the repo can add one, and they're never brought in from an export or a phone.
// Run: named commands shown as buttons for the agent you're in (the client runs them in its terminal).

/** Each setup command gets this long before it's stopped. */
export const SETUP_TIMEOUT = Number(process.env.FORKSPACE_SETUP_TIMEOUT_MS) || 5 * 60_000;
export const MAX_SCRIPTS = 20;

export interface SetupResult {
  cmd: string;
  ok: boolean;
  /** Exit code, when it ended by itself. */
  code?: number;
  timedOut?: boolean;
  /** The end of what it printed. */
  tail: string;
  ms: number;
}

/** Saved setup commands: strings, trimmed, capped. Empty means none. */
export function cleanSetup(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const list = v.map((c) => (typeof c === 'string' ? c.trim().slice(0, 1000) : '')).filter(Boolean).slice(0, MAX_SCRIPTS);
  return list.length ? list : undefined;
}

/** Saved run buttons: a name and a command each, capped. Empty means none. */
export function cleanRunScripts(v: unknown): RunScript[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const list = v
    .filter((s) => s && typeof s === 'object' && typeof s.cmd === 'string' && s.cmd.trim())
    .slice(0, MAX_SCRIPTS)
    .map((s) => {
      const cmd = String(s.cmd).trim().slice(0, 2000);
      const name = (typeof s.name === 'string' ? s.name.trim() : '').replace(/\s+/g, ' ').slice(0, 40) || cmd.split('\n')[0].slice(0, 40);
      return { name, cmd };
    });
  return list.length ? list : undefined;
}

/** What setup would usually be here, from the lockfile. Only a suggestion: nothing runs until you save it. */
export function suggestSetup(...dirs: string[]): string | null {
  const has = (f: string) => dirs.some((d) => fs.existsSync(path.join(d, f)));
  if (has('pnpm-lock.yaml')) return 'pnpm install --frozen-lockfile';
  if (has('yarn.lock')) return 'yarn install --frozen-lockfile';
  if (has('bun.lockb') || has('bun.lock')) return 'bun install --frozen-lockfile';
  if (has('package-lock.json')) return 'npm ci';
  return null;
}

/** One command in a shell, in its own process group so a timeout or a stop ends everything it started. */
export function runSetupCommand(cmd: string, cwd: string, o: { env?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<SetupResult> {
  const start = Date.now();
  return new Promise((resolve) => {
    let buf = '';
    let timedOut = false;
    let settled = false;
    const child = spawn(cmd, { cwd, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', ...o.env } });
    const add = (d: Buffer) => (buf = (buf + d.toString()).slice(-8000));
    child.stdout!.on('data', add);
    child.stderr!.on('data', add);
    const kill = (sig: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, sig);
      } catch {}
    };
    const end = () => {
      kill('SIGTERM');
      setTimeout(() => kill('SIGKILL'), 3000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      end();
    }, o.timeoutMs ?? SETUP_TIMEOUT);
    const onAbort = () => end();
    o.signal?.addEventListener('abort', onAbort, { once: true });
    const done = (ok: boolean, code?: number, extra = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      resolve({ cmd, ok, ...(code !== undefined ? { code } : {}), ...(timedOut ? { timedOut } : {}), tail: (buf + extra).slice(-3000), ms: Date.now() - start });
    };
    child.on('error', (e) => done(false, undefined, `\n${e.message}`));
    child.on('close', (code) => done(code === 0 && !timedOut, code ?? undefined));
  });
}

/** The commands in order. Stops at the first that fails: later ones usually need it. */
export async function runSetup(cmds: string[], cwd: string, o: { projectDir: string; signal?: AbortSignal; timeoutMs?: number; onStart?: (i: number, cmd: string) => void }): Promise<SetupResult[]> {
  const out: SetupResult[] = [];
  for (const [i, cmd] of cmds.entries()) {
    if (o.signal?.aborted) break;
    o.onStart?.(i, cmd);
    const r = await runSetupCommand(cmd, cwd, { env: { FORKSPACE_PROJECT: o.projectDir }, signal: o.signal, timeoutMs: o.timeoutMs });
    out.push(r);
    if (!r.ok) break;
  }
  return out;
}

const secs = (ms: number) => (ms < 1000 ? 'under a second' : ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
const why = (r: SetupResult, timeoutMs = SETUP_TIMEOUT) => (r.timedOut ? `stopped after ${secs(timeoutMs)}` : r.code !== undefined ? `exit ${r.code}` : 'could not start');

/** One line for the chat: how setup went. */
export function setupLine(results: SetupResult[], total: number, where = '', timeoutMs?: number) {
  const at = where ? ` in ${where}` : '';
  const bad = results.find((r) => !r.ok);
  const ms = results.reduce((s, r) => s + r.ms, 0);
  if (!bad) return results.length < total ? `Setup${at} was stopped.` : `Setup${at} done (${secs(ms)}): ${results.map((r) => r.cmd.split('\n')[0]).join(', ')}`;
  const left = total - results.length;
  return `Setup${at} failed: ${bad.cmd.split('\n')[0]} (${why(bad, timeoutMs)})${left ? `. ${left} more ${left === 1 ? 'command' : 'commands'} did not run` : ''}. The agent was told and can fix it.`;
}

/** What the agent is told in front of its first message. */
export function setupNote(results: SetupResult[], cmds: string[], where = '', timeoutMs?: number) {
  if (!results.length) return '';
  const at = where ? ` of ${where}` : '';
  const bad = results.find((r) => !r.ok);
  if (!bad) return `[Forkspace: the project's setup commands already ran in your copy${at}: ${results.map((r) => `\`${r.cmd}\``).join(', ')}.]\n\n`;
  const rest = cmds.slice(results.length);
  return (
    `[Forkspace: the project's setup commands ran in your copy${at} before this message, and one failed. ` +
    `\`${bad.cmd}\` ${bad.timedOut ? `was stopped after ${secs(timeoutMs ?? SETUP_TIMEOUT)}` : bad.code !== undefined ? `exited with code ${bad.code}` : 'could not start'}.` +
    (rest.length ? ` These did not run after it: ${rest.map((c) => `\`${c}\``).join(', ')}.` : '') +
    ` The end of its output:\n\`\`\`\n${bad.tail.slice(-1500).trim()}\n\`\`\`\n` +
    `Your copy may be missing dependencies or files because of this. Fix it if the task needs it, and say so to the person in one line.]\n\n`
  );
}
