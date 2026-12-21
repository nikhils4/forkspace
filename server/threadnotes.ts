import { nanoid } from 'nanoid';
import type { Branch, ConceptDoc, ServerMsg, ThreadNote, TurnNode } from '../shared/types.ts';
import * as g from './git.ts';
import { getBoard, getBranch, save, state } from './store.ts';
import { ask, describe } from './tutor.ts';

// Each chat keeps one summary, written like a PRD (a product requirements document): the problem,
// what changes for the people using it, the decisions and why, how it ended and what was learned,
// readable by anyone, with the technical details last. It's written by the strongest model when you
// open it and new steps have finished since, never in the background, so you only pay for summaries
// you read. It's also written once when a chat is marked done, and kept in sync after each step once
// you keep it in Concepts. When the chat is deleted, a summary that was written moves to Concepts as
// it was. One never opened, of a chat never marked done, isn't written then: that would mean a
// strong-model run for every chat deleted, a whole project's worth at once.

/** The summary's current shape: 3 is the PRD. Older ones are rewritten into it when opened. */
const SHAPE = 3;
const MODEL = process.env.FORKSPACE_SUMMARY_MODEL || process.env.FORKSPACE_NOTES_MODEL || 'claude-fable-5-2';
/** When the first model can't write it (its limit is used up, or it's not on this account). */
const FALLBACK_MODEL = 'opus';

let emit: (m: ServerMsg) => void = () => {};
export const setNotesEmit = (fn: (m: ServerMsg) => void) => (emit = fn);
const pushBranch = (b: Branch) => emit({ type: 'branch', branch: b });
const pushConcepts = () => emit({ type: 'concepts', concepts: state.concepts ?? [] });

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'What this thread is about, in 3 to 8 plain words, like "Hold stock during checkout".' },
    markdown: { type: 'string', description: 'The whole note, in markdown, following the sections asked for.' },
  },
  required: ['title', 'markdown'],
};

const SYSTEM =
  'You write the summary of a chat between a developer and their coding agent, in the form of a PRD (a product requirements document) that a product manager, a designer, a support person and an engineer can all read. ' +
  'Everything before the technical section is in plain, everyday language: no jargon, no code, no file names. When a technical word is needed, say what it means in a few words. ' +
  'Write like a thoughtful senior engineer explaining the work to the whole team: clear, specific, honest about what is unfinished or uncertain. ' +
  'Be complete: every change, decision and open question belongs in it. Be exact: real names, numbers and outcomes. Only write what really happened.';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} …` : s);
const turnsOf = (branchId: string) =>
  state.nodes.filter((n): n is TurnNode => n.kind === 'turn' && n.branchId === branchId).sort((a, b) => a.createdAt - b.createdAt);
const isDone = (t: TurnNode) => t.status !== 'running' && t.status !== 'waiting';
const lastWords = (t: TurnNode) => {
  for (let i = t.events.length - 1; i >= 0; i--) {
    const e = t.events[i];
    if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  }
  return '';
};

const turnById = (id?: string | null) => (id ? state.nodes.find((n): n is TurnNode => n.kind === 'turn' && n.id === id) : undefined);

/** The thread a branch belongs to: its note lives on the branch of the thread's first card. */
export function threadBranchId(branchId: string): string {
  let t = turnsOf(branchId)[0];
  for (let p = turnById(t?.parentId); p; p = turnById(p.parentId)) t = p;
  return t?.branchId ?? branchId;
}

/** Every step in a thread, across all its branches, oldest first. */
export function threadTurns(rootBranchId: string): TurnNode[] {
  const root = turnsOf(rootBranchId).find((t) => !turnById(t.parentId));
  if (!root) return turnsOf(rootBranchId);
  const kids = new Map<string, TurnNode[]>();
  for (const n of state.nodes) if (n.kind === 'turn' && n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n as TurnNode]);
  const out: TurnNode[] = [];
  const walk = (t: TurnNode) => {
    out.push(t);
    for (const k of kids.get(t.id) ?? []) walk(k);
  };
  walk(root);
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** Steps before this branch started (a branch made from the middle of another thread). */
function earlier(first: TurnNode | undefined) {
  const out: TurnNode[] = [];
  const find = (id?: string | null) => (id ? state.nodes.find((n): n is TurnNode => n.kind === 'turn' && n.id === id) : undefined);
  let cur = find(first?.parentId);
  while (cur) {
    out.unshift(cur);
    cur = find(cur.parentId);
  }
  return out;
}

export async function stepDiff(cwd: string, t: TurnNode) {
  if (!t.baseCommit || !t.commit) return '';
  const stat = await g.git(cwd, 'diff', '--stat', t.baseCommit, t.commit).catch(() => '');
  const patch = await g.git(cwd, 'diff', '--no-color', '-U2', t.baseCommit, t.commit).catch(() => '');
  return stat ? `Files changed:\n${stat}\n\nThe change:\n${clip(patch, 9000)}` : '';
}

const running = new Map<string, { pending: boolean }>();

type Written = { title: string; markdown: string };
/** Fable first; Opus when Fable can't (its limit is used up, or it isn't on this account). A model you
 * chose with FORKSPACE_SUMMARY_MODEL is used as it is, with no fallback. */
async function writeWith(prompt: string, cwd: string): Promise<Written | null> {
  const chosen = !!(process.env.FORKSPACE_SUMMARY_MODEL || process.env.FORKSPACE_NOTES_MODEL);
  try {
    const res = await ask<Written>(prompt, SYSTEM, SCHEMA, cwd, MODEL);
    if (res?.markdown || chosen) return res;
    console.warn(`[summary] ${MODEL} wrote nothing; trying ${FALLBACK_MODEL}`);
  } catch (err) {
    // Only a model problem moves on to the other model; anything else (offline, cancelled) would fail there too.
    if (chosen || !/limit|model|not available|not found|overloaded|access/i.test((err as Error).message)) throw err;
    console.warn(`[summary] ${MODEL} failed (${(err as Error).message}); trying ${FALLBACK_MODEL}`);
  }
  return ask<Written>(prompt, SYSTEM, SCHEMA, cwd, FALLBACK_MODEL);
}

/** A step finished: a summary you kept in Concepts stays in sync, as Keep promises, and so does a done chat's. Others wait to be opened. */
export function noteAfterStep(node: TurnNode) {
  if (node.forPr || node.repeat || !getBoard(node.boardId)) return;
  const id = threadBranchId(node.branchId);
  const root = threadTurns(id)[0];
  // Kept in Concepts, or already marked done (a step that was still running when you closed it).
  if (state.concepts?.some((c) => c.branchId === id) || (root?.completed && !root.discarded)) void update(id, false);
}

/** A chat marked done: its summary is written once, so it's complete if the chat later goes to Concepts. */
export function noteWhenDone(root: TurnNode) {
  if (root.forPr || root.repeat || !getBoard(root.boardId)) return;
  void update(threadBranchId(root.branchId), false);
}

/** Bring a thread's note up to date now: 'sync' folds in what's missing, 'rewrite' starts over. */
export function refreshNote(branchId: string, mode: 'sync' | 'rewrite' = 'rewrite') {
  return update(threadBranchId(branchId), mode === 'rewrite');
}

async function update(branchId: string, force: boolean): Promise<void> {
  const r = running.get(branchId);
  if (r) {
    r.pending = true;
    return;
  }
  const run = { pending: false };
  running.set(branchId, run);
  try {
    await write(branchId, force);
  } finally {
    running.delete(branchId);
    if (run.pending) void update(branchId, false);
  }
}

async function write(branchId: string, force: boolean) {
  const branch = getBranch(branchId);
  const board = branch && getBoard(branch.boardId);
  if (!branch || !board) return;
  // A note from before the plain summary: start it over in the new shape.
  if (branch.note?.markdown && branch.note.shape !== SHAPE) force = true;
  const turns = threadTurns(branchId).filter(isDone);
  // Which steps are already in the note. Older notes only kept a count of this branch's steps.
  const had = branch.note?.stepIds ?? turnsOf(branchId).filter(isDone).slice(0, branch.note?.steps ?? 0).map((t) => t.id);
  const folded = new Set(force ? [] : had);
  const fresh = turns.filter((t) => !folded.has(t.id));
  if (!turns.length || (!fresh.length && !force)) return;

  const before = earlier(turnsOf(branchId)[0]);
  const parentNote = before.length ? state.branches.find((b) => b.id === before.at(-1)!.branchId)?.note : undefined;
  const prev = force ? undefined : (branch.note?.markdown || parentNote?.markdown);
  // Where each step sits: the main line, or a branch tried from an earlier step.
  const where = (t: TurnNode) => {
    if (t.branchId === branchId) return 'main line';
    const first = turnsOf(t.branchId)[0];
    const from = turnById(first?.parentId);
    return `branch "${clip(first?.prompt ?? '', 60)}"${from ? `, tried from the step "${clip(from.prompt, 60)}"` : ''}`;
  };
  const branched = turns.some((t) => t.branchId !== branchId);

  branch.note = { ...(branch.note ?? { title: '', markdown: '', updatedAt: 0, steps: 0 }), busy: true, error: undefined };
  pushBranch(branch);

  try {
    const steps: string[] = [];
    let budget = 120_000;
    for (const [i, t] of fresh.entries()) {
      const diff = await stepDiff((getBranch(t.branchId) ?? branch).cwd, t);
      const stepBranch = getBranch(t.branchId) ?? branch;
      const status = t.status === 'done' ? '' : ` (${t.status === 'error' ? 'failed' : t.status})`;
      const part = [`### Step${status} on the ${where(t)}: "${clip(t.prompt, 1200)}"`, `What the agent did:\n${clip(describe(t.events, stepBranch), 9000)}`, lastWords(t) && `What it said at the end:\n${clip(lastWords(t), 4000)}`, diff].filter(Boolean).join('\n\n');
      // Each step gets a fair share of what's left, so a long chat stays inside what the model can read.
      const share = Math.max(600, Math.floor(budget / (fresh.length - i)));
      const kept = clip(part, share);
      steps.push(kept);
      budget = Math.max(0, budget - kept.length);
    }
    const context = !prev && before.length ? `Earlier in this thread (before this branch started):\n${before.map((t) => `- Asked: "${clip(t.prompt, 300)}". Result: ${clip(lastWords(t), 400)}`).join('\n')}\n\n` : '';
    const prompt =
      (prev ? `The note so far:\n\n${prev}\n\n---\n\nFold in what happened since:\n\n` : `${context}Write the note for this thread from what happened:\n\n`) +
      steps.join('\n\n') +
      `\n\nWrite the whole summary as a PRD, in exactly this shape. Someone who wasn't in the chat, technical or not, should finish it knowing what the problem was, what changed for the people using the product, why it was done this way, how it ended and what to watch for.\n\n` +
      `# <the title: what this chat is about, 3 to 8 plain words>\n` +
      `**Now:** one line: where things stand right now.\n` +
      `**Next:** one line: the next thing to do. Leave this line out when nothing is left.\n` +
      `## In short\n` +
      `Two or three sentences anyone can follow: what was wrong or wanted, what was done, and what it means now.\n` +
      `## The problem\n` +
      `What wasn't working or was missing, who it affected, and how it showed up for them. Why it mattered. Short paragraphs or bullets.\n` +
      `## What changes for people using it\n` +
      `Bullets, before and after, as someone using the product would notice it: what they see, do or no longer have to do. Name the screen or place in the product.\n` +
      `## Decisions\n` +
      `One bullet per decision: "Chose X over Y, because Z." Include what was turned down and why, and who decided (the person or the agent). Every decision, big or small.\n` +
      `## How it ended\n` +
      `What is done and works, how it was checked, what was left for later or undone, and what the person still has to do (commit, push, release, answer a question).\n` +
      (branched ? `## Branches\nOne bullet per branch: what it tried, and where it stands.\n` : '') +
      `## Learnings\n` +
      `Bullets: what this taught, about the product, the code or the way of working, worth remembering next time. Include what went wrong on the way and why.\n` +
      `## Open questions and risks\n` +
      `Bullets: questions not answered, risks, things not checked yet.\n` +
      `## Technical details\n` +
      `For engineers. Use these ### subsections, leaving out any with nothing in them:\n` +
      `### What changed in the code\nOne bullet per change: what it does and where, with the file in backticks (like \`server/notes.ts\`).\n` +
      `### How it works\nThe real flow, in order, with the names that matter: what calls what, where data lives, what happens on failure.\n` +
      `### How it was checked\nTests, type checks, reviews and manual checks that ran, and their results. Say plainly what was not checked.\n` +
      `### Ideas to know\nOne bullet each: "Name: what it means here." Only ideas the chat really used.\n\n` +
      `Rules: plain words before the technical section, and no file names there. Bullets are one or two sentences each. Leave out any section with nothing in it (never write "None"). ` +
      `Write about the work, not yourself: no "I". ` +
      (prev ? `Rewrite the summary so far into this shape even if it used another one. Keep everything still true, update what changed, remove what was undone. ` : '') +
      `Leave out anything that didn't happen. A question with no code change still counts: say what was learned.`;
    const res = await writeWith(prompt, branch.cwd);
    if (!res?.markdown) throw new Error('The summary could not be written.');
    const ids = [...new Set([...(force ? [] : had), ...fresh.map((t) => t.id)])].filter((id) => turns.some((t) => t.id === id));
    const note: ThreadNote = { title: res.title.trim() || 'Summary', markdown: res.markdown.trim(), updatedAt: Date.now(), steps: ids.length, stepIds: ids, shape: SHAPE };
    const now = getBranch(branchId);
    if (!now) {
      // Deleted while writing: the note still goes to Concepts.
      keepDoc({ ...branch, note }, board.name);
      return;
    }
    now.note = note;
    // Already kept in Concepts: keep that copy current too.
    if (state.concepts?.some((c) => c.branchId === branchId)) keepDoc(now, board.name);
  } catch (err) {
    const now = getBranch(branchId);
    if (now?.note) now.note = { ...now.note, busy: false, error: (err as Error).message };
  } finally {
    const now = getBranch(branchId);
    if (now?.note) {
      now.note.busy = false;
      pushBranch(now);
    }
    save();
  }
}

function keepDoc(branch: Branch, boardName: string): ConceptDoc | null {
  const n = branch.note;
  if (!n?.markdown) return null;
  state.concepts ??= [];
  const had = state.concepts.find((c) => c.branchId === branch.id);
  const doc: ConceptDoc = { id: had?.id ?? nanoid(10), boardId: branch.boardId, boardName, branchId: branch.id, title: n.title, markdown: n.markdown, steps: n.steps, createdAt: had?.createdAt ?? Date.now(), at: Date.now() };
  state.concepts = [doc, ...state.concepts.filter((c) => c !== had)];
  save();
  pushConcepts();
  return doc;
}

/** Keep a thread's note in Concepts now (it stays in sync while the thread lives). */
export function keepNote(branchId: string) {
  const branch = getBranch(threadBranchId(branchId));
  if (!branch) throw new Error('Thread not found');
  if (!branch.note?.markdown) throw new Error('This thread has no notes yet.');
  return keepDoc(branch, getBoard(branch.boardId)?.name ?? '');
}

/** A thread is going away: its note, if one was written, moves to Concepts. */
export function archiveNote(branch: Branch) {
  keepDoc(branch, getBoard(branch.boardId)?.name ?? '');
}

export function deleteConcept(id: string) {
  state.concepts = (state.concepts ?? []).filter((c) => c.id !== id);
  save();
  pushConcepts();
}
