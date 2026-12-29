// The learning card tool takes what an agent sends without needless refusals: text a few characters
// over its limit is shortened, a `check` sent as a list of one is taken, and a short path written from
// a sibling project is made full instead of refused. Names that really aren't in the code still are.
//   Run: npm run check:diagram
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

process.env.FORKSPACE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-diagram-'));
const { DIAGRAM_SHAPE, checkRefs, fit, repairDiagram } = await import('../server/journal.ts');
const { state } = await import('../server/store.ts');
type Diagram = import('../shared/types.ts').Diagram;

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;
const DIAGRAM = z.object(DIAGRAM_SHAPE);
const base = { kind: 'flow', title: 'Saving an order', remember: 'Stock is held first.', why: 'So two can never buy the last one.', how: [{ text: 'a' }, { text: 'b' }] };

assert.equal(fit('short', 10), 'short');
assert.equal(fit('one two three four five', 15), 'one two three…');
assert.ok(fit('x'.repeat(50), 20).length <= 20);
const long = DIAGRAM.parse({ ...base, how: [{ text: 'word '.repeat(80) }, { text: 'b' }], breaks: 'b'.repeat(450) });
assert.ok(long.how[0].text.length <= 320 && long.how[0].text.endsWith('…'));
assert.ok(long.breaks!.length <= 400);
ok('text over its limit is shortened at a word, not refused');

assert.equal(DIAGRAM.safeParse({ ...base, how: [{ text: '' }, { text: 'b' }] }).success, false);
assert.equal(DIAGRAM.safeParse({ ...base, how: [{ text: 'a' }] }).success, false);
ok('empty text and too few how lines are still refused');

assert.deepEqual(DIAGRAM.parse({ ...base, check: [{ q: 'What if?', a: 'This.' }] }).check, { q: 'What if?', a: 'This.' });
assert.deepEqual(DIAGRAM.parse({ ...base, check: { q: 'What if?', a: 'This.' } }).check, { q: 'What if?', a: 'This.' });
ok('check sent as a list of one is taken');

const schema = JSON.stringify(z.toJSONSchema(DIAGRAM));
assert.ok(schema.includes('"maxLength":320') && schema.includes('"maxLength":400'));
assert.ok(!schema.includes('"check":{"type":"array"'));
ok('the agent is still told every limit, and check is still an object');

// Two projects side by side, like a frontend and its backend. The agent works in one, the card names the other's files.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-projects-'));
const fe = path.join(root, 'shop');
const be = path.join(root, 'shop-be');
fs.mkdirSync(path.join(fe, 'src'), { recursive: true });
fs.mkdirSync(path.join(be, 'app'), { recursive: true });
fs.writeFileSync(path.join(fe, 'src/cart.ts'), 'export function addToCart() {}');
fs.writeFileSync(path.join(be, 'app/orders.js'), 'export function holdStock() {}');
fs.writeFileSync(path.join(be, 'app/both.js'), 'export function inBackend() {}');
fs.writeFileSync(path.join(fe, 'app.js'), 'export function frontOnly() {}');
fs.writeFileSync(path.join(be, 'app.js'), 'export function backOnly() {}');
state.boards.push({ id: 'fe', cwd: fe } as any, { id: 'be', cwd: be } as any);

const card = (steps: Diagram['steps'], files?: Diagram['files']) => ({ ...base, steps, files }) as Diagram;
let r = checkRefs(card([{ label: 'Add', file: 'src/cart.ts', symbol: 'addToCart' }, { label: 'Hold', file: 'app/orders.js', symbol: 'holdStock' }], [{ path: 'app/orders.js', layer: 'api' }]), fe);
assert.deepEqual(r.wrong, []);
assert.equal(r.d.steps![0].file, 'src/cart.ts');
assert.equal(r.d.steps![1].file, path.join(be, 'app/orders.js'));
assert.equal(r.d.files![0].path, path.join(be, 'app/orders.js'));
ok("a sibling project's short path is made full and drawn");

r = checkRefs(card([{ label: 'A', file: 'app.js', symbol: 'backOnly' }, { label: 'B', file: 'nowhere.ts' }]), root);
assert.equal(r.d.steps![0].file, path.join(be, 'app.js'));
assert.deepEqual(r.wrong, ['there is no file nowhere.ts']);
ok('the same path in two projects goes to the one with the name in it; a missing file is still refused');

r = checkRefs(card([{ label: 'A', file: 'src/cart.ts', symbol: 'removeFromCart' }, { label: 'B', file: 'gone.ts', mark: 'new' }]), fe);
assert.deepEqual(r.wrong, ['"removeFromCart" is not in src/cart.ts']);
ok('a name not in the file is still refused; a new file may not be there yet');

fs.mkdirSync(path.join(be, 'lib'));
r = checkRefs(card([{ label: 'A', file: 'lib', symbol: 'x' }, { label: 'B' }]), fe);
assert.deepEqual(r.wrong, ['there is no file lib']);
ok("a folder in another project isn't taken for a file");

const drawn = repairDiagram({ ...card([{ label: 'Hold', file: 'app/orders.js', symbol: 'holdStock' }, { label: 'B' }]), check: [{ q: 'What if?', a: 'This.' }], why: 'w'.repeat(700) }, fe)!;
assert.equal(drawn.steps![0].file, path.join(be, 'app/orders.js'));
assert.deepEqual(drawn.check, { q: 'What if?', a: 'This.' });
assert.ok(drawn.why.length <= 600);
assert.equal(repairDiagram({ kind: 'flow' }, fe), null);
ok('the chat and the phones get the card as it was kept: full paths, check an object, texts shortened');

const sent = card([{ label: 'Hold', file: 'app/orders.js' }, { label: 'B' }]);
checkRefs(sent, fe);
assert.equal(sent.steps![0].file, 'app/orders.js');
ok("the agent's card is copied, not changed");

console.log(`${n} checks passed`);
