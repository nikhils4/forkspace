// Everything in Forkspace (projects, agents, chats) is one State object. It's saved as a snapshot
// (state.json) plus a log of what changed since (state.<gen>.log, one JSON record per line).
// A save appends only what changed; a half-written last line is ignored on load. When the log
// outgrows the snapshot, and on every normal exit, the two are folded into a new snapshot. The one
// before it is kept (state.prev.json, with its log), so a broken state.json still opens with everything.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type Doc = Record<string, any>;
/** Lists whose items have an id and change one at a time. Everything else is saved together. */
const LISTS = ['boards', 'branches', 'nodes'] as const;
type ListName = (typeof LISTS)[number];
type Rec =
  | { c: 'rest'; v: Doc }
  /** A whole item, or a step: its fields, then its events from `at` on (what came before is unchanged). */
  | { c: ListName; id: string; v: Doc; at?: number; ev?: unknown[] }
  | { c: ListName; order: string[] };

const hash = (s: string) => createHash('md5').update(s).digest('base64');

interface Seen {
  rest: string;
  order: Record<ListName, string>;
  items: Record<ListName, Map<string, { v: string; ev?: string[]; arr?: unknown[]; n?: number }>>;
}
const blank = (): Seen => ({ rest: '', order: { boards: '', branches: '', nodes: '' }, items: { boards: new Map(), branches: new Map(), nodes: new Map() } });

/** What changed since `seen`, as log lines. `seen` is brought up to date. `quick`: a finished step
 * whose own fields, events list and length are as they were isn't read event by event (that is most
 * of a save's time in a big workspace). A change inside one of its events waits for the next full save. */
export function changes(doc: Doc, seen: Seen, quick = false): string[] {
  const out: string[] = [];
  const rest: Doc = {};
  for (const k of Object.keys(doc)) if (!(LISTS as readonly string[]).includes(k)) rest[k] = doc[k];
  const r = JSON.stringify(rest);
  const rh = hash(r);
  if (rh !== seen.rest) {
    seen.rest = rh;
    out.push(`{"c":"rest","v":${r}}`);
  }
  for (const c of LISTS) {
    const list = (doc[c] ?? []) as Doc[];
    const had = seen.items[c];
    const ids = new Set<string>();
    for (const item of list) {
      ids.add(item.id);
      const was = had.get(item.id);
      const events: unknown[] | undefined = c === 'nodes' && Array.isArray(item.events) ? item.events : undefined;
      const v = JSON.stringify(events ? { ...item, events: undefined } : item);
      const vh = hash(v);
      if (!events) {
        if (was?.v === vh) continue;
        had.set(item.id, { v: vh });
        out.push(`{"c":"${c}","id":${JSON.stringify(item.id)},"v":${v}}`);
        continue;
      }
      if (quick && was?.ev && was.v === vh && was.arr === events && was.n === events.length && item.status !== 'running' && item.status !== 'waiting') continue;
      const text = events.map((e) => JSON.stringify(e) ?? 'null');
      const ev = text.map(hash);
      let at = 0;
      while (was?.ev && at < ev.length && was.ev[at] === ev[at]) at++;
      if (was?.ev && was.v === vh && at === ev.length && ev.length === was.ev.length) {
        was.arr = events;
        was.n = events.length;
        continue;
      }
      had.set(item.id, { v: vh, ev, arr: events, n: events.length });
      out.push(`{"c":"${c}","id":${JSON.stringify(item.id)},"v":${v},"at":${at},"ev":[${text.slice(at).join(',')}]}`);
    }
    for (const id of [...had.keys()]) if (!ids.has(id)) had.delete(id);
    const order = [...ids];
    const oh = hash(order.join('\n'));
    if (oh !== seen.order[c]) {
      seen.order[c] = oh;
      out.push(JSON.stringify({ c, order }));
    }
  }
  return out;
}

/** Lay log lines over a document. Stops at the first line that isn't whole. */
export function replay(doc: Doc, lines: string[]): number {
  const maps = Object.fromEntries(LISTS.map((c) => [c, new Map((doc[c] ?? []).map((x: Doc) => [x.id, x]))])) as Record<ListName, Map<string, Doc>>;
  const order = Object.fromEntries(LISTS.map((c) => [c, (doc[c] ?? []).map((x: Doc) => x.id)])) as Record<ListName, string[]>;
  let n = 0;
  for (const line of lines) {
    if (!line) continue;
    let r: Rec;
    try {
      r = JSON.parse(line);
    } catch {
      break;
    }
    n++;
    if (r.c === 'rest') {
      for (const k of Object.keys(doc)) if (!(LISTS as readonly string[]).includes(k)) delete doc[k];
      Object.assign(doc, r.v);
    } else if ('order' in r) order[r.c] = r.order;
    else {
      const was = maps[r.c].get(r.id);
      if (r.ev) r.v.events = [...((was?.events as unknown[]) ?? []).slice(0, r.at ?? 0), ...r.ev];
      maps[r.c].set(r.id, r.v);
      if (!was) order[r.c].push(r.id);
    }
  }
  for (const c of LISTS) doc[c] = order[c].map((id) => maps[c].get(id)).filter(Boolean);
  return n;
}

export class StateFile {
  private fullAt = 0;
  private seen = blank();
  private gen = 0;
  private fd: number | null = null;
  private logSize = 0;
  private snapSize = 0;
  private fresh = false;
  readonly file: string;
  readonly prev: string;
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
    this.file = path.join(dir, 'state.json');
    this.prev = path.join(dir, 'state.prev.json');
  }
  private log = (gen: number) => path.join(this.dir, `state.${gen}.log`);

  /** One snapshot with every log that follows it. `gen` is taken out: it's only about the files. */
  private open(file: string): Doc {
    const raw = fs.readFileSync(file);
    const doc = JSON.parse(raw.toString('utf8')) as Doc;
    if (!doc || LISTS.some((c) => !Array.isArray(doc[c]))) throw new Error('state file is missing data');
    let gen = Number(doc.gen) || 0;
    delete doc.gen;
    this.gen = Math.max(this.gen, gen);
    let size = raw.length;
    for (; ; gen++) {
      let lines: string[];
      try {
        lines = fs.readFileSync(this.log(gen), 'utf8').split('\n');
      } catch {
        break;
      }
      // The log says which snapshot it follows. Written by an older Forkspace since? Then it's stale.
      let head: Doc = {};
      try {
        head = JSON.parse(lines[0]);
      } catch {}
      if (size >= 0 && head.after !== size) break;
      replay(doc, lines.slice(1));
      this.gen = Math.max(this.gen, gen);
      // Later logs follow a snapshot that can't be read: take them as they come.
      size = -1;
    }
    return doc;
  }

  /** null: nothing saved yet. Throws when neither copy can be read. */
  load(): { doc: Doc; recovered?: string } | null {
    let first: any;
    try {
      return { doc: this.open(this.file) };
    } catch (err) {
      first = err;
    }
    try {
      return { doc: this.open(this.prev), recovered: String(first?.message ?? first) };
    } catch (err: any) {
      if (first?.code === 'ENOENT' && err?.code === 'ENOENT') return null;
      throw first;
    }
  }

  /** Append what changed. The first save after opening, and one when the log has grown past the snapshot, is a whole snapshot. */
  save(doc: Doc) {
    if (!this.fresh || this.logSize > Math.max(4_000_000, this.snapSize)) return this.snapshot(doc);
    // Every few seconds a full read, in between quick ones (see changes).
    const full = Date.now() - this.fullAt > 10_000;
    if (full) this.fullAt = Date.now();
    const lines = changes(doc, this.seen, !full);
    if (!lines.length) return;
    try {
      if (this.fd === null) {
        this.fd = fs.openSync(this.log(this.gen), 'w', 0o600);
        fs.writeSync(this.fd, JSON.stringify({ after: this.snapSize }) + '\n');
      }
      const buf = Buffer.from(lines.join('\n') + '\n');
      for (let at = 0; at < buf.length; ) at += fs.writeSync(this.fd, buf, at);
      fs.fsyncSync(this.fd);
      this.logSize += buf.length;
    } catch (err) {
      // The log may have a torn line now: start over from a whole snapshot next time.
      this.fresh = false;
      throw err;
    }
  }

  /** Fold everything into a new state.json. The old one and its log stay as the fallback. */
  snapshot(doc: Doc) {
    const gen = this.gen + 1;
    const text = JSON.stringify({ ...doc, gen });
    const tmp = `${this.file}.tmp`;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (this.fd !== null) fs.closeSync(this.fd);
    this.fd = null;
    fs.rmSync(this.log(gen), { force: true });
    // Only a state.json that can be read replaces the fallback. Opened from the fallback just now:
    // the broken file is set aside, and the fallback keeps every log it needs.
    const good = this.readable();
    if (good) fs.renameSync(this.file, this.prev);
    else if (fs.existsSync(this.file)) fs.renameSync(this.file, `${this.file}.broken-${Date.now()}`);
    fs.renameSync(tmp, this.file);
    if (good) for (const f of fs.readdirSync(this.dir)) {
      const m = f.match(/^state\.(\d+)\.log$/);
      if (m && Number(m[1]) < gen - 1) fs.rmSync(path.join(this.dir, f), { force: true });
    }
    this.gen = gen;
    this.logSize = 0;
    this.snapSize = Buffer.byteLength(text);
    this.seen = blank();
    changes(doc, this.seen);
    this.fresh = true;
  }
  private readable() {
    if (this.fresh) return fs.existsSync(this.file);
    try {
      JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return true;
    } catch {
      return false;
    }
  }
}
