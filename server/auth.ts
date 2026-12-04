import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { HOME } from './store.ts';

// One access key per install. Every client needs it to open the WebSocket. Pages opened directly
// on this Mac (http://localhost) get it automatically; other web pages can't read it.

const FILE = path.join(HOME, 'auth.json');

interface Auth {
  token: string;
}

const newToken = () => crypto.randomBytes(24).toString('base64url');

function load(): Auth {
  try {
    const a = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Auth;
    if (a.token) return { token: a.token };
  } catch {}
  return { token: newToken() };
}

const auth = load();
const persist = () => fs.writeFileSync(FILE, JSON.stringify(auth, null, 2), { mode: 0o600 });
persist();

export const getToken = () => auth.token;

export function checkToken(t: string | null | undefined): boolean {
  if (!t) return false;
  const a = Buffer.from(t);
  const b = Buffer.from(auth.token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const FORWARD_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'tailscale-user-login'];

/**
 * True only for a browser on this machine talking to us directly:
 * loopback socket, a localhost Host header (blocks DNS rebinding) and no proxy headers
 * (tunnels like Tailscale Serve or Cloudflare connect from loopback too).
 */
export function isLocalRequest(req: IncomingMessage): boolean {
  const ra = req.socket.remoteAddress ?? '';
  const loopback = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  const localHost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  const proxied = FORWARD_HEADERS.some((h) => req.headers[h] != null);
  return loopback && localHost && !proxied;
}
