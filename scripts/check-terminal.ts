// Checks the terminal limit: only live shells count, one cap across all projects, and hitting it
// names which projects hold the slots. Then the phone's view: each command as its own block with its
// exit code, Clear and Restart. Opens real shells: npm run check:terminal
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

// At the limit, Restart still works: one closes before the new one opens.
const fresh = term.restartTerminal(term.listTerminals('Docs').at(-1)!.id);
assert.equal(fresh.exited, undefined);
pass('Restart works at the limit');

for (const b of boards) term.closeBoardTerminals(b);

// ---- the phone's view, read from the shell's own marks ----
const E = (c: string) => `\x1b]633;E;${Buffer.from(c).toString('base64')}\x07`;
const A = '\x1b]133;A\x07', C = '\x1b]133;C\x07', D = (n: number) => `\x1b]133;D;${n}\x07`;
{
  const r = term.termBlocks(`Last login\r\n${A}me % ${E('npm test')}${C}\r\n\x1b[32mok\x1b[0m 3 passed\r\n${D(0)}${A}me % ${E('false')}${C}${D(1)}${A}me % ls\r\n${C}a.txt\r\n`);
  assert.equal(r.before, 'Last login');
  assert.deepEqual(r.blocks, [
    { cmd: 'npm test', out: 'ok 3 passed', exit: 0 },
    { cmd: 'false', out: '', exit: 1 },
    // bash doesn't say the command: the line it was typed on stands in. Still running: no exit code.
    { cmd: 'me % ls', out: 'a.txt' },
  ]);
  // Its start was cleared or rolled off: the end still shows as a block with its output.
  assert.deepEqual(term.termBlocks(`tail of a build\r\n${D(2)}${A}me % `).blocks, [{ cmd: '…', out: 'tail of a build', exit: 2 }]);
  assert.deepEqual(term.termBlocks('no marks\r\nhere\r\n'), { blocks: [], before: 'no marks\nhere' });
  const big = term.termBlocks(`${A}${E('yes')}${C}${'y\n'.repeat(5000)}${D(0)}`, 20, 100);
  assert.ok(big.blocks[0].out.startsWith('…') && big.blocks[0].out.length === 101);
  pass('commands come apart into blocks with their exit codes; plain shells and long output too');
}

if (fs.existsSync('/bin/zsh')) {
  process.env.SHELL = '/bin/zsh';
  // An empty folder for zsh's own files, so this doesn't read yours.
  process.env.ZDOTDIR = fs.mkdtempSync(path.join(scratch, 'zdot-'));
  state.boards.push({ id: 'Phone', name: 'Phone' } as any);
  const until = async (ok: () => boolean, what: string) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(ok(), what);
  };
  const t = term.openTerminal('Phone', scratch, undefined, 80, 24, 'run:task1');
  await until(() => (term.attachTerminal(t.id).buffer ?? '').includes('\x1b]133;A'), 'zsh should show its prompt');
  term.sendCommand(t.id, 'echo hello');
  await until(() => (term.termInfo(t.id)?.finished ?? 0) >= 1, 'echo should finish');
  term.sendCommand(t.id, 'false');
  await until(() => (term.termInfo(t.id)?.finished ?? 0) >= 2, 'false should finish');
  const got = term.readTerminal(t.id)!.blocks;
  assert.deepEqual(got.slice(-2), [{ cmd: 'echo hello', out: 'hello', exit: 0 }, { cmd: 'false', out: '', exit: 1 }]);
  pass('a real zsh: each command with its own output and exit code');

  term.wipeTerminal(t.id);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(term.readTerminal(t.id)!.blocks, []);
  pass('Clear empties it');

  const next = term.restartTerminal(t.id);
  assert.notEqual(next.id, t.id);
  assert.equal(next.tag, 'run:task1');
  assert.equal(term.termInfo(t.id), null);
  assert.deepEqual(term.listTerminals('Phone').map((x) => x.id), [next.id]);
  pass('Restart puts a fresh shell with the same tag in its place');
  term.closeBoardTerminals('Phone');
}

fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\n${ok} checks passed.`);
process.exit(0);
