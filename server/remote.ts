import { loggedOut, outOfUsage, sameModel } from '../shared/limits.ts';
import type { ModelChoice } from '../shared/types.ts';
import { DIAGRAM_TOOL, NOTE_TOOL, diagramProblem } from './journal.ts';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { prOwner } from './prline.ts';
import { fromReview } from '../shared/review.ts';
import { awaitsBuild, BUILD_IT } from '../shared/plan.ts';
import { ringText } from '../shared/clock.ts';
import { byForkspace, fromGitHub, prLabel, prNeeds, prsHere } from '../shared/pr.ts';
import { lineStage, prsOf, worst } from '../shared/stage.ts';
import { isQuiet, repeatAsk, standing, whenText } from '../shared/repeat.ts';
import { learnOn, type Board, type Clock, type Diagram, type Repeat, type ServerMsg, type StepReview, type TurnEvent, type TurnNode } from '../shared/types.ts';
import { phoneShot } from './shots.ts';
import { forgetJars, MAX_UPLOAD, previewFetch, previewHome, previewLabel, previewTarget } from './preview.ts';
import { applyAwake, awakeStatus, removeAwake, setupAwake } from './awake.ts';
import { saveAttachment } from './attachments.ts';
import type { CloudState } from './cloud.ts';
import { runsFor } from './runs.ts';
import { fitDiff, trimItems } from './phonefit.ts';
import { answer, stop } from './runner.ts';
import { getBoard, getBranch, getTurn, HOME, state } from './store.ts';
import { editsFrom, todoKey, type TodoEdits } from './todomerge.ts';
import { listTerminals, peekTerminal, readTerminal, restartTerminal, termInfo, wipeTerminal, writeTerminal } from './terminal.ts';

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
  /** Where Apple delivers this phone's notifications (its APNs device token). */
  apns?: string;
  apnsEnv?: 'sandbox' | 'production';
  /** Where Google delivers this phone's notifications (an Android phone's Firebase token). */
  fcm?: string;
  /** Which notifications it wants when the app is closed. */
  notify?: { needs: boolean; done: boolean };
  /** What this phone's app knows how to hear (phones from 0.209): 'ring' for a timer's notification. */
  hears?: string[];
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
  /** Phones removed here, kept so each can be told in a sealed message the relay can't fake. */
  removed?: { id: string; pk: string }[];
  /** Keep the Mac awake (lid closed too) while the link is on and a phone is paired. */
  stayAwake?: boolean;
  /** Send code (command output, edits, diffs) to the phone. Off: the phone sees only what the agents say. */
  showCode?: boolean;
  /** Let the phone run commands in an agent's terminal on this Mac. */
  allowRun?: boolean;
  /** Let the phone open each project's app (its app address on this Mac). Off until you turn it on. */
  allowPreview?: boolean;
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
    showCode: cfg.showCode !== false,
    allowRun: cfg.allowRun !== false,
    allowPreview: cfg.allowPreview === true,
  };
}

const pairLink = () =>
  pairing
    ? `forkspace://pair?${new URLSearchParams({ v: String(PROTO), r: cfg.relay, room: roomOf(cfg.roomSecret), k: cfg.pk, p: pairing.secret, n: macName() })}`
    : '';

/** The Mac's own name ("Sam's MacBook Pro"), as the phone shows it. */
let nameCache = '';
const macName = () => {
  // A cloud copy has no computer name worth showing: it's named where it's set up.
  if (!nameCache) nameCache = (process.env.FORKSPACE_NAME ?? '').trim();
  if (!nameCache && process.platform === 'darwin') {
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

export async function phoneAction(a: { action: 'on' | 'off' | 'relay' | 'pair' | 'cancelPair' | 'remove' | 'awakeOn' | 'awakeOff' | 'awakeSetup' | 'awakeRemove' | 'showCodeOn' | 'showCodeOff' | 'runOn' | 'runOff' | 'previewOn' | 'previewOff'; relay?: string; id?: string }) {
  switch (a.action) {
    case 'runOn':
    case 'runOff':
      cfg.allowRun = a.action === 'runOn';
      persist();
      changed();
      for (const [peer, p] of peers) if (p.keys) tell(peer, { op: 'reload' });
      return phoneStatus();
    case 'previewOn':
    case 'previewOff':
      cfg.allowPreview = a.action === 'previewOn';
      if (!cfg.allowPreview) forgetJars();
      persist();
      changed();
      for (const [peer, p] of peers) if (p.keys) tell(peer, { op: 'reload' });
      return phoneStatus();
    case 'showCodeOn':
    case 'showCodeOff':
      cfg.showCode = a.action === 'showCodeOn';
      persist();
      changed();
      for (const [peer, p] of peers) if (p.keys) tell(peer, { op: 'reload' });
      return phoneStatus();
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
      const gone = cfg.devices.find((d) => d.id === a.id);
      if (gone) cfg.removed = [...(cfg.removed ?? []).filter((x) => x.id !== gone.id), { id: gone.id, pk: gone.pk }].slice(-20);
      cfg.devices = cfg.devices.filter((d) => d.id !== a.id);
      forgetJars(`${a.id}:`);
      for (const [peer, p] of peers) if (p.dev === a.id) tell(peer, { op: 'removed' }), sendRaw(peer, null), peers.delete(peer);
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
  /** The last page sent, so an unchanged one isn't sent again. */
  lastDetail?: string;
  /** The phone takes just the steps that changed (newer phones say so when they open a page). */
  delta?: boolean;
  /** Each step of the last page sent, as sent, so the next update can leave out the same ones. */
  sentSteps?: Map<string, string>;
  /** The branch of that agent the phone is on. Unset: the one that ran last. */
  branch?: string;
  /** Earlier steps the phone asked to see, beyond the last 10. */
  more?: number;
  /** The phone knows 'pendingElsewhere'. */
  elsewhere?: boolean;
  /** What the phone's app knows how to hear (0.209): 'live' for a running command's output. */
  hears?: Set<string>;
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
    // What couldn't go out while the relay was away goes now. Phones that are open get a moment to join first.
    setTimeout(() => ws === sock && sendOwed(), 4000).unref();
  });
  sock.on('message', (raw) => {
    let m: any;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (m?.t === 'join' && typeof m.p === 'string') {
      const p: Peer = {};
      peers.set(m.p, p);
      // Every place in the room is for a paired phone. One that never says who it is gives its place back.
      setTimeout(() => peers.get(m.p) === p && !p.dev && (sendRaw(m.p, null), peers.delete(m.p)), 15_000).unref();
    }
    else if (m?.t === 'leave') peers.delete(m.p), changed();
    else if (m?.t === 'msg' && typeof m.p === 'string' && typeof m.d === 'string') onPeer(m.p, m.d);
    else if (m?.t === 'pushGone' && typeof m.tok === 'string') {
      for (const d of cfg.devices) {
        if (d.apns === m.tok) delete d.apns;
        if (d.fcm === m.tok) delete d.fcm;
      }
      persist();
    }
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

/** Commands that only look: asking twice is harmless, and answers can be big. */
/** What the phone calls this machine: a cloud copy runs on a server, not a Mac. */
const MAC = process.env.FORKSPACE_IN_CONTAINER ? 'server' : 'Mac';
const LOOKS = ['hello', 'watch', 'diff', 'models', 'shot', 'history', 'peek', 'terms', 'mentions', 'weatherFind', 'weatherGet'];
/** Commands running now: a second copy of one waits for the first one's answer. */
const inFlight = new Set<string>();
const answerTo = new Map<string, string>();
/** Ids of what phones had this Mac do lately, kept on disk: after a restart, an old message sent again still does nothing. */
const RAN_FILE = path.join(HOME, 'phone-ran.json');
interface Ran {
  at: number;
  done: boolean;
  /** Why it was refused: a copy sent again hears the same, not "Already done". */
  error?: string;
  /** A preview request: only kept while a copy of it could still be accepted. */
  short?: boolean;
}
const ran = new Map<string, Ran>();
/** A phone keeps what it couldn't send for 24 hours, so a copy can come that late. */
const RAN_KEEP = 25 * 3_600_000;
try {
  for (const [id, at, done, error, short] of JSON.parse(fs.readFileSync(RAN_FILE, 'utf8'))) ran.set(id, { at, done, error: error || undefined, short: short || undefined });
} catch {}
function noteRan(id: string, done: boolean, extra: { error?: string; short?: boolean } = {}) {
  ran.set(id, { at: ran.get(id)?.at ?? Date.now(), done, ...extra });
  for (const [k, v] of ran) if (Date.now() - v.at > (v.short ? SKEW_MS * 2 : RAN_KEEP)) ran.delete(k);
  try {
    fs.writeFileSync(RAN_FILE, JSON.stringify([...ran].map(([k, v]) => [k, v.at, v.done, v.error ?? 0, v.short ? 1 : 0])), { mode: 0o600 });
  } catch {}
}
/** Recent message ids, so a resent command (after a dropped connection) runs once. */
const seen = new Map<string, { at: number; reply: Record<string, unknown> }>();
const remember = (id: string, reply: Record<string, unknown>) => {
  seen.set(id, { at: Date.now(), reply });
  noteRan(id, true, reply.ok === false ? { error: String(reply.error ?? '').slice(0, 300) } : {});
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
  if (!dev) {
    // A phone removed here is told so under its own key: only this Mac can make that message.
    // The plain error after it is for older phone apps. Newer ones no longer unpair on it.
    const gone = typeof env.dev === 'string' ? cfg.removed?.find((x) => x.id === env.dev) : undefined;
    if (gone) {
      try {
        sendRaw(peer, JSON.stringify({ v: PROTO, ...seal(linkKeys(gone.pk).out, { op: 'removed', at: Date.now() }) }));
      } catch {}
    }
    return sendRaw(peer, JSON.stringify({ v: PROTO, err: 'unknown-device' }));
  }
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
  // The app preview has its own path: big answers, many at once, never replayed.
  if (m.op === 'webCancel') return void webCancel(String(m.re));
  if (m.op === 'web') {
    // Not replayed: the relay could send the same sealed request again within SKEW_MS.
    if (webSeen.has(m.id) || ran.has(m.id)) return;
    if (!['GET', 'HEAD'].includes(String(m.method ?? 'GET').toUpperCase())) noteRan(m.id, true, { short: true });
    webSeen.set(m.id, Date.now());
    if (webSeen.size > 4000) for (const [k, at] of webSeen) if (Date.now() - at > SKEW_MS * 2) webSeen.delete(k);
    return void web(peer, p, m);
  }
  const again = seen.get(m.id);
  if (again) return tell(peer, again.reply);
  // The first copy is still at it: its answer goes to the phone's newest connection.
  if (inFlight.has(m.id)) return void (answerTo.set(m.id, peer));
  if (!LOOKS.includes(m.op)) {
    const before = ran.get(m.id);
    if (before) return tell(peer, before.error ? { op: 'ack', re: m.id, ok: false, error: before.error } : before.done ? { op: 'ack', re: m.id, ok: true, note: 'Already done.' } : { op: 'ack', re: m.id, ok: false, error: 'Forkspace restarted while doing this. Check before you send it again.' });
    noteRan(m.id, false);
    inFlight.add(m.id);
  }
  const respond = (reply: Record<string, unknown>) => {
    inFlight.delete(m.id);
    const to = answerTo.get(m.id) ?? peer;
    answerTo.delete(m.id);
    tell(to, reply);
  };
  run(peer, p, m).then(
    (out) => {
      tellDesk(m, out);
      const reply = { op: 'ack', re: m.id, ok: true, ...(out ?? {}) };
      if (!LOOKS.includes(m.op)) remember(m.id, reply);
      respond(reply);
    },
    (err) => {
      const reply = { op: 'ack', re: m.id, ok: false, error: String(err?.message ?? err) };
      if (!LOOKS.includes(m.op)) remember(m.id, reply);
      respond(reply);
    },
  );
}

/** What the phone just changed, said on the desktop so working on both at once isn't confusing. */
const PHONE_DID: Record<string, string> = {
  send: 'replied to',
  sendQueued: 'sent the waiting message in',
  new: 'started',
  stop: 'stopped',
  answer: 'answered',
  done: 'marked done',
  reopen: 'reopened',
  discard: 'discarded',
  keep: 'kept the work from',
  rename: 'renamed',
  build: 'started building the plan in',
  memo: 'changed the note on',
  run: 'ran a command in',
  termRestart: 'restarted a terminal in',
  termInput: 'typed into a terminal in',
  termClear: 'cleared a terminal in',
  branch: 'branched',
  challenge: 'started a review of',
  save: 'saved a note from',
};
function tellDesk(m: any, out: Out | void) {
  let verb = PHONE_DID[m.op];
  if (m.op === 'team' && (m.action === 'approve' || m.action === 'resume' || m.action === 'stop')) verb = m.action === 'approve' ? 'approved the brief in' : m.action === 'resume' ? 'carried on the team in' : 'stopped the team in';
  if (m.op === 'pr' && (m.action === 'link' || m.action === 'unlink' || m.action === 'fix')) verb = m.action === 'fix' ? 'asked for a pull request fix in' : `${m.action}ed a pull request in`;
  if (m.op === 'project') verb = m.patch && ('todos' in m.patch || 'todoEdits' in m.patch) ? 'changed the to-dos in' : 'changed the settings of';
  if (!verb) return;
  const made = m.op === 'new' ? (out as { data?: { agent?: string } } | undefined)?.data?.agent : undefined;
  const root = getTurn(made ?? String(m.agent ?? ''));
  const board = m.op === 'project' ? getBoard(String(m.project)) : undefined;
  const what = root ? `“${oneLine(root.title || root.prompt, 50)}”` : board ? board.name : m.op === 'save' ? 'your phone' : '';
  emitOut({ type: 'phoneDid', text: `Your phone ${verb}${what ? ` ${what}` : ''}`.replace(/ from your phone$/, ''), rootId: root && !root.parentId ? root.id : undefined });
}

// ---- your app on the phone ----
// Each request the phone's web view makes comes here as { op: 'web' }. The answer goes back as an
// ack with the status, headers and the first part of the body, then one 'webPart' per further part.
// Parts are paced: the relay closes a connection that sends more than 40 messages a second, and
// that would cut off everything else on the link too.

/** Raw bytes per message. Sealed and encoded twice it stays well under the relay's 2 MB. */
const WEB_PART = 512 * 1024;
/** Requests one phone may have open at once. The phone itself keeps to 6. */
const WEB_AT_ONCE = 8;
/** Messages a second the preview may use, leaving room for the rest of the link. */
const WEB_RATE = 20;
/** Bytes waiting to go before new requests are turned away. */
const WEB_QUEUED_MAX = 48 * 1024 * 1024;

const webOpen = new Map<string, number>();
/** Ids of preview requests already run, so a resent copy runs nothing. */
const webSeen = new Map<string, number>();
/** Requests still being fetched, so the phone can call one off. */
const webAborts = new Map<string, AbortController>();
/** Bytes waiting in the relay socket before the preview holds back, so the rest of the link keeps moving. */
const WEB_BUFFERED_MAX = 4 * 1024 * 1024;
/** Still allowed: the switch is on and this phone is still paired. */
const webStill = (dev?: string) => cfg.allowPreview === true && cfg.devices.some((d) => d.id === dev);
const webQueue: { peer: string; body: Record<string, unknown>; size: number }[] = [];
let webQueued = 0;
let webTimer: NodeJS.Timeout | null = null;
let webTokens = WEB_RATE;
let webAt = Date.now();

/** The phone gave up on a request: stop fetching it, and drop what's queued for it. */
function webCancel(re: string) {
  webAborts.get(re)?.abort();
  for (let i = webQueue.length - 1; i >= 0; i--) {
    if (webQueue[i].body.re !== re) continue;
    webQueued -= webQueue[i].size;
    webQueue.splice(i, 1);
  }
}

function webSend(peer: string, body: Record<string, unknown>, size = 0) {
  webQueue.push({ peer, body, size });
  webQueued += size;
  webDrain();
}

function webDrain() {
  if (webTimer) return;
  const now = Date.now();
  webTokens = Math.min(WEB_RATE, webTokens + ((now - webAt) / 1000) * WEB_RATE);
  webAt = now;
  while (webQueue.length && webTokens >= 1 && (ws?.bufferedAmount ?? 0) < WEB_BUFFERED_MAX) {
    const next = webQueue.shift()!;
    webQueued -= next.size;
    // A phone that left takes its answers with it.
    const p = peers.get(next.peer);
    if (!p?.keys) continue;
    // Switched off or removed while it waited: the app's answer stays here, and the phone hears why once.
    if (next.body.ok !== false && !webStill(p.dev)) {
      webTokens -= 1;
      tell(next.peer, { op: 'ack', re: next.body.re, ok: false, error: 'Opening your apps on your phone was turned off.' });
      webCancel(String(next.body.re));
      continue;
    }
    webTokens -= 1;
    tell(next.peer, next.body);
  }
  if (webQueue.length) webTimer = setTimeout(() => ((webTimer = null), webDrain()), Math.ceil(1000 / WEB_RATE));
}

async function web(peer: string, p: Peer, m: any) {
  const fail = (error: string) => webSend(peer, { op: 'ack', re: m.id, ok: false, error });
  if (cfg.allowPreview !== true) return fail(`Opening your apps on your phone is off. Turn it on in Settings → Phone on the ${MAC}.`);
  const board = typeof m.project === 'string' ? getBoard(m.project) : undefined;
  if (!board) return fail(`That project is gone from your ${MAC}.`);
  const target = previewTarget(board.previewUrl);
  if ('error' in target) return fail(target.error);
  if ((webOpen.get(peer) ?? 0) >= WEB_AT_ONCE || webQueued > WEB_QUEUED_MAX) return fail(`Your ${MAC} is busy sending your app. Try again in a moment.`);
  let body: Buffer | undefined;
  if (typeof m.body === 'string' && m.body) {
    body = Buffer.from(m.body, 'base64');
    if (body.length > MAX_UPLOAD) return fail('That upload is too big to send from your phone (1 MB at most).');
  }
  webOpen.set(peer, (webOpen.get(peer) ?? 0) + 1);
  const abort = new AbortController();
  webAborts.set(m.id, abort);
  try {
    const got = await previewFetch(target.url, `${p.dev}:${board.id}:${target.url.host}`, {
      signal: abort.signal,
      method: String(m.method ?? 'GET'),
      path: String(m.path ?? '/'),
      headers: m.headers && typeof m.headers === 'object' ? m.headers : {},
      body,
    }, () => webStill(p.dev));
    if (abort.signal.aborted) return;
    if (!webStill(p.dev)) return fail('Opening your apps on your phone was turned off.');
    if (webQueued + got.body.length > WEB_QUEUED_MAX) return fail(`Your ${MAC} is busy sending your app. Try again in a moment.`);
    const parts = Math.max(1, Math.ceil(got.body.length / WEB_PART));
    const part = (i: number) => got.body.subarray(i * WEB_PART, (i + 1) * WEB_PART);
    webSend(peer, { op: 'ack', re: m.id, ok: true, data: { status: got.status, headers: got.headers, parts, body: part(0).toString('base64') } }, part(0).length);
    for (let i = 1; i < parts; i++) webSend(peer, { op: 'webPart', re: m.id, i, body: part(i).toString('base64') }, part(i).length);
  } finally {
    webAborts.delete(m.id);
    const left = (webOpen.get(peer) ?? 1) - 1;
    if (left > 0) webOpen.set(peer, left);
    else webOpen.delete(peer);
  }
}

// ---- what the phone sees ----
// The same things the desktop shows, shaped for a phone. With "Show code on your phone" off,
// command output, file contents and diffs stay on the Mac.

type Stage = 'needs' | 'working' | 'failed' | 'ready' | 'done';

const kidsIndex = () => {
  const kids = new Map<string, TurnNode[]>();
  for (const n of state.nodes) if (n.kind === 'turn' && n.parentId) (kids.get(n.parentId) ?? kids.set(n.parentId, []).get(n.parentId)!).push(n);
  return kids;
};

/** Every step under an agent's first step. */
function stepsOf(root: TurnNode, kids = kidsIndex()): TurnNode[] {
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

/** The latest step on the branch the phone picked, if it's still one of this agent's; else the one that ran last. */
function headOf(root: TurnNode, branchId?: string, steps = stepsOf(root)): TurnNode {
  if (branchId) {
    const head = getBranch(branchId)?.headNodeId;
    const on = head ? steps.find((s) => s.id === head) : undefined;
    if (on) return on;
    const last = steps.filter((s) => s.branchId === branchId);
    if (last.length) return tipOf(last);
  }
  return tipOf(mainOf(steps));
}
/** The agent's own steps: a pull request's line is only shown when the phone picks it. */
const mainOf = (steps: TurnNode[]) => steps.filter((s) => !s.forPr);

/** Every line this agent has: Main first, then each branch, newest last. */
function branchesOf(root: TurnNode, steps: TurnNode[]) {
  const seen = new Map<string, TurnNode[]>();
  for (const s of steps) seen.set(s.branchId, [...(seen.get(s.branchId) ?? []), s]);
  let n = 0;
  return [...seen.entries()]
    .map(([id, list]) => ({ id, first: list.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b)), last: tipOf(list) }))
    .sort((a, b) => (a.id === root.branchId ? -1 : b.id === root.branchId ? 1 : a.first.createdAt - b.first.createdAt))
    .map(({ id, first, last }) => {
      const b = getBranch(id);
      const from = first.parentId ? getTurn(first.parentId) : undefined;
      return {
        id,
        label: id === root.branchId ? 'Main' : b?.purpose || `Branch ${++n}`,
        from: from ? oneLine(from.title || from.prompt, 80) : undefined,
        at: last.createdAt,
        busy: last.status === 'running' || last.status === 'waiting',
      };
    });
}

const lineLabel = (root: TurnNode, steps: TurnNode[], id: string) => branchesOf(root, steps).find((b) => b.id === id)?.label ?? 'another chat';

/** The desktop's stage for a whole task: each line's (its agent, its team, its PR), most urgent first. */
function taskStage(root: TurnNode, steps: TurnNode[]) {
  const lines = new Map<string, TurnNode[]>();
  for (const s of steps) lines.set(s.branchId, [...(lines.get(s.branchId) ?? []), s]);
  return worst([...lines].map(([id, list]) => lineStage(list.sort((a, b) => a.createdAt - b.createdAt), getBranch(id), !!root.completed)));
}

/** The desktop's rule for which agents have a tab: every one you haven't closed. A merged pull request doesn't close it. */
const finished = (root: TurnNode) => !!root.completed || !!root.discarded;

/** The phone's five stages, from the desktop's: anything finished and quiet is 'ready'; the phone
 * shows it as Ready only until you open it, like the desktop. */
function stageOf(root: TurnNode, steps: TurnNode[]): Stage {
  if (finished(root)) return 'done';
  if (steps.some((s) => s.pending)) return 'needs';
  const s = taskStage(root, mainOf(steps));
  if (s === 'needs') return 'needs';
  if (s === 'error') return 'failed';
  // The agent at work on one of its pull requests is the task at work too, as on the Mac.
  if (s === 'working' || steps.some((x) => x.forPr && x.status === 'running')) return 'working';
  return 'ready';
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
/** Too long for a phone: the start and the end stay (the end is where the answer is), and it says what's missing. */
const clipMiddle = (s: string, max: number) => {
  if (s.length <= max) return s;
  const head = Math.floor(max / 3);
  return `${s.slice(0, head)}\n\n(${(s.length - max).toLocaleString('en-US')} characters left out here. Read it all on your ${MAC}.)\n\n${s.slice(-(max - head))}`;
};
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n…` : s);

/** Markdown marks out, for a one-line preview. */
const plain = (s: string) =>
  s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s?)/gm, '');

const home = os.homedir();
const tilde = (p: string) => (p.startsWith(home) ? `~${p.slice(home.length)}` : p);

/** When it last did something worth showing: a repeating task's quiet runs don't count. */
const lastLoud = (steps: TurnNode[]) => {
  const loud = steps.filter((s) => !isQuiet(s));
  const s = tipOf(loud.length ? loud : steps.slice(0, 1));
  return s.finishedAt ?? s.createdAt;
};

/** Its pull requests like the desktop's sidebar: every one, merged and closed too, each with its own line. */
function prRows(steps: TurnNode[]) {
  const ids = new Set(steps.map((s) => s.branchId));
  const heads = Object.fromEntries([...ids].map((id) => [getBranch(id)?.headNodeId ?? '', steps.find((s) => s.id === getBranch(id)?.headNodeId)]));
  const all = prsHere(Object.fromEntries([...ids].map((id) => [id, getBranch(id)])), heads, ids);
  if (!all.length) return {};
  // Only a very long list is cut, to keep what goes to the phone small.
  return {
    morePrs: Math.max(0, all.length - 20) || undefined,
    prs: all
      .slice(-20)
      .map((p) => {
        const { label, kind, working } = prLabel(p.pr, p.line);
        const c = prNeeds(p) ? p.pr.chase : undefined;
        const waits = p.line?.status === 'waiting' || undefined;
        return {
          number: p.pr.number,
          title: p.pr.title ? oneLine(p.pr.title, 140) : undefined,
          url: p.pr.url,
          label,
          kind: kind || undefined,
          working: working || undefined,
          /** The line its own chat is on, once it has one. */
          branch: p.line?.branchId,
          /** It asks for your OK in its own chat. */
          waits,
          need: waits ? 'It wants your OK to go on.' : c?.need ? clip(c.need.replace(/`/g, ''), 1200) : undefined,
          suggest: waits || !c?.suggest ? undefined : clip(c.suggest.replace(/`/g, ''), 600),
          /** Each comment: what was said, the fix, and what it will do once you say yes. */
          points: waits || !c?.points?.length ? undefined : c.points.slice(0, 12).map((p) => ({ said: clip(p.said.replace(/`/g, ''), 400), fix: p.fix ? clip(p.fix.replace(/`/g, ''), 400) : undefined, plan: p.plan ? clip(p.plan.replace(/`/g, ''), 400) : undefined })),
          push: (!waits && c?.push) || undefined,
          /** With push: the commands it left for you to run, and what git says isn't on GitHub yet. */
          commands: !waits && c?.push && c.commands?.length ? c.commands.slice(0, 20).map((x) => clip(x, 400)) : undefined,
          local: !waits && c?.push && c.local && (c.local.ahead || c.local.dirty) ? c.local : undefined,
          how: waits ? undefined : c?.how,
        };
      }),
  };
}

function agentRow(root: TurnNode, kids = kidsIndex()) {
  const steps = stepsOf(root, kids);
  const tip = tipOf(mainOf(steps));
  const branch = getBranch(tip.branchId);
  const asking = steps.find((s) => s.pending);
  const ask = asking?.pending;
  const said = [...tip.events].reverse().find((e) => e.t === 'text') as { text: string } | undefined;
  // The thread's whole change, as the Mac's header counts it. Adding up the steps misses a step cut
  // off by a restart and counts a file twice when two steps touch it.
  const whole = branch?.changes && branch.headNodeId === tip.id ? branch.changes : undefined;
  const files = whole ? whole.files : steps.reduce((n, s) => n + (s.diffStat?.files ?? 0), 0);
  const pr = branch?.pr;
  return {
    id: root.id,
    tip: tip.id,
    project: root.boardId,
    title: oneLine(root.title || root.prompt, 100),
    stage: stageOf(root, steps),
    at: lastLoud(mainOf(steps)),
    /** Only a repeating task's quiet run is at work: it stays where it is in the list. */
    quiet: (isQuiet(tip) && (tip.status === 'running' || tip.status === 'done')) || undefined,
    startedAt: root.createdAt,
    steps: steps.length,
    last: ask
      ? oneLine(ask.toolName === 'AskUserQuestion' ? 'Has a question for you' : repeatAsk(ask.toolName, ask.input) ? 'Wants to set up a repeating task' : `Wants to use ${ask.toolName}${ask.input.command ? `: ${ask.input.command}` : ''}`, 160)
      : tip.status === 'error' && outOfUsage(tip.error)
        ? `${outOfUsage(tip.error)} is out of usage for now.`
        : tip.status === 'error' && loggedOut(tip.error)
          ? `Claude Code is logged out on your ${MAC}.`
        : oneLine(plain(said ? said.text : tip.prompt), 160),
    cost: Math.round(steps.reduce((c, s) => c + (s.costUsd ?? 0), 0) * 100) / 100,
    files: files || undefined,
    add: (whole ? whole.insertions : steps.reduce((n, s) => n + (s.diffStat?.insertions ?? 0), 0)) || undefined,
    del: (whole ? whole.deletions : steps.reduce((n, s) => n + (s.diffStat?.deletions ?? 0), 0)) || undefined,
    gitBranch: branch?.gitBranch,
    team: branch?.team ? branch.team.stage : branch?.teamNext ? 'next' : undefined,
    pr: pr
      ? { number: pr.number, url: pr.url, state: pr.state, draft: pr.draft, failing: pr.checks?.failing ?? 0, pending: pr.checks?.pending ?? 0, passing: pr.checks?.passing ?? 0, comments: pr.comments ?? 0, conflicts: !!pr.conflicts, changes: !!pr.changesRequested, need: pr.chase?.need }
      : undefined,
    /** Every pull request it opened, on any of its lines (phones from 0.175). */
    ...prRows(steps),
    kept: root.kept ? { mode: root.kept.mode, commit: root.kept.commit, files: root.kept.files } : undefined,
    discarded: root.discarded ? true : undefined,
    memo: root.memo || undefined,
    /** You moved it to Active or Idle yourself. */
    shelf: root.shelf,
    /** One of its pull requests is open, on any of its branches. */
    openPr: [...new Set(steps.map((s) => s.branchId))].some((b) => prsOf(getBranch(b)).some((p) => p.state === 'OPEN')) || undefined,
    /** Sub-agents running right now, shown under the agent like the desktop's sidebar. */
    subs: steps
      .filter((s) => s.status === 'running' || s.status === 'waiting')
      .flatMap((s) => s.events)
      .filter((e): e is Extract<TurnEvent, { t: 'tool' }> => e.t === 'tool' && (e.name === 'Task' || e.name === 'Agent') && e.result === undefined)
      .slice(0, 6)
      .map((e) => ({ what: oneLine(String((e.input as any)?.description ?? e.subTask ?? 'Sub-agent'), 80), tools: e.subTools ?? 0, start: e.subStart })),
    ask:
      asking && ask
        ? { step: asking.id, requestId: ask.requestId, tool: repeatAsk(ask.toolName, ask.input)?.name ?? ask.toolName, what: oneLine(String(repeatAsk(ask.toolName, ask.input)?.what ?? ask.input.command ?? ask.input.file_path ?? ask.input.url ?? ''), 300), canAlways: ask.canAlways, question: ask.toolName === 'AskUserQuestion',
            /** Which of its chats asks, when it isn't the main one. */
            ...(asking.branchId !== root.branchId ? { branch: asking.branchId, label: lineLabel(root, steps, asking.branchId) } : {}) }
        : undefined,
  };
}

function projectRow(b: Board) {
  return {
    id: b.id,
    name: b.name,
    home: !!b.home || undefined,
    path: tilde(b.cwd),
    git: !!b.repoRoot,
    permissionMode: b.permissionMode,
    model: b.model ?? '',
    effort: b.effort ?? '',
    team: !!b.team,
    autoFix: !!b.autoFix,
    /** New agents start in Plan (phones from 0.209). */
    planFirst: b.planFirst === true || undefined,
    /** The project's Run buttons, when the phone may run commands (0.209). */
    runScripts: cfg.allowRun !== false ? b.runScripts?.filter((r) => r.name?.trim() && r.cmd?.trim()).slice(0, 9).map((r) => ({ name: r.name.trim().slice(0, 40), cmd: r.cmd.slice(0, 8000) })) : undefined,
    /** Where the project's app runs on this Mac ("localhost:3000"), when the phone may open it. */
    app: cfg.allowPreview === true ? previewLabel(b.previewUrl) : undefined,
    /** Where the app starts, when its address has a path ("/admin/"). */
    appHome: cfg.allowPreview === true ? previewHome(b.previewUrl) : undefined,
    protectedBranches: b.protectedBranches,
    todos: (b.todos ?? []).map((t) => ({ id: t.id, text: t.text, status: t.status ?? (t.done ? 'done' : 'todo'), priority: t.priority ?? 0, at: t.at })),
  };
}

/** Repeating tasks, with the words the phone shows. */
const repeatRows = () =>
  (state.repeats ?? []).map((r) => ({
    id: r.id,
    project: r.boardId,
    agent: r.rootId,
    prompt: r.prompt,
    every: r.when.kind === 'every' ? r.when.minutes : undefined,
    time: r.when.kind === 'daily' ? r.when.at : undefined,
    days: r.when.kind === 'daily' ? r.when.days : undefined,
    fresh: r.fresh || undefined,
    notify: r.notify,
    on: r.on,
    when: whenText(r.when),
    status: standing(r),
    failed: r.last?.how === 'failed' || !!r.offWhy || undefined,
  }));

/** Timers and alarms, as the Mac keeps them. */
const clockRows = (): Clock[] => (state.clocks ?? []).map((c) => ({ ...c }));

/** The weather in words and as a picture, so the phones need no table of codes (same as client/sky.ts). */
function weatherRow(w: any) {
  if (!w || typeof w !== 'object') return null;
  const c = Number(w.code) || 0;
  const label = c === 0 ? 'Clear' : c === 1 ? 'Mostly clear' : c === 2 ? 'Partly cloudy' : c === 3 ? 'Cloudy' : c === 45 || c === 48 ? 'Fog' : c >= 51 && c <= 57 ? 'Drizzle' : c === 66 || c === 67 ? 'Freezing rain' : c >= 61 && c <= 65 ? 'Rain' : c >= 71 && c <= 77 ? 'Snow' : c >= 80 && c <= 82 ? 'Showers' : c === 85 || c === 86 ? 'Snow showers' : c >= 95 ? 'Thunderstorm' : 'Clear';
  const scene = c >= 95 ? 'storm' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : c >= 51 && c <= 82 ? 'rain' : c === 45 || c === 48 ? 'fog' : c === 3 ? 'cloud' : w.isDay === false ? 'moon' : 'sun';
  return { place: w.place, units: w.units, temp: w.temp, feels: w.feels, high: w.high, low: w.low, code: c, isDay: !!w.isDay, sunrise: w.sunrise, sunset: w.sunset, at: w.at, label, scene };
}

/** The review of a chat's latest change, as the phone shows it under that step (0.209). */
function reviewRow(rv: StepReview | undefined, headId: string | undefined) {
  if (!rv) return undefined;
  const t = rv.trail;
  return {
    step: rv.nodeId,
    stage: rv.stage,
    /** Newer steps came after it: what it asked for is history now. */
    later: headId !== rv.nodeId || undefined,
    rounds: rv.rounds,
    found: rv.found?.slice(0, 20).map((f) => clip(f, 600)),
    minor: rv.minor?.slice(0, 20).map((f) => clip(f, 600)),
    note: rv.note ? clip(rv.note, 600) : undefined,
    at: rv.at,
    trail: t
      ? {
          files: t.files.slice(0, 200),
          stage: clip(t.stage ?? '', 200),
          looks: t.looks.slice(-30).map((l) => ({ who: clip(String(l.who ?? ''), 40), tool: l.tool, what: clip(String(l.what ?? ''), 300), at: l.at })),
          lookCount: t.lookCount,
          thought: t.thought ? clip(t.thought, 400) : undefined,
          raised: t.raised?.slice(0, 30).map((f) => ({ what: clip(String(f.what ?? ''), 400), where: f.where ? clip(f.where, 200) : undefined, severity: f.severity })),
          kept: t.kept,
        }
      : undefined,
  };
}

/** History, newest first. */
const finishedRoots = () =>
  state.nodes
    .filter((n): n is TurnNode => n.kind === 'turn' && !n.parentId && finished(n))
    .sort((a, b) => (b.kept?.at ?? b.discarded ?? b.createdAt) - (a.kept?.at ?? a.discarded ?? a.createdAt));
/** How many finished agents a phone gets at first, and at most when it asks for more. */
const HISTORY = 60;
const HISTORY_MAX = 600;
const historyCount = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(HISTORY, Math.min(HISTORY_MAX, Math.floor(n))) : HISTORY);

function snapshot(count = HISTORY) {
  const kids = kidsIndex();
  const firsts = state.nodes.filter((n): n is TurnNode => n.kind === 'turn' && !n.parentId);
  const done = new Set(firsts.filter((r) => finished(r)).map((r) => r.id));
  const live = firsts.filter((r) => !done.has(r.id));
  const old = finishedRoots();
  return {
    /** What this Mac speaks. The app tells you to update the Mac when it's older than the app expects. */
    proto: 2,
    /** What newer phones may ask of this Mac: a chat named in each command, to-do changes, and older history. */
    can: ['line', 'todos', 'history', 'tour', 'login', 'plan', 'review', 'clocks', 'mentions', ...(process.env.FORKSPACE_IN_CONTAINER ? ['cloud'] : [])],
    mac: macName(),
    showCode: cfg.showCode !== false,
    allowRun: cfg.allowRun !== false,
    allowPreview: cfg.allowPreview === true,
    projects: state.boards.map(projectRow),
    repeats: repeatRows(),
    /** Timers and alarms, and where the weather is for (phones from 0.209; ask with weatherGet). */
    clocks: clockRows(),
    weatherPlace: state.weatherPlace ?? null,
    agents: live.map((r) => agentRow(r, kids)),
    history: old.slice(0, count).map((r) => agentRow(r, kids)),
    /** Finished agents not sent: the phone can ask for them, or search them here. */
    historyMore: Math.max(0, old.length - count) || undefined,
  };
}

function toolItem(e: Extract<TurnEvent, { t: 'tool' }>, cwd: string, full: boolean): Record<string, unknown> {
  const i = (e.input ?? {}) as Record<string, any>;
  const rel = (p: unknown) => (typeof p === 'string' ? (p.startsWith(cwd) ? p.slice(cwd.length).replace(/^\//, '') : tilde(p)) : '');
  const what =
    e.name === 'Bash'
      ? String(i.command ?? '')
      : ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(e.name)
        ? rel(i.file_path ?? i.notebook_path)
        : e.name === 'Grep' || e.name === 'Glob'
          ? String(i.pattern ?? '')
          : e.name === 'Task' || e.name === 'Agent'
            ? String(i.description ?? '')
            : e.name === 'WebFetch' || e.name === 'WebSearch'
              ? String(i.url ?? i.query ?? '')
              : e.name === 'TodoWrite'
                ? 'Updated the plan'
                : e.name === 'mcp__forkspace__recall' || e.name === 'mcp__forkspace__read_chat'
                  ? String(i.query ?? i.around ?? i.chat ?? '')
                  : e.name === NOTE_TOOL
                    ? String(i.text ?? '')
                    : '';
  const item: Record<string, unknown> = { k: 'tool', id: e.id, name: e.name, what: clip(what, full || e.name === NOTE_TOOL ? 2000 : 300), err: e.isError || undefined, open: e.result === undefined || undefined };
  // A long command arrives cut short, and Run would send the cut copy: the whole one comes with it.
  if (e.name === 'Bash' && full && what.length > 2000 && what.length <= 8000) item.cmd = what;
  // What a command is for, in plain words: the phone shows it over the command, as the desktop does (0.209).
  if (e.name === 'Bash' && typeof i.description === 'string' && i.description.trim()) item.desc = clip(oneLine(i.description, 200), 200);
  // An agent's own review of its branch: what it looks at hardest, and which repo when it's another one.
  if (/review_changes$/.test(e.name)) {
    item.what = '';
    if (typeof i.focus === 'string' && i.focus.trim()) item.focus = clip(i.focus.trim(), 400);
    const where = typeof i.folder === 'string' && i.folder && i.folder !== cwd ? rel(i.folder) : '';
    if (where) item.where = where;
  }
  // A live note: the phone shows it as a coloured callout (older apps show a plain tool row).
  if (e.name === NOTE_TOOL) {
    item.nk = ['why', 'concept', 'decision', 'look'].includes(i.kind) ? i.kind : 'why';
    if (typeof i.concept === 'string' && i.concept) item.concept = clip(i.concept, 80);
    item.open = undefined;
    return item;
  }
  // A live diagram: the phone draws it natively (older apps show a plain tool row with its title).
  if (e.name === DIAGRAM_TOOL) {
    item.what = clip(String(i.title ?? 'Diagram'), 120);
    if (e.result !== undefined && !e.isError && !diagramProblem(i as Diagram)) item.dg = i;
    if (e.learn) item.learn = e.learn;
    item.open = undefined;
    return item;
  }
  // Screenshots it took or images it read: the phone fetches each with the 'shot' op.
  if (e.shots?.length) item.shots = e.shots;
  if (full && typeof e.result === 'string' && e.name !== 'TodoWrite' && e.name !== 'Task' && e.name !== 'Agent') item.out = clip(e.result.length > 2000 ? `…${e.result.slice(-2000)}` : e.result, 2200);
  if (full && e.name === 'Edit' && typeof i.old_string === 'string') item.edit = { old: clip(i.old_string, 1500), new: clip(String(i.new_string ?? ''), 1500) };
  if (full && e.name === 'Write' && typeof i.content === 'string') item.edit = { old: '', new: clip(i.content, 2000) };
  if (e.sub || e.subState) {
    item.sub = {
      state: e.subState ?? (e.result === undefined ? 'running' : 'completed'),
      task: e.subTask ? oneLine(e.subTask, 200) : undefined,
      now: e.subNow ? oneLine(e.subNow, 160) : undefined,
      tools: e.subTools ?? e.sub?.filter((x) => x.t === 'tool').length ?? 0,
      report: e.subReport || (e.result && e.subState !== 'running' ? e.result : undefined),
      ms: e.subStart && e.subEnd ? e.subEnd - e.subStart : undefined,
    };
    if (typeof (item.sub as any).report === 'string') (item.sub as any).report = clip((item.sub as any).report, 4000);
  }
  return item;
}

function planOf(steps: TurnNode[]) {
  for (const s of [...steps].reverse()) {
    const t = [...s.events].reverse().find((e): e is Extract<TurnEvent, { t: 'tool' }> => e.t === 'tool' && e.name === 'TodoWrite');
    const todos = (t?.input as any)?.todos;
    if (Array.isArray(todos)) return todos.map((x: any) => ({ text: String(x.content ?? x.activeForm ?? ''), status: String(x.status ?? 'pending') }));
  }
  return [];
}

function teamOf(branchId: string) {
  const t = getBranch(branchId)?.team;
  if (!t) return null;
  return {
    stage: t.stage,
    note: t.note,
    handoff: t.handoff,
    maxRounds: t.maxRounds,
    brief: t.brief
      ? { goal: t.brief.goal, approach: t.brief.approach, checks: t.brief.checks.map((c) => ({ id: c.id, text: c.text })), outOfScope: t.brief.outOfScope, questions: t.brief.questions, parts: t.brief.parts?.map((p) => ({ id: p.id, title: p.title })) }
      : null,
    rounds: t.rounds.map((r) => ({
      n: r.n,
      verdict: r.verdict,
      summary: r.summary,
      busy: r.busy,
      error: r.error,
      checks: r.checks.map((c) => ({ cmd: c.cmd, ok: c.ok, skipped: c.skipped })),
      findings: r.findings.map((f) => ({ what: f.what, where: f.where, severity: f.severity, sure: f.sure, inScope: f.inScope })),
    })),
    evidence: t.evidence?.map((e) => ({ id: e.id, status: e.status, proof: oneLine(e.proof, 300) })),
  };
}

/** The relay drops anything over 2 MB, and a phone on a slow network waits for every byte. */
const PAGE_MAX = 350_000;

/** Shrinks a page until it fits: older output first, then all output, then older steps. */
function fit(page: ReturnType<typeof buildDetail>) {
  if (!page) return page;
  const size = () => JSON.stringify(page).length;
  if (size() <= PAGE_MAX / 2) return page;
  const strip = (from: number, to: number) => {
    for (const s of page.steps.slice(from, to)) {
      for (const it of s.items) {
        if (it.edit && !it.out) it.out = `(the change: open it on your ${MAC})`;
        else if (it.out) it.out = `(long output: open it on your ${MAC})`;
        delete it.edit;
      }
      const kept = s.items.filter((it) => it.k !== 'think');
      s.hidden = (s.hidden ?? 0) + s.items.length - kept.length || undefined;
      s.items = kept;
    }
  };
  // Older steps keep only the end of each output; the latest step keeps all of it.
  for (const s of page.steps.slice(0, -1))
    for (const it of s.items) if (typeof it.out === 'string' && it.out.length > 600) it.out = `…${it.out.slice(-600)}`;
  if (size() <= PAGE_MAX) return page;
  strip(0, Math.max(0, page.steps.length - 2));
  if (size() <= PAGE_MAX) return page;
  strip(0, page.steps.length);
  while (size() > PAGE_MAX && page.steps.length > 1) {
    page.steps.shift();
    page.earlier += 1;
  }
  // One enormous step: its tools go first, then long words in the middle, and only then its oldest items.
  const trim = (most: number, all = false) => {
    for (const s of page.steps) {
      const cut = trimItems(s.items, most, all);
      s.hidden = (s.hidden ?? 0) + cut.hidden || undefined;
      s.items = cut.items;
    }
  };
  if (size() > PAGE_MAX) trim(40);
  if (size() > PAGE_MAX) for (const s of page.steps) for (const it of s.items) if (typeof it.text === 'string') it.text = clipMiddle(it.text, 4000);
  if (size() > PAGE_MAX) trim(40, true);
  return page;
}

const detail = (rootId: string, branchId?: string, more = 0, elsewhere = false) => fit(buildDetail(rootId, branchId, more, elsewhere));

/** Each step of a page as JSON, by id: what the phone now holds. */
function stepsSent(page: ReturnType<typeof detail>) {
  return page ? new Map(page.steps.map((s) => [s.id, JSON.stringify(s)])) : undefined;
}

/** One agent's page: its path from the first step to the latest, newest last. */
function buildDetail(rootId: string, branchId?: string, more = 0, elsewhere = false) {
  const root = getTurn(rootId);
  if (!root || root.parentId) return null;
  const kids = kidsIndex();
  const steps = stepsOf(root, kids);
  const tip = headOf(root, branchId, steps);
  const branches = branchesOf(root, steps);
  const full = cfg.showCode !== false;
  const pathNodes: TurnNode[] = [];
  for (let n: TurnNode | undefined = tip; n; n = n.parentId ? getTurn(n.parentId) : undefined) pathNodes.unshift(n);
  const cwd = getBranch(tip.branchId)?.cwd ?? getBoard(root.boardId)?.cwd ?? '';
  const shown = pathNodes.slice(-(10 + more));
  const learn = learnOn(state, getBoard(root.boardId));
  const out = shown.map((s) => {
    const items: (Record<string, unknown> & { k?: string; out?: string; edit?: unknown; text?: string })[] = [];
    for (const e of s.events) {
      if (e.t === 'text') {
        const prev = items[items.length - 1];
        if (prev?.k === 'said') prev.text = `${prev.text}${e.text}`;
        else items.push({ k: 'said', text: e.text });
      } else if (e.t === 'you') items.push({ k: 'you', text: clip(e.text, 4000) });
      // What happened to the chat itself (summed up, another model took over). Apps before 0.177 would draw it as a tool.
      else if (e.t === 'info') elsewhere && items.push({ k: 'info', text: e.text });
      else if (e.t === 'thinking' && e.text.trim()) items.push({ k: 'think', text: clip(e.text, 1500) });
      else if (e.t === 'tool' && (learn || (e.name !== NOTE_TOOL && e.name !== DIAGRAM_TOOL))) items.push(toolItem(e, cwd, full));
    }
    for (const it of items) if (it.k === 'said' && typeof it.text === 'string') it.text = clipMiddle(it.text.replace(/```forkspace-(brief|evidence|handoff)[\s\S]*?(```|$)/g, '').trimEnd(), 40_000);
    const kept = trimItems(items, 150);
    return {
      id: s.id,
      prompt: clipMiddle(s.prompt, 12_000),
      /** Started by Forkspace from what's on GitHub: what came in. The whole message is folded under it. */
      auto: fromGitHub(s) ?? fromReview(s),
      status: s.status,
      at: s.createdAt,
      ms: s.durationMs,
      cost: s.costUsd,
      error: s.error ? oneLine(s.error, 600) : undefined,
      /** The model that ran out of usage: the phone offers another one. */
      outOf: s.status === 'error' ? outOfUsage(s.error) : undefined,
      /** Claude Code is logged out on the Mac: the phone offers Log in. */
      loggedOut: (s.status === 'error' && loggedOut(s.error)) || undefined,
      diff: s.diffStat?.files ? { files: s.diffStat.files, add: s.diffStat.insertions, del: s.diffStat.deletions } : undefined,
      role: s.teamRole,
      /** Forkspace started it (a GitHub fix, the review's findings), not you. */
      started: byForkspace(s) || undefined,
      items: kept.items,
      /** Tool calls left out to keep the page small (what was said always stays). */
      hidden: kept.hidden || undefined,
      /** The AI service is busy and it's trying again. */
      slow: s.slow || undefined,
      /** Plan, approve, then build (0.209): 'plan' only planned, 'build' built an approved plan. */
      plan: s.plan,
      /** A finished plan, still the newest in its chat: the phone shows Build it and Change plan. */
      buildable: awaitsBuild(s, getBranch(s.branchId)?.headNodeId) || undefined,
      asides: (s.asides ?? []).slice(-30).map((a) => ({
        id: a.id,
        quote: clip(a.quote, 1500),
        root: a.root,
        question: a.question,
        answer: clip(a.answer, 12000),
        at: a.at,
        busy: a.busy || undefined,
        doing: a.doing,
        error: a.error,
        pending: a.pending
          ? { requestId: a.pending.requestId, tool: repeatAsk(a.pending.toolName, a.pending.input)?.name ?? a.pending.toolName, what: clip(String(repeatAsk(a.pending.toolName, a.pending.input)?.what ?? a.pending.input.command ?? a.pending.input.file_path ?? a.pending.input.url ?? ''), 1000), canAlways: a.pending.canAlways }
          : undefined,
      })),
    };
  });
  // Only what this chat asks. Another chat's question is named, never shown as if it were this one's.
  const here = steps.find((s) => s.pending && s.branchId === tip.branchId);
  const other = here ? undefined : steps.find((s) => s.pending);
  const otherLabel = other ? lineLabel(root, steps, other.branchId) : '';
  // Phones before 0.177 have no other way to answer it: they still get it, and it says where it's from.
  const waiting = here ?? (elsewhere ? undefined : other);
  const p = waiting?.pending;
  const qs = p?.toolName === 'AskUserQuestion' && Array.isArray((p.input as any).questions) ? ((p.input as any).questions as any[]) : null;
  const branch = prOwner(getBranch(tip.branchId));
  return {
    agent: agentRow(root, kids),
    earlier: pathNodes.length - shown.length,
    steps: out,
    pending: p
      ? {
          step: waiting!.id,
          requestId: p.requestId,
          tool: repeatAsk(p.toolName, p.input)?.name ?? p.toolName,
          what: clip(String(repeatAsk(p.toolName, p.input)?.what ?? p.input.command ?? p.input.file_path ?? p.input.url ?? p.input.notebook_path ?? (qs || cfg.showCode === false ? '' : JSON.stringify(p.input, null, 1))), 2000),
          why: p.safety,
          does: waiting === other ? `This is from another chat of this agent: ${otherLabel}. ${p.explain?.does ?? ''}`.trim() : p.explain?.does,
          risk: p.explain?.risk,
          canAlways: p.canAlways,
          // An edit waiting on you: show the change itself, not just the file name (only when code may show).
          edit:
            full && p.toolName === 'Edit' && typeof p.input.old_string === 'string'
              ? { old: clip(p.input.old_string, 1500), new: clip(String(p.input.new_string ?? ''), 1500) }
              : full && p.toolName === 'Write' && typeof p.input.content === 'string'
                ? { old: '', new: clip(p.input.content, 2000) }
                : undefined,
          questions: qs?.map((q) => ({ question: String(q.question ?? ''), header: q.header, multi: !!q.multiSelect, options: (q.options ?? []).map((o: any) => ({ label: String(o.label ?? ''), description: o.description })) })),
        }
      : null,
    /** Another chat of this agent waits for you. */
    pendingElsewhere: other && elsewhere ? { branch: other.branchId, label: otherLabel } : undefined,
    /** This chat is at work or waiting for you, whatever the agent's other chats do. */
    busy: steps.some((s) => s.branchId === tip.branchId && (s.status === 'running' || s.status === 'waiting')),
    queued: (tip.queued ?? []).map((q) => ({ id: q.id, text: oneLine(q.prompt, 300) })),
    plan: planOf(pathNodes),
    team: teamOf(tip.branchId),
    prItems: (branch?.pr?.items ?? []).slice(0, 40).map((i) => ({ kind: i.kind, title: oneLine(i.title, 200), body: i.body ? clip(i.body, 1500) : undefined, path: i.path, line: i.line, who: i.who, url: i.url })),
    canKeep: !!getBoard(root.boardId)?.repoRoot && !!root.baseCommit,
    branch: tip.branchId,
    branches: branches.length > 1 ? branches : undefined,
    // What ran from this task's Run buttons (desktop or phone) or was typed in its project's shells.
    runs: full ? runsFor(root.id, root.boardId, root.createdAt).slice(-80).map((e) => ({ cmd: e.cmd, at: e.at, state: e.state, code: e.code })) : undefined,
    teamTab: { on: !!branch?.team || !!branch?.teamNext, reviewer: branch?.reviewer ?? 'builder' },
    /** Plan is offered in this chat's message box: not a team task or a Plan only project (0.209). */
    canPlan: (getBoard(root.boardId)?.permissionMode !== 'plan' && !getBranch(tip.branchId)?.team) || undefined,
    /** Forkspace's review of this chat's latest change, shown under the step it read (0.209). */
    review: reviewRow(getBranch(tip.branchId)?.review, getBranch(tip.branchId)?.headNodeId),
  };
}

// ---- what the phone can ask for ----
// Desktop actions run through the same handler as the desktop (set by index.ts), but only these,
// and only with the fields listed. No terminal, no files, no settings beyond the project's own.

let desk: ((msg: any) => Promise<unknown>) | null = null;
export const setPhoneHandler = (fn: (msg: any) => Promise<unknown>) => (desk = fn);

const BOARD_PATCH = new Set(['permissionMode', 'model', 'effort', 'team', 'autoFix', 'todos', 'protectedBranches']);

const CHALLENGE =
  "Review this work: run mcp__forkspace__review_changes on what changed. Tell me what it finds, worst first, and what you would change. Don't change code yet.";
const PR_PROMPT =
  'Open a pull request for this work: make a new git branch, commit the changes with a clear message, push it, and open a PR with gh. Give it a short title and a description of what changed and why.';

async function sendTo(root: TurnNode, text: string, branchId?: string, attachments: unknown[] = [], plan?: 'plan' | 'build'): Promise<string> {
  // The latest step on the phone's branch, whatever the phone last saw: a stale screen can't fork by accident.
  const tip = headOf(root, branchId);
  if (plan === 'build' && !awaitsBuild(tip, getBranch(tip.branchId)?.headNodeId)) throw new Error('That plan is no longer the latest in this chat.');
  const r = (await desk?.({ type: 'send', boardId: tip.boardId, parentId: tip.id, prompt: text, position: { x: tip.position.x, y: tip.position.y + 300 }, attachments, ...(plan ? { plan } : {}) })) as { sent?: boolean; queued?: boolean } | undefined;
  return plan === 'build' ? 'Building the plan.' : r?.sent ? (plan ? 'Sent. It plans and changes nothing.' : 'Sent. It reads it now.') : r?.queued ? 'It is busy. Your message runs next.' : 'Sent.';
}

/** Files the phone sent up first, by what saveAttachment handed back. */
const attachList = (v: unknown) => (Array.isArray(v) ? v.slice(0, 10) : []);

type Out = { note?: string; data?: unknown } | void;

/** A terminal the phone may use: any of the agent's project's. Phones before 0.185 don't say the agent: only agents' own run terminals. */
/** The other projects a phone picked for a new agent: real ones, not the main one, not Home. */
const alsoList = (raw: unknown, main: string) =>
  Array.isArray(raw) ? [...new Set(raw.map(String))].filter((id) => id !== main && getBoard(id) && !getBoard(id)!.home).slice(0, 6) : undefined;

function phoneTerm(id: unknown, root: TurnNode | undefined) {
  const t = typeof id === 'string' ? termInfo(id) : null;
  if (!t) return null;
  return (root ? t.boardId === root.boardId : t.tag?.startsWith('run:')) ? t : null;
}

/** What the phone calls a terminal: whose it is, or the Mac's own tab name. */
function termLabel(t: { tag?: string; title: string }, root: TurnNode) {
  if (t.tag === `run:${root.id}`) return 'This agent';
  const other = t.tag?.startsWith('run:') ? getTurn(t.tag.slice(4)) : undefined;
  return other ? oneLine(other.title || other.prompt, 40) : t.title;
}

/** The longest message a phone can send. Longer is refused, never cut. */
const TEXT_MAX = 100_000;

async function run(peer: string, p: Peer, m: any): Promise<Out> {
  const text = typeof m.text === 'string' ? m.text.trim() : '';
  if (text.length > TEXT_MAX) throw new Error(`That is too long to send from your phone (${TEXT_MAX.toLocaleString('en-US')} characters at most).`);
  const root = typeof m.agent === 'string' ? getTurn(m.agent) : undefined;
  const needRoot = () => {
    if (!root || root.parentId) throw new Error(`That agent is gone from your ${MAC}.`);
    return root;
  };
  // What the command is about: a waiting message or a side question. Not m.id, which is the message's
  // own id (phones before 0.152 sent it there, where it was overwritten).
  const needItem = () => {
    if (typeof m.item !== 'string' || !m.item) throw new Error('Update Forkspace on your phone to do that.');
    return m.item;
  };
  const dev = cfg.devices.find((d) => d.id === p.dev);
  // The chat a command was written in. It comes with the command (phones from 0.177), so a message that
  // waited for a connection still goes where you wrote it. Older phones: the chat open on them now.
  const named = typeof m.branch === 'string' && m.op !== 'watch' ? m.branch : undefined;
  const line = named ?? (root && p.watching === root.id ? p.branch : undefined);
  if (named && root && !root.parentId && !stepsOf(root).some((s) => s.branchId === named)) throw new Error(`That chat is gone from this agent on your ${MAC}.`);
  switch (m.op) {
    case 'hello':
      if (dev) {
        if (typeof m.apns === 'string' && /^[0-9a-f]{32,200}$/i.test(m.apns)) dev.apns = m.apns;
        if (m.apnsEnv === 'sandbox' || m.apnsEnv === 'production') dev.apnsEnv = m.apnsEnv;
        if (typeof m.fcm === 'string' && FCM_TOKEN.test(m.fcm)) dev.fcm = m.fcm;
        if (m.notify && typeof m.notify === 'object') dev.notify = { needs: m.notify.needs !== false, done: m.notify.done !== false };
        if (typeof m.name === 'string' && m.name.trim()) dev.name = m.name.trim().slice(0, 60);
        // What the app knows how to hear (phones from 0.209). Older ones say nothing and get nothing new.
        if (Array.isArray(m.hear)) dev.hears = m.hear.filter((x: unknown): x is string => typeof x === 'string').slice(0, 20);
        persist();
        sawTodos(dev.id, m.at);
      }
      p.hears = new Set(Array.isArray(m.hear) ? m.hear.map(String) : []);
      return { data: snapshot(historyCount(m.history)) };
    case 'history': {
      const kids = kidsIndex();
      const all = finishedRoots();
      const q = typeof m.q === 'string' ? m.q.trim().toLowerCase().slice(0, 200) : '';
      if (!q) {
        const n = historyCount(m.count);
        return { data: { agents: all.slice(0, n).map((r) => agentRow(r, kids)), more: Math.max(0, all.length - n) } };
      }
      const hits = all.filter((r) => `${r.title ?? ''} ${r.prompt} ${getBoard(r.boardId)?.name ?? ''} ${r.memo ?? ''}`.toLowerCase().includes(q));
      return { data: { agents: hits.slice(0, HISTORY).map((r) => agentRow(r, kids)), more: Math.max(0, hits.length - HISTORY) } };
    }
    case 'watch':
      if (p.watching !== needRoot().id || typeof m.branch === 'string') p.branch = typeof m.branch === 'string' ? m.branch : undefined;
      if (p.watching !== needRoot().id) p.more = 0;
      if (typeof m.more === 'number') p.more = Math.max(0, Math.min(90, Math.floor(m.more)));
      p.watching = needRoot().id;
      p.delta = m.delta === true;
      p.elsewhere = m.elsewhere === true;
      const page = detail(p.watching, p.branch, p.more, p.elsewhere);
      p.lastDetail = JSON.stringify(page);
      p.sentSteps = stepsSent(page);
      return { data: page };
    case 'unwatch':
      p.watching = undefined;
      return;
    case 'send':
      if (!text && !attachList(m.attachments).length) throw new Error('Type a message first.');
      // Plan (phones from 0.209): this step only reads and writes a plan.
      return { note: await sendTo(needRoot(), text, line, attachList(m.attachments), m.plan === 'plan' ? 'plan' : undefined) };
    // Build it: the approved plan, in the same chat, in the project's own mode.
    case 'build':
      return { note: await sendTo(needRoot(), BUILD_IT, line, [], 'build') };
    // The review of this chat's latest change: skip it while it reads, fix what it found, or read again.
    case 'review': {
      const action = m.action === 'skip' || m.action === 'fix' || m.action === 'again' ? m.action : null;
      if (!action) throw new Error('Unknown review action.');
      await desk?.({ type: 'reviewAction', branchId: headOf(needRoot(), line).branchId, action });
      return { note: action === 'skip' ? 'Review skipped.' : action === 'fix' ? 'Sent back to fix.' : 'Reviewing again.' };
    }
    // @ a file: paths in the agent's folder that match what's typed after the @.
    case 'mentions': {
      const r = needRoot();
      const got = (await desk?.({ type: 'mentionFiles', branchId: headOf(r, line).branchId, q: typeof m.q === 'string' ? m.q.slice(0, 200) : '' })) as { paths?: string[] } | undefined;
      return { data: { paths: (got?.paths ?? []).slice(0, 8) } };
    }
    // Timers and alarms, run by the Mac like the desktop's.
    case 'clockAdd': {
      const c = m.clock && typeof m.clock === 'object' ? m.clock : null;
      if (!c || (c.kind !== 'timer' && c.kind !== 'alarm')) throw new Error('A timer or an alarm.');
      const clock = c.kind === 'timer' ? { kind: 'timer' as const, len: Number(c.len), label: String(c.label ?? '') } : { kind: 'alarm' as const, at: Number(c.at), label: String(c.label ?? ''), daily: c.daily === true };
      return { note: clock.kind === 'timer' ? 'Timer set.' : 'Alarm set.', data: await desk?.({ type: 'clockAdd', clock }) };
    }
    case 'clockStop':
      await desk?.({ type: 'clockStop', id: needItem(), remove: m.remove === true });
      return { note: 'Stopped.' };
    case 'clockPause':
      return { data: await desk?.({ type: 'clockPause', id: needItem() }) };
    case 'clockSnooze':
      return { note: 'Rings again in 5 minutes.', data: await desk?.({ type: 'clockSnooze', id: needItem(), minutes: 5 }) };
    // The weather: off until a place is picked. Only the place goes to the weather service.
    case 'weatherFind':
      return { data: await desk?.({ type: 'weatherFind', q: text.slice(0, 80) }) };
    case 'weatherSet': {
      const pl = m.place && typeof m.place === 'object' ? m.place : null;
      await desk?.({ type: 'weatherSet', place: pl ? { name: String(pl.name ?? ''), lat: Number(pl.lat), lon: Number(pl.lon), units: pl.units === 'f' ? 'f' : 'c' } : null });
      return { note: pl ? undefined : 'Weather is off.' };
    }
    case 'weatherGet':
      return { data: { now: weatherRow(await desk?.({ type: 'weatherGet' })), place: state.weatherPlace ?? null } };
    case 'challenge':
      return { note: await sendTo(needRoot(), text ? `${CHALLENGE}\nFocus on: ${text}` : CHALLENGE, line) };
    case 'askPr':
      return { note: await sendTo(needRoot(), PR_PROMPT, line) };
    case 'attach': {
      // One photo or file at a time, before the message that uses it. The relay caps a message at 2 MB,
      // and the file is base64 twice over by then, so the phone keeps each one under 1 MB.
      const data = typeof m.data === 'string' ? Buffer.from(m.data, 'base64') : null;
      if (!data?.length) throw new Error('That file was empty.');
      if (data.length > 1_000_000) throw new Error('That file is too big to send from the phone.');
      return { data: saveAttachment(data, String(m.name ?? 'photo.jpg').slice(0, 120)) };
    }
    case 'shot': {
      // One screenshot from a step, phone-sized. Only shots of the agent being watched.
      if (cfg.showCode === false) throw new Error(`Screenshots stay on your ${MAC}. Turn on "Show code on your phone" in Settings → Phone on the ${MAC}.`);
      const id = String(m.shot ?? ''); // m.id is the message's own id
      const r = needRoot();
      const owns = (list: TurnEvent[]): boolean => list.some((e) => e.t === 'tool' && (!!e.shots?.includes(id) || owns(e.sub ?? [])));
      if (!stepsOf(r).some((s) => s.shots?.includes(id) || owns(s.events))) throw new Error('That screenshot is not part of this agent.');
      const shot = await phoneShot(id);
      return { data: { id, type: shot.type, data: shot.bytes.toString('base64') } };
    }
    case 'branch': {
      // A new line from an earlier step. The original stays as it is.
      const r = needRoot();
      const picked = getTurn(String(m.step));
      if (!picked || !stepsOf(r).some((s) => s.id === picked.id)) throw new Error(`That step is gone from your ${MAC}.`);
      // Run this step again as a new branch: from the step before it, with its prompt unless you changed it.
      const from = m.redo ? (picked.parentId ? getTurn(picked.parentId) : undefined) : picked;
      if (!from) throw new Error("The first step can't run again here. Start a new agent with it instead.");
      const prompt = text || (m.redo ? picked.prompt : '');
      if (!prompt && !attachList(m.attachments).length) throw new Error('Say what to try instead.');
      const made = (await desk?.({ type: 'send', boardId: from.boardId, parentId: from.id, prompt, position: { x: from.position.x + 520, y: from.position.y + 300 }, attachments: attachList(m.attachments), fork: true })) as { id?: string } | undefined;
      const node = made?.id ? getTurn(made.id) : undefined;
      if (node) p.branch = node.branchId;
      p.lastDetail = undefined;
      p.sentSteps = undefined;
      return { note: 'Branched. The first line stays as it was.', data: { branch: node?.branchId } };
    }
    case 'explain': {
      const r = needRoot();
      const scope = ['thread', 'changes', 'file'].includes(m.scope) ? m.scope : null;
      if (!scope) throw new Error('Unknown kind of explanation.');
      if (scope !== 'thread' && cfg.showCode === false) throw new Error(`Code stays on your ${MAC}. Turn on "Show code on your phone" in Settings → Phone on the ${MAC}.`);
      const step = typeof m.step === 'string' ? getTurn(m.step) : headOf(r, line);
      if (!step || step.boardId !== r.boardId) throw new Error('Step not found.');
      return { data: await desk?.({ type: 'explain', nodeId: step.id, scope, file: typeof m.file === 'string' ? m.file : undefined, fresh: m.fresh === true }) };
    }
    // "Walk me through it": the thread's change as a guided tour of its code.
    case 'tour': {
      const r = needRoot();
      if (cfg.showCode === false) throw new Error(`Code stays on your ${MAC}. Turn on "Show code on your phone" in Settings → Phone on the ${MAC}.`);
      const step = typeof m.step === 'string' ? getTurn(m.step) : headOf(r, line);
      if (!step || step.boardId !== r.boardId) throw new Error('Step not found.');
      return { data: await desk?.({ type: 'tour', nodeId: step.id, fresh: m.fresh === true }) };
    }
    case 'update': {
      if (m.action === 'apply') {
        await desk?.({ type: 'applyUpdate', setAside: false });
        return { note: `Updating your ${MAC}. It reconnects in a minute.` };
      }
      return { data: await desk?.({ type: 'updateInfo', force: m.action === 'check' }) };
    }
    // The cloud server this Mac set up: its version, and Update, which the Mac runs over SSH as in Settings → Cloud.
    case 'cloud': {
      if (process.env.FORKSPACE_IN_CONTAINER) throw new Error('This is the cloud server. Update it from the Mac that set it up.');
      const st = (await desk?.({ type: 'cloud', action: 'status' })) as CloudState;
      if (m.action === 'update') {
        if (!st.host || !st.ready) throw new Error(`No cloud server is set up on your ${MAC}.`);
        if (st.busy) throw new Error('The cloud server is already updating.');
        if (st.version === st.mine) return { note: `The cloud server already runs ${st.mine}.` };
        await desk?.({ type: 'cloud', action: 'setup', host: st.host });
        return { note: `Updating the cloud server to ${st.mine}. It takes a few minutes.` };
      }
      return { data: { ready: !!st.host && !!st.ready, version: st.version, mine: st.mine, busy: !!st.busy, step: st.steps?.at(-1), error: st.error } };
    }
    case 'new': {
      if (!text && !attachList(m.attachments).length) throw new Error('Say what to do first.');
      const board = getBoard(String(m.project));
      if (!board) throw new Error(`That project is gone from your ${MAC}.`);
      const low = state.nodes.filter((n) => n.boardId === board.id).reduce((y, n) => Math.max(y, n.position.y), 0);
      const made = (await desk?.({ type: 'send', boardId: board.id, parentId: null, prompt: text, position: { x: 0, y: low + 400 }, attachments: attachList(m.attachments), team: typeof m.team === 'boolean' ? m.team : undefined, also: alsoList(m.also, board.id), ...(m.plan === 'plan' ? { plan: 'plan' } : {}) })) as { id?: string } | undefined;
      return { note: m.team ? 'Started a team.' : 'Started.', data: { agent: made?.id } };
    }
    case 'stop': {
      // One chat when the phone names it; every chat of the agent from the list, or with 'all'.
      const one = m.all === true ? undefined : named;
      const steps = stepsOf(needRoot()).filter((s) => (s.status === 'running' || s.status === 'waiting') && (!one || s.branchId === one));
      if (!steps.length) return { note: one ? 'Nothing is running in this chat.' : 'It had already stopped.' };
      const next = steps.some((s) => s.queued?.length);
      for (const s of steps) stop(s.id, true);
      return { note: next ? 'Stopped. Sending your message.' : 'Stopped.' };
    }
    case 'again': {
      const model = typeof m.model === 'string' ? m.model : undefined;
      await desk?.({ type: 'tryAgain', nodeId: String(m.step), model });
      return { note: 'Trying again.' };
    }
    case 'answer': {
      const step = getTurn(String(m.step));
      if (!step || step.pending?.requestId !== m.requestId) return { note: step?.status === 'waiting' || step?.status === 'running' ? `Already answered on your ${MAC}.` : 'It no longer waits for that.' };
      const decision = ['allow', 'always', 'deny', 'skip', 'self'].includes(m.decision) ? m.decision : null;
      if (!decision) throw new Error('Unknown answer.');
      const answers = m.answers && typeof m.answers === 'object' ? Object.fromEntries(Object.entries(m.answers).map(([k, v]) => [String(k), String(v)])) : undefined;
      answer(step.id, m.requestId, decision, answers, decision === 'deny' && text ? text : undefined);
      return { note: decision === 'allow' || decision === 'always' ? (answers ? 'Answered.' : 'Allowed.') : decision === 'self' ? 'Skipped. Run it yourself later.' : 'Denied.' };
    }
    case 'done':
    case 'reopen':
    case 'discard': {
      const r = needRoot();
      if (m.op === 'discard') await desk?.({ type: 'setDiscarded', nodeId: r.id, discarded: true });
      else await desk?.({ type: 'setCompleted', nodeId: r.id, completed: m.op === 'done', how: 'Done on the phone' });
      return { note: m.op === 'done' ? 'Marked done.' : m.op === 'reopen' ? 'Reopened.' : 'Discarded.' };
    }
    case 'keep': {
      const r = needRoot();
      const tip = headOf(r, line);
      if (m.mode !== 'commit' && m.mode !== 'folder') throw new Error('Commit or folder only.');
      const kept = (await desk?.({ type: 'keep', nodeId: tip.id, mode: m.mode, message: text || undefined })) as any;
      return { note: m.mode === 'commit' ? `Committed${kept?.commit ? ` ${kept.commit}` : ''}.` : 'Put in your folder.' };
    }
    case 'forget': {
      // Delete for good, like History on the desktop: only a finished task, never one still open.
      const r = needRoot();
      if (!finished(r)) throw new Error('Only finished tasks can be deleted. Mark it done or discard it first.');
      await desk?.({ type: 'deleteNodes', ids: [r.id] });
      return { note: 'Deleted for good.' };
    }
    case 'save': {
      // Saved on the phone to deal with at the Mac: a note in Notes, marked to review, linked back
      // to the step. The desktop reminds you about it when you're back.
      const quote = typeof m.quote === 'string' ? m.quote.trim().slice(0, TEXT_MAX) : '';
      const step = typeof m.step === 'string' ? getTurn(m.step) : undefined;
      const r = root && !root.parentId ? root : undefined;
      let body = [text, quote ? quote.split('\n').map((l: string) => `> ${l}`).join('\n') : ''].filter(Boolean).join('\n\n');
      if (!body && step) body = step.events.filter((e) => e.t === 'text').map((e) => (e as { text: string }).text).join('').trim().slice(0, TEXT_MAX);
      if (!body) throw new Error('Nothing to save.');
      const board = getBoard(r?.boardId ?? String(m.project ?? '')) ?? state.boards.find((b) => !b.home) ?? state.boards[0];
      if (!board) throw new Error(`Add a project on your ${MAC} first.`);
      const from = r ? { nodeId: (step ?? r).id, rootId: r.id, title: oneLine(r.title || r.prompt, 200) } : undefined;
      await desk?.({
        type: 'upsertNote',
        note: { kind: 'note', id: crypto.randomBytes(5).toString('hex'), boardId: board.id, text: body, color: '#fde68a', position: { x: 0, y: 0 }, createdAt: Date.now(), filed: true, review: 'todo', from, phone: dev?.name || 'your phone' },
      });
      return { note: `Saved to Notes on your ${MAC}.` };
    }
    case 'rename':
      if (!text) throw new Error('Type a name.');
      await desk?.({ type: 'setTitle', nodeId: needRoot().id, title: text.slice(0, 120) });
      return { note: 'Renamed.' };
    case 'shelf': {
      const to = m.to === 'active' || m.to === 'idle' ? m.to : null;
      if (!to) throw new Error('Active or Idle only.');
      await desk?.({ type: 'setShelf', nodeId: needRoot().id, to });
      return { note: to === 'active' ? 'Moved to Active.' : 'Moved to Idle.' };
    }
    case 'saveRepeat': {
      const r = (await desk?.({
        type: 'saveRepeat',
        reqId: '',
        repeat: {
          ...(typeof m.item === 'string' ? { id: m.item } : root ? { rootId: headOf(needRoot(), line).id } : { boardId: String(m.project ?? '') }),
          ...(text ? { prompt: text } : {}),
          ...(typeof m.time === 'string' ? { when: { kind: 'daily', at: m.time, days: m.days } } : typeof m.every === 'number' ? { when: { kind: 'every', minutes: m.every } } : {}),
          ...(typeof m.fresh === 'boolean' ? { fresh: m.fresh } : {}),
          ...(typeof m.notify === 'boolean' ? { notify: m.notify } : {}),
          ...(typeof m.on === 'boolean' ? { on: m.on } : {}),
        },
      })) as Repeat;
      return { note: r.on ? `${whenText(r.when)}. ${standing(r)}.` : 'Turned off.' };
    }
    case 'deleteRepeat':
      await desk?.({ type: 'deleteRepeat', reqId: '', id: needItem() });
      return { note: 'Deleted.' };
    // A learning card: got it, take that back, or explain it another way (which takes a moment: the page updates by itself).
    case 'card': {
      const step = stepsOf(needRoot(), kidsIndex()).find((s) => s.events.some((e) => e.t === 'tool' && e.id === needItem()));
      if (!step) throw new Error('That card is gone.');
      const what = m.what === 'again' ? 'again' : m.what === 'got' ? 'got' : 'clear';
      const job = desk?.({ type: 'learnCard', reqId: '', nodeId: step.id, eventId: needItem(), what });
      if (what !== 'again') {
        await job;
        return { note: what === 'got' ? "Got it. Agents won't explain this again." : 'Marked as not clear yet.' };
      }
      void Promise.resolve(job).catch((err: any) => emitOut({ type: 'toast', level: 'error', text: String(err?.message ?? err) }));
      return { note: 'Writing it another way…' };
    }
    case 'runRepeat':
      await desk?.({ type: 'runRepeat', reqId: '', id: needItem() });
      return { note: 'Running.' };
    case 'memo':
      await desk?.({ type: 'setTaskMemo', nodeId: needRoot().id, memo: text });
      return { note: 'Note saved.' };
    case 'run': {
      if (cfg.allowRun === false) throw new Error(`Running commands from your phone is off. Turn it on in Settings → Phone on the ${MAC}.`);
      const cmd = String(m.cmd ?? '').replace(/\s+$/, '');
      if (!cmd.trim()) throw new Error('Type a command.');
      if (cmd.length > 8000) throw new Error('That command is too long.');
      const root = needRoot();
      // In a terminal picked on the phone (0.185): any of this project's that is still open.
      if (m.term != null) {
        const t = phoneTerm(m.term, root);
        if (!t || t.exited !== undefined) throw new Error('That terminal has closed. Pick another or restart it.');
        // Something runs there: never type a new command into it. An agent's own shell gets one beside it, like the desktop's Run.
        if (t.busy || t.running) {
          if (!t.tag?.startsWith('run:')) throw new Error(`${t.running ?? 'Something'} is running in that terminal. Stop it first, or pick another.`);
          const owner = getTurn(t.tag.slice(4));
          const rootFor = owner && !owner.parentId ? owner : root;
          const n = (await desk?.({ type: 'runTask', nodeId: rootFor.id, branchId: headOf(rootFor, rootFor.id === root.id ? line : undefined).branchId, cmd })) as { id: string; finished?: number } | undefined;
          return { note: `Running on your ${MAC}, beside what was running.`, data: { term: n?.id, base: n?.finished ?? 0 } };
        }
        await desk?.({ type: 'runIn', id: t.id, cmd, rootId: t.tag?.startsWith('run:') && getTurn(t.tag.slice(4)) ? t.tag.slice(4) : root.id });
        return { note: `Running on your ${MAC}.`, data: { term: t.id, base: t.finished ?? 0 } };
      }
      const t = (await desk?.({ type: 'runTask', nodeId: root.id, branchId: headOf(root, line).branchId, cmd })) as { id: string; finished?: number } | undefined;
      return { note: `Running on your ${MAC}.`, data: { term: t?.id, base: t?.finished ?? 0 } };
    }
    case 'terms': {
      if (cfg.allowRun === false) throw new Error('Running commands from your phone is off.');
      const r = needRoot();
      const mine = `run:${r.id}`;
      const list = listTerminals(r.boardId).map((t) => ({
        id: t.id,
        label: termLabel(t, r),
        mine: t.tag === mine || undefined,
        busy: t.busy || undefined,
        running: t.running ?? undefined,
        exited: t.exited ?? undefined,
        lastExit: t.lastExit ?? undefined,
        cmd: cfg.showCode !== false ? t.cmd : undefined,
        at: t.createdAt,
      }));
      list.sort((a, b) => Number(!!b.mine) - Number(!!a.mine) || Number(a.exited !== undefined) - Number(b.exited !== undefined) || b.at - a.at);
      return { data: list };
    }
    case 'peek': {
      if (cfg.allowRun === false) throw new Error('Running commands from your phone is off.');
      const t = phoneTerm(m.term, root && !root.parentId ? root : undefined);
      if (!t) return { data: { gone: true } };
      const full = cfg.showCode !== false;
      const p = peekTerminal(t.id)!;
      const data: Record<string, unknown> = { busy: !!t.busy, running: t.running ?? null, exited: t.exited ?? null, finished: t.finished ?? 0, lastExit: t.lastExit ?? null };
      // Phones from 0.185 read it command by command, and only that. Show code off: no commands, no output.
      if (m.blocks) {
        const b = readTerminal(t.id)!;
        data.blocks = full ? b.blocks : [];
        data.before = full ? b.before : '';
      } else data.out = full ? p.out : '';
      return { data };
    }
    case 'interrupt': {
      if (cfg.allowRun === false) throw new Error('Running commands from your phone is off.');
      const t = phoneTerm(m.term, root && !root.parentId ? root : undefined);
      if (!t || t.exited !== undefined) return { note: 'That terminal is gone.' };
      writeTerminal(t.id, '\x03');
      return { note: 'Stopped.' };
    }
    case 'termInput': {
      // An answer to the program running there (a y/n question, a password prompt is better typed on the Mac).
      if (cfg.allowRun === false) throw new Error('Running commands from your phone is off.');
      const t = phoneTerm(m.term, needRoot());
      if (!t || t.exited !== undefined) throw new Error('That terminal has closed.');
      const say = String(m.text ?? '');
      if (say.length > 2000) throw new Error('That is too long.');
      writeTerminal(t.id, `${say.replace(/\r?\n/g, '\r')}\r`);
      return { note: 'Sent.' };
    }
    case 'termClear':
    case 'termRestart': {
      if (cfg.allowRun === false) throw new Error('Running commands from your phone is off.');
      const t = phoneTerm(m.term, needRoot());
      if (!t) throw new Error('That terminal is gone.');
      if (m.op === 'termClear') {
        wipeTerminal(t.id);
        return { note: 'Cleared.' };
      }
      const next = restartTerminal(t.id);
      return { note: 'Restarted.', data: { term: next.id, base: 0 } };
    }
    case 'unqueue':
    case 'sendQueued': {
      const tip = headOf(needRoot(), line);
      await desk?.(m.op === 'unqueue' ? { type: 'unqueue', nodeId: tip.id, id: needItem() } : { type: 'sendQueued', nodeId: tip.id });
      return { note: m.op === 'unqueue' ? 'Removed.' : 'Sending now.' };
    }
    case 'team': {
      const tip = headOf(needRoot(), line);
      if (m.action === 'on' || m.action === 'off' || m.action === 'reviewer') {
        const reviewer = m.reviewer === 'sonnet' || m.reviewer === 'builder' ? m.reviewer : undefined;
        await desk?.({ type: 'teamTab', branchId: tip.branchId, on: m.action === 'reviewer' ? undefined : m.action === 'on', reviewer });
        if (m.action === 'reviewer') return { note: reviewer === 'sonnet' ? 'Sonnet reviews this one.' : 'Its own model reviews this one.' };
        return { note: m.action === 'on' ? 'Team mode on for the next message.' : 'Team mode off.' };
      }
      if (!['approve', 'stop', 'resume'].includes(m.action)) throw new Error('Unknown team action.');
      await desk?.({ type: 'team', branchId: tip.branchId, action: m.action, parallel: m.parallel === true });
      return { note: m.action === 'approve' ? 'Brief approved. Building.' : m.action === 'stop' ? 'Team stopped.' : 'Team carries on.' };
    }
    case 'pr': {
      const tip = headOf(needRoot(), line);
      // One pull request by its link (phones from 0.175): whichever line of this agent opened it.
      const url = typeof m.url === 'string' ? m.url : undefined;
      if (url && m.action !== 'link' && m.action !== 'unlink') {
        const owner = stepsOf(needRoot()).map((s) => getBranch(s.branchId)).find((b) => prsOf(b).some((x) => x.url === url));
        if (!owner) throw new Error('That pull request is gone from this agent.');
        if (m.action === 'hide') await desk?.({ type: 'prHide', branchId: owner.id, url });
        else if (m.action === 'refresh') await desk?.({ type: 'refreshPr', branchId: owner.id, url });
        else if (m.action === 'fix') await desk?.({ type: 'prFix', branchId: owner.id, url });
        else if (m.action === 'say') {
          if (!text) throw new Error('Write something first.');
          await desk?.({ type: 'prSay', branchId: owner.id, url, prompt: text, attachments: [] });
        } else throw new Error('Unknown PR action.');
        return { note: m.action === 'hide' ? 'Put away.' : m.action === 'refresh' ? 'Checking the pull request.' : m.action === 'fix' ? 'Working on it.' : 'Sent.' };
      }
      if (m.action === 'link' || m.action === 'unlink') {
        const url = m.action === 'link' ? String(m.url ?? '').trim() : null;
        if (url !== null && !/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(url)) throw new Error('Paste a GitHub pull request link, like https://github.com/you/repo/pull/12.');
        await desk?.({ type: 'linkPr', branchId: tip.branchId, url });
        return { note: url ? 'Pull request linked.' : 'Unlinked.' };
      }
      if (m.action === 'refresh') await desk?.({ type: 'refreshPr', branchId: tip.branchId });
      else if (m.action === 'fix') await desk?.({ type: 'prFix', branchId: tip.branchId });
      else throw new Error('Unknown PR action.');
      return { note: m.action === 'fix' ? 'Fixing the PR.' : 'Checking the PR.' };
    }
    case 'diff': {
      if (cfg.showCode === false) throw new Error(`Code stays on your ${MAC}. Turn on "Show code on your phone" in Settings → Phone on the ${MAC}.`);
      const tip = headOf(needRoot(), line);
      const step = typeof m.step === 'string' ? getTurn(m.step) : tip;
      if (!step || step.boardId !== tip.boardId) throw new Error('Step not found.');
      const d = String((await desk?.({ type: 'diff', nodeId: step.id, whole: !m.step })) ?? '');
      return { data: fitDiff(d, 400_000) };
    }
    case 'project': {
      const board = getBoard(String(m.project));
      if (!board) throw new Error(`That project is gone from your ${MAC}.`);
      const patch: Record<string, unknown> = Object.fromEntries(Object.entries(m.patch ?? {}).filter(([k]) => BOARD_PATCH.has(k)));
      // To-dos go in as changes, by id. A phone's list can be hours old, so it never replaces the Mac's.
      if (Array.isArray(patch.todos)) {
        const { base, late } = todoBase(p.dev, m.at);
        patch.todoEdits = editsFrom(patch.todos as any[], base, late);
      }
      else if (m.patch?.todoEdits && typeof m.patch.todoEdits === 'object') patch.todoEdits = m.patch.todoEdits as TodoEdits;
      delete patch.todos;
      if (!Object.keys(patch).length) throw new Error('Nothing to change.');
      await desk?.({ type: 'updateBoard', id: board.id, patch });
      return { note: 'Saved.' };
    }
    case 'login':
      // Claude Code is logged out on this Mac. The browser opens there; on the phone, the link
      // signs you in and its page gives a code to send back with loginCode.
      return { data: await desk?.({ type: 'logIn' }) };
    case 'loginCode':
      await desk?.({ type: 'loginCode', code: text || String(m.code ?? '') });
      return { note: 'Sent. Logging in…' };
    case 'models':
      return {
        data: ((await desk?.({ type: 'listModels' })) as ModelChoice[] | undefined)
          // Asked by a step whose model ran out: only the ones worth switching to.
          ?.filter((x) => typeof m.outOf !== 'string' || !sameModel(m.outOf, x)),
      };
    case 'aside': {
      // A side question about part of a step's answer: answered beside it, never added to the thread.
      const step = getTurn(String(m.step));
      if (!step) throw new Error(`That step is gone from your ${MAC}.`);
      if (!text) throw new Error('Ask a question.');
      const a = (await desk?.({ type: 'askAside', nodeId: step.id, quote: String(m.quote ?? '').slice(0, 4000), question: text, root: typeof m.root === 'string' ? m.root : undefined })) as { id?: string } | undefined;
      return { note: 'Asked.', data: { id: a?.id } };
    }
    case 'asideAnswer': {
      const decision = ['allow', 'always', 'deny', 'skip', 'self'].includes(m.decision) ? m.decision : null;
      if (!decision) throw new Error('Unknown answer.');
      await desk?.({ type: 'asideAnswer', nodeId: String(m.step), id: needItem(), requestId: String(m.requestId), decision, message: text || undefined });
      return { note: decision === 'deny' ? 'Denied.' : 'Allowed.' };
    }
    case 'dropAside':
      await desk?.({ type: 'dropAside', nodeId: String(m.step), id: needItem() });
      return { note: 'Removed.' };
    case 'bye': {
      cfg.devices = cfg.devices.filter((d) => d.id !== p.dev);
      forgetJars(`${p.dev}:`);
      persist();
      applyAwake(wantAwake());
      changed();
      return;
    }
  }
  throw new Error(`This ${MAC} does not know that yet. Update Forkspace on your ${MAC}.`);
}

// ---- keeping phones current ----

let emitOut: (m: ServerMsg) => void = () => {};
const pendingRows = new Set<string>();
const pendingGone = new Set<string>();
let projectsChanged = false;
let repeatsChanged = false;
let flushTimer: NodeJS.Timeout | null = null;

/** The to-dos each phone was last sent, so a whole list from an older phone shows what it changed. */
const todosSent = new Map<string, { at: number; now: Map<string, string>; before?: Map<string, string> }>();
const todoMap = () => new Map((state.todos ?? []).map((t) => [t.id, todoKey({ ...t, status: t.status ?? (t.done ? 'done' : 'todo') })]));
const sawTodos = (dev: string, at?: number) => {
  const old = todosSent.get(dev);
  todosSent.set(dev, at === undefined ? { at: old?.at ?? 0, now: todoMap(), before: old?.before } : { at, now: todoMap(), before: old?.now });
};
/** A list sent together with a hello is one that waited for the connection: it goes by what the phone had before. */
const todoBase = (dev: string | undefined, at: number) => {
  const s = dev ? todosSent.get(dev) : undefined;
  const late = !!s && at - s.at < 1500;
  return { base: late ? s.before : s?.now, late };
};

const anyPhone = () => [...peers.values()].some((p) => p.keys);

/** Called with everything the server broadcasts; phones get the parts that matter to them, batched. */
export function phoneHear(msg: ServerMsg, broadcast: (m: ServerMsg) => void) {
  emitOut = broadcast;
  // A timer that rings reaches a closed app too, so this comes before "is a phone here".
  if (msg.type === 'ring') return void ringPhones(msg.clock);
  if (!relayUp || !anyPhone()) return;
  if (msg.type === 'liveOut') return void liveHear(msg.nodeId, msg.toolId, msg.tail);
  if (msg.type === 'clocks') {
    for (const [peer, p] of peers) if (p.keys) tell(peer, { op: 'clocks', list: clockRows() });
    return;
  }
  if (msg.type === 'weather') {
    for (const [peer, p] of peers) if (p.keys) tell(peer, { op: 'weather', now: weatherRow(msg.now), place: msg.place ?? null });
    return;
  }
  if (msg.type === 'node' && msg.node.kind === 'turn') {
    let r: TurnNode | undefined = msg.node;
    while (r?.parentId) r = getTurn(r.parentId);
    if (r) pendingRows.add(r.id);
  } else if (msg.type === 'branch') {
    const head = msg.branch.headNodeId ? getTurn(msg.branch.headNodeId) : undefined;
    let r: TurnNode | undefined = head;
    while (r?.parentId) r = getTurn(r.parentId);
    if (r) pendingRows.add(r.id);
    else for (const n of state.nodes) if (n.kind === 'turn' && n.branchId === msg.branch.id) {
      let x: TurnNode | undefined = n;
      while (x?.parentId) x = getTurn(x.parentId);
      if (x) pendingRows.add(x.id);
      break;
    }
  } else if (msg.type === 'nodesDeleted') for (const id of msg.ids) pendingGone.add(id);
  else if (msg.type === 'board' || msg.type === 'boardDeleted') projectsChanged = true;
  else if (msg.type === 'repeats') repeatsChanged = true;
  // Learn mode switched: the open agent's notes and diagrams show or hide.
  if (msg.type === 'learnMode' || msg.type === 'board') {
    for (const p of peers.values()) if (p.watching) pendingRows.add(p.watching);
  }
  // A run started or ended: the open agent's Run buttons may read differently now.
  if (msg.type === 'runs') for (const p of peers.values()) {
    if (p.watching) pendingRows.add(p.watching);
  }
  if (!['node', 'branch', 'nodesDeleted', 'board', 'boardDeleted', 'learnMode', 'runs', 'repeats'].includes(msg.type)) return;
  if (!flushTimer) flushTimer = setTimeout(flush, 300);
}

// ---- a running command's output ----
// The desktop gets the end of a running command's output a few times a second. A phone watching that
// agent gets it too, at most once a second per command, and only phones that said they show it.
// Command output is code: it stays on the Mac when Show code is off. A review's progress is words.

const LIVE_EVERY = 1000;
const liveWaiting = new Map<string, { peer: string; body: Record<string, unknown> }>();
const liveSent = new Map<string, number>();
let liveTimer: NodeJS.Timeout | null = null;

function liveHear(nodeId: string, toolId: string, tail: string | null) {
  const node = getTurn(nodeId);
  if (!node) return;
  let root: TurnNode | undefined = node;
  while (root?.parentId) root = getTurn(root.parentId);
  if (!root) return;
  const call = node.events.find((e) => e.t === 'tool' && e.id === toolId) as Extract<TurnEvent, { t: 'tool' }> | undefined;
  const review = !!call && /review_changes$/.test(call.name);
  if (!review && cfg.showCode === false) return;
  // The newest 2,000 characters are plenty for the 12 lines a phone shows.
  const body = { op: 'live', agent: root.id, step: nodeId, tool: toolId, tail: tail === null ? null : tail.slice(-2000) };
  for (const [peer, p] of peers) {
    if (!p.keys || p.watching !== root.id || !p.hears?.has('live')) continue;
    const key = `${peer}:${toolId}`;
    if (tail === null) {
      liveWaiting.delete(key);
      liveSent.delete(key);
      tell(peer, body);
      continue;
    }
    if (Date.now() - (liveSent.get(key) ?? 0) >= LIVE_EVERY) {
      liveSent.set(key, Date.now());
      tell(peer, body);
    } else {
      liveWaiting.set(key, { peer, body });
      liveTimer ??= setTimeout(liveFlush, LIVE_EVERY);
    }
  }
}

function liveFlush() {
  liveTimer = null;
  for (const [key, w] of liveWaiting) {
    liveWaiting.delete(key);
    liveSent.set(key, Date.now());
    if (peers.get(w.peer)?.watching === w.body.agent) tell(w.peer, w.body);
  }
  if (liveSent.size > 500) for (const [k, at] of liveSent) if (Date.now() - at > 60_000) liveSent.delete(k);
}

// ---- timers and alarms ----

/** A timer or alarm rang: an open app shows it, a closed one gets a notification (apps that know how). */
function ringPhones(clock: Clock) {
  if (!cfg.on) return;
  const { title, body } = ringText(clock);
  const online = new Set<string>();
  if (relayUp)
    for (const [peer, p] of peers) {
      if (!p.keys || !p.dev) continue;
      online.add(p.dev);
      tell(peer, { op: 'ring', clock, title, body });
    }
  for (const dev of cfg.devices) {
    if (online.has(dev.id) || !dev.hears?.includes('ring')) continue;
    const key = `${dev.id}:clock:${clock.id}:${clock.rang ?? clock.at}`;
    if (lastPush.has(key)) continue;
    // No agent: tapping it opens the app's home. Timers ring whatever you chose for agents.
    const note: Owed = { dev: dev.id, key, kind: 'done', title, body, agent: '', at: Date.now(), always: true };
    if (!push(dev, note)) owed.set(key, note);
  }
}

function flush() {
  flushTimer = null;
  const kids = kidsIndex();
  const rows = [...pendingRows]
    .map((id) => getTurn(id))
    .filter((r): r is TurnNode => !!r && !r.parentId)
    .map((r) => agentRow(r, kids));
  const gone = [...pendingGone].filter((id) => !getTurn(id));
  const projects = projectsChanged ? state.boards.map(projectRow) : undefined;
  const repeats = repeatsChanged ? repeatRows() : undefined;
  for (const [peer, p] of peers) {
    if (!p.keys) continue;
    tell(peer, { op: 'agents', agents: rows, gone, ...(projects ? { projects } : {}), ...(repeats ? { repeats } : {}) });
    if (projects && p.dev) sawTodos(p.dev);
    if (p.watching && (pendingRows.has(p.watching) || projectsChanged)) {
      const built = detail(p.watching, p.branch, p.more, p.elsewhere);
      const page = JSON.stringify(built);
      if (page !== p.lastDetail) {
        p.lastDetail = page;
        const before = p.sentSteps;
        p.sentSteps = stepsSent(built);
        if (built && before && p.delta) {
          // While an agent works this goes out about three times a second. Most of the page is
          // earlier steps that haven't moved: send only the steps that changed, and the order.
          const now = p.sentSteps!;
          const steps = built.steps.filter((s) => before.get(s.id) !== now.get(s.id));
          tell(peer, { op: 'detailPatch', order: built.steps.map((s) => s.id), data: { ...built, steps } });
        } else tell(peer, { op: 'detail', data: JSON.parse(page) });
      }
    }
  }
  pendingRows.clear();
  pendingGone.clear();
  projectsChanged = false;
  repeatsChanged = false;
}

// ---- notifications ----
// A phone with the app open hears it straight away. A closed app gets a push: the relay hands Apple
// a plain "Forkspace" alert plus a sealed blob, and the app's notification extension opens the blob
// on the phone to show the real text. Apple and the relay never see what it says.

const lastPush = new Map<string, number>();
/** A Firebase registration token, as an Android phone sends it. */
const FCM_TOKEN = /^[A-Za-z0-9_:\-]{100,400}$/;

export function phoneNotify(node: TurnNode, kind: 'waiting' | 'finished') {
  if (!cfg.on) return;
  let root: TurnNode = node;
  for (let up = root.parentId ? getTurn(root.parentId) : undefined; up; up = up.parentId ? getTurn(up.parentId) : undefined) root = up;
  const board = getBoard(node.boardId);
  const state_ = kind === 'waiting' ? 'needs' : node.status === 'error' ? 'failed' : 'done';
  const title = `${state_ === 'needs' ? 'Needs you' : state_ === 'failed' ? 'Failed' : 'Done'} · ${board?.name ?? 'Forkspace'}`;
  // Work on a pull request is on its own branch: say which, so you know where to look.
  const name = `${node.forPr ? `PR #${node.forPr} · ` : ''}${root.title || root.prompt}`;
  const ask = node.pending;
  const said = [...node.events].reverse().find((e) => e.t === 'text') as { text: string } | undefined;
  const body = oneLine(
    state_ === 'needs'
      ? ask?.toolName === 'AskUserQuestion'
        ? `${name}: has a question`
        : `${ask ? `${node.forPr ? `PR #${node.forPr} · ` : ''}Allow ${repeatAsk(ask.toolName, ask.input)?.name ?? ask.toolName}${ask.input.command ? `: ${ask.input.command}` : ''}?` : name}`
      : `${name}${said ? ` · ${plain(said.text)}` : ''}`,
    220,
  );
  const online = new Set<string>();
  for (const [peer, p] of peers) {
    if (!p.keys || !p.dev) continue;
    online.add(p.dev);
    tell(peer, { op: 'alert', kind: state_, title, body, agent: root.id });
  }
  for (const dev of cfg.devices) {
    if (online.has(dev.id)) continue;
    // Each question gets its own notification. Anything else: one per agent and state every 20 s at most.
    const key = ask ? `${dev.id}:${ask.requestId}` : state_ === 'needs' ? `${dev.id}:${node.id}:${body}` : `${dev.id}:${root.id}:${state_}`;
    const last = lastPush.get(key);
    if (last !== undefined && (ask || Date.now() - last < 20_000)) continue;
    const note: Owed = { dev: dev.id, key, kind: state_, title, body, agent: root.id, at: Date.now(), step: ask ? node.id : undefined, request: ask?.requestId };
    if (!push(dev, note)) owed.set(key, note);
  }
}

interface Owed {
  dev: string;
  key: string;
  kind: 'needs' | 'failed' | 'done';
  title: string;
  body: string;
  agent: string;
  at: number;
  /** The question it's about: not sent late once it's answered. */
  step?: string;
  request?: string;
  /** A timer or alarm: sent whatever the phone chose for agents' notifications. */
  always?: boolean;
}
/** Notifications that couldn't go because the relay was away. They go when it's back, up to an hour late. */
const owed = new Map<string, Owed>();

/** False: the relay isn't there right now. */
function push(dev: PhoneDevice, n: Owed): boolean {
  if (!(dev.apns || dev.fcm) || (!n.always && (n.kind === 'needs' ? dev.notify?.needs === false : dev.notify?.done === false))) return true;
  if (ws?.readyState !== WebSocket.OPEN) return false;
  const sealed = seal(linkKeys(dev.pk).out, { title: n.title, body: n.body, agent: n.agent, kind: n.kind, at: n.at, ...(n.always ? { clock: true } : {}) });
  const d = `${sealed.n}.${sealed.c}`;
  const thread = n.agent || 'clocks';
  if (dev.apns) ws.send(JSON.stringify({ t: 'push', tok: dev.apns, env: dev.apnsEnv ?? 'production', kind: n.kind, d, thread }));
  if (dev.fcm) ws.send(JSON.stringify({ t: 'push', fcm: dev.fcm, kind: n.kind, d, thread }));
  lastPush.set(n.key, Date.now());
  for (const [k, at] of lastPush) if (Date.now() - at > 24 * 3_600_000) lastPush.delete(k);
  return true;
}

function sendOwed() {
  const online = new Set([...peers.values()].map((p) => p.dev));
  for (const [key, n] of [...owed]) {
    const dev = cfg.devices.find((d) => d.id === n.dev);
    const answered = n.request && getTurn(n.step!)?.pending?.requestId !== n.request;
    // An open app has already been told what it missed.
    if (!dev || answered || online.has(n.dev) || Date.now() - n.at > 3_600_000 || push(dev, n)) owed.delete(key);
  }
}

export function startPhoneLink(broadcast: (m: ServerMsg) => void) {
  emitOut = broadcast;
  connect();
  applyAwake(wantAwake());
}
