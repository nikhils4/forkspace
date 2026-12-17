import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { nanoid } from 'nanoid';
import { cleanWhen } from '../shared/repeat.ts';
import { EFFORT_LEVELS, TODO_STATUSES, type Attachment, type Board, type Branch, type CanvasNode, type ConceptDoc, type ImportPlan, type ImportResult, type JournalEntry, type Repeat, type TeamRule, type ThreadNote, type Todo, type TurnEvent, type TurnNode } from '../shared/types.ts';
import { ATTACH, attachmentPath } from './attachments.ts';
import * as g from './git.ts';
import { cleanEntry, importEntries, journalOf } from './journal.ts';
import { projectDir } from './sessions.ts';
import { SHOTS, imageType, readShot, shotPath } from './shots.ts';
import { HOME, saveNow, state } from './store.ts';

// Move a whole workspace to another machine in one file.
//
// The file is gzipped JSON holding:
//   - boards with their settings, branches with their thread notes, steps and notes
//   - the to-do list, the journal, concepts and repeating tasks
//   - the Claude Code transcripts those steps resume, so conversations continue
//   - attached files and images
//   - per board, a git bundle of every branch's code as it is now, uncommitted work included, and
//     one of the hidden snapshots its steps compare, so old changes can still be shown
// Whatever can't come along is listed, for the person to read, at the export and at the import.
// Not included: anything that belongs to this machine (the access key, phone pairing, sign-ins).

const run = promisify(execFile);
const FORMAT = 'forkspace-export';
const CONFIG = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const MB = 1024 * 1024;
const MAX_TRANSCRIPT = 200 * MB;
/** All of it together, as JSON: one string in memory can't be much longer. */
const MAX_FILE = 480 * MB;

interface FileEntry {
  rel: string;
  data: string; // base64
}
/** A branch's code in the `code` bundle, under refs/heads/work/<branch id>. */
interface Work {
  branchId: string;
  /** The git branch its folder was on, when it wasn't Forkspace's own. */
  on?: string;
}
interface Code {
  boardId: string;
  /** Every branch as it is now. */
  work: Work[];
  data: string;
  /** The steps' snapshots, under refs/heads/step/<n>. */
  steps?: string;
}
interface Payload {
  format: typeof FORMAT;
  version: number;
  exportedAt: number;
  home: string;
  boards: Board[];
  branches: Branch[];
  nodes: CanvasNode[];
  transcripts: { sessionId: string; files: FileEntry[] }[];
  /** Version 1: the forkspace/* branches only. */
  bundles?: { boardId: string; data: string }[];
  // ---- since version 2 ----
  code?: Code[];
  files?: { id: string; kind: 'image' | 'file'; name?: string; data: string }[];
  todos?: Todo[];
  journal?: JournalEntry[];
  concepts?: ConceptDoc[];
  repeats?: Repeat[];
  leftOut?: string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const some = (list: string[], n = 5) => list.slice(0, n).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');

/** Every file of a session: the .jsonl plus its sidecar folder (subagents, tool output). */
function sessionFiles(sessionId: string): FileEntry[] | null {
  const projects = path.join(CONFIG, 'projects');
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return null;
  }
  for (const d of dirs) {
    const main = path.join(projects, d, `${sessionId}.jsonl`);
    if (!fs.existsSync(main)) continue;
    const out: FileEntry[] = [{ rel: `${sessionId}.jsonl`, data: fs.readFileSync(main).toString('base64') }];
    const extras = path.join(projects, d, sessionId);
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) walk(abs);
        else if (e.isFile()) out.push({ rel: path.relative(path.join(projects, d), abs), data: fs.readFileSync(abs).toString('base64') });
      }
    };
    if (fs.existsSync(extras)) walk(extras);
    return out;
  }
  return null;
}

// ---- the files a step or note points at ----

function eventFiles(events: TurnEvent[] = [], into: Attachment[] = []): Attachment[] {
  for (const e of Array.isArray(events) ? events : []) {
    if (e?.t === 'you') into.push(...(Array.isArray(e.attachments) ? e.attachments : []));
    if (e?.t !== 'tool') continue;
    for (const id of Array.isArray(e.shots) ? e.shots : []) into.push(image(id));
    if (e.sub) eventFiles(e.sub, into);
  }
  return into;
}
const image = (id: string): Attachment => ({ id, name: '', kind: 'image', size: 0 });

/** Every attachment, screenshot and note image a node shows. */
function filesOf(n: CanvasNode): Attachment[] {
  const list = <T,>(x: T[] | undefined): T[] => (Array.isArray(x) ? x : []);
  if (n.kind === 'note') return list(n.images).map(image);
  return [...list(n.attachments), ...list(n.shots).map(image), ...eventFiles(n.events), ...list(n.asides).flatMap((a) => list(a?.attachments)), ...list(n.queued).flatMap((q) => list(q?.attachments))];
}

// ---- code ----

/** File names that usually hold a key or password. Uncommitted ones never go into the file. */
const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$|dist$)[^/]+)?|\.npmrc|\.netrc|\.pgpass|id_(rsa|ed25519|ecdsa|dsa)|credentials(\.json)?|[^/]*service[-_]?account[^/]*\.json|[^/]+\.(pem|key|p8|p12|pfx|keystore|jks))$/i;

const lines = (s: string) => s.split('\n').filter(Boolean);
const dirOf = (b: Branch) => b.worktree ?? b.cwd;

/** What the other Mac gets from the remote anyway: its main branches. Not every remote branch, as those come and go. */
async function shared(root: string): Promise<string[]> {
  const refs = lines(await g.git(root, 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes').catch(() => ''));
  return [...new Set(refs.filter((r) => /^\S+ refs\/remotes\/[^/]+\/(HEAD|main|master|trunk|develop)$/.test(r)).map((r) => r.split(' ')[0]))];
}

/**
 * Bundle commits without touching the repo: the refs a bundle needs are made in a throwaway
 * repo that reads the real one's objects.
 */
async function bundle(root: string, refs: [string, string][], not: string[]): Promise<Buffer | null> {
  if (!refs.length) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-export-'));
  try {
    const common = path.resolve(root, await g.git(root, 'rev-parse', '--git-common-dir'));
    const format = await g.git(root, 'rev-parse', '--show-object-format').catch(() => 'sha1');
    const repo = path.join(tmp, 'r.git');
    await run('git', ['init', '-q', '--bare', `--object-format=${format}`, repo]);
    fs.writeFileSync(path.join(repo, 'objects', 'info', 'alternates'), path.join(common, 'objects') + '\n');
    if (fs.existsSync(path.join(common, 'shallow'))) fs.copyFileSync(path.join(common, 'shallow'), path.join(repo, 'shallow'));
    fs.writeFileSync(path.join(repo, 'packed-refs'), '# pack-refs with: peeled fully-peeled sorted \n' + refs.map(([name, sha]) => `${sha} refs/heads/${name}`).sort((a, b) => (a.slice(a.indexOf(' ')) < b.slice(b.indexOf(' ')) ? -1 : 1)).join('\n') + '\n');
    const out = path.join(tmp, 'x.bundle');
    await run('git', ['bundle', 'create', '-q', out, '--branches', ...(not.length ? ['--not', ...not] : [])], { cwd: repo, maxBuffer: 16 * MB });
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Snapshots that hold an uncommitted file which looks like a key: they stay here. */
async function withSecrets(root: string, shas: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < shas.length; i += 500) {
    const log = await g.git(root, '-c', 'core.quotepath=off', 'log', '--no-walk', '--no-renames', '--format=%x00%H%x00%s', '--name-only', '--diff-filter=AM', ...shas.slice(i, i + 500), '--');
    const parts = log.split('\0').slice(1);
    for (let k = 0; k + 1 < parts.length; k += 2) {
      const [subject, ...files] = parts[k + 1].split('\n').filter(Boolean);
      const bad = subject === g.SNAP_SUBJECT ? files.filter((f) => SECRET.test(f)) : [];
      if (bad.length) out.set(parts[k], bad);
    }
  }
  return out;
}

/** A board's code: each branch as it is now, and the snapshots its steps compare. */
async function codeFor(board: Board, branches: Branch[], turns: TurnNode[], nameOf: (b: Branch) => string, room: number): Promise<{ code: Code | null; left: string[] }> {
  const left: string[] = [];
  const root = board.repoRoot;
  if (!root) {
    if (turns.length) left.push(`${board.name}: the files in its folder. It isn't a git repo, so copy the folder yourself.`);
    return { code: null, left };
  }
  const work: Work[] = [];
  const refs: [string, string][] = [];
  const failed: string[] = [];
  const secrets = new Set<string>();
  for (const b of branches) {
    if (!b.worktree) continue;
    try {
      let sha: string;
      let on: string | undefined;
      if (fs.existsSync(b.worktree)) {
        sha = await g.snapshot(b.worktree);
        const bad = (await withSecrets(root, [sha])).get(sha);
        if (bad) {
          const tree = await g.treeWithout(b.worktree, `${sha}^`, sha, bad);
          sha = await g.snapshotOf(b.worktree, tree);
          bad.forEach((f) => secrets.add(f));
        }
        const cur = await g.git(b.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').catch(() => '');
        if (cur && cur !== 'HEAD' && cur !== b.gitBranch) on = cur;
      } else if (b.gitBranch) {
        // A snapshot even of a clean branch: git leaves a branch out of a bundle when main has all its commits.
        const tip = await g.git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${b.gitBranch}^{commit}`);
        sha = await g.snapshotOf(root, await g.treeOf(root, tip), tip);
      }
      else throw new Error('gone');
      work.push({ branchId: b.id, ...(on ? { on } : {}) });
      refs.push([`work/${b.id}`, sha]);
    } catch {
      failed.push(`“${nameOf(b)}”`);
    }
  }
  if (failed.length) left.push(`${board.name}: the code of ${some(failed)}. Its folder could not be read.`);
  // Work in the project's own folder is yours to move: the other Mac has its own copy of that folder.
  if (await g.git(board.cwd, 'status', '--porcelain').catch(() => '')) left.push(`${board.name}: uncommitted changes in the project folder itself (${board.cwd}). Commit and push them, or copy them over.`);
  const ahead = Number(await g.git(root, 'rev-list', '--count', 'HEAD', '--not', '--remotes').catch(() => '0'));
  if (ahead && (await g.git(root, 'remote').catch(() => ''))) left.push(`${board.name}: ${plural(ahead, 'commit')} in the project folder you haven't pushed. Push ${ahead === 1 ? 'it' : 'them'} first.`);

  const not = await shared(root);
  const noCode = (why: string) => {
    if (refs.length) left.push(`${board.name}: the code of ${plural(refs.length, 'branch', 'branches')}. ${why}`);
    return { code: null, left };
  };
  let data = '';
  if (refs.length) {
    let buf: Buffer | null;
    try {
      buf = await bundle(root, refs, not);
    } catch (err: any) {
      return noCode(`Git could not pack it: ${String(err?.stderr || err?.message || err).trim().split('\n').pop()}`);
    }
    if (!buf || buf.length * 1.34 > room) return noCode('It is too big for one file. Push the branches instead.');
    data = buf.toString('base64');
  }
  if (secrets.size) left.push(`${board.name}: ${some([...secrets])}, which may hold a key or password. Copy ${secrets.size === 1 ? 'it' : 'them'} yourself.`);

  // The steps' snapshots: only for looking back at old changes, so they give way when room is short.
  let steps: string | undefined;
  const mine = new Set(refs.map(([, sha]) => sha));
  const want = [...new Set(turns.flatMap((t) => [t.baseCommit, t.commit]))].filter((s): s is string => !!s && COMMIT.test(s) && !mine.has(s));
  if (want.length) {
    try {
      const there = new Set<string>();
      for (const l of lines(await g.gitIn(root, want.join('\n') + '\n', 'cat-file', '--batch-check=%(objectname) %(objecttype)'))) if (/ commit$/.test(l)) there.add(l.split(' ')[0]);
      const bad = await withSecrets(root, [...there]);
      const keep = [...there].filter((s) => !bad.has(s));
      const buf = await bundle(root, keep.map((sha, i) => [`step/${i}`, sha]), [...not, ...mine]);
      if (buf && buf.length * 1.34 + data.length <= room) steps = buf.toString('base64');
      else if (keep.length) left.push(`${board.name}: the changes each old step made, which are too big. The code itself is in the file.`);
      const lost = turns.filter((t) => [t.baseCommit, t.commit].some((s) => s && (bad.has(s) || (!there.has(s) && !mine.has(s))))).length;
      if (steps && lost) left.push(`${board.name}: the changes of ${plural(lost, 'old step')}. They are gone from git here, or hold a file that may be a key.`);
    } catch (err: any) {
      // Nothing new in them beside what the other Mac already has: nothing is missing.
      if (!/empty bundle/i.test(String(err?.stderr ?? err?.message))) left.push(`${board.name}: the changes each old step made. Git could not pack them. The code itself is in the file.`);
    }
  }
  return { code: data || steps ? { boardId: board.id, work, data, ...(steps ? { steps } : {}) } : null, left };
}

/** What the last export left behind, for the screen that asked for it. */
export let lastLeftOut: string[] = [];

export async function exportWorkspace(): Promise<{ file: Buffer; leftOut: string[] }> {
  // Home stays on its Mac: every Mac has its own, in its own home folder.
  const home = state.boards.find((b) => b.home);
  const boards = state.boards.filter((b) => !b.home);
  const ids = new Set(boards.map((b) => b.id));
  const nodes = state.nodes.filter((n) => ids.has(n.boardId));
  const branches = state.branches.filter((b) => ids.has(b.boardId));
  const turns = nodes.filter((n): n is TurnNode => n.kind === 'turn');
  const leftOut: string[] = [];
  const homeRepeats = (state.repeats ?? []).filter((r) => !ids.has(r.boardId)).length;
  if (home && state.nodes.some((n) => n.boardId === home.id)) leftOut.push(`The Home agent and its chats${homeRepeats ? `, with ${plural(homeRepeats, 'repeating task')}` : ''}. Every Mac has its own.`);
  if (boards.some((b) => b.checks?.length)) leftOut.push('The check commands you set for Team mode. They run by themselves, so set them again on the other Mac.');
  const made = [boards.some((b) => fs.existsSync(path.join(HOME, 'maps', `${b.id}.json`))) && 'Project maps', fs.existsSync(path.join(HOME, 'explains.json')) && 'Saved explanations of changes'].filter(Boolean);
  if (made.length) leftOut.push(`${made.join(' and ').replace(' and S', ' and s')}. Make them again on the other Mac when you want them.`);
  if (branches.some((b) => b.prs?.length)) leftOut.push('Links from agents to their pull requests, so two Macs don’t work on the same one. Link one again when you need it.');
  if (branches.some((b) => b.team && !['done', 'stopped'].includes(b.team.stage))) leftOut.push('Where running Team tasks stand. Their chats and code are in the file.');
  if (turns.some((t) => t.status === 'running' || t.status === 'waiting')) leftOut.push('What agents working right now do after this moment. Export again when they’re done.');

  const payload: Payload = {
    format: FORMAT,
    version: 2,
    exportedAt: Date.now(),
    home: os.homedir(),
    boards: boards.map((b) => ({ ...b, todos: undefined })),
    branches,
    nodes,
    transcripts: [],
    code: [],
    files: [],
    todos: state.todos ?? [],
    // Home has another id on every Mac: its entries find the other one by this mark.
    journal: journalOf().map((e) => (e.boardId === home?.id ? { ...e, boardId: HOME_MARK, nodeId: undefined } : e)),
    concepts: (state.concepts ?? []).filter((c) => c.boardId !== home?.id),
    repeats: (state.repeats ?? []).filter((r) => ids.has(r.boardId)),
    leftOut,
  };
  const tooBig = () => new Error('This workspace is too big for one export file. Delete projects you no longer need and try again.');
  let room = MAX_FILE;
  try {
    room -= JSON.stringify(payload).length;
  } catch {
    throw tooBig();
  }
  if (room < 0) throw tooBig();

  const firstOf = new Map<string, TurnNode>();
  for (const t of turns) if ((firstOf.get(t.branchId)?.createdAt ?? Infinity) > t.createdAt) firstOf.set(t.branchId, t);
  const nameOf = (b: Branch) => {
    const t = firstOf.get(b.id);
    const s = (b.purpose || t?.title || t?.prompt || b.id).replace(/\s+/g, ' ').trim();
    return s.length > 60 ? `${s.slice(0, 59)}…` : s;
  };
  for (const b of boards) {
    const got = await codeFor(b, branches.filter((x) => x.boardId === b.id), turns.filter((t) => t.boardId === b.id), nameOf, room);
    leftOut.push(...got.left);
    if (!got.code) continue;
    room -= got.code.data.length + (got.code.steps?.length ?? 0);
    payload.code!.push(got.code);
  }

  let files = 0;
  const seen = new Set<string>();
  for (const a of nodes.flatMap(filesOf)) {
    if (!a || typeof a.id !== 'string' || seen.has(a.id)) continue;
    seen.add(a.id);
    const f = attachmentPath(a);
    // Deleted here already: there is nothing to bring.
    if (!f) continue;
    const bytes = a.kind === 'image' ? readShot(a.id)?.bytes : fs.readFileSync(f);
    if (!bytes) continue;
    const data = bytes.toString('base64');
    if (data.length > room) {
      files++;
      continue;
    }
    room -= data.length + 200;
    payload.files!.push({ id: a.id, kind: a.kind, ...(a.kind === 'file' ? { name: path.basename(f) } : {}), data });
  }
  if (files) leftOut.push(`${plural(files, 'attached file or image', 'attached files and images')}. The file would be too big.`);

  let size = 0;
  let big = 0;
  let gone = 0;
  for (const id of new Set(turns.flatMap((n) => (n.sessionId ? [n.sessionId] : [])))) {
    const list = sessionFiles(id);
    if (!list) {
      gone++;
      continue;
    }
    const add = list.reduce((s, f) => s + f.data.length + f.rel.length + 30, 0);
    if (size + add > MAX_TRANSCRIPT || add > room) {
      big++;
      continue;
    }
    size += add;
    room -= add;
    payload.transcripts.push({ sessionId: id, files: list });
  }
  if (big) leftOut.push(`Claude Code’s record of ${plural(big, 'step')}, which is too big. You can read those chats on the other Mac, but not go on from there.`);
  if (gone) leftOut.push(`Claude Code’s record of ${plural(gone, 'step')}, which is no longer on this Mac. You can read those chats, but not go on from there.`);
  let json: string;
  try {
    json = JSON.stringify(payload);
  } catch {
    throw tooBig();
  }
  lastLeftOut = leftOut;
  return { file: zlib.gzipSync(Buffer.from(json)), leftOut };
}

// ---- import: read the file, show a plan, then apply it ----

const pending = new Map<string, { payload: Payload; at: number }>();

// An export file is untrusted input: ids end up in folder names and git refs, so only plain ids pass.
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const SESSION = /^[A-Za-z0-9-]{1,64}$/;
const MODES = new Set(['default', 'acceptEdits', 'auto', 'plan', 'go', 'bypassPermissions']);
/** What a step says its code was: these go to git, so never anything git could read as an option. */
const COMMIT = /^[0-9a-f]{7,64}$/i;
const HOME_MARK = 'home-of-this-mac';
const finite = (p: any) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const str = (x: unknown, n: number) => (typeof x === 'string' ? x.slice(0, n) : '');
const arr = (x: unknown): any[] => (Array.isArray(x) ? x : []);
const when = (x: unknown) => (Number.isFinite(x) ? (x as number) : Date.now());

function validate(p: Payload) {
  const bad = () => {
    throw new Error('This file is damaged or was changed after export, so Forkspace will not import it.');
  };
  if (!Array.isArray(p.branches) || !Array.isArray(p.nodes)) bad();
  for (const k of ['transcripts', 'bundles', 'code', 'files', 'todos', 'journal', 'concepts', 'repeats', 'leftOut'] as const) if (!Array.isArray(p[k] ?? [])) bad();
  const boards = new Set<string>();
  for (const b of p.boards) {
    if (!b || !ID.test(b.id) || typeof b.name !== 'string' || typeof b.cwd !== 'string') bad();
    boards.add(b.id);
  }
  for (const b of p.branches) if (!b || !ID.test(b.id) || !boards.has(b.boardId)) bad();
  for (const n of p.nodes) {
    if (!n || !ID.test(n.id) || !boards.has(n.boardId) || (n.kind !== 'turn' && n.kind !== 'note') || !finite(n.position)) bad();
    if (n.kind === 'turn' && [n.commit, n.baseCommit, n.kept?.commit, n.kept?.snap, n.kept?.from].some((c) => c != null && !COMMIT.test(String(c)))) bad();
    if (n.kind === 'turn' && (!ID.test(n.branchId) || (n.sessionId != null && !SESSION.test(n.sessionId)))) bad();
  }
  for (const t of p.transcripts ?? []) if (!t || !SESSION.test(t.sessionId) || !Array.isArray(t.files)) bad();
  for (const c of p.code ?? []) {
    if (!c || !boards.has(c.boardId) || typeof c.data !== 'string' || (c.steps != null && typeof c.steps !== 'string') || !Array.isArray(c.work)) bad();
    for (const w of c.work) if (!w || !ID.test(w.branchId)) bad();
  }
  for (const f of p.files ?? []) if (!f || typeof f.id !== 'string' || typeof f.data !== 'string') bad();
}

function parse(buf: Buffer): Payload {
  let json: any;
  try {
    // Capped, so a crafted file can't balloon in memory.
    json = JSON.parse(zlib.gunzipSync(buf, { maxOutputLength: 510 * MB }).toString('utf8'));
  } catch {
    throw new Error('That is not a Forkspace export file.');
  }
  if (json?.format !== FORMAT || !Array.isArray(json.boards)) throw new Error('That is not a Forkspace export file.');
  if (json.version > 2) throw new Error('This file comes from a newer Forkspace. Update this one first.');
  validate(json);
  return json as Payload;
}

/** Where a folder probably lives here: same path, with the old home folder swapped for this one. */
function suggest(oldCwd: string, oldHome: string) {
  if (fs.existsSync(oldCwd)) return oldCwd;
  if (oldCwd.startsWith(oldHome + path.sep)) {
    return path.join(os.homedir(), oldCwd.slice(oldHome.length + 1));
  }
  return oldCwd;
}

export function readImport(buf: Buffer): ImportPlan {
  const payload = parse(buf);
  for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60_000) pending.delete(k);
  const id = nanoid(10);
  pending.set(id, { payload, at: Date.now() });
  return {
    id,
    exportedAt: payload.exportedAt,
    todos: newTodos(payload).length,
    journal: arr(payload.journal).length,
    older: payload.version < 2,
    leftOut: arr(payload.leftOut).slice(0, 100).map((s) => str(s, 500)).filter(Boolean),
    boards: payload.boards.filter((b) => !b.home).map((b) => {
      const where = suggest(b.cwd, payload.home);
      return {
        id: b.id,
        name: b.name,
        oldCwd: b.cwd,
        suggested: where,
        found: fs.existsSync(where),
        already: state.boards.some((x) => x.id === b.id),
        steps: payload.nodes.filter((n) => n.boardId === b.id && n.kind === 'turn').length,
        notes: payload.nodes.filter((n) => n.boardId === b.id && n.kind === 'note').length,
        code: arr(payload.code).some((x) => x.boardId === b.id && x.data) || arr(payload.bundles).some((x) => x?.boardId === b.id),
        repeats: arr(payload.repeats).filter((r) => r?.boardId === b.id).length,
        fullAccess: b.permissionMode === 'bypassPermissions' || b.permissionMode === 'go',
      };
    }),
  };
}

export function checkFolder(dir: string) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// ---- what comes out of the file, field by field: only what's known, in the shape it should have ----

/** To-dos in the file that aren't on this Mac's list yet. */
function newTodos(p: Payload): Todo[] {
  const have = new Set((state.todos ?? []).map((t) => t.id));
  const out: Todo[] = [];
  for (const t of arr(p.todos)) {
    if (!t || !ID.test(t.id) || have.has(t.id) || !str(t.text, 4000).trim()) continue;
    have.add(t.id);
    const status = TODO_STATUSES.includes(t.status) ? t.status : t.done === true ? 'done' : undefined;
    out.push({ id: t.id, text: str(t.text, 4000), at: when(t.at), status, done: status === 'done' || undefined, priority: [1, 2, 3, 4].includes(t.priority) ? t.priority : undefined });
  }
  return out;
}

function cleanNote(n: any): ThreadNote | undefined {
  if (!n || !str(n.markdown, 1)) return undefined;
  return { title: str(n.title, 200), markdown: str(n.markdown, 200_000), updatedAt: when(n.updatedAt), steps: Number(n.steps) || 0, ...(Array.isArray(n.stepIds) ? { stepIds: n.stepIds.filter((x: unknown) => typeof x === 'string' && ID.test(x)) } : {}) };
}

const DAY = 86_400_000;
/** A project's settings. What would act by itself, or widen what agents may do, is left for you to turn on. */
function cleanSettings(old: Board, notes: string[]): Partial<Board> {
  const out: Partial<Board> = {};
  const protect = arr(old.protectedBranches).map((b) => str(b, 100).trim()).filter(Boolean).slice(0, 40);
  if (protect.length) {
    out.protectedBranches = [...new Set(protect)];
    notes.push(`Protected branches: ${some(out.protectedBranches, 12)}.`);
  }
  if (EFFORT_LEVELS.includes(old.effort as any)) out.effort = old.effort;
  if (old.team === true) out.team = true;
  if (old.autoFix === false) out.autoFix = false;
  // Opened by itself after steps, so only an address on this Mac.
  const url = str(old.previewUrl, 300).trim();
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?(\/\S*)?$/i.test(url)) out.previewUrl = url;
  else if (url) notes.push(`Its app address (${url}) was not set. Set it in project settings if you want it.`);
  const groups = arr(old.groups).filter((x) => x && typeof x.id === 'string' && /^[\w-]{1,24}$/.test(x.id) && str(x.name, 40).trim()).slice(0, 40);
  if (groups.length) out.groups = groups.map((x) => ({ id: x.id, name: str(x.name, 40).trim(), ...(str(x.symbol, 8) ? { symbol: str(x.symbol, 8) } : {}), ...(x.closed === true ? { closed: true } : {}) }));
  const subs = arr(old.subagents).filter((a) => a && typeof a.name === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(a.name) && a.name !== 'adversary').slice(0, 12);
  if (subs.length) out.subagents = subs.map((a) => ({ name: a.name, description: str(a.description, 400), prompt: str(a.prompt, 6000), canEdit: a.canEdit === true }));
  const now = Date.now();
  const rules = arr(old.rules).filter((r) => r && ID.test(r.id) && str(r.text, 600).trim() && Number(r.expiresAt) > now).slice(0, 100);
  // Agents follow active rules unasked, so each waits for your yes here.
  if (rules.length) {
    out.rules = rules.map((r): TeamRule => ({ id: r.id, text: str(r.text, 600).trim(), why: str(r.why, 400), source: ['finding', 'review', 'sweep', 'you'].includes(r.source) ? r.source : 'you', status: 'proposed', addedAt: when(r.addedAt), expiresAt: Math.min(Number(r.expiresAt), now + 365 * DAY), hits: Number(r.hits) || 0 }));
    notes.push(`Team rules waiting for you to keep them: ${rules.length}.`);
  }
  if (arr(old.checks).length) notes.push('Its check commands were not brought in, as they run by themselves. Set them again in project settings.');
  return out;
}

/** A step as it was, minus anything that would start or wait for something here. */
function cleanNode(n: CanvasNode): CanvasNode {
  if (n.kind === 'note') return n;
  const t: TurnNode = { ...n, pending: undefined, cutAt: undefined, carried: undefined, events: arr(n.events).filter((e) => e && typeof e === 'object' && !(e.t === 'text' && e.partial)) };
  if (!['done', 'error', 'stopped'].includes(t.status)) t.status = 'stopped';
  if (Array.isArray(t.asides)) t.asides = t.asides.filter((a) => a && typeof a === 'object').map((a) => ({ ...a, busy: undefined, doing: undefined, pending: undefined, ...(a.busy && !a.answer ? { error: 'It was still being answered when this was exported.' } : {}) }));
  return t;
}

/** Put a file back under its own id. Never over one that's here, never outside its folder. */
function restoreFile(f: { id: string; kind: string; name?: string; data: string }): boolean {
  if (!/^[A-Za-z0-9_-]{6,24}$/.test(f.id)) return false;
  const bytes = Buffer.from(f.data, 'base64');
  if (!bytes.length) return false;
  if (f.kind === 'image') {
    if (shotPath(f.id)) return true;
    try {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[imageType(bytes)];
      if (!ext) return false;
      fs.writeFileSync(path.join(SHOTS, `${f.id}.${ext}`), bytes, { mode: 0o600, flag: 'wx' });
      return true;
    } catch {
      return false;
    }
  }
  const name = str(f.name, 200);
  // Exactly the names Forkspace gives its own files.
  if (!/^[\w\-()][\w.\- ()]{0,119}$/.test(name) || bytes.length > 30 * MB) return false;
  const dir = path.join(ATTACH, f.id);
  if (fs.existsSync(dir)) return fs.existsSync(path.join(dir, name));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, name), bytes, { mode: 0o600, flag: 'wx' });
  return true;
}

/** Commits from a bundle, into refs of our own that are gone again after the import. */
async function fetchBundle(root: string, data: string, specs: string[]) {
  const file = path.join(os.tmpdir(), `forkspace-${nanoid(8)}.bundle`);
  fs.writeFileSync(file, Buffer.from(data, 'base64'), { mode: 0o600 });
  try {
    await run('git', ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', file, ...specs], { cwd: root, maxBuffer: 16 * MB });
  } finally {
    fs.rmSync(file, { force: true });
  }
}
const lacks = (err: any) => /prerequisite|lacks these/i.test(String(err?.stderr ?? err?.message));

async function dropRefs(root: string, under: string) {
  const refs = lines(await g.git(root, 'for-each-ref', '--format=%(refname)', under).catch(() => ''));
  if (refs.length) await g.gitIn(root, refs.map((r) => `delete ${r}\n`).join(''), 'update-ref', '--stdin').catch(() => {});
}

/** Bring in the chosen boards. `folders` maps board id to its folder on this machine; `extras`: the to-do list and journal too. */
export async function applyImport(id: string, folders: Record<string, string>, extras = true): Promise<{ results: ImportResult[]; boards: Board[]; branches: Branch[]; nodes: CanvasNode[]; repeats: boolean; concepts: boolean; todos: boolean }> {
  const entry = pending.get(id);
  if (!entry) throw new Error('That import expired. Choose the file again.');
  // One at a time: a second press must not bring everything in twice.
  pending.delete(id);
  const { payload } = entry;
  const results: ImportResult[] = [];
  const added = { boards: [] as Board[], branches: [] as Branch[], nodes: [] as CanvasNode[] };
  const transcripts = new Map(arr(payload.transcripts).map((t) => [t.sessionId, t.files as FileEntry[]]));
  const files = new Map(arr(payload.files).map((f) => [f.id, f as NonNullable<Payload['files']>[number]]));
  let repeats = 0;

  for (const old of payload.boards) {
    // Each Mac has its own Home.
    if (old.home) continue;
    const folder = folders[old.id];
    if (!folder || typeof folder !== 'string') continue;
    if (state.boards.some((b) => b.id === old.id)) {
      results.push({ name: old.name, ok: false, note: 'Already on this Mac. Skipped.' });
      continue;
    }
    const cwd = path.resolve(folder.replace(/^~(?=$|\/)/, os.homedir()));
    if (!checkFolder(cwd)) {
      results.push({ name: old.name, ok: false, note: `No folder at ${cwd}.` });
      continue;
    }
    const notes: string[] = [];
    const root = await g.repoRoot(cwd);
    // Only known fields. Full access never comes from a file: you turn that on yourself, here.
    const wide = old.permissionMode === 'bypassPermissions' || old.permissionMode === 'go';
    const mode = MODES.has(old.permissionMode) && !wide ? old.permissionMode : 'default';
    if (wide) notes.push(`${old.permissionMode === 'go' ? 'Go mode' : 'Full access'} was switched to Ask me. Turn it back on in project settings if you want it.`);
    const board: Board = {
      id: old.id,
      name: String(old.name).slice(0, 80),
      cwd,
      repoRoot: root ?? undefined,
      relPath: root ? path.relative(fs.realpathSync(root), fs.realpathSync(cwd)) : undefined,
      isolation: old.isolation === 'none' ? 'none' : 'worktree',
      permissionMode: mode,
      model: typeof old.model === 'string' ? old.model.slice(0, 80) : undefined,
      createdAt: Number.isFinite(old.createdAt) ? old.createdAt : Date.now(),
      links: (Array.isArray(old.links) ? old.links : []).filter((l) => l && ID.test(l.id) && ID.test(l.source) && ID.test(l.target)),
      learn: old.learn && typeof old.learn === 'object' ? { on: old.learn.on !== false, level: ['new', 'growing', 'expert'].includes(old.learn.level) ? old.learn.level : 'growing' } : undefined,
      ...cleanSettings(old, notes),
    };
    if (board.isolation === 'worktree' && !root) {
      board.isolation = 'none';
      notes.push('Not a git repo here, so branches share the folder and the code in the file was not restored.');
    }

    // Code: every branch as it was, into refs of our own that are taken away again at the end.
    const temp = `refs/forkspace-import/${nanoid(8)}`;
    const code = arr(payload.code).find((c) => c.boardId === old.id) as Code | undefined;
    const legacy = arr(payload.bundles).find((b) => b?.boardId === old.id && typeof b.data === 'string');
    const mine = payload.branches.filter((b) => b.boardId === old.id);
    const from = new Map<string, string>();
    try {
      if (root && code?.data) {
        const list = code.work.filter((w) => mine.some((b) => b.id === w.branchId));
        try {
          await fetchBundle(root, code.data, list.map((w) => `refs/heads/work/${w.branchId}:${temp}/work/${w.branchId}`));
        } catch (err) {
          // Without the code this would look done while work is missing. Nothing is brought in, so it can be tried again.
          results.push({
            name: old.name,
            ok: false,
            note: lacks(err) ? `Nothing was brought in. This copy of the repo is missing commits the work builds on. Get the latest with git fetch in ${cwd}, then import again.` : `Nothing was brought in. Git could not read the code in the file: ${String((err as any)?.stderr || (err as Error)?.message).trim().split('\n').pop()}`,
          });
          continue;
        }
        for (const w of list) from.set(w.branchId, await g.git(root, 'rev-parse', `${temp}/work/${w.branchId}^{commit}`));
        const moved = list.filter((w) => w.on).map((w) => str(w.on, 100));
        if (moved.length) notes.push(`${plural(moved.length, 'agent')} worked on a git branch of their own (${some(moved)}). Those commits are here, on the agent’s forkspace branch.`);
      } else if (root && legacy) {
        try {
          const refs = mine.filter((b) => b.gitBranch === `forkspace/${b.id}`).map((b) => b.id);
          if (!refs.length) throw new Error('no branches');
          await fetchBundle(root, legacy.data, refs.map((x) => `refs/heads/forkspace/${x}:${temp}/work/${x}`));
          for (const x of refs) from.set(x, await g.git(root, 'rev-parse', `${temp}/work/${x}^{commit}`));
        } catch (err) {
          notes.push(lacks(err) ? 'This copy of the repo is missing commits the branches need, so their code was not restored.' : 'Branch code could not be restored.');
        }
      }
      if (root && code?.steps)
        await fetchBundle(root, code.steps, [`refs/heads/step/*:${temp}/step/*`]).catch(() => notes.push('The changes old steps made can’t be shown here: this copy of the repo is missing commits they compare with.'));

      const branches: Branch[] = [];
      let lostCode = 0;
      for (const b of mine) {
        const note = cleanNote(b.note);
        const br: Branch = {
          id: b.id,
          boardId: b.boardId,
          cwd,
          headNodeId: ID.test(b.headNodeId ?? '') ? b.headNodeId : undefined,
          imported: !!b.imported,
          ...(b.closed === true ? { closed: true } : {}),
          ...(str(b.purpose, 1) ? { purpose: str(b.purpose, 80) } : {}),
          ...(note ? { note } : {}),
          ...(b.prLine && ID.test(String(b.prLine.of)) && PR_URL.test(String(b.prLine.url)) && Number.isInteger(b.prLine.number) ? { purpose: `PR #${b.prLine.number}`, prLine: { of: b.prLine.of, url: b.prLine.url, number: b.prLine.number } } : {}),
        };
        branches.push(br);
        if (!b.worktree || b.imported) continue;
        const dir = path.join(HOME, 'worktrees', board.id, b.id);
        const at = from.get(b.id);
        if (at && root)
          try {
            // Never adopt a folder that's already there.
            if (fs.existsSync(dir)) throw new Error('exists');
            // Its commits on its own branch, and on top what wasn't committed, still uncommitted.
            await g.addWorktree(root, dir, `forkspace/${b.id}`, at);
            br.worktree = dir;
            br.gitBranch = `forkspace/${b.id}`;
            br.cwd = board.relPath ? path.join(dir, board.relPath) : dir;
            continue;
          } catch {}
        lostCode++;
      }
      if (lostCode && root) notes.push(`The code of ${plural(lostCode, 'branch', 'branches')} could not be restored. ${lostCode === 1 ? 'It now works' : 'They now work'} in the main folder.`);

      const here = new Set(state.nodes.map((n) => n.id));
      const nodes = payload.nodes.filter((n) => n.boardId === old.id && !here.has(n.id)).map(cleanNode);

      // Attached files and images.
      const wanted = new Set(nodes.flatMap(filesOf).map((a) => a?.id));
      let images = 0;
      for (const x of wanted) {
        const f = files.get(x);
        if (f && restoreFile(f)) images++;
      }
      if (wanted.size > images) notes.push(`${plural(wanted.size - images, 'attached file or image is', 'attached files and images are')} not in the file.`);

      // Conversations: put each transcript where Claude Code looks for it from its branch's folder.
      let restored = 0;
      const byBranch = new Map(branches.map((b) => [b.id, b]));
      const written = new Set<string>();
      const missing = new Set<string>();
      for (const n of nodes) {
        if (n.kind !== 'turn' || !n.sessionId || written.has(n.sessionId)) continue;
        const list = transcripts.get(n.sessionId);
        const br = byBranch.get(n.branchId);
        if (!list || !br) {
          missing.add(n.sessionId);
          continue;
        }
        const dir = projectDir(br.cwd);
        for (const f of list) {
          // Only this conversation's own files: its record, and the folder beside it.
          if (typeof f?.rel !== 'string' || typeof f.data !== 'string') continue;
          const target = path.join(dir, f.rel);
          if (target !== path.join(dir, `${n.sessionId}.jsonl`) && !target.startsWith(path.join(dir, n.sessionId) + path.sep)) continue;
          if (fs.existsSync(target)) continue;
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, Buffer.from(f.data, 'base64'));
        }
        written.add(n.sessionId);
        restored++;
      }
      if (missing.size) notes.push(`${plural(missing.size, 'step')} can be read but not continued: the file has no record of ${missing.size === 1 ? 'it' : 'them'}.`);

      state.boards.push(board);
      state.branches.push(...branches);
      state.nodes.push(...nodes);
      added.boards.push(board);
      added.branches.push(...branches);
      added.nodes.push(...nodes);

      // Repeating tasks, all switched off: the other Mac may still be running them.
      const turnIds = new Map(nodes.flatMap((n) => (n.kind === 'turn' ? [[n.id, n] as const] : [])));
      let tasks = 0;
      for (const r of arr(payload.repeats)) {
        if (r?.boardId !== old.id || !ID.test(r.id) || (state.repeats ?? []).some((x) => x.id === r.id) || !str(r.prompt, 20_000).trim()) continue;
        try {
          const chat = turnIds.get(r.rootId);
          (state.repeats ??= []).push({
            id: r.id,
            boardId: board.id,
            ...(chat ? { rootId: chat.id, ...(byBranch.has(r.branchId) ? { branchId: r.branchId } : {}) } : {}),
            prompt: str(r.prompt, 20_000),
            when: cleanWhen(r.when),
            notify: r.notify !== false,
            ...(r.fresh === true ? { fresh: true } : {}),
            on: false,
            offWhy: 'came from another Mac',
            createdAt: when(r.createdAt),
          });
          tasks++;
        } catch {}
      }
      repeats += tasks;
      if (tasks) notes.unshift(`${plural(tasks, 'repeating task')}, switched off so two Macs don’t both run ${tasks === 1 ? 'it' : 'them'}. Turn on the ones you want under Repeats.`);

      const steps = nodes.filter((n) => n.kind === 'turn').length;
      const withCode = branches.filter((b) => b.worktree).length;
      results.push({
        name: old.name,
        ok: true,
        note: [`${plural(steps, 'step')}, ${plural(restored, 'conversation')}${withCode ? `, the code of ${plural(withCode, 'branch', 'branches')}` : ''}${images ? `, ${plural(images, 'file or image', 'files and images')}` : ''}.`, ...notes].join(' '),
      });
    } finally {
      if (root) await dropRefs(root, temp);
    }
  }

  // Thread notes kept in Concepts: for projects that are here now, and for ones that were removed long ago.
  const inFile = new Set(payload.boards.map((b) => b.id));
  const belongs = (boardId: string) => state.boards.some((b) => b.id === boardId) || !inFile.has(boardId);
  let concepts = 0;
  for (const c of arr(payload.concepts)) {
    if (!c || !ID.test(c.id) || !ID.test(c.boardId) || !ID.test(c.branchId) || !str(c.markdown, 1) || !belongs(c.boardId) || (!extras && !added.boards.some((b) => b.id === c.boardId))) continue;
    if ((state.concepts ??= []).some((x) => x.id === c.id)) continue;
    state.concepts.push({ id: c.id, boardId: c.boardId, boardName: str(c.boardName, 80), branchId: c.branchId, title: str(c.title, 200), markdown: str(c.markdown, 200_000), steps: Number(c.steps) || 0, createdAt: when(c.createdAt), at: when(c.at) });
    concepts++;
  }

  let todos: Todo[] = [];
  if (extras) {
    todos = newTodos(payload);
    // The list holds this many (see updateBoard in index.ts).
    const space = Math.max(0, 500 - (state.todos?.length ?? 0));
    const over = Math.max(0, todos.length - space);
    todos = todos.slice(0, space);
    if (over) results.push({ name: 'To-dos', ok: false, note: `${plural(over, 'to-do')} did not fit: the list holds 500.` });
    if (todos.length) state.todos = [...(state.todos ?? []), ...todos];
    const home = state.boards.find((b) => b.home)?.id;
    const entries = arr(payload.journal)
      .map((e) => cleanEntry(e?.boardId === HOME_MARK ? { ...e, boardId: home ?? HOME_MARK } : e))
      .filter((e): e is JournalEntry => !!e && belongs(e.boardId));
    const learned = importEntries(entries);
    if (todos.length || learned)
      results.push({ name: 'To-dos and journal', ok: true, note: `${[todos.length && plural(todos.length, 'to-do'), learned && plural(learned, 'journal entry', 'journal entries')].filter(Boolean).join(' and ')} added to what was here.` });
  }
  saveNow();
  return { results, ...added, repeats: repeats > 0, concepts: concepts > 0, todos: todos.length > 0 };
}
