import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import type { ServerMsg, TurnNode, Walkthrough } from '../shared/types.ts';
import { readOnly } from './codemap.ts';
import { HOME, getBoard, getBranch } from './store.ts';
import { stepDiff, threadBranchId, threadTurns } from './threadnotes.ts';
import { describe } from './tutor.ts';

// The deep walkthrough of a thread, made only when you ask for it. Claude reads the thread's work
// and the real code (read-only), then writes a guided tour: steps that each point at lines of code,
// told in plain words first and the technical detail after, the tables involved, one example
// followed end to end, where it sits in the whole app, a file-by-file reference, a glossary and
// answers to questions people are likely to ask. Saved to ~/.forkspace/walkthroughs.json, so it
// stays even after the thread is deleted.

const MODEL = process.env.FORKSPACE_WALK_MODEL || 'sonnet';
const FILE = path.join(HOME, 'walkthroughs.json');

let emit: (m: ServerMsg) => void = () => {};
export const setWalkEmit = (fn: (m: ServerMsg) => void) => (emit = fn);

let walks: Walkthrough[] = (() => {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')).walks ?? [];
  } catch {
    return [];
  }
})();
function persist() {
  try {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ walks }));
    fs.renameSync(tmp, FILE);
  } catch {}
}
export const allWalks = () => [...walks].sort((a, b) => b.at - a.at);
const publish = () => emit({ type: 'walks', walks: allWalks() });
const status = (branchId: string, text: string | null, error?: string) => emit({ type: 'walkStatus', branchId, text, error });

export function deleteWalk(id: string) {
  walks = walks.filter((w) => w.id !== id);
  persist();
  publish();
  return { ok: true };
}

const STR = { type: 'string' };
const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'What this work is, 3 to 8 plain words.' },
    summary: { type: 'string', description: '3 to 5 plain sentences: what was built or changed, why, and what it means for the people using the app.' },
    place: {
      type: 'string',
      description:
        'Markdown. Where this work sits in the whole app: the big parts of the app (in plain words), which of them this touches, what calls into it and what it calls, each with `path:line`. A small ASCII sketch of the path is welcome, like "Page → API route → service → table".',
    },
    flow: {
      type: 'string',
      description:
        'Markdown. One realistic example followed from start to end: what the person does, then each hop the data makes (which file, which function, which table), with the actual shape of the data at each hop as a short code block of example values (JSON or a table row). Numbered.',
    },
    logic: {
      type: 'string',
      description:
        'Markdown. The logic behind the implementation, so the developer can defend every detail. Sections: "### The rules" (every condition, check, limit and default in the code, each with why it exists and `path:line`), ' +
        '"### Why it is built this way" (each design choice, the options that were possible and why this one won, using what the thread decided), ' +
        '"### Edge cases" ("If …: …" for empty, missing, duplicate, very large, concurrent and wrong input), ' +
        '"### When things fail" (what happens on each error, what the user sees, what is retried or rolled back), ' +
        '"### Limits and open points" (what it does not do yet, known risks, what to watch). Plain words first, then the detail.',
    },
    steps: {
      type: 'array',
      minItems: 3,
      maxItems: 20,
      description: 'The guided tour, in the order things happen when the code runs (not the order the agent wrote it).',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'A few words, like "The request arrives".' },
          path: { type: 'string', description: 'File path relative to the project root. A real file you read.' },
          line: { type: 'number', description: 'First line of the code to look at, as it is in the file now.' },
          end: { type: 'number', description: 'Last line of the code to look at. Keep the range under about 40 lines.' },
          plain: { type: 'string', description: 'What happens here and why, in 2 to 4 everyday sentences someone non-technical would follow. No jargon. An everyday comparison when it helps.' },
          tech: {
            type: 'string',
            description:
              'Markdown, in full sentences (not terse notes). The technical detail: what the code does, in the order it runs; each function and variable by name with what it is for in plain words ("`folded`, the steps already in the note"); every if/else and early return in these lines, what triggers it and what happens then; why it is written this way; edge cases ("If …: …"). Explain each technical term in a few plain words the first time it appears, like "returns early (stops here and does nothing more)".',
          },
          data: { type: 'string', description: 'A short realistic example of the data at this point, as it really looks (JSON, a row, a request, a message), with believable values. Fill it in whenever data passes through this step. No code fences.' },
        },
        required: ['title', 'path', 'line', 'plain', 'tech'],
      },
    },
    tables: {
      type: 'array',
      maxItems: 12,
      description: 'Every database table, collection, model or stored file this work reads or writes. Empty if none.',
      items: {
        type: 'object',
        properties: {
          name: STR,
          path: { type: 'string', description: 'Where it is defined (schema, model or migration file).' },
          line: { type: 'number' },
          plain: { type: 'string', description: 'What it holds and why, in plain words.' },
          use: { type: 'string', description: 'How this work uses it: reads, writes, adds a column, and when.' },
          fields: {
            type: 'array',
            maxItems: 30,
            items: { type: 'object', properties: { name: STR, type: STR, note: { type: 'string', description: 'A few plain words on what it means.' } }, required: ['name'] },
          },
        },
        required: ['name', 'plain', 'fields'],
      },
    },
    files: {
      type: 'array',
      maxItems: 30,
      description: 'Every file that matters to this work, changed or not, in the order you would read them.',
      items: { type: 'object', properties: { path: STR, role: { type: 'string', description: 'What this file does for this work, one plain sentence, and what changed in it if anything.' } }, required: ['path', 'role'] },
    },
    terms: {
      type: 'array',
      maxItems: 20,
      description: 'Glossary: every technical word, library or project-specific name used above, explained in plain words.',
      items: { type: 'object', properties: { term: STR, plain: STR }, required: ['term', 'plain'] },
    },
    qa: {
      type: 'array',
      minItems: 6,
      maxItems: 15,
      description:
        'Questions a teammate, reviewer, manager or customer is likely to ask about this work, including hard ones: how it works, why this way and not another, what happens if it fails or gets bad input, what else it affects, performance, security, how it was tested and how to test it, what was left out. Each with a complete, clear answer the person can give, plain words first, pointing at code where useful.',
      items: { type: 'object', properties: { q: STR, a: STR }, required: ['q', 'a'] },
    },
  },
  required: ['title', 'summary', 'place', 'flow', 'logic', 'steps', 'tables', 'files', 'terms', 'qa'],
};

const SYSTEM =
  'You teach a developer the work done in one thread of their codebase, so completely that they can answer any question about it from anyone: every detail of the implementation and all the logic behind it. ' +
  'Rule one: plain language first. Short sentences, everyday words. Keep the technical terms, but explain each one in plain words the first time it appears. ' +
  'Simple does not mean shorter: do not skip steps or details. Write full sentences, not terse notes; never leave a name, symbol or abbreviation unexplained. ' +
  'Rule two: be exact. Read the code before you explain it. Real file paths, real line numbers as the files are now, real names, realistic example values. ' +
  'Never invent code, tables or fields you did not see. Refer to code as `path/to/file.ts:42` in backticks. You never change anything.';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} …` : s);
const isDone = (t: TurnNode) => t.status !== 'running' && t.status !== 'waiting';
const busy = new Set<string>();

export const walkOf = (branchId: string) => walks.find((w) => w.branchId === threadBranchId(branchId) || w.branchId === branchId);

/** Write the walkthrough for the thread this branch is in. Returns at once; progress and the result are pushed. */
export function buildWalk(anyBranchId: string) {
  const branchId = threadBranchId(anyBranchId);
  const branch = getBranch(branchId);
  const board = branch && getBoard(branch.boardId);
  if (!branch || !board) throw new Error('Thread not found');
  const turns = threadTurns(branchId).filter(isDone);
  if (!turns.length) throw new Error('Nothing to learn yet: let a step finish first.');
  if (busy.has(branchId)) return { ok: true, branchId };
  busy.add(branchId);
  void (async () => {
    status(branchId, 'Reading what the thread did…');
    try {
      const parts: string[] = [];
      let budget = 30_000;
      for (const t of turns) {
        const where = getBranch(t.branchId) ?? branch;
        const diff = await stepDiff(where.cwd, t);
        const part = [`### Step: "${clip(t.prompt, 1200)}"`, `What the agent did:\n${clip(describe(t.events, where), 7000)}`, diff].filter(Boolean).join('\n\n');
        parts.push(clip(part, Math.max(2500, budget)));
        budget -= part.length;
      }
      const note = branch.note?.markdown ? `The thread's notes so far:\n\n${clip(branch.note.markdown, 6000)}\n\n---\n\n` : '';
      const prompt =
        `${note}What happened in this thread:\n\n${parts.join('\n\n')}\n\n---\n\n` +
        `Now read the code this work touches and around it: the files changed, what calls them, what they call, the data models and schema. ` +
        `Then write the walkthrough. The developer will read it with the code open beside each step, so every step needs a real path and line range as the file is now. ` +
        `Order the steps the way the code runs for one real use, from the person's action to the stored result and back. ` +
        `Cover how the whole thing works, not only the lines that changed, and say in the step when a part is new or changed by this thread.\n\n` +
        `How to write the technical detail. It is read by someone who will be asked about this code and must explain it themselves, so spell out the logic.\n` +
        `Too terse: "\`applyDiscount\` maps lines, clamps at 0, returns early on empty cart."\n` +
        `Right: "\`applyDiscount\` works out the price after a discount. If the cart is empty it returns early (stops and gives back 0) because there is nothing to discount. ` +
        `Otherwise it goes through each line of the cart (\`items.map\`) and takes the discount off that line's price. A line's price never goes below 0 (\`Math.max(0, …)\`), so a big coupon can't make the shop owe the customer money."`;
      const res = await readOnly<Omit<Walkthrough, 'id' | 'boardId' | 'boardName' | 'branchId' | 'stepIds' | 'createdAt' | 'at'>>(
        prompt,
        SYSTEM,
        SCHEMA,
        branch.cwd,
        (text) => status(branchId, `${text}…`),
        70,
        MODEL,
      );
      const had = walks.find((w) => w.branchId === branchId);
      const walk: Walkthrough = {
        id: had?.id ?? nanoid(10),
        boardId: board.id,
        boardName: board.name,
        branchId,
        title: res.title?.trim() || branch.note?.title || 'Walkthrough',
        summary: res.summary ?? '',
        place: res.place ?? '',
        flow: res.flow ?? '',
        logic: res.logic ?? '',
        steps: (res.steps ?? []).filter((s) => s.path && s.line > 0).map((s) => ({ ...s, path: s.path.replace(/^\.?\//, ''), end: s.end && s.end >= s.line ? s.end : undefined })),
        tables: res.tables ?? [],
        files: res.files ?? [],
        terms: res.terms ?? [],
        qa: res.qa ?? [],
        stepIds: turns.map((t) => t.id),
        createdAt: had?.createdAt ?? Date.now(),
        at: Date.now(),
      };
      walks = [walk, ...walks.filter((w) => w !== had)];
      persist();
      publish();
      status(branchId, null);
    } catch (err) {
      status(branchId, null, (err as Error).message || 'Could not write the walkthrough.');
    } finally {
      busy.delete(branchId);
    }
  })();
  return { ok: true, branchId };
}
