import type { Branch, PrInfo, TurnNode } from './types.ts';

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
  return pr.draft ? 'review' : 'ready';
}

/** A line's stage: the agent first (it needs you, it's working, it failed), then its PR. 'idle' when
 * it's simply finished; the desktop turns that into 'review' while you haven't looked. */
export function lineStage(turns: TurnNode[], branch: Branch | undefined, completed = false): Stage {
  if (turns.some((t) => t.status === 'waiting')) return 'needs';
  if (turns.some((t) => t.status === 'running')) return 'working';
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

export const worst = (stages: Stage[]): Stage => stages.reduce((a, b) => (STAGES.indexOf(b) < STAGES.indexOf(a) ? b : a), 'done' as Stage);

/** A task is finished when you marked it done, or when every line of it is merged or closed. */
export const finishedStage = (s: Stage) => s === 'done' || s === 'merged';
