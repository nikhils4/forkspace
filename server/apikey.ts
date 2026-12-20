import fs from 'node:fs';
import path from 'node:path';
import { startAgain } from './login.ts';
import { emitToast } from './runner.ts';
import { HOME } from './store.ts';

// Sign in with an Anthropic API key instead of a Claude.ai login. The key lives in Forkspace's
// own folder, readable only by you, and every agent run gets it as ANTHROPIC_API_KEY.
// A key already set where Forkspace was started wins, and is never written or removed here.

const FILE = path.join(HOME, 'apikey.json');
const fromStart = !!process.env.ANTHROPIC_API_KEY;
let saved = false;

/** At start: use the saved key, unless one was already given. */
export function loadApiKey() {
  if (fromStart) return;
  try {
    const k = JSON.parse(fs.readFileSync(FILE, 'utf8')).key;
    if (typeof k === 'string' && k) {
      process.env.ANTHROPIC_API_KEY = k;
      saved = true;
    }
  } catch {}
}

export function apiKeyState() {
  const k = process.env.ANTHROPIC_API_KEY;
  return { saved, fromStart, end: k ? k.slice(-4) : undefined };
}

/** Check the key with Anthropic once, then save it and start again what stopped for a login. */
export async function setApiKey(raw: string) {
  const key = raw.trim();
  if (fromStart) throw new Error('A key was set where Forkspace started. Change it there.');
  if (!/^sk-ant-[\w-]{20,}$/.test(key)) throw new Error("That doesn't look like an Anthropic API key. It starts with sk-ant-.");
  const r = await fetch('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r) throw new Error("Couldn't reach Anthropic to check the key. Try again.");
  if (r.status === 401 || r.status === 403) throw new Error('Anthropic says this key is not valid.');
  if (!r.ok) throw new Error(`Anthropic answered ${r.status} when checking the key. Try again.`);
  fs.writeFileSync(FILE, JSON.stringify({ key }), { mode: 0o600 });
  fs.chmodSync(FILE, 0o600);
  process.env.ANTHROPIC_API_KEY = key;
  saved = true;
  const n = await startAgain();
  emitToast(`Agents now use your API key.${n ? ` Started ${n === 1 ? 'one' : n} again.` : ''}`);
  return apiKeyState();
}

/** Forget the saved key. Agents go back to the Claude login. */
export function clearApiKey() {
  if (fromStart) throw new Error('A key was set where Forkspace started. Remove it there.');
  fs.rmSync(FILE, { force: true });
  delete process.env.ANTHROPIC_API_KEY;
  saved = false;
  return apiKeyState();
}
