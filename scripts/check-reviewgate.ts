// The review gate stops loops: one review, its fix round goes up, and low findings never hold a push.
// Run: npm run check:reviewgate
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { markReviewed, pushGate, lastReview, MAX_REVIEWS } = await import('../server/reviewgate.ts');
const { mustFix } = await import('../server/review.ts');

let failed = 0;
const ok = (what: string, cond: boolean) => {
  if (!cond) failed++;
  console.log(`${cond ? '  ok ' : 'FAIL '} ${what}`);
};

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-gate-')));
const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
git('init', '-q', '-b', 'main');
git('config', 'user.email', 't@t');
git('config', 'user.name', 't');
fs.writeFileSync(path.join(root, 'a.ts'), 'a\n');
git('add', '-A');
git('commit', '-qm', 'base');
git('checkout', '-qb', 'work');
const base = git('rev-parse', 'HEAD');
const step = (n: number) => {
  fs.writeFileSync(path.join(root, 'a.ts'), `a${n}\n`);
  git('commit', '-qam', `step ${n}`);
};

try {
  step(1);
  ok('no review yet: the push waits', pushGate(root)?.decision === 'deny');
  markReviewed(root, { base, snap: git('rev-parse', 'HEAD'), open: ['a real bug'] });
  ok('review found a bug, nothing fixed: waits', pushGate(root)?.decision === 'deny');
  step(2);
  ok('the fix round goes up without another review', pushGate(root) === null);

  markReviewed(root, { base, snap: git('rev-parse', 'HEAD'), open: [] });
  ok(`counts reviews on the branch (${lastReview(root)?.reviews})`, lastReview(root)?.reviews === 2);
  step(3);
  ok(`after ${MAX_REVIEWS} reviews new work goes up too`, pushGate(root) === null);

  // A fresh branch: a clean review, then new work, is read once more.
  markReviewed(root, { base: 'other', snap: git('rev-parse', 'HEAD'), open: [] });
  ok('a new base starts the count again', lastReview(root)?.reviews === 1);
  step(4);
  ok('new work after one clean review: read once more', pushGate(root)?.decision === 'deny');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

const f = (severity: 'high' | 'medium' | 'low', sure: 'certain' | 'likely' | 'possible') => ({ what: 'x', severity, sure, inScope: true }) as any;
ok('a low finding, even certain, is set aside', !mustFix(f('low', 'certain')));
ok('a guess is set aside', !mustFix(f('high', 'possible')));
ok('a medium likely bug must be fixed', mustFix(f('medium', 'likely')));

console.log(failed ? `${failed} failed` : 'Review gate: all good.');
process.exit(failed ? 1 : 0);
