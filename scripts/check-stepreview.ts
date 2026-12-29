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
const { willReview, fixPrompt, reviewStep, repliedTo } = await import('../server/stepreview.ts');
const { askedFor } = await import('../server/review.ts');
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

// At the end, by default: a step that sends the work out is read, the others wait for it.
{
  const { shipped, WAITS, reviewStep: rs, REVIEW_ROUNDS } = await import('../server/stepreview.ts');
  assert.equal(REVIEW_ROUNDS, 1, 'one round of fixes, then it is yours');
  const bash = (command: string) => step({ events: [{ t: 'tool', name: 'Bash', input: { command } }] });
  assert.equal(shipped(bash('git push origin feat')), true);
  assert.equal(shipped(bash('git -C ../x push')), true);
  assert.equal(shipped(bash('gh pr create --fill')), true);
  assert.equal(shipped(bash('git status && npm test')), false);
  assert.equal(shipped(step()), false);
  const repo = path.join(tmp, 'endrepo');
  fs.mkdirSync(repo);
  const { execFileSync } = await import('node:child_process');
  execFileSync('git', ['-C', repo, 'init', '-q']);
  const eb: any = { id: 'eb', boardId: 'b', cwd: repo, headNodeId: 'e1' };
  state.branches.push(eb);
  const e1 = step({ id: 'e1', branchId: 'eb' });
  state.nodes.push(e1);
  await rs(e1);
  assert.equal(eb.review?.stage, 'skipped');
  assert.equal(eb.review?.note, WAITS, 'it waits for the end and says so');
  // A pushed step isn't held for the end (it goes on to the review, not run here).
  assert.equal(shipped({ ...e1, events: [{ t: 'tool', name: 'Bash', input: { command: 'git push' } }] } as any), true);
}
ok('reviews run at the end by default: a push or a new pull request, or Review now');

const f = (what: string, more: any = {}) => ({ what, where: 'cart.js:4', severity: 'high', sure: 'certain', inScope: true, ...more });
const prompt = fixPrompt([f('Empty code throws'), f('Total can go below zero', { fix: 'Clamp at 0' })], [f('Name is vague', { severity: 'low' })], 1);
assert.doesNotMatch(prompt, /round \d of/, 'one round of fixes: no count');
const shown = fromReview({ ...step(), prompt, fromReview: 2 });
assert.deepEqual(shown, { title: 'The review found 2 things to fix', lines: ['Empty code throws', 'Total can go below zero'] });
assert.equal(fromReview({ ...step(), prompt }), undefined);
ok('a fix step reads as what the review found, minor ones left out');

const turns = [step()];
assert.equal(lineStage(turns, { ...branch, review: { stage: 'checking', nodeId: 's', rounds: 0, at: 1 } }), 'idle');
assert.equal(lineStage(turns, { ...branch, review: { stage: 'found', nodeId: 's', rounds: 3, at: 1, found: ['x'] } }), 'needs');
assert.equal(lineStage(turns, { ...branch, headNodeId: 'later', review: { stage: 'found', nodeId: 's', rounds: 3, at: 1, found: ['x'] } }), 'idle');
ok("reviewing doesn't hold the agent; left for you reads as Needs you, until you move on");

// A side question waiting for your OK is the agent needing you, though its step finished.
const asking = { ...step(), asides: [{ id: 'a', question: 'why?', answer: '', at: 1, pending: { requestId: 'r', toolName: 'Bash', input: {} } }] } as any;
assert.equal(lineStage([asking], branch), 'needs');
assert.equal(lineStage([{ ...asking, asides: [{ ...asking.asides[0], pending: undefined }] }], branch), 'idle');
ok('a side question asking for your OK reads as Needs you');

// A fix step that changed nothing: the agent says they're already handled. Its reply says why, the
// findings stay readable, and nothing asks you to fix them again.
const fix = step({ id: 'f', parentId: 's', fromReview: 2, diffStat: { files: 0, insertions: 0, deletions: 0 } });
state.nodes.push(step(), fix);
branch.headNodeId = 'f';
branch.review = { stage: 'fixing', nodeId: 's', rounds: 1, at: 1, found: ['Empty code throws'] };
const { setNotifier } = await import('../server/runner.ts');
const told: string[] = [];
setNotifier((node, kind) => told.push(`${node.id}:${kind}`));
await reviewStep(fix);
assert.deepEqual(told, ['f:finished'], 'the fix rounds end with one Done');
assert.equal(branch.review.stage, 'settled');
{
  const { reviewAction } = await import('../server/stepreview.ts');
  const was = { ...branch.review };
  const skip = async (nodeId: string, more: any = {}) => {
    told.length = 0;
    branch.review = { stage: 'checking', nodeId, rounds: 1, at: 1, ...more };
    await reviewAction('br', 'skip');
    return [...told];
  };
  assert.deepEqual(await skip('f'), ['f:finished'], "skipping a fix round's review ends the rounds with Done");
  assert.deepEqual(await skip('s'), [], 'a step you started already said Done');
  branch.headNodeId = 'later';
  assert.deepEqual(await skip('f'), [], 'the chat moved on: that step says it');
  branch.headNodeId = 'f';
  told.length = 0;
  branch.review = { stage: 'clean', nodeId: 'f', rounds: 1, at: 1 };
  await reviewAction('br', 'skip');
  assert.equal(branch.review.stage, 'clean', 'a review that ended just before Skip keeps its result');
  assert.deepEqual(told, []);
  branch.review = was;
}
ok('Skip says Done once, only for a fix round that is still the newest step');
assert.equal(branch.review.nodeId, 'f');
assert.deepEqual(branch.review.found, ['Empty code throws']);
assert.notEqual(lineStage([fix], branch), 'needs');
ok('a fix step that changed nothing settles the review, without asking you again');

// A small step waits for the next review; enough small ones together get read.
{
  const { smallEnough } = await import('../server/stepreview.ts');
  const { execFileSync } = await import('node:child_process');
  const repo = path.join(tmp, 'small');
  fs.mkdirSync(repo);
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8' }).trim();
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'cart.js'), 'export const total = 0;\n');
  git('add', '-A');
  git('commit', '-qm', 'start');
  const start = git('rev-parse', 'HEAD');
  assert.equal(await smallEnough(repo, start), null, 'nothing new: nothing to wave through');
  fs.writeFileSync(path.join(repo, 'cart.js'), 'export const total = 1;\n');
  assert.match((await smallEnough(repo, start))!, /small change \(2 lines\)/);
  fs.writeFileSync(path.join(repo, 'cart.js'), 'export const total = 0;\n');
  fs.writeFileSync(path.join(repo, 'README.md'), Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n'));
  assert.match((await smallEnough(repo, start))!, /Only docs/);
  fs.writeFileSync(path.join(repo, 'cart.js'), Array.from({ length: 20 }, (_, i) => `export const n${i} = ${i};`).join('\n'));
  assert.equal(await smallEnough(repo, start), null, '20 lines of code since the last review: read now');
  for (const f of ['a.js', 'b.js', 'c.js', 'd.js']) fs.writeFileSync(path.join(repo, f), 'x\n');
  fs.writeFileSync(path.join(repo, 'cart.js'), 'export const total = 0;\n');
  assert.equal(await smallEnough(repo, start), null, 'tiny edits in four code files: read now');
  assert.equal(await smallEnough(repo, undefined), null, 'no starting point: read it');
}
ok('a small step or docs wait for the next review; 15+ lines or 4+ files since the last one are read now');
{
  const { smallEnough } = await import('../server/stepreview.ts');
  const { execFileSync } = await import('node:child_process');
  const repo = path.join(tmp, 'words');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  const start = git('rev-parse', 'HEAD');
  const big = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
  for (const f of ['src/changelog.ts', 'requirements.txt', 'pages/home.mdx', 'skills/plain/SKILL.md', 'CLAUDE.md', 'CLAUDE.local.md', 'GEMINI.md', '.claude/agents/reviewer.md', '.cursor/rules/x.md', '.github/copilot-instructions.md']) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), big);
    assert.equal(await smallEnough(repo, start), null, `${f} is code, not docs`);
    fs.rmSync(path.join(repo, f));
  }
  for (const f of ['CHANGELOG.md', 'docs/guide.md', 'LICENSE']) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), big);
  }
  assert.match((await smallEnough(repo, start))!, /Only docs/);
}
ok('only prose files count as docs: code, requirements.txt, .mdx and agent instructions (SKILL.md, CLAUDE.md) are read');
{
  const { foundAfterClose } = await import('../server/stepreview.ts');
  const { setNotifier } = await import('../server/runner.ts');
  const heard: string[] = [];
  setNotifier((n, kind) => heard.push(`${n.id}:${kind}`));
  const top = step({ id: 'c1', branchId: 'cb', completed: true });
  const cb: any = { id: 'cb', boardId: 'b', cwd: tmp, headNodeId: 'c1', closed: true };
  state.nodes.push(top);
  state.branches.push(cb);
  assert.equal(foundAfterClose(top, cb, ['Total can go below zero'], [], 1, 'The reviewers think the approach itself is wrong.'), true);
  assert.equal(cb.review.stage, 'found');
  assert.equal(cb.review.note, 'The reviewers think the approach itself is wrong. Found after you closed it.', 'why it stops with you still leads');
  assert.deepEqual(cb.review.found, ['Total can go below zero']);
  assert.equal(cb.closed, undefined, 'its tab comes back');
  assert.equal(top.completed, false, 'back in the sidebar');
  assert.deepEqual(heard, ['c1:waiting'], 'it says Needs you');
  const gone = step({ id: 'c2', branchId: 'cb2', completed: true, discarded: 1 });
  const cb2: any = { id: 'cb2', boardId: 'b', cwd: tmp, headNodeId: 'c2', closed: true };
  state.nodes.push(gone);
  state.branches.push(cb2);
  heard.length = 0;
  assert.equal(foundAfterClose(gone, cb2, ['x'], [], 1), true);
  assert.equal(cb2.closed, true, 'a discarded one stays closed');
  assert.equal(gone.completed, true);
  assert.deepEqual(heard, []);
  const older = step({ id: 'c5', branchId: 'cb5', completed: true });
  const cb5: any = { id: 'cb5', boardId: 'b', cwd: tmp, headNodeId: 'c6', closed: true };
  state.nodes.push(older);
  state.branches.push(cb5);
  assert.equal(foundAfterClose(older, cb5, ['x'], [], 1), false, 'a newer step came after it: no comeback for the old one');
  assert.equal(cb5.closed, true);
  assert.deepEqual(heard, []);
  const run = step({ id: 'c4', branchId: 'cb4', repeat: { id: 'r', quiet: true } });
  const cb4: any = { id: 'cb4', boardId: 'b', cwd: tmp, headNodeId: 'c4', closed: true };
  state.branches.push(cb4);
  assert.equal(foundAfterClose(run, cb4, ['x'], [], 1), false, "a repeating task's closed tab isn't you closing it: it fixes as usual");
  const round2 = step({ id: 'c4f', parentId: 'c4', branchId: 'cb4', fromReview: 1 });
  state.nodes.push(run, round2);
  cb4.headNodeId = 'c4f';
  assert.equal(foundAfterClose(round2, cb4, ['x'], [], 1), false, "its fix rounds don't carry the repeat mark: still the repeat's, still fixing");
  assert.equal(cb4.closed, true);
  const { leftForYou } = await import('../server/stepreview.ts');
  const round3 = step({ id: 'c4g', parentId: 'c4f', branchId: 'cb4', fromReview: 3 });
  state.nodes.push(round3);
  cb4.headNodeId = 'c4g';
  heard.length = 0;
  leftForYou(round3, cb4, ['x'], [], 1, 'Still found after 3 rounds of fixes.', false);
  assert.equal(cb4.review.stage, 'found');
  assert.equal(cb4.closed, undefined, "a repeat's rounds ran out: its tab opens, so you see it");
  assert.deepEqual(heard, ['c4g:waiting']);
  // You pressed Fix these on it: those rounds are yours, so closing the tab brings it back as usual.
  const mine = step({ id: 'c4h', parentId: 'c4g', branchId: 'cb4', fromReview: 1, fixAsked: true, completed: true });
  const later = step({ id: 'c4i', parentId: 'c4h', branchId: 'cb4', fromReview: 2 });
  state.nodes.push(mine, later);
  cb4.headNodeId = 'c4i';
  cb4.closed = true;
  heard.length = 0;
  assert.equal(foundAfterClose(later, cb4, ['x'], [], 1), true, 'rounds after your Fix these are yours: closing the tab still counts');
  assert.equal(cb4.closed, undefined);
  assert.deepEqual(heard, ['c4i:waiting']);
  const quietB: any = { id: 'cb6', boardId: 'b', cwd: tmp, headNodeId: 'later', closed: true };
  heard.length = 0;
  leftForYou(round3, quietB, ['x'], [], 1, 'Found while you moved on.', true);
  assert.equal(quietB.closed, true, 'moved on: quiet, as before');
  assert.deepEqual(heard, []);
  const open = step({ id: 'c3', branchId: 'cb3' });
  const cb3: any = { id: 'cb3', boardId: 'b', cwd: tmp, headNodeId: 'c3' };
  assert.equal(foundAfterClose(open, cb3, ['x'], [], 1), false, 'still open: the findings go back to the agent as usual');
}
ok('findings after you close an agent bring it back as Needs you, with no fix started; a discarded one stays closed');

// What the review is told was asked: the task, the follow-ups, and the answers that picked the work.
{
  const ask = { t: 'tool', name: 'AskUserQuestion', input: { questions: [{ question: 'Which takeaways should I build?', options: [{ label: 'Docs into agents' }, { label: 'None' }] }] }, result: 'Your questions have been answered: "Which takeaways should I build?"="Docs into agents".' };
  const a = step({ id: 'qa1', prompt: 'Fix the Ready to merge label' });
  const b = step({ id: 'qa2', parentId: 'qa1', prompt: 'did you check the x thread as well?', events: [ask, { t: 'you', text: 'Docs into agents', answer: true }] });
  const c = step({ id: 'qa3', parentId: 'qa2', prompt: 'Forkspace review found these', fromReview: 1, events: [{ t: 'you', text: 'leave finding 2, I want that' }] });
  state.nodes.push(a, b, c);
  const said = askedFor(c);
  assert.equal(said[0], 'Fix the Ready to merge label');
  assert.equal(said[1], 'did you check the x thread as well?');
  assert.match(said[2], /^The person answered the agent's question: .*="Docs into agents"/, 'answers come first, so a cut keeps them');
  assert.equal(said[3], 'leave finding 2, I want that', 'typed during a review fix: still theirs');
  assert.equal(said.length, 4, "Forkspace's own review message isn't the person's, and a typed answer is said once");
  state.nodes.splice(state.nodes.indexOf(a), 3);
  const d = step({ id: 'qa4', parentId: 'qa2', prompt: 'x'.repeat(1800), events: [ask, { t: 'you', text: 'actually skip the CSV option' }] });
  state.nodes.push(d);
  assert.match(askedFor(d).at(-2)!, /^The person answered/);
  assert.equal(askedFor(d).at(-1), 'actually skip the CSV option', 'in the order it happened, each on its own');
  state.nodes.splice(state.nodes.indexOf(d), 1);
  const typedAsk = (r: string) => ({ ...ask, result: r });
  const again = step({ id: 'qa7', parentId: 'qa2', prompt: 'new thread', events: [typedAsk('Answered: "Go?"="Docs"'), { t: 'you', text: 'Docs', answer: true }, { t: 'you', text: 'Docs' }] });
  state.nodes.push(again);
  assert.equal(askedFor(again).filter((x) => x === 'Docs').length, 1, 'a tagged chat: the same words sent again later are kept');
  state.nodes.splice(state.nodes.indexOf(again), 1);
  ok("the review hears the person's follow-ups and the answers that picked the work");
  const left = step({ fromReview: 1, events: [{ t: 'text', text: 'Left finding 1: the person chose this work.' }] });
  assert.equal(repliedTo(left), 'Left finding 1: the person chose this work.');
  assert.equal(repliedTo(step({ events: [{ t: 'text', text: 'Done.' }] })), undefined, 'only a reply to a review counts');
  ok("the next round sees the agent's reasons for a finding it left");
}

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
