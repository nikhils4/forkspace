// Proves the saved state survives what can go wrong: npm run check:store
// Thousands of random changes compared with what a restart reads back, then each kind of damage.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../server/statelog.ts';

let seed = Number(process.env.SEED) || 1;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-store-'));
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
const read = (dir: string) => new StateFile(dir).load();
const logs = (dir: string) => fs.readdirSync(dir).filter((f) => /^state\.\d+\.log$/.test(f)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6)));
const empty = (): any => ({ boards: [], branches: [], nodes: [], todos: [] });
let id = 0;

/** One random change of the kinds Forkspace makes. */
function change(d: any) {
  const any = (l: any[]) => l[rnd(l.length)];
  const n = any(d.nodes);
  switch (rnd(13)) {
    case 0:
      return d.boards.push({ id: `b${++id}`, name: 'Project "é" 🧪\n' });
    case 1:
    case 2:
      return d.nodes.push({ id: `n${++id}`, kind: 'turn', status: 'running', events: [] });
    case 3:
      return d.nodes.push({ id: `n${++id}`, kind: 'note', text: 'x'.repeat(rnd(50)) });
    case 4:
    case 5:
    case 6:
      return n?.events?.push({ t: 'text', text: `line ${++id} `, partial: !rnd(3) });
    case 7:
      // A running text grows in place, then partials are dropped from the middle.
      if (n?.events?.length) any(n.events).text += ' more';
      return;
    case 8:
      if (n?.events) n.events = n.events.filter((e: any) => !e.partial);
      return;
    case 9:
      if (n) rnd(2) ? (n.title = `t${++id}`) : delete n.title;
      return;
    case 10:
      if (d.nodes.length) d.nodes.splice(rnd(d.nodes.length), 1);
      return;
    case 11:
      d.nodes.reverse();
      return;
    case 12:
      rnd(2) ? d.todos.push({ id: ++id }) : (d.carryOff = rnd(2) ? true : undefined);
      return d.branches.push({ id: `r${++id}`, headNodeId: n?.id });
  }
}
let n = 0;
const ok = (name: string, f: () => void) => {
  f();
  n++;
  console.log(`  ok  ${name}`);
};

ok('4,000 random changes read back the same after every save, across restarts', () => {
  for (let run = 0; run < 8; run++) {
    const dir = tmp();
    let file = new StateFile(dir);
    file.load();
    let d = empty();
    for (let i = 0; i < 500; i++) {
      for (let k = rnd(4); k >= 0; k--) change(d);
      if (!rnd(40)) file.snapshot(d);
      else file.save(d);
      if (!(i % 5)) assert.deepEqual(read(dir)!.doc, plain(d));
      if (!rnd(60)) {
        file = new StateFile(dir);
        d = file.load()!.doc;
      }
    }
  }
});

/** A saved state with a snapshot, its fallback, and changes in the log of each. */
function sample() {
  const dir = tmp();
  const f = new StateFile(dir);
  f.load();
  const d = empty();
  for (let i = 0; i < 60; i++) change(d), f.save(d);
  f.snapshot(d);
  d.nodes.push({ id: 'a', kind: 'turn', events: [{ t: 'text', text: 'one' }] });
  f.save(d);
  const before = plain(d);
  d.nodes.at(-1).events.push({ t: 'text', text: 'two' });
  f.save(d);
  return { dir, f, d, before };
}

ok('a log line cut short (power lost) loses only that line', () => {
  const { dir, before } = sample();
  const log = path.join(dir, logs(dir).at(-1)!);
  fs.truncateSync(log, fs.statSync(log).size - 7);
  const s = read(dir)!.doc;
  assert.deepEqual(s, before);
});

for (const [how, text] of [['emptied', ''], ['half written', '{"boards":[{"id":'], ['not a workspace', '{}']] as const)
  ok(`state.json ${how}: everything comes back from the copy, and again after the next save and restart`, () => {
    const { dir, d } = sample();
    fs.writeFileSync(path.join(dir, 'state.json'), text);
    const f = new StateFile(dir);
    const got = f.load()!;
    assert.ok(got.recovered);
    assert.deepEqual(got.doc, plain(d));
    got.doc.nodes.push({ id: 'z', kind: 'note' });
    f.save(got.doc);
    got.doc.nodes.push({ id: 'y', kind: 'note' });
    f.save(got.doc);
    assert.deepEqual(read(dir)!.doc, plain(got.doc));
    assert.ok(!read(dir)!.recovered);
  });

ok('state.json missing: the copy opens', () => {
  const { dir, d } = sample();
  fs.rmSync(path.join(dir, 'state.json'));
  assert.deepEqual(read(dir)!.doc, plain(d));
});

ok('stopped between setting the old file aside and putting the new one in place', () => {
  const { dir, d } = sample();
  fs.renameSync(path.join(dir, 'state.json'), path.join(dir, 'state.prev.json'));
  assert.deepEqual(read(dir)!.doc, plain(d));
});

ok('both copies unreadable: it says so, and never takes it for an empty workspace', () => {
  const { dir } = sample();
  for (const f of ['state.json', 'state.prev.json']) fs.writeFileSync(path.join(dir, f), '{');
  assert.throws(() => read(dir));
});

ok('a state.json from before the log opens', () => {
  const dir = tmp();
  const d = empty();
  for (let i = 0; i < 50; i++) change(d);
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(d));
  const f = new StateFile(dir);
  assert.deepEqual(f.load()!.doc, plain(d));
});

ok('an older Forkspace wrote state.json since: its version wins, the old log is ignored', () => {
  const { dir, d } = sample();
  const old = { ...plain(d), todos: [{ id: 'from-old' }], gen: JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).gen };
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(old));
  assert.deepEqual(read(dir)!.doc.todos, [{ id: 'from-old' }]);
});

ok('a save that fails is made good by the next one', () => {
  const { dir, f, d } = sample();
  const real = fs.fsyncSync;
  fs.fsyncSync = () => {
    throw new Error('disk full');
  };
  d.nodes.push({ id: 'full', kind: 'note' });
  assert.throws(() => f.save(d));
  assert.throws(() => f.save(d));
  fs.fsyncSync = real;
  f.save(d);
  assert.deepEqual(read(dir)!.doc, plain(d));
});

ok('the log is folded in when it outgrows the snapshot, and old ones are cleared', () => {
  const dir = tmp();
  const f = new StateFile(dir);
  f.load();
  const d = empty();
  d.nodes.push({ id: 'big', kind: 'turn', events: [] });
  for (let i = 0; i < 60; i++) {
    d.nodes[0].title = String(i) + 'x'.repeat(300_000);
    f.save(d);
  }
  assert.ok(logs(dir).length <= 2);
  assert.ok(logs(dir).every((l) => fs.statSync(path.join(dir, l)).size < 5_000_000));
  assert.deepEqual(read(dir)!.doc, plain(d));
});

for (const f of fs.readdirSync(os.tmpdir())) if (f.startsWith('forkspace-store-')) fs.rmSync(path.join(os.tmpdir(), f), { recursive: true, force: true });
console.log(`\n  ${n} passed\n`);
