import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Diagram, Explained, TurnNode } from '../shared/types.ts';
import { threadDiff } from './changes.ts';
import { DIAGRAM_TOOL, markEntry } from './journal.ts';
import { touch, world } from './runner.ts';
import { HOME, getBoard, getBranch, getTurn } from './store.ts';
import { ask, askedText, describe } from './tutor.ts';

// Explain, on a click: what a thread changed and why, what one file's change does, or where an
// agent has got to. One small model call with no tools, made only when you ask, and remembered
// for as long as what it explains stays the same (so opening it again costs nothing).

const MODEL = process.env.FORKSPACE_EXPLAIN_MODEL || 'sonnet';
const FILE = path.join(HOME, 'explains.json');
const KEEP = 150;

type Saved = Record<string, { at: number; data: Explained }>;
let saved: Saved = {};
try {
  saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}
const busy = new Map<string, Promise<Explained>>();

function remember(key: string, data: Explained) {
  saved[key] = { at: Date.now(), data };
  const keys = Object.keys(saved);
  if (keys.length > KEEP) for (const k of keys.sort((a, b) => saved[a].at - saved[b].at).slice(0, keys.length - KEEP)) delete saved[k];
  fs.promises.writeFile(FILE, JSON.stringify(saved)).catch(() => {});
}

const SYSTEM = `You explain the work of an AI coding agent to the developer who asked for it. They didn't watch it happen and want to understand it in under a minute.

How to write:
- Plain words and short sentences. Say what the software now does differently, then how the code does it. Explain a technical term in a few words the first time you use it.
- Be concrete: name the function, the file, the value. "Totals are now rounded once, in \`cartTotal\`", not "improved calculation logic".
- Only say what the material shows. If it doesn't show why something was done, say what it does and stop. Never guess at intent and never praise the work.
- Point out what deserves a careful look: anything that doesn't seem to belong to what was asked, deletes or weakens something (a check, a test, validation, error handling), touches sign-in, payments, data or config, or looks unfinished (TODO, commented-out code, debug output). If nothing does, return an empty list. Don't invent concerns.
- No dashes joining clauses, no filler.`;

const text = { type: 'string' } as const;
const SCHEMAS = {
  changes: {
    type: 'object',
    properties: {
      summary: { ...text, description: 'Two or three sentences: what these changes do, and why, for someone who has not read the code.' },
      parts: {
        type: 'array',
        maxItems: 6,
        description: 'The change split by purpose (not file by file), most important first.',
        items: {
          type: 'object',
          properties: {
            title: { ...text, description: 'What this part is for, 3 to 7 words.' },
            what: { ...text, description: 'One to three sentences: what changed and how it works.' },
            files: { type: 'array', items: text, description: 'Paths of the files in this part, exactly as they appear in the diff.' },
          },
          required: ['title', 'what', 'files'],
        },
      },
      look: {
        type: 'array',
        maxItems: 4,
        items: { type: 'object', properties: { file: { ...text, description: 'Path as in the diff.' }, note: { ...text, description: 'One sentence: what to check here and why.' } }, required: ['file', 'note'] },
      },
    },
    required: ['summary', 'parts', 'look'],
  },
  file: {
    type: 'object',
    properties: {
      summary: { ...text, description: 'One or two sentences: what changed in this file and what it is for.' },
      points: { type: 'array', maxItems: 5, items: text, description: 'The separate changes in this file, in the order they appear, one sentence each.' },
      look: { type: 'array', maxItems: 3, items: text, description: 'Things here worth a careful look, one sentence each.' },
    },
    required: ['summary', 'points', 'look'],
  },
  thread: {
    type: 'object',
    properties: {
      asked: { ...text, description: 'What the person asked for, in one sentence.' },
      done: { type: 'array', maxItems: 5, items: text, description: 'What the agent has done so far, in order, one sentence each. Results, not every command.' },
      now: { ...text, description: 'Where it stands right now: still working on what, finished with what result, stopped, or failed and why. One or two sentences.' },
      needs: { ...text, description: 'What it needs from the person next (a decision, an approval, something to check), or an empty string when nothing.' },
    },
    required: ['asked', 'done', 'now', 'needs'],
  },
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… (cut: ${(s.length - n).toLocaleString()} more characters)` : s);
/** The end of a long text: for where an agent stands now, the latest matters. */
const ending = (s: string, n: number) => (s.length > n ? `(${(s.length - n).toLocaleString()} earlier characters left out) …\n${s.slice(-n)}` : s);
const lastSaid = (n: TurnNode) => {
  for (let i = n.events.length - 1; i >= 0; i--) {
    const e = n.events[i];
    if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  }
  return '';
};

/** The thread's own steps up to this one, oldest first, back to where the thread began. */
function pathTo(turn: TurnNode) {
  const steps: TurnNode[] = [];
  for (let p: TurnNode | undefined = turn; p; p = p.parentId ? getTurn(p.parentId) : undefined) steps.unshift(p);
  return steps;
}

/** What was asked and what the agent said it did, step by step, kept short. */
function story(turn: TurnNode, own: boolean) {
  const steps = pathTo(turn).filter((s) => !own || s.branchId === turn.branchId);
  const shown = steps.slice(-8);
  const out: string[] = [];
  if (steps.length > shown.length) out.push(`(${steps.length - shown.length} earlier steps left out. The first message was: ${clip(steps[0].prompt, 600)})`);
  for (const s of shown) {
    const yours = [s.prompt, ...s.events.flatMap((e) => (e.t === 'you' ? [e.text] : []))].filter(Boolean);
    out.push(`The person wrote: ${clip(yours.join('\n'), 1500)}`);
    for (const e of s.events) if (e.t === 'tool' && e.name === 'AskUserQuestion' && e.result) out.push(clip(askedText(e.input, e.result), 2500));
    const said = lastSaid(s);
    if (said) out.push(`The agent finished with: ${clip(said, 1500)}`);
  }
  return out.join('\n\n');
}

/** What a paused agent waits for: its question, or the action it wants a yes for. */
function waitsFor(turn: TurnNode) {
  const p = turn.pending;
  if (!p) return 'waiting for the person';
  if (p.toolName === 'AskUserQuestion') return `waiting for the person to answer. ${askedText(p.input)}`;
  const what = p.input?.command ?? p.input?.file_path ?? p.input?.url ?? p.input?.description;
  return `waiting for the person to allow: ${p.toolName}${what ? ` (${clip(String(what), 600)})` : ''}`;
}

/** Files nobody reads line by line: a lockfile must not use up the room of the real change. */
const NOISE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|Gemfile\.lock|composer\.lock|poetry\.lock|uv\.lock|Podfile\.lock|go\.sum)$|(^|\/)(dist|build|vendor|node_modules|__snapshots__)\/|\.(min\.(js|css)|map|snap|svg)$/;

/**
 * The diff as it fits in `max` characters, whole files first. Short ones win the room, so as many
 * files as possible are read, lockfiles and generated files last. Says what didn't fit.
 */
export function fitDiff(diff: string, max: number): { text: string; left: { file: string; part?: boolean }[] } {
  if (diff.length <= max) return { text: diff, left: [] };
  const files = diff
    .split(/^(?=diff --git )/m)
    .filter((p) => p.startsWith('diff --git '))
    .map((text, i) => ({ text, i, file: /^\+\+\+ b\/(.+)$/m.exec(text)?.[1] ?? /^--- a\/(.+)$/m.exec(text)?.[1] ?? /^diff --git a\/.+ b\/(.+)$/m.exec(text)?.[1] ?? 'a file' }));
  const left: { file: string; part?: boolean }[] = [];
  const kept: typeof files = [];
  let room = max;
  for (const f of [...files].sort((a, b) => Number(NOISE.test(a.file)) - Number(NOISE.test(b.file)) || a.text.length - b.text.length)) {
    if (f.text.length <= room) kept.push(f);
    else if (room > 4000 && !NOISE.test(f.file)) {
      kept.push({ ...f, text: `${f.text.slice(0, room)}\n… (cut: the rest of this file is not shown)\n` });
      left.push({ file: f.file, part: true });
    } else {
      left.push({ file: f.file });
      continue;
    }
    room -= f.text.length;
  }
  kept.sort((a, b) => a.i - b.i);
  return { text: `${kept.map((f) => f.text).join('')}\n(Not shown here, too long: ${left.map((l) => (l.part ? `the end of ${l.file}` : l.file)).join(', ')}. Say nothing about what is in them.)`, left };
}

/** One file's part of a diff. */
function fileDiff(diff: string, file: string) {
  const parts = diff.split(/^(?=diff --git )/m);
  return parts.find((p) => p.startsWith(`diff --git a/${file} b/${file}\n`)) ?? parts.find((p) => new RegExp(`^(\\+\\+\\+ b|--- a)/${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').test(p)) ?? '';
}

async function build(turn: TurnNode, scope: 'changes' | 'file' | 'thread', file?: string): Promise<{ scope: keyof typeof SCHEMAS; prompt: string; left?: { file: string; part?: boolean }[]; cut?: boolean } | null> {
  if (scope === 'thread') {
    const branch = getBranch(turn.branchId);
    const steps = pathTo(turn).slice(-4);
    const state = turn.status === 'running' ? 'still working' : turn.status === 'waiting' ? waitsFor(turn) : turn.status === 'error' ? `failed: ${turn.error ?? ''}` : turn.status;
    const team = branch?.team ? `\nTeam mode stage: ${branch.team.stage}${branch.team.note ? ` (${branch.team.note})` : ''}` : '';
    return {
      scope,
      prompt: `Explain where this agent has got to.\n\n${story(turn, false)}\n\nThe latest steps in detail:\n\n${steps.map((s) => ending(describe(s.events.slice(-40), branch), 5000)).join('\n\n---\n\n')}\n\nThe latest step is: ${state}${team}`,
    };
  }
  const diff = await threadDiff(world, turn);
  if (!diff.trim()) return null;
  if (scope === 'file') {
    const part = file ? fileDiff(diff, file) : '';
    if (!part) return null;
    return { scope, cut: part.length > 60_000, prompt: `Explain the change to one file, ${file}. The thread changed other files too; they are explained on their own, so speak only about this file and never remark that the rest is missing.\n\nWhat led to it:\n\n${story(turn, true)}\n\nThe file's diff:\n\`\`\`diff\n${clip(part, 60_000)}\n\`\`\`` };
  }
  const fit = fitDiff(diff, 90_000);
  return { scope, left: fit.left, prompt: `Explain everything this thread changed.\n\nWhat led to it:\n\n${story(turn, true)}\n\n${fit.left.length ? 'The diff' : 'The whole diff'}:\n\`\`\`diff\n${fit.text}\n\`\`\`` };
}

/** Explain a thread's changes, one changed file, or where the thread stands. */
export async function explain(nodeId: string, scope: 'changes' | 'file' | 'thread', file?: string, fresh = false): Promise<Explained> {
  const turn = getTurn(nodeId);
  const branch = turn && getBranch(turn.branchId);
  if (!turn || !branch) throw new Error('Step not found');
  const made = await build(turn, scope, file);
  if (!made) throw new Error(scope === 'thread' ? 'Nothing to explain yet.' : 'There are no changes to explain.');
  const key = crypto.createHash('sha1').update(`${MODEL}\n${scope}\n${made.prompt}`).digest('hex');
  if (!fresh && saved[key]) return saved[key].data;
  const running = busy.get(key);
  if (running) return running;
  const job = (async () => {
    const out = await ask<Omit<Explained, 'scope'>>(made.prompt, SYSTEM, SCHEMAS[made.scope], branch.cwd, MODEL);
    if (!out) throw new Error("Couldn't write an explanation. Try again.");
    const data = { ...out, scope: made.scope, ...(made.left?.length ? { left: made.left } : {}), ...(made.cut ? { cut: true } : {}) } as Explained;
    remember(key, data);
    return data;
  })();
  busy.set(key, job);
  try {
    return await job;
  } finally {
    busy.delete(key);
  }
}

// ---- a learning card: got it, or explain it another way ----

const AGAIN = `A developer read a short explanation of how a piece of their own code works, and it didn't land. Explain the same thing another way.

- Walk through one concrete case from start to end, with made-up but realistic values: "Asha clicks Pay at 10:02. The server...". Follow the data.
- Plain words, short sentences. Explain every technical term in a few words the first time.
- Use only what the card and the code show. Where the card and the code disagree, trust the code.
- Don't repeat the card's sentences. No comparison with everyday objects unless it is exact.
- 90 to 160 words, as 3 to 6 short numbered steps, then one last line that says the idea in a new way. Markdown, no heading.`;

/** The code the card points at: some lines from each place it names. */
function cardCode(d: Diagram, cwd: string) {
  const refs = [...(d.how ?? []), ...(d.steps ?? []), ...(d.entities ?? []), ...(d.states ?? []), ...(d.request ? [d.request] : []), ...(d.files ?? []).map((f) => ({ file: f.path, symbol: undefined }))];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const { file, symbol } of refs) {
    const key = `${file} ${symbol ?? ''}`;
    if (!file || seen.has(key) || out.length >= 8) continue;
    seen.add(key);
    try {
      const abs = path.resolve(cwd, file);
      if (fs.statSync(abs).size > 2_000_000) continue;
      const text = fs.readFileSync(abs, 'utf8').split('\n');
      const name = symbol?.replace(/[(<].*$/s, '').split(/[.#:\s/]+/).filter(Boolean).pop();
      const at = name ? Math.max(0, text.findIndex((l) => l.includes(name))) : 0;
      out.push(`${file}${symbol ? ` (${symbol})` : ''}:\n${clip(text.slice(Math.max(0, at - 2), at + 50).join('\n'), 3500)}`);
    } catch {}
  }
  return out.join('\n\n---\n\n');
}

const againBusy = new Set<string>();
export async function learnCard(nodeId: string, eventId: string, what: 'got' | 'clear' | 'again') {
  const turn = getTurn(nodeId);
  const e = turn?.events.find((x) => x.t === 'tool' && x.id === eventId);
  if (!turn || !e || e.t !== 'tool' || e.name !== DIAGRAM_TOOL) throw new Error('That card is gone.');
  const d = e.input as Diagram;
  const put = (x: NonNullable<typeof e.learn>) => {
    e.learn = { ...e.learn, ...x };
    markEntry(nodeId, d.title, e.learn.mark);
    touch(turn);
  };
  if (what !== 'again') return put({ mark: what === 'got' ? 'got' : undefined });
  if (e.learn?.again) return put({ mark: 'lost' });
  if (againBusy.has(eventId)) throw new Error('Already writing it.');
  againBusy.add(eventId);
  try {
    const cwd = getBranch(turn.branchId)?.cwd ?? getBoard(turn.boardId)?.cwd ?? HOME;
    const out = await ask<{ text: string }>(`The card:\n${JSON.stringify(d, null, 1)}\n\nThe code it is about:\n\n${cardCode(d, cwd) || '(not readable now)'}`, AGAIN, { type: 'object', properties: { text }, required: ['text'] }, cwd, MODEL);
    if (!out?.text) throw new Error("Couldn't write another explanation. Try again.");
    put({ mark: 'lost', again: out.text });
  } finally {
    againBusy.delete(eventId);
  }
}
