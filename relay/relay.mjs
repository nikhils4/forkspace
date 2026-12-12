// Forkspace relay: passes sealed messages between one Mac and the phones paired with it.
// It never sees a key. It can't read what passes through or forge a message; it only knows
// random room ids. Run it anywhere: `node relay.mjs` (PORT, default 8787).
import crypto from 'node:crypto';
import http from 'node:http';
import http2 from 'node:http2';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const MAX_PHONES = 8;
const MAX_MSG = 2 * 1024 * 1024;
/** Per connection: a burst of 200, then 40 a second. */
const RATE = { burst: 200, perSec: 40 };

// ---- notifications ----
// When a phone's app is closed the Mac asks us to wake it. Apple gets a plain alert ("An agent needs
// you") and a sealed blob that only the phone can open; the app's notification extension shows the
// real text. Needs the APNs key as Fly secrets: APNS_KEY (the .p8 text), APNS_KEY_ID, APNS_TEAM_ID,
// APNS_TOPIC (the app's bundle id). Without them pushes are dropped and everything else still works.
const APNS = {
  key: (process.env.APNS_KEY || '').replace(/\\n/g, '\n'),
  keyId: process.env.APNS_KEY_ID || '',
  team: process.env.APNS_TEAM_ID || '',
  topic: process.env.APNS_TOPIC || 'com.nikhils4.forkspace',
};
const pushOn = !!(APNS.key && APNS.keyId && APNS.team);
/** Per room: 120 pushes an hour. */
const PUSH_PER_HOUR = 120;
const GENERIC = { needs: 'An agent needs you', done: 'An agent finished', failed: 'An agent stopped with an error' };

let jwt = { tok: '', at: 0 };
function apnsJwt() {
  if (jwt.tok && Date.now() - jwt.at < 40 * 60_000) return jwt.tok;
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: 'ES256', kid: APNS.keyId });
  const body = enc({ iss: APNS.team, iat: Math.floor(Date.now() / 1000) });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: APNS.key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  jwt = { tok: `${head}.${body}.${sig}`, at: Date.now() };
  return jwt.tok;
}

const sessions = {};
function apnsSession(env) {
  const host = env === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
  let s = sessions[env];
  if (!s || s.closed || s.destroyed) {
    s = sessions[env] = http2.connect(host);
    s.on('error', () => s.destroy());
    s.setTimeout(10 * 60_000, () => s.close());
  }
  return s;
}

function push(r, m) {
  if (!pushOn) return;
  if (typeof m.tok !== 'string' || !/^[0-9a-f]{32,200}$/i.test(m.tok)) return;
  if (typeof m.d !== 'string' || m.d.length > 3000) return;
  const now = Date.now();
  r.pushes = (r.pushes ?? []).filter((t) => now - t < 3600_000);
  if (r.pushes.length >= PUSH_PER_HOUR) return;
  r.pushes.push(now);
  const kind = GENERIC[m.kind] ? m.kind : 'done';
  const payload = JSON.stringify({
    aps: { alert: { title: 'Forkspace', body: GENERIC[kind] }, sound: 'default', 'mutable-content': 1, 'thread-id': typeof m.thread === 'string' ? m.thread.slice(0, 64) : 'forkspace', 'interruption-level': kind === 'needs' ? 'time-sensitive' : 'active' },
    f: m.d,
  });
  try {
    const req = apnsSession(m.env === 'sandbox' ? 'sandbox' : 'production').request({
      ':method': 'POST',
      ':path': `/3/device/${m.tok}`,
      authorization: `bearer ${apnsJwt()}`,
      'apns-topic': APNS.topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(now / 1000) + 3600),
    });
    let out = '';
    req.setEncoding('utf8');
    req.on('response', (h) => {
      const status = h[':status'];
      req.on('data', (c) => (out += c));
      req.on('end', () => {
        if (status !== 200) console.log(`push ${status} ${out.slice(0, 200)}`);
        // A dead token: tell the Mac so it stops sending to it.
        if (status === 410 || (status === 400 && out.includes('BadDeviceToken'))) send(r.mac, { t: 'pushGone', tok: m.tok });
      });
    });
    req.on('error', () => {});
    req.end(payload);
  } catch (err) {
    console.log(`push failed: ${err?.message ?? err}`);
  }
}

const roomOf = (secret) => crypto.createHash('sha256').update(`forkspace-room:${secret}`).digest('base64url').slice(0, 32);

/** room id → { mac, phones: Map<peerId, socket> } */
const rooms = new Map();
const room = (id) => rooms.get(id) ?? rooms.set(id, { mac: null, phones: new Map() }).get(id);
const tidy = (id) => {
  const r = rooms.get(id);
  if (r && !r.mac && !r.phones.size) rooms.delete(id);
};

const server = http.createServer((req, res) => {
  res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'text/plain' });
  res.end(req.url === '/health' ? 'ok' : 'Forkspace relay');
});
const wss = new WebSocketServer({ server, maxPayload: MAX_MSG });

function limiter(ws) {
  let tokens = RATE.burst;
  let at = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(RATE.burst, tokens + ((now - at) / 1000) * RATE.perSec);
    at = now;
    if (tokens < 1) {
      ws.close(1008, 'slow down');
      return false;
    }
    tokens -= 1;
    return true;
  };
}

const send = (ws, obj) => ws?.readyState === 1 && ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/', 'http://x');
  const ok = limiter(ws);
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => ws.terminate());

  if (url.pathname === '/mac') {
    const secret = url.searchParams.get('s') || '';
    if (secret.length < 32) return ws.close(1008, 'no room');
    const id = roomOf(secret);
    const r = room(id);
    // A Mac that reconnects takes over from its old socket.
    if (r.mac && r.mac !== ws) r.mac.close(4000, 'replaced');
    r.mac = ws;
    for (const [p, ph] of r.phones) {
      send(ws, { t: 'join', p });
      send(ph, { t: 'mac', on: true });
    }
    ws.on('message', (raw) => {
      if (!ok()) return;
      let m;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m?.t === 'push') return push(r, m);
      const ph = r.phones.get(m?.p);
      if (!ph) return;
      if (m.t === 'kick') return ph.close(4001, 'removed');
      if (m.t === 'msg' && typeof m.d === 'string') send(ph, m.d);
    });
    ws.on('close', () => {
      if (r.mac !== ws) return;
      r.mac = null;
      for (const ph of r.phones.values()) send(ph, { t: 'mac', on: false });
      tidy(id);
    });
    return;
  }

  if (url.pathname === '/phone') {
    const id = url.searchParams.get('room') || '';
    if (!/^[A-Za-z0-9_-]{32}$/.test(id)) return ws.close(1008, 'no room');
    const r = room(id);
    if (r.phones.size >= MAX_PHONES) return ws.close(1013, 'room full');
    const p = crypto.randomBytes(9).toString('base64url');
    r.phones.set(p, ws);
    send(ws, { t: 'mac', on: !!r.mac });
    send(r.mac, { t: 'join', p });
    ws.on('message', (raw) => {
      if (!ok() || !r.mac) return;
      send(r.mac, { t: 'msg', p, d: String(raw) });
    });
    ws.on('close', () => {
      r.phones.delete(p);
      send(r.mac, { t: 'leave', p });
      tidy(id);
    });
    return;
  }
  ws.close(1008, 'unknown');
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) {
      ws.terminate();
      continue;
    }
    ws.alive = false;
    ws.ping();
  }
}, 30_000).unref();

server.listen(PORT, () => console.log(`Forkspace relay on :${PORT}${pushOn ? ' (push on)' : ''}`));
