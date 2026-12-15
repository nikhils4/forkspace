import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { Board, Diagram, JournalEntry, NoteKind, ServerMsg, TurnNode } from '../shared/types.ts';
import { learnOn } from '../shared/types.ts';
import { HOME, state } from './store.ts';

// Live notes and the journal. While it codes, an agent drops short notes in the chat: what it's
// doing and why, a concept it is using, a decision it made. They show in their own colour so you
// can follow along. Concepts and decisions are also kept here, dated, so what you learned while
// building stays findable later.

export const NOTE_TOOL = 'mcp__forkspace__note';
const FILE = path.join(HOME, 'journal.json');
const OLD_LESSONS = path.join(HOME, 'lessons.json');
const MAX = 5000;

let emit: (m: ServerMsg) => void = () => {};
export const setJournalEmit = (fn: (m: ServerMsg) => void) => (emit = fn);

let entries: JournalEntry[] = load();

function load(): JournalEntry[] {
  if (fs.existsSync(FILE)) {
    try {
      return JSON.parse(fs.readFileSync(FILE, 'utf8')).entries ?? [];
    } catch {
      // Unreadable: keep it aside rather than write over it.
      try {
        fs.renameSync(FILE, `${FILE}.bad-${Date.now()}`);
      } catch {}
      return [];
    }
  }
  // First run: bring the old Learn lessons in as older entries. lessons.json is left in place.
  try {
    const old = JSON.parse(fs.readFileSync(OLD_LESSONS, 'utf8')).lessons ?? [];
    const moved: JournalEntry[] = old
      .filter((l: any) => l && typeof l.boardId === 'string' && typeof l.markdown === 'string')
      .map((l: any) => ({
        id: nanoid(10),
        at: Number(l.at) || Date.now(),
        boardId: l.boardId,
        nodeId: typeof l.nodeId === 'string' ? l.nodeId : undefined,
        kind: 'lesson' as const,
        title: String(l.title || l.question || 'Lesson').slice(0, 200),
        text: l.markdown,
        files: Array.isArray(l.files) ? l.files.filter((f: unknown) => typeof f === 'string') : [],
      }));
    if (moved.length) persist(moved);
    return moved;
  } catch {
    return [];
  }
}

function persist(list = entries) {
  try {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ entries: list }));
    fs.renameSync(tmp, FILE);
  } catch {}
}

/** Newest first. Filtered by project and by words in the title, text or files. */
export function journalOf(boardId?: string, q?: string): JournalEntry[] {
  const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return entries
    .filter((e) => !boardId || e.boardId === boardId)
    .filter((e) => {
      if (!words.length) return true;
      const hay = `${e.title}\n${e.text}\n${e.files.join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, 1000);
}

export function deleteEntry(id: string) {
  if (!entries.some((e) => e.id === id)) return;
  entries = entries.filter((e) => e.id !== id);
  persist();
  emit({ type: 'journalDeleted', id });
}

function keep(e: JournalEntry) {
  entries.push(e);
  if (entries.length > MAX) entries = entries.sort((a, b) => b.at - a.at).slice(0, MAX);
  persist();
  emit({ type: 'journal', entry: e });
}

const KINDS = ['why', 'concept', 'decision', 'look'] as const satisfies readonly NoteKind[];

/** The note tool for an agent working on step `me`. */
export function noteTool(me: TurnNode) {
  return tool(
    'note',
    'Show the person a short live note in the chat, in its own colour, while you work. kind: why (what you are about to do and why), concept (an idea or pattern you are using, named in `concept`), decision (a choice you made and what you traded off), look (how something will look or behave for the user). One to three plain sentences. Concepts and decisions are kept in their dated journal.',
    {
      kind: z.enum(KINDS),
      text: z.string().min(1).max(1200).describe('One to three plain sentences'),
      concept: z.string().max(80).optional().describe('The concept or decision in a few words, e.g. "Debouncing" or "Store dates as UTC"'),
      files: z.array(z.string()).max(8).optional().describe('Files this is about, relative to the project'),
    },
    async (a) => {
      if (a.kind === 'concept' || a.kind === 'decision')
        keep({
          id: nanoid(10),
          at: Date.now(),
          boardId: me.boardId,
          nodeId: me.id,
          kind: a.kind,
          title: (a.concept || a.text.split(/[.!?]\s/)[0]).slice(0, 120),
          text: a.text,
          files: a.files ?? [],
        });
      return { content: [{ type: 'text' as const, text: 'Shown.' }] };
    },
    // Loaded from the start, so the first note doesn't wait on a tool search.
    { alwaysLoad: true },
  );
}

export const DIAGRAM_TOOL = 'mcp__forkspace__diagram';

const MARK = z.enum(['new', 'changed', 'removed', 'same']).optional().describe('new, changed or removed by this work; same (or left out) if untouched');
const ref = {
  file: z.string().max(300).optional().describe('File, relative to the project'),
  symbol: z.string().max(120).optional().describe('Function, component, class or type name in that file, exactly as written in the code'),
};

/** What's missing for a diagram of this kind to draw, or '' if it can. */
export function diagramProblem(d: Diagram): string {
  switch (d.kind) {
    case 'flow':
      return (d.steps?.length ?? 0) >= 2 ? '' : 'A flow needs `steps`: at least two, in the order they run.';
    case 'model':
      return d.entities?.length ? '' : 'A model needs `entities`, each with its `fields`.';
    case 'files':
      return d.files?.length ? '' : 'A files diagram needs `files`, each with its `layer` (and `links` for what uses what).';
    case 'request':
      return d.request?.method && d.request.path ? '' : 'A request needs `request` with at least `method` and `path`.';
    case 'sequence':
      return (d.actors?.length ?? 0) >= 2 && d.messages?.length ? '' : 'A sequence needs `actors` (two or more) and `messages` between them, in order.';
  }
}

/** The diagram tool for an agent working on step `me`. */
export function diagramTool(me: TurnNode) {
  return tool(
    'diagram',
    `Draw a small live diagram in the chat so the person sees how the code fits together, at the moment you build it. Kinds:
- flow: what calls what, in order, from a click or a request down to the data (steps, each with file + symbol; via = how it reaches the next, e.g. "POST /api/orders").
- model: tables or types with their fields and links (entities).
- files: the files involved by layer (screen, api, logic, data, shared, config, test) and what uses what (files + links).
- request: one HTTP call on the wire: method, path, auth, headers and why each is there (CORS, security, caching), body fields, responses.
- sequence: who talks to whom over time (actors + messages), for handshakes, webhooks, background jobs, sockets.
Mark what this work adds or changes (mark: new/changed/removed). Always say why it is built this way; add instead when there was a real alternative. Keep it small: at most about 8 boxes. Name real files and symbols so the person can click through to the code.`,
    {
      kind: z.enum(['flow', 'model', 'files', 'request', 'sequence']),
      title: z.string().min(1).max(100).describe('What this shows, in a few words, e.g. "Saving an order"'),
      why: z.string().min(1).max(600).describe('Why it is built this way, in one or two plain sentences'),
      instead: z.string().max(400).optional().describe('The real alternative you did not take, and why not'),
      steps: z.array(z.object({ label: z.string().max(120), ...ref, mark: MARK, note: z.string().max(200).optional(), via: z.string().max(120).optional() })).max(12).optional(),
      entities: z
        .array(
          z.object({
            name: z.string().max(80),
            ...ref,
            mark: MARK,
            note: z.string().max(200).optional(),
            fields: z.array(z.object({ name: z.string().max(80), type: z.string().max(80).optional(), mark: MARK, note: z.string().max(160).optional() })).max(24),
            links: z.array(z.object({ to: z.string().max(80), label: z.string().max(80).optional() })).max(8).optional(),
          }),
        )
        .max(8)
        .optional(),
      files: z.array(z.object({ path: z.string().max(300), layer: z.enum(['screen', 'api', 'logic', 'data', 'shared', 'config', 'test']), mark: MARK, role: z.string().max(140).optional() })).max(14).optional(),
      links: z.array(z.object({ from: z.string().max(300), to: z.string().max(300), label: z.string().max(80).optional() })).max(20).optional(),
      request: z
        .object({
          method: z.string().max(10),
          path: z.string().max(200),
          ...ref,
          auth: z.string().max(200).optional().describe('How the caller proves who it is, if at all'),
          headers: z.array(z.object({ name: z.string().max(80), value: z.string().max(200).optional(), side: z.enum(['request', 'response']), why: z.string().max(200).optional() })).max(14).optional(),
          body: z.array(z.object({ name: z.string().max(80), type: z.string().max(80).optional(), mark: MARK, note: z.string().max(160).optional() })).max(20).optional(),
          responses: z.array(z.object({ status: z.number().int(), when: z.string().max(160), shape: z.string().max(300).optional() })).max(8).optional(),
        })
        .optional(),
      actors: z.array(z.string().max(40)).max(6).optional(),
      messages: z.array(z.object({ from: z.string().max(40), to: z.string().max(40), label: z.string().max(140), note: z.string().max(160).optional() })).max(16).optional(),
    },
    async (a) => {
      const d = a as Diagram;
      const problem = diagramProblem(d);
      if (problem) return { content: [{ type: 'text' as const, text: `Not drawn. ${problem}` }], isError: true };
      const files = [...new Set([...(d.steps ?? []).map((s) => s.file), ...(d.entities ?? []).map((e) => e.file), ...(d.files ?? []).map((f) => f.path), d.request?.file].filter((f): f is string => !!f))].slice(0, 12);
      keep({ id: nanoid(10), at: Date.now(), boardId: me.boardId, nodeId: me.id, kind: 'diagram', title: d.title.slice(0, 120), text: d.why, files, diagram: d });
      return { content: [{ type: 'text' as const, text: 'Drawn.' }] };
    },
    { alwaysLoad: true },
  );
}

/** The note tool on its own server, for agents that don't get the thread tools. */
export const noteServer = (me: TurnNode) => createSdkMcpServer({ name: 'forkspace', version: '1.0.0', tools: [noteTool(me), diagramTool(me)] });

const LEVEL: Record<string, string> = {
  new: 'They are new to programming: name each idea in everyday words and say what it is the first time.',
  growing: 'They code but may not know this codebase: explain project-specific ideas and anything uncommon; skip the basics.',
  expert: 'They are an experienced engineer: be brief and precise, the design and the trade-offs.',
};

/** Told to a coding agent: keep the person in the loop with live notes while it works. */
export function liveNote(board: Board) {
  if (board.home) return '';
  // Screenshots show in the chat whether or not Learn mode is on.
  const shots = `

# Screenshots show in the chat
Any image a tool returns to you (a browser screenshot, an image file you Read) appears in the person's chat at that point, so they see what you see. When you save a screenshot to a file with a script, Read the file once so it shows (and so you check it yourself).`;
  if (!learnOn(state, board)) return shots;
  return `${shots}

# Keep the person in the loop
The person codes alongside you and wants to understand the work as it happens. Use ${NOTE_TOOL} at the moments that matter, not on every step:
- why: right before a real move (a new file, a rewrite, a change in approach), what you're about to do and why. Write it before the edit, not after.
- concept: when the code uses an idea worth knowing (a pattern, a library feature, a technique), as you use it. Name it in \`concept\`.
- decision: when you pick between real options. Say what you picked and what you gave up.
- look: when the change affects what someone sees or does, how it will look or behave.
${LEVEL[board.learn?.level ?? 'growing']} One to three plain sentences each, no filler. A small task needs one or two notes; a big one maybe six to ten. Don't repeat a note in your final message.

The person used to write all of this by hand and wants to understand it as well as if they had: how the pieces connect, which function calls which, what the data looks like, what goes over the wire, and why it is built this way, well enough to answer anyone's question about it. So also draw with ${DIAGRAM_TOOL} when the shape of the code matters, right as you build that part:
- flow: you wire a path through several functions or files (a button to an endpoint to the database).
- model: you add or change a table, schema or important type.
- files: a change spans several files or layers; show which file does what and what uses what.
- request: you add or change an endpoint or an outgoing API call; show method, path, auth, the headers and why each is there (CORS, security, caching), body and responses.
- sequence: steps happen over time between parties (login, OAuth, webhooks, queues, sockets).
Draw from the code you actually wrote or read, with real file paths and symbol names, marking what is new or changed. One diagram per idea; a small fix needs none, a feature maybe two to four. Don't draw the same thing twice in a step.`;
}
