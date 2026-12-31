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

/** How long typing this much text takes at pace 1, in ms: quick for a line, never past a few seconds. */
export const typeTime = (chars: number) => Math.min(2600, Math.max(260, chars * 14));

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

type Layer = CodeMap['layers'][number];
export const LANE_ORDER: Layer['kind'][] = ['screens', 'api', 'logic', 'data', 'jobs', 'shared', 'infra'];
export const LANE_COLOR: Record<string, string> = {
  screens: '#f472b6',
  api: '#3ecf8e',
  logic: '#8b9cff',
  data: '#f5a524',
  jobs: '#5ec8e5',
  shared: '#c084fc',
  infra: '#94a3b8',
};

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

/** Lines from one part of the project to another, from the imports in these files. */
export function areaLinks(imports: Map<string, string[]>): { from: string; to: string }[] {
  const seen = new Set<string>();
  const out: { from: string; to: string }[] = [];
  for (const [file, list] of imports)
    for (const to of list) {
      const a = areaOf(file);
      const b = areaOf(to);
      if (a === b || seen.has(`${a}>${b}`)) continue;
      seen.add(`${a}>${b}`);
      out.push({ from: a, to: b });
    }
  return out;
}

/** The piece of the map a file belongs to: the one named for it, else the deepest folder holding it, else one it was opened up into. */
export function itemFor(map: CodeMap, file: string): string | null {
  let best: { id: string; len: number } | null = null;
  for (const it of map.items) {
    const p = it.path.replace(/\/+$/, '');
    if (p === file) return it.id;
    if (file.startsWith(p + '/') && (!best || p.length > best.len)) best = { id: it.id, len: p.length };
  }
  if (best) return best.id;
  for (const [id, z] of Object.entries(map.zoom ?? {})) if (z.files.some((f) => f.path === file)) return id;
  return null;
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
