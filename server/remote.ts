import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import type { Board, ServerMsg, TurnEvent, TurnNode } from '../shared/types.ts';
import { applyAwake, awakeStatus, removeAwake, setupAwake } from './awake.ts';
import { answer, queueMessage, sayTo, startTurn, stop } from './runner.ts';
import { getBoard, getTurn, HOME, save, state } from './store.ts';

// The phone link. Forkspace never opens a port for it: it dials out to a relay, and the relay only
// passes sealed messages between this Mac and the phones you paired. Each phone shares a key with
// this Mac (X25519, then HKDF), and every message is sealed with ChaCha20-Poly1305. The relay can't
// read or forge anything; it only sees random room ids and ciphertext.
//
// The phone is a remote, never a second copy: this server stays the only writer. The phone sends
// intents ("reply to this agent", "allow that") and they run through the same code as the desktop.

const FILE = path.join(HOME, 'remote.json');
/** The relay everyone uses unless they run their own. It only ever sees sealed bytes. */
export const DEFAULT_RELAY = 'wss://forkspace-relay.fly.dev';
const PROTO = 1;
/** How long a pairing code works. */
const PAIR_MS = 10 * 60_000;
/** Messages older than this (or from the future) are refused, so recorded ones can't be replayed later. */
const SKEW_MS = 5 * 60_000;

export interface PhoneDevice {
  id: string;
  /** The phone's public key (X25519, raw, base64url). */
  pk: string;
  name: string;
  addedAt: number;
  lastSeen?: number;
}

interface Saved {
  on: boolean;
  relay: string;
  /** Proves to the relay that we are this room's Mac. The room id is a hash of it. */
  roomSecret: string;
  /** This Mac's key pair (X25519 private key, pkcs8 DER base64url; public key raw base64url). */
  sk: string;
  pk: string;
  devices: PhoneDevice[];
  /** Keep the Mac awake (lid closed too) while the link is on and a phone is paired. */
  stayAwake?: boolean;
}

const b64 = (b: Buffer) => b.toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url');

function fresh(): Saved {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  return {
    on: false,
    relay: process.env.FORKSPACE_RELAY || DEFAULT_RELAY,
    roomSecret: b64(crypto.randomBytes(32)),
    sk: b64(privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer),
    pk: b64((publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32)),
    devices: [],
  };
}

function load(): Saved {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved;
    if (s.sk && s.pk && s.roomSecret) return { ...fresh(), ...s, relay: s.relay || process.env.FORKSPACE_RELAY || DEFAULT_RELAY, devices: Array.isArray(s.devices) ? s.devices : [] };
  } catch {}
  return fresh();
}

const cfg = load();
const persist = () => fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
if (!fs.existsSync(FILE)) persist();

export const roomOf = (secret: string) => b64(crypto.createHash('sha256').update(`forkspace-room:${secret}`).digest()).slice(0, 32);

// ---- crypto (the phone app does exactly the same with CryptoKit) ----

const SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const myKey = crypto.createPrivateKey({ key: unb64(cfg.sk), format: 'der', type: 'pkcs8' });
const theirKey = (raw: string) => {
  const k = unb64(raw);
  if (k.length !== 32) throw new Error('bad key');
  return crypto.createPublicKey({ key: Buffer.concat([SPKI, k]), format: 'der', type: 'spki' });
};
const shared = (phonePk: string) => crypto.diffieHellman({ privateKey: myKey, publicKey: theirKey(phonePk) });
const hkdf = (ikm: Buffer, salt: Buffer, info: string) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), 32));

interface Keys {
  /** phone → Mac */
  in: Buffer;
  /** Mac → phone */
  out: Buffer;
}
const linkKeys = (phonePk: string): Keys => {
  const ikm = shared(phonePk);
  const salt = Buffer.from(roomOf(cfg.roomSecret));
  return { in: hkdf(ikm, salt, 'forkspace link v1 p2m'), out: hkdf(ikm, salt, 'forkspace link v1 m2p') };
};

function seal(key: Buffer, body: unknown): { n: string; c: string } {
  const n = crypto.randomBytes(12);
  const c = crypto.createCipheriv('chacha20-poly1305', key, n, { authTagLength: 16 });
  const out = Buffer.concat([c.update(JSON.stringify(body)), c.final(), c.getAuthTag()]);
  return { n: b64(n), c: b64(out) };
}

function open(key: Buffer, n: string, c: string): any {
  const box = unb64(c);
  if (box.length < 16) throw new Error('short');
  const d = crypto.createDecipheriv('chacha20-poly1305', key, unb64(n), { authTagLength: 16 });
  d.setAuthTag(box.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(box.subarray(0, -16)), d.final()]).toString('utf8'));
}

// ---- pairing ----

let pairing: { secret: string; until: number } | null = null;

export function phoneStatus() {
  return {
    on: cfg.on,
    relay: cfg.relay,
    connected: relayUp,
    devices: cfg.devices.map(({ id, name, addedAt, lastSeen }) => ({ id, name, addedAt, lastSeen, online: [...peers.values()].some((p) => p.dev === id) })),
    pairing: pairing && pairing.until > Date.now() ? { link: pairLink(), until: pairing.until } : null,
    awake: { ...awakeStatus(), want: !!cfg.stayAwake },
  };
}

const pairLink = () =>
  pairing
    ? `forkspace://pair?${new URLSearchParams({ v: String(PROTO), r: cfg.relay, room: roomOf(cfg.roomSecret), k: cfg.pk, p: pairing.secret, n: macName() })}`
    : '';

/** The Mac's own name ("Nikhil's MacBook Pro"), as the phone shows it. */
let nameCache = '';
const macName = () => {
  if (!nameCache) {
    try {
      nameCache = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim();
    } catch {}
    if (!nameCache) nameCache = os.hostname().replace(/\.local$/, '');
    nameCache = nameCache.slice(0, 40);
  }
  return nameCache;
};

const wantAwake = () => cfg.on && !!cfg.stayAwake && cfg.devices.length > 0;
setInterval(() => applyAwake(wantAwake()), 60_000).unref();

export async function phoneAction(a: { action: 'on' | 'off' | 'relay' | 'pair' | 'cancelPair' | 'remove' | 'awakeOn' | 'awakeOff' | 'awakeSetup' | 'awakeRemove'; relay?: string; id?: string }) {
  switch (a.action) {
    case 'awakeSetup':
      await setupAwake();
      cfg.stayAwake = true;
      break;
    case 'awakeRemove':
      await removeAwake();
      cfg.stayAwake = false;
      break;
    case 'awakeOn':
      cfg.stayAwake = true;
      break;
    case 'awakeOff':
      cfg.stayAwake = false;
      break;
    case 'on':
      if (!cfg.relay) throw new Error('Add a relay address first.');
      cfg.on = true;
      break;
    case 'off':
      cfg.on = false;
      pairing = null;
      break;
    case 'relay': {
      const r = String(a.relay ?? '').trim().replace(/\/+$/, '') || DEFAULT_RELAY;
      if (r && !/^wss?:\/\/[^\s/]+/.test(r)) throw new Error('The relay address starts with wss://');
      if (r.startsWith('ws://') && !/^ws:\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(r)) throw new Error('Use wss:// for a relay on the internet.');
      cfg.relay = r;
      break;
    }
    case 'pair':
      if (!cfg.on) throw new Error('Turn on the phone link first.');
      pairing = { secret: b64(crypto.randomBytes(24)), until: Date.now() + PAIR_MS };
      break;
    case 'cancelPair':
      pairing = null;
      break;
    case 'remove': {
      cfg.devices = cfg.devices.filter((d) => d.id !== a.id);
      for (const [peer, p] of peers) if (p.dev === a.id) sendRaw(peer, null), peers.delete(peer);
      break;
    }
  }
  persist();
  connect();
  applyAwake(wantAwake());
  changed();
  return phoneStatus();
}

// ---- the relay connection ----

let ws: WebSocket | null = null;
let relayUp = false;
let retry = 0;
let retryTimer: NodeJS.Timeout | null = null;
let statusFn: () => void = () => {};
export const setPhoneStatusHook = (fn: () => void) => (statusFn = fn);
const changed = () => statusFn();

interface Peer {
  /** The paired phone this relay connection turned out to be. */
  dev?: string;
  keys?: Keys;
  /** The agent whose page is open on the phone. */
  watching?: string;
}
const peers = new Map<string, Peer>();

function connect() {
  const want = cfg.on && cfg.relay ? `${cfg.relay}/mac?s=${encodeURIComponent(cfg.roomSecret)}` : '';
  if (ws && (ws as any)._fsUrl === want) return;
  if (ws) {
    ws.removeAllListeners();
    ws.on('error', () => {});
    ws.terminate();
    ws = null;
  }
  relayUp = false;
  peers.clear();
  if (retryTimer) clearTimeout(retryTimer), (retryTimer = null);
  if (!want) return;
  const sock = new WebSocket(want, { maxPayload: 2 * 1024 * 1024, handshakeTimeout: 15_000 });
  (sock as any)._fsUrl = want;
  ws = sock;
  let pinger: NodeJS.Timeout | null = null;
  sock.on('open', () => {
    relayUp = true;
    retry = 0;
    changed();
    pinger = setInterval(() => sock.ping(), 25_000);
  });
  sock.on('message', (raw) => {
    let m: any;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (m?.t === 'join' && typeof m.p === 'string') peers.set(m.p, {});
    else if (m?.t === 'leave') peers.delete(m.p), changed();
    else if (m?.t === 'msg' && typeof m.p === 'string' && typeof m.d === 'string') onPeer(m.p, m.d);
  });
  sock.on('close', () => {
    if (pinger) clearInterval(pinger);
    if (ws !== sock) return;
    relayUp = false;
    ws = null;
    peers.clear();
    changed();
    // Back off up to a minute, with jitter so a relay restart isn't hit by every Mac at once.
    const wait = Math.min(60_000, 1000 * 2 ** retry++) * (0.7 + Math.random() * 0.6);
    retryTimer = setTimeout(connect, wait);
  });
  sock.on('error', () => {});
}

/** Send to one phone, sealed. `null` tells the relay to drop that phone. */
function sendRaw(peer: string, d: string | null) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(d === null ? { t: 'kick', p: peer } : { t: 'msg', p: peer, d }));
}

function tell(peer: string, body: Record<string, unknown>) {
  const p = peers.get(peer);
  if (!p?.keys) return;
  sendRaw(peer, JSON.stringify({ v: PROTO, ...seal(p.keys.out, { ...body, at: Date.now() }) }));
}

/** Recent message ids, so a resent command (after a dropped connection) runs once. */
const seen = new Map<string, { at: number; reply: Record<string, unknown> }>();
const remember = (id: string, reply: Record<string, unknown>) => {
  seen.set(id, { at: Date.now(), reply });
  if (seen.size > 2000) for (const k of [...seen.keys()].slice(0, 500)) seen.delete(k);
};

function onPeer(peer: string, d: string) {
  let env: any;
  try {
    env = JSON.parse(d);
  } catch {
    return;
  }
  if (env?.v !== PROTO || typeof env.n !== 'string' || typeof env.c !== 'string') return;
  const p = peers.get(peer) ?? {};
  peers.set(peer, p);

  // A new phone answering a pairing code: it proves it saw the code by sealing with a key mixed from it.
  if (typeof env.pair === 'string') {
    if (!pairing || pairing.until < Date.now()) return sendRaw(peer, JSON.stringify({ v: PROTO, err: 'pair-expired' }));
    let body: any;
    try {
      body = open(hkdf(shared(env.pair), unb64(pairing.secret), 'forkspace pair v1'), env.n, env.c);
    } catch {
      return sendRaw(peer, JSON.stringify({ v: PROTO, err: 'pair-failed' }));
    }
    pairing = null;
    const dev: PhoneDevice = { id: b64(crypto.createHash('sha256').update(unb64(env.pair)).digest()).slice(0, 16), pk: env.pair, name: String(body?.name || 'Phone').slice(0, 60), addedAt: Date.now() };
    cfg.devices = [...cfg.devices.filter((x) => x.id !== dev.id), dev];
    persist();
    p.dev = dev.id;
    p.keys = linkKeys(dev.pk);
    tell(peer, { op: 'paired', mac: macName(), device: dev.id });
    applyAwake(wantAwake());
    changed();
    return;
  }

  const dev = cfg.devices.find((x) => x.id === env.dev);
  if (!dev) return sendRaw(peer, JSON.stringify({ v: PROTO, err: 'unknown-device' }));
  const keys = p.dev === dev.id && p.keys ? p.keys : linkKeys(dev.pk);
  let m: any;
  try {
    m = open(keys.in, env.n, env.c);
  } catch {
    return;
  }
  if (typeof m?.at !== 'number' || Math.abs(Date.now() - m.at) > SKEW_MS || typeof m.id !== 'string') return;
  if (!p.dev) {
    p.dev = dev.id;
    p.keys = keys;
    changed();
  }
  dev.lastSeen = Date.now();
  const again = seen.get(m.id);
  if (again) return tell(peer, again.reply);
  run(peer, p, m).then(
    (out) => {
      const reply = { op: 'ack', re: m.id, ok: true, ...(out ?? {}) };
      if (m.op !== 'hello' && m.op !== 'watch') remember(m.id, reply);
      tell(peer, reply);
    },
    (err) => {
      const reply = { op: 'ack', re: m.id, ok: false, error: String(err?.message ?? err) };
      remember(m.id, reply);
      tell(peer, reply);
    },
  );
}

// ---- what the phone sees ----
// Titles, states, what Claude said and one line per tool. Never file contents or diffs.

type Stage = 'needs' | 'working' | 'failed' | 'ready';

const roots = () => state.nodes.filter((n): n is TurnNode => n.kind === 'turn' && !n.parentId && !n.completed && !n.discarded);

/** Every step under an agent's first step. */
function stepsOf(root: TurnNode): TurnNode[] {
  const kids = new Map<string, TurnNode[]>();
  for (const n of state.nodes) if (n.kind === 'turn' && n.parentId) (kids.get(n.parentId) ?? kids.set(n.parentId, []).get(n.parentId)!).push(n);
  const out: TurnNode[] = [];
  const walk = (n: TurnNode) => {
    out.push(n);
    for (const k of kids.get(n.id) ?? []) walk(k);
  };
  walk(root);
  return out;
}

/** The step a new message continues from: the one that ran last. */
const tipOf = (steps: TurnNode[]) => steps.reduce((a, b) => (b.createdAt >= a.createdAt ? b : a));

function stageOf(steps: TurnNode[]): Stage {
  if (steps.some((s) => s.status === 'waiting' || s.pending)) return 'needs';
  if (steps.some((s) => s.status === 'running')) return 'working';
  return tipOf(steps).status === 'error' ? 'failed' : 'ready';
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Markdown marks out, for a one-line preview. */
const plain = (s: string) =>
  s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s?)/gm, '');

function agentRow(root: TurnNode) {
  const steps = stepsOf(root);
  const tip = tipOf(steps);
  const last = [...tip.events].reverse().find((e) => e.t === 'text') as { text: string } | undefined;
  return {
    id: root.id,
    project: root.boardId,
    title: oneLine(root.title || root.prompt, 90),
    stage: stageOf(steps),
    at: tip.finishedAt ?? tip.createdAt,
    last: (() => {
      const ask = steps.find((s) => s.pending)?.pending;
      if (ask) return oneLine(`Wants to use ${ask.toolName}${ask.input.command ? `: ${ask.input.command}` : ''}`, 160);
      return oneLine(plain(last ? last.text : tip.prompt), 160);
    })(),
  };
}

const projects = () => state.boards.map((b: Board) => ({ id: b.id, name: b.name }));

function shortTool(e: Extract<TurnEvent, { t: 'tool' }>, cwd: string) {
  const i = (e.input ?? {}) as Record<string, any>;
  const rel = (p: unknown) => (typeof p === 'string' ? (p.startsWith(cwd) ? p.slice(cwd.length).replace(/^\//, '') : path.basename(p)) : '');
  const what =
    e.name === 'Bash'
      ? oneLine(String(i.command ?? ''), 200)
      : ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(e.name)
        ? rel(i.file_path ?? i.notebook_path)
        : e.name === 'Grep' || e.name === 'Glob'
          ? oneLine(String(i.pattern ?? ''), 120)
          : e.name === 'Task' || e.name === 'Agent'
            ? oneLine(String(i.description ?? ''), 120)
            : e.name === 'WebFetch' || e.name === 'WebSearch'
              ? oneLine(String(i.url ?? i.query ?? ''), 160)
              : '';
  return { k: 'tool', name: e.name, what, err: e.isError ? true : undefined, open: e.result === undefined ? true : undefined };
}

/** Up to the last 120 things on an agent's current path, newest last. */
function detail(rootId: string) {
  const root = getTurn(rootId);
  if (!root || root.parentId) return null;
  const steps = stepsOf(root);
  const tip = tipOf(steps);
  const pathNodes: TurnNode[] = [];
  for (let n: TurnNode | undefined = tip; n; n = n.parentId ? getTurn(n.parentId) : undefined) pathNodes.unshift(n);
  const cwd = getBoard(root.boardId)?.cwd ?? '';
  const items: Record<string, unknown>[] = [];
  for (const s of pathNodes) {
    items.push({ k: 'you', text: oneLine(s.prompt, 4000), step: s.id });
    for (const e of s.events) {
      if (e.t === 'text') {
        const prev = items[items.length - 1];
        if (prev?.k === 'said') prev.text = `${prev.text}${e.text}`;
        else items.push({ k: 'said', text: e.text });
      } else if (e.t === 'you') items.push({ k: 'you', text: oneLine(e.text, 4000) });
      else if (e.t === 'tool') items.push(shortTool(e, cwd));
    }
    if (s.status === 'error' && s.error) items.push({ k: 'error', text: oneLine(s.error, 600) });
    if (s.diffStat?.files) items.push({ k: 'changed', files: s.diffStat.files, add: s.diffStat.insertions, del: s.diffStat.deletions });
  }
  for (const it of items) if (typeof it.text === 'string' && it.text.length > 6000) it.text = `${it.text.slice(0, 6000)}…`;
  const waiting = steps.find((s) => s.pending);
  const p = waiting?.pending;
  return {
    agent: agentRow(root),
    items: items.slice(-120),
    pending: p
      ? {
          step: waiting!.id,
          requestId: p.requestId,
          tool: p.toolName,
          what: oneLine(String(p.input.command ?? p.input.file_path ?? p.input.url ?? JSON.stringify(p.input)), 600),
          why: p.safety,
          risk: p.explain?.risk,
        }
      : null,
    queued: tip.queued?.length ?? 0,
  };
}

// ---- what the phone can ask for ----

async function run(peer: string, p: Peer, m: any): Promise<Record<string, unknown> | void> {
  const text = typeof m.text === 'string' ? m.text.trim().slice(0, 20_000) : '';
  const root = typeof m.agent === 'string' ? getTurn(m.agent) : undefined;
  const needRoot = () => {
    if (!root || root.parentId) throw new Error('That agent is gone from your Mac.');
    return root;
  };
  switch (m.op) {
    case 'hello':
      return { mac: macName(), projects: projects(), agents: roots().map(agentRow) };
    case 'watch':
      p.watching = needRoot().id;
      return { ...detail(p.watching) };
    case 'unwatch':
      p.watching = undefined;
      return;
    case 'send': {
      if (!text) throw new Error('Type a message first.');
      // Always the agent's latest step, whatever the phone last saw: a stale screen can't fork by accident.
      const tip = tipOf(stepsOf(needRoot()));
      if (tip.status === 'running' || tip.status === 'waiting') {
        if (sayTo(tip, text, [])) return { note: 'Sent. It reads it now.' };
        queueMessage(tip, text, { x: tip.position.x, y: tip.position.y + 300 });
        return { note: 'It is busy. Your message runs next.' };
      }
      await startTurn(tip.boardId, tip.id, text, { x: tip.position.x, y: tip.position.y + 300 });
      return { note: 'Sent.' };
    }
    case 'new': {
      if (!text) throw new Error('Say what to do first.');
      const board = getBoard(String(m.project));
      if (!board) throw new Error('That project is gone from your Mac.');
      const low = state.nodes.filter((n) => n.boardId === board.id).reduce((y, n) => Math.max(y, n.position.y), 0);
      const node = await startTurn(board.id, null, text, { x: 0, y: low + 400 });
      return { agent: node.id, note: 'Started.' };
    }
    case 'stop': {
      const steps = stepsOf(needRoot()).filter((s) => s.status === 'running' || s.status === 'waiting');
      if (!steps.length) return { note: 'It had already stopped.' };
      for (const s of steps) stop(s.id);
      return { note: 'Stopped.' };
    }
    case 'answer': {
      const step = getTurn(String(m.step));
      if (!step || step.pending?.requestId !== m.requestId) return { note: 'Already answered on your Mac.' };
      if (m.decision !== 'allow' && m.decision !== 'deny') throw new Error('Allow or deny only.');
      answer(step.id, m.requestId, m.decision, undefined, m.decision === 'deny' && text ? text : undefined);
      return { note: m.decision === 'allow' ? 'Allowed.' : 'Denied.' };
    }
    case 'done': {
      const r = needRoot();
      r.completed = true;
      save();
      emitOut({ type: 'node', node: r });
      return { note: 'Marked done.' };
    }
    case 'bye': {
      cfg.devices = cfg.devices.filter((d) => d.id !== p.dev);
      persist();
      applyAwake(wantAwake());
      changed();
      return;
    }
  }
  throw new Error('This Mac does not know that yet. Update Forkspace on your Mac.');
}

// ---- keeping phones current ----

let emitOut: (m: ServerMsg) => void = () => {};
const pendingRows = new Set<string>();
const pendingGone = new Set<string>();
let flushTimer: NodeJS.Timeout | null = null;

/** Called with everything the server broadcasts; phones get the parts that matter to them, batched. */
export function phoneHear(msg: ServerMsg, broadcast: (m: ServerMsg) => void) {
  emitOut = broadcast;
  if (!relayUp || ![...peers.values()].some((p) => p.keys)) return;
  if (msg.type === 'node' && msg.node.kind === 'turn') {
    let r: TurnNode | undefined = msg.node;
    while (r?.parentId) r = getTurn(r.parentId);
    if (r) (r.completed || r.discarded ? pendingGone : pendingRows).add(r.id);
  } else if (msg.type === 'nodesDeleted') for (const id of msg.ids) pendingGone.add(id);
  else if (msg.type === 'board' || msg.type === 'boardDeleted') pendingRows.add('*projects');
  else return;
  if (!flushTimer) flushTimer = setTimeout(flush, 350);
}

function flush() {
  flushTimer = null;
  const agents = [...pendingRows]
    .map((id) => getTurn(id))
    .filter((r): r is TurnNode => !!r && !r.parentId && !r.completed && !r.discarded)
    .map(agentRow);
  const gone = [...pendingGone].filter((id) => !pendingRows.has(id) || !getTurn(id));
  const withProjects = pendingRows.has('*projects');
  for (const [peer, p] of peers) {
    if (!p.keys) continue;
    tell(peer, { op: 'agents', agents, gone, ...(withProjects ? { projects: projects() } : {}) });
    if (p.watching && pendingRows.has(p.watching)) tell(peer, { op: 'detail', ...detail(p.watching) });
  }
  pendingRows.clear();
  pendingGone.clear();
}

export function startPhoneLink(broadcast: (m: ServerMsg) => void) {
  emitOut = broadcast;
  connect();
  applyAwake(wantAwake());
}
