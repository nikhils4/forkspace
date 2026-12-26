import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { nanoid } from 'nanoid';
import type { Board, Branch, PrInfo, TurnNode } from '../shared/types.ts';
import { addWorktree, changedFiles, git, mergeTrees, snapshot } from './git.ts';
import { getBranch, getTurn, HOME, save, state } from './store.ts';

// A pull request's own line. Work on a pull request (failing checks, conflicts, reading comments)
// never goes into the chat you're in: it gets a branch of the thread, and a separate copy of the
// code at the pull request's newest commit, so your chat and the files in your folder stay as they are.

const run = promisify(execFile);
const REF = (n: number) => `refs/forkspace/pr/${n}`;

/** The line that works on this pull request of `owner`'s, once there is one. */
export const prLine = (owner: Branch, url: string) => state.branches.find((b) => b.prLine?.of === owner.id && b.prLine.url === url && b.headNodeId);
/** The branch whose pull request this is: a pull request's line points back at the one that opened it. */
export const prOwner = (b: Branch | undefined) => (b?.prLine && getBranch(b.prLine.of)) || b;

/** owner/repo (lower case) → remote name, for the folder's GitHub remotes. */
async function remotes(cwd: string) {
  const out = await git(cwd, 'remote', '-v').catch(() => '');
  const map = new Map<string, string>();
  for (const m of out.matchAll(/^(\S+)\s.*?github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\s/gm)) if (!map.has(`${m[2]}/${m[3]}`.toLowerCase())) map.set(`${m[2]}/${m[3]}`.toLowerCase(), m[1]);
  return map;
}
const baseRepo = (pr: PrInfo) => pr.url.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1].toLowerCase() ?? '';

/** Get the pull request's newest commit from GitHub, without touching any branch. Never asks for a password. */
async function fetchPr(root: string, remote: string, { number: n, sha }: PrInfo) {
  const got = await run('git', ['fetch', '-q', '--no-tags', remote, `+refs/pull/${n}/head:${REF(n)}`], {
    cwd: root,
    timeout: 120_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -oBatchMode=yes' },
  }).catch((e) => e as Error);
  if (!(got instanceof Error)) return;
  // Can't reach GitHub with git from here: the commit itself is often here already, since the work was done here.
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('git could not fetch it from GitHub.');
  await git(root, 'cat-file', '-e', `${sha}^{commit}`).catch(() => {
    throw new Error('git could not fetch it from GitHub.');
  });
  await git(root, 'update-ref', REF(n), sha!);
}

/** Make the line: a new branch of the thread with its own copy at the pull request's newest commit.
 * Not a git project, or another repo's pull request: no copy to make, so it works in the project's folder. */
export async function makeLine(board: Board, owner: Branch, pr: PrInfo): Promise<Branch> {
  const id = nanoid(8);
  const branch: Branch = { id, boardId: board.id, cwd: board.cwd, purpose: `PR #${pr.number}`, prLine: { of: owner.id, url: pr.url, number: pr.number } };
  const remote = board.repoRoot ? (await remotes(board.repoRoot)).get(baseRepo(pr)) : undefined;
  if (board.repoRoot && remote) {
    await fetchPr(board.repoRoot, remote, pr);
    const dir = path.join(HOME, 'worktrees', board.id, id);
    const gitBranch = `forkspace/pr-${pr.number}-${id}`;
    await addWorktree(board.repoRoot, dir, gitBranch, REF(pr.number));
    branch.worktree = dir;
    branch.gitBranch = gitBranch;
    branch.cwd = board.relPath ? path.join(dir, board.relPath) : dir;
  }
  return branch;
}

/** Before more work on it: bring the copy up to GitHub's newest commit, when nothing here would be lost. */
export async function freshenLine(board: Board, line: Branch, pr: PrInfo) {
  const dir = line.worktree;
  if (!dir || !board.repoRoot) return;
  // Its folder was cleaned away: put it back from its own git branch.
  if (!fs.existsSync(dir) && line.gitBranch) {
    await git(board.repoRoot, 'worktree', 'prune');
    await git(board.repoRoot, 'worktree', 'add', '-q', dir, line.gitBranch);
  }
  const remote = (await remotes(board.repoRoot)).get(baseRepo(pr));
  if (!remote) return;
  await fetchPr(board.repoRoot, remote, pr);
  if (await git(dir, 'status', '--porcelain')) return;
  const behind = await git(dir, 'merge-base', '--is-ancestor', 'HEAD', REF(pr.number)).then(
    () => true,
    () => false,
  );
  if (behind) await git(dir, 'merge', '-q', '--ff-only', REF(pr.number));
}

/** Is the work of these steps in the pull request on GitHub? It's compared by content: the commit there
 * moving on (a teammate's push, GitHub's "Update branch") says nothing about work that's only in this copy. */
export async function onGitHub(board: Board, line: Branch, pr: PrInfo, steps: TurnNode[]): Promise<boolean> {
  const dir = line.worktree;
  const remote = board.repoRoot && (await remotes(board.repoRoot)).get(baseRepo(pr));
  if (!dir || !board.repoRoot || !remote) throw new Error('There is no copy to compare.');
  await fetchPr(board.repoRoot, remote, pr);
  let there = (await git(dir, 'rev-parse', REF(pr.number))).trim();
  // Just after a push, GitHub's pull/N/head can still point at the commit before. Comparing with that
  // says "not pushed" and nothing looks again, so fetch the commit GitHub reported, or wait for the next read.
  if (pr.sha && there !== pr.sha) {
    await run('git', ['fetch', '-q', '--no-tags', remote, pr.sha], { cwd: board.repoRoot, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -oBatchMode=yes' } }).catch(() => {});
    if (!(await git(dir, 'cat-file', '-e', `${pr.sha}^{commit}`).then(() => true, () => false))) throw new Error('GitHub has not caught up yet.');
    there = pr.sha;
  }
  return workIn(dir, there, steps);
}

/** Is what these steps changed in the folder already in the commit `there`? */
export async function workIn(dir: string, there: string, steps: Pick<TurnNode, 'baseCommit' | 'commit'>[]): Promise<boolean> {
  const here = await git(dir, 'rev-parse', 'HEAD');
  const committed = await git(dir, 'merge-base', '--is-ancestor', here, there).then(() => true, () => false);
  if (committed && !(await git(dir, 'status', '--porcelain'))) return true;
  const files = new Set<string>();
  for (const s of steps) if (s.baseCommit && s.commit) for (const f of await changedFiles(dir, s.baseCommit, s.commit)) files.add(f);
  // Lay this copy's work on what GitHub has: nothing new in those files means it's all there.
  const now = await snapshot(dir);
  const both = (await mergeTrees(dir, await git(dir, 'merge-base', here, there), there, now)) ?? now;
  return !(await changedFiles(dir, there, both)).some((f) => !files.size || files.has(f));
}

/** Told to the agent in front of work on a pull request: where it is, and how its work gets to GitHub. */
export async function lineNote(board: Board, line: Branch, pr: PrInfo) {
  if (!line.worktree) return 'This is the pull request\'s own chat. The main chat may be working in this same folder: check git status first, and leave changes that aren\'t yours alone.';
  const all = await remotes(line.cwd);
  const remote = all.get((pr.headRepo ?? baseRepo(pr)).toLowerCase());
  return [
    `This is the pull request's own chat, with its own copy of the project: ${line.cwd}. It is on the git branch \`${line.gitBranch}\`, which started at the pull request's newest commit. The main chat goes on in ${getBranch(line.prLine!.of)?.cwd ?? board.cwd}: don't edit, commit or switch branches there.`,
    `Files git doesn't track (installed packages, .env) aren't in this copy. Install what you need to run the checks, and say so if one can't run here.`,
    `First run \`git fetch\` and see whether \`${REF(pr.number)}\` has commits this copy doesn't; if so, bring them in before you change anything.`,
    remote && pr.head ? `To update the pull request, push this copy's work to its branch: \`git push ${remote} HEAD:${pr.head}\`.` : "The pull request comes from a repo that isn't one of this folder's git remotes: say so, and say where the work has to be pushed.",
  ].join(' ');
}

/** Told to the main chat after work was done on one of its pull requests elsewhere. */
export function mainNote(node: TurnNode) {
  const before = node.parentId ? getTurn(node.parentId)?.createdAt : undefined;
  if (!before) return '';
  // The other way: a pull request's own chat hears that its main chat moved on.
  if (node.forPr) {
    const of = getBranch(node.branchId)?.prLine?.of;
    const moved = of && state.nodes.some((n) => n.kind === 'turn' && n.branchId === of && (n.finishedAt ?? 0) > before);
    return moved ? `[Forkspace: since the last message here, the main chat this pull request came from did more work (read it with mcp__forkspace__read_line, line "Main"). Check it before you decide something it may have settled.]\n\n` : '';
  }
  const lines = state.branches.filter((b) => b.prLine?.of === node.branchId && state.nodes.some((n) => n.kind === 'turn' && n.branchId === b.id && !n.lookOnly && (n.finishedAt ?? 0) > before));
  if (!lines.length) return '';
  return `[Forkspace: since the last message here, work was done on ${lines.map((b) => `pull request #${b.prLine!.number}`).join(' and ')} in its own chat and its own copy of the code (read it with mcp__forkspace__read_line, line ${lines.map((b) => b.id).join(', ')}). Its branch on GitHub can have commits this folder doesn't: git fetch and compare before you commit to or push that branch.]\n\n`;
}

/** A chat you started on a pull request: its first step hears which pull request, and where to work. */
export function startNote(node: TurnNode) {
  const note = node.forPr ? getBranch(node.branchId)?.prLine?.note : undefined;
  return note && !state.nodes.some((n) => n.kind === 'turn' && n.branchId === node.branchId && n.createdAt < node.createdAt) ? `${note}\n\n` : '';
}

export const addLine = (branch: Branch) => {
  state.branches.push(branch);
  save();
};
