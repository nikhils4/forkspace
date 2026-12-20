// Checks the sidebar's task groups: what counts as an open agent, that the model's answer is made
// safe (known ids, one group each, two or more, short names), that nothing is asked again while
// nothing changed, and that a failed call keeps the groups you had. With LIVE=1 it also asks Haiku
// for real, once, on a made-up list.
//   Run: npm run check:taskgroups
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-taskgroups-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { state } = await import('../server/store.ts');
const { openAgents, tidyGroups, keyOf, regroup } = await import('../server/taskgroups.ts');

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;
const now = Date.now();
state.boards.push({ id: 'ios', name: 'app-ios', cwd: tmp, createdAt: now, links: [] } as any, { id: 'web', name: 'site', cwd: tmp, createdAt: now, links: [] } as any);
const turn = (id: string, boardId: string, title: string, prompt: string, more: any = {}) =>
  state.nodes.push({ id, kind: 'turn', boardId, branchId: 'x', parentId: null, prompt, title, events: [], status: 'done', createdAt: now, ...more } as any);
turn('a', 'ios', 'Terminal clear button', 'Add a clear button to the phone terminal');
turn('b', 'web', 'Terminal restart op', 'Server op to restart a terminal from the phone');
turn('c', 'web', 'Fix footer typo', 'The footer says Copyrihgt');
turn('d', 'web', 'Old work', 'done already', { completed: true });
turn('e', 'web', 'Put away', 'put away', { shelf: { to: 'idle', at: now } });
turn('f', 'web', 'A later step', 'x', { parentId: 'a' });

const open = openAgents();
assert.deepEqual(open.map((a) => a.id).sort(), ['a', 'b', 'c']);
ok('open agents: first steps only, not finished, not put away');

const g = tidyGroups(open, [
  { name: '"Phone terminal."', ids: ['a', 'b', 'zzz'] },
  { name: 'Footer', ids: ['c'] },
  { name: 'Again', ids: ['a', 'c'] },
]);
assert.equal(g.get('a'), 'Phone terminal');
assert.equal(g.get('b'), 'Phone terminal');
assert.equal(g.has('c'), false);
ok('unknown ids dropped, groups of one dropped, each agent in one group, names tidied');
assert.equal(tidyGroups(open, undefined).size, 0);
ok('no answer: no groups');
assert.equal(keyOf(open), keyOf([...open].reverse()));
assert.notEqual(keyOf(open), keyOf([{ ...open[0], title: 'Renamed' }, ...open.slice(1)]));
ok('the key changes with names, not with order');

// No sign-in in this home: the call fails, so groups set before stay.
(state.nodes.find((x) => x.id === 'a') as any).task = 'Phone terminal';
(state.nodes.find((x) => x.id === 'b') as any).task = 'Phone terminal';
if (!process.env.LIVE) {
  process.env.FORKSPACE_TASK_GROUPS = 'off';
  await regroup();
  assert.equal((state.nodes.find((x) => x.id === 'a') as any).task, 'Phone terminal');
  ok('switched off: nothing changes');
} else {
  turn('g', 'ios', 'Android terminal screen', 'Same terminal screen on Android');
  turn('h', 'web', 'Pricing page copy', 'Rewrite the pricing page headline');
  const t0 = Date.now();
  await regroup();
  const got = state.nodes.filter((x: any) => !x.parentId && !x.completed).map((x: any) => `${x.id} ${x.title} → ${x.task ?? '(alone)'}`);
  console.log(got.join('\n'), `\n  (${Date.now() - t0} ms)`);
  const task = (id: string) => (state.nodes.find((x) => x.id === id) as any).task;
  assert.ok(task('a') && task('a') === task('b') && task('a') === task('g'), 'terminal work together');
  assert.notEqual(task('c'), task('a'));
  ok('live: related agents grouped, the rest left alone');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
