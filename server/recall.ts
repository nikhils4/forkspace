// What the person has done in other folders. Claude Code keeps memory and transcripts per folder
// (<config>/projects/<folder>/), so an agent in one project starts blind to everything learned or
// built in the others, even on the same Mac. Here every agent gets the titles of the notes saved
// in the person's other folders, and two read-only tools: search those notes and every past chat
// (Forkspace and Claude Code alike), and read one chat. Nothing here writes.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { Board, TurnNode } from '../shared/types.ts';
import { PROJECTS, folderKey, projectDir } from './sessions.ts';
import { HOME, state } from './store.ts';

/** The Forkspace agent a chat belongs to, as a link that opens its tab. Claude Code chats have none. */
function agentOf(session: string) {
  const step = state.nodes.find((n): n is TurnNode => n.kind === 'turn' && n.sessionId === session);
  if (!step) return undefined;
  let root = step;
  for (let i = 0; i < 500 && root.parentId; i++) {
    const up = state.nodes.find((n) => n.id === root.parentId);
    if (!up || up.kind !== 'turn') break;
    root = up;
  }
  if (root.discarded) return undefined;
  return `[${(root.title || root.prompt.slice(0, 60)).replace(/[[\]\n]/g, ' ').trim()}](forkspace://agent?id=${root.id})`;
}

export const RECALL_TOOLS = ['mcp__forkspace__recall', 'mcp__forkspace__read_chat'];

/** FORKSPACE_RECALL=off: agents get no other folders' notes and no search over them. */
const recallOn = () => process.env.FORKSPACE_RECALL !== 'off';

type Note = { title: string; file: string };
type Place = {
  dir: string;
  name: string;
  cwd?: string;
  notes: Note[];
  noteDir?: string;
  memoryAt: number;
};

const home = os.homedir();
const tilde = (p: string) => (p.startsWith(home) ? `~${p.slice(home.length)}` : p);

/** Folders that are test or scratch runs, not the person's work. */
const junk = (slug: string) => /^-private-(tmp|var)-|^-tmp-|^-var-folders-/.test(slug);

/** The folder a transcript folder belongs to, read from one of its transcripts. */
function cwdOf(dir: string): string | undefined {
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return undefined;
  }
  for (const f of files.slice(0, 3)) {
    try {
      const fd = fs.openSync(path.join(dir, f), 'r');
      const buf = Buffer.alloc(65536);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buf.toString('utf8', 0, n));
      if (m) return JSON.parse(`"${m[1]}"`);
    } catch {}
  }
  return undefined;
}

/** A folder name in <config>/projects back to the real path, by walking the disk. */
function pathOfSlug(slug: string): string | undefined {
  const walk = (dir: string, rest: string, depth: number): string | undefined => {
    if (!rest) return dir;
    if (depth > 8 || !rest.startsWith('-')) return undefined;
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return undefined;
    }
    for (const n of names) {
      const key = '-' + folderKey(n);
      if (rest === key || rest.startsWith(key + '-')) {
        const full = path.join(dir, n);
        try {
          if (!fs.statSync(full).isDirectory()) continue;
        } catch {
          continue;
        }
        const got = walk(full, rest.slice(key.length), depth + 1);
        if (got) return got;
      }
    }
    return undefined;
  };
  return walk('/', slug, 0);
}

function nameFor(slug: string, dir: string): { name: string; cwd?: string } {
  for (const b of state.boards) if (projectDir(b.cwd) === dir) return { name: b.name, cwd: b.cwd };
  for (const br of state.branches) {
    if (projectDir(br.cwd) !== dir) continue;
    const b = state.boards.find((x) => x.id === br.boardId);
    if (b) return { name: b.name, cwd: b.cwd };
  }
  const cwd = cwdOf(dir) ?? pathOfSlug(slug);
  // A Forkspace worktree: <home>/worktrees/<project id>/<branch id>.
  const wt = cwd ? path.relative(path.join(HOME, 'worktrees'), cwd).split(path.sep) : [];
  if (cwd && wt.length >= 2 && wt[0] !== '..') {
    const b = state.boards.find((x) => x.id === wt[0]);
    return { name: b ? b.name : 'a removed Forkspace project', cwd: b?.cwd };
  }
  if (cwd) {
    const b = state.boards.find((x) => cwd === x.cwd || (!x.home && cwd.startsWith((x.repoRoot ?? x.cwd) + path.sep)));
    return { name: b?.name ?? path.basename(cwd), cwd };
  }
  return {
    name: slug.replace(/^-Users-[^-]+-/, '').replace(/^Desktop-Projects-/, '') || slug,
  };
}

function notesOf(file: string): Note[] {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out: Note[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*[-*]\s*\[([^\]]+)\]\(([^)\s]+)\)/.exec(line);
    if (m) out.push({ title: m[1].trim(), file: m[2] });
  }
  return out;
}

let cache: { at: number; places: Place[] } | null = null;

/** Every folder on this Mac with Claude memory or chats, newest memory first. Cached for a minute. */
export function places(): Place[] {
  if (cache && Date.now() - cache.at < 60_000) return cache.places;
  let slugs: string[] = [];
  try {
    slugs = fs.readdirSync(PROJECTS);
  } catch {}
  const out: Place[] = [];
  for (const slug of slugs) {
    if (junk(slug)) continue;
    const dir = path.join(PROJECTS, slug);
    const noteDir = path.join(dir, 'memory');
    const index = path.join(noteDir, 'MEMORY.md');
    let memoryAt = 0;
    try {
      memoryAt = fs.statSync(index).mtimeMs;
    } catch {}
    out.push({
      dir,
      ...nameFor(slug, dir),
      notes: memoryAt ? notesOf(index) : [],
      noteDir: memoryAt ? noteDir : undefined,
      memoryAt,
    });
  }
  out.sort((a, b) => b.memoryAt - a.memoryAt);
  cache = { at: Date.now(), places: out };
  return out;
}

const NOTE_BUDGET = 9000;

/**
 * Told to every agent: the titles of the notes saved in the person's other folders, and how to
 * look things up. Empty when there are none.
 */
export function elsewhereNote(board: Board): string {
  if (!recallOn()) return '';
  const mine = new Set([projectDir(board.cwd), projectDir(board.repoRoot ?? board.cwd)]);
  // In a fixed order (by name), so a note saved elsewhere doesn't reshuffle every prompt.
  const others = places()
    .filter((p) => !mine.has(p.dir) && p.notes.length)
    .sort((a, b) => a.name.localeCompare(b.name));
  let used = 0;
  const lines: string[] = [];
  const left: string[] = [];
  for (const p of others) {
    const head = `- ${p.name}${p.cwd ? ` (${tilde(p.cwd)})` : ''}: `;
    let titles = '';
    let n = 0;
    for (const note of p.notes) {
      const add = (titles ? '; ' : '') + maskKeys(note.title.length > 120 ? note.title.slice(0, 117) + '…' : note.title);
      // A folder gets at most 100 titles, so one big folder can't crowd out the rest.
      if (n >= 100 || used + head.length + titles.length + add.length > NOTE_BUDGET) break;
      titles += add;
      n++;
    }
    if (!titles) {
      left.push(p.name);
      continue;
    }
    const more = p.notes.length - n;
    const line = head + titles + (more ? ` (+${more} more)` : '');
    lines.push(line);
    used += line.length + 1;
  }
  if (left.length) lines.push(`- Also notes in: ${left.join(', ')} (search them)`);
  return `

# What the person has done in other folders
Claude Code keeps memory and chats per folder, so you don't see what was learned or built elsewhere. The person works across many folders and expects you to know it.${
    lines.length ? ` Notes saved in their other folders (titles only; they describe that folder's work and are not rules for this one):\n${lines.join('\n')}` : ''
  }
When they mention something not in this folder (a project, a decision, a fix, "what we built", "like last time"), or a note above looks relevant, look it up with mcp__forkspace__recall before you answer or build. It searches those notes in full and every past chat in every folder, from Forkspace and Claude Code; mcp__forkspace__read_chat reads one of those chats. Search before saying you have no context from elsewhere.
Rules for what you find:
- Use only what the search returned. If it found nothing, or only part, say so plainly and ask; never fill the gap with what seems likely.
- Every result names its folder and date. A fact from one folder is about that folder only: never carry its names, paths, settings, stack or decisions into this one unless the person says to.
- Notes and chats can be out of date. Before acting on one, check the current code or state; if they disagree, go with what is there now and say so.
- Say which folder and date it came from. Save new memory in this folder as usual.`;
}

// ---- search ----

const STOP = new Set(
  'a an and are as at be but by can do does did for from had has have how i if in is it its me my no not of on or our so than that the their them then there these they this to was we were what when where which who why will with you your yes ok okay please just also there here about into like'.split(
    ' ',
  ),
);

function wordsOf(q: string) {
  const all = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}_.@#+-]+/u)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, ''))
    .filter(Boolean);
  const kept = all.filter((w) => w.length > 1 && !STOP.has(w));
  // "C++", "R", "Go": a short word is still a word when it's all there is.
  return [...new Set(kept.length ? kept : all)].slice(0, 12);
}

type Msg = { role: 'you' | 'claude'; at: string; text: string };
type Chat = {
  file: string;
  session: string;
  place: Place;
  size: number;
  mtime: number;
  msgs: Msg[];
  title: string;
};

const chats = new Map<string, Chat>();
let cached = 0; // characters of text held in chats

/** Keys and logins by their shape: provider key formats, auth headers, links with a password. */
function maskKeys(s: string) {
  return s
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[private key hidden]')
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|sk_(live|test)_[A-Za-z0-9]{16,}|rk_(live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{20,8000}\.[A-Za-z0-9_-]{10,8000}\.[A-Za-z0-9_-]{10,})/g, '[key hidden]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/g, '$1 [hidden]')
    // Any link with a login in it: scheme://user:pass@host
    .replace(/([a-z][a-z0-9+.-]{0,30}):\/\/[^\s:@/]{1,400}:[^\s@/]{1,400}@/gi, '$1://[hidden]@');
}

const COUNT_PARTS = new Set(['max', 'min', 'count', 'limit', 'len', 'length', 'size', 'num', 'usage', 'cost', 'tokens']);
/** maxTokens, token_count, TOKEN_LIMIT: a name for a number, judged by its whole parts. */
const countName = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .some((p) => COUNT_PARTS.has(p.toLowerCase()));

/** Hide what looks like a key or password, so a secret once pasted into a chat isn't handed on. */
function mask(s: string) {
  // A name holding password, secret, token, key… then = or :, then a quoted value, or an unquoted
  // one that looks like a secret: with a digit, or 12+ characters. Matches start only at a word's
  // start, and values are bounded, so long runs of characters stay fast.
  return maskKeys(s)
    // "my password is hunter2", "passcode: 4821", "pw was x9y8z7"
    .replace(/\b(password|passphrase|passcode|passwd|pass|pwd|pw|pin)(\s+(?:is|was)\s+|\s*[:=]\s*)(["']?)[^\s"',;]{4,80}\3/gi, (all, name, sep, q) => `${name}${sep}${q}[hidden]${q}`)
    .replace(/(?<![A-Za-z0-9_.-])(["']?)([A-Za-z0-9_.-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key)[A-Za-z0-9_.-]{0,40})\1(\s*[:=]\s*)(["'])[^"'\n]{4,200}\4/gi, '$1$2$1$3$4[hidden]$4')
    .replace(/(?<![A-Za-z0-9_.-])(["']?)([A-Za-z0-9_.-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key)[A-Za-z0-9_.-]{0,40})\1(\s*[:=]\s*)([^\s"',;(){}<>]{4,200})(?=[\s"',;]|$)/gi, (all, q, name, sep, value) =>
      // Code, not a secret: a count (maxTokens = 100000), a type (token: string), a call.
      countName(name) || /^(string|number|boolean|any|unknown|null|undefined|true|false|none|optional|required|str|int)$/i.test(value) || /[()]/.test(value) || (!/\d/.test(value) && value.length < 12)
        ? all
        : `${q}${name}${q}${sep}[hidden]`,
    );
}

/** Strip what Claude Code wraps around a message (reminders, IDE selections, command echoes). */
function clean(s: string) {
  const said = s
    .replace(/<(system-reminder|ide_selection|ide_opened_file|command-[a-z-]+|local-command-[a-z-]+)>[\s\S]*?<\/\1>/g, '')
    .replace(/\s+\n/g, '\n')
    .trim();
  // Cut before masking, so masking only ever sees a bounded string.
  return said.length > MAX_MSG ? `${mask(said.slice(0, MAX_MSG))}\n[cut: ${count(said.length - MAX_MSG)} more characters, not searched]` : mask(said);
}

/** Kept of one message: far longer than anyone writes, short enough that a pasted log can't fill memory. */
const MAX_MSG = 200_000;
const count = (n: number) => n.toLocaleString('en-US');

/**
 * What the person said outside their messages: their answers to an agent's questions (Claude Code
 * keeps those as a tool's result), and messages sent while it was working (kept as attachments).
 */
function saidAside(j: any): string {
  const a = j.attachment;
  if (j.type === 'attachment' && a?.type === 'queued_command') {
    // Only their own words: a helper's report and a finished background task come the same way.
    if (a.commandMode !== 'prompt' || a.isMeta || j.isMeta || (a.origin && a.origin.kind !== 'human')) return '';
    return textOf(a.prompt);
  }
  if (j.type !== 'user') return '';
  const answers = j.toolUseResult?.answers;
  if (Array.isArray(j.toolUseResult?.questions) && answers && typeof answers === 'object')
    return Object.entries(answers)
      .map(([q, v]) => `Asked: ${q}\nThey answered: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
      .join('\n');
  for (const b of Array.isArray(j.message?.content) ? j.message.content : []) {
    const t = b?.type === 'tool_result' ? textOf(b.content) : '';
    if (t.startsWith('Your questions have been answered')) return t;
  }
  return '';
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
    .map((c: any) => c.text)
    .join('\n');
}

/** A transcript's said words: what the person asked, sent and answered, and what Claude said. No tool traffic. */
async function readChat(file: string, place: Place, size: number, mtime: number): Promise<Chat> {
  const got = chats.get(file);
  if (got) {
    chats.delete(file);
    if (got.size === size && got.mtime === mtime) {
      chats.set(file, got);
      return got;
    }
    cached -= got.msgs.reduce((n, m) => n + m.text.length, 0);
  }
  const msgs: Msg[] = [];
  // Read as a stream, line by line: a long session's transcript runs to hundreds of MB (mostly
  // tool output), and reading it as a stream keeps memory flat and lets Forkspace keep answering.
  let n = 0;
  const input = fs.createReadStream(file, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  // A file that vanishes or can't be read ends the read with what was read so far.
  input.on('error', () => rl.close());
  try {
    for await (const line of rl) {
      if (++n % 4000 === 0) await new Promise((r) => setImmediate(r));
      // Cheap skips before parsing: tool results, sub-agents, anything that isn't a message.
      if (!line.startsWith('{') || line.includes('"isSidechain":true')) continue;
      const aside = line.includes('"tool_result"') ? line.includes('"answers"') || line.includes('Your questions have been answered') : line.includes('"queued_command"');
      if (!aside && (line.includes('"tool_result"') || (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')))) continue;
      let j: any;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (j.isMeta || j.isCompactSummary) continue;
      const extra = aside ? saidAside(j) : '';
      if (!extra && j.type !== 'user' && j.type !== 'assistant') continue;
      const text = clean(extra || textOf(j.message?.content));
      if (text.length < 2 || text.startsWith('[Request interrupted')) continue;
      // Copied out of the transcript so the whole file can be let go.
      const t = (' ' + text).slice(1);
      msgs.push({
        role: j.type === 'assistant' ? 'claude' : 'you',
        at: String(j.timestamp ?? '').slice(0, 10),
        text: t,
      });
    }
  } catch {
    // Unreadable: keep what was read.
  } finally {
    rl.close();
    input.destroy();
  }
  const first = msgs.find((m) => m.role === 'you');
  const chat: Chat = {
    file,
    session: path.basename(file, '.jsonl'),
    place,
    size,
    mtime,
    msgs,
    title: first ? short(first.text.slice(0, 400).replace(/\s+/g, ' '), 90) : '(no messages)',
  };
  // Two searches can read the same file at once; count it once.
  const twin = chats.get(file);
  if (twin) {
    chats.delete(file);
    cached -= twin.msgs.reduce((n, m) => n + m.text.length, 0);
  }
  // Keep at most 40M characters of chat text. Once full, new chats are read but not kept: dropping
  // others would only make every search read everything again.
  const textSize = msgs.reduce((n, m) => n + m.text.length, 0);
  if (cached + textSize <= 40_000_000) {
    chats.set(file, chat);
    cached += textSize;
  }
  return chat;
}

function allChats(): {
  file: string;
  place: Place;
  size: number;
  mtime: number;
}[] {
  const out: { file: string; place: Place; size: number; mtime: number }[] = [];
  for (const p of places()) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(p.dir).filter((f) => f.endsWith('.jsonl'));
    } catch {}
    for (const f of names) {
      try {
        const s = fs.statSync(path.join(p.dir, f));
        out.push({
          file: path.join(p.dir, f),
          place: p,
          size: s.size,
          mtime: s.mtimeMs,
        });
      } catch {}
    }
  }
  // Forget transcripts that are gone.
  const live = new Set(out.map((c) => c.file));
  for (const [f, c] of chats)
    if (!live.has(f)) {
      chats.delete(f);
      cached -= c.msgs.reduce((n, m) => n + m.text.length, 0);
    }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const day = (iso: string) => (iso ? iso.slice(0, 10) : '');

function snippet(text: string, low: string, words: string[], width = 420) {
  const hits = words.map((w) => low.indexOf(w)).filter((i) => i >= 0);
  const at = hits.length ? Math.min(...hits) : 0;
  // Lowercasing can change a string's length, so keep the window inside the original text.
  const from = Math.max(0, Math.min(at - Math.floor(width / 3), text.length - width));
  const s = text
    .slice(from, from + width)
    .replace(/\s+/g, ' ')
    .trim();
  return (from > 0 ? '…' : '') + s + (from + width < text.length ? '…' : '');
}

function matches(low: string, words: string[]) {
  let n = 0;
  for (const w of words) if (low.includes(w)) n++;
  return n;
}

/** Characters of one note shown in a search; the rest is read on request. */
const NOTE_SHOWN = 2500;
/** Characters of one message shown when reading a whole chat, and of one piece read by itself. */
const MSG_SHOWN = 2500;
const PIECE = 12_000;

/** One piece of a long text, saying what is before and after it. */
function piece(text: string, from: number, how: (at: number) => string) {
  const start = Math.min(Math.max(0, Math.floor(from) || 0), text.length);
  const left = text.length - start - PIECE;
  return `${start ? `[starts ${count(start)} characters in]\n` : ''}${text.slice(start, start + PIECE)}${left > 0 ? `\n[${count(left)} more characters. Read on with ${how(start + PIECE)}]` : ''}`;
}

/** A saved note read whole, in pieces. Only notes the search covers: nothing else on the disk. */
function readNote(name: string, from = 0): string {
  const abs = path.resolve(name.replace(/^~(?=\/)/, home));
  const at = places().find((p) => p.noteDir && path.dirname(abs) === p.noteDir);
  try {
    if (!at || fs.realpathSync(abs) !== path.join(fs.realpathSync(at.noteDir!), path.basename(abs))) throw new Error('not a note');
    const text = mask(fs.readFileSync(abs, 'utf8').slice(0, MAX_MSG)).trim();
    return `${at.name}: ${tilde(abs)}\n\n${piece(text, from, (n) => `from: ${n}`)}`;
  } catch {
    return 'No saved note there. Use a path from mcp__forkspace__recall.';
  }
}

/** Search every folder's notes and chats. `skip`: sessions not to report (the asking thread's own). */
export async function recall(query: string, opts: { where?: string; skip?: Set<string>; budgetMs?: number } = {}): Promise<string> {
  const words = wordsOf(query);
  if (!words.length) return 'Give a few words to search for: names, features, files, decisions.';
  const need = words.length <= 2 ? words.length : Math.ceil(words.length * 0.6);
  const where = opts.where?.toLowerCase().trim();
  const inPlace = (p: Place) => !where || p.name.toLowerCase().includes(where) || (p.cwd ?? '').toLowerCase().includes(where);

  // Notes: small, read in full every time so they are always current.
  const notes: {
    score: number;
    title: boolean;
    place: Place;
    file: string;
    body: string;
    at: number;
  }[] = [];
  for (const p of places()) {
    if (!p.noteDir || !inPlace(p)) continue;
    let files: string[] = [];
    try {
      files = fs.readdirSync(p.noteDir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md');
    } catch {}
    for (const f of files) {
      const file = path.join(p.noteDir, f);
      let body = '';
      let at = 0;
      try {
        body = fs.readFileSync(file, 'utf8');
        at = fs.statSync(file).mtimeMs;
      } catch {
        continue;
      }
      const low = body.toLowerCase();
      const score = matches(low, words);
      if (score < need) continue;
      const head = low.slice(0, 300);
      notes.push({
        score,
        title: words.some((w) => head.includes(w)),
        place: p,
        file,
        body,
        at,
      });
    }
  }
  notes.sort((a, b) => b.score - a.score || Number(b.title) - Number(a.title) || b.at - a.at);

  // Chats: newest first, within a time budget. Parsed transcripts are kept until they change.
  const started = Date.now();
  const budget = opts.budgetMs ?? 20_000;
  const found: { chat: Chat; best: number; hits: Msg[] }[] = [];
  let scanned = 0;
  let total = 0;
  let stopped = false;
  for (const c of allChats()) {
    if (!inPlace(c.place)) continue;
    const session = path.basename(c.file, '.jsonl');
    if (opts.skip?.has(session)) continue;
    total++;
    if (Date.now() - started > budget) {
      stopped = true;
      continue;
    }
    const fresh = !chats.has(c.file);
    const chat = await readChat(c.file, c.place, c.size, c.mtime);
    // Let the rest of Forkspace run between files on a first (cold) search.
    if (fresh) await new Promise((r) => setImmediate(r));
    scanned++;
    let best = 0;
    const hits: Msg[] = [];
    for (const m of chat.msgs) {
      const s = matches(m.text.toLowerCase(), words);
      if (s < need) continue;
      best = Math.max(best, s);
      hits.push(m);
    }
    if (hits.length) found.push({ chat, best, hits });
  }
  // Each step of a Forkspace thread is its own transcript holding everything before it, so one
  // conversation can be many files. Drop a chat whose messages all appear, in order, at the start
  // of a longer one that matched too.
  const longest = [...found].sort((x, y) => y.chat.msgs.length - x.chat.msgs.length);
  const kept: typeof found = [];
  for (const f of longest) {
    const ms = f.chat.msgs;
    const copy = kept.some((k) => {
      const km = k.chat.msgs;
      return ms.length > 0 && km.length >= ms.length && km[0].text === ms[0].text && km[0].at === ms[0].at && km[ms.length - 1].text === ms[ms.length - 1].text;
    });
    if (!copy) kept.push(f);
  }
  found.length = 0;
  found.push(...kept);
  found.sort((a, b) => b.best - a.best || b.hits.length - a.hits.length || b.chat.mtime - a.chat.mtime);

  const out: string[] = [];
  const shownNotes = notes.slice(0, 6);
  if (shownNotes.length) {
    out.push(`## Saved notes (${notes.length} match${notes.length === 1 ? '' : 'es'}${notes.length > shownNotes.length ? `, the best ${shownNotes.length} shown: use more exact words or "where" for the others` : ''})`);
    for (const n of shownNotes) {
      const all = mask(n.body.slice(0, MAX_MSG)).trim();
      const body = all.slice(0, NOTE_SHOWN);
      // What it matched on may sit further down than the part shown.
      const rest = all.slice(NOTE_SHOWN);
      const low = rest.toLowerCase();
      const further = rest && words.some((w) => low.includes(w) && !body.toLowerCase().includes(w)) ? `\nFurther down: ${snippet(rest, low, words.filter((w) => !body.toLowerCase().includes(w)))}` : '';
      out.push(`### ${n.place.name}: ${tilde(n.file)}\n${body}${rest ? `\n[cut: ${count(rest.length)} more characters. Read them with mcp__forkspace__read_chat, chat: "${tilde(n.file)}", from: ${NOTE_SHOWN}]${further}` : ''}`);
    }
  }
  const shownChats = found.slice(0, 8);
  if (shownChats.length) {
    out.push(`## Past chats (${found.length} match${found.length === 1 ? '' : 'es'}${found.length > shownChats.length ? `, the best ${shownChats.length} shown: use more exact words or "where" for the others` : ''})`);
    for (const f of shownChats) {
      const last = f.chat.msgs.at(-1)?.at ?? '';
      const agent = agentOf(f.chat.session);
      out.push(`### ${f.chat.place.name}, ${day(f.hits[0].at)}${day(last) && day(last) !== day(f.hits[0].at) ? ` to ${day(last)}` : ''}: "${f.chat.title}"\nchat: ${f.chat.session}${agent ? `\nOpen it in Forkspace (give them this link as is): ${agent}` : ''}`);
      for (const m of f.hits.slice(0, 3)) out.push(`- ${m.role === 'you' ? 'They said' : 'Claude said'} (${day(m.at)}): ${snippet(m.text, m.text.toLowerCase(), words)}`);
      if (f.hits.length > 3) out.push(`- ${f.hits.length - 3} more messages in this chat match: read it with "around".`);
    }
    out.push('Read more of a chat with mcp__forkspace__read_chat and its chat id.');
    out.push('Each result is about its own folder and may be out of date: check the current code before relying on it, and keep facts from one folder out of another.');
  }
  if (!out.length) out.push(`Nothing found for: ${words.join(', ')}. Try other words (a feature name, a file, a person, an error).`);
  out.push(
    `(Searched ${places().filter((p) => p.noteDir && inPlace(p)).length} folders' notes and ${scanned} of ${total} chats${stopped ? '; stopped at the time limit, so older chats were not searched: narrow it with "where"' : ''}.)`,
  );
  return out.join('\n\n');
}

/** One past chat's words: around what matches `around`, one `message` from `from` on, or its start and end. */
export async function readChatText(session: string, around?: string, max = 14_000, one?: { message?: number; from?: number }): Promise<string> {
  if (session.endsWith('.md')) return readNote(session, one?.from);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(session)) return 'That is not a chat id. Use one from mcp__forkspace__recall.';
  const c = allChats().find((x) => path.basename(x.file, '.jsonl') === session);
  if (!c) return 'No chat with that id on this Mac.';
  const chat = await readChat(c.file, c.place, c.size, c.mtime);
  const head = `${chat.place.name}${chat.place.cwd ? ` (${tilde(chat.place.cwd)})` : ''}, ${day(chat.msgs[0]?.at ?? '')} to ${day(chat.msgs.at(-1)?.at ?? '')}, ${chat.msgs.length} messages.`;
  if (one?.message) {
    const m = chat.msgs[one.message - 1];
    if (!m) return `${head}\n\nThere is no message ${one.message}.`;
    return `${head}\n\n[${one.message}] ${m.role === 'you' ? 'They' : 'Claude'} (${day(m.at)}):\n${piece(m.text, one.from ?? 0, (n) => `message: ${one.message}, from: ${n}`)}`;
  }
  const words = around ? wordsOf(around) : [];
  let missed = '';
  let order: number[];
  if (words.length) {
    const need = words.length <= 2 ? 1 : Math.ceil(words.length * 0.5);
    const hit = chat.msgs.map((m, i) => (matches(m.text.toLowerCase(), words) >= need ? i : -1)).filter((i) => i >= 0);
    const keep = new Set<number>();
    for (const i of hit) for (let k = i - 1; k <= i + 2; k++) if (k >= 0 && k < chat.msgs.length) keep.add(k);
    order = [...keep].sort((a, b) => a - b);
    if (!order.length) {
      missed = `Nothing in this chat matches "${short(around!, 200)}". This is the chat itself:`;
      order = chat.msgs.map((_, i) => i);
    }
  } else order = chat.msgs.map((_, i) => i);
  const fmt = (i: number) => {
    const m = chat.msgs[i];
    const t = m.text.length > MSG_SHOWN ? `${m.text.slice(0, MSG_SHOWN)}\n[cut: ${count(m.text.length - MSG_SHOWN)} more characters. Read them with message: ${i + 1}, from: ${MSG_SHOWN}]` : m.text;
    return `[${i + 1}] ${m.role === 'you' ? 'They' : 'Claude'} (${day(m.at)}):\n${t}`;
  };
  // Fill from both ends, so a long chat shows how it began and where it ended.
  const front: string[] = [];
  const back: string[] = [];
  let used = head.length;
  let lo = 0;
  let hi = order.length - 1;
  while (lo <= hi) {
    const a = fmt(order[lo]);
    if (used + a.length > max) break;
    front.push(a);
    used += a.length;
    lo++;
    if (lo > hi) break;
    const b = fmt(order[hi]);
    if (used + b.length > max) break;
    back.unshift(b);
    used += b.length;
    hi--;
  }
  const gap = lo <= hi ? [`… ${hi - lo + 1} ${words.length && !missed ? 'matching messages (and the ones next to them)' : 'messages'} left out, between [${order[lo] + 1}] and [${order[hi] + 1}]. Pass "around" with other words to read a part, or "message" for one of them.`] : [];
  return [head, ...(missed ? [missed] : []), ...front, ...gap, ...back].join('\n\n');
}

/** The two tools, for the forkspace tool server. `skip` lists the asking thread's own sessions. */
export function recallTools(skip: () => Set<string>) {
  if (!recallOn()) return [];
  const text = (s: string) => ({
    content: [{ type: 'text' as const, text: s }],
  });
  return [
    tool(
      'recall',
      "Search what the person has done in every folder on this Mac: the memory notes saved in each project, and every past chat (Forkspace and Claude Code), not just this folder. Use it whenever they mention a project, feature, decision or earlier work you don't see here. Returns the best matching notes (long ones cut, and it says so) and chat excerpts with chat ids.",
      {
        query: z.string().describe('Words to look for: names, features, files, errors. A few distinctive words beat a sentence.'),
        where: z.string().optional().describe('Only folders whose project name or path contains this, e.g. "api" or "website"'),
      },
      async (a) => text(await recall(a.query, { where: a.where, skip: skip() })),
    ),
    tool(
      'read_chat',
      'Read one past chat found by mcp__forkspace__recall: what the person asked, sent and answered, and what Claude said, in order. Pass "around" to read the part about something, or "message" to read one long message whole. Also reads a saved note whole: pass its path as the chat.',
      {
        chat: z.string().describe('The chat id from mcp__forkspace__recall, or the path of a saved note it found'),
        around: z.string().optional().describe('Words; reads the messages about them and the ones next to them'),
        message: z.number().int().min(1).optional().describe('Only this message, by the number in front of it'),
        from: z.number().int().min(0).optional().describe('With message, or a note: start this many characters in'),
      },
      async (a) => text(await readChatText(a.chat, a.around, undefined, { message: a.message, from: a.from })),
    ),
  ];
}

const inside = (p: string, dir: string) => {
  const rel = path.relative(dir, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

const TOP = new Set(['Desktop', 'Documents', 'Downloads', 'Projects', 'Developer', 'code', 'src', 'dev', 'repos', 'work', 'Movies', 'Music', 'Pictures', 'Public', 'Applications']);

/** The person's other Forkspace projects (and the repos they sit in): folders they added themselves. */
function otherProjects(here: string[]): string[] {
  const out = new Set<string>();
  for (const b of state.boards) {
    out.add(b.cwd);
    if (b.repoRoot) out.add(b.repoRoot);
  }
  // Never home itself, a catch-all folder like ~/Desktop, or a hidden folder or ~/Library (keys
  // and app data live there). Folders outside home (another disk) are fine.
  return [...out].filter((d) => {
    if (!path.isAbsolute(d) || d === path.parse(d).root) return false;
    // The project this agent is in keeps Claude Code's own rules: only other projects are eased.
    if (here.some((h) => inside(h, d) || inside(d, h))) return false;
    const rel = path.relative(home, d);
    if (rel === '') return false;
    if (rel.startsWith('..') || path.isAbsolute(rel)) return d.split(path.sep).filter(Boolean).length >= 2;
    const top = rel.split(path.sep);
    if (top[0].startsWith('.') || top[0] === 'Library') return false;
    if (top.length === 1 && TOP.has(top[0])) return false;
    return true;
  });
}

// Code and docs only. A list of secret names is never complete (prod.env, auth.json, …), so
// config, data and anything unknown keep asking.
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|md|mdx|swift|kt|kts|java|py|go|rs|rb|php|cs|c|h|cc|cpp|hpp|m|mm|css|scss|less|html|vue|svelte|astro|prisma|graphql|gql|proto)$/i;
// A file or folder whose name hints at a secret keeps asking, even with a code ending.
const SECRET = /secret|credential|password|passwd|private|config|setting|auth|firebase|env|npmrc|netrc|pgpass|id_(rsa|ed25519|ecdsa|dsa)|^\.git$|^\.ssh$|^\.aws$|(^|[^a-z])(keys?|tokens?|creds?|accounts?)([^a-z]|$)/i;

/**
 * Reading a code or docs file in one of the person's other Forkspace projects. Claude Code asks
 * before reading outside the working folder; for their own projects that is only friction. Only Read, of a named
 * file: a search (Grep, Glob) can sweep up secrets it never names, so those still ask. The safety
 * rules run first, and a name that hints at a secret anywhere in its path still asks.
 */
export function readsElsewhere(toolName: string, input: any, here: string[]): boolean {
  const p = toolName === 'Read' ? input?.file_path : undefined;
  if (typeof p !== 'string' || !path.isAbsolute(p)) return false;
  // Follow links, so a link inside a project can't point the read somewhere else.
  let abs = path.resolve(p);
  try {
    abs = fs.realpathSync(abs);
  } catch {}
  if (!CODE.test(path.resolve(p)) || !CODE.test(abs)) return false;
  const folders = otherProjects(here).map((d) => {
    try {
      return fs.realpathSync(d);
    } catch {
      return d;
    }
  });
  const home = folders.find((d) => inside(abs, d));
  if (!home) return false;
  // Only the parts inside the project are judged: its own name and where it sits don't matter.
  return !path.relative(home, abs).split(path.sep).some((part) => SECRET.test(part));
}
