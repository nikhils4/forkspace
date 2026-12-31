// Checks where a new agent starts (git.ts latestBase): from the remote's newest commit when the
// folder is behind, and from the folder's own commit when it has unpushed work, went a different
// way, has no remote, or can't reach it. Uses throwaway repos only.
//   Run: npm run check:latest-base
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-latest-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { latestBase, addWorktree } = await import('../server/git.ts');

const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const commit = (dir: string, file: string) => (fs.writeFileSync(path.join(dir, file), file), sh(dir, 'add', '.'), sh(dir, 'commit', '-qm', file), sh(dir, 'rev-parse', 'HEAD'));
let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;

const remote = path.join(tmp, 'remote.git');
sh(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
const mine = path.join(tmp, 'mine');
const other = path.join(tmp, 'other');
sh(tmp, 'clone', '-q', remote, mine);
sh(mine, 'checkout', '-q', '-b', 'main');
commit(mine, 'a');
sh(mine, 'push', '-q', '-u', 'origin', 'main');
sh(tmp, 'clone', '-q', remote, other);

// Up to date: its own commit.
const a = sh(mine, 'rev-parse', 'HEAD');
assert.deepEqual(await latestBase(mine), { ref: a, behind: 0 });
ok('up to date: starts from the folder');

// Someone merged two commits on GitHub; the folder hasn't pulled.
commit(other, 'b');
const c = commit(other, 'c');
sh(other, 'push', '-q', 'origin', 'main');
await new Promise((r) => setTimeout(r, 0));
const got = await latestBase(path.join(mine, '.'));
assert.deepEqual(got, { ref: c, behind: 2 });
ok('behind: starts from the remote tip, 2 commits newer');
const wt = path.join(tmp, 'home', 'worktrees', 'x', 'y');
await addWorktree(mine, wt, 'forkspace/y', got.ref);
assert.equal(sh(wt, 'rev-parse', 'HEAD'), c);
assert.equal(sh(mine, 'rev-parse', 'HEAD'), a);
ok("the agent's copy has the new commits; your folder is left as it was");

// Fetched a moment ago (the box warmed it while you typed): reused, so Send doesn't wait on the network.
const f = commit(other, 'f');
sh(other, 'push', '-q', 'origin', 'main');
assert.deepEqual(await latestBase(mine, 60_000), { ref: c, behind: 2 });
ok('a fetch from the last minute is reused when asked');
assert.deepEqual(await latestBase(mine), { ref: f, behind: 3 });
ok('without asking, it fetches again and sees the newest push');
assert.deepEqual(await latestBase(mine, 60_000), { ref: f, behind: 3 });
ok('reuse counts from the newest fetch');

// Unpushed work in the folder (after pulling): keeps its own commit.
sh(mine, 'pull', '-q', '--ff-only');
const d = commit(mine, 'd');
assert.deepEqual(await latestBase(mine + '/'), { ref: d, behind: 0 });
ok('ahead (unpushed commits): starts from the folder');

// Went different ways: keeps its own commit.
commit(other, 'e');
sh(other, 'push', '-q', 'origin', 'main');
assert.deepEqual(await latestBase(path.resolve(mine, '..', 'mine')), { ref: d, behind: 0 });
ok('diverged: starts from the folder');

// No remote at all.
const lone = path.join(tmp, 'lone');
fs.mkdirSync(lone);
sh(lone, 'init', '-q', '-b', 'main');
const l = commit(lone, 'x');
assert.deepEqual(await latestBase(lone), { ref: l, behind: 0 });
ok('no remote: starts from the folder');

// A remote it can't reach (offline): starts from the folder, quickly.
const off = path.join(tmp, 'off');
sh(tmp, 'clone', '-q', remote, off);
sh(off, 'remote', 'set-url', 'origin', path.join(tmp, 'gone.git'));
const o = sh(off, 'rev-parse', 'HEAD');
const t0 = Date.now();
assert.deepEqual(await latestBase(off), { ref: o, behind: 0 });
assert.ok(Date.now() - t0 < 11_000);
ok("can't reach the remote: starts from the folder");

// A branch with no upstream: compares with the remote's default branch.
const feat = path.join(tmp, 'feat');
sh(tmp, 'clone', '-q', remote, feat);
sh(feat, 'checkout', '-q', '-b', 'scratch', 'HEAD~1');
const tipNow = sh(feat, 'rev-parse', 'origin/main');
assert.deepEqual((await latestBase(feat)).ref, tipNow);
ok('no upstream: uses the remote default branch when the folder is behind it');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
