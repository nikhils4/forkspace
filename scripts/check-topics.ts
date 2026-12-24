// Checks the sidebar's topic words: which agents get one (named, still listed, no word for their
// current name), that the model's word is made safe, that a renamed agent is named again, and that
// a failed call changes nothing. With LIVE=1 it also asks Haiku for real, once, on a made-up list.
//   Run: npm run check:topics
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-topics-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { state } = await import('../server/store.ts');
const { needTopics, tidyTopic, topicsInUse, nameTopics } = await import('../server/topics.ts');

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;
const now = Date.now();
state.boards.push({ id: 'web', name: 'site', cwd: tmp, createdAt: now, links: [] } as any);
const turn = (id: string, title: string, prompt: string, more: any = {}) =>
  state.nodes.push({ id, kind: 'turn', boardId: 'web', branchId: 'x', parentId: null, prompt, title, events: [], status: 'done', createdAt: now, ...more } as any);
const node = (id: string) => state.nodes.find((x) => x.id === id) as any;
turn('a', 'Hold stock during checkout', 'Reserve stock while a shopper is paying');
turn('b', 'Gift cards end to end', 'Add gift cards to checkout');
turn('c', '', 'no name yet');
turn('d', 'Old work', 'done already', { completed: true });
turn('e', 'Thrown away', 'x', { discarded: true });
turn('f', 'A later step', 'x', { parentId: 'a' });
turn('g', 'Put away', 'still listed under its project', { shelf: { to: 'idle', at: now } });
turn('h', 'Has its word', 'x', { topic: 'search', topicFor: 'Has its word' });

assert.deepEqual(needTopics().map((a) => a.id).sort(), ['a', 'b', 'g']);
ok('named, listed agents without a word for their name: put away ones too, not finished, discarded, later steps or unnamed');
node('h').title = 'Search ranks bridal sets';
assert.ok(needTopics().some((a) => a.id === 'h'));
ok('a renamed agent is named again');

assert.equal(tidyTopic(' "Checkout." '), 'checkout');
assert.equal(tidyTopic('Gift-cards'), 'gift-cards');
assert.equal(tidyTopic('two words'), '');
assert.equal(tidyTopic('averyveryverylongword'), '');
assert.equal(tidyTopic(undefined), '');
ok('words tidied: lower case, one word, short; anything else dropped');
assert.deepEqual(topicsInUse(), ['search']);
ok('words in use are offered again');

if (!process.env.LIVE) {
  process.env.FORKSPACE_TOPICS = 'off';
  await nameTopics();
  assert.equal(node('a').topic, undefined);
  assert.equal(node('h').topic, 'search');
  ok('switched off: nothing changes');
} else {
  const t0 = Date.now();
  await nameTopics();
  console.log(state.nodes.filter((x: any) => !x.parentId).map((x: any) => `  ${x.id} ${x.title || '(no name)'} → ${x.topic ?? '-'}`).join('\n'), `\n  (${Date.now() - t0} ms)`);
  assert.ok(node('a').topic && node('b').topic, 'named');
  assert.equal(node('a').topicFor, 'Hold stock during checkout');
  assert.equal(node('c').topic, undefined);
  assert.equal(needTopics().length, 0);
  ok('live: every named agent got a word, and nothing is left to ask');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
