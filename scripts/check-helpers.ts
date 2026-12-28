// Helper agents: stopped only when they go quiet or run very long, never while they keep working.
import assert from 'node:assert/strict';
import { busyHelper, helperCut, helperNote, type Helper } from '../server/runner.ts';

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
