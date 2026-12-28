// An agent at work on its pull request is the task at work: Mac rows and the phones' stage agree.
// Run: npm run check:prwork
import assert from 'node:assert/strict';
// The client's store opens a connection when it loads: a stand-in instead, nothing connects.
import { mock } from 'node:test';
const noop = () => {};
mock.module(new URL('../client/store.ts', import.meta.url).href, { namedExports: { request: noop, send: noop, toast: noop } });
const { threadsOf, prWorking } = await import('../client/status.ts');
import type { Branch, TurnNode } from '../shared/types.ts';

let passed = 0;
const t = (name: string, fn: () => void) => (fn(), passed++, console.log('ok', name));
const step = (id: string, parentId: string | null, branchId: string, status: TurnNode['status'], extra: Partial<TurnNode> = {}) =>
  ({ kind: 'turn', id, boardId: 'b', parentId, branchId, prompt: id, events: [], status, position: { x: 0, y: 0 }, createdAt: Date.now() - 1000 + id.length, finishedAt: status === 'running' ? undefined : Date.now() - 500, ...extra }) as TurnNode;
const board = { id: 'b', name: 'proj', cwd: '/x' } as any;
const rowOf = (nodes: TurnNode[], branches: Record<string, Branch>) => threadsOf(Object.fromEntries(nodes.map((n) => [n.id, n])), branches, [board], new Set())[0];
const mainBr = { id: 'm', boardId: 'b', cwd: '/x', pr: { url: 'u', number: 7, state: 'OPEN', checks: 'fail' } } as any;
const prBr = { id: 'p', boardId: 'b', cwd: '/x', prLine: { of: 'm', url: 'u', number: 7 } } as any;

t('a task whose PR line is running shows working', () => {
  const row = rowOf([step('root', null, 'm', 'done'), step('fix', 'root', 'p', 'running', { forPr: 7 })], { m: mainBr, p: prBr });
  assert.equal(row.stage, 'working');
  assert.match(row.now, /^PR #7/);
  assert.equal(row.quiet, false);
});
t('once the PR work ends, the task is as before', () => {
  const row = rowOf([step('root', null, 'm', 'done'), step('fix', 'root', 'p', 'done', { forPr: 7 })], { m: mainBr, p: prBr });
  assert.notEqual(row.stage, 'working');
});
t('needs you and a failed step still come first', () => {
  assert.equal(prWorking('needs', true), 'needs');
  assert.equal(prWorking('error', true), 'error');
  assert.equal(prWorking('failing', true), 'working');
  assert.equal(prWorking('feedback', true), 'working');
  assert.equal(prWorking('idle', false), 'idle');
});
console.log(`\n${passed} passed`);
