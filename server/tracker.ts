// Each tab's task card in the to-do panel. After a step starts or finishes, Claude reads the tab's
// chat (every line of the thread) and suggests the tasks you asked for, and ticks off the ones the
// chat shows are finished. Suggestions wait for your yes. Anything you ticked, unticked or said no
// to stays as you left it.

import { nanoid } from 'nanoid';
import type { TrackTask, Tracker, TurnEvent, TurnNode } from '../shared/types.ts';
import { getBoard, getTurn, save, state } from './store.ts';
import { linesOf } from './threads.ts';
import { ask } from './tutor.ts';

const MODEL = process.env.FORKSPACE_TRACK_MODEL || 'haiku';
const MAX_TASKS = 60;

let touchFn: (n: TurnNode) => void = () => {};
export const setTrackTouch = (fn: (n: TurnNode) => void) => (touchFn = fn);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} …` : s);
/** A reason, tidy: no step refs (S3), one line, no trailing period. */
const why = (s: unknown) => clip(String(s ?? '').replace(/\(?\bS\d+\b\)?:?\s*/g, '').replace(/\s+/g, ' ').replace(/\.$/, '').trim(), 140) || undefined;
const turns = () => state.nodes.filter((n): n is TurnNode => n.kind === 'turn');

/** The thread's first step. */
export function rootOf(node: TurnNode): TurnNode {
  const byId = new Map(turns().map((t) => [t.id, t]));
  let cur = node;
  for (let p = cur.parentId ? byId.get(cur.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) cur = p;
  return cur;
}

/** Same task in other words? Compared without case, marks or small words. */
const STOP = new Set(['the', 'a', 'an', 'to', 'and', 'of', 'in', 'on', 'for', 'it', 'its', 'this', 'that', 'with', 'from', 'all', 'be', 'is']);
const wordsOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w));
export function sameTask(a: string, b: string) {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (!x.length || !y.length) return a.trim().toLowerCase() === b.trim().toLowerCase();
  if (x.join(' ') === y.join(' ')) return true;
  const sy = new Set(y);
  const shared = x.filter((w) => sy.has(w)).length;
  return shared / Math.max(x.length, y.length) >= 0.8;
}

const lastSaid = (t: TurnNode) => {
  for (let i = t.events.length - 1; i >= 0; i--) {
    const e = t.events[i];
    if (e.t === 'text' && e.text.trim()) return e.text.trim();
  }
  return '';
};

function didLine(t: TurnNode): string {
  const tools = t.events.filter((e): e is Extract<TurnEvent, { t: 'tool' }> => e.t === 'tool' && !e.sub);
  const edited = [...new Set(tools.filter((e) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(e.name)).map((e) => String((e.input as any)?.file_path ?? '').split('/').slice(-2).join('/')))].filter(Boolean);
  const ran = tools.filter((e) => e.name === 'Bash').map((e) => `${clip(String((e.input as any)?.command ?? ''), 80)}${e.isError ? ' (failed)' : ''}`);
  const out: string[] = [];
  if (edited.length) out.push(`Edited ${edited.slice(0, 15).join(', ')}${edited.length > 15 ? ` and ${edited.length - 15} more` : ''}`);
  if (ran.length) out.push(`Ran ${ran.slice(-8).join('; ')}`);
  return out.join('. ');
}

/** The agent's own checklist (TodoWrite), last version in this step. */
function checklist(t: TurnNode): string {
  const e = [...t.events].reverse().find((x): x is Extract<TurnEvent, { t: 'tool' }> => x.t === 'tool' && x.name === 'TodoWrite');
  const list = (e?.input as any)?.todos;
  if (!Array.isArray(list) || !list.length) return '';
  return list.map((x: any) => `[${x.status === 'completed' ? 'x' : x.status === 'in_progress' ? '~' : ' '}] ${clip(String(x.content ?? ''), 120)}`).join('; ');
}

const statusWord = (t: TurnNode) =>
  t.status === 'running' ? 'still working' : t.status === 'waiting' ? 'paused, waiting for the person' : t.status === 'done' ? 'finished' : t.status === 'stopped' ? 'stopped by the person' : 'failed';

/** The chat, for the model: every line, every step, with short refs (S1, S2…) for the steps. */
function chatText(root: TurnNode): { text: string; refs: Map<string, string> } {
  const lines = linesOf(root.id);
  const all = lines.flatMap((l) => l.steps).sort((a, b) => a.createdAt - b.createdAt);
  const refOf = new Map(all.map((t, i) => [t.id, `S${i + 1}`]));
  const refs = new Map(all.map((t, i) => [`S${i + 1}`, t.id]));
  const recent = new Set(all.slice(-10).map((t) => t.id));
  let budget = 60_000;
  const parts: string[] = [];
  for (const l of lines) {
    parts.push(`\n# ${l.main ? 'Main line' : `Branch "${l.name}"`}${l.from ? ` (split off after ${refOf.get(l.from.id)})` : ''}`);
    for (const t of l.steps) {
      const said = lastSaid(t);
      const who = t.teamRole ? ` (written by Forkspace's team mode, not by the person)` : '';
      const block = [
        `\n## ${refOf.get(t.id)}: ${statusWord(t)}`,
        `The person asked${who}: ${clip(t.prompt.trim(), recent.has(t.id) ? 2500 : 900)}`,
        didLine(t) && `What it did: ${didLine(t)}`,
        checklist(t) && `Its checklist: ${checklist(t)}`,
        said && `It said${t.status === 'running' ? ' so far' : ' at the end'}: ${clip(said, recent.has(t.id) ? 3500 : 700)}`,
        t.error && `Error: ${clip(t.error, 300)}`,
      ]
        .filter(Boolean)
        .join('\n');
      budget -= block.length;
      parts.push(budget > 0 ? block : `\n## ${refOf.get(t.id)}: ${statusWord(t)}\nThe person asked: ${clip(t.prompt.trim(), 200)}`);
    }
  }
  return { text: parts.join('\n'), refs };
}

const SCHEMA = {
  type: 'object',
  properties: {
    add: {
      type: 'array',
      description: 'Tasks the person asked for that are not on the list yet (in any state). Empty when none.',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The outcome, as a short instruction in the person’s own terms, 3 to 10 words. Leave out when (now, later, next) and step refs. No trailing period.' },
          asked: { type: 'string', description: 'The step ref where it was asked, like S3.' },
          done: { type: 'boolean', description: 'True only if a later step (or the same one) clearly finished it.' },
          doneIn: { type: 'string', description: 'When done: the step ref that finished it.' },
          why: { type: 'string', description: 'When done: what was done, in under 10 plain words, like "Added the close button to branch tabs". No step refs, no file paths unless they are the point.' },
        },
        required: ['text', 'asked', 'done'],
      },
    },
    done: {
      type: 'array',
      description: 'Open tasks on the list that the chat now shows are finished.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          doneIn: { type: 'string', description: 'The step ref that finished it.' },
          why: { type: 'string', description: 'What was done, in under 10 plain words, like "Added the close button to branch tabs". No step refs, no file paths unless they are the point.' },
        },
        required: ['id', 'doneIn', 'why'],
      },
    },
    drop: {
      type: 'array',
      description: 'Ids of suggestions (not yet approved) the person has since called off or replaced. Empty when none.',
      items: { type: 'string' },
    },
  },
  required: ['add', 'done', 'drop'],
};

const SYSTEM =
  'You keep a live task list for one chat between a person and a coding agent. You read the whole chat and the list, then say what to add and what is now finished. ' +
  'A task is a concrete outcome the person asked for: something to build, fix, change, find out or deliver. When one message asks for several distinct outcomes, each is its own task. ' +
  'Not tasks: the agent’s own working steps (reading files, running tests) unless the person asked for them; small talk; thanks; questions answered in one reply with no work behind them; anything only the agent suggested and the person never took up. ' +
  'Steps written by team mode are the agent’s own process, not the person’s asks. ' +
  'Never add a task already on the list in other words, including dismissed ones. Never split a task already on the list. ' +
  'A task is done only when the chat shows it finished: the work was made and the agent reported it done, or the person confirmed it. Not done if it was only planned, is still in progress, failed, was stopped, or is waiting on the person. If a later message says it is still broken, it is not done. ' +
  'Be exact. No extra tasks and none missing. Use the person’s own words and names.';

const busy = new Map<string, { again: boolean; force: boolean }>();
const timers = new Map<string, NodeJS.Timeout>();

const on = (root: TurnNode) => getBoard(root.boardId)?.track !== false;
const sig = (root: TurnNode) =>
  linesOf(root.id)
    .flatMap((l) => l.steps)
    .map((t) => `${t.id}:${t.status === 'running' || t.status === 'waiting' ? 'open' : t.status}`);

/** A step started or finished: read its tab's chat again in a moment. */
export function trackSoon(node: TurnNode, delay = 1500) {
  const root = rootOf(node);
  if (!on(root)) return;
  clearTimeout(timers.get(root.id));
  timers.set(
    root.id,
    setTimeout(() => {
      timers.delete(root.id);
      void track(root.id, false);
    }, delay),
  );
}

/** Read a tab's chat now. force: even if nothing changed since the last read. */
export async function track(rootId: string, force: boolean): Promise<void> {
  const r = busy.get(rootId);
  if (r) {
    r.again = true;
    r.force ||= force;
    return;
  }
  const run = { again: false, force: false };
  busy.set(rootId, run);
  try {
    await read(rootId, force);
  } finally {
    busy.delete(rootId);
    if (run.again) void track(rootId, run.force);
  }
}

async function read(rootId: string, force: boolean) {
  const root = getTurn(rootId);
  if (!root || root.parentId) return;
  const now = sig(root);
  const had = root.track;
  if (!force && had?.seen && had.seen.join() === now.join()) return;
  const board = getBoard(root.boardId);
  if (!board) return;
  root.track = { ...(had ?? { tasks: [] }), busy: true, error: undefined };
  touchFn(root);
  try {
    const { text, refs } = chatText(root);
    const listed = root.track.tasks.map((t) => `- [${t.id}] ${t.text} (${t.dismissed ? 'dismissed by the person' : t.done ? 'done' : t.approved ? 'open' : 'suggested, not yet approved'}${t.by === 'you' ? ', added by the person' : ''})`);
    const prompt =
      `The chat:\n${text}\n\n---\n\nThe task list now:\n${listed.length ? listed.join('\n') : '(empty)'}\n\n` +
      `Say which tasks to add, which open or suggested tasks the chat now shows are finished, and which suggestions the person called off. ` +
      `Only use step refs that appear above.`;
    const res = await ask<{ add: { text: string; asked: string; done: boolean; doneIn?: string; why?: string }[]; done: { id: string; doneIn: string; why: string }[]; drop: string[] }>(
      prompt,
      SYSTEM,
      SCHEMA,
      board.cwd,
      MODEL,
    );
    if (!res) throw new Error('Could not read the chat.');
    // Apply to the list as it is now: you may have changed it while this ran.
    const cur = getTurn(rootId);
    if (!cur) return;
    const tasks = [...(cur.track?.tasks ?? [])];
    const at = Date.now();
    for (const d of res.done ?? []) {
      const t = tasks.find((x) => x.id === d.id);
      if (!t || t.held || t.dismissed || t.done) continue;
      Object.assign(t, { done: true, why: why(d.why), stepId: refs.get(d.doneIn), doneAt: at });
    }
    for (const id of res.drop ?? []) {
      const t = tasks.find((x) => x.id === id);
      if (t && !t.approved && !t.held && t.by === 'claude') t.dismissed = true;
    }
    for (const a of res.add ?? []) {
      const text = String(a.text ?? '').replace(/\s+/g, ' ').replace(/\.$/, '').replace(/\s+(later|now|next)$/i, '').trim().slice(0, 200);
      if (!text || tasks.some((t) => sameTask(t.text, text)) || tasks.length >= MAX_TASKS) continue;
      const done = !!a.done && !!a.doneIn && refs.has(a.doneIn);
      tasks.push({ id: nanoid(8), text, by: 'claude', at: at + tasks.length, ...(done ? { done: true, why: why(a.why), stepId: refs.get(a.doneIn!), doneAt: at } : {}) });
    }
    cur.track = { tasks, at, seen: now };
  } catch (err) {
    const cur = getTurn(rootId);
    if (cur?.track) cur.track = { ...cur.track, error: clip(String((err as Error)?.message ?? err), 200) };
  } finally {
    const cur = getTurn(rootId);
    if (cur?.track) {
      cur.track.busy = false;
      touchFn(cur);
    }
    save();
  }
}

/** You changed a card: approve, dismiss, tick, add or remove. */
export function trackEdit(rootId: string, op: string, taskId?: string, text?: string) {
  const root = getTurn(rootId);
  if (!root || root.parentId) throw new Error('Tab not found');
  if (op === 'read') return void track(rootId, true);
  const tr: Tracker = root.track ?? { tasks: [] };
  let tasks = [...tr.tasks];
  const t = taskId ? tasks.find((x) => x.id === taskId) : undefined;
  const at = Date.now();
  switch (op) {
    case 'approve':
      if (t) Object.assign(t, { approved: true, dismissed: undefined });
      break;
    case 'approveAll':
      for (const x of tasks) if (!x.approved && !x.dismissed) x.approved = true;
      break;
    case 'dismiss':
      if (t) Object.assign(t, { dismissed: true, approved: undefined });
      break;
    case 'toggle':
      // Unticking keeps Claude's reason, so ticking again brings it back.
      if (t) Object.assign(t, { done: !t.done || undefined, doneAt: t.done ? undefined : at, why: t.done ? t.why : (t.why ?? 'You ticked it'), held: true, approved: true });
      break;
    case 'remove':
      // Claude's suggestions are kept as dismissed, so they aren't suggested again; yours just go.
      tasks = t?.by === 'claude' ? tasks.map((x) => (x === t ? { ...x, dismissed: true, approved: undefined } : x)) : tasks.filter((x) => x !== t);
      break;
    case 'clearDone':
      tasks = tasks.map((x) => (x.done && !x.dismissed ? { ...x, dismissed: true } : x));
      break;
    case 'add': {
      const v = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!v) return;
      tasks.push({ id: nanoid(8), text: v, by: 'you', approved: true, at });
      break;
    }
    default:
      throw new Error('Unknown change');
  }
  root.track = { ...tr, tasks };
  touchFn(root);
  save();
}

// A read cut short by a restart left its card saying "reading": it isn't.
for (const n of state.nodes) if (n.kind === 'turn' && n.track?.busy) n.track.busy = false;
