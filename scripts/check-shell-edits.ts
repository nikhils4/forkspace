// Checks that files an agent changes with a shell command (sed -i, a heredoc, a script) are caught
// as before/after pairs on the command, so the chat can show them as code windows.
//   Run: npm run check:shell-edits
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const { snapshot, changedSince, shellEditHooks } = await import('../server/shelledits.ts');
const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'se-')));
const sh = (c: string) => execSync(c, { cwd: d, stdio: 'pipe' });
sh('git init -q -b main && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m 0');
fs.writeFileSync(path.join(d, 'a.ts'), Array.from({ length: 40 }, (_, i) => `const x${i} = ${i};`).join('\n') + '\n');
sh('git add . && git -c user.name=t -c user.email=t@t commit -qm 1');
fs.writeFileSync(path.join(d, 'b.ts'), 'old\n'); // dirty before
// 1: sed edit of a clean file, a heredoc new file, an edit of an already-dirty file
let s = (await snapshot(d))!;
sh(`sed -i '' 's/const x20 = 20;/const x20 = 200;/' a.ts && printf 'hello\\n' > c.md && printf 'new\\n' > b.ts`);
let out = await changedSince(s);
const by = Object.fromEntries(out.map((f: any) => [path.basename(f.path), f]));
assert.equal(out.length, 3);
assert.match(by['a.ts'].before, /x20 = 20;/); assert.match(by['a.ts'].after, /x20 = 200;/);
assert.equal(by['a.ts'].before.split('\n').length, 7, 'three lines each side');
assert.equal(by['c.md'].isNew, true);
assert.equal(by['b.ts'].before, 'old\n'); assert.equal(by['b.ts'].after, 'new\n');
console.log('ok  sed, heredoc and a dirty file all show');
// 2: a read-only command changes nothing
s = (await snapshot(d))!; sh('ls && git status'); assert.equal((await changedSince(s)).length, 0); console.log('ok  read-only command shows nothing');
// 3: outside a repo
assert.equal(await snapshot(os.tmpdir()), null); console.log('ok  no repo, no snapshot');
// 3b: the server keeps going while git works (other windows and agents aren't held up)
let ticked = false;
setImmediate(() => (ticked = true));
await snapshot(d);
assert.ok(ticked, 'snapshot must not block the event loop');
console.log('ok  the server keeps running while it looks');
// 4: hooks put files on the event
const node: any = { events: [{ t: 'tool', id: 'tu1', name: 'Bash', input: {} }] };
let told = 0;
const h = shellEditHooks(node, d, () => told++);
await h.pre.hooks[0]({ tool_name: 'Bash' } as any, 'tu1', { signal: new AbortController().signal });
sh(`printf 'z\\n' >> a.ts`);
await h.post.hooks[0]({ tool_name: 'Bash' } as any, 'tu1', { signal: new AbortController().signal });

assert.ok(node.events[0].files.some((f: any) => f.path.endsWith('a.ts') && f.after.includes('z')));
assert.equal(told, 1);
console.log('ok  hooks keep the change on the command\'s event');
fs.rmSync(d, { recursive: true });
console.log('\nAll 5 passed');
