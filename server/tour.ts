import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Tour, TourStop } from '../shared/types.ts';
import { threadPairOf } from './changes.ts';
import { fitDiff } from './explain.ts';
import { diff as gitDiff, showFile } from './git.ts';
import { world } from './runner.ts';
import { HOME, getBranch, getTurn } from './store.ts';
import { ask, askedText } from './tutor.ts';

// "Walk me through it": what a thread changed, as a guided tour of its code. A handful of stops in
// the order the code runs, each a few real lines with what they do and what to notice. One model
// call, made only when you ask, and kept for as long as the change stays the same. The lines shown
// are always read from the code itself, never written by the model.

const MODEL = process.env.FORKSPACE_TOUR_MODEL || 'sonnet';
const FILE = path.join(HOME, 'tours.json');
const KEEP = 60;
/** Lines on one stop at most: past that it is a file to read, not a stop. */
const SPAN = 40;

type Saved = Record<string, { at: number; data: Tour }>;
let saved: Saved = {};
try {
  saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}
const busy = new Map<string, Promise<Tour>>();

function remember(key: string, data: Tour) {
  saved[key] = { at: Date.now(), data };
  const keys = Object.keys(saved);
  if (keys.length > KEEP) for (const k of keys.sort((a, b) => saved[a].at - saved[b].at).slice(0, keys.length - KEEP)) delete saved[k];
  fs.promises.writeFile(FILE, JSON.stringify(saved)).catch(() => {});
}

const SYSTEM = `You are a senior developer giving a guided tour of code an AI agent just wrote, to the developer who owns the project. They want to really understand it, not just know which files changed. They will read one stop at a time, with the real lines on screen.

Plan the tour:
- Follow the code the way it runs: start where it begins (a button, a route, a command, a job, a test) and go step by step to where it ends (what is saved, sent or shown). When nothing "runs" (types, config), start from the data and follow where it is used.
- 3 to 12 stops. Fewer for small changes. Each stop is one idea, on 5 to 40 lines next to each other in one file. Pick the lines that carry the idea; leave out imports and boilerplate.
- Line numbers: use the numbers written in front of the lines in the diff ("41|" or "41+|"). Lines marked "+" are new or changed. A stop may include unchanged lines around them when they help.
- Tests, generated files, lockfiles and small renames don't get stops. List the files you leave out in skip, each with a reason of a few words.

Write each stop:
- say: 2 to 4 short sentences. What these lines do, how, and how they connect to the stop before. Name the real function, variable and value. Explain a technical term in a few words the first time.
- notice: one sentence pointing at one specific line or name and why it matters (a check, an edge case, a choice made). Empty when nothing stands out.
- check: for about every second stop, a "what happens if" question about these lines, with a short answer. Empty otherwise.
- Only say what the code shows. Never guess intent, never praise.

Plain words, short sentences, no dashes joining clauses, no filler.`;

const str = { type: 'string' } as const;
const SCHEMA = {
  type: 'object',
  properties: {
    title: { ...str, description: 'What the change does, 3 to 8 words.' },
    intro: { ...str, description: 'Two or three sentences: what the change does as a whole, and the path the tour follows.' },
    stops: {
      type: 'array',
      minItems: 1,
      maxItems: 12,
      items: {
        type: 'object',
        properties: {
          title: { ...str, description: 'This stop in 2 to 6 words, like "The button asks the server".' },
          file: { ...str, description: 'Path exactly as in the diff.' },
          from: { type: 'integer', description: 'First line, from the numbers in the diff.' },
          to: { type: 'integer', description: 'Last line, at most 40 lines after from.' },
          say: str,
          notice: str,
          check: { type: 'object', properties: { q: str, a: str }, required: ['q', 'a'] },
        },
        required: ['title', 'file', 'from', 'to', 'say', 'notice'],
      },
    },
    skip: { type: 'array', items: { type: 'object', properties: { file: str, why: str }, required: ['file', 'why'] } },
  },
  required: ['title', 'intro', 'stops', 'skip'],
};

/** Each diff line with the line number it has in the new file, so stops can point at real lines. */
export function numbered(diff: string): string {
  const out: string[] = [];
  let n = 0;
  for (const l of diff.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      n = Number(h[1]);
      out.push(l);
    } else if (/^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|Binary)/.test(l)) out.push(l);
    else if (l.startsWith('+')) out.push(`${n++}+| ${l.slice(1)}`);
    else if (l.startsWith('-')) out.push(`    -| ${l.slice(1)}`);
    else if (l.startsWith(' ')) out.push(`${n++}| ${l.slice(1)}`);
    else out.push(l);
  }
  return out.join('\n');
}

/** Per file: its path in the new tree, and which of its lines the change added or edited. */
export function addedLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let cur: Set<number> | null = null;
  let n = 0;
  for (const l of diff.split('\n')) {
    const f = /^\+\+\+ b\/(.+)$/.exec(l);
    if (f) {
      out.set(f[1], (cur = new Set()));
      continue;
    }
    if (/^\+\+\+ \/dev\/null/.test(l)) {
      cur = null;
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) n = Number(h[1]);
    else if (!cur || l.startsWith('---')) continue;
    else if (l.startsWith('+')) cur.add(n++);
    else if (l.startsWith(' ')) n++;
  }
  return out;
}

const GEN = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|Gemfile\.lock|composer\.lock|uv\.lock|Podfile\.lock)$|\.min\.(js|css)$|\.map$|\.snap$|(^|\/)(dist|build|vendor|node_modules|__snapshots__)\//;

/** What the person asked for, and what the agent said at the end: the tour's "why". */
function asked(nodeId: string, branchId: string) {
  const out: string[] = [];
  for (let p = getTurn(nodeId); p && p.branchId === branchId && out.length < 6; p = p.parentId ? getTurn(p.parentId) : undefined) {
    const said = [...p.events].reverse().find((e) => e.t === 'text' && !e.partial && e.text.trim());
    const qa = p.events.filter((e) => e.t === 'tool' && e.name === 'AskUserQuestion' && e.result).map((e: any) => askedText(e.input, e.result));
    out.unshift([`The person asked: ${p.prompt.slice(0, 1500)}`, ...qa.map((q) => q.slice(0, 1500)), said?.t === 'text' ? `The agent said at the end: ${said.text.slice(0, 1200)}` : ''].filter(Boolean).join('\n'));
  }
  return out.join('\n\n');
}

/** Turn what the model planned into stops with real lines, dropping any that don't point at code. */
export async function place(plan: any, dir: string, to: string, adds: Map<string, Set<number>>): Promise<TourStop[]> {
  const files = new Map<string, string[] | null>();
  const stops: TourStop[] = [];
  for (const s of Array.isArray(plan?.stops) ? plan.stops : []) {
    const file = String(s?.file ?? '').replace(/^[ab]\//, '');
    if (!adds.has(file)) continue;
    if (!files.has(file)) {
      const buf = await showFile(dir, to, file, 4 * 1024 * 1024);
      const text = buf && !buf.subarray(0, 8000).includes(0) ? buf.toString('utf8').split('\n') : null;
      // A last newline isn't a line.
      if (text && text.length > 1 && text[text.length - 1] === '') text.pop();
      files.set(file, text);
    }
    const lines = files.get(file);
    if (!lines?.length) continue;
    let from = Math.max(1, Math.min(Number(s.from) || 1, lines.length));
    let end = Math.max(from, Math.min(Number(s.to) || from, lines.length, from + SPAN - 1));
    // Trim blank lines at both ends.
    while (from < end && !lines[from - 1].trim()) from++;
    while (end > from && !lines[end - 1].trim()) end--;
    const mine = adds.get(file)!;
    const added: number[] = [];
    for (let n = from; n <= end; n++) if (mine.has(n)) added.push(n);
    stops.push({
      title: String(s.title ?? '').trim() || file.split('/').pop()!,
      file,
      from,
      to: end,
      code: lines.slice(from - 1, end).map((l) => (l.length > 400 ? l.slice(0, 400) + ' …' : l)),
      added,
      say: String(s.say ?? '').trim(),
      ...(String(s.notice ?? '').trim() ? { notice: String(s.notice).trim() } : {}),
      ...(s.check?.q && s.check?.a ? { check: { q: String(s.check.q), a: String(s.check.a) } } : {}),
    });
  }
  return stops;
}

/** A guided tour of everything this thread changed, up to this step. */
export async function tour(nodeId: string, fresh = false): Promise<Tour> {
  const turn = getTurn(nodeId);
  const branch = turn && getBranch(turn.branchId);
  if (!turn || !branch) throw new Error('Step not found');
  const pair = await threadPairOf(world, turn);
  const diff = pair ? await gitDiff(pair.dir, pair.pair[0], pair.pair[1]) : '';
  if (!pair || !diff.trim()) throw new Error('There are no changes to walk through.');
  const fit = fitDiff(numbered(diff), 110_000);
  const prompt = `Give a guided tour of everything this thread changed.\n\nWhat led to it:\n\n${asked(turn.id, turn.branchId)}\n\n${fit.left.length ? 'The diff' : 'The whole diff'}, with new-file line numbers:\n\`\`\`diff\n${fit.text}\n\`\`\``;
  const key = crypto.createHash('sha1').update(`${MODEL}\ntour\n${SYSTEM}\n${prompt}`).digest('hex');
  if (!fresh && saved[key]) return saved[key].data;
  const running = busy.get(key);
  if (running) return running;
  const job = (async () => {
    const plan = await ask<any>(prompt, SYSTEM, SCHEMA, branch.cwd, MODEL);
    if (!plan) throw new Error("Couldn't write the tour. Try again.");
    const adds = addedLines(diff);
    const stops = await place(plan, pair.dir, pair.pair[1], adds);
    if (!stops.length) throw new Error("Couldn't find the code for the tour. Try again.");
    const inTour = new Set(stops.map((s) => s.file));
    const why = new Map<string, string>();
    for (const s of Array.isArray(plan.skip) ? plan.skip : []) if (s?.file && s?.why) why.set(String(s.file).replace(/^[ab]\//, ''), String(s.why));
    const skipped = [...adds.keys()].filter((f) => !inTour.has(f)).map((f) => ({ file: f, why: why.get(f) ?? (GEN.test(f) ? 'Generated' : 'Not on the tour') }));
    // Deleted files have no "after" side: they are named too.
    for (const m of diff.matchAll(/^--- a\/(.+)\n\+\+\+ \/dev\/null$/gm)) skipped.push({ file: m[1], why: 'Deleted' });
    const data: Tour = { title: String(plan.title ?? '').trim(), intro: String(plan.intro ?? '').trim(), stops, skipped, ...(fit.left.length ? { left: fit.left } : {}) };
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
