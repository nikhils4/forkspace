import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { Board, JournalEntry, NoteKind, ServerMsg, TurnNode } from '../shared/types.ts';
import { HOME } from './store.ts';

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

/** The note tool on its own server, for agents that don't get the thread tools. */
export const noteServer = (me: TurnNode) => createSdkMcpServer({ name: 'forkspace', version: '1.0.0', tools: [noteTool(me)] });

const LEVEL: Record<string, string> = {
  new: 'They are new to programming: name each idea in everyday words and say what it is the first time.',
  growing: 'They code but may not know this codebase: explain project-specific ideas and anything uncommon; skip the basics.',
  expert: 'They are an experienced engineer: be brief and precise, the design and the trade-offs.',
};

/** Told to a coding agent: keep the person in the loop with live notes while it works. */
export function liveNote(board: Board) {
  if (board.home || board.learn?.on === false) return '';
  return `

# Keep the person in the loop
The person codes alongside you and wants to understand the work as it happens. Use ${NOTE_TOOL} at the moments that matter, not on every step:
- why: right before a real move (a new file, a rewrite, a change in approach), what you're about to do and why. Write it before the edit, not after.
- concept: when the code uses an idea worth knowing (a pattern, a library feature, a technique), as you use it. Name it in \`concept\`.
- decision: when you pick between real options. Say what you picked and what you gave up.
- look: when the change affects what someone sees or does, how it will look or behave.
${LEVEL[board.learn?.level ?? 'growing']} One to three plain sentences each, no filler. A small task needs one or two notes; a big one maybe six to ten. Don't repeat a note in your final message.`;
}
