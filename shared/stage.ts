import type { Branch, PrInfo, Shelf, TurnNode } from './types.ts';

// One status for every line and task, used by the desktop (sidebar, tabs, Work page) and by the
// phone link, so both always agree on what needs you, what's working and what's finished.

export type Stage = 'needs' | 'error' | 'failing' | 'feedback' | 'working' | 'checking' | 'ready' | 'review' | 'idle' | 'merged' | 'done';

/** Most urgent first. */
export const STAGES: Stage[] = ['needs', 'error', 'failing', 'feedback', 'working', 'checking', 'ready', 'review', 'idle', 'merged', 'done'];

export const STAGE_LABEL: Record<Stage, string> = {
  needs: 'Needs you',
  error: 'Failed',
  failing: 'Checks failing',
  feedback: 'Has comments',
  working: 'Working',
  checking: 'Checks running',
  ready: 'Ready to merge',
  review: 'Ready for review',
  idle: 'Idle',
  merged: 'Merged',
  done: 'Done',
};

/** What GitHub says, as a stage (undefined when there's no open PR to talk about). */
/** A branch's pull requests (older state had just one). */
export const prsOf = (b?: Branch) => b?.prs ?? (b?.pr ? [b.pr] : []);

export function prStage(pr?: PrInfo): Stage | undefined {
  if (!pr?.state) return undefined;
  if (pr.state === 'MERGED') return 'merged';
  if (pr.state === 'CLOSED') return 'done';
  if ((pr.checks?.failing ?? 0) > 0 || pr.conflicts) return 'failing';
  if ((pr.bugs ?? 0) + (pr.comments ?? 0) > 0 || pr.changesRequested) return 'feedback';
  if ((pr.checks?.pending ?? 0) > 0) return 'checking';
  // GitHub blocks it: waiting on an approval, on threads to resolve, or on something else there.
  return pr.draft || pr.needsApproval || pr.unread || pr.blocked || pr.toResolve ? 'review' : 'ready';
}

/** A line's stage: the agent first (it needs you, it's working, it failed), then its PR. 'idle' when
 * it's simply finished; the desktop turns that into 'review' while you haven't looked. */
export function lineStage(turns: TurnNode[], branch: Branch | undefined, completed = false): Stage {
  // A side question waiting for your OK counts too: the step it's on can have finished long ago.
  if (turns.some((t) => t.status === 'waiting' || t.asides?.some((a) => a.pending))) return 'needs';
  if (turns.some((t) => t.status === 'running')) return 'working';
  // Forkspace's review reading the change doesn't hold the agent: it's done, and its review line says
  // the review is still checking. Only findings sent back start it again.
  // It found problems it left for you, on the newest step.
  if (branch?.review?.stage === 'found' && branch.review.nodeId === branch.headNodeId) return 'needs';
  const team = branch?.team?.stage;
  if (team === 'brief' || team === 'stuck' || team === 'paused') return 'needs';
  if (team === 'proving' || team === 'challenging') return 'working';
  const last = turns[turns.length - 1];
  const pr = prStage(branch?.pr);
  if (pr && pr !== 'review') return pr;
  if (last?.status === 'error') return 'error';
  if (completed) return 'done';
  if (pr) return pr;
  return 'idle';
}

/** Active or idle, for the desktop's sidebar (the phones have the same rule in their Models files).
 * An agent stays Active until you put it away: finishing, a merged pull request or quiet hours never
 * move it. Moved to Idle, it stays there until it does something new; working or waiting on you is
 * always active. A repeating task's quiet runs don't count: `live` and `last` leave them out.
 * `last` is when it last did something. */
export function isActive(a: { live: boolean; openPr?: boolean; last: number; seen?: number; shelf?: Shelf }) {
  if (a.live || a.shelf?.to === 'active') return true;
  return !(a.shelf?.to === 'idle' && a.last <= a.shelf.at);
}

export const worst = (stages: Stage[]): Stage => stages.reduce((a, b) => (STAGES.indexOf(b) < STAGES.indexOf(a) ? b : a), 'done' as Stage);
