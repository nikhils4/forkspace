import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Board, Branch, PrInfo } from '../shared/types.ts';
import { prStage, prsOf } from '../shared/stage.ts';
import { me, refreshPr } from './github.ts';
import { isGo } from './guard.ts';
import { prLine, prOwner } from './prline.ts';
import { emitBranch, emitToast, isRunning } from './runner.ts';
import { getBoard, getTurn, save } from './store.ts';

// Go mode, with "Merge pull requests when ready" on in the project's settings (off unless you turn
// it on): once an agent's pull request is ready (every check passed, no comments or requested
// changes, no approval missing, and GitHub itself says it can merge), Forkspace merges it.
// It waits for the same commit to stay ready across two reads, so a push whose checks haven't
// started yet is never mistaken for a green one. It merges exactly the commit it read, never with
// admin rights past the repo's own rules, and leaves the branch in place.

const run = promisify(execFile);
/** How long a commit must stay ready before it's merged. */
const WAIT_MS = Number(process.env.FORKSPACE_AUTOMERGE_WAIT_MS) || 90_000;

/** The pull request is ready by everything Forkspace read. Undefined when it is; otherwise why not. */
export function notReady(pr: PrInfo): string | undefined {
  if (pr.state !== 'OPEN') return 'not open';
  if (pr.error) return 'last read failed';
  if (!pr.sha) return 'no commit read';
  if (pr.headRepo) return 'from a fork';
  if (pr.chase?.need) return 'waiting on you';
  if (prStage(pr) !== 'ready') return 'not ready';
  if (!pr.clean) return 'GitHub says it can’t merge yet';
  return undefined;
}

/** Whether this project merges its agents' pull requests on its own. */
export const mergesOnItsOwn = (board?: Board) => !!board && isGo(board.permissionMode) && board.autoMerge === true;

const firstReady = new Map<string, { sha: string; at: number }>();
const tried = new Set<string>();
const busy = new Set<string>();

/** An agent is still at work on it: its own chat, or the pull request's line. */
function working(owner: Branch, pr: PrInfo) {
  const live = (id?: string) => !!id && (isRunning(id) || ['running', 'waiting'].includes(getTurn(id)?.status ?? ''));
  return live(owner.headNodeId) || live(prLine(owner, pr.url)?.headNodeId);
}

const methods = new Map<string, { how: string; at: number }>();
/** The repo's own merge setting: squash when it allows it, else a merge commit, else rebase. */
async function methodFor(url: string, cwd: string) {
  const repo = url.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1] ?? '';
  const had = methods.get(repo);
  if (had && Date.now() - had.at < 3_600_000) return had.how;
  const out = await run('gh', ['repo', 'view', repo, '--json', 'squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed'], { cwd, timeout: 30_000 }).then((r) => JSON.parse(r.stdout));
  const how = out.squashMergeAllowed ? '--squash' : out.mergeCommitAllowed ? '--merge' : '--rebase';
  methods.set(repo, { how, at: Date.now() });
  return how;
}

/** After each read of a branch's pull requests: merge the ones that have been ready long enough. */
export async function autoMerge(b: Branch) {
  const owner = prOwner(b) ?? b;
  const board = getBoard(owner.boardId);
  if (!mergesOnItsOwn(board) || owner.closed) {
    for (const pr of prsOf(owner)) firstReady.delete(pr.url);
    return;
  }
  for (const pr of prsOf(owner)) {
    if (notReady(pr) || working(owner, pr)) {
      firstReady.delete(pr.url);
      continue;
    }
    const sha = pr.sha!;
    const seen = firstReady.get(pr.url);
    if (!seen || seen.sha !== sha) {
      firstReady.set(pr.url, { sha, at: Date.now() });
      continue;
    }
    const key = `${pr.url}@${sha}`;
    if (Date.now() - seen.at < WAIT_MS || tried.has(key) || busy.has(pr.url)) continue;
    // Only your own work: a pull request you opened (the agents open them with your gh login).
    const who = await me();
    if (!who || pr.author?.toLowerCase() !== who) continue;
    tried.add(key);
    busy.add(pr.url);
    try {
      const how = await methodFor(pr.url, owner.cwd);
      await run('gh', ['pr', 'merge', pr.url, how, '--match-head-commit', sha], { cwd: owner.cwd, timeout: 120_000 });
      pr.autoMerge = { at: Date.now(), sha };
      emitToast(`Merged #${pr.number}${pr.title ? `: ${pr.title}` : ''}${pr.base ? ` into ${pr.base}` : ''}`);
    } catch (e: any) {
      const why = String(e?.stderr || e?.message || e).trim().split('\n').filter(Boolean).pop()?.slice(0, 240) ?? 'gh said no';
      pr.autoMerge = { at: Date.now(), sha, error: why };
      emitToast(`Couldn’t merge #${pr.number}: ${why}`, 'error');
    } finally {
      busy.delete(pr.url);
    }
    firstReady.delete(pr.url);
    save();
    emitBranch(owner);
    await refreshPr(owner.id, pr.url).catch(() => {});
  }
}
