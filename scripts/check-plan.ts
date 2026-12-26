// Checks Plan, approve, then build: what a plan step may do and is told, that Build it carries the
// approved plan in its message and runs in the project's own mode, and that the review reads it.
//   Run: npm run check:plan
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-plan-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { state } = await import('../server/store.ts');
const { planPrefix, readsOnly, stepMode, stepPlan, toolsOff } = await import('../server/plan.ts');
const { askedFor } = await import('../server/review.ts');
const { BUILD_IT, awaitsBuild, planText } = await import('../shared/plan.ts');

let n = 0;
const ok = (what: string) => (console.log(`  ok  ${what}`), n++);
const board: any = { id: 'b', name: 'x', cwd: tmp, isolation: 'none', permissionMode: 'acceptEdits', createdAt: 1, links: [] };
const turn = (id: string, more: any = {}): any => ({ id, kind: 'turn', boardId: 'b', branchId: 'br', parentId: null, prompt: 'Add a dark mode', status: 'done', createdAt: 1, position: { x: 0, y: 0 }, events: [], ...more });
const PLAN = '1. Add a theme switch in client/Settings.tsx\n2. Check it in light and dark';
const planned = turn('p', { plan: 'plan', events: [{ t: 'text', text: 'Reading the code first.' }, { t: 'tool', id: 't', name: 'Read', input: {} }, { t: 'text', text: `${PLAN}\n` }] });
const build = turn('k', { parentId: 'p', prompt: BUILD_IT, plan: 'build' });
state.boards.push(board);
state.nodes.push(planned, build);

assert.equal(planText(planned), PLAN);
assert.equal(planText(turn('x', { events: planned.events })), '');
assert.equal(planText(turn('y', { plan: 'plan', status: 'running' })), '');
ok('the plan is the plan step’s last message; other steps have none');

assert.ok(awaitsBuild(planned, 'p'));
assert.ok(!awaitsBuild(planned, 'k'));
assert.ok(!awaitsBuild({ ...planned, status: 'stopped' }, 'p'));
ok('Build it shows only under a finished plan that is still the newest step');

assert.equal(stepPlan('plan', null, false), 'plan');
assert.equal(stepPlan('build', planned, false), 'build');
assert.equal(stepPlan('build', turn('z'), false), undefined);
assert.equal(stepPlan('build', null, false), undefined);
assert.equal(stepPlan('plan', null, true), undefined);
ok('Build it needs a plan before it; Team, repeats and look only steps never plan');

for (const mode of ['default', 'acceptEdits', 'auto', 'go', 'bypassPermissions'] as const) {
  const off = toolsOff(planned, mode);
  for (const t of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'ExitPlanMode', 'EnterPlanMode']) assert.ok(off.includes(t), `${mode}: ${t}`);
  assert.equal(off.includes('AskUserQuestion'), mode === 'go', mode);
  assert.ok(readsOnly(planned));
}
ok('a plan step can’t edit in any mode, asks its questions, and Go still never asks');

assert.equal(stepMode(planned, 'plan'), 'default');
assert.equal(stepMode(planned, 'go'), 'bypassPermissions');
assert.equal(stepMode(planned, 'acceptEdits'), 'acceptEdits');
ok('a plan step runs in the project’s mode, never Claude Code’s own plan mode');

for (const mode of ['default', 'acceptEdits', 'go'] as const) {
  assert.equal(stepMode(build, mode), mode === 'go' ? 'bypassPermissions' : mode);
  assert.ok(!toolsOff(build, mode).some((t) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(t)));
  assert.ok(!readsOnly(build));
}
ok('Build it runs in the project’s normal mode, with edits allowed');

const told = planPrefix(build, planned, board);
assert.ok(told.includes(PLAN), 'the plan goes into the message');
assert.ok(told.includes('approved'));
assert.ok(/don't ask them again/.test(told));
assert.ok(told.endsWith("[The person's message]\n"));
assert.equal(planPrefix(build, turn('z'), board), '');
ok('Build it’s message carries the approved plan and doesn’t ask again');

const first = planPrefix(planned, null, board);
assert.ok(/Change nothing/.test(first) && /question round/.test(first) && /last message is the plan/.test(first));
const again = planPrefix(turn('q', { plan: 'plan', parentId: 'p' }), planned, board);
assert.ok(/whole plan again/.test(again) && !/question round first/.test(again));
board.permissionMode = 'go';
assert.ok(/Assumed:/.test(planPrefix(planned, null, board)) && !/question round/.test(planPrefix(planned, null, board)));
board.permissionMode = 'acceptEdits';
assert.equal(planPrefix(turn('n'), null, board), '');
ok('a plan step holds its question round once; a changed plan doesn’t ask again; Go writes Assumed lines');

const asked = askedFor(build);
assert.ok(asked.some((a) => a.includes(PLAN)), 'the review reads the approved plan');
assert.equal(asked[0], 'Add a dark mode');
ok('the review reads the approved plan as what was asked');

console.log(`\n${n} checks passed`);
