import { query } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import type { Board, Lesson, ServerMsg, TurnNode } from '../shared/types.ts';
import { describe } from './tutor.ts';
import { HOME, getBoard, getBranch } from './store.ts';

// The teacher: one per project. It reads the real code (never changes it) and explains, in plain
// words, the ideas behind it: how a part works here, what part of the business it serves, and how
// it connects to the rest. It writes a lesson after each step an agent finishes, and answers
// anything you ask about the codebase.

const MODEL = process.env.FORKSPACE_TEACHER_MODEL || 'sonnet';
const FILE = path.join(HOME, 'lessons.json');
const PER_BOARD = 200;

let emit: (m: ServerMsg) => void = () => {};
export const setTeacherEmit = (fn: (m: ServerMsg) => void) => (emit = fn);

let lessons: Lesson[] = (() => {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')).lessons ?? [];
  } catch {
    return [];
  }
})();
function persist() {
  try {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ lessons }));
    fs.renameSync(tmp, FILE);
  } catch {}
}
export const lessonsOf = (boardId: string) => lessons.filter((l) => l.boardId === boardId).sort((a, b) => b.at - a.at);
const publish = (boardId: string) => emit({ type: 'lessons', boardId, lessons: lessonsOf(boardId) });

export function deleteLesson(id: string) {
  const l = lessons.find((x) => x.id === id);
  if (!l) return;
  lessons = lessons.filter((x) => x.id !== id);
  persist();
  publish(l.boardId);
}

const LEVEL: Record<string, string> = {
  new: 'The person is new to programming. Explain every technical word the first time, use everyday comparisons, and keep each idea small.',
  growing: 'The person codes but does not know this codebase. Explain project-specific ideas and anything uncommon; skip the basics.',
  expert: 'The person is an experienced engineer. Be brief and precise: the design, the trade-offs, the surprising parts.',
};

const system = (board: Board) => `You are the teacher for the "${board.name}" codebase. The person runs coding agents on it and wants to understand it for real: the ideas behind it, how each part works here, what part of the business it serves, and how it connects to the rest.

Before you explain, explore: read the relevant files with Read, Grep and Glob. Start with CLAUDE.md, AGENTS.md or the README if they exist. Every claim about this code points to a file, as \`path/to/file.ts:42\`. Never guess at code you have not read, and never change anything.

${LEVEL[board.learn?.level ?? 'growing']}

Write in plain language: short sentences, one idea each, everyday words. No filler, no hype, no long dash-joined sentences.

The lesson's markdown has these parts, each short:
**In one line:** what it is and why it exists.
**How it works here:** 3 to 6 bullets that follow the real flow through the code, with file links.
**Why it matters:** the part of the business or the product it serves, and what would break for users without it.
**How it connects:** the other areas it depends on or feeds, by name, with a link each.
Keep the whole lesson under about 300 words.`;

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'The idea being taught, 2 to 7 words, like "How checkout totals are built". Empty string if there is nothing worth teaching.' },
    markdown: { type: 'string', description: 'The lesson, in the shape described.' },
    files: { type: 'array', items: { type: 'string' }, description: 'The 1 to 6 files most worth opening next, relative paths.' },
    next: { type: 'array', items: { type: 'string' }, description: '2 or 3 short questions the person might ask next, in their voice, like "Where do discounts come from?"' },
  },
  required: ['title', 'markdown', 'files', 'next'],
};

// One lesson at a time per project; a step that finishes meanwhile waits its turn (only the latest).
const busy = new Map<string, boolean>();
const waiting = new Map<string, () => Promise<void>>();
const status = (boardId: string, text: string | null) => emit({ type: 'teacher', boardId, text });

async function run(board: Board, prompt: string, cwd: string, base: Omit<Lesson, 'id' | 'at' | 'title' | 'markdown' | 'files' | 'next'>) {
  status(board.id, 'Reading the code…');
  const recent = lessonsOf(board.id)
    .slice(0, 12)
    .map((l) => `- ${l.title}`)
    .join('\n');
  const q = query({
    prompt: `${prompt}${recent ? `\n\nLessons already given (don't repeat them; build on them):\n${recent}` : ''}`,
    options: {
      model: MODEL,
      cwd,
      tools: ['Read', 'Grep', 'Glob'],
      allowedTools: ['Read', 'Grep', 'Glob'],
      settingSources: [],
      persistSession: false,
      maxTurns: 30,
      systemPrompt: system(board),
      outputFormat: { type: 'json_schema', schema: SCHEMA as Record<string, unknown> },
    },
  });
  let out: { title: string; markdown: string; files: string[]; next: string[] } | null = null;
  for await (const msg of q as AsyncIterable<any>) {
    if (msg.type === 'assistant')
      for (const b of msg.message?.content ?? []) {
        if (b.type !== 'tool_use') continue;
        const i = b.input ?? {};
        const what = i.file_path ? `Reading ${path.relative(cwd, String(i.file_path))}` : i.pattern ? `Looking for ${String(i.pattern).slice(0, 40)}` : 'Reading the code';
        status(board.id, `${what}…`);
      }
    if (msg.type === 'result') out = msg.subtype === 'success' ? (msg.structured_output ?? null) : null;
  }
  if (!out?.title?.trim() || !out.markdown?.trim()) return null;
  const lesson: Lesson = { ...base, id: nanoid(10), at: Date.now(), title: out.title.trim(), markdown: out.markdown.trim(), files: (out.files ?? []).slice(0, 6), next: (out.next ?? []).slice(0, 3) };
  lessons.push(lesson);
  const mine = lessonsOf(board.id);
  if (mine.length > PER_BOARD) {
    const drop = new Set(mine.slice(PER_BOARD).map((l) => l.id));
    lessons = lessons.filter((l) => !drop.has(l.id));
  }
  persist();
  publish(board.id);
  return lesson;
}

async function queued(boardId: string, job: () => Promise<void>) {
  if (busy.get(boardId)) return void waiting.set(boardId, job);
  busy.set(boardId, true);
  try {
    await job();
  } catch (e) {
    console.error('teacher:', e);
  } finally {
    busy.delete(boardId);
    status(boardId, null);
    const next = waiting.get(boardId);
    waiting.delete(boardId);
    if (next) void queued(boardId, next);
  }
}

/** You asked: answer it as a lesson. Resolves when the lesson is written. */
export function teach(boardId: string, question: string) {
  const board = getBoard(boardId);
  if (!board) throw new Error('Project not found');
  const q = question.trim().slice(0, 2000);
  if (!q) throw new Error('Ask something first');
  void queued(boardId, async () => {
    await run(board, `The person asks: "${q}"\n\nExplore the codebase and teach the answer.`, board.cwd, { boardId, kind: 'ask', question: q });
  });
  return { ok: true };
}

/** An agent finished a step: teach the ideas behind what it touched, if there's something worth knowing. */
export function lessonAfterStep(node: TurnNode) {
  const board = getBoard(node.boardId);
  // Home does chores, not a codebase: nothing to teach.
  if (!board || board.home || board.learn?.on === false || node.status !== 'done') return;
  const did = node.events.some((e) => e.t === 'tool' && ['Edit', 'Write', 'MultiEdit', 'Bash', 'Read', 'Grep'].includes(e.name));
  if (!did) return;
  const branch = getBranch(node.branchId);
  const cwd = branch?.cwd ?? board.cwd;
  void queued(board.id, async () => {
    await run(
      board,
      `An agent just finished this in the project.\n\nWhat the person asked: "${node.prompt.slice(0, 1500)}"\n\nWhat the agent did:\n${describe(node.events, branch).slice(0, 9000)}\n\n` +
        'Teach the one or two ideas about this codebase that this work touched and that are most worth knowing: the part of the system, how it works, why it matters, how it connects. ' +
        "Don't retell what the agent did step by step. If the work taught nothing about the codebase (a typo, a trivial answer), return an empty title.",
      cwd,
      { boardId: board.id, kind: 'step', nodeId: node.id, question: node.prompt.slice(0, 200) },
    );
  });
}
