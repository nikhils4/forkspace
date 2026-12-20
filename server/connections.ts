import { query, type Query } from '@anthropic-ai/claude-agent-sdk';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadPty } from './terminal.ts';
import { keepTranscripts } from './sessions.ts';

// What an agent here can reach, and the buttons to fix it: its MCP servers and claude.ai
// connectors (Linear, Gmail…), GitHub through the gh command line, the Claude account agents run
// on, and Claude Code's Chrome bridge. Checked by starting an agent in the project's folder and
// asking for its connections without sending it anything, so no model call is made.
// Adding, removing and signing in go through Claude Code's own command line (claude mcp …), so
// what you set up here is what Claude Code uses everywhere else too.

const run = promisify(execFile);

export type Tool = { name: string; description?: string };
export type Connection = {
  name: string;
  status: string;
  /** Where it's set up: claudeai, user, local, project, plugin, dynamic, managed… */
  source: string;
  error?: string;
  /** Web address or command, with anything that looks like a key hidden. */
  where?: string;
  kind?: 'http' | 'sse' | 'stdio' | 'other';
  tools?: Tool[];
};
export type Account = { email?: string; plan?: string; provider?: string; apiKeySource?: string; tokenSource?: string };
export type Connections = {
  at: number;
  cwd: string;
  list: Connection[];
  github: { ok: boolean; account?: string; error?: string };
  account?: Account;
  chrome: { bridge: boolean };
  /** Claude Code couldn't be asked, so the list and the account aren't known. */
  error?: string;
};

const cache = new Map<string, Connections>();

async function github(): Promise<Connections['github']> {
  try {
    const { stdout, stderr } = await run('gh', ['auth', 'status'], { timeout: 8000 });
    const out = `${stdout}\n${stderr}`;
    const account = out.match(/account (\S+)/)?.[1];
    return { ok: true, account };
  } catch (e: any) {
    const out = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`;
    if (/not logged|no oauth token|gh auth login/i.test(out)) return { ok: false, error: 'gh is not signed in. Run gh auth login in a terminal.' };
    if (e?.code === 'ENOENT') return { ok: false, error: 'The gh command line is not installed.' };
    return { ok: false, error: out.trim().split('\n')[0] || 'gh could not be checked.' };
  }
}

/** Claude Code links Chrome to agents through a native messaging host it installs. Whether the
 *  extension itself answers only shows when an agent first uses Chrome. */
function chrome(): Connections['chrome'] {
  const file = 'com.anthropic.claude_code_browser_extension.json';
  const dirs =
    process.platform === 'darwin'
      ? ['Library/Application Support/Google/Chrome/NativeMessagingHosts', 'Library/Application Support/Chromium/NativeMessagingHosts']
      : ['.config/google-chrome/NativeMessagingHosts', '.config/chromium/NativeMessagingHosts'];
  return { bridge: dirs.some((d) => fs.existsSync(path.join(os.homedir(), d, file))) };
}

const SECRET = /(key|token|secret|password|passwd|auth|bearer)[=:]|^(sk|pk|rk|ghp|gho|xox[abp])[-_]|^[A-Za-z0-9_\-]{32,}$/i;
function where(cfg: any): Pick<Connection, 'where' | 'kind'> {
  if (!cfg) return {};
  if (cfg.type === 'http' || cfg.type === 'sse' || cfg.url) {
    try {
      const u = new URL(String(cfg.url));
      return { where: `${u.origin}${u.pathname}`, kind: cfg.type === 'sse' ? 'sse' : 'http' };
    } catch {
      return { kind: 'http' };
    }
  }
  if (cfg.command) {
    const args = (Array.isArray(cfg.args) ? cfg.args : []).map((a: unknown) => (SECRET.test(String(a)) ? '•••' : String(a)));
    const cmd = [cfg.command, ...args].join(' ');
    return { where: cmd.length > 160 ? `${cmd.slice(0, 157)}…` : cmd, kind: 'stdio' };
  }
  return { kind: 'other' };
}

/** An agent session in `cwd` that never gets a prompt: enough to read and change its connections. */
async function withSession<T>(cwd: string, fn: (q: Query) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let hold = () => {};
  const held = new Promise<void>((r) => (hold = r));
  async function* nothing() {
    await held;
  }
  const q = query({ prompt: nothing() as any, options: { cwd, abortController: abort, persistSession: false, settings: keepTranscripts() } });
  // The stream must be read, though nothing arrives without a prompt.
  let died: unknown;
  void (async () => {
    try {
      for await (const _ of q) {
      }
    } catch (e) {
      died = e;
    }
  })();
  try {
    return await fn(q);
  } catch (e) {
    throw died ?? e;
  } finally {
    hold();
    abort.abort();
  }
}

/** Wait for every server to finish connecting (up to 9 seconds), then read them. */
async function settled(q: Query): Promise<any[]> {
  let list: any[] | null = null;
  const start = Date.now();
  while (Date.now() - start < 9000) {
    await new Promise((r) => setTimeout(r, 400));
    list = (await q.mcpServerStatus().catch(() => null)) ?? list;
    if (!list) continue;
    const pending = list.some((x) => x.status === 'pending');
    // claude.ai connectors arrive a moment after the rest.
    if (!pending && (list.some((x) => x.scope === 'claudeai') || Date.now() - start > 3000)) break;
  }
  if (!list) throw new Error('Claude Code did not answer.');
  return list;
}

const toRow = (x: any): Connection => ({
  name: String(x.name),
  status: String(x.status),
  source: String(x.source ?? x.scope ?? 'local'),
  ...(x.error ? { error: String(x.error).slice(0, 600) } : {}),
  ...where(x.config),
  ...(x.tools?.length ? { tools: x.tools.map((t: any) => ({ name: String(t.name), ...(t.description ? { description: String(t.description).split('\n')[0].slice(0, 140) } : {}) })) } : {}),
});

/** Claude Code doesn't name a key or token it got from the environment until it uses it. */
const envKey = (a: any) => (a.email || (a.tokenSource && a.tokenSource !== 'none') ? undefined : ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'].find((k) => process.env[k]));

async function read(cwd: string, act?: (q: Query) => Promise<void>): Promise<Connections> {
  const [s, gh] = await Promise.all([
    withSession(cwd, async (q) => {
      let actErr: unknown;
      if (act) {
        await settled(q);
        await act(q).catch((e) => (actErr = e));
      }
      const list = await settled(q);
      const a: any = await q.accountInfo().catch(() => null);
      if (actErr) throw actErr;
      return { list: list.map(toRow), account: a ? { email: a.email, plan: a.subscriptionType, provider: a.apiProvider, apiKeySource: a.apiKeySource ?? envKey(a), tokenSource: a.tokenSource } : undefined };
    }),
    github(),
  ]);
  const res: Connections = { at: Date.now(), cwd, list: s.list, github: gh, account: s.account, chrome: chrome() };
  cache.set(cwd, res);
  return res;
}

export async function connections(cwd = os.homedir(), fresh = false): Promise<Connections> {
  const hit = cache.get(cwd);
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit;
  return read(cwd).catch(async (e) => ({ at: Date.now(), cwd, list: [], github: await github(), chrome: chrome(), error: String(e?.message ?? e).slice(0, 300) }));
}

// ---- changing them ----

/** Claude Code's command line: the one the SDK runs agents with, else `claude` on the PATH. */
export function claudeBin(): string {
  try {
    const req = createRequire(import.meta.url);
    const dir = path.dirname(req.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`));
    const bin = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (fs.existsSync(bin)) return bin;
  } catch {}
  return 'claude';
}

async function cli(cwd: string, args: string[], timeout = 30_000) {
  try {
    const { stdout, stderr } = await run(claudeBin(), args, { cwd, timeout, env: process.env });
    return `${stdout}\n${stderr}`.trim();
  } catch (e: any) {
    const out = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`.trim();
    throw new Error(out.split('\n').filter(Boolean).pop() || e?.message || 'Claude Code said no.');
  }
}

const NAME = /^[A-Za-z0-9_.-]{1,48}$/;
const CLAUDEAI = /^claude\.ai /i;

/** Split a typed command line into words, keeping quoted parts together. */
export function words(s: string): string[] {
  const out: string[] = [];
  const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : (m[2] ?? m[3]));
  return out;
}

export type AddSpec = {
  name: string;
  /** 'user': every project. 'local': this project, just you. 'project': this project, shared in its .mcp.json. */
  scope: 'user' | 'local' | 'project';
  url?: string;
  transport?: 'http' | 'sse';
  command?: string;
  env?: string[];
  headers?: string[];
};

export async function addServer(cwd: string, spec: AddSpec) {
  if (!NAME.test(spec.name)) throw new Error('Use letters, numbers, dots, dashes or underscores for the name.');
  if (!['user', 'local', 'project'].includes(spec.scope)) throw new Error('Pick where it applies.');
  // -e and -H take every word after them, so the name and address come first and the command
  // after a --.
  const env: string[] = [];
  for (const e of spec.env ?? []) if (e.trim()) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(e.trim())) throw new Error(`"${e.trim().split('=')[0]}" isn't NAME=value.`);
    env.push('-e', e.trim());
  }
  let args: string[];
  if (spec.url) {
    let u: URL;
    try {
      u = new URL(spec.url.trim());
    } catch {
      throw new Error("That web address doesn't look right.");
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('The web address must start with https://.');
    const headers: string[] = [];
    for (const h of spec.headers ?? []) if (h.trim()) {
      if (!/^[A-Za-z0-9-]+:\s*\S/.test(h.trim())) throw new Error(`"${h.trim().slice(0, 30)}" isn't Name: value.`);
      headers.push('-H', h.trim());
    }
    args = ['mcp', 'add', '--scope', spec.scope, '--transport', spec.transport === 'sse' ? 'sse' : 'http', spec.name, u.toString(), ...headers];
  } else {
    const cmd = words(spec.command ?? '');
    if (!cmd.length) throw new Error('Type the command that starts the server.');
    args = ['mcp', 'add', '--scope', spec.scope, spec.name, ...env, '--', ...cmd];
  }
  await cli(cwd, args);
}

export async function removeServer(cwd: string, name: string, scope: string) {
  if (!NAME.test(name)) throw new Error("That one can't be removed here.");
  if (!['user', 'local', 'project'].includes(scope)) throw new Error('claude.ai connectors are removed on claude.ai, and plugin ones by removing the plugin.');
  await cli(cwd, ['mcp', 'remove', name, '--scope', scope]);
}

let signing: { name: string; stop: () => void } | null = null;

/** A server's own name: letters, digits and . _ - : @ / (plugin servers are plugin:x:y). */
const SERVER = /^[A-Za-z0-9_.:@/-]{1,120}$/;
const plain = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

/** Sign in to a server. A claude.ai connector gives a claude.ai address to open; any other web
 *  server opens your browser and waits (up to 5 minutes) for you to finish. Claude Code only signs
 *  in from a terminal, so it runs in a hidden one. */
export async function signIn(cwd: string, name: string): Promise<{ url?: string; done?: boolean }> {
  if (CLAUDEAI.test(name)) {
    const out = await cli(cwd, ['mcp', 'login', '--no-browser', name], 20_000);
    const url = out.match(/https:\/\/\S+/)?.[0];
    if (!url) throw new Error(out.split('\n')[0] || "Claude Code didn't give a sign-in address.");
    return { url };
  }
  if (!SERVER.test(name)) throw new Error("Can't sign in to that one here.");
  const pty = loadPty();
  if (!pty) throw new Error(`Run this in a terminal to sign in: claude mcp login ${name}`);
  signing?.stop();
  return new Promise((resolve, reject) => {
    const p = pty.spawn(claudeBin(), ['mcp', 'login', name], { name: 'xterm-256color', cols: 200, rows: 40, cwd, env: process.env });
    let out = '';
    let stopped = false;
    const stop = () => {
      stopped = true;
      p.kill();
    };
    signing = { name, stop };
    p.onData((d) => (out = (out + d).slice(-20_000)));
    const timer = setTimeout(stop, 5 * 60_000);
    p.onExit(({ exitCode }) => {
      clearTimeout(timer);
      if (signing?.stop === stop) signing = null;
      const text = plain(out);
      if (exitCode === 0 && !/couldn.t complete/i.test(text)) return resolve({ done: true });
      if (stopped) return reject(new Error('Sign-in stopped.'));
      const why = text.match(/Couldn.t complete authentication[^\n]*/i)?.[0] ?? text.trim().split('\n').filter(Boolean).pop();
      reject(new Error(why || 'Sign-in failed.'));
    });
  });
}

export function cancelSignIn() {
  signing?.stop();
  signing = null;
}

export async function signOut(cwd: string, name: string) {
  if (!SERVER.test(name)) throw new Error("Can't sign out of that one here.");
  await cli(cwd, ['mcp', 'logout', name]);
}

/** Reconnect, or turn on or off for this project's folder (Claude Code keeps that per folder). */
export function sessionAction(cwd: string, name: string, action: 'reconnect' | 'on' | 'off') {
  return read(cwd, (q) => (action === 'reconnect' ? q.reconnectMcpServer(name) : q.toggleMcpServer(name, action === 'on')));
}

export const forget = (cwd: string) => cache.delete(cwd);
