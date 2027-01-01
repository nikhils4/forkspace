import type { CodeMap, TurnEvent, TurnNode } from '../shared/types.ts';
import { editCounts, lineDiff } from './diff.ts';

// Watch mode's plain logic, kept apart from the screen so scripts/check-watch.ts can test it: what
// the agent said it was about to do, one line for each thing it did, the files it touched by area,
// and how fast the replay goes when the agent gets ahead of it.

export type Tool = Extract<TurnEvent, { t: 'tool' }>;

/** One thing the agent did, with the words it said just before it. */
export interface Act {
  key: string;
  turnId: string;
  e: Tool;
  /** What it said it was about to do (its last words before this call), if anything. */
  why: string;
}

const REASON_MAX = 240;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Its words before this call, back to the call before it: the last thing it said, in one line. */
export function reasonBefore(events: TurnEvent[], i: number): string {
  for (let j = i - 1; j >= 0; j--) {
    const e = events[j];
    if (e.t === 'tool') break;
    if (e.t === 'text' && e.text.trim()) return clip(e.text.replace(/\s+/g, ' ').trim(), REASON_MAX);
  }
  const e = events[i];
  const d = e?.t === 'tool' ? (e.input as any)?.description : undefined;
  return typeof d === 'string' ? clip(d.trim(), REASON_MAX) : '';
}

/** Every call in these steps, oldest first, each with its reason. */
export function actsOf(turns: TurnNode[]): Act[] {
  const out: Act[] = [];
  for (const t of turns)
    t.events.forEach((e, i) => {
      if (e.t === 'tool') out.push({ key: `${t.id}:${e.id}`, turnId: t.id, e, why: reasonBefore(t.events, i) });
    });
  return out;
}

const short = (s: string, n = 70) => clip(s.replace(/\s+/g, ' ').trim(), n);

/** On a Mac /tmp and /var are links into /private: an agent can write either form of the same path. */
const real = (p: string) => p.replace(/^\/private(?=\/(?:tmp|var|etc)\/)/, '');

/** A path inside the project, relative to its folder; null for one outside it. */
export function relTo(cwd: string | undefined, path: unknown): string | null {
  if (!cwd || typeof path !== 'string') return null;
  if (!path.startsWith('/')) return path;
  const p = real(path);
  const dir = real(cwd);
  return p.startsWith(dir + '/') ? p.slice(dir.length + 1) : null;
}

/** The file a call is about, inside the project, or null. */
export const fileOf = (e: Tool, cwd?: string) => relTo(cwd, (e.input as any)?.file_path ?? (e.input as any)?.notebook_path);

/** One line for what it did: "Opened client/App.tsx", "Ran npm test". */
export function say(e: Tool, cwd?: string): string {
  const i = (e.input ?? {}) as any;
  const f = fileOf(e, cwd) ?? (typeof i.file_path === 'string' ? i.file_path.split('/').pop() : '');
  switch (e.name) {
    case 'Read':
      return `Opened ${f}`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Edited ${f}`;
    case 'Write':
      return `Wrote ${f}`;
    case 'Bash':
      return `Ran ${short(String(i.command ?? ''), 60)}`;
    case 'Grep':
      return `Searched the code for "${short(String(i.pattern ?? ''), 40)}"`;
    case 'Glob':
      return `Looked for files ${short(String(i.pattern ?? ''), 40)}`;
    case 'Task':
    case 'Agent':
      return `Sent a helper: ${short(String(i.description ?? i.prompt ?? ''), 50)}`;
    case 'WebFetch':
      return `Read a web page`;
    case 'WebSearch':
      return `Searched the web for "${short(String(i.query ?? ''), 40)}"`;
    case 'TodoWrite':
      return 'Updated its to-do list';
    case 'mcp__forkspace__note':
      return short(String(i.text ?? 'Left a note'), 90);
    case 'mcp__forkspace__diagram':
      return `Drew a learning card: ${short(String(i.title ?? ''), 50)}`;
    default:
      return e.name.startsWith('mcp__') ? `Used ${e.name.split('__').slice(1).join(' ')}` : `Used ${e.name}`;
  }
}

/** The box that rides with the pointer: what it's doing in a few words, and in plain words why. */
export interface PtrTip {
  head: string;
  /** Shown as code: a command, a pattern. */
  mono?: boolean;
  /** "+4 −2" on an edit. */
  count?: string;
  body: string;
}

const TIP_MAX = 160;

export function tipFor(a: Act, cwd?: string): PtrTip {
  const { e } = a;
  const i = (e.input ?? {}) as any;
  const f = fileOf(e, cwd) ?? (typeof i.file_path === 'string' ? i.file_path.split('/').pop() : '');
  const why = clip(a.why, TIP_MAX);
  switch (e.name) {
    case 'Read': {
      const from = Number(i.offset) || 0;
      const to = from && Number(i.limit) ? from + Number(i.limit) - 1 : 0;
      return { head: `Reading ${f}`, count: from ? (to ? `lines ${from}–${to}` : `from line ${from}`) : undefined, body: why };
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'Write': {
      // A Write may be a new file or a whole one written over: "Writing" is true either way.
      const c = editCounts(e);
      return { head: `${e.name === 'Write' ? 'Writing' : 'Changing'} ${f}`, count: c ? `+${c.add} −${c.del}` : undefined, body: why };
    }
    case 'Bash': {
      // Its own one-line description says what the command does; its words before say why.
      const d = typeof i.description === 'string' ? i.description.trim() : '';
      return { head: short(String(i.command ?? ''), 70), mono: true, body: clip(d || why, TIP_MAX) };
    }
    case 'Grep':
      return { head: `Searching the code for`, count: `"${short(String(i.pattern ?? ''), 40)}"`, body: why };
    case 'Glob':
      return { head: `Looking for files`, count: short(String(i.pattern ?? ''), 40), body: why };
    default:
      return { head: say(e, cwd), body: why };
  }
}

// ---- files by area ----

export interface Touched {
  path: string;
  read: boolean;
  edited: boolean;
  isNew: boolean;
  add: number;
  del: number;
}

export interface Area {
  name: string;
  files: Touched[];
  changed: number;
}

/** Folders that only hold other parts: an area is one level further in. */
const HOLDERS = new Set(['src', 'app', 'apps', 'packages', 'lib', 'libs', 'services']);

/** Which part of the project a file belongs to: its top folder, or one deeper for src/, packages/ and the like. */
export function areaOf(rel: string): string {
  const parts = rel.split('/');
  if (parts.length === 1) return 'Top level';
  if (HOLDERS.has(parts[0]) && parts.length > 2) return `${parts[0]}/${parts[1]}`;
  return parts[0];
}

/** The files these calls read, made and changed, grouped by area: areas with changes first. */
export function areasOf(acts: Act[], cwd?: string): Area[] {
  const by = new Map<string, Touched>();
  const at = (p: string) => {
    let t = by.get(p);
    if (!t) by.set(p, (t = { path: p, read: false, edited: false, isNew: false, add: 0, del: 0 }));
    return t;
  };
  for (const { e } of acts) {
    if (e.isError) continue;
    if (e.name === 'Bash' && e.files) {
      for (const f of e.files) {
        const p = relTo(cwd, f.path);
        if (!p) continue;
        const t = at(p);
        t.edited = true;
        t.isNew ||= f.isNew;
        const c = editCounts({ name: f.isNew ? 'Write' : 'Edit', input: f.isNew ? { file_path: f.path, content: f.after } : { file_path: f.path, old_string: f.before, new_string: f.after } });
        if (c) (t.add += c.add), (t.del += c.del);
      }
      continue;
    }
    const p = fileOf(e, cwd);
    if (!p) continue;
    const t = at(p);
    if (e.name === 'Read') t.read = true;
    const c = editCounts(e);
    if (c) {
      t.edited = true;
      t.add += c.add;
      t.del += c.del;
    }
  }
  // A Write to a file nothing read or edited before is a new file.
  for (const { e } of acts) if (e.name === 'Write' && !e.isError) {
    const p = fileOf(e, cwd);
    const first = p ? acts.find((a) => fileOf(a.e, cwd) === p) : undefined;
    if (p && first?.e === e) at(p).isNew = true;
  }
  const areas = new Map<string, Area>();
  for (const t of by.values()) {
    const name = areaOf(t.path);
    const a = areas.get(name) ?? { name, files: [], changed: 0 };
    a.files.push(t);
    if (t.edited) a.changed++;
    areas.set(name, a);
  }
  for (const a of areas.values()) a.files.sort((x, y) => Number(y.edited) - Number(x.edited) || x.path.localeCompare(y.path));
  return [...areas.values()].sort((x, y) => y.changed - x.changed || x.name.localeCompare(y.name));
}

// ---- pace ----

/** How much faster the replay goes with this many actions waiting behind the one playing. 0: no
 * animation at all, it jumps straight to the end, so it is never more than a few actions behind. */
export function paceFor(waiting: number, still = false): number {
  if (still || waiting >= 6) return 0;
  if (waiting >= 3) return 3;
  if (waiting >= 1) return 1.7;
  return 1;
}

/** The speeds you can pick in Watch. 1 is the replay as it always was; below it the agent itself
 * waits for the replay (server/pace.ts); above it only the replay is quicker. */
export const RATES = [0.25, 0.5, 1, 2] as const;
export type Rate = (typeof RATES)[number];

/** Slow enough that the agent should wait for the replay. */
export const holdsAgent = (rate: number) => rate < 1;

/** The replay's pace with your speed on top: behind still catches up, and never animating stays so. */
export const paceAt = (waiting: number, rate: number, still = false) => paceFor(waiting, still) * rate;

/** A speed as you read it: "¼×", "2×". */
export const rateLabel = (r: number) => (r === 0.25 ? '¼×' : r === 0.5 ? '½×' : `${r}×`);

/** How long typing this much text takes at pace 1, in ms: quick for a line, never past a few seconds. */
export const typeTime = (chars: number) => Math.min(2600, Math.max(260, chars * 14));

/** A command at the prompt is typed slower than code, a letter you can see at a time (about 22 a
 * second at pace 1), since it's one line you read as it goes. Never past 5 seconds. */
export const cmdTypeTime = (chars: number) => Math.min(5000, Math.max(700, chars * 45));

/** How long the pointer's box needs on screen to be read at pace 1, in ms: about 4 words a second,
 * at least 1.4 seconds, at most 5. A beat that ends sooner waits out the rest. */
export function readTime(t: PtrTip): number {
  const words = `${t.head} ${t.count ?? ''} ${t.body}`.split(/\s+/).filter(Boolean).length;
  return Math.min(5000, Math.max(1400, words * 240));
}

// ---- the pointer ----

type Pt = { x: number; y: number };

/** How long the pointer takes to travel this many pixels, in ms: a short hop is quick, across the
 * screen just under a second. A replay that's behind moves it faster, but it still travels; at
 * pace 0 (no animation) it doesn't move at all. */
export const glideTime = (px: number, pace: number) => (pace ? Math.min(950, Math.max(260, 200 + px * 0.6)) / Math.sqrt(pace) : 0);

/** Where the pointer is a share `t` (0 to 1) of the way from `a` to `b`: slow to start, quick in the
 * middle, slow to stop, on a slight bow the way a hand moves a mouse, not a ruler line. */
export function glideAt(a: Pt, b: Pt, t: number): Pt {
  const k = Math.min(1, Math.max(0, t));
  const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (!d) return { x: b.x, y: b.y };
  const bow = Math.min(50, d * 0.1) * Math.sin(Math.PI * e);
  return { x: a.x + dx * e - (dy / d) * bow, y: a.y + dy * e + (dx / d) * bow };
}

// ---- driving it yourself ----

/** Files whose path holds what you typed, best first: the name itself matching beats a folder. */
export function matchFiles(files: string[], q: string, max = 80): string[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const score = (f: string) => {
    const p = f.toLowerCase();
    const name = p.slice(p.lastIndexOf('/') + 1);
    if (name.startsWith(s)) return 3;
    if (name.includes(s)) return 2;
    return p.includes(s) ? 1 : 0;
  };
  return files
    .map((f) => [f, score(f)] as const)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([f]) => f);
}

/** Line numbers in `text` that are new or changed since `base`. */
export function changedLines(base: string | undefined, text: string): number[] {
  if (base == null || base === text) return [];
  const out: number[] = [];
  let n = 0;
  for (const l of lineDiff(base, text)) {
    if (l.t === '-') continue;
    n++;
    if (l.t === '+') out.push(n);
  }
  return out;
}

/** Lines you picked, said the way the agent reads them, to go with your message. */
export function quoteFor(q: { path: string; from: number; to: number; text: string }): string {
  const where = q.from === q.to ? `line ${q.from}` : `lines ${q.from}-${q.to}`;
  return `About \`${q.path}\` ${where}:\n\`\`\`\n${q.text.replace(/\n+$/, '')}\n\`\`\``;
}

// ---- architecture ----

/** A path made plain: `a/./b/../c` is `a/c`. Null if it climbs out of the project. */
function normal(p: string): string | null {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join('/');
}

const IMPORT_RE = /(?:\bimport\s[^'"`;]*?from\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bexport\s[^'"`;]*?from\s*|@import\s+(?:url\()?\s*)['"]([^'"\n]+)['"]/g;

/** The project files a file imports (relative imports only, without the extension it may leave off). */
export function importsOf(rel: string, text: string): string[] {
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const out = new Set<string>();
  for (const m of text.matchAll(IMPORT_RE)) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const p = normal(dir ? `${dir}/${spec}` : spec);
    if (p) out.add(p);
  }
  return [...out];
}

const EXTS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '/index.ts', '/index.tsx', '/index.js'];

/** The project file an import points at: as written, or with the extension (or index file) it left off. */
export function resolveImport(to: string, files: Set<string>): string | null {
  for (const e of EXTS) if (files.has(to + e)) return to + e;
  // `./a.js` written for a TypeScript file.
  const bare = to.replace(/\.(m?js|jsx)$/, '');
  if (bare !== to) for (const e of EXTS) if (files.has(bare + e)) return bare + e;
  return null;
}

/** For each file, the project files it imports and the ones that import it, from the files read so far. */
export function linksOf(imports: Map<string, string[]>, files: Set<string>): { uses: Map<string, string[]>; usedBy: Map<string, string[]> } {
  const uses = new Map<string, string[]>();
  const usedBy = new Map<string, string[]>();
  for (const [file, list] of imports) {
    const to = [...new Set(list.map((p) => resolveImport(p, files)).filter((p): p is string => !!p && p !== file))];
    uses.set(file, to);
    for (const t of to) usedBy.set(t, [...(usedBy.get(t) ?? []), file]);
  }
  return { uses, usedBy };
}

/** What the project's map says a file or folder is, in one line, if it says. */
export function noteFor(map: CodeMap | null, path: string): string {
  if (!map) return '';
  const p = path.replace(/\/+$/, '');
  const it = map.items.find((i) => i.path.replace(/\/+$/, '') === p);
  if (it) return `${it.name}: ${it.summary}`;
  for (const z of Object.values(map.zoom ?? {})) {
    const f = z.files.find((x) => x.path === p);
    if (f) return f.summary;
  }
  return '';
}

// ---- the chat ----

export type ChatItem =
  | { k: 'you'; id: string; text: string; waiting?: boolean }
  | { k: 'says'; id: string; text: string; partial?: boolean }
  | { k: 'act'; id: string; act: Act }
  | { k: 'info'; id: string; text: string };

/** An agent's steps as a conversation: what you asked, what it said, and each thing it did, in order. */
export function chatOf(turns: TurnNode[]): ChatItem[] {
  const out: ChatItem[] = [];
  for (const t of turns) {
    if (t.prompt.trim()) out.push({ k: 'you', id: `${t.id}:p`, text: t.prompt });
    t.events.forEach((e, i) => {
      const id = `${t.id}:${i}`;
      if (e.t === 'text' && e.text.trim()) {
        const last = out[out.length - 1];
        // Words still arriving go on the bubble they belong to; a finished block of its words is its own.
        if (last?.k === 'says' && last.partial && last.id.startsWith(`${t.id}:`)) (last.text += e.text), (last.partial = e.partial);
        else out.push({ k: 'says', id, text: e.text, partial: e.partial });
      } else if (e.t === 'you') out.push({ k: 'you', id, text: e.text });
      else if (e.t === 'info') out.push({ k: 'info', id, text: e.text });
      else if (e.t === 'tool') out.push({ k: 'act', id, act: { key: `${t.id}:${e.id}`, turnId: t.id, e, why: '' } });
    });
    for (const q of t.queued ?? []) out.push({ k: 'you', id: `${t.id}:q:${q.id}`, text: q.prompt, waiting: true });
  }
  return out;
}

/** Undo edits on a file's text, newest first, wherever each one's new text is found: the file as it
 * was before them. Edits whose new text isn't there (not made yet, or changed since) are left. */
export function before(text: string, pairs: { before: string; after: string }[]): string {
  let out = text;
  for (let k = pairs.length - 1; k >= 0; k--) {
    const p = pairs[k];
    if (!p.after || p.after === p.before) continue;
    const at = out.indexOf(p.after);
    if (at >= 0) out = out.slice(0, at) + p.before + out.slice(at + p.after.length);
  }
  return out;
}
