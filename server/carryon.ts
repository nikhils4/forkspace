// Forkspace stopped while agents were working: a restart, a crash, a reboot. Their
// sessions are on disk, so each one carries on from where it was, as the next step.

import type { Attachment, TurnNode } from '../shared/types.ts';
import { leftoversKnown } from './leftovers.ts';
import { AGAIN, CARRY_ON, emitBranch, isRunning, rerun, startTurn, touch, unreadToQueue } from './runner.ts';
import { carriedRun } from './repeats.ts';
import { getBoard, getBranch, getTurn, save, state } from './store.ts';

/** Cut off longer ago than this: the moment has passed, so it waits for you. */
const MAX_AGE = 24 * 3_600_000;
/** Cut off this many times in a row: something about the work may be what stops Forkspace. */
const MAX_ROW = 2;

/** Where a Team task is while a step of this kind works. */
const STAGE = { brief: 'understanding', build: 'building', fix: 'fixing', join: 'building' } as const;

/**
 * Run a failed step again (out of usage on one model, a dropped connection). One that had done
 * nothing runs again in its place, with your message as you wrote it. One that had started carries on
 * as a new step, so what it did stays. Messages waiting on it go along either way.
 */
export async function tryAgain(nodeId: string): Promise<TurnNode> {
  const n = getTurn(nodeId);
  if (n?.status !== 'error' || isRunning(n.id)) throw new Error('This step did not fail.');
  const branch = getBranch(n.branchId);
  if (!branch || branch.headNodeId !== n.id) throw new Error('This chat has moved on since.');
  const acted = n.events.some((e) => e.t === 'tool' || e.t === 'you');
  if (n.teamRole && branch.team) {
    branch.team.stage = STAGE[n.teamRole];
    delete branch.team.note;
    emitBranch(branch);
  }
  if (!acted || !n.sessionId) return rerun(n);
  const queued = n.queued ?? [];
  n.queued = undefined;
  try {
    const next = await startTurn(
      n.boardId,
      n.id,
      AGAIN + (queued.length ? `\n\nThe person also wrote this:\n\n${queued.map((q) => q.prompt).join('\n\n')}` : ''),
      { x: n.position.x, y: n.position.y + 320 },
      queued.flatMap((q) => q.attachments ?? []),
      false,
      n.teamRole,
      undefined,
      undefined,
      n.lookOnly,
      n.repeat && { id: n.repeat.id, quiet: n.repeat.quiet },
      undefined,
      undefined,
      n.plan === 'plan' ? 'plan' : undefined,
    );
    carriedRun(n, next);
    touch(n);
    return next;
  } catch (err) {
    if (queued.length) n.queued = queued;
    touch(n);
    throw err;
  }
}

/** Pick a cut off step up again. Messages that were waiting on it go along. */
export async function carryOn(nodeId: string): Promise<TurnNode> {
  const n = getTurn(nodeId);
  if (!n?.cutAt) throw new Error('This step was not cut off.');
  if (!n.sessionId) throw new Error('It was cut off before it began. Start a new agent with the same message.');
  const branch = getBranch(n.branchId);
  if (!branch || branch.headNodeId !== n.id) throw new Error('This chat has moved on since.');
  const queued = n.queued ?? [];
  // Cut off before it began: it only has the session it came from, so its own message goes again.
  const unheard = n.parentId && getTurn(n.parentId)?.sessionId === n.sessionId;
  // What you wrote while it worked. It reads that between two actions, so with at most one action
  // started after it, it may never have read it.
  const said: { prompt: string; attachments?: Attachment[] }[] = [];
  let acts = 0;
  for (let i = n.events.length - 1; i >= 0 && acts < 2; i--) {
    const e = n.events[i];
    if (e.t === 'tool') acts++;
    if (e.t === 'you') said.unshift({ prompt: e.text, attachments: e.attachments });
  }
  const waiting = [...said, ...queued];
  const cutAt = n.cutAt;
  n.cutAt = undefined;
  n.queued = undefined;
  try {
    const next = await startTurn(
      n.boardId,
      n.id,
      (unheard ? n.prompt : CARRY_ON) + (waiting.length ? `\n\nThe person also wrote this, and you may not have read it yet:\n\n${waiting.map((q) => q.prompt).join('\n\n')}` : ''),
      { x: n.position.x, y: n.position.y + 320 },
      [...(unheard ? (n.attachments ?? []) : []), ...waiting.flatMap((q) => q.attachments ?? [])],
      false,
      undefined,
      undefined,
      undefined,
      n.lookOnly,
      n.repeat && { id: n.repeat.id, quiet: n.repeat.quiet },
      undefined,
      undefined,
      n.plan === 'plan' ? 'plan' : undefined,
    );
    carriedRun(n, next);
    next.carried = (n.carried ?? 0) + 1;
    touch(n);
    touch(next);
    return next;
  } catch (err) {
    n.cutAt = cutAt;
    if (queued.length) n.queued = queued;
    touch(n);
    throw err;
  }
}

/** Why a cut off step waits for you instead of carrying on by itself. undefined: it can go. */
export function holdBack(n: TurnNode): string | undefined {
  const branch = getBranch(n.branchId);
  const board = getBoard(n.boardId);
  let root: TurnNode = n;
  for (let p: TurnNode | undefined = n; p; p = p.parentId ? getTurn(p.parentId) : undefined) root = p;
  if (state.carryOff) return 'off in Settings';
  if (!board || !branch || branch.headNodeId !== n.id || branch.closed || root.completed) return 'closed, or the chat moved on';
  if (!n.sessionId) return 'it had not begun';
  // Updated from before 0.157, or another Forkspace runs on this folder: its agent may still be at work.
  if (!leftoversKnown()) return 'its agent may still be at work';
  // Team mode has its own Carry on, with its own checks.
  if (n.teamRole || branch.team) return 'Team mode picks up on its own button';
  if (Date.now() - n.cutAt! > MAX_AGE) return 'too long ago';
  if ((n.carried ?? 0) >= MAX_ROW) return `cut off ${MAX_ROW + 1} times in a row`;
}

/** Once, after a start: pick up everything that was cut off, a few seconds apart. */
export async function carryOnAll() {
  const cut = state.nodes.filter((n): n is TurnNode => n.kind === 'turn' && !!n.cutAt);
  // Messages the agent never got to read wait on the step, also when it waits for you itself.
  for (const n of cut) {
    unreadToQueue(n);
    touch(n);
  }
  let first = true;
  for (const n of cut) {
    const why = holdBack(n);
    if (why) {
      console.log(`  Cut off by the restart, waiting for you (${why}): ${n.id}`);
      continue;
    }
    if (!first) await new Promise((r) => setTimeout(r, 1500));
    first = false;
    // You may have typed to it meanwhile.
    if (!n.cutAt || holdBack(n)) continue;
    await carryOn(n.id).catch((err) => console.error(`  Could not carry on ${n.id}: ${err?.message ?? err}`));
  }
  save();
}
