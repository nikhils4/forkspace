// Checks what agents are told about their machine's tools: gh's version against the minimum (one
// named constant), the warning a new chat shows when gh is too old, the cloud agent's plain list
// (gh and its sign-in, no Docker, no root), and that the safety hook remembers which folder each
// chat's agent is working in, which review_changes reviews when it isn't told.
//   Run: npm run check:tools
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.FORKSPACE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-tools-'));
const { MIN_GH_VERSION, ghVersionOf, ghWarning, keptCheck, olderThan, readGh, toolsNote } = await import('../server/toolcheck.ts');
const { whatChanged } = await import('../server/runner.ts');
const { hooksFor } = await import('../server/guard.ts');
const { workingFolder } = await import('../server/reviewgate.ts');

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;

assert.equal(ghVersionOf('gh version 2.46.0 (2024-03-20)\nhttps://github.com/cli/cli/releases/tag/v2.46.0\n'), '2.46.0');
assert.equal(ghVersionOf('command not found'), undefined);
ok('gh --version is read');
assert.ok(olderThan('2.46.0', MIN_GH_VERSION));
assert.ok(olderThan('2.98.9', '2.99.0'));
assert.ok(!olderThan(MIN_GH_VERSION, MIN_GH_VERSION));
assert.ok(!olderThan('2.100.0', '2.99.0'));
assert.ok(!olderThan('3.0.0', '2.99.0'));
ok('versions compare by number, not as text (2.100 is newer than 2.99)');

// What gh's own commands print, read into version, sign-in and account.
const V = { ok: true, out: 'gh version 2.102.0 (2026-11-02)\nhttps://github.com/cli/cli/releases/tag/v2.102.0\n' };
const TOKEN = { ok: true, out: 'gho_x\n' };
const IN = { ok: true, out: '\ngithub.com\n  ✓ Logged in to github.com account octo (keyring)\n  - Active account: true\n' };
const REFUSED = { ok: false, out: '\ngithub.com\n  X Failed to log in to github.com account octo (keyring)\n  - The token in keyring is invalid.\n' };
const NONE = { ok: false, out: '\nYou are not logged into any accounts on github.com\n' };
const SILENT = { ok: false, out: '\n' };
assert.deepEqual(readGh(V, TOKEN, IN), { version: '2.102.0', signedIn: true, account: 'octo' });
ok('signed in: version and account');
const before = { version: '2.102.0', signedIn: true, account: 'octo' };
assert.deepEqual(readGh(V, TOKEN, REFUSED), { version: '2.102.0', signedIn: true, account: 'octo', refused: true });
assert.match(toolsNote({ gh: readGh(V, TOKEN, REFUSED), docker: { cli: false, daemon: false }, root: false }, true), /didn't accept that login.*sign in again/);
ok('GitHub turned the login down (expired, revoked, or unreachable): the agent hears it may need a new sign-in');
assert.deepEqual(readGh(V, TOKEN, SILENT, before), before);
assert.deepEqual(readGh(V, TOKEN, SILENT), { version: '2.102.0', signedIn: true, account: undefined });
assert.deepEqual(readGh(V, { ok: false, out: '\n\n' }, SILENT, before), before);
const turnedDown = readGh(V, TOKEN, REFUSED);
assert.equal(readGh(V, TOKEN, SILENT, turnedDown)?.refused, undefined);
assert.equal(readGh(V, TOKEN, IN, turnedDown)?.refused, undefined);
ok('a check that said nothing (timed out): the last version, sign-in and account stand; a login turned down is only said when GitHub says so');
assert.deepEqual(readGh(V, { ok: false, out: '\nno oauth token found for github.com\n' }, NONE, before), { version: '2.102.0', signedIn: false, account: undefined });
ok('no saved login: not signed in');
assert.deepEqual(readGh(V, TOKEN, { ok: false, out: 'unknown flag: --active\n\nUsage:  gh auth status [flags]\n' }), { version: '2.102.0', signedIn: true, account: undefined });
ok('a gh too old for --active: signed in from the saved login');
assert.equal(readGh(SILENT, TOKEN, IN, before)?.version, '2.102.0');
assert.equal(readGh(SILENT, TOKEN, IN), undefined);
assert.equal(readGh(null, null, null, before), undefined);
ok('gh --version gave no answer: the last version is kept; not installed: no gh');

const old = { gh: { version: '2.46.0', signedIn: true, account: 'octo' }, docker: { cli: false, daemon: false }, root: false };
const fresh = { ...old, gh: { ...old.gh, version: MIN_GH_VERSION } };
assert.match(ghWarning(old, true), /gh 2\.46\.0 is older than 2\.99\.0.*Settings → Cloud/);
assert.match(ghWarning(old, false), /Update it here, or in Settings → Updates/);
assert.equal(ghWarning(fresh, true), '');
assert.equal(ghWarning({ ...old, gh: undefined }, false), '');
ok('a new chat warns when gh is too old, with the way to update it there; nothing when it is new enough or not installed');

const cloud = toolsNote(old, true);
assert.match(cloud, /gh 2\.46\.0: signed in to GitHub as octo/);
assert.match(cloud, /gh pr edit --attach .* isn't there/);
assert.match(cloud, /Docker: not here, and it will not be/);
assert.match(cloud, /No root and no sudo/);
assert.doesNotMatch(toolsNote(fresh, true), /--attach/);
assert.match(toolsNote({ ...fresh, gh: { version: MIN_GH_VERSION, signedIn: false } }, true), /not signed in/);
assert.match(toolsNote({ ...fresh, docker: { cli: true, daemon: true } }, true), /Docker: works here/);
ok('a cloud agent is told plainly what it has: gh, its version and sign-in, no Docker, no root');
assert.equal(toolsNote(fresh, false), '');
assert.match(toolsNote(old, false), /older than 2\.99\.0/);
ok('on a Mac the agent hears only about a gh too old for screenshots');

// Kept a few minutes: only the first call waits; a stale answer comes back at once while it's checked again,
// except a gh too old, which may have just been updated.
let calls = 0;
let answer: any = old;
const kept = keptCheck(async () => (calls++, answer), -1);
assert.equal((await kept()).gh?.version, '2.46.0');
answer = fresh;
assert.equal((await kept()).gh?.version, MIN_GH_VERSION);
ok('a stale "gh too old" waits for the fresh check, so an update just made shows at once');
answer = { ...fresh, docker: { cli: true, daemon: true } };
assert.equal((await kept()).docker.daemon, false);
await new Promise((r) => setTimeout(r, 0));
assert.equal((await kept()).docker.daemon, true);
assert.equal(calls, 4);
ok('otherwise the last answer comes back at once and the new one is there for the next chat');
const forever = keptCheck(async () => (calls++, answer));
await forever();
await forever();
assert.equal(calls, 5);
ok('within a few minutes it is not checked again');
answer = { ...fresh, docker: { cli: true, daemon: false } };
assert.equal((await forever(true)).docker.daemon, false);
assert.equal(calls, 6);
ok('asked for now (just after updating git and gh), it checks again and waits for that answer');

// An ongoing chat hears when the tools note changes: a new subject, a changed one, one that went away.
const told = (tools: string) => ({ rules: 'r', tools });
const step = (was: Record<string, string> | undefined, now: Record<string, string>) =>
  whatChanged({ told: Object.fromEntries(Object.entries(now).map(([k, v]) => [k, `#${v}`])) } as any, { told: was && Object.fromEntries(Object.entries(was).map(([k, v]) => [k, `#${v}`])) } as any, now, false);
assert.match(step({ rules: 'r' }, told('gh too old')), /instructions from here on\..*\ngh too old\]/);
assert.doesNotMatch(step({ rules: 'r' }, told('gh too old')), /summed up/);
ok('a chat from before the tools note gets it as a new instruction, not as "summed up"');
assert.equal(step({ rules: 'r' }, told('')), '');
ok('nothing to say about tools: nothing is added');
assert.match(step(told('gh too old'), told('')), /note about the tools here no longer applies/);
ok('gh updated since: the agent hears the old note no longer applies');
assert.match(step({}, told('gh too old')), /summed up\..*\nr\n\ngh too old\]/);
ok('a summed-up chat gets every instruction again');

const [hook] = hooksFor(() => ({ chat: 'line1' })).PreToolUse![0].hooks;
await hook({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/work/snappy' } as any, undefined, { signal: new AbortController().signal });
assert.equal(workingFolder('line1'), '/work/snappy');
await hook({ tool_name: 'mcp__forkspace__review_changes', tool_input: {}, cwd: '/work/42' } as any, undefined, { signal: new AbortController().signal });
assert.equal(workingFolder('line1'), '/work/42');
ok('the safety hook remembers the folder each chat’s agent is working in');

console.log(`\nAll ${n} passed`);
process.exit(0);
