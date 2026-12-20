import { type ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME } from './store.ts';

// Cloud mode: your own Forkspace on a small Linux server (Hetzner, Hostinger, any VPS you can SSH
// into). Set up runs cloud/setup.sh there over SSH. Open keeps an SSH tunnel from this Mac to the
// server's own loopback, so the cloud Forkspace opens like this one and no port is ever open to
// the internet. Everything goes through your own `ssh`, with your own keys and known_hosts.

const FILE = path.join(HOME, 'cloud.json');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REMOTE_PORT = 4747;

export interface CloudState {
  host?: string;
  /** Set up and running, as far as we know. */
  ready?: boolean;
  version?: string;
  /** Setting up now: the steps so far, newest last. */
  steps?: string[];
  busy?: boolean;
  error?: string;
  /** The tunnel is open on this port of this Mac. */
  port?: number;
  /** This Mac's Forkspace version: the server is updated to it. */
  mine?: string;
}

let saved: { host?: string; ready?: boolean; version?: string } = (() => {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
})();
let live: { steps: string[]; busy: boolean; error?: string } = { steps: [], busy: false };
let tunnel: { p: ChildProcess; port: number } | null = null;

const version = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string;
const keep = () => fs.writeFileSync(FILE, JSON.stringify(saved, null, 2), { mode: 0o600 });
export const cloudState = (): CloudState => ({ ...saved, steps: live.steps, busy: live.busy, error: live.error, port: tunnel?.port, mine: version() });

/** user@host, host, or an alias from ~/.ssh/config. Nothing that ssh would read as an option. */
export function cleanHost(raw: string): string {
  const h = raw.trim().replace(/^ssh\s+/, '');
  if (!/^[A-Za-z0-9._-]+(@[A-Za-z0-9._:-]+)?$/.test(h) || h.startsWith('-')) throw new Error('Type the server as root@1.2.3.4, or a name from your SSH config.');
  return h;
}

// BatchMode: never stop to ask for a password; keys only. accept-new: trust a new server's key the
// first time, refuse if it ever changes.
const SSH = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=30'];

function sshRun(host: string, cmd: string, timeout = 30_000): Promise<string> {
  return new Promise((res, rej) =>
    execFile('ssh', [...SSH, host, cmd], { timeout, maxBuffer: 1 << 20 }, (e, out, err) => (e ? rej(new Error(plainSsh(String(err || e.message)))) : res(String(out)))),
  );
}

/** ssh's errors, in words. */
function plainSsh(err: string): string {
  if (/Permission denied/i.test(err)) return "The server didn't accept your SSH key. Add this Mac's public key (~/.ssh/id_ed25519.pub) to the server when you create it, then try again.";
  if (/Could not resolve|Name or service not known/i.test(err)) return "Couldn't find that server. Check the address.";
  if (/timed out|Connection refused|No route/i.test(err)) return "Couldn't reach the server. Check it's running and the address is right.";
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(err)) return "The server's identity changed since last time, so Forkspace stopped. If you rebuilt the server, remove its old line from ~/.ssh/known_hosts.";
  return err.trim().split('\n').pop() || 'SSH failed.';
}


/** Set up (or update) Forkspace on the server. Progress shows in cloudState().steps. */
export function cloudSetup(rawHost: string, fromHere = process.env.FORKSPACE_CLOUD_SRC === 'local'): CloudState {
  if (live.busy) throw new Error('Already setting up.');
  const host = cleanHost(rawHost);
  const v = version();
  live = { steps: ['Connecting'], busy: true };
  if (saved.host !== host) (closeTunnel(), (saved = { host }), keep());
  // The script goes in the command itself. With fromHere, this checkout's files come on stdin (for
  // testing a version that isn't released yet).
  const script = fs.readFileSync(path.join(ROOT, 'cloud/setup.sh'), 'utf8');
  const b64 = Buffer.from(script).toString('base64');
  const p = spawn('ssh', [...SSH, host, `f=$(mktemp) && echo ${b64} | base64 -d > "$f" && bash "$f" ${v} ${fromHere ? 'stdin' : 'github'}; r=$?; rm -f "$f"; exit $r`], { stdio: ['pipe', 'pipe', 'pipe'] });
  if (fromHere) {
    const tar = spawn('tar', ['-czf', '-', '--exclude=node_modules', '--exclude=.git', '--exclude=build', '--exclude=dist*', '--exclude=ios', '--exclude=android', '--exclude=mac', '--exclude=site', '-C', ROOT, '.'], { stdio: ['ignore', 'pipe', 'ignore'] });
    tar.stdout.pipe(p.stdin);
  } else p.stdin.end();
  let err = '';
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += String(d);
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
      const line = buf.slice(0, i);
      if (line.startsWith('::step ')) live.steps.push(line.slice(7));
      else if (line.startsWith('::error ')) live.error = line.slice(8);
      else if (line.startsWith('::done ')) saved = { host, ready: true, version: line.slice(7).trim() };
    }
  });
  p.stderr.on('data', (d) => (err = (err + String(d)).slice(-4000)));
  p.on('close', (code) => {
    live.busy = false;
    if (code === 0 && saved.ready) {
      live.steps.push('Ready');
      keep();
    } else {
      const why = plainSsh(err);
      live.error = live.error ? `${live.error} ${why}` : why || `Setup stopped (exit ${code}).`;
    }
  });
  return cloudState();
}

const freePort = () =>
  new Promise<number>((res, rej) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => res(port));
    });
    s.on('error', rej);
  });

/** The tunnel's up when its port answers. */
const answers = (port: number) =>
  new Promise<boolean>((res) => {
    const c = net.connect(port, '127.0.0.1', () => (c.end(), res(true)));
    c.on('error', () => res(false));
  });

function closeTunnel() {
  tunnel?.p.kill();
  tunnel = null;
}

/** Open the tunnel (if it isn't), and give the address of the cloud Forkspace on this Mac. */
export async function cloudOpen(): Promise<{ url: string }> {
  const host = saved.host;
  if (!host || !saved.ready) throw new Error('Set up a server first.');
  if (!tunnel || tunnel.p.exitCode != null || !(await answers(tunnel.port))) {
    closeTunnel();
    const port = await freePort();
    const p = spawn('ssh', [...SSH, '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${port}:127.0.0.1:${REMOTE_PORT}`, host], { stdio: 'ignore' });
    tunnel = { p, port };
    p.on('exit', () => tunnel?.p === p && (tunnel = null));
    let up = false;
    for (let i = 0; i < 40 && !up && p.exitCode == null; i++) await new Promise((r) => setTimeout(r, 250)), (up = await answers(port));
    if (!up) throw (closeTunnel(), new Error("Couldn't open the tunnel to the server. Check it's running."));
  }
  // Its own key, read over SSH each time: it never sits on this Mac.
  const auth = await sshRun(host, 'docker exec forkspace cat /data/home/.forkspace/auth.json');
  const token = JSON.parse(auth).token as string;
  return { url: `http://localhost:${tunnel!.port}/?t=${encodeURIComponent(token)}` };
}

/** This Mac's public SSH key, to paste into your provider when you create the server. Makes one if there's none. */
export async function cloudKey(make = false): Promise<{ key?: string }> {
  const dir = path.join(process.env.HOME || '', '.ssh');
  for (const f of ['id_ed25519.pub', 'id_ecdsa.pub', 'id_rsa.pub']) {
    try {
      return { key: fs.readFileSync(path.join(dir, f), 'utf8').trim() };
    } catch {}
  }
  if (!make) return {};
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  await new Promise<void>((res, rej) => execFile('ssh-keygen', ['-t', 'ed25519', '-N', '', '-q', '-C', 'forkspace', '-f', path.join(dir, 'id_ed25519')], (e) => (e ? rej(e) : res())));
  return { key: fs.readFileSync(path.join(dir, 'id_ed25519.pub'), 'utf8').trim() };
}

/** Forget the server here. The server itself keeps running; delete it at your provider. */
export function cloudForget() {
  closeTunnel();
  saved = {};
  live = { steps: [], busy: false };
  try {
    fs.rmSync(FILE);
  } catch {}
}

process.on('exit', closeTunnel);
