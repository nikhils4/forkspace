// Checks that the Changes window shows a thread's own work and nothing else.
// Builds throwaway git repos, plays out the ways a folder gets touched by something other than
// the thread (another agent, a pull, a merge of main, a rebase), and compares what Forkspace
// would show with what the thread really did.   Run: npm run check:changes
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-check-'));
process.env.FORKSPACE_HOME = path.join(tmp, 'home');
const g = await import('../server/git.ts');
const { threadDiff, threadStat, stepDiff } = await import('../server/changes.ts');
type Turn = import('../shared/types.ts').TurnNode;
type Branch = import('../shared/types.ts').Branch;

const sh = (cwd: string, cmd: string) => execFileSync('sh', ['-c', cmd], { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const write = (dir: string, file: string, text: string) => (fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }), fs.writeFileSync(path.join(dir, file), text));
const lines = (n: number, tag = 'line') => Array.from({ length: n }, (_, i) => `${tag} ${i + 1}`).join('\n') + '\n';
const setLine = (dir: string, file: string, n: number, text: string) => {
  const l = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
  l[n - 1] = text;
  fs.writeFileSync(path.join(dir, file), l.join('\n'));
};

let seq = 0;
let clock = 1000;
const nodes: Turn[] = [];
const branches: Branch[] = [];
const world = { nodes, branches, running: () => false };

/** A repo with a remote, 3 files of 30 lines, one commit, pushed. */
function repo(name: string) {
  const origin = path.join(tmp, `${name}-origin.git`);
  const dir = path.join(tmp, name);
  sh(tmp, `git init -q --bare -b main ${origin} && git init -q -b main ${dir}`);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) write(dir, f, lines(30));
  sh(dir, `git add -A && git commit -qm start && git remote add origin ${origin} && git push -q -u origin main`);
  return dir;
}
function branch(dir: string, worktree = false): Branch {
  const b = { id: `b${++seq}`, boardId: 'board', cwd: dir, ...(worktree ? { worktree: dir } : {}) } as Branch;
  branches.push(b);
  return b;
}
/** Someone else lands a commit on main, on the remote only. */
function upstream(dir: string, file: string, n: number, text: string) {
  const other = path.join(tmp, `other-${++seq}`);
  sh(tmp, `git clone -q ${sh(dir, 'git remote get-url origin')} ${other}`);
  setLine(other, file, n, text);
  sh(other, `git commit -qam "someone else: ${file}" && git push -q origin main`);
}
type Step = Turn & { end: () => Promise<void> };
/** Start a step the way the runner does: snapshot first. `edited` = files its Edit tool wrote. */
async function begin(b: Branch, parent: Turn | null): Promise<Step> {
  const dir = b.worktree ?? b.cwd;
  const node = { kind: 'turn', id: `n${++seq}`, boardId: 'board', parentId: parent?.id ?? null, branchId: b.id, prompt: '', events: [], status: 'running', position: { x: 0, y: 0 }, createdAt: (clock += 10) } as unknown as Step;
  node.baseCommit = await g.snapshot(dir);
  node.snap = true;
  nodes.push(node);
  b.headNodeId = node.id;
  node.end = async () => {
    // The same bookkeeping as saveCheckpoint in the runner.
    const head = await g.git(dir, 'rev-parse', 'HEAD');
    node.baseCommit = await g.stepBase(dir, node.baseCommit!, await g.startHeadOf(dir, node.baseCommit!, true), head);
    node.commit = await g.snapshot(dir);
    node.status = 'done';
    node.finishedAt = clock += 10;
  };
  return node;
}
const edit = (node: Turn, dir: string, file: string, n: number, text: string) => {
  setLine(dir, file, n, text);
  node.events.push({ t: 'tool', id: `t${++seq}`, name: 'Edit', input: { file_path: path.join(dir, file) } } as any);
};

/** What the Changes window showed before: start of the thread to now, for the files its steps touched. */
async function before(turn: Turn) {
  const b = branches.find((x) => x.id === turn.branchId)!;
  const dir = b.worktree ?? b.cwd;
  const steps: Turn[] = [];
  for (let p: Turn | undefined = turn; p && p.branchId === turn.branchId; p = nodes.find((n) => n.id === p!.parentId)) steps.unshift(p);
  const end = await g.snapshot(dir);
  const files = new Set<string>();
  for (const s of steps) for (const f of await g.changedFiles(dir, s.baseCommit!, s.commit!)) files.add(f);
  return g.diffOf(dir, steps[0].baseCommit!, end, [...files]);
}

/** The changed lines of a diff, as "file: +text" / "file: -text", sorted. */
function changed(diff: string) {
  const out: string[] = [];
  let file = '';
  for (const l of diff.split('\n')) {
    const m = l.match(/^\+\+\+ b\/(.*)$/) ?? l.match(/^--- a\/(.*)$/);
    if (m) file = m[1];
    else if (/^[+-](?![+-]{2} )/.test(l) && !/^(\+\+\+|---) /.test(l)) out.push(`${file}: ${l}`);
  }
  return out.sort();
}
let failed = 0;
async function expect(name: string, turn: Turn, want: string[], opts: { beforeWrong?: boolean } = {}) {
  const got = changed(await threadDiff(world, turn));
  const old = changed(await before(turn).catch(() => ''));
  const ok = JSON.stringify(got) === JSON.stringify([...want].sort());
  const oldOk = JSON.stringify(old) === JSON.stringify([...want].sort());
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}   (before this fix: ${oldOk ? 'right' : `wrong, ${old.length} changed lines shown for ${want.length} real`})`);
  if (!ok) console.log('   want:', want.sort(), '\n   got: ', got);
  const st = await threadStat(world, turn);
  const adds = got.filter((l) => /: \+/.test(l)).length;
  if (st && st.insertions !== adds) (failed++, console.log(`FAIL ${name}: count says +${st.insertions}, diff has +${adds}`));
}

// 1. One agent, one folder of its own: the plain case.
{
  const dir = repo('plain');
  const b = branch(dir, true);
  const s = await begin(b, null);
  edit(s, dir, 'a.txt', 3, 'mine');
  await s.end();
  await expect('own copy, one step', s, ['a.txt: -line 3', 'a.txt: +mine']);
}
// 2. Two agents in the same folder at the same time.
{
  const dir = repo('shared');
  const [b1, b2] = [branch(dir), branch(dir)];
  const s1 = await begin(b1, null);
  const s2 = await begin(b2, null);
  edit(s1, dir, 'a.txt', 3, 'agent one');
  edit(s2, dir, 'b.txt', 5, 'agent two');
  await s1.end();
  await s2.end();
  await expect('shared folder, two agents at once (first)', s1, ['a.txt: -line 3', 'a.txt: +agent one']);
  await expect('shared folder, two agents at once (second)', s2, ['b.txt: -line 5', 'b.txt: +agent two']);
}
// 3. Shared folder: you commit your own work between its steps, in a file it also edits.
{
  const dir = repo('between');
  const b = branch(dir);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'step one');
  await s1.end();
  setLine(dir, 'a.txt', 25, 'your own edit');
  setLine(dir, 'c.txt', 2, 'your own edit');
  const s2 = await begin(b, s1);
  edit(s2, dir, 'a.txt', 10, 'step two');
  await s2.end();
  await expect('shared folder, your edits between its steps', s2, ['a.txt: -line 3', 'a.txt: +step one', 'a.txt: -line 10', 'a.txt: +step two']);
}
// 4. Shared folder: you pull other people's commits between its steps.
{
  const dir = repo('pulled');
  const b = branch(dir);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'step one');
  await s1.end();
  upstream(dir, 'a.txt', 28, 'from main');
  upstream(dir, 'b.txt', 4, 'from main');
  sh(dir, 'git stash -q && git pull -q && git stash pop -q');
  const s2 = await begin(b, s1);
  edit(s2, dir, 'c.txt', 7, 'step two');
  await s2.end();
  await expect('shared folder, a pull between its steps', s2, ['a.txt: -line 3', 'a.txt: +step one', 'c.txt: -line 7', 'c.txt: +step two']);
}
// 5. Own copy: the agent commits its work, then merges main into its branch (a PR with conflicts).
{
  const dir = repo('merge');
  sh(dir, 'git checkout -q -b feature');
  const b = branch(dir, true);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'feature work');
  sh(dir, 'git commit -qam "feature work"');
  await s1.end();
  upstream(dir, 'b.txt', 4, 'from main');
  upstream(dir, 'c.txt', 9, 'from main');
  upstream(dir, 'a.txt', 28, 'from main');
  const s2 = await begin(b, s1);
  sh(dir, 'git fetch -q && git merge -q --no-edit origin/main');
  edit(s2, dir, 'a.txt', 12, 'after the merge');
  await s2.end();
  await expect('own copy, the agent merges main in', s2, ['a.txt: -line 3', 'a.txt: +feature work', 'a.txt: -line 12', 'a.txt: +after the merge']);
  const one = changed(await stepDiff(world, s2));
  const okStep = JSON.stringify(one) === JSON.stringify(['a.txt: +after the merge', 'a.txt: -line 12']);
  if (!okStep) failed++;
  console.log(`${okStep ? 'ok  ' : 'FAIL'} own copy, the merge step on its own shows only its edit`, okStep ? '' : one);
}
// 6. Own copy: the agent rebases its commits onto a newer main.
{
  const dir = repo('rebase');
  sh(dir, 'git checkout -q -b feature');
  const b = branch(dir, true);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'feature work');
  sh(dir, 'git commit -qam "feature work"');
  await s1.end();
  upstream(dir, 'b.txt', 4, 'from main');
  upstream(dir, 'a.txt', 28, 'from main');
  const s2 = await begin(b, s1);
  sh(dir, 'git fetch -q && git rebase -q origin/main');
  edit(s2, dir, 'c.txt', 2, 'after the rebase');
  await s2.end();
  await expect('own copy, the agent rebases onto main', s2, ['a.txt: -line 3', 'a.txt: +feature work', 'c.txt: -line 2', 'c.txt: +after the rebase']);
}
// 7. Own copy: you edit by hand between steps and after the last one. That's this thread's work too.
{
  const dir = repo('hand');
  const b = branch(dir, true);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'step one');
  await s1.end();
  setLine(dir, 'a.txt', 20, 'by hand');
  const s2 = await begin(b, s1);
  edit(s2, dir, 'b.txt', 1, 'step two');
  await s2.end();
  write(dir, 'new.txt', 'added by hand\n');
  await expect('own copy, your hand edits count', s2, ['a.txt: -line 3', 'a.txt: +step one', 'a.txt: -line 20', 'a.txt: +by hand', 'b.txt: -line 1', 'b.txt: +step two', 'new.txt: +added by hand']);
}
// 8. A fork: the thread it came from is not this thread's work.
{
  const dir = repo('fork');
  const b = branch(dir, true);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'parent thread');
  await s1.end();
  const copy = path.join(tmp, 'fork-copy');
  await g.addWorktree(dir, copy, 'forked', s1.commit!);
  const fb = branch(copy, true);
  const f1 = await begin(fb, s1);
  edit(f1, copy, 'b.txt', 6, 'the fork');
  await f1.end();
  await expect('a fork shows only its own work', f1, ['b.txt: -line 6', 'b.txt: +the fork']);
}
// 9. A command made the change (no edit tool), and the agent committed along the way.
{
  const dir = repo('command');
  const b = branch(dir, true);
  const s = await begin(b, null);
  sh(dir, 'printf "generated\\n" > gen.txt && git add -A && git commit -qm "its own commit"');
  setLine(dir, 'c.txt', 30, 'by a script');
  await s.end();
  await expect('changes made by commands and its own commits', s, ['gen.txt: +generated', 'c.txt: -line 30', 'c.txt: +by a script']);
}
// 10. An earlier step, opened later: only what the thread had done by then.
{
  const dir = repo('earlier');
  const b = branch(dir, true);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'step one');
  await s1.end();
  const s2 = await begin(b, s1);
  edit(s2, dir, 'a.txt', 9, 'step two');
  await s2.end();
  const got = changed(await threadDiff(world, s1));
  const ok = JSON.stringify(got) === JSON.stringify(['a.txt: +step one', 'a.txt: -line 3']);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} an earlier step shows the thread up to then`, ok ? '' : got);
}
// 11. Edit, then undo it in a later step: nothing changed.
{
  const dir = repo('undo');
  const b = branch(dir, true);
  const s1 = await begin(b, null);
  edit(s1, dir, 'a.txt', 3, 'tried this');
  await s1.end();
  const s2 = await begin(b, s1);
  edit(s2, dir, 'a.txt', 3, 'line 3');
  await s2.end();
  await expect('a change that was undone shows nothing', s2, []);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nAll good.');
process.exit(failed ? 1 : 0);
