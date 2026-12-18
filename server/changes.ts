import fs from 'node:fs';
import path from 'node:path';
import type { Branch, TurnEvent, TurnNode } from '../shared/types.ts';
import * as g from './git.ts';

// What a thread itself changed, and nothing else.
//
// Comparing "the folder when the thread started" with "the folder now" is wrong whenever anything
// else touched the folder in between: another agent working in the same folder, your own commits
// and pulls, or the agent merging main into its branch. All of that used to show up as this
// thread's work.
//
// So a thread's changes are built from its own stretches of work, one at a time:
//   - each step, from its start to its end;
//   - in a thread's own copy, the time between steps too (your hand edits there, parts joined in).
// From every stretch two things are taken out: commits that came in from elsewhere (a merge or
// rebase of main, a pull), and, in a shared folder, files another agent was editing at the same
// time. What's left is laid, stretch after stretch, on the thread's starting point. The result is
// compared with that starting point.

type Stat = { files: number; insertions: number; deletions: number };

export interface World {
  nodes: readonly unknown[];
  branches: readonly Branch[];
  running: (nodeId: string) => boolean;
}

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const isTurn = (n: any): n is TurnNode => n?.kind === 'turn';
const dirOf = (b: Branch) => b.worktree ?? b.cwd;

const real = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/** Files a step's edit tools wrote (its helpers' too), as paths inside the repo. */
function editedFiles(events: TurnEvent[], top: string, into = new Set<string>()) {
  for (const e of events) {
    if (e.t !== 'tool') continue;
    const file = (e.input as any)?.file_path ?? (e.input as any)?.notebook_path;
    if (EDITS.has(e.name) && typeof file === 'string') {
      const rel = path.relative(top, real(path.dirname(file)) + path.sep + path.basename(file));
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) into.add(rel.split(path.sep).join('/'));
    }
    if (e.sub) editedFiles(e.sub, top, into);
  }
  return into;
}

/** One request's lookups, so the same question is asked of git once. */
class Ctx {
  readonly w: World;
  constructor(w: World) {
    this.w = w;
  }
  private memo = new Map<string, Promise<any>>();
  once<T>(key: string, make: () => Promise<T>): Promise<T> {
    let p = this.memo.get(key);
    if (!p) this.memo.set(key, (p = make()));
    return p;
  }
  turn = (id: string) => this.w.nodes.find((n): n is TurnNode => isTurn(n) && n.id === id);
  branch = (id: string) => this.w.branches.find((b) => b.id === id);
  live = (dir: string) => this.once(`live:${dir}`, () => g.snapshot(dir));
  top = (dir: string) => this.once(`top:${dir}`, async () => real((await g.repoRoot(dir)) ?? dir));
  head = (dir: string) => this.once(`head:${dir}`, () => g.git(dir, 'rev-parse', 'HEAD').catch(() => ''));
  /** The commit a snapshot sits on; a real commit is its own. */
  under = (dir: string, ref: string) => this.once(`under:${ref}`, async () => ((await g.isSnapshot(dir, ref)) ? g.git(dir, 'rev-parse', `${ref}^`) : ref));
  tree = (dir: string, ref: string) => this.once(`tree:${ref}`, () => g.treeOf(dir, ref));
}

/**
 * Where a stretch of work really starts, once commits that came in from elsewhere are counted
 * out. The folder was on one commit at the start and another at the end; if the commits between
 * include other people's (they're on a remote under another branch's name), the start is moved
 * forward to "the start, with their work already in". Returns a tree or commit to compare from.
 */
async function withoutIncoming(c: Ctx, dir: string, from: string, to: string): Promise<string> {
  try {
    const [startHead, endHead] = [await c.under(dir, from), await c.under(dir, to)];
    if (startHead === endHead) return from;
    const all = (await g.git(dir, 'rev-list', '--topo-order', '--max-count=5000', endHead, '--not', startHead)).split('\n').filter(Boolean);
    if (!all.length) return from;
    const branch = await g.git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').catch(() => 'HEAD');
    // Yours: commits no remote has, or only your own pushed copy of this branch.
    const own = new Set((await g.git(dir, 'rev-list', '--max-count=5000', endHead, '--not', startHead, `--exclude=*/${branch}`, '--exclude=*/HEAD', '--remotes')).split('\n').filter(Boolean));
    const theirs = all.find((x) => !own.has(x));
    if (!theirs) return from;
    const base = await g.git(dir, 'merge-base', startHead, theirs);
    return (await g.mergeTrees(dir, base, from, theirs)) ?? from;
  } catch {
    return from;
  }
}

/** Steps of other threads at work in the same folder while this step ran: the files they edited. */
async function othersFiles(c: Ctx, step: TurnNode, mine: Set<string>, dir: string): Promise<Set<string>> {
  const out = new Set<string>();
  const top = await c.top(dir);
  const now = Date.now();
  const end = (n: TurnNode) => n.finishedAt ?? (c.w.running(n.id) ? now : n.createdAt + (n.durationMs ?? 0));
  for (const n of c.w.nodes) {
    if (!isTurn(n) || n.id === step.id || mine.has(n.id)) continue;
    const b = c.branch(n.branchId);
    if (!b || real(dirOf(b)) !== real(dir)) continue;
    if (n.createdAt >= end(step) || end(n) <= step.createdAt) continue;
    editedFiles(n.events, top, out);
  }
  if (out.size) for (const f of editedFiles(step.events, top)) out.delete(f);
  return out;
}

type Stretch = { from: string; to: string };

/** A step's own work: where it starts (incoming commits counted out) and the tree it ends on. */
async function stepStretch(c: Ctx, step: TurnNode, mine: Set<string>, last: boolean): Promise<Stretch | null> {
  const b = c.branch(step.branchId);
  if (!b || !step.baseCommit) return null;
  const dir = dirOf(b);
  let from = step.baseCommit;
  let to = step.commit;
  if (!to && !c.w.running(step.id)) to = c.w.nodes.find((n): n is TurnNode => isTurn(n) && n.parentId === step.id && n.branchId === step.branchId && !!n.baseCommit)?.baseCommit;
  if (c.w.running(step.id) || (!to && last)) to = await c.live(dir);
  if (!to) return null;
  from = await withoutIncoming(c, dir, from, to);
  // A shared folder: files another agent was editing at the same time are theirs, not this step's.
  let end = await c.tree(dir, to);
  if (!b.worktree) {
    const theirs = await othersFiles(c, step, mine, dir);
    if (theirs.size) {
      const changed = new Set(await g.changedFiles(dir, from, to));
      end = await g.treeWithout(dir, from, to, [...theirs].filter((f) => changed.has(f)));
    }
  }
  return { from, to: end };
}

/** Lay stretches, in order, on the first one's start. Returns [start, end] to compare. */
async function compose(dir: string, c: Ctx, stretches: Stretch[]): Promise<[string, string] | null> {
  if (!stretches.length) return null;
  const start = stretches[0].from;
  let acc = await c.tree(dir, start);
  for (const s of stretches) {
    const [from, to] = [await c.tree(dir, s.from), await c.tree(dir, s.to)];
    if (from === to) continue;
    // Nothing else happened in between: the stretch's end is the new state as it stands.
    if (acc === from) acc = to;
    else acc = (await g.mergeTrees(dir, s.from, acc, s.to)) ?? to;
  }
  return [start, acc];
}

/** The thread's own steps up to `turn`, oldest first (not the thread it was forked from). */
function ownSteps(c: Ctx, turn: TurnNode) {
  const steps: TurnNode[] = [];
  for (let p: TurnNode | undefined = turn; p && p.branchId === turn.branchId; p = p.parentId ? c.turn(p.parentId) : undefined) if (p.baseCommit) steps.unshift(p);
  return steps;
}

/** Everything this thread changed up to `turn`, as a [from, to] pair of trees to compare. */
async function threadPair(c: Ctx, turn: TurnNode): Promise<{ dir: string; pair: [string, string] } | null> {
  const b = c.branch(turn.branchId);
  if (!b) return null;
  const dir = dirOf(b);
  const steps = ownSteps(c, turn);
  if (!steps.length) return null;
  const mine = new Set(steps.map((s) => s.id));
  const latest = c.w.running(turn.id) || b.headNodeId === turn.id || !turn.commit;
  const stretches: Stretch[] = [];
  let prevEnd: string | undefined;
  for (const [i, s] of steps.entries()) {
    // Its own copy: what happened there between steps is this thread's too (hand edits, joined parts).
    if (b.worktree && prevEnd && s.baseCommit && prevEnd !== s.baseCommit) stretches.push({ from: await withoutIncoming(c, dir, prevEnd, s.baseCommit), to: s.baseCommit });
    const st = await stepStretch(c, s, mine, i === steps.length - 1);
    if (st) stretches.push(st);
    prevEnd = c.w.running(s.id) ? undefined : (s.commit ?? prevEnd);
  }
  // Its own copy, after the last step: the folder as it is now.
  if (b.worktree && latest && prevEnd) {
    const now = await c.live(dir);
    if ((await c.tree(dir, now)) !== (await c.tree(dir, prevEnd))) stretches.push({ from: await withoutIncoming(c, dir, prevEnd, now), to: now });
  }
  const pair = await compose(dir, c, stretches);
  return pair && { dir, pair };
}

/** Everything this thread changed up to this step, as the two trees to compare. */
export async function threadPairOf(w: World, turn: TurnNode) {
  return threadPair(new Ctx(w), turn);
}

/** The diff of everything this thread changed, up to this step. */
export async function threadDiff(w: World, turn: TurnNode): Promise<string> {
  const r = await threadPair(new Ctx(w), turn);
  return r ? g.diff(r.dir, r.pair[0], r.pair[1]) : '';
}

/** The diff and its counts in one go. */
export async function threadView(w: World, turn: TurnNode): Promise<{ diff: string; stat: Stat | null }> {
  const r = await threadPair(new Ctx(w), turn);
  if (!r) return { diff: '', stat: null };
  const [diff, stat] = await Promise.all([g.diff(r.dir, r.pair[0], r.pair[1]), g.diffStat(r.dir, r.pair[0], r.pair[1]).catch(() => null)]);
  return { diff, stat };
}

/** The files this thread changed, up to this step. */
export async function threadFiles(w: World, turn: TurnNode): Promise<string[]> {
  const r = await threadPair(new Ctx(w), turn);
  return r ? g.changedFiles(r.dir, r.pair[0], r.pair[1]) : [];
}

/** Counts for threadDiff. */
export async function threadStat(w: World, turn: TurnNode): Promise<Stat | null> {
  const r = await threadPair(new Ctx(w), turn);
  return r ? g.diffStat(r.dir, r.pair[0], r.pair[1]) : null;
}

async function stepPair(c: Ctx, step: TurnNode): Promise<{ dir: string; pair: [string, string] } | null> {
  const b = c.branch(step.branchId);
  if (!b) return null;
  const st = await stepStretch(c, step, new Set(ownSteps(c, step).map((s) => s.id)), true);
  return st && { dir: dirOf(b), pair: [st.from, st.to] };
}

/** The diff of one step's own work. */
export async function stepDiff(w: World, step: TurnNode): Promise<string> {
  const r = await stepPair(new Ctx(w), step);
  return r ? g.diff(r.dir, r.pair[0], r.pair[1]) : '';
}

/** Counts for stepDiff. */
export async function stepStat(w: World, step: TurnNode): Promise<Stat | null> {
  const r = await stepPair(new Ctx(w), step);
  return r ? g.diffStat(r.dir, r.pair[0], r.pair[1]) : null;
}
