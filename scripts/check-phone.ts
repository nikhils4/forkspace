// Proves what a phone is told is true: npm run check:phone
// A pretend phone talks to server/remote.ts through the real relay, with a throwaway ~/.forkspace.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-phone-'));
process.env.FORKSPACE_HOME = HOME;
const freePort = () => new Promise<number>((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, f: () => T | undefined | false, ms = 9000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) { const v = f(); if (v) return v; }
  throw new Error(`Timed out: ${what}`);
}

// The real relay, and a door in front of it for the Mac: it notes the pushes, and can be shut.
const relayPort = await freePort();
const doorPort = await freePort();
const relay = spawn(process.execPath, [path.join(import.meta.dirname, '../relay/relay.mjs')], { env: { ...process.env, PORT: String(relayPort) }, stdio: 'ignore' });
const pushes: any[] = [];
let shut = false;
const through = new Set<WebSocket>();
const door = new WebSocketServer({ port: doorPort, host: '127.0.0.1' });
door.on('connection', (c, req) => {
  if (shut) return c.terminate();
  through.add(c);
  const up = new WebSocket(`ws://127.0.0.1:${relayPort}${req.url}`);
  const early: string[] = [];
  c.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.t === 'push') pushes.push(m);
    up.readyState === 1 ? up.send(String(d)) : early.push(String(d));
  });
  up.on('open', () => early.splice(0).forEach((d) => up.send(d)));
  up.on('message', (d) => c.readyState === 1 && c.send(String(d)));
  up.on('error', () => c.terminate());
  up.on('close', () => c.terminate());
  c.on('close', () => (through.delete(c), up.terminate()));
});
const closeDoor = () => { shut = true; for (const c of through) c.terminate(); };
await wait(400);

const { state } = await import('../server/store.ts');
const remote = await import('../server/remote.ts');
const { editsFrom, mergeTodos, todoKey } = await import('../server/todomerge.ts');
const { fitDiff, trimItems } = await import('../server/phonefit.ts');

// ---- the pretend Mac ----
const now = Date.now();
const turn = (id: string, branchId: string, parentId: string | null, more: any = {}) => ({ kind: 'turn', id, boardId: 'b', branchId, parentId, prompt: `do ${id}`, events: [{ t: 'text', text: `said ${id}` }], status: 'done', position: { x: 0, y: 0 }, createdAt: now - 60_000 + state.nodes.length, sessionId: 's', ...more });
state.boards.push({ id: 'b', name: 'Shop', cwd: HOME, links: [], isolation: 'folder', permissionMode: 'default' } as any);
state.todos = ['a', 'b', 'c'].map((id) => ({ id, text: `todo ${id}`, at: 1, status: 'todo' })) as any;
state.boards[0].todos = state.todos;
for (const [id, purpose, head] of [['main', undefined, 'r'], ['l11', 'PR #11', 'p11'], ['l12', 'PR #12', 'p12']] as const) state.branches.push({ id, boardId: 'b', cwd: HOME, purpose, headNodeId: head } as any);
const ask = (requestId: string, command: string) => ({ requestId, toolName: 'Bash', input: { command }, canAlways: true });
state.nodes.push(turn('r', 'main', null, { title: 'Agent' }) as any, turn('p11', 'l11', 'r', { forPr: 11 }) as any, turn('p12', 'l12', 'r', { forPr: 12 }) as any);
const node = (id: string) => state.nodes.find((n) => n.id === id) as any;
for (let i = 0; i < 70; i++) state.nodes.push(turn(`old${i}`, `o${i}`, null, { completed: true, title: i === 3 ? 'Ancient payment bug' : `Old ${i}`, createdAt: 1000 + i }) as any);

const did: any[] = [];
let bigDiff = '';
const hear = (m: any) => remote.phoneHear(m, () => {});
remote.setPhoneHandler(async (msg: any) => {
  did.push(msg);
  if (msg.type === 'send' && msg.prompt === 'refuse') throw new Error('No room.');
  if (msg.type === 'send') return { id: 'r', sent: true };
  if (msg.type === 'diff') return bigDiff;
  if (msg.type === 'clockAdd') return { id: 'c1', ...msg.clock, at: msg.clock.at ?? Date.now() + msg.clock.len };
  if (msg.type === 'mentionFiles') return { paths: Array.from({ length: 20 }, (_, i) => `src/f${i}.ts`) };
  if (msg.type === 'weatherGet') return { place: 'Here', units: 'c', temp: 4, feels: 1, high: 6, low: -2, code: 71, isDay: true, sunrise: 0, sunset: 0, at: Date.now() };
  if (msg.type === 'updateBoard' && msg.patch.todoEdits) {
    state.todos = mergeTodos(state.todos!, msg.patch.todoEdits);
    for (const b of state.boards) b.todos = state.todos;
    hear({ type: 'board', board: state.boards[0] });
  }
});

// ---- the pretend phone ----
const b64 = (b: Buffer) => b.toString('base64url');
const hkdf = (ikm: Buffer, salt: Buffer, info: string) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), 32));
const seal = (key: Buffer, body: unknown) => { const n = crypto.randomBytes(12); const c = crypto.createCipheriv('chacha20-poly1305', key, n, { authTagLength: 16 }); return { n: b64(n), c: b64(Buffer.concat([c.update(JSON.stringify(body)), c.final(), c.getAuthTag()])) }; };
const unseal = (key: Buffer, n: string, c: string) => { const box = Buffer.from(c, 'base64url'); const d = crypto.createDecipheriv('chacha20-poly1305', key, Buffer.from(n, 'base64url'), { authTagLength: 16 }); d.setAuthTag(box.subarray(-16)); return JSON.parse(Buffer.concat([d.update(box.subarray(0, -16)), d.final()]).toString()); };
await remote.phoneAction({ action: 'relay', relay: `ws://127.0.0.1:${doorPort}` });
await remote.phoneAction({ action: 'on' });
await until('the Mac reaches the relay', () => remote.phoneStatus().connected);
const link = new URL((await remote.phoneAction({ action: 'pair' })).pairing!.link.replace('forkspace://', 'http://x/')).searchParams;
const mine = crypto.generateKeyPairSync('x25519');
const pk = (mine.publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32);
const ikm = crypto.diffieHellman({ privateKey: mine.privateKey, publicKey: crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), Buffer.from(link.get('k')!, 'base64url')]), format: 'der', type: 'spki' }) });
const room = link.get('room')!;
const out = hkdf(ikm, Buffer.from(room), 'forkspace link v1 p2m');
const inn = hkdf(ikm, Buffer.from(room), 'forkspace link v1 m2p');
const dev = b64(crypto.createHash('sha256').update(pk).digest()).slice(0, 16);

class Phone {
  ws!: WebSocket;
  got: any[] = [];
  macOn = false;
  async open() {
    this.ws = new WebSocket(`ws://127.0.0.1:${relayPort}/phone?room=${room}`);
    this.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.t === 'mac') this.macOn = m.on; else if (m.n) this.got.push(unseal(inn, m.n, m.c)); });
    await until('the phone sees the Mac', () => this.macOn);
    return this;
  }
  post(body: any, id = crypto.randomUUID()) { this.ws.send(JSON.stringify({ v: 1, dev, ...seal(out, { ...body, id, at: Date.now() }) })); return id; }
  reply(id: string) { return until(`an answer to ${id}`, () => this.got.find((m) => m.op === 'ack' && m.re === id)); }
  do(body: any) { return this.reply(this.post(body)); }
  async close() { this.ws.close(); await wait(250); }
}
let phone = await new Phone().open();
phone.ws.send(JSON.stringify({ v: 1, pair: b64(pk), ...seal(hkdf(ikm, Buffer.from(link.get('p')!, 'base64url'), 'forkspace pair v1'), { name: 'Test' }) }));
await until('paired', () => phone.got.find((m) => m.op === 'paired'));

let n = 0;
const ok = (what: string) => console.log(`  ok ${++n}. ${what}`);
const hello = { op: 'hello', apns: 'ab'.repeat(32), name: 'Test' };
try {
  // ---- history ----
  const snap = (await phone.do(hello)).data;
  assert.deepEqual([snap.history.length, snap.historyMore], [60, 10]);
  assert.ok(snap.can.includes('line') && snap.can.includes('todos'));
  const found = (await phone.do({ op: 'history', q: 'payment' })).data;
  assert.equal(found.agents[0].title, 'Ancient payment bug');
  assert.equal((await phone.do({ op: 'history', count: 120 })).data.agents.length, 70);
  ok('History says how much it left out, and older agents can be loaded and searched');

  // ---- approvals by chat ----
  Object.assign(node('p11'), { status: 'waiting', pending: ask('q11', 'push eleven') });
  Object.assign(node('p12'), { status: 'waiting', pending: ask('q12', 'push twelve') });
  let d = (await phone.do({ op: 'watch', agent: 'r', branch: 'l12', elsewhere: true })).data;
  assert.equal(d.pending.what, 'push twelve');
  assert.equal(d.busy, true);
  d = (await phone.do({ op: 'watch', agent: 'r', branch: 'main', elsewhere: true })).data;
  assert.equal(d.pending, null);
  assert.deepEqual(d.pendingElsewhere, { branch: 'l11', label: 'PR #11' });
  assert.equal(d.busy, false);
  d = (await phone.do({ op: 'watch', agent: 'r', branch: 'main' })).data;
  assert.equal(d.pending.requestId, 'q11');
  assert.match(d.pending.does, /another chat of this agent: PR #11/);
  assert.equal(d.pendingElsewhere, undefined);
  assert.deepEqual(d.agent.ask.label, 'PR #11');
  ok('A chat shows its own question, names the other one, and older phones are told where it is from');

  // ---- the chat a command was written in ----
  await phone.do({ op: 'unwatch' });
  const sentTo = () => did.filter((m) => m.type === 'send').at(-1).parentId;
  await phone.do({ op: 'send', agent: 'r', branch: 'l12', text: 'yes' });
  assert.equal(sentTo(), 'p12');
  await phone.do({ op: 'send', agent: 'r', text: 'hi' });
  assert.equal(sentTo(), 'r');
  await phone.do({ op: 'watch', agent: 'r', branch: 'l11' });
  await phone.do({ op: 'send', agent: 'r', text: 'older phone' });
  assert.equal(sentTo(), 'p11');
  assert.match((await phone.do({ op: 'send', agent: 'r', branch: 'nope', text: 'x' })).error, /chat is gone/);
  assert.equal((await phone.do({ op: 'stop', agent: 'r', branch: 'main' })).note, 'Nothing is running in this chat.');
  assert.equal((await phone.do({ op: 'stop', agent: 'r', branch: 'l12' })).note, 'Stopped.');
  assert.equal((await phone.do({ op: 'stop', agent: 'r', branch: 'main', all: true })).note, 'Stopped.');
  ok('A command goes to the chat it names, also when no page is open, and Stop keeps to it');

  // ---- too long ----
  const long = await phone.do({ op: 'send', agent: 'r', text: 'x'.repeat(100_001) });
  assert.ok(!long.ok && /too long/.test(long.error));
  await phone.do({ op: 'send', agent: 'r', text: 'y'.repeat(60_000) });
  assert.equal(did.at(-1).prompt.length, 60_000);
  ok('A long message arrives whole or is refused, never cut');

  // ---- same id twice, also after a refusal ----
  const before = did.length;
  const id = phone.post({ op: 'send', agent: 'r', text: 'once' });
  await phone.reply(id);
  await phone.close();
  phone = await new Phone().open();
  phone.post({ op: 'send', agent: 'r', text: 'once' }, id);
  await phone.reply(id);
  assert.equal(did.length, before + 1);
  const refused = phone.post({ op: 'send', agent: 'r', text: 'refuse' });
  await phone.reply(refused);
  const kept = JSON.parse(fs.readFileSync(path.join(HOME, 'phone-ran.json'), 'utf8')).find((x: any) => x[0] === refused);
  assert.equal(kept[3], 'No room.');
  ok('A command sent again runs once, and a refused one stays refused after a restart');

  // ---- to-dos ----
  await phone.do(hello);
  await wait(1600);
  const whole = (ids: string[], done: string[] = []) => ids.map((x) => ({ id: x, text: `todo ${x}`, status: done.includes(x) ? 'done' : 'todo', at: 1 }));
  const list = () => state.todos!.map((t) => `${t.id}${t.status === 'done' ? '+' : ''}`).join(' ');
  // An older phone, up to date: its whole list works as it always did, deletes too.
  await phone.do({ op: 'project', project: 'b', patch: { todos: whole(['n', 'a', 'b'], ['a']) } });
  assert.equal(list(), 'n a+ b');
  await wait(400);
  // Offline for a while: the Mac adds one, the phone ticks another and sends its old list on the way back.
  await phone.close();
  state.todos!.unshift({ id: 'mac', text: 'added on the Mac', at: 2, status: 'todo' } as any);
  phone = await new Phone().open();
  phone.post(hello);
  const stale = () => phone.post({ op: 'project', project: 'b', patch: { todos: whole(['n', 'a', 'b'], ['a', 'b']) } });
  await phone.reply(stale());
  assert.equal(list(), 'mac n a+ b+');
  await phone.close();
  // The same again: by now the Mac has sent 'mac', but that old list was still made without it.
  phone = await new Phone().open();
  phone.post(hello);
  await phone.reply(stale());
  assert.equal(list(), 'mac n a+ b+');
  // A newer phone sends what it changed.
  await phone.do({ op: 'project', project: 'b', patch: { todoEdits: { set: [{ id: 'z', text: 'new', status: 'todo', at: 3 }], del: ['n'], order: ['z', 'a', 'b'] } } });
  assert.equal(list(), 'mac z a+ b+');
  ok('To-dos the phone has not seen survive, whatever it sends and when');

  // ---- notifications ----
  await phone.close();
  const note = (i: string, k: 'waiting' | 'finished' = 'waiting') => remote.phoneNotify(node(i), k);
  const count = async (want: number) => { await wait(120); assert.equal(pushes.length, want); };
  pushes.length = 0;
  note('p11'); await count(1);
  note('p11'); await count(1); // the same question
  note('p12'); await count(2); // another chat of the same agent, at once
  node('p11').pending = ask('q11b', 'again'); note('p11'); await count(3); // the next question, seconds later
  Object.assign(node('r'), { status: 'done' });
  note('r', 'finished'); note('r', 'finished'); await count(4);
  ok('Every question gets its own notification, once');
  closeDoor();
  await until('the Mac notices', () => !remote.phoneStatus().connected);
  node('p11').pending = ask('q11c', 'while away'); note('p11');
  node('p12').pending = ask('q12c', 'answered meanwhile'); note('p12');
  node('p12').pending = undefined;
  await count(4);
  shut = false;
  await until('the missed notification', () => pushes.length > 4, 20_000);
  await count(5);
  const [pn, pc] = pushes.at(-1).d.split('.');
  assert.match(unseal(inn, pn, pc).body, /while away/);
  ok('One missed while the relay was away goes when it is back, unless it was answered');

  // ---- long steps ----
  phone = await new Phone().open();
  const r = node('r');
  r.events = [{ t: 'text', text: 'the very first words' }, { t: 'tool', id: 't', name: 'Read', input: { file_path: 'x' }, result: 'y' }, { t: 'you', text: 'typed midway' }, ...Array.from({ length: 300 }, (_, i) => ({ t: 'tool', id: `t${i}`, name: 'Bash', input: { command: `echo ${i}` }, result: 'ok' })), { t: 'text', text: 'the end' }];
  let s = (await phone.do({ op: 'watch', agent: 'r', branch: 'main', elsewhere: true })).data.steps.at(-1);
  assert.deepEqual([s.items.length, s.hidden, s.items[0].text, s.items[1].text, s.items.at(-1).text], [150, 154, 'the very first words', 'typed midway', 'the end']);
  r.events = [{ t: 'text', text: `${'a'.repeat(60_000)}THE ANSWER` }];
  s = (await phone.do({ op: 'watch', agent: 'r', branch: 'main', elsewhere: true })).data.steps.at(-1);
  assert.ok(s.items[0].text.endsWith('THE ANSWER') && /characters left out here/.test(s.items[0].text));
  r.events = Array.from({ length: 400 }, (_, i) => [{ t: 'text', text: 'w'.repeat(3000) + i }, { t: 'tool', id: `t${i}`, name: 'Bash', input: { command: 'x' }, result: 'z'.repeat(2000) }]).flat();
  const page = (await phone.do({ op: 'watch', agent: 'r', branch: 'main', elsewhere: true })).data;
  assert.ok(JSON.stringify(page).length < 360_000);
  assert.equal(page.steps.at(-1).items.length + page.steps.at(-1).hidden, 800);
  ok('A long step keeps what was said, says how much it left out, and fits');

  // ---- big diffs ----
  const file = (name: string, lines: number) => `diff --git a/${name} b/${name}\nindex 1..2 100644\n--- a/${name}\n+++ b/${name}\n@@ -1,1 +1,${lines} @@\n${'+some line of code here\n'.repeat(lines)}`;
  bigDiff = file('a.lock', 40_000) + file('src/b.ts', 10) + file('z.ts', 3);
  const got = (await phone.do({ op: 'diff', agent: 'r', branch: 'main' })).data;
  assert.equal(got.diff.match(/^diff --git /gm).length, 3);
  assert.ok(got.cut && got.diff.length < 401_000 && got.diff.endsWith(file('z.ts', 3)));
  assert.deepEqual(got.cutFiles, [{ path: 'a.lock', add: 40_000, del: 0 }]);
  bigDiff = file('only.ts', 5);
  assert.deepEqual((await phone.do({ op: 'diff', agent: 'r', branch: 'main' })).data, { diff: bigDiff });
  const many = fitDiff(Array.from({ length: 9000 }, (_, i) => file(`f${i}.ts`, 4)).join(''), 400_000);
  assert.ok(many.diff.length < 650_000 && many.moreFiles! > 0);
  assert.equal(many.diff.match(/^diff --git /gm)!.length + many.moreFiles!, 9000);
  ok('A big diff lists every file with its real counts, and says which are cut');

  // ---- plan first ----
  state.boards[0].planFirst = true;
  state.boards[0].runScripts = [{ name: 'Test', cmd: 'npm test' }, { name: ' ', cmd: 'x' }];
  let sn = (await phone.do({ ...hello, hear: ['live', 'ring'] })).data;
  assert.ok(['plan', 'review', 'clocks', 'mentions'].every((c) => sn.can.includes(c)));
  assert.deepEqual([sn.projects[0].planFirst, sn.projects[0].runScripts], [true, [{ name: 'Test', cmd: 'npm test' }]]);
  r.events = [{ t: 'text', text: 'the plan' }];
  Object.assign(r, { status: 'done', plan: 'plan' });
  for (const b of state.branches) if (b.id === 'main') b.headNodeId = 'r';
  d = (await phone.do({ op: 'watch', agent: 'r', branch: 'main', elsewhere: true })).data;
  assert.deepEqual([d.steps.at(-1).plan, d.steps.at(-1).buildable, d.canPlan], ['plan', true, true]);
  await phone.do({ op: 'send', agent: 'r', branch: 'main', text: 'smaller', plan: 'plan' });
  assert.equal(did.at(-1).plan, 'plan');
  await phone.do({ op: 'build', agent: 'r', branch: 'main' });
  assert.deepEqual([did.at(-1).plan, did.at(-1).prompt, did.at(-1).parentId], ['build', 'Build it.', 'r']);
  await phone.do({ op: 'send', agent: 'r', branch: 'main', text: 'plain' });
  assert.equal(did.at(-1).plan, undefined);
  r.plan = undefined;
  assert.match((await phone.do({ op: 'build', agent: 'r', branch: 'main' })).error, /no longer the latest/);
  ok('Plan reaches the Mac only when asked, and Build it only builds the latest plan');

  // ---- the review, live output, timers ----
  const main = state.branches.find((b) => b.id === 'main')!;
  main.review = { stage: 'checking', nodeId: 'r', rounds: 0, at: Date.now(), trail: { files: ['a.ts'], stage: 'Reading', looks: [{ who: 'logic', tool: 'Read', what: 'a.ts', at: Date.now() }], lookCount: 1 } };
  d = (await phone.do({ op: 'watch', agent: 'r', branch: 'main', elsewhere: true })).data;
  assert.deepEqual([d.review.step, d.review.stage, d.review.trail.files, d.review.later], ['r', 'checking', ['a.ts'], undefined]);
  await phone.do({ op: 'review', agent: 'r', branch: 'main', action: 'skip' });
  assert.deepEqual(did.at(-1), { type: 'reviewAction', branchId: 'main', action: 'skip' });
  Object.assign(r, { status: 'running', events: [{ t: 'tool', id: 'cmd1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }] });
  d = (await phone.do({ op: 'watch', agent: 'r', branch: 'main', elsewhere: true })).data;
  assert.equal(d.steps.at(-1).items[0].desc, 'Run the tests');
  phone.got.length = 0;
  for (let i = 0; i < 5; i++) hear({ type: 'liveOut', nodeId: 'r', toolId: 'cmd1', tail: `line ${i}` });
  await wait(1300);
  const lives = phone.got.filter((m) => m.op === 'live');
  assert.deepEqual(lives.map((m) => m.tail), ['line 0', 'line 4']);
  hear({ type: 'liveOut', nodeId: 'r', toolId: 'cmd1', tail: null });
  await until('the end of the output', () => phone.got.find((m) => m.op === 'live' && m.tail === null));
  // An older app says hello without hear: it gets no live output it can't show.
  await phone.do({ ...hello });
  phone.got.length = 0;
  hear({ type: 'liveOut', nodeId: 'r', toolId: 'cmd1', tail: 'old app' });
  await wait(1300);
  assert.equal(phone.got.filter((m) => m.op === 'live').length, 0);
  await phone.do({ ...hello, hear: ['live', 'ring'] });
  assert.deepEqual((await phone.do({ op: 'mentions', agent: 'r', q: 'f' })).data.paths.length, 8);
  const set = await phone.do({ op: 'clockAdd', clock: { kind: 'timer', len: 600_000, label: 'tea' } });
  assert.deepEqual([set.ok, did.at(-1).clock], [true, { kind: 'timer', len: 600_000, label: 'tea' }]);
  assert.equal((await phone.do({ op: 'weatherGet' })).data.now.label, 'Snow');
  hear({ type: 'ring', clock: { id: 'c1', kind: 'timer', label: 'tea', at: Date.now(), len: 600_000, rang: Date.now() } });
  assert.equal((await until('the ring', () => phone.got.find((m) => m.op === 'ring'))).title, 'tea · timer');
  await phone.close();
  pushes.length = 0;
  hear({ type: 'ring', clock: { id: 'c2', kind: 'alarm', label: '', at: Date.now(), rang: Date.now() } });
  await until('a timer notification', () => pushes.length === 1);
  const [rn, rc] = pushes[0].d.split('.');
  assert.deepEqual([unseal(inn, rn, rc).agent, pushes[0].thread], ['', 'clocks']);
  ok('The review, live output, @ files and timers reach the phones that know them');

  // ---- the merge and the trim on their own ----
  const t = (x: string, text = x) => ({ id: x, text, at: 1, status: 'todo' }) as any;
  const base = new Map(['a', 'b', 'c'].map((x) => [x, todoKey(t(x))]));
  const merged = (mac: any[], phoneList: any[]) => mergeTodos(mac, editsFrom(phoneList, base)).map((x) => x.text).join(' ');
  assert.equal(merged([t('a', 'A!'), t('b'), t('c')], [t('a'), t('b', 'B!'), t('c')]), 'A! B! c');
  assert.equal(merged([t('a'), t('c')], [t('a'), t('b'), t('c')]), 'a c'); // deleted on the Mac stays deleted
  assert.equal(merged([t('x'), t('a'), t('b'), t('c')], [t('c'), t('a'), t('b')]), 'x c a b');
  assert.equal(merged([t('a'), t('b'), t('c')], [t('a'), t('n1'), t('n2'), t('b'), t('c')]), 'a n1 n2 b c');
  assert.throws(() => mergeTodos(Array.from({ length: 500 }, (_, i) => t(`f${i}`)), { set: [t('one more')] }), /full/);
  assert.deepEqual(trimItems([{ k: 'said' }, { k: 'tool' }, { k: 'you' }], 1), { items: [{ k: 'said' }, { k: 'you' }], hidden: 1 });
  ok('Merging keeps both sides, deletes, moves and places new ones');
  console.log(`\n  All ${n} pass.`);
} catch (err) {
  process.exitCode = 1;
  console.error(err);
} finally {
  relay.kill();
  for (const c of through) c.terminate();
  door.close();
  fs.rmSync(HOME, { recursive: true, force: true });
  process.exit();
}
