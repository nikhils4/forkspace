import { query, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Board, Branch, PrItem, TeamBrief, TeamCheck, TeamEvidence, TeamFinding, TeamPart, TeamRound, TeamRun, TurnNode } from '../shared/types.ts';
import { SAFETY_RULES, check, safetyHooks } from './guard.ts';
import * as g from './git.ts';
import { emitBranch, isRunning, notifyNode, startTurn, stop } from './runner.ts';
import { getBoard, getBranch, getTurn, save, state } from './store.ts';
import { learn, ruleHit, rulesNote } from './teamlearn.ts';

// Team mode. Every new task on a board with it on goes:
//   understand (read only, writes a brief with numbered checks) → you approve it once →
//   build → Forkspace runs the project's checks itself → a fresh adversary reads the diff
//   against the brief → anything real goes back as a fix step → again, up to 3 rounds →
//   done with evidence, or stuck and asking you.
// Why it's built this way (Anthropic's harness posts, Google's agent studies, Cognition):
// "done" is agreed before code, one agent writes, checks come from the environment and not
// the agent's word, the reviewer has fresh context and sees only the brief and the diff, its
// findings are filtered to the brief so the work doesn't drift, and a human decides when it
// can't settle.

const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const MAX_ROUNDS = 3;
const CHECK_TIMEOUT = 10 * 60_000;
/** Checks and adversaries at work, by branch, so Stop can end them. */
const active = new Map<string, AbortController>();

export const readOnlyStep = (node: TurnNode) => node.teamRole === 'brief';

// ---------- what each step is told ----------

const BRIEF_NOTE = `

# Team mode: understand first
This project works as a team. In this step your only job is to understand the task and write a brief. Do not change any files.
- Read the code that matters. Read the plans, specs, notes and CLAUDE.md lines that touch this task too, but the code is the truth: when one of them disagrees with the code, list it under stale instead of following it.
- Read what calls the code you'll change and how this codebase already solves the same kind of problem, so the plan reuses what's there and breaks nothing that works today.
- Stay on what was asked. Note other problems you see, but don't plan to fix them.
- Before you write, hunt for what would make this go wrong later: wording that can mean two things, a choice that's expensive to undo (a data shape, a public API, a migration, deleting something), a clash with what the code does today, a fact you can't find (which environment, what the real data looks like). Settle what you can by reading. What only the person can settle goes in questions, each written as one decision with your recommended answer and why ("Should a deleted user's orders stay visible? I'd keep them, because reports read them."). What you decided yourself that they might see differently goes in assumptions. Never bury a guess in the approach.
- Then write the brief for the person, short and in plain words: the questions first if you have any, then what you'll build, how, the numbered checks that prove it's done, what could break, and what you won't touch.
- Each check must be something that can be shown true: a test that passes, a command and its output, a page that behaves a certain way. Not "code is clean". Cover more than the happy path: include a check for the input or failure most likely to break this, and, when you change code that others call, a check that what worked before still works.
- risks: what could break that works today, and how you'll know it didn't. Leave it empty for a change that can't reach anything else.
- End your message with the same brief as JSON in a fenced block tagged forkspace-brief, exactly this shape:
\`\`\`forkspace-brief
{"goal":"…","approach":["…"],"checks":[{"id":"C1","text":"…","how":"how to show it"}],"outOfScope":["…"],"stale":[{"file":"path","says":"…","actual":"…"}],"questions":["…"],"assumptions":["…"],"risks":["…"],"parts":[]}
\`\`\`
- parts is almost always empty. Fill it only when the work splits into 2 or 3 parts that change different files and don't need each other's changes to work, so each can be built in its own copy at the same time: {"id":"P1","title":"…","checks":["C1"],"files":["path"]}. Every check belongs to one part. When in doubt, leave it empty: one builder is better for anything connected.
Forkspace hides that block and shows it to the person as a card to approve. If they reply with changes, write the whole brief again.`;

function briefText(b: TeamBrief) {
  return [
    `Goal: ${b.goal}`,
    b.approach.length ? `Approach:\n${b.approach.map((a) => `- ${a}`).join('\n')}` : '',
    `Checks that prove it's done:\n${b.checks.map((c) => `${c.id}. ${c.text}${c.how ? ` (show it: ${c.how})` : ''}`).join('\n')}`,
    b.outOfScope.length ? `Out of scope, leave alone:\n${b.outOfScope.map((a) => `- ${a}`).join('\n')}` : '',
    b.assumptions?.length ? `Assumed, and accepted by the person with the brief:\n${b.assumptions.map((a) => `- ${a}`).join('\n')}` : '',
    b.risks?.length ? `What must not break:\n${b.risks.map((a) => `- ${a}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function buildNote(board: Board, branch: Branch) {
  const t = branch.team!;
  const cmds = checkCommands(board, branch.cwd);
  return `

# Team mode: build the approved brief
The person approved this brief. Build exactly it.

${briefText(t.brief!)}

${t.brief!.questions.length ? `- The brief asked the person these questions and they approved without answering, so go with the answer you recommended for each, and say at the end which ones you went with:\n${t.brief!.questions.map((q) => `  - ${q}`).join('\n')}\n` : ''}- Stay inside the brief. Leave everything else alone, even things that look wrong (mention them at the end instead).
- Build it the way the code around it is built: same naming, same structure, same way of handling errors, and the helpers that already exist. The smallest change that fully does the job. No debug output, commented-out code or unused code left behind.
- New behaviour gets a test in the project's own style when the project has tests. A test only counts if it would fail without your change.
- If part of the brief turns out to be wrong once you're in the code, say so plainly rather than quietly doing something else.
- When you finish, Forkspace runs ${cmds.length ? `these checks in your folder itself: ${cmds.map((c) => `\`${c}\``).join(', ')}. Make sure they can run (install dependencies if they're missing)` : 'the project checks it can find'}. Then a fresh adversary reads your diff against the brief. Real problems come back to you as the next step.
- Before you finish, show each check in the brief is true: run it, open it, test it. Then say, check by check, what you ran or saw. The adversary will try each one again itself.
- If you need the person to do something only they can (a command that needs their login, keys or machine, a push, a deploy, a click in some dashboard), stop there and hand it over. Don't keep working around it and don't claim the check holds. Write the exact commands or steps in your message, then end it with a fenced block tagged forkspace-handoff, exactly this shape:
\`\`\`forkspace-handoff
{"why":"one line on what you need from them","do":["exact command or step"]}
\`\`\`
Forkspace pauses the team and shows them the steps. They press Carry on once they're done, and the checks run then.`;
}

/** Added to a team step's instructions. Steps you write yourself get nothing extra. */
export function teamNote(node: TurnNode, board: Board, branch: Branch) {
  if (node.teamRole === 'brief') return BRIEF_NOTE + rulesNote(board, 'builder');
  if (node.teamRole && branch.team?.brief) return buildNote(board, branch) + rulesNote(board, 'builder');
  return '';
}

/** A new step on a team branch: which role it plays, and what that does to the team. */
export function roleFor(board: Board, branch: Branch, parent: TurnNode | null, asked?: TurnNode['teamRole'], team?: boolean): TurnNode['teamRole'] {
  // A part of a bigger brief, in its own new copy: it gets its own team with just its part.
  if (asked === 'build' && startingPart && !branch.team) {
    const { from, part } = startingPart;
    startingPart = null;
    const now = Date.now();
    branch.team = { stage: 'building', brief: partBrief(from.team!.brief!, part), startCommit: from.team!.startCommit, partOf: { branchId: from.id, partId: part.id }, rounds: [], maxRounds: MAX_ROUNDS, startedAt: now, updatedAt: now };
    branch.purpose = part.title.slice(0, 60);
  }
  if (asked) return asked;
  // A new tab with Team mode (your pick in the box, else the project's default), or a solo tab you
  // switched to Team: this message starts with a brief.
  if ((!parent && (team ?? board.team)) || (parent && branch.teamNext && !branch.team)) {
    branch.teamNext = undefined;
    const now = Date.now();
    branch.team = { stage: 'understanding', rounds: [], maxRounds: MAX_ROUNDS, startedAt: now, updatedAt: now };
    return 'brief';
  }
  const t = branch.team;
  if (!t || !parent) return undefined;
  // Replying to the brief: the agent writes it again with your changes.
  if (t.stage === 'brief' && parent.teamRole === 'brief') {
    set(branch, { stage: 'understanding', note: undefined });
    return 'brief';
  }
  // It handed you steps and you replied: that's you saying they're done, so the team picks up again.
  if (t.stage === 'paused' && t.handoff) {
    set(branch, { stage: 'fixing', note: undefined });
    return 'fix';
  }
  // You stepped in mid-way: the team waits for you to say carry on.
  if (!['done', 'stopped', 'stuck', 'paused'].includes(t.stage)) set(branch, { stage: 'paused', note: 'You stepped in. Press Carry on when you want the team to check the work again.' });
  return undefined;
}

// ---------- reading what the agent wrote ----------

function lastText(node: TurnNode) {
  for (let i = node.events.length - 1; i >= 0; i--) {
    const e = node.events[i];
    if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  }
  return '';
}

function block(text: string, tag: string): unknown {
  const all = [...text.matchAll(new RegExp('```' + tag + '\\s*\\n([\\s\\S]*?)```', 'g'))];
  const body = all.at(-1)?.[1];
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

const str = (v: unknown, n = 2000) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const strs = (v: unknown, n = 20) => (Array.isArray(v) ? v.map((x) => str(x, 600)).filter(Boolean).slice(0, n) : []);

export function parseHandoff(text: string): TeamRun['handoff'] | null {
  const raw = block(text, 'forkspace-handoff') as any;
  if (!raw || typeof raw !== 'object') return null;
  const why = str(raw.why, 300);
  const steps = strs(raw.do, 12);
  return why || steps.length ? { why, do: steps } : null;
}

export function parseBrief(text: string): TeamBrief | null {
  const raw = block(text, 'forkspace-brief') as any;
  if (!raw || typeof raw !== 'object') return null;
  const checks = (Array.isArray(raw.checks) ? raw.checks : [])
    .map((c: any, i: number) => ({ id: str(c?.id, 12) || `C${i + 1}`, text: str(c?.text, 600), how: str(c?.how, 600) }))
    .filter((c: any) => c.text)
    .slice(0, 20);
  const goal = str(raw.goal, 1200);
  if (!goal || !checks.length) return null;
  const stale = (Array.isArray(raw.stale) ? raw.stale : [])
    .map((s: any) => ({ file: str(s?.file, 300), says: str(s?.says, 600), actual: str(s?.actual, 600) }))
    .filter((s: any) => s.file && (s.says || s.actual))
    .slice(0, 12);
  const [assumptions, risks] = [strs(raw.assumptions, 8), strs(raw.risks, 6)];
  return { goal, approach: strs(raw.approach), checks, outOfScope: strs(raw.outOfScope), stale, questions: strs(raw.questions, 8), ...(assumptions.length ? { assumptions } : {}), ...(risks.length ? { risks } : {}), ...partsOf(raw.parts, checks) };
}

/** Parts are only kept when they really are separate: 2 or 3, no file shared, every check owned once. */
function partsOf(raw: unknown, checks: TeamBrief['checks']): { parts?: TeamPart[] } {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 3) return {};
  const ids = new Set(checks.map((c) => c.id));
  const parts: TeamPart[] = raw.map((p: any, i: number) => ({
    id: str(p?.id, 8) || `P${i + 1}`,
    title: str(p?.title, 200),
    checks: strs(p?.checks).filter((c) => ids.has(c)),
    files: strs(p?.files, 30).map((f) => f.replace(/^\.\//, '')),
  }));
  const files = parts.flatMap((p) => p.files);
  const owned = parts.flatMap((p) => p.checks);
  const ok =
    parts.every((p) => p.title && p.files.length && p.checks.length) &&
    new Set(files).size === files.length &&
    new Set(owned).size === owned.length &&
    owned.length === ids.size &&
    new Set(parts.map((p) => p.id)).size === parts.length;
  return ok ? { parts } : {};
}

function partBrief(b: TeamBrief, part: TeamPart): TeamBrief {
  const others = (b.parts ?? []).filter((p) => p.id !== part.id);
  return {
    goal: `${part.title}. This is part ${part.id} of a bigger task: ${b.goal}`,
    approach: b.approach,
    checks: b.checks.filter((c) => part.checks.includes(c.id)),
    outOfScope: [...b.outOfScope, ...others.map((p) => `${p.title} (another part, built at the same time in another copy: ${p.files.join(', ')})`)],
    stale: [],
    questions: [],
    ...(b.assumptions?.length ? { assumptions: b.assumptions } : {}),
    ...(b.risks?.length ? { risks: b.risks } : {}),
  };
}


// ---------- the stage machine ----------

function set(branch: Branch, patch: Partial<TeamRun>) {
  if (!branch.team) return;
  if (patch.stage && patch.stage !== 'paused' && !('handoff' in patch)) patch = { ...patch, handoff: undefined };
  Object.assign(branch.team, patch, { updatedAt: Date.now() });
  save();
  emitBranch(branch);
  // A part finished or got stuck: the task it belongs to may be ready to join up.
  const of = branch.team.partOf;
  if (of && (patch.stage === 'done' || patch.stage === 'stuck')) queueMicrotask(() => void partSettled(of.branchId).catch(() => {}));
}

/** The next new copy started by teamAction is this part's. */
let startingPart: { from: Branch; part: TeamPart } | null = null;

/** A team step finished: move the task on. */
export function afterTurn(node: TurnNode) {
  const branch = getBranch(node.branchId);
  const board = getBoard(node.boardId);
  const t = branch?.team;
  if (!branch || !board || !t || !node.teamRole || branch.headNodeId !== node.id) return;
  if (t.stage === 'stopped') return;
  if (node.status !== 'done') {
    set(branch, node.status === 'stopped' ? { stage: 'stopped', note: 'Stopped.' } : { stage: 'stuck', note: `The step failed: ${(node.error ?? 'no reason given').slice(0, 300)}` });
    if (node.status === 'error') notifyNode(node, 'waiting');
    return;
  }
  const text = lastText(node);
  // The builder needs the person to run something: wait for them instead of checking and fixing.
  const handoff = node.teamRole !== 'brief' ? parseHandoff(text) : null;
  if (handoff) {
    set(branch, { stage: 'paused', handoff, note: `Over to you: ${handoff.why || 'it needs you to run a few steps'}. Press Carry on when they're done.` });
    notifyNode(node, 'waiting');
    return;
  }
  if (node.teamRole === 'brief') {
    const brief = parseBrief(text);
    if (!brief) {
      set(branch, { stage: 'stuck', note: "The agent didn't write a brief Forkspace could read. Reply to it, or press Carry on to ask again." });
    } else set(branch, { stage: 'brief', brief, note: undefined });
    notifyNode(node, 'waiting');
    return;
  }
  void prove(board, branch, node).catch((err) => {
    set(branch, { stage: 'stuck', note: `Checking failed: ${String(err?.message ?? err).slice(0, 300)}` });
  });
}

/** Approve the brief, stop the team, or carry on after you stepped in. */
export async function teamAction(branchId: string, action: 'approve' | 'stop' | 'resume', parallel = false) {
  const branch = getBranch(branchId);
  const t = branch?.team;
  if (!branch || !t) throw new Error('This task has no team.');
  const board = getBoard(branch.boardId);
  if (!board) throw new Error('Board not found');
  const head = branch.headNodeId ? getTurn(branch.headNodeId) : undefined;
  if (!head) throw new Error('Nothing to work from yet.');

  if (action === 'stop') {
    active.get(branchId)?.abort();
    active.delete(branchId);
    if (isRunning(head.id)) stop(head.id);
    for (const r of t.rounds) delete r.busy;
    set(branch, { stage: 'stopped', note: 'You stopped the team. Carry on picks it up again.' });
    for (const p of t.brief?.parts ?? []) {
      const child = p.branchId ? getBranch(p.branchId) : undefined;
      if (child?.team && !['done', 'stuck', 'stopped'].includes(child.team.stage)) await teamAction(child.id, 'stop').catch(() => {});
    }
    return;
  }
  if (isRunning(head.id)) throw new Error('Wait for the agent to finish this step first.');
  if (active.has(branchId)) throw new Error('The team is already checking this.');

  if (action === 'approve') {
    if (t.stage !== 'brief' || !t.brief) throw new Error('There is no brief waiting for approval.');
    const parts = t.brief.parts;
    if (parallel && parts?.length) {
      if (!branch.worktree) throw new Error('Building parts at once needs each task in its own copy. Turn that on for this project, or approve it as one.');
      set(branch, { stage: 'building', startCommit: head.commit ?? head.baseCommit, note: `Building ${parts.length} parts at once, each in its own copy.`, rounds: [], evidence: undefined, maxRounds: MAX_ROUNDS });
      for (const [i, part] of parts.entries()) {
        startingPart = { from: branch, part };
        try {
          const node = await startTurn(board.id, head.id, `Brief approved. Build part ${part.id} only: ${part.title}.`, { x: head.position.x + (i + 1) * 520, y: head.position.y + 300 }, [], true, 'build');
          part.branchId = node.branchId;
        } finally {
          startingPart = null;
        }
      }
      set(branch, {});
      return;
    }
    if (parts) delete t.brief.parts;
    set(branch, { stage: 'building', startCommit: head.commit ?? head.baseCommit, note: undefined, rounds: [], evidence: undefined, maxRounds: MAX_ROUNDS });
    await startTurn(board.id, head.id, 'Brief approved. Build it.', below(head), [], false, 'build');
    return;
  }

  // Carry on: no brief yet means ask for one again; otherwise check what's there now.
  if (!t.brief) {
    set(branch, { stage: 'understanding', note: undefined });
    await startTurn(board.id, head.id, 'Write the brief again, ending with the forkspace-brief block.', below(head), [], false, 'brief');
    return;
  }
  if (t.stage === 'brief') throw new Error('Approve the brief, or reply to it with changes.');
  // Parts built at once and not joined yet: join them when they're all done.
  if (t.brief.parts?.some((p) => p.branchId) && !t.rounds.length && head.teamRole === 'brief') {
    set(branch, { stage: 'building', note: undefined });
    await partSettled(branch.id);
    return;
  }
  set(branch, { maxRounds: t.rounds.length + MAX_ROUNDS, note: undefined, startCommit: t.startCommit ?? head.baseCommit });
  void prove(board, branch, head).catch((err) => set(branch, { stage: 'stuck', note: `Checking failed: ${String(err?.message ?? err).slice(0, 300)}` }));
}

const below = (n: TurnNode) => ({ x: n.position.x, y: n.position.y + 300 });

/** Forkspace's own checks, then a fresh adversary, then done, a fix step, or you. */
async function prove(board: Board, branch: Branch, node: TurnNode) {
  const t = branch.team!;
  const ctl = new AbortController();
  active.set(branch.id, ctl);
  const round: TeamRound = { n: t.rounds.length + 1, nodeId: node.id, checks: [], findings: [], setAside: [], busy: 'checks' };
  t.rounds.push(round);
  set(branch, { stage: 'proving' });
  try {
    for (const cmd of checkCommands(board, branch.cwd)) {
      if (ctl.signal.aborted) return;
      round.checks.push(await runCheck(cmd, branch.cwd, ctl.signal));
      set(branch, {});
    }
    if (ctl.signal.aborted) return;
    // Tokens are spent on review only when it can matter: broken checks go straight back to the
    // builder, and a part waits for the one review of the whole task after the join.
    const broken = round.checks.some((c) => !c.ok && !c.skipped);
    if (broken || t.partOf) {
      delete round.busy;
      round.summary = broken ? 'Checks failed, so the review waits until they pass.' : 'Its checks pass. The whole task gets one review once the parts are joined.';
      return void (await decide(board, branch, node, round));
    }
    round.busy = 'adversary';
    set(branch, { stage: 'challenging' });
    const verdict = await adversary(board, branch, node, round, ctl);
    if (ctl.signal.aborted) return;
    delete round.busy;
    round.verdict = verdict.verdict;
    round.summary = verdict.summary;
    round.costUsd = verdict.costUsd;
    for (const f of verdict.findings) {
      (mustFix(f) ? round.findings : round.setAside).push(f);
      if (f.rule && mustFix(f)) ruleHit(board, f.rule);
    }
    // A check in the brief that doesn't hold is always a must-fix, whatever else it said.
    for (const e of verdict.evidence)
      if (e.status === 'fail' && !round.findings.some((f) => f.what.includes(e.id)))
        round.findings.push({ what: `${e.id} doesn't hold: ${e.proof || 'the adversary could not show it'}`, sure: 'certain', severity: 'high', inScope: true });
    t.evidence = verdict.evidence;
  } catch (err: any) {
    delete round.busy;
    if (ctl.signal.aborted) return;
    round.error = String(err?.message ?? err).slice(0, 400);
    set(branch, { stage: 'stuck', note: `The adversary couldn't finish: ${round.error}` });
    notifyNode(node, 'waiting');
    return;
  } finally {
    if (active.get(branch.id) === ctl) active.delete(branch.id);
  }
  await decide(board, branch, node, round);
}

/** After a round: done, a fix step, or over to you. */
async function decide(board: Board, branch: Branch, node: TurnNode, round: TeamRound) {
  const t = branch.team!;
  const failing = round.checks.filter((c) => !c.ok && !c.skipped);
  if (round.verdict === 'rethink') {
    set(branch, { stage: 'stuck', note: 'The adversary thinks the approach needs a rethink. Read its findings and decide.' });
    notifyNode(node, 'waiting');
  } else if (!failing.length && !round.findings.length) {
    set(branch, { stage: 'done', note: branch.pr && t.prFixes ? 'Fixed in this copy. Push it to update the pull request.' : undefined });
    notifyNode(node, 'finished');
    // What the builder had to fix might teach the project something for next time.
    const fixed = t.rounds.flatMap((r) => r.findings.filter((f) => !f.what.match(/^C\d+ doesn't hold/)).map((f) => `${f.what}${f.where ? ` (${f.where})` : ''}`));
    if (fixed.length) void learn(board.id, { source: 'finding', items: fixed, link: branch.id, cwd: branch.cwd }).catch(() => {});
    if (t.prLearn) {
      const step = t.prLearn.nodeId ? getTurn(t.prLearn.nodeId) : undefined;
      const reply = step ? lastText(step) : '';
      void learn(board.id, { source: 'review', items: t.prLearn.items, link: t.prLearn.link, cwd: branch.cwd, reply }).catch(() => {});
      t.prLearn = undefined;
    }
  } else if (round.n >= t.maxRounds) {
    set(branch, { stage: 'stuck', note: `Still ${problems(failing.length, round.findings.length)} after ${round.n} rounds. Over to you.` });
    notifyNode(node, 'waiting');
  } else {
    set(branch, { stage: 'fixing' });
    await startTurn(board.id, node.id, fixPrompt(round, failing), below(node), [], false, 'fix');
  }
}

/** Only real, in-scope problems go back: a reviewer asked to find problems always finds some. */
export const mustFix = (f: TeamFinding) => f.inScope && f.sure !== 'possible' && f.severity !== 'low';

const problems = (checks: number, findings: number) =>
  [checks ? `${checks} failing ${checks === 1 ? 'check' : 'checks'}` : '', findings ? `${findings} ${findings === 1 ? 'problem' : 'problems'}` : ''].filter(Boolean).join(' and ');

function fixPrompt(round: TeamRound, failing: TeamCheck[]) {
  const parts = [`Round ${round.n + 1}. Forkspace checked your work and found ${problems(failing.length, round.findings.length)}. Fix ${failing.length + round.findings.length === 1 ? 'it' : 'them'}, stay inside the brief, then show each check in the brief again.`];
  if (failing.length) parts.push(`Failing checks (Forkspace ran these itself):\n${failing.map((c) => `- \`${c.cmd}\`\n\`\`\`\n${c.tail.slice(-1500)}\n\`\`\``).join('\n')}`);
  if (round.findings.length)
    parts.push(
      `The adversary found:\n${round.findings
        .map((f, i) => `${i + 1}. [${f.severity}, ${f.sure}] ${f.what}${f.where ? ` (${f.where})` : ''}${f.trigger ? `\n   How it breaks: ${f.trigger}` : ''}`)
        .join('\n')}`,
    );
  parts.push('If you think a finding is wrong, say why with evidence instead of changing the code for it.');
  return parts.join('\n\n');
}

// ---------- checks Forkspace runs itself ----------

/** The project's own checks: yours if you set them, else what its files say it has. */
export function checkCommands(board: Board, cwd: string): string[] {
  if (board.checks?.length) return board.checks;
  const out: string[] = [];
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    const s = pkg.scripts ?? {};
    for (const name of ['typecheck', 'check', 'lint']) if (typeof s[name] === 'string') out.push(`npm run ${name}`);
    if (typeof s.test === 'string' && !/no test specified/.test(s.test)) out.push('npm test');
  } catch {}
  if (fs.existsSync(path.join(cwd, 'Cargo.toml'))) out.push('cargo check');
  if (fs.existsSync(path.join(cwd, 'go.mod'))) out.push('go vet ./...');
  return out.slice(0, 6);
}

/** Whether npm scripts can run here: no dependencies needed, or they're installed. */
function hasNodeModules(dir: string) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length) return true;
  } catch {}
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'node_modules'))) return true;
    if (fs.existsSync(path.join(d, '.git')) || path.dirname(d) === d) return false;
  }
}

function runCheck(cmd: string, cwd: string, signal: AbortSignal): Promise<TeamCheck> {
  const start = Date.now();
  if (/^npm /.test(cmd) && !hasNodeModules(cwd))
    return Promise.resolve({ cmd, ok: false, skipped: "Dependencies aren't installed in this copy (no node_modules), so it couldn't run.", tail: '', ms: 0 });
  return new Promise((resolve) => {
    let buf = '';
    const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }, signal });
    const add = (d: Buffer) => (buf = (buf + d.toString()).slice(-8000));
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => child.kill('SIGTERM'), CHECK_TIMEOUT);
    const done = (ok: boolean, extra = '') => {
      clearTimeout(timer);
      resolve({ cmd, ok, tail: (buf + extra).slice(-3000), ms: Date.now() - start });
    };
    child.on('error', (e) => done(false, `\n${e.message}`));
    child.on('close', (code) => done(code === 0, code === null ? '\n(stopped: took longer than 10 minutes)' : ''));
  });
}

// ---------- the adversary: fresh eyes, the brief and the diff, nothing else ----------

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['ship', 'fix', 'rethink'] },
    summary: { type: 'string', description: 'One or two plain sentences: how the work stands.' },
    checks: {
      type: 'array',
      description: 'One entry per check in the brief, in order, after trying it yourself.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: { type: 'string', enum: ['pass', 'fail', 'unsure'] },
          proof: { type: 'string', description: 'What you ran or read, and what it showed. One or two sentences.' },
        },
        required: ['id', 'status', 'proof'],
      },
    },
    findings: {
      type: 'array',
      maxItems: 7,
      items: {
        type: 'object',
        properties: {
          what: { type: 'string', description: 'What breaks, in one sentence.' },
          where: { type: 'string', description: 'file:line' },
          trigger: { type: 'string', description: 'The input or steps that make it break.' },
          sure: { type: 'string', enum: ['certain', 'likely', 'possible'] },
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          inScope: { type: 'boolean', description: 'True only if it is about this change or a check in the brief.' },
          rule: { type: 'string', description: "The id of the project rule it breaks, if it breaks one. Leave empty otherwise." },
        },
        required: ['what', 'sure', 'severity', 'inScope'],
      },
    },
  },
  required: ['verdict', 'summary', 'checks', 'findings'],
};

const ADVERSARY_RULES = `

# You are the adversary
Another agent changed this codebase to meet a brief, and believes it works. Prove it wrong. You did not write this code and you owe it nothing.
- Judge the change against the brief. Try every check in the brief yourself and report each as pass, fail or unsure with what you ran or read. Don't take the builder's word. Is anything in the brief missing? Did it change things the brief didn't ask for?
- Read the changed code and what calls it. Look for logic errors, unhandled inputs (empty, huge, unicode, concurrent), broken error paths, security holes, and places it contradicts how the rest of the codebase works.
- What worked before: find the callers and the tests of everything that changed, and check each still gets what it expects. If the brief lists what must not break, try each one.
- The tests: would each new test fail without the change? A test that can't fail, or that only checks the code runs, proves nothing: report it.
- Guesses: did the builder decide something the brief doesn't say (a default, a limit, what happens on failure)? Name it, and say what breaks if the guess is wrong.
- Is it clean: the same logic written twice when the codebase already has it (name the existing one), debug output or dead code left in, a layer or option nobody asked for, a pattern unlike the code next to it. Report these only when you can point at the line and say what the simpler version is.
- Check claims for real: run the tests, run the code with a nasty input. Never edit, write, move or delete files, never commit.
- Report at most 7 findings, most serious first, each with file:line and how to trigger it. Mark inScope false for anything not about this change or the brief. Skip taste: naming and formatting preferences.
- "possible" means you couldn't show it. Don't pad: if nothing real is wrong, the verdict is ship with no findings.
- verdict: ship (nothing real left), fix (real problems the builder can fix), rethink (the approach itself is wrong).`;

const WRITES = /(^|[\s;&|])(rm|mv|cp|chmod|chown|truncate|dd|tee|sed\s+-i|git\s+(commit|push|reset|checkout|clean|stash|add|restore|rebase|merge))(\s|$)/;

async function adversary(board: Board, branch: Branch, node: TurnNode, round: TeamRound, ctl: AbortController) {
  const t = branch.team!;
  const dir = branch.worktree ?? branch.cwd;
  // The folder as it is now: after a join there is no step that holds the joined code.
  const to = await g.snapshot(dir);
  let diff = t.startCommit ? await g.diff(dir, t.startCommit, to).catch(() => '') : '';
  const cut = diff.length > 60_000;
  if (cut) diff = diff.slice(0, 60_000);
  const earlier = t.rounds
    .filter((r) => r !== round && r.findings.length)
    .flatMap((r) => r.findings.map((f) => `- round ${r.n}: ${f.what}${f.where ? ` (${f.where})` : ''}`));
  const prompt = [
    `The brief the person approved:\n\n${briefText(t.brief!)}`,
    `Forkspace ran the project's checks itself:\n${round.checks.length ? round.checks.map((c) => `- \`${c.cmd}\`: ${c.skipped ? `not run (${c.skipped})` : c.ok ? 'passed' : `FAILED\n\`\`\`\n${c.tail.slice(-1200)}\n\`\`\``}`).join('\n') : '- none found'}`,
    earlier.length ? `Earlier rounds sent these back to be fixed. Check each one really is:\n${earlier.join('\n')}` : '',
    diff ? `The whole change so far${cut ? ' (cut at 60,000 characters: read the files for the rest)' : ''}:\n\`\`\`diff\n${diff}\n\`\`\`` : 'No diff was found. Look at the working folder to see what changed.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const thorough = branch.reviewer === 'builder';
  const canUseTool: CanUseTool = async (name, input) => {
    if (EDIT_TOOLS.includes(name)) return { behavior: 'deny', message: 'The adversary never edits files.' };
    if (check(name, input)) return { behavior: 'deny', message: 'Not allowed by Forkspace safety rules. Carry on without it.' };
    if (name === 'Bash' && WRITES.test(String((input as any)?.command ?? ''))) return { behavior: 'deny', message: 'The adversary only reads and runs. Carry on without changing anything.' };
    return { behavior: 'allow', updatedInput: input };
  };

  const q = query({
    prompt,
    options: {
      cwd: branch.cwd,
      abortController: ctl,
      permissionMode: 'default',
      canUseTool,
      allowedTools: ['Read', 'Grep', 'Glob'],
      disallowedTools: EDIT_TOOLS,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: `${SAFETY_RULES}${ADVERSARY_RULES}${rulesNote(board, 'adversary')}` },
      hooks: safetyHooks,
      outputFormat: { type: 'json_schema', schema: VERDICT_SCHEMA },
      // Big changes, or the thorough reviewer, get room to look at everything.
      maxTurns: thorough || diff.length > 20_000 ? 60 : 30,
      // Sonnet by default: cheaper, and reviewing a diff against a brief rarely needs more.
      model: thorough ? board.model || undefined : process.env.FORKSPACE_ADVERSARY_MODEL || 'sonnet',
      ...(branch.worktree ? { projectConfigRoot: board.cwd } : {}),
    },
  });
  let out: any = null;
  let cost: number | undefined;
  for await (const msg of q as AsyncIterable<any>) {
    if (msg.type === 'assistant' && !msg.parent_tool_use_id) {
      const tool = (msg.message?.content ?? []).filter((b: any) => b.type === 'tool_use').at(-1);
      if (tool) {
        const arg = tool.input?.file_path ?? tool.input?.pattern ?? tool.input?.command ?? '';
        round.summary = `${tool.name} ${String(arg).replace(branch.cwd + '/', '')}`.slice(0, 160);
        set(branch, {});
      }
    }
    if (msg.type === 'result') {
      cost = msg.total_cost_usd;
      if (msg.subtype !== 'success') throw new Error(msg.errors?.join(' ') || msg.subtype);
      out = msg.structured_output ?? null;
    }
  }
  if (!out || typeof out !== 'object') throw new Error('it gave no verdict');
  const findings: TeamFinding[] = (Array.isArray(out.findings) ? out.findings : []).slice(0, 7).map((f: any) => ({
    what: str(f?.what, 600) || 'Unnamed problem',
    where: str(f?.where, 200) || undefined,
    trigger: str(f?.trigger, 600) || undefined,
    sure: ['certain', 'likely', 'possible'].includes(f?.sure) ? f.sure : 'possible',
    severity: ['high', 'medium', 'low'].includes(f?.severity) ? f.severity : 'medium',
    inScope: f?.inScope !== false,
    ...(/^R\d+$/.test(str(f?.rule, 8)) ? { rule: str(f?.rule, 8) } : {}),
  }));
  const verdict: TeamRound['verdict'] = ['ship', 'fix', 'rethink'].includes(out.verdict) ? out.verdict : 'fix';
  const ids = new Set(t.brief!.checks.map((c) => c.id));
  const evidence: TeamEvidence[] = (Array.isArray(out.checks) ? out.checks : [])
    .map((e: any) => ({ id: str(e?.id, 12), status: (['pass', 'fail', 'unsure'].includes(e?.status) ? e.status : 'unsure') as TeamEvidence['status'], proof: str(e?.proof, 1500) }))
    .filter((e: TeamEvidence) => ids.has(e.id));
  return { verdict, summary: str(out.summary, 600), findings, evidence, costUsd: cost };
}

/** After a restart nothing is checking any more: say so instead of spinning forever. */
export function recoverTeams() {
  for (const b of state.branches) {
    const t = b.team;
    if (!t || !['understanding', 'building', 'fixing', 'proving', 'challenging'].includes(t.stage)) continue;
    for (const r of t.rounds) delete r.busy;
    t.stage = t.brief || t.stage !== 'understanding' ? 'paused' : 'stuck';
    t.note = 'Forkspace restarted in the middle of this. Press Carry on to pick it up.';
  }
}

// ---------- parts built at once ----------

const joining = new Set<string>();

/** A part settled. When every part is done, lay their changes into this task's copy and check it all together. */
async function partSettled(branchId: string) {
  const branch = getBranch(branchId);
  const t = branch?.team;
  const board = branch && getBoard(branch.boardId);
  const parts = t?.brief?.parts;
  if (!branch || !t || !board || !parts?.length || joining.has(branchId)) return;
  if (t.stage !== 'building' || t.rounds.length) return;
  const head = branch.headNodeId ? getTurn(branch.headNodeId) : undefined;
  if (!head || head.teamRole !== 'brief') return;
  const kids = parts.map((p) => ({ p, b: p.branchId ? getBranch(p.branchId) : undefined }));
  const stuck = kids.filter((k) => k.b?.team && k.b.team.stage !== 'done' && !['building', 'fixing', 'proving', 'challenging'].includes(k.b.team.stage));
  const done = kids.filter((k) => k.b?.team?.stage === 'done');
  if (stuck.length) {
    set(branch, { stage: 'stuck', note: `Part ${stuck.map((k) => k.p.id).join(' and ')} needs you. Sort it out in its thread, then press Carry on here.` });
    notifyNode(head, 'waiting');
    return;
  }
  if (done.length < parts.length) {
    set(branch, { note: `${done.length} of ${parts.length} parts done. Building the rest.` });
    return;
  }

  joining.add(branchId);
  try {
    const dir = branch.worktree!;
    const from = t.startCommit!;
    const clashes: string[] = [];
    for (const { p, b } of kids) {
      const tip = b!.headNodeId ? getTurn(b!.headNodeId) : undefined;
      const to = tip?.commit ?? (await g.snapshot(b!.worktree ?? b!.cwd));
      const patch = await g.git(dir, 'diff', '--binary', '--no-renames', from, to);
      if (!patch.trim()) continue;
      const file = path.join(os.tmpdir(), `forkspace-part-${process.pid}-${Date.now()}.patch`);
      fs.writeFileSync(file, patch + '\n');
      try {
        await g.git(dir, 'apply', '--whitespace=nowarn', file);
      } catch {
        // Overlapping edits: let git mark the clash in the files, then keep the index as it was.
        await g.git(dir, 'apply', '--3way', '--whitespace=nowarn', file).catch(() => {});
        await g.git(dir, 'reset', '-q').catch(() => {});
        clashes.push(p.id);
      } finally {
        fs.rmSync(file, { force: true });
      }
    }
    set(branch, { note: undefined });
    // Clean join: no agent step needed. Forkspace checks and reviews the whole thing straight away.
    if (!clashes.length) {
      set(branch, { note: `${parts.length === 2 ? 'Both' : `All ${parts.length}`} parts joined cleanly. Checking the whole task.` });
      void prove(board, branch, head).catch((err) => set(branch, { stage: 'stuck', note: `Checking failed: ${String(err?.message ?? err).slice(0, 300)}` }));
      return;
    }
    const prompt = [
      `All ${parts.length} parts were built at once, each in its own copy, and each passed its own checks and adversary. Forkspace has laid their changes into this folder: ${parts.map((p) => `${p.id} (${p.title})`).join(', ')}.`,
      clashes.length ? `Part ${clashes.join(' and ')} touched the same lines as another part. Look for conflict markers (<<<<<<<) and settle them.` : '',
      'Make sure the parts work together, fix anything that broke where they meet, then show every check in the brief.',
    ]
      .filter(Boolean)
      .join('\n\n');
    await startTurn(board.id, head.id, prompt, below(head), [], false, 'join');
  } finally {
    joining.delete(branchId);
  }
}

// ---------- the pull request: failing checks and review comments ----------

const prKey = (it: PrItem) => `${it.kind}|${it.url ?? ''}|${it.title}`;
const MAX_PR_FIXES = 3;

/** Why a failing GitHub Actions job failed, from its log. Other CI: just the link. */
async function failedLog(it: PrItem, cwd: string) {
  const job = it.url?.match(/\/actions\/runs\/\d+\/job\/(\d+)/)?.[1];
  if (!job) return '';
  return new Promise<string>((resolve) => {
    let buf = '';
    const child = spawn('gh', ['run', 'view', '--job', job, '--log-failed'], { cwd });
    const add = (d: Buffer) => (buf = (buf + d.toString()).slice(-6000));
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => child.kill('SIGTERM'), 30_000);
    child.on('error', () => resolve(''));
    child.on('close', () => {
      clearTimeout(timer);
      // Each line starts "job\tstep\ttimestamp": keep what was said.
      resolve(buf.split('\n').map((l) => l.split('\t').slice(2).join('\t').replace(/^\S+Z\s/, '') || l).join('\n').slice(-3000));
    });
  });
}

async function prPrompt(branch: Branch, items: PrItem[]) {
  const lines: string[] = [];
  for (const it of items) {
    if (it.kind === 'check') {
      const log = await failedLog(it, branch.cwd);
      lines.push(`- Failing check: ${it.title}${it.url ? ` (${it.url})` : ''}${log ? `\n\`\`\`\n${log}\n\`\`\`` : ''}`);
    } else if (it.kind === 'conflict') lines.push('- The pull request has merge conflicts with its base branch. Bring the base branch in and settle them.');
    else if (it.kind === 'changes') continue;
    else lines.push(`- ${it.kind === 'bug' ? 'A bug finder' : (it.who ?? 'A reviewer')} commented${it.path ? ` on ${it.path}${it.line ? `:${it.line}` : ''}` : ''}: ${(it.body ?? it.title).slice(0, 1500)}`);
  }
  return [
    `The pull request${branch.pr ? ` #${branch.pr.number}` : ''} needs this:`,
    lines.join('\n'),
    'Fix what is right to fix, staying inside the brief. If a comment is wrong or asks a question, change nothing for it: write the reply you would post, and why. You can\'t push; Forkspace tells the person to push when it\'s done.',
  ].join('\n\n');
}

/** Send what's open on the pull request to the agent: from the PR panel, or on its own. */
export async function fixPr(branchId: string, auto = false) {
  const branch = getBranch(branchId);
  const board = branch && getBoard(branch.boardId);
  const pr = branch?.pr;
  if (!branch || !board || !pr) throw new Error('No pull request is linked to this task.');
  const head = branch.headNodeId ? getTurn(branch.headNodeId) : undefined;
  if (!head) throw new Error('Nothing to work from yet.');
  if (isRunning(head.id) || active.has(branchId)) throw new Error('Wait for it to finish this step first.');
  const t = branch.team;
  const all = (pr.items ?? []).filter((i) => i.kind !== 'changes');
  const items = auto ? all.filter((i) => !t?.prHandled?.includes(prKey(i))) : all;
  if (!items.length) throw new Error('Nothing on the pull request needs fixing.');
  const prompt = await prPrompt(branch, items);

  // Review comments the builder has to act on might teach the project something.
  // Learned from once the builder has dealt with them, so declined comments teach nothing.
  const said = items.filter((i) => i.kind === 'comment' || i.kind === 'bug').map((i) => (i.body ?? i.title).slice(0, 500));
  const prLearn = said.length ? { items: said, link: pr.url } : undefined;

  if (t?.brief) {
    set(branch, {
      stage: 'fixing',
      note: undefined,
      prHandled: [...new Set([...(t.prHandled ?? []), ...all.map(prKey)])].slice(-200),
      prFixes: (t.prFixes ?? 0) + (auto ? 1 : 0),
      maxRounds: t.rounds.length + MAX_ROUNDS,
      startCommit: t.startCommit ?? head.baseCommit,
      prLearn,
    });
    const node = await startTurn(board.id, head.id, prompt, below(head), [], false, 'fix');
    if (t.prLearn) t.prLearn.nodeId = node.id;
  } else await startTurn(board.id, head.id, prompt, below(head));
}

/** After Forkspace reads a pull request: on Team mode tasks that are finished, new failures and comments start a fix on their own. */
export function onPrRead(branch: Branch) {
  const board = getBoard(branch.boardId);
  const t = branch.team;
  const pr = branch.pr;
  if (!board?.team || board.autoFix === false || !t?.brief || !pr || pr.error || pr.state !== 'OPEN') return;
  if (t.stage !== 'done' || t.partOf) return;
  const fresh = (pr.items ?? []).filter((i) => i.kind !== 'changes' && !t.prHandled?.includes(prKey(i)));
  if (!fresh.length) return;
  if ((t.prFixes ?? 0) >= MAX_PR_FIXES) {
    const note = `The pull request has ${fresh.length} new ${fresh.length === 1 ? 'item' : 'items'}, and the team already fixed it ${MAX_PR_FIXES} times on its own. Over to you: Fix these on the pull request sends them.`;
    if (t.note !== note) {
      set(branch, { note });
      const head = branch.headNodeId ? getTurn(branch.headNodeId) : undefined;
      if (head) notifyNode(head, 'waiting');
    }
    return;
  }
  void fixPr(branch.id, true).catch(() => {});
}

// ---------- per tab ----------

/** Turn Team mode on or off for one tab, or pick who reviews it. */
export async function teamTab(branchId: string, on?: boolean, reviewer?: 'sonnet' | 'builder') {
  const branch = getBranch(branchId);
  if (!branch) throw new Error('Task not found');
  if (reviewer) branch.reviewer = reviewer === 'builder' ? 'builder' : undefined;
  if (on === true && !branch.team) branch.teamNext = true;
  if (on === false) {
    branch.teamNext = undefined;
    if (branch.team) {
      if (!['done', 'stuck', 'stopped', 'paused', 'brief'].includes(branch.team.stage)) await teamAction(branchId, 'stop').catch(() => {});
      branch.team = undefined;
    }
  }
  save();
  emitBranch(branch);
}

// ---------- the brief really is read only ----------

/** Writing to a file with a shell redirect (but not 2>&1 or to /dev/null). */
const REDIRECT = /(^|[^0-9&>])>>?\s*(?!&|\/dev\/null)[^\s|;&]/;

/** Hooks for a brief step: Forkspace's safety rules, plus no edits and no shell writes. Hooks run in
 * every permission mode (Full access skips canUseTool, never hooks). */
export const briefHooks = {
  PreToolUse: [
    ...(safetyHooks.PreToolUse ?? []),
    {
      hooks: [
        async (input: any) => {
          const cmd = String(input?.tool_input?.command ?? '');
          const writes = EDIT_TOOLS.includes(input?.tool_name) || (input?.tool_name === 'Bash' && (WRITES.test(cmd) || REDIRECT.test(cmd)));
          return writes
            ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: 'Team mode: this step only reads and writes a brief. Nothing changes until the person approves it.' } }
            : {};
        },
      ],
    },
  ],
};

/** A step that continues a conversation doesn't get new system instructions, so a team step's
 * instructions also go in front of its message: a brief in a tab that was solo until now, and the
 * build that follows your approval. */
export function teamPrefix(node: TurnNode, board: Board, branch: Branch, parent: TurnNode | null) {
  if (!parent || !node.teamRole) return '';
  if (node.teamRole === 'brief') return `[Forkspace instructions for this step]${BRIEF_NOTE}${rulesNote(board, 'builder')}\n\n[The person's message]\n`;
  if (node.teamRole === 'build' && branch.team?.brief) return `[Forkspace instructions for this step]${buildNote(board, branch)}${rulesNote(board, 'builder')}\n\n[The person's message]\n`;
  return '';
}
