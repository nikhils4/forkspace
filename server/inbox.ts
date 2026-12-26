// Task inbox: to-dos handed over from your to-do app (Orbit is one), done by an agent here.
// Off until you add the inbox's address and token in Settings. Forkspace asks the inbox every 30 seconds
// for jobs; the inbox never calls the Mac. Each job is one thread, in the project whose folder it names
// (else Home). The agent drafts and researches only: anything that leaves the Mac waits for a yes, which
// comes back through the inbox. What it's doing, what it needs and what it did go back there too.
//
// The inbox speaks plain JSON with a bearer token:
//   GET  <url>       -> { jobs: [{ id, title, notes, ask, due, project: { name, folder, forkspaceId } | null,
//                                  status: queued|working|needs_you, question, answer, answeredAt, thread }] }
//   POST <url>/<id>  <- { status: working|needs_you|done|failed, note?, question?, result?, links?, thread? }
//                       404 = the person took it back: the agent stops.
//                       409 = another computer is already doing it: this one stops and lets it go.
// Every call says which Forkspace is asking (x-forkspace-machine, a random id kept with the inbox settings) and its
// version (x-forkspace-version). An inbox can use them to give each job to one computer and to show when one last looked.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, InboxJob, TurnNode } from '../shared/types.ts';
import { answer, emitToast, isRunning, queueMessage, sayTo, startTurn, stop } from './runner.ts';
import { getBoard, getTurn, HOME, save, saveNow, state } from './store.ts';
import { takeBack } from './repeats.ts';

const FILE = path.join(HOME, 'inbox.json');
const TICK = Number(process.env.FORKSPACE_INBOX_TICK_MS) || 30_000;
/** Jobs working at once. More wait in the inbox until one finishes. */
const AT_ONCE = 3;

export interface InboxConfig {
  url: string;
  token: string;
  /** Who this Forkspace is to the inbox. Random, made once, never anything about you. */
  machine: string;
}
export interface InboxJobIn {
  id: string;
  title: string;
  notes?: string | null;
  ask?: string | null;
  due?: string | null;
  project?: { id?: string; name?: string; folder?: string | null; forkspaceId?: string | null } | null;
  status: 'queued' | 'working' | 'needs_you';
  question?: string | null;
  answer?: string | null;
  answeredAt?: string | null;
  thread?: string | null;
}
type Report = { status: InboxJob['status']; note?: string; question?: string; result?: string; links?: string[]; thread?: string };

// What it calls to run agents. The checks swap these for fakes.
export const ops = { startTurn, sayTo, queueMessage, answer, stop, isRunning, fetch: (u: string, i?: RequestInit) => fetch(u, i) };

let cfg: InboxConfig | null = null;
const VERSION = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? '');
  } catch {
    try {
      return String(JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version ?? '');
    } catch {
      return '';
    }
  }
})();
const newMachine = () => crypto.randomBytes(12).toString('base64url');
const writeCfg = (c: InboxConfig) => {
  fs.writeFileSync(FILE, JSON.stringify(c), { mode: 0o600 });
  fs.chmodSync(FILE, 0o600);
};
const heads = (token: string, machine: string, more: Record<string, string> = {}) => ({
  authorization: `Bearer ${token}`,
  'x-forkspace-machine': machine,
  ...(VERSION ? { 'x-forkspace-version': VERSION } : {}),
  ...more,
});
let lastError: string | undefined;
let lastAt: number | undefined;

const jobs = () => (state.inboxJobs ??= []);
const turns = () => state.nodes.filter((n): n is TurnNode => n.kind === 'turn');

// ---- settings ----

export function loadInbox() {
  try {
    const c = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (typeof c?.url === 'string' && typeof c?.token === 'string' && c.url && c.token) {
      cfg = { url: c.url, token: c.token, machine: typeof c.machine === 'string' && c.machine ? c.machine : newMachine() };
      if (cfg.machine !== c.machine) writeCfg(cfg);
    }
  } catch {}
}

export function inboxState() {
  return {
    on: !!cfg,
    url: cfg?.url,
    end: cfg ? cfg.token.slice(-4) : undefined,
    lastAt,
    lastError,
    working: jobs().filter((j) => j.status === 'working' || j.status === 'needs_you').length,
  };
}

/** Check the inbox answers, then save. The token is kept in Forkspace's folder, readable only by you. */
export async function setInbox(rawUrl: string, rawToken: string) {
  const url = rawUrl.trim().replace(/\/+$/, '');
  const token = rawToken.trim() || cfg?.token || '';
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("That isn't a web address. It looks like https://example.com/api/jobs.");
  }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('Use an https:// address, so the token is never sent in the clear.');
  if (!token) throw new Error('Add the token the inbox gave you.');
  const machine = cfg?.machine ?? newMachine();
  const r = await ops.fetch(url, { headers: heads(token, machine), signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r) throw new Error("Couldn't reach that address. Check it and try again.");
  if (r.status === 401 || r.status === 403) throw new Error('The inbox says the token is wrong.');
  if (!r.ok) throw new Error(`The inbox answered ${r.status}. Check the address.`);
  const body = (await r.json().catch(() => null)) as { jobs?: unknown } | null;
  if (!body || !Array.isArray(body.jobs)) throw new Error("That address answered, but not with a list of jobs. Check it's the inbox's jobs address.");
  cfg = { url, token, machine };
  writeCfg(cfg);
  lastError = undefined;
  void tick().catch(() => {});
  return inboxState();
}

export function clearInbox() {
  cfg = null;
  fs.rmSync(FILE, { force: true });
  lastError = undefined;
  return inboxState();
}

// ---- talking to the inbox ----

async function report(id: string, r: Report): Promise<'ok' | 'gone' | 'taken' | 'failed'> {
  if (!cfg) return 'failed';
  const res = await ops
    .fetch(`${cfg.url}/${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: heads(cfg.token, cfg.machine, { 'content-type': 'application/json' }),
      body: JSON.stringify(r),
      signal: AbortSignal.timeout(15_000),
    })
    .catch(() => null);
  if (!res) return 'failed';
  if (res.status === 404) {
    drop(id);
    return 'gone';
  }
  if (res.status === 409) {
    // Another computer of yours picked it up first: its agent does it, this one stops.
    const j = jobs().find((x) => x.id === id);
    if (j) emitToast(`Task inbox: another computer is doing “${clip(j.title, 60)}”, so it stopped here.`, 'info');
    drop(id);
    return 'taken';
  }
  return res.ok ? 'ok' : 'failed';
}

/** The person took it back (or it's finished): stop what's still running, and forget it. */
function drop(id: string) {
  const j = jobs().find((x) => x.id === id);
  if (!j) return;
  const tip = j.rootId ? tipOf(j.rootId) : undefined;
  if (tip && ops.isRunning(tip.id) && (j.status === 'working' || j.status === 'needs_you')) ops.stop(tip.id);
  state.inboxJobs = jobs().filter((x) => x.id !== id);
  save();
}

// ---- threads ----

/** The newest step of the thread that starts at rootId. */
export function tipOf(rootId: string): TurnNode | undefined {
  const all = turns();
  const kids = new Map<string, TurnNode[]>();
  for (const t of all) if (t.parentId) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t]);
  let best: TurnNode | undefined;
  const walk = (n: TurnNode) => {
    if (!best || n.createdAt > best.createdAt) best = n;
    for (const k of kids.get(n.id) ?? []) if (!k.forPr) walk(k);
  };
  const root = getTurn(rootId);
  if (root) walk(root);
  return best;
}

const rootOf = (n: TurnNode) => {
  let r = n;
  for (let p: TurnNode | undefined = n; p; p = p.parentId ? getTurn(p.parentId) : undefined) r = p;
  return r;
};

const expand = (p: string) => path.resolve(p.replace(/^~(?=$|\/)/, os.homedir()));
const homeBoard = () => state.boards.find((b) => b.home);

/** Where a job runs: the project with its folder, else the one it names, else Home. A project that never asks for approval isn't used: the job runs from Home. */
export function boardFor(job: InboxJobIn): { board: Board; folder?: string } | undefined {
  const folder = job.project?.folder ? expand(job.project.folder) : undefined;
  const byFolder = folder ? state.boards.find((b) => !b.home && expand(b.cwd) === folder) : undefined;
  const byId = job.project?.forkspaceId ? state.boards.find((b) => !b.home && b.id === job.project!.forkspaceId) : undefined;
  const b = byFolder ?? byId;
  if (b && b.permissionMode !== 'go' && b.permissionMode !== 'bypassPermissions') return { board: b };
  const home = homeBoard();
  if (!home) return undefined;
  return { board: home, folder: b ? expand(b.cwd) : folder && fs.existsSync(folder) ? folder : undefined };
}

const clip = (s: string | null | undefined, n: number) => String(s ?? '').trim().slice(0, n);

/** The first message: the to-do, and how to work on it. */
export function jobPrompt(job: InboxJobIn, folder?: string): string {
  const parts = [
    `To-do from my task inbox: ${clip(job.title, 300)}`,
    job.notes ? `\nNotes:\n${clip(job.notes, 4000)}` : '',
    job.ask ? `\nWhat I want: ${clip(job.ask, 2000)}` : '',
    job.due ? `\nDue: ${job.due}` : '',
    job.project?.name ? `\nProject: ${clip(job.project.name, 100)}` : '',
    folder ? `\nWork in ${folder}.` : '',
    `

[How to work on it. I'm likely away from the Mac and answer from my to-do app.
- Draft and research only. Read, look things up, browse, write code on a new branch (never the default branch), and get replies, forms and messages ready.
- Never do anything that leaves this Mac or can't be undone without my yes: sending email or messages, paying, buying, booking, submitting forms, pushing, merging, deploying, deleting. Get it ready and ask.
- If you need something from me or anything waits on my yes, end your answer with a line starting "NEEDS YOU:" saying exactly what you need, with what is ready listed above it. I'll reply here.
- If it's finished and nothing waits on me, end with what you did in a few lines and any links or file paths.]`,
  ];
  return parts.join('');
}

const starting = new Set<string>();

async function start(job: InboxJobIn) {
  if (starting.has(job.id) || jobs().some((j) => j.id === job.id)) return;
  const where = boardFor(job);
  if (!where) return; // no Home and no project: wait until there's one
  starting.add(job.id);
  try {
    const { board, folder } = where;
    const low = state.nodes.filter((n) => n.boardId === board.id).reduce((y, n) => Math.max(y, n.position.y), 0);
    const node = await ops.startTurn(board.id, null, jobPrompt(job, folder), { x: 0, y: low + 400 });
    jobs().push({ id: job.id, title: clip(job.title, 200), boardId: board.id, rootId: node.id, status: 'working', at: Date.now(), ...(job.answeredAt ? { seenAnswerAt: job.answeredAt } : {}) });
    saveNow();
    await report(job.id, { status: 'working', note: `Started in ${board.name}`, thread: node.id });
  } catch (err: any) {
    console.error(`  Task inbox: couldn't start "${clip(job.title, 60)}": ${err?.message ?? err}`);
  } finally {
    starting.delete(job.id);
  }
}

const YES = /^\s*(y|yes|yeah|yep|ok|okay|sure|go|go ahead|do it|allow|approved?|send it)\b/i;

/** Your reply from the inbox goes to the agent: an answer to its question, a yes or no to a step, or a new message. */
async function relay(j: InboxJob, text: string) {
  const tip = j.rootId ? tipOf(j.rootId) : undefined;
  if (!tip) return;
  const said = `My reply from my to-do app: ${text}`;
  if (tip.status === 'running' || tip.status === 'waiting') {
    const p = tip.pending;
    if (p && p.toolName !== 'AskUserQuestion') {
      // A step waiting to be allowed: a yes allows it; anything else says no and passes on the words.
      if (YES.test(text)) ops.answer(tip.id, p.requestId, 'allow');
      else ops.answer(tip.id, p.requestId, 'deny', undefined, said);
    } else if (!ops.sayTo(tip, said)) ops.queueMessage(tip, said, { x: tip.position.x, y: tip.position.y + 300 });
  } else {
    await ops.startTurn(tip.boardId, tip.id, said, { x: tip.position.x, y: tip.position.y + 300 });
  }
  // Marked done or discarded here meanwhile: your reply makes it work again.
  takeBack(tip);
  j.status = 'working';
  save();
  await report(j.id, { status: 'working', note: 'Got your reply' });
}

const lastText = (node: TurnNode) => {
  for (const e of [...node.events].reverse()) if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  return '';
};
const linksIn = (s: string) => [...new Set(s.match(/https?:\/\/[^\s)<>\]"']+/g) ?? [])].slice(0, 10);

/** What a step waiting on you is asking, in words. */
function askOf(node: TurnNode): string {
  const p = node.pending;
  if (!p) return 'It is waiting on you.';
  const input = (p.input ?? {}) as any;
  if (p.toolName === 'AskUserQuestion' && Array.isArray(input.questions)) {
    return input.questions
      .map((q: any) => [String(q?.question ?? ''), ...(Array.isArray(q?.options) ? q.options.map((o: any) => `  - ${String(o?.label ?? '')}`) : [])].join('\n'))
      .join('\n\n')
      .slice(0, 4000);
  }
  const what = String(input.command ?? input.file_path ?? input.url ?? '').slice(0, 600);
  return `Allow ${p.toolName}${what ? `: ${what}` : ''}?${p.safety ? ` (${p.safety})` : ''} Reply yes to allow, or say what to do instead.`;
}

/** A step in a job's thread is waiting on you, or has ended: tell the inbox. */
export function inboxStep(node: TurnNode, kind: 'waiting' | 'finished') {
  if (!jobs().length) return;
  const j = jobs().find((x) => x.rootId === rootOf(node).id);
  if (!j) return;
  if (kind === 'waiting') {
    if (!node.pending) return;
    j.status = 'needs_you';
    save();
    void report(j.id, { status: 'needs_you', question: askOf(node) });
    return;
  }
  // Only the newest step speaks for the job (a reply may already be running after it).
  if (tipOf(j.rootId!)?.id !== node.id) return;
  ended(j, node);
}

function ended(j: InboxJob, node: TurnNode) {
  if (node.status === 'running' || node.status === 'waiting') return;
  if (node.status === 'error' || node.status === 'stopped') {
    if (node.cutAt) return; // cut off by a restart: it carries on, or waits for you in Forkspace
    j.status = 'failed';
    save();
    void report(j.id, { status: 'failed', note: node.status === 'error' ? `It stopped with an error${node.error ? `: ${clip(node.error, 300)}` : ''}` : 'Stopped in Forkspace' });
    return;
  }
  const said = lastText(node);
  const need = said.match(/^\s*NEEDS YOU:\s*([\s\S]*)$/im);
  if (need) {
    j.status = 'needs_you';
    save();
    void report(j.id, { status: 'needs_you', question: clip(said.replace(/^\s*NEEDS YOU:\s*/im, ''), 4000), links: linksIn(said) });
  } else {
    j.status = 'done';
    save();
    void report(j.id, { status: 'done', result: clip(said, 4000) || 'Done.', links: linksIn(said) });
  }
}

// ---- the loop ----

export async function tick() {
  if (!cfg) return;
  const res = await ops.fetch(cfg.url, { headers: heads(cfg.token, cfg.machine), signal: AbortSignal.timeout(15_000) }).catch((e) => e as Error);
  lastAt = Date.now();
  if (res instanceof Error || !res.ok) {
    const why = res instanceof Error ? "couldn't reach it" : res.status === 401 || res.status === 403 ? 'the token was refused' : `it answered ${res.status}`;
    if (why !== lastError) {
      emitToast(`Task inbox: ${why}.`, 'error');
      console.error(`  Task inbox: ${why} (${cfg.url})`);
    }
    lastError = why;
    return;
  }
  if (lastError) console.log('  Task inbox: reachable again');
  lastError = undefined;
  const body = (await res.json().catch(() => null)) as { jobs?: InboxJobIn[] } | null;
  const list = Array.isArray(body?.jobs) ? body!.jobs.filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string') : [];
  const listed = new Set(list.map((x) => x.id));

  // Gone from the inbox: you took it back, or it's finished there.
  for (const j of [...jobs()]) if (!listed.has(j.id)) drop(j.id);

  for (const job of list) {
    const j = jobs().find((x) => x.id === job.id);
    if (!j) {
      // A thread the inbox remembers, from before this Forkspace lost track of it: pick it up again.
      const had = job.thread ? getTurn(job.thread) : undefined;
      if (had && !had.parentId) {
        jobs().push({ id: job.id, title: clip(job.title, 200), boardId: had.boardId, rootId: had.id, status: job.status === 'needs_you' ? 'needs_you' : 'working', at: Date.now(), ...(job.answeredAt ? { seenAnswerAt: job.answeredAt } : {}) });
        save();
        continue;
      }
      const busy = jobs().filter((x) => x.status === 'working').length + starting.size;
      if (busy < AT_ONCE) await start(job);
      continue;
    }
    // A new reply from you.
    if (job.answeredAt && job.answer && job.answeredAt !== j.seenAnswerAt) {
      j.seenAnswerAt = job.answeredAt;
      save();
      await relay(j, clip(job.answer, 8000)).catch((e) => console.error('  Task inbox: reply not passed on:', e?.message ?? e));
      continue;
    }
    // A step that ended while nobody heard (Forkspace was restarting): settle it now.
    const tip = j.rootId ? tipOf(j.rootId) : undefined;
    if (j.status === 'working' && tip && !ops.isRunning(tip.id) && tip.status !== 'running' && tip.status !== 'waiting' && Date.now() - tip.createdAt > 60_000) ended(j, tip);
    if (j.rootId && !getTurn(j.rootId)) {
      // Its thread was deleted here.
      j.status = 'failed';
      save();
      await report(j.id, { status: 'failed', note: 'Its chat was deleted in Forkspace' });
    }
  }
}

let timer: NodeJS.Timeout | null = null;
let ticking = false;
export function startInbox() {
  loadInbox();
  if (timer) return;
  const run = () => {
    if (ticking || !cfg) return;
    ticking = true;
    void tick()
      .catch((err) => console.error('[forkspace] task inbox', err?.message ?? err))
      .finally(() => (ticking = false));
  };
  timer = setInterval(run, TICK);
  timer.unref();
  run();
}

/** For the checks: load the saved settings again. */
export const _reload = () => ((cfg = null), loadInbox());
