// Forkspace relay: passes sealed messages between one Mac and the phones paired with it.
// It never sees a key. It can't read what passes through or forge a message; it only knows
// random room ids. Run it anywhere: `node relay.mjs` (PORT, default 8787).
import crypto from 'node:crypto';
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const MAX_PHONES = 8;
const MAX_MSG = 2 * 1024 * 1024;
/** Per connection: a burst of 200, then 40 a second. */
const RATE = { burst: 200, perSec: 40 };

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

server.listen(PORT, () => console.log(`Forkspace relay on :${PORT}`));
