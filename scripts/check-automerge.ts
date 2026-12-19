// Checks Go mode's "Merge pull requests when ready": what counts as ready, that it waits for the
// same commit to stay ready, merges exactly that commit with the repo's own merge method, never
// merges someone else's or a busy one, and tries a failed commit once. A fake `gh` stands in for
// GitHub, so nothing real is touched.
//   Run: npm run check:automerge
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-automerge-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
process.env.FORKSPACE_AUTOMERGE_WAIT_MS = '20';
const bin = path.join(tmp, 'bin');
const log = path.join(tmp, 'gh.log');
const failFile = path.join(tmp, 'fail');
fs.mkdirSync(bin);
fs.writeFileSync(
  path.join(bin, 'gh'),
  `#!/bin/sh
echo "$*" >> "${log}"
case "$1 $2" in
  "auth token") echo tok ;;
  "api user") echo Me ;;
  "repo view") echo '{"squashMergeAllowed":false,"mergeCommitAllowed":true,"rebaseMergeAllowed":true}' ;;
  "pr merge") if [ -f "${failFile}" ]; then echo "GraphQL: Base branch policy prohibits the merge" >&2; exit 1; fi ;;
  *) exit 1 ;;
esac
`,
  { mode: 0o755 },
);
process.env.PATH = `${bin}:${process.env.PATH}`;

const { state } = await import('../server/store.ts');
const { autoMerge, notReady } = await import('../server/automerge.ts');
const { autoMergeLine } = await import('../shared/pr.ts');
type PrInfo = import('../shared/types.ts').PrInfo;

const merges = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('pr merge')) : []);
const wait = () => new Promise((r) => setTimeout(r, 40));
const url = 'https://github.com/me/app/pull/7';
const ready = (more: Partial<PrInfo> = {}): PrInfo => ({ url, number: 7, title: 'Add search', state: 'OPEN', checks: { failing: 0, pending: 0, passing: 3 }, bugs: 0, comments: 0, sha: 'a'.repeat(40), base: 'main', clean: true, author: 'me', ...more });

const now = Date.now();
const board: any = { id: 'b1', name: 'App', cwd: tmp, isolation: 'worktree', permissionMode: 'go', autoMerge: true, createdAt: now, links: [] };
state.boards.push(board);
const branch: any = { id: 'br1', boardId: 'b1', cwd: tmp, headNodeId: 'n1', prs: [ready()] };
state.branches.push(branch);
state.nodes.push({ id: 'n1', kind: 'turn', boardId: 'b1', branchId: 'br1', prompt: 'x', status: 'done', createdAt: now } as any);
const pr = () => branch.prs[0] as PrInfo;
/** Two reads, far enough apart. */
const twice = async () => {
  await autoMerge(branch);
  await wait();
  await autoMerge(branch);
};
let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;

// What counts as ready.
assert.equal(notReady(ready()), undefined);
for (const [what, p] of [
  ['a check running', ready({ checks: { failing: 0, pending: 1, passing: 2 } })],
  ['a check failing', ready({ checks: { failing: 1, pending: 0, passing: 2 } })],
  ['a comment', ready({ comments: 1 })],
  ['a bug bot thread', ready({ bugs: 1 })],
  ['changes asked', ready({ changesRequested: true })],
  ['approval missing', ready({ needsApproval: true })],
  ['a draft', ready({ draft: true })],
  ['not read in full', ready({ unread: 'checks' })],
  ['GitHub says it can’t merge', ready({ clean: undefined })],
  ['conflicts', ready({ conflicts: true })],
  ['from a fork', ready({ headRepo: 'them/app' })],
  ['waiting on you', ready({ chase: { handled: [], fixes: 0, need: 'Look at this' } as any })],
  ['already merged', ready({ state: 'MERGED' })],
] as const) {
  assert.ok(notReady(p), what);
  ok(`not ready: ${what}`);
}

// Off unless turned on, and only in Go mode.
board.autoMerge = undefined;
await twice();
assert.equal(merges().length, 0);
ok('switch off: nothing merged');
board.autoMerge = true;
board.permissionMode = 'acceptEdits';
await twice();
assert.equal(merges().length, 0);
ok('outside Go mode: nothing merged');
board.permissionMode = 'go';

// Someone else's pull request, or one an agent is still on.
branch.prs = [ready({ author: 'someone' })];
await twice();
assert.equal(merges().length, 0);
ok('someone else’s pull request: not merged');
branch.prs = [ready()];
(state.nodes[0] as any).status = 'running';
await twice();
assert.equal(merges().length, 0);
ok('agent still working: not merged');
(state.nodes[0] as any).status = 'done';

// Ready once is not enough: the same commit has to stay ready.
await autoMerge(branch);
assert.equal(merges().length, 0);
ok('first ready read: waits');
branch.prs = [ready({ sha: 'b'.repeat(40) })];
await wait();
await autoMerge(branch);
assert.equal(merges().length, 0);
ok('a new commit starts the wait again');
await wait();
await autoMerge(branch);
assert.deepEqual(merges(), [`pr merge ${url} --merge --match-head-commit ${'b'.repeat(40)}`]);
assert.ok(pr().autoMerge && !pr().autoMerge!.error);
ok('same commit still ready: merged, with the repo’s method and that exact commit');
assert.match(autoMergeLine({ ...pr(), state: 'MERGED' }) ?? '', /Forkspace merged it/);
ok('says Forkspace merged it');

// A failed merge is said, and not tried again on the same commit.
fs.writeFileSync(failFile, '');
branch.prs = [ready({ sha: 'c'.repeat(40) })];
await twice();
assert.equal(merges().length, 2);
assert.match(pr().autoMerge?.error ?? '', /Base branch policy/);
assert.match(autoMergeLine(pr()) ?? '', /couldn’t merge it: GraphQL: Base branch policy/);
ok('a refused merge: the reason is shown');
branch.prs = [{ ...pr(), error: undefined }];
await twice();
assert.equal(merges().length, 2);
ok('the same commit is not tried again');
fs.rmSync(failFile);
branch.prs = [{ ...pr(), sha: 'd'.repeat(40), error: undefined }];
await twice();
assert.equal(merges().length, 3);
ok('a new commit is tried again');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
