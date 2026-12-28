// Checks what Forkspace makes of a pull request: what counts as open, when it's called ready, when it
// needs you and when that goes, and how work is laid into a folder.   Run: npm run check:pr
// With links after it, also reads those from GitHub (read only): npm run check:pr -- <url> <url>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-check-pr-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { boilPr, prKey, readPr } = await import('../server/github.ts');
const { nothingToChange, onPrRead, prSettled } = await import('../server/team.ts');
const { layPatch } = await import('../server/git.ts');
const { onGitHub, workIn } = await import('../server/prline.ts');
const { state } = await import('../server/store.ts');
const { AGAIN, CARRY_ON, byForkspace, cleanMarkup, prLabel } = await import('../shared/pr.ts');
const { prStage } = await import('../shared/stage.ts');

const T = (min: number) => new Date(Date.UTC(2026, 0, 1, 0, min)).toISOString();
const SHA = (c: string) => c.repeat(40);
const url = 'https://github.com/o/r/pull/1';
const by = (login: string, __typename = 'User') => ({ login, __typename });
const check = (name: string, conclusion: string) => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion || null, startedAt: T(1) });
const thread = (id: number, at: number, o: any = {}, more: any[] = []) => {
  const c = { author: by(o.who ?? 'rev', o.type), body: o.body ?? 'Please rename this', url: `${url}#d${id}`, createdAt: T(at) };
  return { id: `T${id}`, isResolved: false, isOutdated: !!o.moved, path: 'a.ts', line: 3, comments: { nodes: [c] }, latest: { nodes: [c, ...more] } };
};
const raw = (o: any = {}) => ({
  url, number: 1, title: 'x', body: '', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: o.merge ?? 'CLEAN', reviewDecision: o.decision ?? null, headRefName: 'b', headRefOid: o.oid ?? SHA(o.sha ?? 'a'), author: by('me'),
  commits: { nodes: [{ commit: { committedDate: T(o.at ?? 10), statusCheckRollup: { state: o.rollup ?? 'SUCCESS', contexts: { nodes: o.checks ?? [check('ci', 'SUCCESS')], pageInfo: { hasNextPage: !!o.cut } } } } }] },
  reviewThreads: { nodes: o.threads ?? [], pageInfo: { hasPreviousPage: false } },
  comments: { nodes: o.comments ?? [] }, reviews: { nodes: o.reviews ?? [] },
});
const said = (id: number, at: number, body = 'Why this way?') => ({ author: by('rev'), body, url: `${url}#c${id}`, createdAt: T(at) });
const chased = (c: any = {}) => ({ url, number: 1, chase: { handled: [], fixes: 0, from: Date.parse(T(0)), kept: Date.parse(T(0)), waits: [], ...c } });

// Which steps Forkspace wrote, for "Your last message": its own fixed texts, never what you typed.
const step = (prompt: string, o: any = {}) => byForkspace({ prompt, ...o } as any);
assert.deepEqual(
  [
    step('The pull request #3 (x) needs this:', { forPr: 3 }),
    step('The pull request #3 (x) needs this:', { teamRole: 'fix' }),
    step('Round 2. Forkspace checked your work and found 1 problem.'),
    step('Brief approved. Build it.'),
    step('All 3 parts were built at once, each in its own copy.'),
    step('Write the brief again, ending with the forkspace-brief block.'),
    step(AGAIN),
    step(CARRY_ON),
    step('x', { fromReview: 1 }),
    step('x', { fromHome: true }),
  ].every(Boolean),
  true,
);
assert.deepEqual([step('Fix the login test'), step('please rename it', { forPr: 3, teamRole: 'fix' }), step(`${AGAIN}\n\nThe person also wrote this:\n\nand the docs`)], [false, false, false]);

// Code in a comment stays; GitHub's own markup goes.
const code = 'Type it `Map<string, User[]>`\n```suggestion\n<Button a={b}>Save</Button>\n<!-- keep -->\n```\nif a < b skip, when c > d crash, use <Button>';
assert.equal(cleanMarkup(code), code);
assert.equal(cleanMarkup('<!-- x --><h3 align="left">Hi</h3><img src="a>b"/> <details><summary>Log</summary>boom</details>'), 'Hi Logboom');
assert.equal(cleanMarkup('Bug<details><summary>Prompt</summary>```\nlong\n```</details>.', '', true), 'Bug.');

// Ready only when it is.
const stage = (o: any) => prStage(boilPr(raw(o)));
assert.equal(stage({}), 'ready');
assert.equal(prLabel(boilPr(raw({ decision: 'REVIEW_REQUIRED' }))).label, 'Waiting for approval');
assert.equal(prLabel(boilPr(raw({ rollup: 'FAILURE', cut: true }))).label, 'Check GitHub');
// Rulesets leave reviewDecision empty: GitHub blocking it with nothing open means an approval is missing (a push dismissed it).
assert.equal(prLabel(boilPr(raw({ merge: 'BLOCKED' }))).label, 'Waiting for approval');
// Blocked by threads nobody counts any more (outdated, answered): not ready until they're resolved, approved or not.
const old = (o: any = {}) => raw({ merge: 'BLOCKED', threads: [thread(1, 5, { moved: true })], ...o });
assert.deepEqual([prLabel(boilPr(old({ decision: 'APPROVED' }))).label, boilPr(old({ decision: 'APPROVED' })).toResolve], ['1 to resolve', 1]);
assert.equal(prLabel(boilPr(old())).label, '1 to resolve');
assert.equal(boilPr(raw({ threads: [thread(1, 20)] })).items![0].threadId, 'T1', 'a fix can resolve its thread');
// Approved, nothing open, but GitHub still blocks it (a rule Forkspace doesn't read): never ready.
assert.equal(prLabel(boilPr(raw({ merge: 'BLOCKED', decision: 'APPROVED' }))).label, 'Check GitHub');
// Right after a push GitHub says UNKNOWN for a moment: still waiting, not suddenly approved.
assert.equal(boilPr(raw({ merge: 'UNKNOWN', sha: 'b' }), boilPr(raw({ merge: 'BLOCKED' }))).needsApproval, true);
assert.equal(boilPr(raw({ merge: 'UNKNOWN' })).needsApproval, undefined);
assert.equal(prStage(boilPr(raw({ merge: 'UNKNOWN', decision: 'APPROVED' }), boilPr(raw({ merge: 'BLOCKED', decision: 'REVIEW_REQUIRED' })))), 'ready', 'an approval that just came in clears it');
const threadsLeft = boilPr(raw({ merge: 'BLOCKED', decision: 'APPROVED', threads: [thread(1, 5, { moved: true })] }));
assert.equal(prStage(boilPr(raw({ merge: 'UNKNOWN', decision: 'APPROVED', sha: 'b' }), threadsLeft)), 'ready', 'threads resolved, then a push');
assert.equal(boilPr(raw({ merge: 'BLOCKED', rollup: 'PENDING', checks: [check('ci', '')] })).needsApproval, undefined, 'running checks are what blocks it');
assert.equal(stage({ merge: 'BLOCKED', rollup: 'PENDING', checks: [check('ci', '')] }), 'checking', 'running checks block too, and come first');
assert.equal(stage({ rollup: 'FAILURE' }), 'review', 'a failure GitHub counts but we did not see');
assert.equal(stage({ rollup: 'FAILURE', checks: [check('ci', 'FAILURE')] }), 'failing');
const many = boilPr(raw({ rollup: 'FAILURE', checks: Array.from({ length: 90 }, (_, i) => check(`c${i}`, 'FAILURE')), comments: [said(1, 20)] }));
assert.deepEqual([many.items!.length, many.moreItems, many.items!.some((i) => i.kind === 'comment')], [60, 31, true]);

// A thread whose lines moved: kept when it's new or waiting, gone once dealt with, never a flood of old ones.
const moved = (at: number, prev?: any, more: any[] = []) => boilPr(raw({ threads: [thread(1, at, { moved: true }, more)] }), prev).items!.length;
assert.deepEqual([moved(5), moved(20), moved(5, chased()), moved(5, chased({ kept: Date.parse(T(8)) }))], [0, 1, 1, 0]);
assert.equal(moved(5, chased({ handled: [`comment|${url}#d1|another first line`] })), 0);
assert.equal(moved(5, chased({ handled: [`comment|${url}#d1|x`], waits: [`comment|${url}#d1|x`] })), 1);
assert.equal(moved(5, chased(), [{ ...said(9, 6, 'Done'), author: by('me') }]), 0, 'the author answered');

// Needs you, through the real rules: a board, the thread and the pull request's own chat.
let now = Date.now();
const turn = (id: string, branchId: string, parentId: string | null, o: any = {}): any => ({ kind: 'turn', id, boardId: 'b', branchId, parentId, prompt: 'hi', events: o.text ? [{ t: 'text', text: o.text }] : [], status: 'done', position: { x: 0, y: 0 }, createdAt: (now += 5), finishedAt: (now += 5), ...o });
const board: any = { id: 'b', name: 'B', cwd: tmp, permissionMode: 'auto' };
const main: any = { id: 'm', boardId: 'b', cwd: tmp, headNodeId: 'n1' };
const line: any = { id: 'l', boardId: 'b', cwd: tmp, headNodeId: 'n2', prLine: { of: 'm', url, number: 1 } };
const first = boilPr(raw({ comments: [said(1, 20)] }), chased() as any);
const key = prKey(first.items![0]);
const read = async (o: any) => ((main.prs = [{ ...boilPr(raw(o), main.prs[0], board.autoFix !== false), chase: main.prs[0].chase }]), await onPrRead(main), main.prs[0].chase.need);
/** Nothing here may start an agent: every comment in a solo case is one that was already read. */
const setup = () => {
  Object.assign(main, { team: undefined, prs: [{ ...first, chase: { ...chased().chase, handled: [key], waits: [key], ask: { nodeId: 'n2', sha: SHA('a') } } }] });
  line.headNodeId = 'n2';
  state.boards = [board];
  state.branches = [main, line];
  state.nodes = [turn('n1', 'm', null), turn('n2', 'l', 'n1', { forPr: 1, lookOnly: true, prompt: 'The pull request #1 has a comment', text: 'Suggested: rename it\nNeeds you: rename it?' })];
};
setup();
assert.equal(await read({ comments: [said(1, 20)] }), 'rename it?');
assert.equal(await read({ at: 30, sha: 'c', comments: [said(1, 20)] }), 'rename it?', 'a commit landing answers nothing');
prSettled('l');
assert.equal(await read({ at: 30, sha: 'c', comments: [said(1, 20)] }), undefined, 'put away');
assert.equal(await read({ at: 40, sha: 'd', comments: [said(1, 20)] }), undefined, 'and it stays away');
assert.equal(main.prs[0].items.length, 0);
setup();
state.nodes.push(turn('n3', 'l', 'n2', { forPr: 1, prompt: 'leave it' }));
line.headNodeId = 'n3';
assert.equal(await read({ at: 30, sha: 'c', comments: [said(1, 20)] }), undefined, 'answered in its chat');
setup();
assert.equal(await read({}), undefined, 'the comment is gone from GitHub');
// It read the comment and nothing should change: no card, and the comment isn't read again.
setup();
state.nodes[1].events = [{ t: 'text', text: 'Comment 1: asks to rename it.\nFix: Nothing should change; reply that the name matches the API.\nPlan: Nothing to do.\nSuggested: Leave it.\nNeeds you: nothing' }];
assert.equal(await read({ comments: [said(1, 20)] }), undefined, 'nothing to change: closed');
assert.deepEqual(main.prs[0].chase.waits, [], 'and not read again');
assert.equal(await read({ at: 30, sha: 'c', comments: [said(1, 20)] }), undefined, 'it stays closed');

// Commands it left for you are a to-do, never a question: answering one sent it round again. And git
// itself decides whether anything is left to push.
{
  const dir = path.join(tmp, 'prline');
  fs.mkdirSync(dir);
  const gl = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  gl('init', '-q');
  fs.writeFileSync(path.join(dir, 'a.ts'), '1\n');
  gl('add', '-A');
  gl('commit', '-qm', 'base');
  const onGh = gl('rev-parse', 'HEAD');
  const runText = 'Fixed the rename.\n\n```bash\ngit add a.ts\ngit commit -m "Rename"\ngit push origin HEAD:b\n```\n\nNeeds you: run the commands above to push the fix.';
  const fixed = (text: string) => {
    Object.assign(main, { team: undefined, prs: [{ ...boilPr(raw({ oid: onGh })), chase: { ...chased().chase, fix: { nodeId: 'f1', sha: onGh } } }] });
    Object.assign(line, { cwd: dir, headNodeId: 'f1' });
    state.boards = [board];
    state.branches = [main, line];
    state.nodes = [turn('n1', 'm', null), turn('f1', 'l', 'n1', { forPr: 1, prompt: 'The pull request #1 needs this:', text, diffStat: { files: 1, insertions: 1, deletions: 1 } })];
  };
  const again = async () => ((main.prs = [{ ...boilPr(raw({ oid: onGh }), main.prs[0], true), chase: main.prs[0].chase }]), await onPrRead(main), main.prs[0].chase);
  // A change here that isn't on GitHub: the commands, as a to-do, with what git sees.
  fs.writeFileSync(path.join(dir, 'a.ts'), '2\n');
  fixed(runText);
  let c = await again();
  assert.equal(c.push, true, 'commands to run are a push, not a question');
  assert.equal(c.how, undefined, 'no "Do what it suggests" for commands');
  assert.deepEqual(c.commands, ['git add a.ts', 'git commit -m "Rename"', 'git push origin HEAD:b']);
  assert.deepEqual(c.local, { ahead: 0, dirty: 1 });
  // Committed but not pushed: still to run, and git says so.
  gl('commit', '-qam', 'Rename');
  c = await again();
  assert.equal(c.push, true);
  assert.deepEqual(c.local, { ahead: 1, dirty: 0 });
  // Nothing left here that GitHub doesn't have (you ran them, or there was nothing to change): it goes.
  gl('reset', '-q', '--hard', onGh);
  c = await again();
  assert.equal(c.need, undefined, 'git has nothing to push: nothing shows');
  assert.equal(c.push, undefined);
  // A real question is still a question, with its own answer.
  fixed('Fixed most of it.\n\nSuggested: make it blue\nNeeds you: should the button be blue or green?');
  c = await again();
  assert.equal(c.how, 'answer');
  assert.equal(c.need, 'should the button be blue or green?');
  // A "Needs you" that only says to run commands, with nothing left to push, is no question at all.
  fixed('Done.\n\nNeeds you: run the commands from before in your terminal.');
  c = await again();
  assert.equal(c.need, undefined, 'only "run the commands", nothing to push: nothing shows');
  line.cwd = tmp;
}

// Reading the commands out of an answer, and which "Needs you" lines are only "run them".
{
  const { commandsOf, onlyRun, asOneRun } = await import('../shared/prrun.ts');
  assert.deepEqual(commandsOf('```ts\ngit is a word here\n```\n```sh\n$ cd app\n# commit it\n$ git commit -am "x"\n```'), ['cd app', 'git commit -am "x"'], 'prompts and comments go, code blocks are skipped');
  assert.deepEqual(commandsOf('```bash\nnpm test\n```'), [], 'no git: not push commands');
  assert.deepEqual(commandsOf('```\ngit push\n```\nthen\n```bash\ngit push origin HEAD:b\n```'), ['git push origin HEAD:b'], 'the last set counts');
  for (const n of ['Run the commands above to push the fix.', 'Paste these commands in your terminal.', 'Push the fix.', 'Commit and push it from your terminal'])
    assert.ok(onlyRun(n), n);
  for (const n of ['Should the button be blue or green?', 'Keep the old name or rename it?', 'Should the commit also include the lockfile?'])
    assert.ok(!onlyRun(n), n);
  assert.equal(asOneRun(['git add a', 'git push']), 'git add a && git push');
}

// Team mode: each pull request on its own, whatever the project's default is.
const u2 = url.replace('/1', '/2');
setup();
Object.assign(main, { team: { stage: 'done', brief: {}, rounds: [], prHandled: [key] }, prs: [{ ...first, chase: chased().chase }, { ...boilPr(raw({ comments: [said(2, 20), said(3, 20)] })), url: u2, number: 2, chase: chased().chase }] });
await onPrRead(main);
assert.deepEqual(main.prs.map((p: any) => p.chase.need), [undefined, '2 new comments for you to decide on.']);
prSettled('m', u2);
await onPrRead(main);
assert.equal(main.prs[1].chase.need, undefined);
// Three tries in a row are three, though the checks run again after each push.
main.prs = [{ ...boilPr(raw({ rollup: 'PENDING', checks: [check('ci', '')] })), chase: { ...chased().chase, fixes: 3 } }];
await onPrRead(main);
assert.equal(main.prs[0].chase.fixes, 3);
assert.match((await read({ rollup: 'FAILURE', checks: [check('ci', 'FAILURE')] })) ?? '', /already fixed it 3 times/);

// Laying work into a folder: an empty last line, a binary file, a real clash.
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
const sh = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const file = path.join(repo, 'f.js');
const put = (s: string) => fs.writeFileSync(file, s);
const commit = () => (sh('add', '-A'), sh('commit', '-qm', 'x'), sh('rev-parse', 'HEAD'));
sh('init', '-q');
put('1\n2\n3\n4\n\n6\n7\n8\n');
const base = commit();
put('1\nA\n3\n4\n\n6\n7\n8\n');
fs.writeFileSync(path.join(repo, 'z.png'), Buffer.from([0, 255, 254, 0, 10]));
const a = commit();
sh('checkout', '-q', base);
put('1\nB\n3\n4\n\n6\n7\n8\n');
const b = commit();
sh('checkout', '-q', base);
assert.equal(await layPatch(repo, repo, base, a, true), 'ok');
assert.equal(await layPatch(repo, repo, base, b, true), 'clash');
assert.match(fs.readFileSync(file, 'utf8'), /<<<<<<<[\s\S]*A[\s\S]*B[\s\S]*>>>>>>>/);
await assert.rejects(layPatch(repo, repo, base, b));

// Is the fix on GitHub? Someone else's commit there doesn't make it so; the same change by another commit does.
sh('checkout', '-qf', b);
sh('clean', '-fdq');
put('1\nB\n3\n4\n\n6\n7\nFIX\n');
const fix = [{ baseCommit: b, commit: sh('commit-tree', (sh('add', '-A'), sh('write-tree')), '-p', b, '-m', 'fix') }];
sh('reset', '-q');
const other = (text: string) => (sh('stash', '-q'), put(text), commit(), sh('rev-parse', 'HEAD'));
const theirs = other('1\nB\n3\n4\n\n6x\n7\n8\n');
sh('checkout', '-q', b);
sh('stash', 'pop', '-q');
assert.equal(await workIn(repo, theirs, fix), false);
const squashed = other('1\nB\n3\n4\n\n6\n7\nFIX\n');
sh('checkout', '-q', b);
sh('stash', 'pop', '-q');
assert.equal(await workIn(repo, squashed, fix), true);

// Just after a push, GitHub's pull/1/head can still be the commit before. The commit GitHub reported counts.
{
  const hub = path.join(tmp, 'github.com', 'o', 'r.git');
  fs.mkdirSync(hub, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', hub]);
  execFileSync('git', ['config', 'uploadpack.allowReachableSHA1InWant', 'true'], { cwd: hub });
  const dir = path.join(tmp, 'line');
  execFileSync('git', ['clone', '-q', hub, dir], { stdio: 'ignore' });
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'old\n');
  g('add', '-A'); g('commit', '-qm', 'old');
  const old = g('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'fixed\n');
  g('add', '-A'); g('commit', '-qm', 'fix');
  const pushed = g('rev-parse', 'HEAD');
  g('push', '-q', 'origin', 'HEAD:refs/heads/b', `${old}:refs/pull/1/head`);
  const board = { repoRoot: dir } as any;
  const line = { worktree: dir } as any;
  const steps = [{ baseCommit: old, commit: pushed }] as any;
  assert.equal(await onGitHub(board, line, { url, number: 1, sha: pushed } as any, steps), true, 'pushed, though pull/1/head lags');
  // GitHub reports a commit nobody here has: can't tell yet, so the next read looks again.
  await assert.rejects(onGitHub(board, line, { url, number: 1, sha: SHA('9') } as any, steps), /caught up/);
  g('push', '-q', '-f', 'origin', `${pushed}:refs/pull/1/head`);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'more\n');
  g('add', '-A'); g('commit', '-qm', 'more');
  assert.equal(await onGitHub(board, line, { url, number: 1, sha: pushed } as any, [{ baseCommit: pushed, commit: g('rev-parse', 'HEAD') }] as any), false, 'new work not pushed');
}

{
  // Nothing should change: no card. Something should: the card stays.
  const leave = 'Comment 1: asks to rename foo.\nFix: Nothing should change; reply that foo matches the API.\nPlan: Nothing to do.\nComment 2: asks for a test.\n**Fix:** No change needed, it is covered in a.test.ts.\nSuggested: Leave both.\nNeeds you: Post the replies?';
  assert.equal(nothingToChange(leave), true, 'every comment leaves the code as is');
  const one = leave.replace('Comment 2: asks for a test.\n**Fix:** No change needed, it is covered in a.test.ts.', 'Comment 2: asks for a test.\nFix: Add a test for bar.\nPlan: Add bar.test.ts.');
  assert.equal(nothingToChange(one), false, 'one comment needs a change');
  assert.equal(nothingToChange('Comment 1: x\nFix: Leave it as is.\nPlan: Edit a.ts to add a note.'), false, 'the plan still touches a file');
  assert.equal(nothingToChange('All fine.\nSuggested: Nothing to change.\nNeeds you: nothing'), true, 'said so outright');
  assert.equal(nothingToChange('Suggested: Keep the name.\nNeeds you: Keep foo or rename it to bar?'), false, 'a real question stays');
  assert.equal(nothingToChange('Fixed the check.'), false, 'nothing said either way');
}

for (const link of process.argv.slice(2)) {
  const p = await readPr(link, process.cwd());
  console.log(`${link}: ${prLabel(p).label}`, JSON.stringify({ ...p.checks, unread: p.unread, approval: p.needsApproval, bugs: p.bugs, comments: p.comments, items: p.items?.length, more: p.moreItems }));
}
assert.equal(state.nodes.some((n) => n.kind === 'turn' && n.status === 'running'), false, 'no agent was started');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('Pull requests: all good.');
process.exit(0);
