import type { Board, Branch, TurnNode } from '../shared/types.ts';
import * as g from './git.ts';
import { lastReview } from './reviewgate.ts';
import { askedFor, review, type Finding } from './review.ts';
import { emitBranch, isRunning, lastAgentText, notifyNode, startTurn, touch } from './runner.ts';
import { getBoard, getBranch, getTurn, save } from './store.ts';

// One go misses things. So after every step that changed code, in every mode, Forkspace has the
// adversarial review (server/review.ts: reviewers that each hunt one kind of problem, then a checker
// that tries to prove each finding) read the thread's whole change. What it must fix goes straight
// back to the same agent as the next step, under the project's own mode, and the review reads it
// again after. After 3 rounds in a row it stops and leaves what's left for you. Team mode has its
// own adversary, so it's left alone there. Off only when a project turns it off.

export const REVIEW_ROUNDS = 3;
const busy = new Map<string, AbortController>();

const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const changedCode = (n: TurnNode) => !!n.diffStat?.files || n.events.some((e) => e.t === 'tool' && EDIT_TOOLS.includes(e.name));

/** This finished step gets a review: it changed code, it's the thread's newest, and nothing else is about to run. */
export function willReview(node: TurnNode, board?: Board, branch?: Branch, asked = false) {
  board ??= getBoard(node.boardId);
  branch ??= node.branchId ? getBranch(node.branchId) : undefined;
  if (!board || !branch || board.adversary === false || board.home) return false;
  if (node.status !== 'done' || node.teamRole || node.lookOnly || branch.team) return false;
  if (branch.headNodeId !== node.id || node.queued?.length) return false;
  return asked || changedCode(node);
}

/** Where the thread started, for a repo with no branch to compare with. */
function startOf(node: TurnNode) {
  let n: TurnNode | undefined = node;
  let base = node.baseCommit;
  while (n?.parentId && (n = getTurn(n.parentId))) if (n.baseCommit && n.branchId === node.branchId) base = n.baseCommit;
  return base;
}


/** The agent's answer to the last round of findings, when it left some and said why. */
export const repliedTo = (node: TurnNode) => (node.fromReview ? lastAgentText(node)?.trim() || undefined : undefined);

const line = (f: Finding) => `${f.what}${f.where ? ` (${f.where})` : ''}`;
const set = (branch: Branch, patch: Partial<NonNullable<Branch['review']>>) => {
  branch.review = { ...branch.review!, ...patch, at: Date.now() };
  save();
  emitBranch(branch);
};

/** What the agent is told: each finding, how it breaks and the fix, and what to do about it. */
export function fixPrompt(must: Finding[], minor: Finding[], round: number) {
  const one = (f: Finding, i: number) =>
    `${i + 1}. [${f.severity}, ${f.sure}] ${f.what}${f.where ? `\n   Where: ${f.where}` : ''}${f.trigger ? `\n   How it breaks: ${f.trigger}` : ''}${f.fix ? `\n   Fix: ${f.fix}` : ''}`;
  return [
    `Forkspace's adversarial review read your change${round > 1 ? ` again (round ${round} of ${REVIEW_ROUNDS})` : ''} and found these to fix:`,
    must.map(one).join('\n'),
    minor.length ? `Also noticed (minor or unsure; fix only if it's quick and clearly right):\n${minor.map((f) => `- ${line(f)}`).join('\n')}` : '',
    'Fix each one in the code, run what checks the project has, then say in a few lines what you changed. If you are sure one is wrong, leave it and say why, with what you ran or read. Forkspace reviews the change again when you finish.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** After a step finishes: review the thread's change, and send what must be fixed back to the agent. */
export async function reviewStep(node: TurnNode, asked = false) {
  const board = getBoard(node.boardId);
  const branch = node.branchId ? getBranch(node.branchId) : undefined;
  if (!board || !branch) return;
  // A step you started said Done when it stopped. A fix step the review started stays quiet
  // (runner.ts), so the rounds end with one Done here, or with Needs you when something is left.
  // Not when your next message waits behind it or the chat moved on: that step says it. A review you
  // asked for again (Review again) tells you when it ends, too.
  const roundsDone = () => {
    if ((node.fromReview || asked) && node.status === 'done' && !node.queued?.length && branch.headNodeId === node.id) notifyNode(node, 'finished');
  };
  // A fix step that changed nothing: the agent read them and says they're already handled or wrong.
  // Its reply says why. Nothing waits on you, and the card doesn't ask you to fix them again.
  if (node.fromReview && branch.review?.stage === 'fixing' && node.status === 'done' && branch.headNodeId === node.id && !willReview(node, board, branch)) {
    set(branch, { stage: 'settled', nodeId: node.id, rounds: node.fromReview, note: undefined });
    return roundsDone();
  }
  if (!willReview(node, board, branch, asked)) return roundsDone();
  const cwd = branch.worktree ?? branch.cwd;
  const root = await g.repoRoot(cwd);
  if (!root) return roundsDone();
  const rounds = asked ? 0 : (node.fromReview ?? 0);
  // The agent reviewed this exact state itself and it came back clean: nothing new to read.
  const mark = lastReview(root);
  if (mark && !mark.open.length && !asked) {
    const now = await g.snapshot(root).catch(() => '');
    const same = now && (await g.git(root, 'diff', '--quiet', mark.snap, now).then(() => true, () => false));
    if (same) {
      branch.review = { stage: 'clean', nodeId: node.id, rounds, at: Date.now(), note: 'The agent ran the review itself on this change: nothing to fix.' };
      save();
      emitBranch(branch);
      return roundsDone();
    }
  }
  const earlier = rounds ? (branch.review?.found ?? []) : [];
  branch.review = { stage: 'checking', nodeId: node.id, rounds, at: Date.now() };
  save();
  emitBranch(branch);
  busy.get(branch.id)?.abort();
  const ctl = new AbortController();
  busy.set(branch.id, ctl);
  let r;
  try {
    r = await review({ board, cwd, fallbackBase: startOf(node), earlier, asked: askedFor(node), replied: rounds ? repliedTo(node) : undefined, signal: ctl.signal });
  } catch (e: any) {
    if (busy.get(branch.id) === ctl) busy.delete(branch.id);
    if (ctl.signal.aborted) return;
    set(branch, { stage: 'failed', note: `The review couldn't finish: ${String(e?.message ?? e).slice(0, 300)}` });
    return roundsDone();
  }
  if (busy.get(branch.id) !== ctl) return;
  busy.delete(branch.id);
  if (ctl.signal.aborted) return;
  const found = r.mustFix.map(line);
  const minor = r.setAside.map(line);
  const cost = (branch.review?.costUsd ?? 0) + r.costUsd;
  // The review line says how this went; a step you started already said Done.
  if (r.unread.length && !found.length) {
    set(branch, { stage: 'failed', minor, costUsd: cost, note: `Not checked: ${r.unread.join(', ')}. The reviewers couldn't finish.` });
    return roundsDone();
  }
  if (!found.length) {
    set(branch, { stage: 'clean', found: [], minor, costUsd: cost, note: r.summary });
    return roundsDone();
  }
  // You moved on while it read, or the rounds ran out: it's yours to decide, so it says Needs you.
  const moved = branch.headNodeId !== node.id || isRunning(node.id) || !!node.queued?.length;
  if (moved || rounds >= REVIEW_ROUNDS || r.verdict === 'rethink') {
    const note = r.verdict === 'rethink' ? 'The reviewers think the approach itself is wrong.' : rounds >= REVIEW_ROUNDS ? `Still found after ${rounds} rounds of fixes.` : 'Found while you moved on.';
    set(branch, { stage: 'found', found, minor, costUsd: cost, note });
    if (!moved) notifyNode(node, 'waiting');
    return;
  }
  set(branch, { stage: 'fixing', found, minor, costUsd: cost, note: r.summary });
  await sendBack(node, fixPrompt(r.mustFix, r.setAside, rounds + 1), rounds + 1).catch((e) => {
    set(branch, { stage: 'found', note: `Couldn't send it back to the agent: ${String(e?.message ?? e).slice(0, 200)}` });
    notifyNode(node, 'waiting');
  });
}

async function sendBack(node: TurnNode, prompt: string, round: number) {
  const next = await startTurn(node.boardId, node.id, prompt, { x: node.position.x, y: node.position.y + 300 });
  next.fromReview = round;
  touch(next);
  return next;
}

/** Your buttons: skip the review now, send what it found back to the agent, or read it again. */
export async function reviewAction(branchId: string, action: 'skip' | 'fix' | 'again') {
  const branch = getBranch(branchId);
  const rv = branch?.review;
  if (!branch || !rv) throw new Error('No review here.');
  if (action === 'skip') {
    // Finished just before the click got here: its result stands.
    if (rv.stage !== 'checking') return;
    busy.get(branch.id)?.abort();
    busy.delete(branch.id);
    set(branch, { stage: 'skipped', note: undefined });
    // A fix round's step stayed quiet for its review: skipping that review is where its rounds end.
    const node = getTurn(rv.nodeId);
    if (node?.fromReview && node.status === 'done' && branch.headNodeId === node.id && !node.queued?.length) notifyNode(node, 'finished');
    return;
  }
  const head = branch.headNodeId ? getTurn(branch.headNodeId) : undefined;
  if (!head || head.status === 'running' || head.status === 'waiting') throw new Error('Wait for the agent to finish first.');
  if (action === 'again') {
    if (!willReview(head, undefined, branch, true)) throw new Error('Nothing to review here.');
    void reviewStep(head, true);
    return;
  }
  if (!rv.found?.length) throw new Error('Nothing to fix.');
  const prompt = [`Forkspace's adversarial review found these to fix:`, rv.found.map((f, i) => `${i + 1}. [to fix] ${f}`).join('\n'), 'Fix each one in the code, run what checks the project has, then say in a few lines what you changed. If you are sure one is wrong, leave it and say why. Forkspace reviews the change again when you finish.'].join('\n\n');
  set(branch, { stage: 'fixing' });
  await sendBack(head, prompt, 1).catch((e) => {
    set(branch, { stage: 'found' });
    throw e;
  });
}
