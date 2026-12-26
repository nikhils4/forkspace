// Checks @file mentions: the folder's list (git and not), the cap, paths outside the folder refused,
// the picker's ranking and the note the agent gets.
//   Run: npm run check:mentions
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mentionAt, mentionText, parseMentions, rankMentions } from '../shared/mentions.ts';
import { MENTION_CAP, mentionList, mentionNote, mentionPaths, resolveMention } from '../server/mentions.ts';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-mentions-')));
let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;
const put = (root: string, rel: string, text = 'x\n') => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

try {
  // A git folder: tracked and untracked files, ignored ones left out.
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  put(repo, '.gitignore', 'secret.log\n');
  put(repo, 'src/app.ts', 'export const a = 1;\n');
  put(repo, 'src/lib/util.ts');
  put(repo, 'my notes.md', 'hello\n');
  execFileSync('git', ['add', '.'], { cwd: repo });
  put(repo, 'new.txt');
  put(repo, 'secret.log');
  const list = await mentionPaths(repo);
  assert.ok(list.includes('src/app.ts') && list.includes('src/lib/util.ts') && list.includes('new.txt'));
  assert.ok(!list.includes('secret.log'), 'ignored file listed');
  assert.ok(list.includes('src/') && list.includes('src/lib/'), 'folders missing');
  ok('git folder: tracked + untracked, ignored left out, folders added');

  // Cached: a new file shows up only after the cache runs out.
  put(repo, 'later.ts');
  assert.ok(!(await mentionPaths(repo)).includes('later.ts'));
  ok('list is cached per folder');

  // Not git: a walk that skips node_modules and never follows a link out.
  const plain = path.join(tmp, 'plain');
  const outside = path.join(tmp, 'outside');
  put(plain, 'a/b.txt');
  put(plain, 'node_modules/x/index.js');
  put(outside, 'private.txt', 'secret\n');
  fs.symlinkSync(outside, path.join(plain, 'link'));
  fs.symlinkSync(path.join(outside, 'private.txt'), path.join(plain, 'leak.txt'));
  const pl = await mentionPaths(plain);
  assert.ok(pl.includes('a/b.txt') && pl.includes('a/'));
  assert.ok(!pl.some((p) => p.startsWith('node_modules') || p.startsWith('link')));
  ok('plain folder: walked, node_modules skipped, linked folders not followed');

  // The cap: a big folder sends the first part, and is searched whole with q.
  const big = path.join(tmp, 'big');
  fs.mkdirSync(big);
  for (let d = 0; d < 21; d++) {
    fs.mkdirSync(path.join(big, `d${d}`));
    for (let f = 0; f < 1000; f++) fs.writeFileSync(path.join(big, `d${d}`, `f${f}.txt`), '');
  }
  put(big, 'zz/needle.ts');
  const t0 = Date.now();
  const bl = await mentionList(big);
  assert.equal(bl.paths.length, MENTION_CAP);
  assert.equal(bl.truncated, true);
  const found = await mentionList(big, 'needle');
  assert.equal(found.paths[0], 'zz/needle.ts');
  ok(`cap: ${MENTION_CAP} sent of ${(await mentionPaths(big)).length}, the rest found by search (${Date.now() - t0} ms)`);
  const t1 = Date.now();
  rankMentions(await mentionPaths(big), 'f99');
  const ms = Date.now() - t1;
  assert.ok(ms < 50, `ranking took ${ms} ms`);
  ok(`ranking 21k paths takes ${ms} ms`);

  // Paths outside the folder are refused.
  assert.equal(resolveMention(repo, '../outside/private.txt'), null);
  assert.equal(resolveMention(repo, path.join(outside, 'private.txt')), null);
  assert.equal(resolveMention(plain, 'leak.txt'), null);
  assert.equal(resolveMention(plain, 'link/private.txt'), null);
  assert.equal(resolveMention(repo, 'nope.ts'), null);
  assert.equal(resolveMention(repo, '.'), null);
  assert.deepEqual(resolveMention(repo, 'src')?.rel, 'src/');
  ok('outside paths, links out, missing files and the folder itself refused');
  assert.equal(mentionNote(plain, 'look at @leak.txt and @../outside/private.txt'), '');
  ok('no note for a link pointing outside');

  // Parsing and typing.
  assert.deepEqual(parseMentions('fix @src/app.ts, then @"my notes.md" and @src/ (not me@x.com)'), ['src/app.ts', 'my notes.md', 'src/']);
  assert.deepEqual(mentionAt('see @sr', 7), { start: 4, q: 'sr' });
  assert.deepEqual(mentionAt('see @"my no', 11), { start: 4, q: 'my no' });
  assert.equal(mentionAt('mail me@x', 9), null);
  assert.equal(mentionAt('@a b', 4), null);
  assert.equal(mentionText('my notes.md'), '@"my notes.md"');
  ok('mentions parsed (quotes, folders, trailing comma, emails left alone)');
  const r = rankMentions(['README.md', 'src/', 'src/app.ts', 'src/lib/', 'src/lib/util.ts', 'docs/app-notes.md'], 'app');
  assert.equal(r[0], 'src/app.ts');
  assert.deepEqual(rankMentions(['b.ts', 'a/', 'a/x.ts', 'c.md'], ''), ['a/', 'b.ts', 'c.md']);
  assert.deepEqual(rankMentions(['src/', 'src/a.ts', 'src/lib/', 'src/lib/b.ts', 'srcx.ts'], 'src/').slice(0, 2), ['src/a.ts', 'src/lib/']);
  assert.equal(rankMentions(['src/lib/util.ts', 'scripts/run.sh'], 'slu')[0], 'src/lib/util.ts');
  ok('ranking: name matches first, top level when empty, folder contents shallow first, fuzzy');

  // The agent's note.
  put(repo, 'big.txt', 'y'.repeat(10_000));
  const note = mentionNote(repo, 'fix @src/app.ts and @"my notes.md", see @src/lib/ and @big.txt, @gone.ts');
  assert.ok(note.startsWith(`\n\n[Files the person pointed at, relative to ${repo}:\n- src/app.ts\n- my notes.md\n- src/lib/ (folder)\n- big.txt\nThe small ones`));
  assert.ok(note.includes('<file path="src/app.ts">\nexport const a = 1;\n</file>'));
  assert.ok(note.includes('<file path="my notes.md">\nhello\n</file>'));
  assert.ok(!note.includes('yyyy') && !note.includes('gone.ts'));
  ok('note lists every mention, inlines only small files, skips missing ones');
  assert.equal(mentionNote(repo, 'nothing here, mail a@b.com'), '');
  ok('no mentions, no note');
  console.log(`\n${n} checks passed`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
