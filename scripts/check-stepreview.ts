// Checks when Forkspace's review runs after a step, and that a step it starts reads back as
// "the review found N things" on the desktop and the phones.
//   Run: npm run check:stepreview
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-stepreview-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { state } = await import('../server/store.ts');
const { willReview, fixPrompt, reviewStep } = await import('../server/stepreview.ts');
const { fromReview } = await import('../shared/review.ts');
const { lineStage } = await import('../shared/stage.ts');

let n = 0;
const ok = (what: string) => (console.log(`  ok  ${what}`), n++);
const board: any = { id: 'b', name: 'x', cwd: tmp, isolation: 'none', permissionMode: 'acceptEdits', createdAt: 1, links: [] };
const branch: any = { id: 'br', boardId: 'b', cwd: tmp, headNodeId: 's' };
const step = (more: any = {}): any => ({ id: 's', kind: 'turn', boardId: 'b', branchId: 'br', prompt: 'x', status: 'done', createdAt: 1, position: { x: 0, y: 0 }, events: [], diffStat: { files: 2, insertions: 9, deletions: 1 }, ...more });
state.boards.push(board);
state.branches.push(branch);

assert.equal(willReview(step(), board, branch), true);
ok('a step that changed code is reviewed');
for (const mode of ['default', 'plan', 'bypassPermissions', 'go']) {
  board.permissionMode = mode;
  assert.equal(willReview(step(), board, branch), true);
}
board.permissionMode = 'acceptEdits';
ok('in every mode');
assert.equal(willReview(step({ diffStat: { files: 0, insertions: 0, deletions: 0 } }), board, branch), false);
assert.equal(willReview(step({ diffStat: undefined, events: [{ t: 'tool', name: 'Edit' }] }), board, branch), true);
ok('no change: not reviewed; an edit with no count yet: reviewed');
for (const [what, more] of [
  ['stopped', { status: 'stopped' }],
  ['failed', { status: 'error' }],
  ['a Team step', { teamRole: 'build' }],
  ['a look-only step', { lookOnly: true }],
  ['a message waiting to go next', { queued: [{ id: 'q', prompt: 'more', position: { x: 0, y: 0 }, at: 1 }] }],
] as const) assert.equal(willReview(step(more), board, branch), false, what);
assert.equal(willReview(step({ id: 'older' }), board, branch), false);
ok('stopped, failed, Team, look-only, queued or not the newest step: not reviewed');
board.adversary = false;
assert.equal(willReview(step(), board, branch), false);
board.adversary = undefined;
ok('turned off in the project: not reviewed');
assert.equal(willReview(step({ diffStat: undefined }), board, branch, true), true);
ok('Review again reads it even with no new change');

const f = (what: string, more: any = {}) => ({ what, where: 'cart.js:4', severity: 'high', sure: 'certain', inScope: true, ...more });
const prompt = fixPrompt([f('Empty code throws'), f('Total can go below zero', { fix: 'Clamp at 0' })], [f('Name is vague', { severity: 'low' })], 2);
assert.match(prompt, /round 2 of 3/);
const shown = fromReview({ ...step(), prompt, fromReview: 2 });
assert.deepEqual(shown, { title: 'The review found 2 things to fix', lines: ['Empty code throws', 'Total can go below zero'] });
assert.equal(fromReview({ ...step(), prompt }), undefined);
ok('a fix step reads as what the review found, minor ones left out');

const turns = [step()];
assert.equal(lineStage(turns, { ...branch, review: { stage: 'checking', nodeId: 's', rounds: 0, at: 1 } }), 'working');
assert.equal(lineStage(turns, { ...branch, review: { stage: 'found', nodeId: 's', rounds: 3, at: 1, found: ['x'] } }), 'needs');
assert.equal(lineStage(turns, { ...branch, headNodeId: 'later', review: { stage: 'found', nodeId: 's', rounds: 3, at: 1, found: ['x'] } }), 'idle');
ok('reviewing reads as working; left for you reads as Needs you, until you move on');

// A fix step that changed nothing: the agent says they're already handled. Its reply says why, the
// findings stay readable, and nothing asks you to fix them again.
const fix = step({ id: 'f', parentId: 's', fromReview: 2, diffStat: { files: 0, insertions: 0, deletions: 0 } });
state.nodes.push(step(), fix);
branch.headNodeId = 'f';
branch.review = { stage: 'fixing', nodeId: 's', rounds: 1, at: 1, found: ['Empty code throws'] };
await reviewStep(fix);
assert.equal(branch.review.stage, 'settled');
assert.equal(branch.review.nodeId, 'f');
assert.deepEqual(branch.review.found, ['Empty code throws']);
assert.notEqual(lineStage([fix], branch), 'needs');
ok('a fix step that changed nothing settles the review, without asking you again');

// A project's written principles: agents are pointed at them, the review gets them in full.
{
  const { docsNote, docsForReview } = await import('../server/projectdocs.ts');
  const repo = path.join(tmp, 'repo');
  assert.equal(docsNote(repo), '', 'no docs, nothing said');
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/SECURITY.md'), 'Never log a seed phrase.');
  fs.writeFileSync(path.join(repo, 'docs/DESIGN.md'), '   ');
  assert.match(docsNote(repo), /docs\/SECURITY\.md/);
  assert.doesNotMatch(docsNote(repo), /DESIGN/, 'an empty doc is left out');
  // The review reads them as they were before the change: the branch rewriting a rule doesn't change what it's judged by.
  const base: Record<string, string> = { 'docs/SECURITY.md': 'Never log a seed phrase.', 'docs/PRODUCT.md': 'x'.repeat(7000) };
  const before = async (f: string) => base[f] ?? '';
  assert.equal(await docsForReview(async () => '', []), '');
  const said = await docsForReview(before, ['docs/SECURITY.md', 'a.ts']);
  assert.match(said, /Never log a seed phrase\./);
  assert.match(said, /This change also edits docs\/SECURITY\.md/);
  assert.match(said, /\(cut here\)/);
  ok("the project's PRODUCT, DESIGN and SECURITY docs reach agents, and the review reads them from before the change");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
