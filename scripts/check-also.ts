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
