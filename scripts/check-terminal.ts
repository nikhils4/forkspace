// Checks the terminal limit: only live shells count, one cap across all projects, and hitting it
// names which projects hold the slots. Opens real shells: npm run check:terminal
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-terminal-'));
process.env.FORKSPACE_HOME = path.join(scratch, 'home');
process.env.SHELL = '/bin/sh';
const { state } = await import('../server/store.ts');
const term = await import('../server/terminal.ts');
if (!term.terminalSupported()) {
  console.log('node-pty could not load here; skipped.');
  process.exit(0);
}

const boards = ['Shop', 'Blog', 'Docs'];
for (const id of boards) state.boards.push({ id, name: id } as any);
const open = (board: string) => term.openTerminal(board, scratch, undefined, 80, 24);
const live = (board: string) => term.listTerminals(board).filter((t) => t.exited === undefined).length;
const waitExit = async (id: string) => {
  for (let i = 0; i < 100 && term.attachTerminal(id).exited === undefined; i++) await new Promise((r) => setTimeout(r, 50));
  assert.notEqual(term.attachTerminal(id).exited, undefined, 'the shell should have exited');
};
let ok = 0;
const pass = (what: string) => (ok++, console.log(`  ok  ${what}`));

// No limit per project: 30 in one is fine.
const shop = Array.from({ length: 30 }, () => open('Shop'));
pass('30 in one project open');

// 50 live across projects: the next is refused, naming who holds them.
while (live('Blog') < 20) open('Blog');
assert.throws(() => open('Docs'), (e: any) => {
  assert.equal(e.message, '50 terminals are open across your projects: Shop (30), Blog (20). Close one in any of them first.');
  return true;
});
pass('the 51st is refused, naming the projects holding them');

// A shell that exited frees its slot, and stays listed.
term.writeTerminal(shop[0].id, 'exit\r');
await waitExit(shop[0].id);
assert.equal(live('Shop'), 29);
assert.equal(term.listTerminals('Shop').length, 30);
open('Docs');
pass('an exited shell frees its slot and stays as a tab');

// Closing one anywhere makes room.
term.closeTerminal(term.listTerminals('Blog')[0].id);
open('Docs');
pass('closing one anywhere makes room');

for (const b of boards) term.closeBoardTerminals(b);
fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\n${ok} checks passed.`);
process.exit(0);
