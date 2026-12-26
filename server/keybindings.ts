import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './store.ts';

// Your own shortcuts: ~/.forkspace/keybindings.json, written by the ? sheet or by hand.
// { "agent.new": "Mod+Shift+N", "sky.toggle": null, "tab.next": ["Ctrl+Tab", "Alt+Right"] }
// The app checks each key; here we only keep the file's shape sane. A file that doesn't parse
// is ignored, and the last good one stays in use until it does.

export const KEYBINDINGS = path.join(HOME, 'keybindings.json');
export type KeyMap = Record<string, string[] | null>;

/** Only action ids with a key, a list of keys or null. Anything else is dropped. */
export function cleanKeys(raw: unknown): KeyMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: KeyMap = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, 300)) {
    if (!/^[a-z][\w.-]{0,60}$/i.test(id)) continue;
    if (v === null) out[id] = null;
    else if (typeof v === 'string' && v.length <= 40) out[id] = [v];
    else if (Array.isArray(v)) out[id] = v.filter((x): x is string => typeof x === 'string' && x.length <= 40).slice(0, 4);
  }
  return out;
}

let last: KeyMap = {};
let lastText = '';
/** The file as it is now, or the last good one when it doesn't parse. */
export function readKeys(): KeyMap {
  let text: string;
  try {
    text = fs.readFileSync(KEYBINDINGS, 'utf8');
  } catch {
    lastText = '';
    return (last = {});
  }
  if (text === lastText) return last;
  try {
    last = cleanKeys(text.trim() ? JSON.parse(text) : {});
    lastText = text;
  } catch {
    console.error(`Ignoring ${KEYBINDINGS}: it isn't valid JSON.`);
  }
  return last;
}

export function writeKeys(raw: unknown): KeyMap {
  const map = cleanKeys(raw);
  const sorted = Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
  const text = JSON.stringify(sorted, null, 2) + '\n';
  fs.mkdirSync(path.dirname(KEYBINDINGS), { recursive: true });
  fs.writeFileSync(KEYBINDINGS + '.tmp', text);
  fs.renameSync(KEYBINDINGS + '.tmp', KEYBINDINGS);
  last = map;
  lastText = text;
  return map;
}

/** Calls back with the keys whenever the file is saved (and still parses). */
export function watchKeys(onChange: (map: KeyMap) => void) {
  fs.watchFile(KEYBINDINGS, { interval: 600 }, (cur, prev) => {
    if (cur.mtimeMs === prev.mtimeMs) return;
    const before = JSON.stringify(last);
    const map = readKeys();
    if (JSON.stringify(map) !== before) onChange(map);
  });
}
