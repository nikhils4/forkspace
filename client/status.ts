import type { Board, Branch, CanvasNode, PrInfo, TurnNode } from '../shared/types.ts';
import { placement } from './layout.ts';
import { request, send, toast } from './store.ts';
import { outOfUsage } from '../shared/limits.ts';
import { isLive, isTurn, lastText, currentActivity } from './tree.ts';

// One status for every branch and thread, so the sidebar, the Work page, the details panel and
// the canvas all say the same thing: what needs you, what's working, what GitHub says.

export { STAGES, STAGE_LABEL, prStage, prsOf, worst, type Stage } from '../shared/stage.ts';
import { lineStage, worst, type Stage } from '../shared/stage.ts';
import { isQuiet } from '../shared/repeat.ts';

export const turnsOfBranch = (nodes: Record<string, CanvasNode>, branchId: string) =>
  Object.values(nodes)
    .filter((n): n is TurnNode => isTurn(n) && n.branchId === branchId)
    .sort((a, b) => a.createdAt - b.createdAt);

const at = (t: TurnNode) => t.finishedAt ?? t.createdAt;

/** A branch's stage: the shared rule, plus 'review' for a finished line you haven't looked at yet. */
export function branchStage(turns: TurnNode[], branch: Branch | undefined, ready: Set<string>, completed = false): Stage {
  const s = lineStage(turns, branch, completed);
  return s === 'idle' && turns.some((t) => ready.has(t.id)) ? 'review' : s;
}


export interface BranchRow {
  branch: Branch | undefined;
  branchId: string;
  label: string;
  stage: Stage;
  /** The card to jump to: the branch's latest step. */
  last: TurnNode;
  at: number;
  steps: number;
}
// Pasted text often arrives wrapped in tags (<pasted_content id="…">…</pasted_content>) or as
// markers like [Pasted text #1 +40 lines]. Those are never what you'd call the task.
const BLOCK = /<([A-Za-z_][\w.-]*)(\s[^>]*)?>[\s\S]*?<\/\1>/g;
const LONE_TAG = /<\/?[A-Za-z_][\w.-]*(\s[^>]*)?\/?>/g;
const MARKER = /\[(Pasted text|Image|File)[^\]]*\]/gi;

/** What you typed yourself, without pasted blocks and markers. Empty if it was all pasted. */
export function ownWords(prompt: string) {
  return prompt.replace(BLOCK, ' ').replace(LONE_TAG, ' ').replace(MARKER, ' ').replace(/\s+/g, ' ').trim();
}
/** The first real line of what was pasted, for when you typed nothing else. */
export function pastedGist(prompt: string) {
  const inner = prompt.replace(LONE_TAG, '\n').replace(MARKER, '\n');
  return inner.split('\n').map((l) => l.trim()).find((l) => l.length > 2) ?? '';
}

/** A task's name: yours if you renamed it, else its short written one, else (until that's there) your own words. */
export const taskName = (root: TurnNode) => {
  if (root.title) return root.title;
  const own = ownWords(root.prompt || '');
  return own.length >= 3 ? own : pastedGist(root.prompt || '') || 'Task';
};
/** What you asked for, in your words. */
export const askedFor = (root: TurnNode) => ownWords(root.prompt || '') || pastedGist(root.prompt || '');

const outOf = (t: TurnNode) => {
  const m = outOfUsage(t.error);
  return m && `${m} is out of usage for now. Open it to pick another model.`;
};

export interface ThreadRow {
  root: TurnNode;
  board: Board | undefined;
  title: string;
  stage: Stage;
  at: number;
  branches: BranchRow[];
  /** One line on what's happening or what it said last. */
  now: string;
  /** At work only on a repeating task you don't want to hear about: it stays where it is. */
  quiet: boolean;
}

/** The branch that carries this branch's pull request: a pull request's own line points back at it. */
export const prOwner = (branches: Record<string, Branch | undefined>, id: string) => branches[branches[id]?.prLine?.of ?? id] ?? branches[id];

/** Fixing a pull request (its checks failing, comments on it) is working, unless something needs you or failed. */
export const prWorking = (stage: Stage, onPr: boolean): Stage => (onPr && stage !== 'needs' && stage !== 'error' ? 'working' : stage);

// The sidebar, the tabs, the dock, the open chat and the Today page all ask for the same list on
// every streamed word. It's worked out once per state, per board, and shared. Callers only read it.
let threadsMemo: { nodes: object; branches: object; boards: object; ready: object; by: Map<string, ThreadRow[]> } | null = null;

/** Every thread on a board (or on all boards), with its branches, newest activity first. */
export function threadsOf(nodes: Record<string, CanvasNode>, branches: Record<string, Branch>, boards: Board[], ready: Set<string>, boardId?: string): ThreadRow[] {
  const m = threadsMemo;
  if (!m || m.nodes !== nodes || m.branches !== branches || m.boards !== boards || m.ready !== ready) threadsMemo = { nodes, branches, boards, ready, by: new Map() };
  const by = threadsMemo!.by;
  const key = boardId ?? '';
  const hit = by.get(key);
  if (hit) return [...hit];
  const out = buildThreads(nodes, branches, boards, ready, boardId);
  by.set(key, out);
  return [...out];
}

function buildThreads(nodes: Record<string, CanvasNode>, branches: Record<string, Branch>, boards: Board[], ready: Set<string>, boardId?: string): ThreadRow[] {
  const turns = Object.values(nodes).filter((n): n is TurnNode => isTurn(n) && (!boardId || n.boardId === boardId));
  const kids = new Map<string, TurnNode[]>();
  for (const t of turns) {
    if (!t.parentId) continue;
    const list = kids.get(t.parentId);
    if (list) list.push(t);
    else kids.set(t.parentId, [t]);
  }
  const out: ThreadRow[] = [];
  for (const root of turns.filter((t) => !t.parentId)) {
    // Every step under this root, grouped by branch.
    const all: TurnNode[] = [];
    const stack = [root];
    while (stack.length) {
      const t = stack.pop()!;
      all.push(t);
      stack.push(...(kids.get(t.id) ?? []));
    }
    const byBranch = new Map<string, TurnNode[]>();
    for (const t of all) {
      const list = byBranch.get(t.branchId);
      if (list) list.push(t);
      else byBranch.set(t.branchId, [t]);
    }
    const rows: BranchRow[] = [...byBranch.entries()].map(([branchId, list]) => {
      list.sort((a, b) => a.createdAt - b.createdAt);
      const first = list[0];
      const last = list[list.length - 1];
      return {
        branch: branches[branchId],
        branchId,
        label: branchId === root.branchId ? 'Main line' : first.title || first.prompt,
        stage: branchStage(list, branches[branchId], ready, root.completed),
        last,
        // A repeating task's quiet runs aren't news.
        at: Math.max(...(list.some((t) => !isQuiet(t)) ? list.filter((t) => !isQuiet(t)) : [first]).map(at)),
        steps: list.length,
      };
    });
    // The thread's own line first, then forks newest first.
    rows.sort((a, b) => (a.branchId === root.branchId ? -1 : b.branchId === root.branchId ? 1 : b.at - a.at));
    // Work on a pull request's own line shows on that pull request, not as the agent's own state.
    const main = all.filter((t) => !t.forPr);
    const own = rows.filter((r) => !r.branch?.prLine);
    const live = main.filter(isLive).sort((a, b) => b.createdAt - a.createdAt)[0];
    // The agent at work on one of its pull requests is the task at work too.
    const onPr = all.filter((t) => t.forPr && t.status === 'running').sort((a, b) => b.createdAt - a.createdAt)[0];
    const latest = main.reduce((a, b) => (at(b) > at(a) ? b : a), root);
    out.push({
      root,
      board: boards.find((b) => b.id === root.boardId),
      title: taskName(root),
      stage: prWorking(worst(own.map((r) => r.stage)), !!onPr),
      at: Math.max(...own.map((r) => r.at)),
      branches: rows,
      quiet: !!live && !onPr && main.every((t) => !isLive(t) || (isQuiet(t) && t.status === 'running')),
      now: live ? currentActivity(live) : onPr ? `PR #${onPr.forPr}: ${currentActivity(onPr)}` : (latest.status === 'error' && outOf(latest)) || lastText(latest) || latest.error || '',
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** The prompt that hands everything still open on a PR back to the agent. */
export function fixPrompt(pr: PrInfo) {
  const lines = (pr.items ?? []).map((it, i) => {
    const where = it.path ? ` in \`${it.path}${it.line ? `:${it.line}` : ''}\`` : '';
    switch (it.kind) {
      case 'check':
        return `${i + 1}. Failing check "${it.title}"${it.url ? ` (${it.url})` : ''}. Read its logs (gh run view --log-failed) and fix the cause.`;
      case 'conflict':
        return `${i + 1}. The PR has merge conflicts. Merge the base branch in and resolve them.`;
      case 'changes':
        return `${i + 1}. A reviewer requested changes. Address the review comments below.`;
      default:
        return `${i + 1}. ${it.kind === 'bug' ? 'Bug report' : 'Review comment'}${it.who ? ` from ${it.who}` : ''}${where}:\n${(it.body || it.title).split('\n').map((l) => `   ${l}`).join('\n')}`;
    }
  });
  return (
    `Pull request ${pr.url} still has open items. Work through each one: fix it, or say why it should stay as is. ` +
    `Then commit, push to the same branch, and reply with what you changed for each item.\n\n${lines.join('\n\n')}`
  );
}

/** Send "Fix these" as the next step on the branch. */
export async function sendFix(nodes: Record<string, CanvasNode>, last: TurnNode, pr: PrInfo) {
  const { position, moves } = placement(nodes, last.boardId, last.id, { x: last.position.x, y: last.position.y + 320 });
  try {
    if (moves.length) send({ type: 'move', moves });
    const r = await request<{ id: string; queued?: boolean }>({ type: 'send', boardId: last.boardId, parentId: last.id, prompt: fixPrompt(pr), position });
    toast(r.queued ? 'Queued: the agent works on the PR items next.' : 'Sent the PR items to the agent.');
    return r;
  } catch (e: any) {
    toast(e.message, 'error');
  }
}

/** Lines each agent has changed so far (every step's own diff, added up), by the agent's first step. */
export function diffTotals(nodes: Record<string, CanvasNode>): Map<string, { ins: number; del: number }> {
  const rootOf = new Map<string, string>();
  const find = (id: string): string => {
    const hit = rootOf.get(id);
    if (hit) return hit;
    const n = nodes[id];
    const r = n && isTurn(n) && n.parentId && nodes[n.parentId] ? find(n.parentId) : id;
    rootOf.set(id, r);
    return r;
  };
  const out = new Map<string, { ins: number; del: number }>();
  for (const n of Object.values(nodes)) {
    if (!isTurn(n) || !n.diffStat?.files) continue;
    const r = find(n.id);
    const t = out.get(r) ?? { ins: 0, del: 0 };
    t.ins += n.diffStat.insertions;
    t.del += n.diffStat.deletions;
    out.set(r, t);
  }
  return out;
}
