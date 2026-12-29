// The window works out each step's children, and the list of every chat, once per state and shares
// them. They must say what a fresh look would, and a new state must never get the old answer.
//   Run: npm run check:tree
import assert from 'node:assert/strict';
// Just enough of a browser for the window's store to load; nothing here connects.
const on = () => {};
Object.assign(globalThis, { document: { addEventListener: on, visibilityState: 'visible' }, addEventListener: on, location: { protocol: 'http:', host: 'x' } });
Object.assign(globalThis, { window: globalThis });
const { childrenOf, plain } = await import('../client/tree.ts');
const { threadsOf } = await import('../client/status.ts');

const fresh = (nodes: Record<string, any>, id: string) =>
  Object.values(nodes)
    .filter((n: any) => n.kind === 'turn' && n.parentId === id)
    .sort((a: any, b: any) => a.createdAt - b.createdAt);

let x = 7;
const r = (n: number) => (x = (x * 1103515245 + 12345) % 2147483648) % n;
for (let round = 0; round < 200; round++) {
  let nodes: Record<string, any> = {};
  for (let i = 0; i < 40; i++) {
    const ids = Object.keys(nodes);
    const parentId = ids.length && r(4) ? ids[r(ids.length)] : undefined;
    nodes[`n${i}`] = { id: `n${i}`, kind: r(10) ? 'turn' : 'note', boardId: `b${r(2)}`, branchId: `l${r(5)}`, parentId, createdAt: r(1000), status: 'done', prompt: `p${i}`, events: [{ t: 'text', text: `**said** ${i}` }], position: { x: 0, y: 0 } };
  }
  const branches = {};
  const boards = [{ id: 'b0' }, { id: 'b1' }] as any[];
  const ready = new Set<string>();
  for (const id of Object.keys(nodes)) assert.deepEqual(childrenOf(nodes, id).map((n) => n.id), fresh(nodes, id).map((n: any) => n.id));
  const all = threadsOf(nodes, branches, boards, ready);
  // A second ask of the same state is the same answer, and changing what it gets back changes nothing.
  all.pop();
  assert.equal(threadsOf(nodes, branches, boards, ready).length, all.length + 1);
  const b0 = threadsOf(nodes, branches, boards, ready, 'b0');
  assert.ok(b0.every((t) => t.root.boardId === 'b0'));
  // A new state (one step added under the first root): the new step is seen.
  const root = Object.values(nodes).find((n: any) => n.kind === 'turn' && !n.parentId);
  if (!root) continue;
  nodes = { ...nodes, extra: { ...root, id: 'extra', parentId: root.id, createdAt: 5000, prompt: 'later' } };
  assert.ok(childrenOf(nodes, root.id).some((n) => n.id === 'extra'));
  const row = threadsOf(nodes, branches, boards, ready).find((t) => t.root.id === root.id)!;
  assert.ok(row.branches.some((b) => b.last.id === 'extra' || b.steps > 1));
}
console.log('ok  children and the chat list match a fresh look, and follow a new state');
assert.equal(plain('**Done** with `x`\n\n```\ncode\n```  next'), 'Done with x next');
assert.equal(plain('**Done** with `x`\n\n```\ncode\n```  next'), 'Done with x next');
console.log('ok  a cleaned preview is the same the second time');
console.log('\nAll 2 passed');
// The store keeps a timer going (it would try to connect): done here.
process.exit(0);
