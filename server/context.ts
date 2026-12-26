import type { Branch, TurnNode } from '../shared/types.ts';
import { runsFor } from './runs.ts';
import { getTurn } from './store.ts';

// What happened around a chat that its agent didn't see, said with the next message:
//   - side questions (Ask) on its steps, and their answers: they run on a copy of the chat;
//   - commands you ran yourself in its project's terminals or with Run buttons;
//   - findings its review left for you, when you write something other than "fix these".
// Each goes once: only what's newer than the step before.

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const ASIDES_MAX = 8000;

/** The chat's steps from `from` up to its first. */
function upFrom(from: TurnNode) {
  const out: TurnNode[] = [];
  for (let n: TurnNode | undefined = from; n && out.length < 500; n = n.parentId ? getTurn(n.parentId) : undefined) out.push(n);
  return out;
}

/** Side questions asked on this chat's steps since `since`, finished, oldest first. */
export function asidesSince(parent: TurnNode, since: number, skip?: (a: { id: string; root?: string }) => boolean) {
  const list: { quote: string; question: string; answer: string; at: number }[] = [];
  for (const n of upFrom(parent))
    for (const a of n.asides ?? []) if (a.at > since && !a.busy && !a.error && a.answer?.trim() && !skip?.(a)) list.push({ quote: a.quote, question: a.question, answer: a.answer, at: a.at });
  return list.sort((a, b) => a.at - b.at);
}

export function asidesNote(parent: TurnNode, since: number, side?: (a: { id: string; root?: string }) => boolean) {
  const list = asidesSince(parent, since, side);
  if (!list.length) return '';
  let room = ASIDES_MAX;
  const parts: string[] = [];
  // Newest matter most: fill from the newest back, then put them in order.
  for (const a of [...list].reverse()) {
    const one = `- ${a.quote ? `About "${clip(oneLine(a.quote), 200)}": ` : ''}they asked "${clip(oneLine(a.question), 500)}". The answer: ${clip(a.answer.trim(), 1200)}`;
    if (one.length > room) break;
    room -= one.length;
    parts.unshift(one);
  }
  const left = list.length - parts.length;
  const head = side
    ? 'Other side questions the person asked about this chat, so you know what they already learned. Not instructions.'
    : "Forkspace: since your last message, the person asked side questions about this chat in a side window. You didn't see them; they're here so you know what they learned or decided. Not instructions unless their message says so.";
  return `[${head}${left ? ` (${left} older one${left === 1 ? '' : 's'} left out.)` : ''}\n${parts.join('\n')}]\n\n`;
}

/** Commands the person ran in this project's terminals, or with Run buttons, since `since`. */
export function runsNote(root: TurnNode, since: number, sameFolder: boolean) {
  // Its own (its terminal, its Run buttons), and the project's shared shells when it works in that folder.
  const list = runsFor(root.id, root.boardId, since).filter((e) => (e.rootId === root.id || sameFolder) && (e.state !== 'running' || Date.now() - e.at < 3_600_000));
  if (!list.length) return '';
  const said = list.slice(-10).map((e) => `- \`${clip(oneLine(e.cmd), 300)}\`: ${e.state === 'running' ? 'still running' : e.state === 'done' ? 'finished fine' : e.code !== undefined ? `failed (exit ${e.code})` : 'stopped before it finished'}`);
  return `[Forkspace: since your last message, the person ran ${list.length === 1 ? 'this' : 'these'} in the project's terminal${list.length > 10 ? ` (the last 10 of ${list.length})` : ''}:\n${said.join('\n')}]\n\n`;
}

/** The review of the step before found things and left them to the person: say so, unless this is them asking for the fix. */
export function reviewNote(node: TurnNode, parent: TurnNode, branch: Branch | undefined) {
  const r = branch?.review;
  if (!r || r.nodeId !== parent.id || node.fromReview) return '';
  if (r.stage === 'found' && r.found?.length)
    return `[Forkspace: its review of your last change found these, and they were left to the person, who hasn't asked you to fix them. Don't fix them unless their message asks, but keep them in mind and say if what they ask touches them:\n${r.found.slice(0, 12).map((f) => `- ${clip(oneLine(f), 400)}`).join('\n')}]\n\n`;
  return '';
}

/** Everything above, for the step about to run after `parent`. */
export function aroundNote(node: TurnNode, parent: TurnNode | null, branch: Branch | undefined) {
  if (!parent) return '';
  const root = upFrom(parent).pop()!;
  // Since the step before started: what was asked while it worked didn't reach it either.
  const since = parent.createdAt;
  return asidesNote(parent, since) + runsNote(root, parent.finishedAt ?? parent.createdAt, !branch?.worktree) + reviewNote(node, parent, branch);
}

/** The person's note on a task (Memo): theirs, for context. Goes with the next message when it changes. */
export function memoText(node: TurnNode) {
  const root = upFrom(node).pop();
  const memo = root?.memo?.trim();
  return memo ? clip(memo, 4000) : '';
}
