import type { Board, Branch, ReviewTrail, TurnNode } from '../shared/types.ts';
import * as g from './git.ts';
import { defaultBaseSync, lastReview, MAX_REVIEWS } from './reviewgate.ts';
import { surface } from './repeats.ts';
import { askedFor, review, type Finding } from './review.ts';
import { emitBranch, isRunning, lastAgentText, notifyNode, startTurn, touch } from './runner.ts';
import { getBoard, getBranch, getTurn, save } from './store.ts';

// One go misses things. So after a step that changed code, in every mode, Forkspace has the
// adversarial review (unless what's new since the last review is small: see smallEnough) (server/review.ts: reviewers that each hunt one kind of problem, then a checker
// that tries to prove each finding) read the thread's whole change. What it must fix goes straight
// back to the same agent as the next step, under the project's own mode, and the review reads it
// again after. After 3 rounds in a row it stops and leaves what's left for you. Team mode has its
// own adversary, so it's left alone there. Off only when a project turns it off.

// One round of fixes, then one read of the fix. Later rounds mostly found problems in the fixes
// themselves, so what's still open after that is yours to decide.
export const REVIEW_ROUNDS = 1;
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

/** The line a step shows while its review waits for the end. */
export const WAITS = 'Not reviewed yet. The review reads the whole thread once, when the work is pushed or a pull request opens.';
const SHIPS = /\bgit\s+(?:-C\s+\S+\s+)?push\b|\bgh\s+pr\s+create\b/;
/** The step sent the work out: it pushed, or opened a pull request. */
export const shipped = (n: TurnNode) => n.events.some((e) => e.t === 'tool' && e.name === 'Bash' && SHIPS.test(String((e as any).input?.command ?? '')));

/** Where the thread started, for a repo with no branch to compare with. */
function startOf(node: TurnNode) {
  let n: TurnNode | undefined = node;
  let base = node.baseCommit;
  while (n?.parentId && (n = getTurn(n.parentId))) if (n.baseCommit && n.branchId === node.branchId) base = n.baseCommit;
  return base;
}

// Not every step is worth a review of its own: a one-line tweak costs minutes and a dollar to read.
// What hasn't been reviewed yet is measured from the last clean review (else from where the branch
// starts), so small steps add up: once they pass these, the next step is reviewed, whole branch and all.
const SMALL_LINES = 15;
const SMALL_FILES = 3;
/** Words, not code: a review finds nothing to break in them. Not .txt in general (requirements.txt,
 * CMakeLists.txt), not src/changelog.ts, not .mdx (compiled like code), and not the Markdown agents
 * read as their instructions (SKILL.md, CLAUDE.md, AGENTS.md, GEMINI.md, or anything under .claude/,
 * .cursor/, .github/ and the like). */
const WORDS_ONLY = /\.(md|rst)$|(^|\/)(CHANGELOG|LICENSE|README)(\.(md|rst|txt))?$/i;
const AGENT_WORDS = /(^|\/)(SKILL|CLAUDE|AGENTS|BUGBOT|GEMINI)(\.local)?\.md$|(^|\/)\.(claude|cursor|github|agents|codex|windsurf)\//i;
const wordsOnly = (f: string) => WORDS_ONLY.test(f) && !AGENT_WORDS.test(f);

/** Why the change not reviewed yet can wait for the next review, or null when it should be read now. */
export async function smallEnough(root: string, from: string | undefined): Promise<string | null> {
  if (!from) return null;
  const now = await g.snapshot(root).catch(() => '');
  const out = now ? await g.git(root, '-c', 'core.quotepath=off', 'diff', '--numstat', '--no-renames', from, now).catch(() => null) : null;
  if (out == null) return null;
  const rows = out
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'))
    .map(([a, d, file]) => ({ file: file ?? '', lines: a === '-' || d === '-' ? Infinity : Number(a) + Number(d) }));
  if (!rows.length) return null;
  if (rows.every((r) => wordsOnly(r.file))) return 'Only docs changed since the last review, so it waits for the next one.';
  const lines = rows.reduce((n, r) => n + r.lines, 0);
  if (lines <= SMALL_LINES && rows.length <= SMALL_FILES) return `A small change (${lines} ${lines === 1 ? 'line' : 'lines'}) since the last review, so it waits for the next one.`;
  return null;
}

const rootTurn = (node: TurnNode) => {
  let r = node;
  for (let p = r.parentId ? getTurn(r.parentId) : undefined; p; p = p.parentId ? getTurn(p.parentId) : undefined) r = p;
  return r;
};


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

/** The step a run of fix rounds started from. Fix steps don't carry a repeating task's mark, so this is
 * where to look for it. It stops at a fix you started with Fix these: from there the rounds are yours. */
const startedFrom = (node: TurnNode) => {
  let n: TurnNode | undefined = node;
  while (n?.fromReview && !n.fixAsked && n.parentId) n = getTurn(n.parentId);
  return n;
};

/** The rounds ran out or the approach is wrong: it's yours to decide, so it says Needs you. A repeating
 * task's tab stays closed until there's something to tell you (repeats.ts), and this is that, so it opens. */
export function leftForYou(node: TurnNode, branch: Branch, found: string[], minor: string[], cost: number, note: string, moved: boolean) {
  set(branch, { stage: 'found', found, minor, costUsd: cost, note });
  if (moved) return;
  if (startedFrom(node)?.repeat) surface(node);
  notifyNode(node, 'waiting');
}

/** You closed it while its review read (maybe merged it too): nothing runs behind your back. It comes
 * back to the sidebar and its tab, saying Needs you, so you decide whether to fix and push again. One
 * you discarded stays put, the findings waiting on its review line. True when it was closed. */
export function foundAfterClose(node: TurnNode, branch: Branch, found: string[], minor: string[], cost: number, why?: string) {
  const top = rootTurn(node);
  // A repeating task's run keeps its tab closed by itself (repeats.ts): its findings go back to it as usual.
  if (startedFrom(node)?.repeat || (!branch.closed && !top.completed)) return false;
  // The chat moved on past this step (a newer one runs or waits): that's "found while you moved on",
  // quietly, not a reason to bring back a tab you closed.
  if (branch.headNodeId !== node.id || isRunning(node.id) || !!node.queued?.length) return false;
  // Why it stops with you (rethink, rounds ran out) still leads, so Fix these isn't read as the answer.
  set(branch, { stage: 'found', found, minor, costUsd: cost, note: why ? `${why} Found after you closed it.` : 'Found after you closed it.' });
  if (top.discarded) return true;
  surface(node);
  notifyNode(node, 'waiting');
  return true;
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
  // The agent reviewed this branch itself and fixed what it found (or has had its reviews): reading it
  // again mostly finds problems in the fixes, so it ends here. Review now still reads.
  if (mark && !asked && (mark.fixing || mark.reviews >= MAX_REVIEWS)) {
    const base = defaultBaseSync(root);
    const mb = base ? await g.git(root, 'merge-base', base, 'HEAD').catch(() => '') : '';
    if (mb && mb === mark.base) {
      branch.review = { stage: 'skipped', nodeId: node.id, rounds: 0, found: [], minor: [], at: Date.now(), note: `The agent ran the review itself (${mark.reviews === 1 ? 'once' : `${mark.reviews} times`}) and fixed what it said must be fixed.` };
      save();
      emitBranch(branch);
      return roundsDone();
    }
  }
  // A small step on its own isn't worth the wait or the cost. Fix rounds and Review again always read,
  // and so does any step while findings are still open (skipping must never clear them unfixed) or
  // while an earlier step's review still reads (this one takes over and reads it all).
  const open = branch.review?.stage === 'found' || branch.review?.stage === 'fixing' || !!mark?.open.length;
  // At the end (the default): the step pushed or opened a pull request, or you press Review now.
  if (!asked && !node.fromReview && !open && board.reviewWhen !== 'step' && !shipped(node))
    return set(branch, { stage: 'skipped', nodeId: node.id, rounds: 0, found: [], minor: [], note: WAITS });
  if (!asked && !node.fromReview && !open && !busy.has(branch.id)) {
    const base = defaultBaseSync(root);
    const from = mark ? mark.snap : (base && (await g.git(root, 'merge-base', base, 'HEAD').catch(() => ''))) || startOf(node);
    const why = await smallEnough(root, from);
    if (why) return set(branch, { stage: 'skipped', nodeId: node.id, rounds: 0, found: [], minor: [], note: why });
  }
  const earlier = rounds ? (branch.review?.found ?? []) : [];
  branch.review = { stage: 'checking', nodeId: node.id, rounds, at: Date.now() };
  save();
  emitBranch(branch);
  busy.get(branch.id)?.abort();
  const ctl = new AbortController();
  busy.set(branch.id, ctl);
  // The review in the open: what it reads and raises goes to the chat as it happens, a few times a second at most.
  const trail: ReviewTrail = { files: [], stage: 'Starting', looks: [], lookCount: 0 };
  branch.review.trail = trail;
  let shown = 0;
  let later: NodeJS.Timeout | undefined;
  const show = () => {
    if (busy.get(branch.id) !== ctl || branch.review?.stage !== 'checking') return;
    clearTimeout(later);
    const wait = 500 - (Date.now() - shown);
    if (wait > 0) return void (later = setTimeout(show, wait));
    shown = Date.now();
    emitBranch(branch);
  };
  let r;
  try {
    r = await review({
      board,
      cwd,
      fallbackBase: startOf(node),
      earlier,
      asked: askedFor(node),
      replied: rounds ? repliedTo(node) : undefined,
      signal: ctl.signal,
      progress: (l) => {
        if (!/^[^:]+: (Read|Grep|Glob|Bash) /.test(l)) (trail.stage = l), show();
      },
      files: (f) => ((trail.files = f), show()),
      look: (who, tool, what) => {
        trail.looks = [...trail.looks.slice(-29), { who, tool, what, at: Date.now() }];
        trail.lookCount++;
        show();
      },
      think: (_who, text) => ((trail.thought = text), show()),
      raised: (list) => ((trail.raised = list.map((f) => ({ what: f.what, where: f.where, severity: f.severity }))), show()),
    });
  } catch (e: any) {
    if (busy.get(branch.id) === ctl) busy.delete(branch.id);
    if (ctl.signal.aborted) return;
    set(branch, { stage: 'failed', note: `The review couldn't finish: ${String(e?.message ?? e).slice(0, 300)}` });
    return roundsDone();
  }
  clearTimeout(later);
  if (busy.get(branch.id) !== ctl) return;
  busy.delete(branch.id);
  if (ctl.signal.aborted) return;
  trail.kept = r.mustFix.length + r.setAside.length;
  trail.thought = undefined;
  trail.stage = 'Done';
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
  const stops = r.verdict === 'rethink' ? 'The reviewers think the approach itself is wrong.' : rounds >= REVIEW_ROUNDS ? `Still found after ${rounds} rounds of fixes.` : undefined;
  if (foundAfterClose(node, branch, found, minor, cost, stops)) return;
  // You moved on while it read, or the rounds ran out: it's yours to decide, so it says Needs you.
  const moved = branch.headNodeId !== node.id || isRunning(node.id) || !!node.queued?.length;
  if (moved || rounds >= REVIEW_ROUNDS || r.verdict === 'rethink') return leftForYou(node, branch, found, minor, cost, stops ?? 'Found while you moved on.', moved);
  set(branch, { stage: 'fixing', found, minor, costUsd: cost, note: r.summary });
  await sendBack(node, fixPrompt(r.mustFix, r.setAside, rounds + 1), rounds + 1).catch((e) => {
    set(branch, { stage: 'found', note: `Couldn't send it back to the agent: ${String(e?.message ?? e).slice(0, 200)}` });
    notifyNode(node, 'waiting');
  });
}

async function sendBack(node: TurnNode, prompt: string, round: number, byYou = false) {
  const next = await startTurn(node.boardId, node.id, prompt, { x: node.position.x, y: node.position.y + 300 });
  next.fromReview = round;
  if (byYou) next.fixAsked = true;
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
  await sendBack(head, prompt, 1, true).catch((e) => {
    set(branch, { stage: 'found' });
    throw e;
  });
}
