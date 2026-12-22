// Checks agents that work in several projects: each extra project that uses worktrees gets its own
// copy on the agent's branch name (its own folder untouched), a same-folder project lends its folder,
// Home and the main project are skipped, the agent is told where each one is, a failure cleans up
// what it made, and closing the agent removes the copies once nothing uses them.
//   Run: npm run check:also
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-also-')));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { state } = await import('../server/store.ts');
await import('../server/threads.ts');
const { alsoFor, alsoNote, pruneBranches } = await import('../server/runner.ts');

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const repo = (name: string) => {
  const d = path.join(tmp, name);
  fs.mkdirSync(d);
  git(d, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(d, 'a.txt'), name);
  git(d, 'add', '.');
  git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one');
  return d;
};
const web = repo('web'), api = repo('api'), notes = path.join(tmp, 'notes');
fs.mkdirSync(notes);
const now = Date.now();
const board = (id: string, cwd: string, more: any = {}) => ({ id, name: id, cwd, repoRoot: cwd, isolation: 'worktree', permissionMode: 'default', createdAt: now, links: [], ...more });
state.boards.push(board('web', web) as any, board('api', api) as any, board('notes', notes, { isolation: 'none', repoRoot: undefined }) as any, board('home', os.homedir(), { home: true, isolation: 'none' }) as any);
const main = state.boards[0];
const branch: any = { id: 'br1', boardId: 'web', cwd: path.join(tmp, 'wt-web'), gitBranch: 'forkspace/br1' };

const also = await alsoFor(main, branch, ['api', 'notes', 'home', 'web', 'api', 'gone']);
assert.deepEqual(also.map((a) => a.boardId), ['api', 'notes']);
ok('main project, Home, repeats and unknown projects are skipped');
const a = also[0];
assert.ok(a.worktree && fs.existsSync(path.join(a.worktree, 'a.txt')));
assert.equal(git(a.worktree!, 'rev-parse', '--abbrev-ref', 'HEAD'), 'forkspace/br1');
assert.equal(git(api, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
assert.equal(git(api, 'status', '--porcelain'), '');
ok('a worktree project gets its own copy on the agent’s branch; its own folder stays on main, untouched');
assert.equal(also[1].cwd, notes);
assert.equal(also[1].worktree, undefined);
ok('a same-folder project lends its folder');
branch.also = also;
const told = alsoNote(main as any, branch);
assert.match(told, /also in:/);
assert.ok(told.includes(a.cwd) && told.includes(notes) && /its own copy for you/.test(told));
ok('the agent is told where each project is');
assert.equal(alsoNote(main as any, { ...branch, also: undefined }), '');
ok('one project: nothing extra is said');
assert.match(told, /review_changes with folder set to it/);
ok('the agent is told to review each project before pushing it');

// review_changes reads the repo it was given, else the one the agent is in now, each with its own project.
const { reviewTarget } = await import('../server/review.ts');
const { markReviewed, noteWorkingIn, pushGate } = await import('../server/reviewgate.ts');
const task: any = { id: 'br9', boardId: 'web', cwd: web, also };
const at = async (folder?: string) => {
  const t = await reviewTarget(main, task, folder);
  return 'error' in t ? t : { cwd: t.cwd, board: t.board.id, foreign: !!t.foreign };
};
assert.deepEqual(await at(), { cwd: web, board: 'web', foreign: false });
ok('nothing said and no tool used yet: the chat’s own folder');
noteWorkingIn('br9', a.cwd);
assert.deepEqual(await at(), { cwd: a.cwd, board: 'api', foreign: false });
fs.mkdirSync(path.join(a.cwd, 'deep'));
noteWorkingIn('br9', path.join(a.cwd, 'deep'));
assert.deepEqual(await at(), { cwd: a.cwd, board: 'api', foreign: false });
ok('the agent moved into another project’s copy (or a folder in it): that project is reviewed, with its own settings');
assert.deepEqual(await at(web), { cwd: web, board: 'web', foreign: false });
ok('a folder given wins over where the agent is');
assert.deepEqual(await at('.'), { cwd: a.cwd, board: 'api', foreign: false });
assert.deepEqual(await at('..'), { cwd: a.cwd, board: 'api', foreign: false });
ok('a relative folder is from where the agent is now, as in its shell');
const error = async (folder: string) => ((await at(folder)) as { error?: string }).error ?? '';
assert.match(await error(path.join(tmp, 'nope')), /no folder/);
assert.match(await error(notes), /isn't in a git repo/);
ok('a folder that isn’t there, or isn’t a git repo, is said plainly');
noteWorkingIn('br9', notes);
assert.deepEqual(await at(), { cwd: web, board: 'web', foreign: false });
ok('working somewhere with no repo: the chat’s own folder');
const loose = repo('loose');
assert.deepEqual(await at(loose), { cwd: loose, board: 'web', foreign: true });
ok('a repo outside every project is still reviewed, without this project’s rules');
const vendored = path.join(a.cwd, 'vendor-lib');
fs.mkdirSync(vendored);
git(vendored, 'init', '-q', '-b', 'main');
assert.deepEqual(await at(vendored), { cwd: vendored, board: 'web', foreign: true });
fs.rmSync(vendored, { recursive: true, force: true });
ok('a repo of its own inside a project’s folder is that repo, not the project around it');

// The push gate goes by the repo being pushed: a clean review of one repo lets only that one through.
const commit = (dir: string) => {
  fs.writeFileSync(path.join(dir, 'b.txt'), 'new');
  git(dir, 'add', '.');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'two');
};
git(web, 'checkout', '-q', '-b', 'feat');
commit(web);
commit(a.worktree!);
assert.equal(pushGate(web)?.decision, 'deny');
assert.equal(pushGate(a.worktree!)?.decision, 'deny');
assert.ok(pushGate(a.worktree!)!.reason.includes(`folder set to ${git(a.worktree!, 'rev-parse', '--show-toplevel')}`));
markReviewed(git(a.worktree!, 'rev-parse', '--show-toplevel'), { base: 'main', snap: git(a.worktree!, 'rev-parse', 'HEAD'), open: [] });
assert.equal(pushGate(a.worktree!), null);
assert.equal(pushGate(path.join(a.cwd, 'deep')), null);
assert.equal(pushGate(web)?.decision, 'deny');
ok('reviewing the second repo lets its push through, and the first repo still waits for its own review');
ok('a held push names the repo to review');
git(web, 'checkout', '-q', 'main');

// A project that can't be copied: what was made is removed and the reason is clear.
fs.writeFileSync(path.join(tmp, 'broken'), '');
state.boards.push(board('broken', path.join(tmp, 'broken')) as any);
await assert.rejects(alsoFor(main, { ...branch, id: 'br2', gitBranch: 'forkspace/br2' }, ['api', 'broken']), /Couldn.t set up broken/);
assert.ok(!fs.existsSync(path.join(process.env.FORKSPACE_HOME!, 'worktrees', 'api', 'br2')));
ok('a failure removes the copies it already made');

// Closing: once no step uses the branch, its copies go too, but not while another branch shares them.
const fork: any = { id: 'br3', boardId: 'web', cwd: branch.cwd, also };
state.branches.push(branch, fork);
state.nodes.push({ id: 'n3', kind: 'turn', boardId: 'web', branchId: 'br3', parentId: null, prompt: '', events: [], status: 'done', createdAt: now } as any);
await pruneBranches();
assert.ok(fs.existsSync(a.worktree!));
ok('a branch still using the copy keeps it');
state.nodes.length = 0;
await pruneBranches();
assert.ok(!fs.existsSync(a.worktree!));
assert.ok(fs.existsSync(notes));
ok('closed for good: the copy is removed, a lent folder is left alone');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
