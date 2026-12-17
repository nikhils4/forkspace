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
  topic: process.env.APNS_TOPIC || '',
};
const pushOn = !!(APNS.key && APNS.keyId && APNS.team && APNS.topic);
// Android phones: Firebase Cloud Messaging. Needs FCM_SERVICE_ACCOUNT as a Fly secret (the service
// account JSON from Firebase, with permission to send messages). Google gets only the sealed blob,
// as data; the app opens it on the phone and shows the real text.
const FCM = (() => {
  try {
    const sa = JSON.parse(process.env.FCM_SERVICE_ACCOUNT || '');
    return sa.client_email && sa.private_key && sa.project_id ? sa : null;
  } catch {
    return null;
  }
})();
let fcmAuth = { tok: '', until: 0 };
async function fcmToken() {
  if (fcmAuth.tok && Date.now() < fcmAuth.until) return fcmAuth.tok;
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const head = enc({ alg: 'RS256', typ: 'JWT' });
  const body = enc({ iss: FCM.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), FCM.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${body}.${sig}` }),
  });
  const j = await res.json();
  if (!j.access_token) throw new Error(`token ${res.status}`);
  fcmAuth = { tok: j.access_token, until: Date.now() + 50 * 60_000 };
  return fcmAuth.tok;
}

async function pushAndroid(r, m, kind) {
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${FCM.project_id}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await fcmToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: m.fcm,
          data: { f: m.d, kind, thread: typeof m.thread === 'string' ? m.thread.slice(0, 64) : 'forkspace' },
          android: { priority: 'HIGH', ttl: '3600s' },
        },
      }),
    });
    if (res.ok) return;
    const out = await res.text();
    console.log(`fcm ${res.status} ${out.slice(0, 200)}`);
    // A dead token: tell the Mac so it stops sending to it.
    if (res.status === 404 || out.includes('UNREGISTERED')) send(r.mac, { t: 'pushGone', tok: m.fcm });
  } catch (err) {
    console.log(`fcm failed: ${err?.message ?? err}`);
  }
}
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
  if (typeof m.d !== 'string' || m.d.length > 3000) return;
  const android = typeof m.fcm === 'string' && /^[A-Za-z0-9_:\-]{100,400}$/.test(m.fcm);
  if (android ? !FCM : !pushOn || typeof m.tok !== 'string' || !/^[0-9a-f]{32,200}$/i.test(m.tok)) return;
  const now = Date.now();
  r.pushes = (r.pushes ?? []).filter((t) => now - t < 3600_000);
  if (r.pushes.length >= PUSH_PER_HOUR) return;
  r.pushes.push(now);
  const kind = GENERIC[m.kind] ? m.kind : 'done';
  if (android) return void pushAndroid(r, m, kind);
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

/** Waiting to go out, to one socket and to all of them: someone who stops reading can't fill the memory everyone shares. */
const MAX_WAITING = 8 * 1024 * 1024;
const MAX_WAITING_ALL = 64 * 1024 * 1024;
function send(ws, obj) {
  if (ws?.readyState !== 1) return;
  const d = typeof obj === 'string' ? obj : JSON.stringify(obj);
  // A phone's frame grows when it's wrapped. The Mac refuses bigger ones by hanging up, so they stop here.
  if (Buffer.byteLength(d) > MAX_MSG) return;
  if (ws.bufferedAmount > MAX_WAITING) return ws.terminate();
  if (ws.bufferedAmount > 256 * 1024) {
    let all = 0;
    for (const c of wss.clients) all += c.bufferedAmount;
    if (all > MAX_WAITING_ALL) return ws.terminate();
  }
  ws.send(d);
}

wss.on('connection', (ws, req) => {
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => ws.terminate());
  let url;
  try {
    url = new URL(req.url || '/', 'http://x');
  } catch {
    return ws.close(1008, 'unknown');
  }
  const ok = limiter(ws);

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
