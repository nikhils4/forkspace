// Helper agents: stopped only when they go quiet or run very long, never while they keep working.
import assert from 'node:assert/strict';
import { busyHelper, helperCut, helperNote, helperTool, type Helper } from '../server/runner.ts';

const MIN = 60_000;
let passed = 0;
const t = (name: string, fn: () => void) => (fn(), passed++, console.log('ok', name));

t('a helper that keeps working past 20 minutes is left alone', () => {
  const h: Helper = { start: 0, last: 0, work: 0, what: 'Build the app' };
  for (let m = 1; m <= 90; m++) busyHelper(h, { total_tokens: m * 1000, tool_uses: m }, m * MIN);
  assert.equal(helperCut(h, 90 * MIN + 30_000), undefined);
});

t('a helper that does nothing for 20 minutes is stopped', () => {
  const h: Helper = { start: 0, last: 0, work: 0, what: '' };
  busyHelper(h, { total_tokens: 500, tool_uses: 2 }, 5 * MIN);
  assert.equal(helperCut(h, 24 * MIN), undefined);
  assert.match(helperCut(h, 25 * MIN) ?? '', /did nothing for 20 minutes/);
});

t('a report with nothing new does not count as work', () => {
  const h: Helper = { start: 0, last: 0, work: 0, what: '' };
  busyHelper(h, { total_tokens: 500, tool_uses: 2 }, 1 * MIN);
  busyHelper(h, { total_tokens: 500, tool_uses: 2 }, 19 * MIN);
  assert.equal(h.last, 1 * MIN);
  assert.ok(helperCut(h, 21 * MIN));
});

t('a helper with a call still out (a long render, a command waiting for your OK) is left alone', () => {
  const h: Helper = { start: 0, last: 0, work: 0, what: '' };
  busyHelper(h, { total_tokens: 500, tool_uses: 2 }, 1 * MIN);
  helperTool(h, 'toolu_1', true, 2 * MIN);
  assert.equal(helperCut(h, 60 * MIN), undefined);
  helperTool(h, 'toolu_1', false, 60 * MIN);
  assert.equal(helperCut(h, 79 * MIN), undefined);
  assert.match(helperCut(h, 80 * MIN) ?? '', /did nothing for 20 minutes/);
});

t('a call that ends twice, or one never started, changes nothing', () => {
  const h: Helper = { start: 0, last: 0, work: 0, what: '' };
  helperTool(h, 'toolu_1', false, 10 * MIN);
  assert.equal(h.last, 0);
  helperTool(undefined, 'toolu_1', true);
  helperTool(h, undefined, true);
  assert.equal(h.open?.size ?? 0, 0);
});

t('a call still out does not get past the 4 hour limit', () => {
  const h: Helper = { start: 0, last: 0, work: 0, what: '' };
  helperTool(h, 'toolu_1', true, 1 * MIN);
  assert.match(helperCut(h, 240 * MIN) ?? '', /ran for 240 minutes/);
});

t('a helper still working is stopped after 4 hours in all', () => {
  const h: Helper = { start: 0, last: 0, work: 0, what: '' };
  busyHelper(h, { total_tokens: 1, tool_uses: 1 }, 240 * MIN - 1000);
  assert.match(helperCut(h, 240 * MIN) ?? '', /ran for 240 minutes/);
});

t('the agent is told Forkspace stopped it, not the person', () => {
  const note = helperNote({ start: 0, last: 0, work: 0, what: 'Build the Sell app' }, 'it did nothing for 20 minutes');
  assert.match(note, /Forkspace stopped your helper agent "Build the Sell app"/);
  assert.match(note, /The person did not stop it/);
});

console.log(`\n${passed} passed`);
