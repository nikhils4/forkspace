// Checks how Forkspace keeps git and gh up to date: it updates only the copy agents really run, and
// only when that copy is Homebrew's; anything else gets the command that fixes it. Also when the daily
// update is due, and the lines Settings shows after an update or a failure.
//   Run: npm run check:toolupdate
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.FORKSPACE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-toolupdate-'));
const { DAY, autoDue, brewError, onPath, toolRow, updatedNote } = await import('../server/toolupdate.ts');

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;

const P = '/opt/homebrew';
const gh = (installed: string[], stable = '2.108.0') => ({ name: 'gh', versions: { stable }, installed: installed.map((version) => ({ version })) });
const inCellar = { path: `${P}/Cellar/gh/2.83.2/bin/gh`, version: '2.83.2' };

assert.deepEqual(toolRow('gh', inCellar, gh(['2.83.2']), P), { name: 'gh', version: '2.83.2', brew: true, latest: '2.108.0' });
ok('Homebrew’s gh behind Homebrew’s newest: Forkspace can update it');
assert.deepEqual(toolRow('gh', { ...inCellar, version: '2.108.0' }, gh(['2.108.0']), P), { name: 'gh', version: '2.108.0', brew: true });
assert.equal(toolRow('git', { path: `${P}/Cellar/git/2.98.0/bin/git`, version: '2.98.0' }, { name: 'git', versions: { stable: '2.98.0' }, installed: [{ version: '2.98.0_1' }] }, P).latest, undefined);
ok('up to date, also when Homebrew rebuilt it (2.98.0_1 is still 2.98.0)');
assert.equal(toolRow('gh', { ...inCellar, version: '2.100.0' }, gh(['2.100.0'], '2.99.0'), P).latest, undefined);
ok('versions compare by number: 2.100 is not older than 2.99');

const apple = toolRow('git', { path: '/usr/bin/git', version: '2.39.5' }, { name: 'git', versions: { stable: '2.98.0' }, installed: [] }, P);
assert.equal(apple.brew, false);
assert.equal(apple.latest, undefined);
assert.match(apple.why!, /Apple’s copy/);
assert.equal(apple.command, 'brew install git');
ok('Apple’s git is left alone, with the command that puts git in Homebrew’s hands');
const shadowed = toolRow('git', { path: '/usr/bin/git', version: '2.39.5' }, { name: 'git', versions: { stable: '2.98.0' }, installed: [{ version: '2.98.0' }] }, P);
assert.equal(shadowed.brew, false);
assert.match(shadowed.why!, /finds \/usr\/bin\/git first on its PATH\. Put \/opt\/homebrew\/bin before it/);
ok('Homebrew has git, but agents run another one: it says so, instead of updating a copy nobody uses');
assert.deepEqual(toolRow('gh', {}, gh([]), P), { name: 'gh', version: undefined, brew: false, why: 'Not installed.', command: 'brew install gh' });
ok('gh not installed: the command to install it');
const noBrew = toolRow('gh', inCellar, undefined, undefined);
assert.equal(noBrew.brew, false);
assert.match(noBrew.why!, /Homebrew isn’t on this Mac/);
assert.match(noBrew.command!, /Homebrew\/install/);
ok('no Homebrew: nothing is updated, and it says how to get Homebrew');

const now = Date.now();
assert.ok(autoDue({}, now));
assert.ok(!autoDue({ toolsLast: { at: now - DAY + 60_000, ok: true, note: '', auto: true } }, now));
assert.ok(autoDue({ toolsLast: { at: now - DAY, ok: false, note: '', auto: true } }, now));
assert.ok(!autoDue({ toolsAutoOff: true }, now));
ok('the daily update runs once a day, also after a failed one, and never when it is switched off');

assert.equal(updatedNote([{ name: 'gh', version: '2.83.2', latest: '2.108.0', brew: true }, { name: 'git', latest: '2.98.0', brew: true }]), 'Updated gh 2.83.2 → 2.108.0 and git to 2.98.0');
assert.equal(brewError({ ok: false, out: '', err: '==> Upgrading gh\nError: Could not resolve host: ghcr.io\n' }), 'Could not resolve host: ghcr.io');
assert.equal(brewError({ ok: false, out: '', err: 'killed' }), 'Homebrew stopped with an error.');
assert.equal(brewError(null), 'Homebrew could not be started.');
ok('Settings says what changed, or Homebrew’s own reason it failed');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-path-'));
const [a, b] = ['a', 'b'].map((d) => (fs.mkdirSync(path.join(dir, d)), path.join(dir, d)));
fs.writeFileSync(path.join(a, 'gh'), '');
fs.writeFileSync(path.join(b, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
fs.mkdirSync(path.join(a, 'git'));
assert.equal(onPath('gh', [a, b].join(path.delimiter)), path.join(b, 'gh'));
assert.equal(onPath('git', [a, b].join(path.delimiter)), undefined);
ok('the gh agents run is the first one on PATH that can run (not a plain file or a folder)');

console.log(`\nAll ${n} passed`);
process.exit(0);
