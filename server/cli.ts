// `forkspace pair` and `forkspace status`: for a Forkspace with no screen (a cloud machine, a box
// at home). They talk to the Forkspace already running here, the way the app does, with the
// sign-in token only this user account can read.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

// The same folder the server uses (store.ts), worked out here so the state itself is never loaded.
const HOME = process.env.FORKSPACE_HOME || path.join(os.homedir(), '.forkspace');

const PORT = Number(process.env.FORKSPACE_PORT || 4747);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Status = {
  on: boolean;
  relay?: string;
  connected: boolean;
  devices: { id: string; name: string; online: boolean; lastSeen?: number }[];
  pairing: { link: string; until: number } | null;
};

async function open() {
  let token: string;
  try {
    token = JSON.parse(fs.readFileSync(path.join(HOME, 'auth.json'), 'utf8')).token;
  } catch {
    throw new Error(`Forkspace hasn't started here yet. Start it, then run this again.`);
  }
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?t=${encodeURIComponent(token)}`);
  await new Promise<void>((ok, no) => {
    ws.once('open', () => ok());
    ws.once('error', () => no(new Error(`Forkspace isn't running on port ${PORT}. Start it, then run this again.`)));
  });
  let n = 0;
  const waits = new Map<string, (m: any) => void>();
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.type === 'reply') waits.get(m.reqId)?.(m);
  });
  const ask = <T>(msg: Record<string, unknown>) =>
    new Promise<T>((ok, no) => {
      const reqId = `cli${++n}`;
      const t = setTimeout(() => no(new Error('Forkspace didn’t answer.')), 30_000);
      waits.set(reqId, (m) => (clearTimeout(t), waits.delete(reqId), m.ok ? ok(m.data as T) : no(new Error(m.error ?? 'That didn’t work.'))));
      ws.send(JSON.stringify({ ...msg, reqId }));
    });
  return { ask, close: () => ws.close() };
}

/** The pairing link as a QR code in the terminal, if qrencode is here. */
function qr(text: string) {
  try {
    return execFileSync('qrencode', ['-t', 'ANSIUTF8', '-m', '2', text], { encoding: 'utf8' });
  } catch {
    return '';
  }
}

const ago = (t?: number) => (!t ? 'never' : Date.now() - t < 90_000 ? 'just now' : `${Math.round((Date.now() - t) / 60_000)} min ago`);

async function pair() {
  const f = await open();
  try {
    let s = await f.ask<Status>({ type: 'phone' });
    if (!s.relay) s = await f.ask<Status>({ type: 'phone', action: 'relay', relay: '' });
    if (!s.on) s = await f.ask<Status>({ type: 'phone', action: 'on' });
    for (let i = 0; i < 40 && !s.connected; i++) (await wait(500)), (s = await f.ask<Status>({ type: 'phone' }));
    if (!s.connected) throw new Error(`Can't reach the relay (${s.relay}). Check this machine can reach the internet on port 443.`);
    const before = new Set(s.devices.map((d) => d.id));
    s = await f.ask<Status>({ type: 'phone', action: 'pair' });
    const link = s.pairing?.link;
    if (!link) throw new Error('Forkspace didn’t make a pairing link.');
    const code = qr(link);
    console.log(code ? `\nScan this with the Forkspace app on your phone (Pair a Mac → Scan):\n\n${code}` : '\nOpen this on your phone, or paste it into the Forkspace app:');
    console.log(`${link}\n\nIt works once, for the next few minutes. Waiting for your phone… (Ctrl+C to stop)`);
    while (s.pairing && s.pairing.until > Date.now()) {
      await wait(1500);
      s = await f.ask<Status>({ type: 'phone' });
      const added = s.devices.find((d) => !before.has(d.id));
      if (added) return console.log(`\nPaired with ${added.name}. Your phone can reach this Forkspace now.`);
    }
    throw new Error('The pairing link ran out. Run forkspace pair again.');
  } finally {
    f.close();
  }
}

async function status() {
  const f = await open();
  try {
    const s = await f.ask<Status>({ type: 'phone' });
    console.log(`Forkspace is running on 127.0.0.1:${PORT}.`);
    console.log(`Phone link: ${!s.on ? 'off (run forkspace pair to turn it on)' : s.connected ? `on, connected to ${s.relay}` : `on, can't reach ${s.relay} yet`}`);
    if (!s.devices.length) console.log('Phones: none paired yet.');
    else for (const d of s.devices) console.log(`  ${d.name}: ${d.online ? 'online' : `last seen ${ago(d.lastSeen)}`}`);
  } finally {
    f.close();
  }
}

const HELP = `forkspace          start Forkspace
forkspace pair     pair a phone with the Forkspace running here
forkspace status   what's running and which phones are paired`;

export async function cli(cmd: string) {
  const run = cmd === 'pair' ? pair : cmd === 'status' ? status : null;
  if (!run) return console.log(HELP);
  await run().catch((e) => {
    console.error(String(e?.message ?? e));
    process.exitCode = 1;
  });
}
