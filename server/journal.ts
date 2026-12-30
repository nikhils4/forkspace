import { createSdkMcpServer, tool, type HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { Board, Diagram, JournalEntry, NoteKind, ServerMsg, TurnNode } from '../shared/types.ts';
import { learnOn } from '../shared/types.ts';
import { HOME, getBranch, state } from './store.ts';

// Live notes and the journal. While it codes, an agent drops short notes in the chat: what it's
// doing and why, a concept it is using, a decision it made. They show in their own colour so you
// can follow along. Concepts and decisions are also kept here, dated, so what you learned while
// building stays findable later.

export const NOTE_TOOL = 'mcp__forkspace__note';
const FILE = path.join(HOME, 'journal.json');
const OLD_LESSONS = path.join(HOME, 'lessons.json');
const MAX = 20_000;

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
  } catch (err: any) {
    console.error(`  Could not save the journal (${err?.message ?? err}). It is tried again with the next note.`);
  }
}

/** Newest first. Filtered by project and by words in the title, text or files. */
export function journalOf(boardId?: string, q?: string): JournalEntry[] {
  const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return entries
    .filter((e) => !boardId || e.boardId === boardId)
    .filter((e) => {
      if (!words.length) return true;
      const hay = `${e.title}\n${e.text}\n${e.diagram?.remember ?? ''}\n${e.files.join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => b.at - a.at);
}

export function deleteEntry(id: string) {
  if (!entries.some((e) => e.id === id)) return;
  entries = entries.filter((e) => e.id !== id);
  persist();
  emit({ type: 'journalDeleted', id });
}

/** An entry from an export file, with only what an entry has. null when it isn't one. */
export function cleanEntry(e: any): JournalEntry | null {
  const id = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,40}$/.test(x);
  if (!e || !id(e.id) || !id(e.boardId) || !['concept', 'decision', 'lesson', 'diagram'].includes(e.kind) || typeof e.title !== 'string' || typeof e.text !== 'string') return null;
  const d = e.kind === 'diagram' && e.diagram && typeof e.diagram === 'object' && JSON.stringify(e.diagram).length < 100_000 ? (e.diagram as Diagram) : undefined;
  if (e.kind === 'diagram' && !d) return null;
  return {
    id: e.id,
    at: Number.isFinite(e.at) ? e.at : Date.now(),
    boardId: e.boardId,
    ...(id(e.nodeId) ? { nodeId: e.nodeId } : {}),
    kind: e.kind,
    title: e.title.slice(0, 200),
    text: e.text.slice(0, 100_000),
    files: Array.isArray(e.files) ? e.files.filter((f: unknown) => typeof f === 'string').map((f: string) => f.slice(0, 300)).slice(0, 12) : [],
    ...(d ? { diagram: d } : {}),
    ...(e.mark === 'got' || e.mark === 'lost' ? { mark: e.mark } : {}),
  };
}

/** Add entries from another Mac. Ones that are here already are left as they are. Says how many were new. */
export function importEntries(list: JournalEntry[]): number {
  const have = new Set(entries.map((e) => e.id));
  const fresh = list.filter((e) => !have.has(e.id) && have.add(e.id));
  if (!fresh.length) return 0;
  entries = [...entries, ...fresh].sort((a, b) => b.at - a.at).slice(0, MAX);
  persist();
  return fresh.length;
}

function keep(e: JournalEntry) {
  entries.push(e);
  if (entries.length > MAX) entries = entries.sort((a, b) => b.at - a.at).slice(0, MAX);
  persist();
  emit({ type: 'journal', entry: e });
}

/** You said you got a card, or asked for it another way: kept, and told to the next agents. */
export function markEntry(nodeId: string, title: string, mark: JournalEntry['mark']) {
  const e = entries.findLast((x) => x.nodeId === nodeId && x.kind === 'diagram' && x.title === title.slice(0, 120));
  if (!e) return;
  e.mark = mark;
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

/** Text cut to `max` characters at a word, with an ellipsis. */
export function fit(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const word = cut.lastIndexOf(' ');
  return (word > max * 0.6 ? cut.slice(0, word) : cut).trimEnd() + '…';
}
/** A text field of a diagram. The agent is told the limit, but a text that runs over is shortened
 * instead of refused: a refusal costs a whole new call for a few characters too many. */
const text = (max: number, min = 0) => (min ? z.string().min(min) : z.string()).overwrite((s) => fit(s, max)).meta({ maxLength: max });

const MARK = z.enum(['new', 'changed', 'removed', 'same']).optional().describe('new, changed or removed by this work; same (or left out) if untouched');
const ref = {
  file: text(300).optional().describe('File, relative to the project'),
  symbol: text(120).optional().describe('Function, component, class or type name in that file, exactly as written in the code'),
};

/** A diagram's fields, as the diagram tool takes them. The chat summary draws with the same shape. */
export const DIAGRAM_SHAPE = {
  kind: z.enum(['flow', 'model', 'files', 'request', 'sequence', 'states']),
  title: text(100, 1).describe('What this shows, in a few words, e.g. "Saving an order"'),
  remember: text(220, 1).describe('The one sentence they should still know next month: the idea, in everyday words, e.g. "Stock is held before payment, so two people can never buy the last one."'),
  how: z
    .array(z.object({ text: text(320, 1), ...ref }))
    .min(2)
    .max(6)
    .describe('Under the hood, in the order it happens: what each part really does, with the real names and values. Not a repeat of the labels in the picture.'),
  breaks: text(400).optional().describe('What would break this, or the trap for the next person who changes it. Concrete.'),
  // Sometimes sent as a list of one: the first is taken.
  check: z
    .preprocess((v) => (Array.isArray(v) ? v[0] : v), z.object({ q: text(240), a: text(400) }).optional())
    .describe('A question they can only answer if they followed: "what happens if...", never "what is the name of..."'),
  why: text(600, 1).describe('Why it is built this way, in one or two plain sentences'),
  instead: text(400).optional().describe('The real alternative you did not take, and why not'),
  steps: z.array(z.object({ label: text(120), ...ref, mark: MARK, note: text(200).optional(), via: text(120).optional(), else: z.object({ when: text(120), then: text(160) }).optional().describe('The way out when it stops here: when, and what happens then') })).max(12).optional(),
  entities: z
    .array(
      z.object({
        name: text(80),
        ...ref,
        mark: MARK,
        note: text(200).optional(),
        fields: z.array(z.object({ name: text(80), type: text(80).optional(), mark: MARK, note: text(160).optional() })).max(24),
        links: z.array(z.object({ to: text(80), label: text(80).optional() })).max(8).optional(),
      }),
    )
    .max(8)
    .optional(),
  files: z.array(z.object({ path: text(300), layer: z.enum(['screen', 'api', 'logic', 'data', 'shared', 'config', 'test']), mark: MARK, role: text(140).optional() })).max(14).optional(),
  links: z.array(z.object({ from: text(300), to: text(300), label: text(80).optional() })).max(20).optional(),
  request: z
    .object({
      method: text(10),
      path: text(200),
      ...ref,
      auth: text(200).optional().describe('How the caller proves who it is, if at all'),
      headers: z.array(z.object({ name: text(80), value: text(200).optional(), side: z.enum(['request', 'response']), why: text(200).optional() })).max(14).optional(),
      body: z.array(z.object({ name: text(80), type: text(80).optional(), mark: MARK, note: text(160).optional() })).max(20).optional(),
      responses: z.array(z.object({ status: z.number().int(), when: text(160), shape: text(300).optional() })).max(8).optional(),
    })
    .optional(),
  actors: z.array(text(40)).max(6).optional(),
  messages: z.array(z.object({ from: text(40), to: text(40), label: text(140), note: text(160).optional() })).max(16).optional(),
  states: z.array(z.object({ name: text(60), ...ref, mark: MARK, note: text(160).optional() })).max(10).optional(),
  moves: z.array(z.object({ from: text(60), to: text(60), when: text(140), mark: MARK })).max(18).optional(),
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
    case 'states':
      return (d.states?.length ?? 0) >= 2 && d.moves?.length ? '' : 'A states diagram needs `states` (two or more) and `moves` between them, each with `when`.';
    default:
      return 'Unknown kind.';
  }
}

/** The names on a card checked against the code, so a person never learns something that isn't there.
 * A part marked new or removed may not be in the file (yet, or any more). A path written from another
 * project (the Home agent, or an agent working in a sibling repo) is made full, so its link opens the
 * right file. `wrong`: what isn't in the code. */
export function checkRefs(d: Diagram, cwd: string): { d: Diagram; wrong: string[] } {
  const out = structuredClone(d);
  const refs: { file?: string; symbol?: string; mark?: string }[] = [...(out.steps ?? []), ...(out.entities ?? []), ...(out.states ?? []), ...(out.how ?? []), ...(out.request ? [out.request] : [])];
  const bad = new Set<string>();
  /** null: too big to read, a folder, or gone. */
  const read = (abs: string) => {
    try {
      const st = fs.statSync(abs);
      return st.isFile() && st.size <= 2_000_000 ? fs.readFileSync(abs, 'utf8') : null;
    } catch {
      return null;
    }
  };
  const isFile = (f: string) => {
    try {
      return fs.statSync(f).isFile();
    } catch {
      return false;
    }
  };
  const elsewhere = (file: string) => (path.isAbsolute(file) ? [] : state.boards.filter((b) => !b.home).flatMap((b) => [path.join(b.cwd, file), path.join(path.dirname(b.cwd), file)]).filter((f, i, all) => all.indexOf(f) === i && isFile(f)));
  const nameOf = (symbol?: string) => symbol?.replace(/[(<].*$/s, '').split(/[.#:\s/]+/).filter(Boolean).pop();
  /** The file as it should be linked, or undefined when it isn't anywhere. */
  const where = (file: string, name?: string): string | undefined => {
    try {
      fs.statSync(path.resolve(cwd, file));
      return file;
    } catch {}
    const found = elsewhere(file);
    // Two projects with the same path: the one with the name in it.
    return (name && found.find((f) => read(f)?.includes(name))) || found[0];
  };
  for (const r of refs) {
    if (!r.file || r.mark === 'new' || r.mark === 'removed') continue;
    const name = nameOf(r.symbol);
    const file = where(r.file, name);
    if (!file) {
      bad.add(`there is no file ${r.file}`);
      continue;
    }
    r.file = file;
    const text = read(path.resolve(cwd, file));
    if (text !== null && name && /^[\w$]+$/.test(name) && !text.includes(name)) bad.add(`"${name}" is not in ${file}`);
  }
  for (const f of out.files ?? []) {
    if (f.mark === 'new' || f.mark === 'removed') continue;
    const file = where(f.path);
    if (file) f.path = file;
    else bad.add(`there is no file ${f.path}`);
  }
  return { d: out, wrong: [...bad] };
}

const DIAGRAM = z.object(DIAGRAM_SHAPE);
/** A drawn card as the tool kept it (texts shortened, full paths), from what the agent sent: the chat
 * and the phones draw this, so their links open the same files as the journal's. */
export function repairDiagram(input: unknown, cwd: string): Diagram | null {
  const ok = DIAGRAM.safeParse(input);
  return ok.success ? checkRefs(ok.data as Diagram, cwd).d : null;
}

/** A diagram written without looking at the code (the chat summary): links to files or names that
 * aren't there are taken off, so the picture stays but never points at code that doesn't exist. */
export function unlinkWrongRefs(d: Diagram, cwd: string): Diagram {
  const ok = (file?: string, symbol?: string) => {
    if (!file) return true;
    try {
      const abs = path.resolve(cwd, file);
      if (fs.statSync(abs).size > 2_000_000) return true;
      const name = symbol?.replace(/[(<].*$/s, '').split(/[.#:\s/]+/).filter(Boolean).pop();
      return !name || !/^[\w$]+$/.test(name) || fs.readFileSync(abs, 'utf8').includes(name);
    } catch {
      return false;
    }
  };
  const fix = <T extends { file?: string; symbol?: string; mark?: string }>(r: T): T => (r.mark === 'new' || r.mark === 'removed' || ok(r.file, r.symbol) ? r : { ...r, file: undefined, symbol: undefined });
  return {
    ...d,
    steps: d.steps?.map(fix),
    entities: d.entities?.map(fix),
    states: d.states?.map(fix),
    how: d.how?.map(fix),
    request: d.request && fix(d.request),
  };
}

/** The diagram tool for an agent working on step `me`. Its description asks for small cards: Claude
 * Code refuses a big card as broken JSON before it reaches us (none of 21 under 2,000 characters, about
 * one in four over 3,500), and the agent only hears "could not be parsed", so it's told what to do then. */
export function diagramTool(me: TurnNode) {
  return tool(
    'diagram',
    `Show the person a learning card in the chat: one picture of how a piece of the code works, one sentence to remember, and the detail underneath. Kinds:
- flow: what calls what, in order, from a click or a request down to the data (steps, each with file + symbol; via = how it reaches the next, e.g. "POST /api/orders").
- model: tables or types with their fields and links (entities).
- files: the files involved by layer (screen, api, logic, data, shared, config, test) and what uses what (files + links).
- request: one HTTP call on the wire: method, path, auth, headers and why each is there (CORS, security, caching), body fields, responses.
- sequence: who talks to whom over time (actors + messages), for handshakes, webhooks, background jobs, sockets.
- states: what something can be (an order, a job, a screen) and what moves it from one to the next (states + moves).
Mark what this work adds or changes (mark: new/changed/removed). Always say why it is built this way; add instead when there was a real alternative. Keep it small: at most about 8 boxes, 3 or 4 how lines, about 2,000 characters in all. Long cards break on the way and never reach the person. Name real files and symbols so the person can click through to the code.
If this comes back "could not be parsed as JSON", the card was too long: send it once more at about half the length (fewer how lines and steps, shorter texts), never the same card again.`,
    DIAGRAM_SHAPE,
    async (a) => {
      const problem = diagramProblem(a as Diagram);
      if (problem) return { content: [{ type: 'text' as const, text: `Not drawn. ${problem}` }], isError: true };
      const { d, wrong } = checkRefs(a as Diagram, getBranch(me.branchId)?.cwd ?? process.cwd());
      if (wrong.length) return { content: [{ type: 'text' as const, text: `Not shown: ${wrong.join('; ')}. Look at the code and call this again with what is really there` }], isError: true };
      const files = [...new Set([...(d.steps ?? []).map((s) => s.file), ...(d.entities ?? []).map((e) => e.file), ...(d.states ?? []).map((e) => e.file), ...(d.how ?? []).map((h) => h.file), ...(d.files ?? []).map((f) => f.path), d.request?.file].filter((f): f is string => !!f))].slice(0, 12);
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

/** Told to a coding agent: teach while it works, with learning cards and short notes. */
export function liveNote(board: Board) {
  // Screenshots show in the chat whether or not Learn mode is on.
  const shots = `

# Screenshots show in the chat
Any image a tool returns to you (a browser screenshot, an image file you Read) appears in the person's chat at that point, so they see what you see. When you save a screenshot to a file with a script, Read the file once so it shows (and so you check it yourself).`;
  if (!learnOn(state, board)) return shots;
  return `${shots}

# Teach while you build
The person used to write all of this by hand. They want to understand the code you write as well as if they had: able to explain it to a colleague, fix it at night, and say why it is built this way. Agents that just finish the job cost them that. So whenever you work on code, teach as you go, in the chat, at the moment it matters.${board.home ? ' (Only for work on code. Errands and questions about other things need none of this.)' : ''}

${DIAGRAM_TOOL}: a learning card. One picture, one sentence to remember, and the detail underneath.
- Show one when you build or change how something works: a path through several functions, data that changes shape, an endpoint, something with states, parts that talk over time. Show it when that part works, not at the very end. A feature is two to four cards, one idea each. A change you could explain in one sentence needs none.
- Fixing a bug: show how it went wrong. Draw the path and say at which step it broke, and why, so they would recognise it next time.
- Asked how something works: answer with a card too, then keep the words short.
- Teach the idea, not the diff. What is going on underneath: what runs first, who holds the data, what happens when two come at once, when it fails, when it's slow. Not "added a function to file X".
- \`remember\` is the line they keep. Everyday words, one idea, true without the code in front of them.
- \`how\` is for the one who wants to really get it: the real order, names and values ("holds it for 35 minutes, Stripe's page lives 30"). Explain a term the first time you use it.
- \`breaks\` and \`check\` whenever there is a real trap or a real "what happens if". Never a quiz on names.
- Pick the picture that answers the question they would ask. In a flow, show the way out (\`else\`) where things can fail.
- Draw from code you have read. Real paths and names: they are checked against the files, and each one opens that code on a click.${board.home ? ' Write files in other projects as full paths.' : ''}

${NOTE_TOOL}: one to three plain sentences, between the cards.
- why: right before a real move, what you're about to do and why.
- concept: an idea worth knowing that the code uses (a pattern, a library feature), as you use it: what it is, and why here.
- decision: you picked between real options. What you picked and what you gave up.
- look: what someone will see or do differently.

${LEVEL[board.learn?.level ?? 'growing']} No filler, nothing twice, and don't repeat a card in your final message.`;
}

// ---- what they know already, and not forgetting to teach ----

const list = (xs: string[]) => xs.map((x) => `"${x}"`).join(', ');
/** What was explained before, so an agent builds on it, and what didn't land, so it tries again. */
function knownNote(board: Board): string {
  const mine = entries.filter((e) => e.kind !== 'lesson' && (e.kind === 'concept' || board.home || e.boardId === board.id)).sort((a, b) => b.at - a.at);
  const names = (f: (e: JournalEntry) => boolean, n: number) => [...new Set(mine.filter(f).map((e) => e.title))].slice(0, n);
  const lost = names((e) => e.mark === 'lost', 6);
  const got = names((e) => e.mark === 'got', 15);
  const seen = names((e) => !e.mark && e.kind !== 'decision', 15);
  return [
    got.length && `They said they understand: ${list(got)}. Don't explain these again; build on them by name.`,
    seen.length && `Already shown to them: ${list(seen)}. Don't show the same thing again unless it changed.`,
    lost.length && `These didn't land the first time: ${list(lost)}. If your work touches one, explain it a different way.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** In front of an agent's first message: what the person has been taught so far. */
export function taughtNote(node: TurnNode, board: Board): string {
  if (node.parentId || !learnOn(state, board)) return '';
  const known = knownNote(board);
  return known && `[Forkspace, for your learning cards: ${known}]\n\n`;
}

const CODE = /\.(tsx?|jsx?|mjs|cjs|py|go|rs|swift|kts?|java|rb|php|vue|svelte|astro|sql|prisma|graphql|sh|c|cc|cpp|h|hpp|m|cs|css|scss|html|exs?|dart|scala|lua|tf)$/i;
/** A command that writes files: a here-document, sed -i, a script that opens one to write, a patch. */
const WRITES = /\bsed\s+(-\w+\s+)*-i|\btee\b|\bgit apply\b|\bpatch\b|writeFile|write_text|open\([^)]*['"][wa]['"]|>\s*['"]?[\w./~-]+\.\w+/;
const lines = (s: unknown) => (typeof s === 'string' ? s.split('\n').length : 0);

/** Agents forget to teach once they're deep in the work. When a real amount of code has changed with
 * no card, say so, right after that edit. A card starts the count again; at most three times a step. */
export function learnHook(board: Board): HookCallbackMatcher {
  let files = new Set<string>();
  let size = 0;
  let told = 0;
  return {
    matcher: `Edit|Write|MultiEdit|Bash|${DIAGRAM_TOOL}`,
    hooks: [
      async (input: any) => {
        if (!learnOn(state, board)) return {};
        if (input.tool_name === DIAGRAM_TOOL) {
          if (!/Not (shown|drawn)/.test(JSON.stringify(input.tool_response ?? ''))) (files = new Set()), (size = 0);
          return {};
        }
        const i = input.tool_input ?? {};
        if (input.tool_name === 'Bash') {
          const cmd = String(i.command ?? '');
          const named = WRITES.test(cmd) ? [...new Set(cmd.match(/[\w./~-]+\.\w+/g) ?? [])].filter((f) => CODE.test(f)) : [];
          if (!named.length) return {};
          for (const f of named) files.add(path.basename(f));
        } else if (!CODE.test(String(i.file_path ?? ''))) return {};
        else files.add(path.basename(i.file_path));
        size += (input.tool_name === 'Bash' ? lines(i.command) : 0) + lines(i.content) + lines(i.new_string) + (Array.isArray(i.edits) ? i.edits.reduce((n: number, e: any) => n + lines(e?.new_string), 0) : 0);
        // A sub-agent has no card tool: its edits count, and the agent itself hears about them.
        if (input.agent_id || told >= 3 || (files.size < 2 && size < 40)) return {};
        told++;
        const n = files.size;
        files = new Set();
        size = 0;
        return {
          hookSpecificOutput: {
            hookEventName: 'PostToolUse' as const,
            additionalContext: `Forkspace: you've changed ${n === 1 ? 'a fair amount of code' : `${n} code files`} and the person hasn't been shown how it works yet. As soon as this part works, and before your final message, show a learning card (${DIAGRAM_TOOL}) of what is going on underneath. Skip it only if the change holds no idea worth knowing.`,
          },
        };
      },
    ],
  };
}
