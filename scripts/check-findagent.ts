// Checks the Home agent's find_agent: matches by name, what was asked, project, branch and pull
// request; open agents first; closed ones only when searched for; every hit carries a link that
// opens the agent's tab (the same forkspace://agent link the phones already open).
//   Run: npm run check:findagent
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-findagent-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { state } = await import('../server/store.ts');
await import('../server/threads.ts'); // the server's own load order
const { findAgents, agentLink } = await import('../server/home.ts');

let n = 0;
const ok = (what: string) => console.log(`  ok  ${what}`) ?? n++;
const now = Date.now();
state.boards.push({ id: 'p1', name: 'shop', cwd: tmp, createdAt: now, links: [] } as any, { id: 'h', name: 'Home', home: true, cwd: tmp, createdAt: now, links: [] } as any);
state.branches.push({ id: 'b1', boardId: 'p1', cwd: tmp, gitBranch: 'fix/cart-cents', prs: [{ url: 'u', number: 42, title: 'Round totals' }] } as any);
const turn = (id: string, more: any) => state.nodes.push({ id, kind: 'turn', boardId: 'p1', branchId: 'x', parentId: null, prompt: '', events: [], status: 'done', createdAt: now, ...more } as any);
turn('root1', { title: 'Cart total cents', prompt: 'Round the cart total', branchId: 'b1', createdAt: now - 5000 });
turn('step2', { parentId: 'root1', prompt: 'also the tax line', branchId: 'b1', status: 'running', createdAt: now });
turn('root2', { title: 'Footer typo', prompt: 'Fix Copyrihgt' });
turn('root3', { title: 'Old cart work', prompt: 'cart thing', completed: true, createdAt: now - 9e7 });
turn('root4', { title: 'Thrown away cart', prompt: 'cart', discarded: now });
turn('homeOne', { boardId: 'h', title: 'Where is the cart agent', prompt: 'cart?' });

const all = findAgents('');
assert.match(all, /\[Cart total cents\]\(forkspace:\/\/agent\?id=root1\) · shop · working/);
assert.match(all, /Footer typo/);
assert.doesNotMatch(all, /Old cart work|Thrown away|Where is the cart/);
ok('no words: every open agent, with its link and state (the newest step counts)');
assert.match(findAgents('tax line'), /root1/);
ok('matches what a later step was asked');
assert.match(findAgents('#42'), /root1/);
assert.match(findAgents('cart-cents'), /root1/);
ok('matches pull requests and branches');
const cart = findAgents('cart');
assert.ok(cart.indexOf('root1') < cart.indexOf('root3') && cart.includes('closed'));
assert.doesNotMatch(cart, /root4|homeOne/);
ok('open first, closed ones when searched, thrown away and Home left out');
assert.match(findAgents('nothing here'), /No agent matches/);
ok('no match: says so');
assert.equal(agentLink('x1', 'A [b] c'), '[A  b  c](forkspace://agent?id=x1)');
ok('link text is made safe');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAll ${n} passed`);
process.exit(0);
