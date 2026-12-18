// Checks "Walk me through it": every line a tour shows is the real line, with the right number,
// and the lines it marks as written by the change are exactly those. Builds a throwaway repo,
// changes it in the ways agents do (edits in several places, a new file, a deleted one), then
// compares.   Run: npm run check:tour
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-tour-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const { numbered, addedLines, place } = await import('../server/tour.ts');

const sh = (cmd: string) => execFileSync('sh', ['-c', cmd], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const dir = path.join(tmp, 'repo');
fs.mkdirSync(dir);
const lines = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `${tag} ${i + 1}`);
let bad = 0;
const ok = (name: string, v: boolean, x = '') => (v || bad++, console.log(v ? 'PASS' : 'FAIL', name, v ? '' : x));

sh('git init -q -b main');
fs.writeFileSync(path.join(dir, 'a.js'), lines(80, 'a').join('\n') + '\n');
fs.mkdirSync(path.join(dir, 'src'));
fs.writeFileSync(path.join(dir, 'src/b.js'), lines(20, 'b').join('\n') + '\n');
fs.writeFileSync(path.join(dir, 'gone.js'), 'bye\n');
sh('git add -A && git commit -qm start');
const from = sh('git rev-parse HEAD');

// Edits near the top, in the middle (a line removed, two added) and at the end.
const a = lines(80, 'a');
a.splice(2, 0, 'NEW top');
a[40] = 'CHANGED middle';
a.splice(50, 1, 'NEW mid 1', 'NEW mid 2');
a.push('NEW end');
fs.writeFileSync(path.join(dir, 'a.js'), a.join('\n') + '\n');
fs.writeFileSync(path.join(dir, 'src/new.js'), ['one', 'two', '', 'four'].join('\n') + '\n');
fs.rmSync(path.join(dir, 'gone.js'));
sh('git add -A && git commit -qm change');
const to = sh('git rev-parse HEAD');
const diff = sh(`git diff --no-color ${from} ${to}`);

// Every numbered line says what the file really has at that number.
const real = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
let file = '', wrong = 0, seen = 0;
for (const l of numbered(diff).split('\n')) {
  const f = /^\+\+\+ b\/(.+)$/.exec(l);
  if (f) file = f[1];
  if (/^\+\+\+ \/dev\/null/.test(l)) file = '';
  const m = /^(\d+)\+?\| (.*)$/.exec(l);
  if (m && file) {
    seen++;
    if (real(file)[Number(m[1]) - 1] !== m[2]) (wrong++, console.log('  ', file, m[1], JSON.stringify(m[2]), '≠', JSON.stringify(real(file)[Number(m[1]) - 1])));
  }
}
ok('numbered lines match the file', seen > 20 && wrong === 0, `${wrong} of ${seen} wrong`);

// The added lines are exactly the ones the change wrote.
const adds = addedLines(diff);
const want = new Set(a.flatMap((l, i) => (/^(NEW|CHANGED)/.test(l) ? [i + 1] : [])));
ok('added lines in a.js', [...want].every((n) => adds.get('a.js')?.has(n)) && adds.get('a.js')?.size === want.size, JSON.stringify([...(adds.get('a.js') ?? [])]));
ok('a new file is all added', [1, 2, 3, 4].every((n) => adds.get('src/new.js')?.has(n)));
ok('a deleted file has no stop', !adds.has('gone.js'));

// Stops: real lines whatever the plan says; bad files and numbers can't show made-up code.
const stops = await place(
  {
    stops: [
      { title: 'Middle', file: 'a.js', from: 39, to: 54, say: 's', notice: '' },
      { title: 'Too long', file: 'a.js', from: 1, to: 500, say: 's', notice: '' },
      { title: 'Prefixed', file: 'b/src/new.js', from: 1, to: 4, say: 's', notice: 'n', check: { q: 'q', a: 'a' } },
      { title: 'Not in the change', file: 'src/b.js', from: 1, to: 5, say: 's', notice: '' },
      { title: 'Made up', file: 'nope.js', from: 1, to: 5, say: 's', notice: '' },
      { title: 'Past the end', file: 'a.js', from: 900, to: 950, say: 's', notice: '' },
    ],
  },
  dir,
  to,
  adds,
);
const by = (t: string) => stops.find((s) => s.title === t);
const mid = by('Middle');
ok('a stop shows the real lines', !!mid && mid.code.every((l, i) => l === real('a.js')[mid.from - 1 + i]), JSON.stringify(mid));
ok('a stop marks the change', !!mid && mid.added.includes(41) && mid.added.includes(51) && mid.added.includes(52) && !mid.added.includes(45));
ok('a long stop is cut to 40 lines', by('Too long')?.code.length === 40);
ok('a/ b/ prefixes are read', by('Prefixed')?.code.join('|') === 'one|two||four' && by('Prefixed')?.check?.q === 'q');
ok('files the change did not touch get no stop', !by('Not in the change') && !by('Made up'));
ok('numbers past the end show the last line', by('Past the end')?.code.length === 1 && by('Past the end')?.from === real('a.js').length - 1);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `${bad} failed` : 'All passed');
process.exit(bad ? 1 : 0);
