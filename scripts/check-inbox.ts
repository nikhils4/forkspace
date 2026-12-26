// Checks the task inbox: to-dos from an outside to-do app picked up once each, in the right project,
// replies passed on to the agent, a job taken back stops its agent, and nothing is lost over a restart.
// The inbox is faked; no agent really runs.
//   Run: npm run check:inbox
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-inbox-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
fs.mkdirSync(process.env.FORKSPACE_HOME, { recursive: true });
const { state, saveNow } = await import('../server/store.ts');
await import('../server/threads.ts'); // the server's own load order
const inbox = await import('../server/inbox.ts');
const { ops, tick, setInbox, inboxStep, boardFor, inboxState } = inbox;

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;
const now = Date.now();
const proj = path.join(tmp, 'shop');
const goProj = path.join(tmp, 'fast');
fs.mkdirSync(proj);
fs.mkdirSync(goProj);
state.boards.push(
  { id: 'p1', name: 'shop', cwd: proj, permissionMode: 'default', createdAt: now, links: [] } as any,
  { id: 'p2', name: 'blog', cwd: path.join(tmp, 'blog'), permissionMode: 'auto', createdAt: now, links: [] } as any,
  { id: 'pg', name: 'fast', cwd: goProj, permissionMode: 'go', createdAt: now, links: [] } as any,
  { id: 'h', name: 'Home', home: true, cwd: os.homedir(), permissionMode: 'auto', createdAt: now, links: [] } as any,
);

// ---- the fake inbox ----
const URL_ = 'https://inbox.test/api/hub/jobs';
let listed: any[] = [];
const posts: { id: string; body: any }[] = [];
const gone = new Set<string>();
let auth = '';
let machineSeen = '';
const taken = new Set<string>();
ops.fetch = (async (u: string, init?: RequestInit) => {
  auth = String((init?.headers as any)?.authorization ?? '');
  machineSeen = String((init?.headers as any)?.['x-forkspace-machine'] ?? '');
  if (u === URL_ && (!init?.method || init.method === 'GET')) return new Response(JSON.stringify({ jobs: listed }), { status: 200 });
  const id = decodeURIComponent(u.slice(URL_.length + 1));
  if (init?.method === 'POST') {
    if (gone.has(id)) return new Response('{}', { status: 404 });
    if (taken.has(id)) return new Response('{}', { status: 409 });
    posts.push({ id, body: JSON.parse(String(init.body)) });
    return new Response('{}', { status: 200 });
  }
  return new Response('{}', { status: 404 });
}) as any;

// ---- fake agents ----
const started: { boardId: string; parentId: string | null; prompt: string; id: string }[] = [];
const running = new Set<string>();
const said: { id: string; text: string }[] = [];
const answered: { id: string; decision: string; message?: string }[] = [];
const stopped: string[] = [];
let k = 0;
ops.startTurn = (async (boardId: string, parentId: string | null, prompt: string) => {
  await new Promise((r) => setTimeout(r, 5)); // like the real one, it awaits before the step exists
  const id = `t${++k}`;
  state.nodes.push({ kind: 'turn', id, boardId, parentId, branchId: 'b', prompt, events: [], status: 'running', position: { x: 0, y: 0 }, createdAt: Date.now() + k } as any);
  running.add(id);
  started.push({ boardId, parentId, prompt, id });
  return state.nodes.at(-1);
}) as any;
ops.isRunning = (id: string) => running.has(id);
ops.sayTo = ((node: any, text: string) => (said.push({ id: node.id, text }), true)) as any;
ops.queueMessage = (() => {}) as any;
ops.answer = ((id: string, _r: string, decision: string, _a?: any, message?: string) => answered.push({ id, decision, message })) as any;
ops.stop = ((id: string) => (stopped.push(id), running.delete(id))) as any;
const finish = (id: string, text: string, status = 'done') => {
  const node = state.nodes.find((x) => x.id === id) as any;
  node.status = status;
  node.events.push({ t: 'text', text });
  running.delete(id);
  inboxStep(node, 'finished');
};
const settle = () => new Promise((r) => setTimeout(r, 20));
const job = (id: string, more: any = {}) => ({ id, title: `Job ${id}`, notes: null, ask: null, due: null, project: null, status: 'queued', question: null, answer: null, answeredAt: null, thread: null, ...more });

// ---- settings ----
await tick();
assert.equal(started.length, 0);
ok('off until connected: nothing is asked or started');
await assert.rejects(setInbox('http://inbox.test/api/hub/jobs', 'tok'), /https/);
await assert.rejects(setInbox('nope', 'tok'), /web address/);
await setInbox(URL_, 'secret-token-1234');
const file = path.join(process.env.FORKSPACE_HOME, 'inbox.json');
assert.equal(fs.statSync(file).mode & 0o777, 0o600);
assert.equal(auth, 'Bearer secret-token-1234');
assert.equal(inboxState().end, '1234');
assert.ok(!JSON.stringify(inboxState()).includes('secret-token'));
ok('connect: checks the inbox, keeps the token private (0600, never shown whole), https only');

// ---- board matching ----
assert.equal(boardFor(job('a', { project: { folder: proj } }) as any)!.board.id, 'p1');
assert.equal(boardFor(job('a', { project: { folder: '~/nowhere-xyz', forkspaceId: 'p2' } }) as any)!.board.id, 'p2');
assert.equal(boardFor(job('a', { project: null }) as any)!.board.id, 'h');
const go = boardFor(job('a', { project: { folder: goProj } }) as any)!;
assert.equal(go.board.id, 'h');
assert.equal(go.folder, goProj);
ok('runs in the project with that folder, else the one it names, else Home; a no-approval project runs from Home');

// ---- pick up once ----
listed = [job('j1', { title: 'Reply to the shop', project: { name: 'Shop', folder: proj }, ask: 'keep it short' })];
await Promise.all([tick(), tick()]);
await tick();
await settle();
assert.equal(started.length, 1);
const first = started[0];
assert.equal(first.boardId, 'p1');
assert.equal(first.parentId, null);
assert.match(first.prompt, /Reply to the shop/);
assert.match(first.prompt, /keep it short/);
assert.match(first.prompt, /Draft and research only/);
assert.match(first.prompt, /NEEDS YOU:/);
assert.match(first.prompt, /never the default branch/);
const w = posts.find((p) => p.id === 'j1' && p.body.status === 'working');
assert.ok(w);
assert.equal(w!.body.thread, first.id);
ok('a queued to-do starts one thread with the rules, even when asked twice at once; the inbox hears "working" with the thread');

// ---- turn ends ----
listed = [job('j1', { status: 'working', thread: first.id })];
finish(first.id, 'Drafted the reply below.\n\nNEEDS YOU: OK to send it to the shop?');
await settle();
const nu = posts.findLast((p) => p.id === 'j1')!;
assert.equal(nu.body.status, 'needs_you');
assert.match(nu.body.question, /OK to send it/);
ok('an answer ending "NEEDS YOU:" goes to the inbox as needs_you with the question');

// ---- a reply from the inbox ----
listed = [job('j1', { status: 'needs_you', thread: first.id, answer: 'yes send', answeredAt: '2026-12-20T10:00:00Z' })];
// Discarded in Forkspace meanwhile: the reply makes it work again, so it's back in the sidebar.
const firstNode = state.nodes.find((x) => x.id === first.id) as any;
firstNode.completed = true;
firstNode.discarded = Date.now();
await tick();
await settle();
assert.equal(firstNode.completed, false);
assert.equal(firstNode.discarded, undefined);
assert.equal(started.length, 2);
assert.equal(started[1].parentId, first.id);
assert.match(started[1].prompt, /yes send/);
assert.equal(posts.findLast((p) => p.id === 'j1')!.body.status, 'working');
await tick();
await settle();
assert.equal(started.length, 2);
ok('a new reply carries on the same thread, once, and reopens it if it was done or discarded; the inbox hears "working" again');

// a reply while it works goes straight in
listed = [job('j1', { status: 'working', thread: first.id, answer: 'also cc me', answeredAt: '2026-12-20T10:05:00Z' })];
await tick();
assert.deepEqual(said.at(-1), { id: started[1].id, text: 'My reply from my to-do app: also cc me' });
ok('a reply while the agent works is handed to it straight away');

// ---- done ----
finish(started[1].id, 'Sent? No: drafted only. Draft saved at https://mail.test/d/1 for you.');
await settle();
const done = posts.findLast((p) => p.id === 'j1')!;
assert.equal(done.body.status, 'done');
assert.deepEqual(done.body.links, ['https://mail.test/d/1']);
ok('a finished answer goes back as done, with its links');
listed = [];
await tick();
assert.equal((state.inboxJobs ?? []).length, 0);
ok('a job gone from the inbox is forgotten');

// ---- waiting on a permission ----
listed = [job('j2')];
await tick();
await settle();
const t2 = started.at(-1)!;
assert.equal(t2.boardId, 'h');
const node2 = state.nodes.find((x) => x.id === t2.id) as any;
node2.status = 'waiting';
node2.pending = { requestId: 'r1', toolName: 'Bash', input: { command: 'git push origin feature' }, canAlways: false };
inboxStep(node2, 'waiting');
await settle();
const ask = posts.findLast((p) => p.id === 'j2')!;
assert.equal(ask.body.status, 'needs_you');
assert.match(ask.body.question, /Allow Bash: git push origin feature/);
listed = [job('j2', { status: 'needs_you', thread: t2.id, answer: 'yes', answeredAt: '2026-12-20T11:00:00Z' })];
await tick();
assert.deepEqual(answered.at(-1), { id: t2.id, decision: 'allow', message: undefined });
listed = [job('j2', { status: 'needs_you', thread: t2.id, answer: 'no, open a PR instead', answeredAt: '2026-12-20T11:01:00Z' })];
await tick();
assert.equal(answered.at(-1)!.decision, 'deny');
assert.match(answered.at(-1)!.message!, /open a PR instead/);
ok('a step waiting to be allowed is needs_you; "yes" allows it, anything else says no with the words');

// ---- taken back ----
gone.add('j2');
inboxStep(node2, 'waiting');
await settle();
assert.ok(stopped.includes(t2.id));
assert.equal((state.inboxJobs ?? []).some((j) => j.id === 'j2'), false);
ok('a 404 from the inbox (taken back) stops the agent and forgets the job');

listed = [job('j3')];
await tick();
await settle();
const t3 = started.at(-1)!;
listed = [];
await tick();
assert.ok(stopped.includes(t3.id));
ok('a working job that leaves the inbox list is stopped too');

// ---- restart ----
listed = [job('j4', { project: { folder: proj } })];
await tick();
await settle();
const t4 = started.at(-1)!;
saveNow();
const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const { state } = await import(${JSON.stringify(path.resolve('server/store.ts'))}); console.log(JSON.stringify(state.inboxJobs));`], { env: { ...process.env } }).toString();
const kept = JSON.parse(out.trim().split('\n').at(-1)!);
assert.equal(kept.length, 1);
assert.equal(kept[0].id, 'j4');
assert.equal(kept[0].rootId, t4.id);
ok('jobs and their threads are saved with Forkspace, so a restart keeps them');

// lost track (state from before) but the inbox remembers the thread: picked up again, not started twice
const before = started.length;
state.inboxJobs = [];
listed = [job('j4', { status: 'working', thread: t4.id })];
await tick();
await settle();
assert.equal(started.length, before);
assert.equal(state.inboxJobs!.find((j) => j.id === 'j4')!.rootId, t4.id);
ok('a thread the inbox remembers is picked up again, never started a second time');

// a step that ended while nobody heard (restart) settles on the next check
const n4 = state.nodes.find((x) => x.id === t4.id) as any;
n4.status = 'done';
n4.events.push({ t: 'text', text: 'All done.' });
n4.createdAt = Date.now() - 120_000;
running.delete(t4.id);
await tick();
await settle();
assert.equal(posts.findLast((p) => p.id === 'j4')!.body.status, 'done');
ok('a step that finished during a restart is reported on the next check');

// every call says which Forkspace it is, the same id each time and kept with the settings
assert.match(machineSeen, /^[A-Za-z0-9_-]{16}$/);
const saved = JSON.parse(fs.readFileSync(path.join(process.env.FORKSPACE_HOME!, 'inbox.json'), 'utf8'));
assert.equal(saved.machine, machineSeen);
inbox._reload();
await tick();
assert.equal(machineSeen, saved.machine);
ok('each call names this Forkspace with one id that survives a restart');

// another computer took it first: the inbox answers 409, this agent stops and lets it go
listed = [job('j9')];
state.inboxJobs = [];
await tick();
await settle();
const t9 = started.at(-1)!;
assert.ok(state.inboxJobs!.some((j) => j.id === 'j9'));
taken.add('j9');
finish(t9.id, 'Working on it');
await settle();
assert.ok(!state.inboxJobs!.some((j) => j.id === 'j9'));
taken.clear();
ok('a job another computer has (409) is let go here');

// at most three at once
listed = ['a', 'b', 'c', 'd', 'e'].map((x) => job(`m${x}`));
state.inboxJobs = [];
const b5 = started.length;
await tick();
await settle();
assert.equal(started.length - b5, 3);
ok('three jobs work at once; more wait in the inbox');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
