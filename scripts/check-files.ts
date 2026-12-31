// Checks reading a project file with what it looked like when the thread started, for a project
// whose folder is reached through a link (on a Mac /tmp and /var are links into /private): the
// starting text must be the file's, not empty as if the file were new.   Run: npm run check:files
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, Branch } from '../shared/types.ts';

process.env.FORKSPACE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-files-home-'));
const { readFile } = await import('../server/files.ts');

let bad = 0;
const ok = (name: string, v: boolean, x: unknown = '') => (v || bad++, console.log(v ? 'PASS' : 'FAIL', name, v ? '' : JSON.stringify(x)));

// The real repo, and a link to it that the project is opened through.
const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-files-repo-')));
const linked = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-files-link-')), 'project');
fs.symlinkSync(real, linked);
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: real });
fs.mkdirSync(path.join(real, 'src'));
fs.writeFileSync(path.join(real, 'src/a.ts'), 'one\ntwo\n');
git('init', '-q');
git('add', '-A');
git('commit', '-qm', 'start');
fs.writeFileSync(path.join(real, 'src/a.ts'), 'one\ntwo\nthree\n');
fs.writeFileSync(path.join(real, 'src/new.ts'), 'fresh\n');

const board = { id: 'b', name: 'p', cwd: linked, repoRoot: linked, isolation: 'none' } as unknown as Board;
const branch = { id: 'br', boardId: 'b', cwd: linked } as unknown as Branch;

const a = await readFile(board, branch, 'src/a.ts');
ok('a changed file reads as it is now', a.text === 'one\ntwo\nthree\n', a.text);
ok('and as it was at the start, through the link', a.base === 'one\ntwo\n', a.base);
const n = await readFile(board, branch, 'src/new.ts');
ok('a file made since has an empty start', n.base === '', n.base);

const direct = await readFile({ ...board, cwd: real, repoRoot: real } as Board, { ...branch, cwd: real } as Branch, 'src/a.ts');
ok('opened by its real path it reads the same', direct.base === 'one\ntwo\n', direct.base);

console.log(bad ? `\n${bad} failed` : '\nAll passed');
process.exit(bad ? 1 : 0);
