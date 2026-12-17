// Checks the terminal limit: only live shells count, it's per project, and a cap across all
// projects names which ones hold the slots. Opens real shells: npm run check:terminal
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

const boards = ['Shop', 'Blog', 'Docs', 'Site', 'App'];
for (const id of boards) state.boards.push({ id, name: id } as any);
const open = (board: string) => term.openTerminal(board, scratch, undefined, 80, 24);
const live = (board: string) => term.listTerminals(board).filter((t) => t.exited === undefined).length;
const waitExit = async (id: string) => {
  for (let i = 0; i < 100 && term.attachTerminal(id).exited === undefined; i++) await new Promise((r) => setTimeout(r, 50));
  assert.notEqual(term.attachTerminal(id).exited, undefined, 'the shell should have exited');
};
let ok = 0;
const pass = (what: string) => (ok++, console.log(`  ok  ${what}`));

// 10 in one project: the 11th there is refused with a message about this project.
const shop = Array.from({ length: 10 }, () => open('Shop'));
assert.throws(() => open('Shop'), /^Error: 10 terminals are open in this project\. Close one first\.$/);
pass('11th in one project is refused, naming this project');

// Other projects aren't blocked by it.
open('Blog');
pass('a full project does not block another');

// A shell that exited frees its slot, and stays listed.
term.writeTerminal(shop[0].id, 'exit\r');
await waitExit(shop[0].id);
assert.equal(live('Shop'), 9);
assert.equal(term.listTerminals('Shop').length, 10);
open('Shop');
pass('an exited shell frees its slot and stays as a tab');

// 40 live across projects: the next is refused, naming who holds them.
for (const b of ['Blog', 'Docs', 'Site']) while (live(b) < 10) open(b);
assert.throws(() => open('App'), (e: any) => {
  assert.match(e.message, /^40 terminals are open across your projects: /);
  for (const b of ['Shop', 'Blog', 'Docs', 'Site']) assert.ok(e.message.includes(`${b} (10)`), e.message);
  return true;
});
pass('the cap across projects names the projects holding them');

// Closing one anywhere makes room.
term.closeTerminal(term.listTerminals('Docs')[0].id);
open('App');
pass('closing one anywhere makes room');

for (const b of boards) term.closeBoardTerminals(b);
fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\n${ok} checks passed.`);
process.exit(0);
