// Checks that what happened around a chat reaches its agent once: side questions and their answers,
// commands you ran, review findings left to you, your note on the task, and the main chat moving on
// for a pull request's own chat.   Run: npm run check:context
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-check-context-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
fs.mkdirSync(process.env.FORKSPACE_HOME, { recursive: true });
const { state } = await import('../server/store.ts');
const { aroundNote, asidesNote, memoText } = await import('../server/context.ts');
const { startRun } = await import('../server/runs.ts');
const { mainNote } = await import('../server/prline.ts');
const { whatChanged } = await import('../server/runner.ts');

let now = Date.now() - 100_000;
const turn = (id: string, parentId: string | null, o: any = {}): any => ({ kind: 'turn', id, boardId: 'b', branchId: 'm', parentId, prompt: 'hi', events: [], status: 'done', position: { x: 0, y: 0 }, createdAt: (now += 1000), finishedAt: (now += 1000), ...o });
const n1 = turn('n1', null, { memo: 'Ship before Friday.' });
const n2 = turn('n2', 'n1');
const n3 = turn('n3', 'n2', { status: 'running', finishedAt: undefined });
state.nodes = [n1, n2, n3];
const main: any = { id: 'm', boardId: 'b', cwd: tmp };
state.branches = [main];

// Side questions on any step of the chat, asked since the step before started, finished ones only.
n1.asides = [
  { id: 'a0', quote: 'old', question: 'asked before n2', answer: 'n2 heard it', at: n2.createdAt - 1 },
  { id: 'a1', quote: 'the cache', question: 'why a cache here?', answer: 'Reads are slow, so it keeps the last answer.', at: n2.createdAt + 10 },
];
n2.asides = [
  { id: 'a2', quote: 'retry', question: 'how many retries?', answer: 'Three.', at: n2.createdAt + 20 },
  { id: 'a3', quote: 'x', question: 'still going', answer: '', at: n2.createdAt + 30, busy: true },
];
const told = aroundNote(n3, n2, main);
assert.match(told, /why a cache here\?/);
assert.match(told, /Reads are slow/);
assert.match(told, /how many retries\?[\s\S]*Three\./);
assert.doesNotMatch(told, /asked before n2/, 'once: the step before heard it');
assert.doesNotMatch(told, /still going/, 'unfinished ones wait');
assert.ok(told.indexOf('cache') < told.indexOf('retries'), 'oldest first');
// A new side question hears the other side conversations, not its own.
const side = asidesNote(n2, 0, (a: any) => a.id === 'a2' || a.root === 'a2');
assert.match(side, /why a cache here\?/);
assert.doesNotMatch(side, /how many retries/);
assert.equal(aroundNote(n1, null, main), '', 'a new chat has nothing around it');

// Commands you ran in its terminal since the step before finished.
const r = startRun({ boardId: 'b', rootId: 'n1', cmd: 'npm test' }, { id: 't1' } as any);
Object.assign(r, { at: n2.finishedAt + 5, state: 'failed', code: 1 });
const other = startRun({ boardId: 'b', rootId: 'zz', cmd: 'rm -rf build' }, { id: 't2' } as any);
Object.assign(other, { at: n2.finishedAt + 6, state: 'done' });
const ran = aroundNote(n3, n2, main);
assert.match(ran, /`npm test`: failed \(exit 1\)/);
assert.doesNotMatch(ran, /rm -rf build/, "another task's terminal");

// Review findings left to you: said once, and not when you asked for the fix.
main.review = { stage: 'found', nodeId: 'n2', rounds: 3, found: ['The retry loop never stops on a 404.'], at: now };
assert.match(aroundNote(n3, n2, main), /retry loop never stops/);
assert.doesNotMatch(aroundNote({ ...n3, fromReview: 1 }, n2, main), /retry loop/, 'the fix itself carries them');
main.review = { stage: 'clean', nodeId: 'n2', rounds: 0, at: now };
assert.doesNotMatch(aroundNote(n3, n2, main), /review/);

// Your note on the task: with the next message when it changes, and when it's removed.
assert.equal(memoText(n3), 'Ship before Friday.');
const tell = (memo: string) => ({ memo: memo ? `The person's own note: ${memo}` : '' });
const key = (t: Record<string, string>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v]));
const a = { told: key(tell('Ship before Friday.')) } as any;
const b: any = { told: key(tell('Ship before Friday.')) };
assert.equal(whatChanged(b, a, tell('Ship before Friday.'), false), '', 'unchanged: nothing said');
b.told = key(tell('Ship Monday.'));
assert.match(whatChanged(b, a, tell('Ship Monday.'), false), /Ship Monday/);
b.told = key(tell(''));
assert.match(whatChanged(b, a, tell(''), false), /removed their note/);

// A pull request's own chat hears that the main chat moved on, and the main chat hears the other way.
const line: any = { id: 'l', boardId: 'b', cwd: tmp, prLine: { of: 'm', url: 'u', number: 4 } };
state.branches = [main, line];
const p1 = turn('p1', 'n1', { branchId: 'l', forPr: 4 });
const m4 = turn('m4', 'n2');
const p2 = turn('p2', 'p1', { branchId: 'l', forPr: 4, status: 'running', finishedAt: undefined });
state.nodes.push(p1, m4, p2);
assert.match(mainNote(p2), /main chat this pull request came from did more work/);
const m5 = turn('m5', 'm4', { status: 'running', finishedAt: undefined });
state.nodes.push(m5);
assert.equal(mainNote(m5), '', 'no PR work since m4');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('Context: all good.');
process.exit(0);
