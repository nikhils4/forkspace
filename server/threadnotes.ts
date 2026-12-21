import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { Branch, ConceptDoc, Diagram, NoteStats, ServerMsg, ThreadNote, TurnNode } from '../shared/types.ts';
import { NOTE_SHAPE } from '../shared/types.ts';
import { DIAGRAM_SHAPE, diagramProblem, unlinkWrongRefs } from './journal.ts';
import * as g from './git.ts';
import { getBoard, getBranch, save, state } from './store.ts';
import { ask, describe } from './tutor.ts';

// Each chat keeps one summary of its big ideas, written like a PRD (a product requirements document):
// the problem, what changes for the people using it, the key decisions and why, how it ended and what
// was learned, readable by anyone, with the technical details last: diagrams of how it is built, and
// the work in numbers counted from git. Small changes and small decisions stay out. It's written by the strongest model when you
// open it and new steps have finished since, never in the background, so you only pay for summaries
// you read. It's also written once when a chat is marked done, and kept in sync after each step once
// you keep it in Concepts. When the chat is deleted, a summary that was written moves to Concepts as
// it was. One never opened, of a chat never marked done, isn't written then: that would mean a
// strong-model run for every chat deleted, a whole project's worth at once.

/** The summary's current shape. Older ones are rewritten into it when opened. */
const SHAPE = NOTE_SHAPE;
/** At most this many diagrams in one summary. */
const MAX_DIAGRAMS = 3;
const MODEL = process.env.FORKSPACE_SUMMARY_MODEL || process.env.FORKSPACE_NOTES_MODEL || 'claude-fable-5-2';
/** When the first model can't write it (its limit is used up, or it's not on this account). */
const FALLBACK_MODEL = 'opus';

let emit: (m: ServerMsg) => void = () => {};
export const setNotesEmit = (fn: (m: ServerMsg) => void) => (emit = fn);
const pushBranch = (b: Branch) => emit({ type: 'branch', branch: b });
const pushConcepts = () => emit({ type: 'concepts', concepts: state.concepts ?? [] });

const DIAGRAM = z.object(DIAGRAM_SHAPE);
/** The diagram's JSON schema without length and count limits: those are checked after, and a diagram
 * that breaks them is dropped instead of failing the whole summary. */
const loose = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(loose);
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (!['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', '$schema'].includes(k)) out[k] = loose(x);
  return out;
};
const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'What this thread is about, in 3 to 8 plain words, like "Hold stock during checkout".' },
    markdown: { type: 'string', description: 'The whole note, in markdown, following the sections asked for. A line "[[diagram 1]]" places the first diagram there, and so on.' },
    diagrams: {
      type: 'array',
      description: `Up to ${MAX_DIAGRAMS} technical diagrams of the big ideas in this work, in the order they are placed. Empty when the chat changed nothing worth drawing.`,
      items: loose(z.toJSONSchema(DIAGRAM)),
    },
  },
  required: ['title', 'markdown', 'diagrams'],
};

const SYSTEM =
  'You write the summary of a chat between a developer and their coding agent, in the form of a PRD (a product requirements document) that a product manager, a designer, a support person and an engineer can all read. ' +
  'Everything before the technical section is in plain, everyday language: no jargon, no code, no file names. When a technical word is needed, say what it means in a few words. ' +
  'Write like a thoughtful senior engineer explaining the work to the whole team: clear, specific, honest about what is unfinished or uncertain. ' +
  'Write about the big ideas: what the work is for, how it is shaped, and what it means for the product and the people using it. Leave out small changes and small decisions (wording, spacing, colours, renames, tidying, one-line fixes) unless they change how the product behaves or how the code must be worked on from now on. ' +
  'Never leave out something important: a behaviour people will notice, a risk, a limit, a cost, a decision someone will ask about later, or anything a person must still do. ' +
  'Be exact: real names, numbers and outcomes. Only write what really happened.';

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

type Written = { title: string; markdown: string; diagrams?: unknown[] };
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
  const prevNote = force ? undefined : branch.note?.markdown ? branch.note : parentNote;
    const prev = prevNote?.markdown ? prevNote.markdown + (prevNote.diagrams?.length ? `\n\nIts diagrams so far, as JSON (keep, change or drop them):\n${clip(JSON.stringify(prevNote.diagrams), 12000)}` : '') : undefined;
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
      `\n\nWrite the whole summary in exactly this shape. Someone who wasn't in the chat, technical or not, should finish it knowing the big idea: what the problem was, what changed for the people using the product, how it is built, why it was done this way, how it ended and what to watch for. ` +
      `Go by weight, not by order: the ideas that matter most get the most room, and small things are left out (see the rules at the end).\n\n` +
      `# <the title: what this chat is about, 3 to 8 plain words>\n` +
      `**Now:** one line: where things stand right now.\n` +
      `**Next:** one line: the next thing to do. Leave this line out when nothing is left.\n` +
      `## In short\n` +
      `Two or three sentences anyone can follow: the big idea, what was done, and what it means now.\n` +
      `## The problem\n` +
      `What wasn't working or was missing, who it affected, and how it showed up for them. Why it mattered. Short paragraphs or bullets.\n` +
      `## What changes for people using it\n` +
      `Bullets, before and after, as someone using the product would notice it: what they see, do or no longer have to do. Name the screen or place in the product. Only changes people would notice.\n` +
      `## Key decisions\n` +
      `One bullet per decision that shapes the product or how it is built: "Chose X over Y, because Z." Include what was turned down and why, and who decided (the person or the agent). Skip small calls (names, wording, spacing, colours, small refactors).\n` +
      `## How it ended\n` +
      `What is done and works, how it was checked, what was left for later or undone, and what the person still has to do (commit, push, release, answer a question).\n` +
      (branched ? `## Branches\nOne bullet per branch: what it tried, and where it stands.\n` : '') +
      `## Learnings\n` +
      `Bullets: what this taught, about the product, the code or the way of working, worth remembering next time. Include what went wrong on the way and why.\n` +
      `## Open questions and risks\n` +
      `Bullets: questions not answered, risks, limits, costs, things not checked yet.\n` +
      `## Technical details\n` +
      `For engineers. Use these ### subsections, leaving out any with nothing in them:\n` +
      `### The picture\nOne or two sentences on the shape of the solution, then a line "[[diagram 1]]" (and "[[diagram 2]]", "[[diagram 3]]") where each diagram goes, with a sentence before each on what it shows.\n` +
      `### How it works\nThe real flow, in order, with the names that matter: what calls what, where data lives, what happens on failure.\n` +
      `### What changed in the code\nOne bullet per meaningful change: what it does and where, with the file in backticks (like \`server/notes.ts\`). Group small edits into one bullet, or leave them out.\n` +
      `### How it was checked\nTests, type checks, reviews and manual checks that ran, and their results. Say plainly what was not checked.\n` +
      `### Ideas to know\nOne bullet each: "Name: what it means here." Only ideas the chat really used.\n\n` +
      `Diagrams (the diagrams field): draw the big ideas technically, at most ${MAX_DIAGRAMS}, each the one picture an engineer would sketch on a whiteboard to explain this work. ` +
      `Pick the kind that fits: flow (what calls what, in order), sequence (who talks to whom over time: client, server, a service, a job), states (what something can be and what moves it), model (the data and its fields), files (which parts of the code by layer), request (one HTTP call). ` +
      `Mark what this work added or changed (mark: new or changed). Name real files and functions from the changes shown above, exactly as written. Keep each small: about 4 to 8 boxes. Every diagram needs title, remember, why and how. ` +
      `Draw none when the chat changed no code, or only small things; then leave out "The picture" too.\n\n` +
      `Rules: plain words before the technical section, and no file names there. Bullets are one or two sentences each. Leave out any section with nothing in it (never write "None"). ` +
      `Small things stay out everywhere: a change of wording, spacing, colour or name, tidying, a one-line fix, a decision nobody will ask about. A small change that people will notice, or that is a risk, stays in. ` +
      `Write about the work, not yourself: no "I". ` +
      (prev ? `Rewrite the summary so far into this shape even if it used another one. Keep everything still true and important, update what changed, remove what was undone or turned out small. The diagrams field replaces the old diagrams: send every diagram the summary should have. ` : '') +
      `Leave out anything that didn't happen. A question with no code change still counts: say what was learned.`;
    const res = await writeWith(prompt, branch.cwd);
    if (!res?.markdown) throw new Error('The summary could not be written.');
    const ids = [...new Set([...(force ? [] : had), ...fresh.map((t) => t.id)])].filter((id) => turns.some((t) => t.id === id));
    const diagrams = checkDiagrams(res.diagrams, branch.cwd);
    const stats = await statsOf(turns, branch);
    const note: ThreadNote = { title: res.title.trim() || 'Summary', markdown: placeDiagrams(res.markdown.trim(), diagrams.length), updatedAt: Date.now(), steps: ids.length, stepIds: ids, shape: SHAPE, diagrams, stats };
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

/** The diagrams the model sent that can be drawn, with links to code that isn't there taken off. */
function checkDiagrams(raw: unknown[] | undefined, cwd: string): Diagram[] {
  const out: Diagram[] = [];
  for (const d of raw ?? []) {
    const ok = DIAGRAM.safeParse(d);
    if (!ok.success) {
      console.warn(`[summary] a diagram was dropped: ${ok.error.issues[0]?.message ?? 'not valid'}`);
      continue;
    }
    const dg = ok.data as Diagram;
    if (diagramProblem(dg)) continue;
    out.push(unlinkWrongRefs(dg, cwd));
    if (out.length === MAX_DIAGRAMS) break;
  }
  return out;
}

/** Markers for diagrams that weren't sent come out; diagrams with no marker go under "Technical details". */
function placeDiagrams(md: string, count: number): string {
  const seen = new Set<number>();
  let out = md.replace(/^[ \t]*\[\[diagram (\d+)\]\][ \t]*$/gim, (_m, n: string) => {
    const i = Number(n);
    if (i < 1 || i > count || seen.has(i)) return '';
    seen.add(i);
    return `[[diagram ${i}]]`;
  });
  const missing = Array.from({ length: count }, (_, i) => i + 1).filter((i) => !seen.has(i));
  if (!missing.length) return out.replace(/\n{3,}/g, '\n\n');
  const lines = missing.map((i) => `[[diagram ${i}]]`).join('\n\n');
  const at = out.search(/^## Technical details\s*$/im);
  if (at < 0) return `${out}\n\n## Technical details\n\n### The picture\n\n${lines}`;
  const end = out.indexOf('\n', at);
  out = `${out.slice(0, end + 1)}\n${lines}\n${out.slice(end + 1)}`;
  return out.replace(/\n{3,}/g, '\n\n');
}

/** The work in numbers, from git: lines and files per step, and the time it took. */
async function statsOf(turns: TurnNode[], branch: Branch): Promise<NoteStats> {
  const files = new Set<string>();
  const steps: NoteStats['steps'] = [];
  for (const t of turns.slice(-60)) {
    const cwd = (getBranch(t.branchId) ?? branch).cwd;
    let added = 0;
    let removed = 0;
    let count = 0;
    if (t.baseCommit && t.commit) {
      const num = await g.git(cwd, 'diff', '--numstat', t.baseCommit, t.commit).catch(() => '');
      for (const line of num.split('\n')) {
        const [a, r, f] = line.split('\t');
        if (!f) continue;
        count++;
        files.add(f);
        added += Number(a) || 0;
        removed += Number(r) || 0;
      }
    }
    steps.push({ id: t.id, label: clip(t.title || t.prompt.replace(/\s+/g, ' ').trim(), 80), at: t.createdAt, added, removed, files: count, ...(t.status === 'error' ? { failed: true } : {}) });
  }
  const first = turns[0]?.createdAt ?? 0;
  const last = Math.max(0, ...turns.map((t) => t.finishedAt ?? t.createdAt));
  return {
    steps,
    files: files.size,
    added: steps.reduce((n, s) => n + s.added, 0),
    removed: steps.reduce((n, s) => n + s.removed, 0),
    spanMs: Math.max(0, last - first),
    workMs: turns.reduce((n, t) => n + Math.max(0, (t.finishedAt ?? t.createdAt) - t.createdAt), 0),
  };
}

function keepDoc(branch: Branch, boardName: string): ConceptDoc | null {
  const n = branch.note;
  if (!n?.markdown) return null;
  state.concepts ??= [];
  const had = state.concepts.find((c) => c.branchId === branch.id);
  const doc: ConceptDoc = { id: had?.id ?? nanoid(10), boardId: branch.boardId, boardName, branchId: branch.id, title: n.title, markdown: n.markdown, diagrams: n.diagrams, stats: n.stats, steps: n.steps, createdAt: had?.createdAt ?? Date.now(), at: Date.now() };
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
