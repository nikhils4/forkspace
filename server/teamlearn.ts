import { query, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { nanoid } from 'nanoid';
import type { Board, Position, TeamRule, TeamStaleNote } from '../shared/types.ts';
import { SAFETY_RULES, check, safetyHooks } from './guard.ts';
import { emitBoard, emitToast, startTurn } from './runner.ts';
import { getBoard, save, state } from './store.ts';
import { ask } from './tutor.ts';
import { keepTranscripts } from './sessions.ts';

// What a Team mode project remembers between tasks.
//
// Rules: when a reviewer on a pull request, or the adversary, catches something the builder had to
// fix, a small model asks whether it teaches anything beyond this one change. If it does, it
// proposes a rule with what taught it. You keep it or drop it. Kept rules go to every brief, build
// and adversary, and lapse after 90 days unless an adversary catches a change breaking one (or you
// renew it). So the list stays short and never turns into the stale notes it exists to prevent.
//
// The sweep: once a week, a read-only agent checks the project's notes, plans and CLAUDE.md against
// the code and lists what's gone stale, rules included. Stale notes are what send agents off on
// side quests; the code is the truth.

const DAY = 86_400_000;
const KEEP_DAYS = 90;
const PROPOSED_DAYS = 14;
const MAX_ACTIVE = 25;
const SWEEP_EVERY = 7 * DAY;
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// ---------- rules ----------

/** Drop rules past their date. True when something went. */
function prune(board: Board) {
  const now = Date.now();
  const before = board.rules?.length ?? 0;
  board.rules = board.rules?.filter((r) => r.expiresAt > now);
  if (!board.rules?.length) board.rules = undefined;
  return (board.rules?.length ?? 0) !== before;
}

export function activeRules(board: Board) {
  if (prune(board)) save();
  return (board.rules ?? []).filter((r) => r.status === 'active');
}

/** The rules, for an agent's instructions. Empty when there are none. */
export function rulesNote(board: Board, who: 'builder' | 'adversary') {
  const rules = activeRules(board);
  if (!rules.length) return '';
  const list = rules.map((r) => `${r.id}. ${r.text}`).join('\n');
  return who === 'adversary'
    ? `\n\nThis project's rules, learned from earlier reviews. A change that breaks one is a finding: put the rule's id in its rule field.\n${list}`
    : `\n\n## This project's rules\nLearned from earlier reviews of work here. Follow them; if one is wrong for this task, say so instead of quietly ignoring it.\n${list}`;
}

/** An adversary caught a change breaking this rule: it earns its place for another 90 days. */
export function ruleHit(board: Board, id: string) {
  const r = board.rules?.find((x) => x.id === id && x.status === 'active');
  if (!r) return;
  r.hits++;
  r.expiresAt = Math.max(r.expiresAt, Date.now() + KEEP_DAYS * DAY);
  save();
  emitBoard(board);
}

const nextId = (board: Board) => `R${Math.max(0, ...(board.rules ?? []).map((r) => Number(r.id.slice(1)) || 0)) + 1}`;
const same = (a: string, b: string) => a.toLowerCase().replace(/\W+/g, ' ').trim() === b.toLowerCase().replace(/\W+/g, ' ').trim();

const LEARN_SCHEMA = {
  type: 'object',
  properties: {
    rules: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The rule: one plain instruction, under 25 words, specific to this codebase.' },
          why: { type: 'string', description: 'One sentence: what happened that taught it.' },
        },
        required: ['text', 'why'],
      },
    },
  },
  required: ['rules'],
};

const LEARN_SYSTEM = `You turn review feedback on a code change into rules a future agent working in the same codebase should follow.
Only propose a rule when the feedback shows something that will matter again: a convention this codebase keeps, a trap in it, a requirement people here care about.
Skip one-off mistakes (a typo, one wrong condition), anything generic every programmer knows, and anything an existing rule already covers.
Most feedback teaches nothing new. An empty list is the usual answer.`;

/** Feedback the builder had to act on: does it teach the project anything? Proposes at most two rules. */
export async function learn(boardId: string, input: { source: 'finding' | 'review'; items: string[]; link?: string; cwd: string; reply?: string }) {
  const board = getBoard(boardId);
  if (!board || !input.items.length) return;
  prune(board);
  const existing = (board.rules ?? []).map((r) => `- ${r.text}`).join('\n') || '(none yet)';
  const prompt = `Rules this project already has:\n${existing}\n\n${input.source === 'review' ? 'Comments from a pull request review that the builder then had to fix' : 'Problems an independent reviewer found in a change, which the builder then had to fix'}:\n${input.items
    .slice(0, 12)
    .map((s) => `- ${s.replace(/\s+/g, ' ').slice(0, 500)}`)
    .join('\n')}${input.reply ? `\n\nWhat the builder said after working through them:\n${input.reply.slice(0, 3000)}\n\nRules come only from the comments listed above, never from anything else in the builder's reply. Only learn from comments the builder agreed with and acted on. A comment it declined, or found doesn't apply here, teaches nothing.` : ''}`;
  const out = await ask<{ rules?: { text?: string; why?: string }[] }>(prompt, LEARN_SYSTEM, LEARN_SCHEMA, input.cwd).catch(() => null);
  const now = Date.now();
  let added = 0;
  for (const r of out?.rules ?? []) {
    const text = String(r?.text ?? '').trim().slice(0, 300);
    if (!text || (board.rules ?? []).some((x) => same(x.text, text))) continue;
    if ((board.rules ?? []).filter((x) => x.status === 'proposed').length >= 10) break;
    const rule: TeamRule = { id: nextId(board), text, why: String(r?.why ?? '').trim().slice(0, 400), source: input.source, link: input.link, status: 'proposed', addedAt: now, expiresAt: now + PROPOSED_DAYS * DAY, hits: 0 };
    board.rules = [...(board.rules ?? []), rule];
    added++;
  }
  if (!added) return;
  save();
  emitBoard(board);
  emitToast(`${board.name}: the team learned ${added === 1 ? 'a rule' : `${added} rules`}. Keep or drop ${added === 1 ? 'it' : 'them'} in project settings.`);
}

/** Keep, drop or renew a rule, or add your own. */
export function ruleAction(boardId: string, action: 'keep' | 'drop' | 'renew' | 'add', id?: string, text?: string) {
  const board = getBoard(boardId);
  if (!board) throw new Error('Project not found');
  const now = Date.now();
  if (action === 'add') {
    const t = String(text ?? '').trim().slice(0, 300);
    if (!t) throw new Error('Write the rule first.');
    if (activeRules(board).length >= MAX_ACTIVE) throw new Error(`Keep it to ${MAX_ACTIVE} rules. Drop one first.`);
    board.rules = [...(board.rules ?? []), { id: nextId(board), text: t, why: 'You added it.', source: 'you', status: 'active', addedAt: now, expiresAt: now + KEEP_DAYS * DAY, hits: 0 }];
  } else {
    const r = board.rules?.find((x) => x.id === id);
    if (!r) throw new Error('That rule is gone.');
    if (action === 'drop') board.rules = board.rules!.filter((x) => x !== r);
    else {
      if (r.status === 'proposed' && activeRules(board).length >= MAX_ACTIVE) throw new Error(`Keep it to ${MAX_ACTIVE} rules. Drop one first.`);
      r.status = 'active';
      r.expiresAt = now + KEEP_DAYS * DAY;
    }
    if (board.sweep?.staleRules) board.sweep.staleRules = board.sweep.staleRules.filter((x) => x !== id || action === 'keep');
  }
  if (!board.rules?.length) board.rules = undefined;
  save();
  emitBoard(board);
}

// ---------- the weekly sweep ----------

const SWEEP_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      maxItems: 15,
      items: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'The note, plan or doc, as a path from the project folder.' },
          says: { type: 'string', description: 'What it claims, in a few words.' },
          actual: { type: 'string', description: 'What the code really does, with file:line.' },
        },
        required: ['file', 'says', 'actual'],
      },
    },
    staleRules: { type: 'array', items: { type: 'string' }, description: 'Ids of project rules the code now contradicts or that no longer apply.' },
  },
  required: ['items', 'staleRules'],
};

const SWEEP_RULES = `

# The stale-notes sweep
You check this project's written notes against its code. You never change anything.
- Read the notes agents and people rely on: CLAUDE.md and AGENTS.md files, the README, docs, plans, specs, decision records, TODO lists, and comments that describe how a part works.
- For each concrete claim (a file, a function, a command, how something behaves, something still to do), look at the code. When the code says otherwise, report it with what the note says and what the code does, with file:line.
- Only report what you checked against the code. Skip opinions, style and vague text. A finished TODO counts as stale.
- Say nothing about things that are merely missing from the notes.`;

const sweeping = new Set<string>();

/** Read the project's notes against its code now. */
export async function runSweep(boardId: string) {
  const board = getBoard(boardId);
  if (!board) throw new Error('Project not found');
  if (sweeping.has(boardId)) throw new Error('The sweep is already running.');
  sweeping.add(boardId);
  board.sweep = { ...(board.sweep ?? { items: [] }), running: true, error: undefined };
  emitBoard(board);
  const rules = activeRules(board);
  const prompt = `Sweep this project's notes against its code.${rules.length ? `\n\nAlso check these project rules, learned from earlier reviews. List the ids of any the code now contradicts or that no longer apply:\n${rules.map((r) => `${r.id}. ${r.text}`).join('\n')}` : ''}`;
  const canUseTool: CanUseTool = async (name, input) => {
    if (EDIT_TOOLS.includes(name) || name === 'Bash') return { behavior: 'deny', message: 'The sweep only reads.' };
    if (check(name, input)) return { behavior: 'deny', message: 'Not allowed by Forkspace safety rules.' };
    return { behavior: 'allow', updatedInput: input };
  };
  try {
    const q = query({
      prompt,
      options: {
        cwd: board.cwd,
        permissionMode: 'default',
        canUseTool,
        allowedTools: ['Read', 'Grep', 'Glob'],
        disallowedTools: [...EDIT_TOOLS, 'Bash'],
        systemPrompt: { type: 'preset', preset: 'claude_code', append: `${SAFETY_RULES}${SWEEP_RULES}` },
        hooks: safetyHooks,
        outputFormat: { type: 'json_schema', schema: SWEEP_SCHEMA },
        maxTurns: 80,
        // Reading notes against code is careful but simple work: the teacher's model, not the builder's.
        model: process.env.FORKSPACE_TEACHER_MODEL || 'sonnet',
        persistSession: false, settings: keepTranscripts(),
      },
    });
    let out: any = null;
    let cost: number | undefined;
    for await (const msg of q as AsyncIterable<any>) {
      if (msg.type !== 'result') continue;
      cost = msg.total_cost_usd;
      if (msg.subtype !== 'success') throw new Error(msg.errors?.join(' ') || msg.subtype);
      out = msg.structured_output ?? null;
    }
    if (!out) throw new Error('it gave no answer');
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const items: TeamStaleNote[] = (Array.isArray(out.items) ? out.items : [])
      .map((i: any) => ({ file: str(i?.file, 300), says: str(i?.says, 600), actual: str(i?.actual, 600) }))
      .filter((i: TeamStaleNote) => i.file && i.says)
      .slice(0, 15);
    const ids = new Set(rules.map((r) => r.id));
    const staleRules = (Array.isArray(out.staleRules) ? out.staleRules : []).filter((x: unknown) => typeof x === 'string' && ids.has(x));
    board.sweep = { at: Date.now(), items, staleRules: staleRules.length ? staleRules : undefined, costUsd: cost };
    if (items.length || staleRules.length) emitToast(`${board.name}: the weekly sweep found ${items.length + staleRules.length} stale ${items.length + staleRules.length === 1 ? 'note' : 'notes'}. See project settings.`);
  } catch (err: any) {
    board.sweep = { ...(board.sweep ?? { items: [] }), running: undefined, at: Date.now(), error: String(err?.message ?? err).slice(0, 300) };
  } finally {
    sweeping.delete(boardId);
    save();
    emitBoard(board);
  }
}

/** Run the sweep, start a task that fixes what it found, or clear the list. */
export async function sweepAction(boardId: string, action: 'run' | 'fix' | 'dismiss') {
  const board = getBoard(boardId);
  if (!board) throw new Error('Project not found');
  if (action === 'run') {
    void runSweep(boardId);
    return;
  }
  const s = board.sweep;
  if (!s?.items.length) throw new Error('Nothing to fix.');
  if (action === 'dismiss') {
    board.sweep = { ...s, items: [], staleRules: undefined, fixBranchId: undefined };
  } else {
    // A normal task. With Team mode on it starts with a brief, so you see the plan first.
    const prompt = `Update these notes so they match the code. Change only the notes, never the code. Where a note is a finished TODO, remove it.\n\n${s.items
      .map((i) => `- ${i.file} says ${i.says}. The code: ${i.actual}`)
      .join('\n')}`;
    const node = await startTurn(board.id, null, prompt, freeSpot(board.id));
    s.fixBranchId = node.branchId;
  }
  save();
  emitBoard(board);
}

/** Below everything else on the project's canvas. */
function freeSpot(boardId: string): Position {
  const ys = state.nodes.filter((n) => n.boardId === boardId).map((n) => n.position.y);
  return { x: 0, y: ys.length ? Math.max(...ys) + 400 : 0 };
}

/** Once a week, for Team mode projects you've used in the last two weeks. */
export function startSweeps() {
  const tick = async () => {
    const now = Date.now();
    for (const b of state.boards) {
      if (!b.team || sweeping.size) continue;
      if (b.sweep?.at && now - b.sweep.at < SWEEP_EVERY) continue;
      const used = state.nodes.some((n) => n.kind === 'turn' && n.boardId === b.id && (n.finishedAt ?? n.createdAt) > now - 14 * DAY);
      if (!used) continue;
      // Never swept: wait a week from when Team mode first ran here, so it doesn't fire the moment it's turned on.
      if (!b.sweep?.at) {
        const first = state.branches.filter((x) => x.boardId === b.id && x.team).map((x) => x.team!.startedAt);
        if (!first.length || now - Math.min(...first) < SWEEP_EVERY) continue;
      }
      await runSweep(b.id).catch(() => {});
    }
  };
  setTimeout(() => void tick(), 3 * 60_000).unref();
  setInterval(() => void tick(), 60 * 60_000).unref();
}

/** After a restart, nothing is sweeping. */
export function recoverSweeps() {
  for (const b of state.boards) if (b.sweep?.running) b.sweep.running = undefined;
}
