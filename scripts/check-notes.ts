// Notes on answers: the waiting ones go with the next message, each under its part, and come back for the chat.
// Run: npm run check:notes
import assert from 'node:assert/strict';
import { NOTES_HEAD, NOTES_ONLY, notesBlock, notesFor, parseNotes, splitNotes } from '../shared/notes.ts';
import type { TurnNode } from '../shared/types.ts';

let passed = 0;
const t = (name: string, fn: () => void) => (fn(), passed++, console.log('ok', name));
const step = (id: string, parentId: string | null, comments: TurnNode['comments'] = []) => ({ kind: 'turn', id, parentId, comments }) as unknown as TurnNode;
const nodes = new Map<string, TurnNode>();
const add = (n: TurnNode) => nodes.set(n.id, n);
add(step('a', null, [{ id: 'n1', text: 'This is wrong, we use Postgres', at: 1, quote: 'We store it in MongoDB' }]));
add(step('b', 'a', [
  { id: 'n2', text: 'Keep this', at: 2, quote: 'Retry three times\nthen give up' },
  { id: 'c1', text: 'a plain comment', at: 3 },
  { id: 'n3', text: 'already sent', at: 4, quote: 'old', done: true, sentIn: 'b' },
]));
add(step('x', null, [{ id: 'n9', text: 'other chat', at: 5, quote: 'elsewhere' }]));
const get = (id: string) => nodes.get(id);

t('notes come from this step and the ones before it, oldest first', () => {
  assert.deepEqual(notesFor(get, 'b').map((x) => x.c.id), ['n1', 'n2']);
});
t('plain comments, sent notes and other chats stay out', () => {
  const ids = notesFor(get, 'b').map((x) => x.c.id);
  for (const id of ['c1', 'n3', 'n9']) assert.ok(!ids.includes(id));
  assert.deepEqual(notesFor(get, null), []);
});
t('the agent reads each note under its quoted part', () => {
  const block = notesBlock(notesFor(get, 'b'));
  assert.ok(block.startsWith(`\n\n${NOTES_HEAD}`));
  assert.match(block, /1\.\n> We store it in MongoDB\n\nThis is wrong, we use Postgres/);
  assert.match(block, /2\.\n> Retry three times\n> then give up\n\nKeep this/);
  assert.equal(notesBlock([]), '');
});
t('the chat splits a message back into what you typed and your notes', () => {
  const msg = 'Fix the storage part' + notesBlock(notesFor(get, 'b'));
  const { text, notes } = splitNotes(msg);
  assert.equal(text, 'Fix the storage part');
  assert.deepEqual(parseNotes(notes!), [
    { quote: 'We store it in MongoDB', text: 'This is wrong, we use Postgres' },
    { quote: 'Retry three times\nthen give up', text: 'Keep this' },
  ]);
});
t('a message of notes only shows just the notes', () => {
  const { text, notes } = splitNotes(NOTES_ONLY + notesBlock(notesFor(get, 'a')));
  assert.equal(text, '');
  assert.equal(parseNotes(notes!).length, 1);
});
t('a message without notes is left alone', () => {
  assert.deepEqual(splitNotes('Just a message\n\n1.\n> a quote'), { text: 'Just a message\n\n1.\n> a quote' });
});
t('a note whose text has numbered lines still reads back as one note', () => {
  const n = step('m', null, [{ id: 'k', text: 'Two things:\n1. rename\n2. test', at: 1, quote: 'the function' }]);
  const back = parseNotes(splitNotes('go' + notesBlock(notesFor((id) => (id === 'm' ? n : undefined), 'm'))).notes!);
  assert.deepEqual(back, [{ quote: 'the function', text: 'Two things:\n1. rename\n2. test' }]);
});
console.log(`\n${passed} passed`);
