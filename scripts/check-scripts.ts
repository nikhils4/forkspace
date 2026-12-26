// Checks project scripts (server/scripts.ts): setup commands run in a new agent's worktree, a
// failure is reported (and stops the rest), a command that runs too long is stopped with all it
// started, and saved settings are cleaned. Uses throwaway repos only.
//   Run: npm run check:scripts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-scripts-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { addWorktree } = await import('../server/git.ts');
const { cleanRunScripts, cleanSetup, runSetup, setupLine, setupNote, suggestSetup } = await import('../server/scripts.ts');

const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;

const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
sh(repo, 'init', '-q', '-b', 'main');
fs.writeFileSync(path.join(repo, 'package-lock.json'), '{}');
fs.writeFileSync(path.join(repo, '.gitignore'), '.env\nmade.txt\n');
sh(repo, 'add', '.');
sh(repo, 'commit', '-qm', 'a');
// A file that's never committed, the way .env usually isn't.
fs.writeFileSync(path.join(repo, '.env'), 'SECRET=1\n');
const wt = path.join(tmp, 'home', 'worktrees', 'b', 'x');
await addWorktree(repo, wt, 'forkspace/x', sh(repo, 'rev-parse', 'HEAD'));
assert.ok(!fs.existsSync(path.join(wt, '.env')));

// Runs in the new copy, in order, with the project folder at hand.
const good = ['cp "$FORKSPACE_PROJECT/.env" .env', 'pwd > made.txt'];
const r1 = await runSetup(good, wt, { projectDir: repo });
assert.equal(r1.length, 2);
assert.ok(r1.every((r) => r.ok));
assert.equal(fs.readFileSync(path.join(wt, '.env'), 'utf8'), 'SECRET=1\n');
assert.equal(fs.realpathSync(fs.readFileSync(path.join(wt, 'made.txt'), 'utf8').trim()), fs.realpathSync(wt));
assert.ok(!fs.existsSync(path.join(repo, 'made.txt')), 'your own folder is untouched');
assert.match(setupLine(r1, 2), /^Setup done \(.+\): cp .*, pwd > made\.txt$/);
assert.match(setupNote(r1, good), /already ran in your copy/);
ok('setup runs in the new worktree, in order, with $FORKSPACE_PROJECT');

// A failure is reported with its output, and what comes after it doesn't run.
const bad = ['echo first', 'echo "no such thing" >&2; exit 3', 'touch never.txt'];
const r2 = await runSetup(bad, wt, { projectDir: repo });
assert.equal(r2.length, 2);
assert.equal(r2[1].ok, false);
assert.equal(r2[1].code, 3);
assert.match(r2[1].tail, /no such thing/);
assert.ok(!fs.existsSync(path.join(wt, 'never.txt')));
assert.equal(setupLine(r2, 3), 'Setup failed: echo "no such thing" >&2; exit 3 (exit 3). 1 more command did not run. The agent was told and can fix it.');
const note = setupNote(r2, bad);
assert.match(note, /exited with code 3/);
assert.match(note, /no such thing/);
assert.match(note, /`touch never\.txt`/);
ok('a failure is said in the chat and told to the agent with its output; the rest is skipped');

// Too long: stopped, children included.
const pidFile = path.join(tmp, 'child.pid');
const t0 = Date.now();
const r3 = await runSetup([`sleep 30 & echo $! > "${pidFile}"; wait`], wt, { projectDir: repo, timeoutMs: 400 });
assert.ok(Date.now() - t0 < 5000, 'stopped quickly');
assert.equal(r3[0].ok, false);
assert.equal(r3[0].timedOut, true);
await new Promise((res) => setTimeout(res, 200));
const pid = Number(fs.readFileSync(pidFile, 'utf8'));
assert.throws(() => process.kill(pid, 0), 'the sleep it started is gone too');
assert.match(setupLine(r3, 1, '', 400), /failed: .* \(stopped after under a second\)/);
assert.match(setupNote(r3, ['x'], '', 400), /was stopped after/);
ok('a command past its time is stopped, with everything it started');

// Stopping the agent stops its setup.
const ctl = new AbortController();
setTimeout(() => ctl.abort(), 200);
const t1 = Date.now();
const r4 = await runSetup(['sleep 30', 'touch after.txt'], wt, { projectDir: repo, signal: ctl.signal });
assert.ok(Date.now() - t1 < 5000);
assert.equal(r4.length, 1);
assert.ok(!fs.existsSync(path.join(wt, 'after.txt')));
ok('stopping the agent stops setup');

// Nothing saved: nothing runs.
assert.deepEqual(await runSetup([], wt, { projectDir: repo }), []);
assert.equal(setupNote([], []), '');
ok('no setup saved: nothing runs');

// Saved settings are cleaned on the way in.
assert.equal(cleanSetup('npm ci'), undefined);
assert.equal(cleanSetup(['  ', 5]), undefined);
assert.deepEqual(cleanSetup([' npm ci ', '', 7, 'x'.repeat(2000)]), ['npm ci', 'x'.repeat(1000)]);
assert.equal(cleanSetup(Array.from({ length: 50 }, (_, i) => `echo ${i}`))!.length, 20);
assert.deepEqual(cleanRunScripts([{ name: ' Dev ', cmd: ' npm run dev ' }, { cmd: 'npm test' }, { name: 'x' }, null, 'npm run lint']), [
  { name: 'Dev', cmd: 'npm run dev' },
  { name: 'npm test', cmd: 'npm test' },
]);
assert.equal(cleanRunScripts(Array.from({ length: 30 }, () => ({ name: 'a', cmd: 'b' })))!.length, 20);
assert.equal(cleanRunScripts({}), undefined);
ok('settings: strings only, length caps, at most 20');

// The suggestion comes from the lockfile, and is only a suggestion.
assert.equal(suggestSetup(repo), 'npm ci');
fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), '');
assert.equal(suggestSetup(repo), 'pnpm install --frozen-lockfile');
assert.equal(suggestSetup(path.join(tmp, 'home')), null);
ok('suggests from the lockfile');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${n} passed`);
