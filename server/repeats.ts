// Repeating tasks: something an agent does every day at 9, or every two hours, by itself. They belong
// to Forkspace, not to a tab or a window: each run is the next step of the same chat, started here,
// whether or not anything is open. Forkspace has to be running and the Mac awake. A run missed
// meanwhile happens once when it's back, not once for each time missed.

import { tool } from '@anthropic-ai/claude-agent-sdk';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { cleanWhen, nextRun, standing, whenText } from '../shared/repeat.ts';
import type { Repeat, RepeatPatch, TurnNode } from '../shared/types.ts';
import { checkAttachments } from './attachments.ts';
import { emitBranch, emitToast, isRunning, startTurn, touch } from './runner.ts';
import { getBoard, getBranch, getTurn, save, saveNow, state, subtree } from './store.ts';

/** How often it looks for something due. */
const TICK = Number(process.env.FORKSPACE_REPEAT_TICK_MS) || 20_000;
/** Failing this many times in a row, over at least this long, turns it off. */
const FAILS = 3;
const FAIL_SPAN = Number(process.env.FORKSPACE_REPEAT_FAIL_MS ?? 3 * 3600_000);
/** Runs kept whole. Older ones keep what was said, not every command, or a year of runs would weigh everything down. */
const WHOLE_RUNS = 30;
const MAX_REPEATS = 100;

let tell: (list: Repeat[]) => void = () => {};
export const setRepeatsEmit = (fn: (list: Repeat[]) => void) => (tell = fn);
const list = () => (state.repeats ??= []);
const changed = () => {
  save();
  tell(list());
};

const rootOf = (n: TurnNode) => {
  let r = n;
  for (let p: TurnNode | undefined = n; p; p = p.parentId ? getTurn(p.parentId) : undefined) r = p;
  return r;
};
const short = (r: Repeat) => {
  const t = r.prompt.replace(/\s+/g, ' ').trim();
  return t.length > 50 ? `${t.slice(0, 49)}…` : t;
};

/** Why its chat can't take a run any more. undefined: it can, or it has none yet. */
function chatGone(r: Repeat): string | undefined {
  if (!r.rootId) return undefined;
  const root = getTurn(r.rootId);
  if (!root) return 'its chat was deleted';
  if (root.discarded) return 'its chat was discarded';
}

function turnOff(r: Repeat, why: string) {
  r.on = false;
  r.offWhy = why;
  r.nextAt = undefined;
  emitToast(`“${short(r)}” no longer repeats: ${why}.`, 'error');
  changed();
}

/** The step the next run follows: the newest on the line it was set up on. */
function headOf(r: Repeat): TurnNode | undefined {
  const root = r.rootId ? getTurn(r.rootId) : undefined;
  if (!root) return undefined;
  const steps = subtree(root.id).map(getTurn).filter((n): n is TurnNode => !!n);
  const on = steps.filter((n) => n.branchId === (r.branchId ?? root.branchId));
  return (on.length ? on : steps).reduce((a, b) => (b.createdAt >= a.createdAt ? b : a));
}

/** Something is still going on in its chat: working, waiting on you, or a team that hasn't finished. */
function busy(head: TurnNode): boolean {
  if (isRunning(head.id) || head.status === 'running' || head.status === 'waiting') return true;
  const team = getBranch(head.branchId)?.team?.stage;
  return !!team && !['done', 'stuck', 'stopped'].includes(team);
}

const starting = new Set<string>();

/** Run it once, now. Throws when it can't. */
async function fire(r: Repeat): Promise<TurnNode> {
  const board = getBoard(r.boardId);
  if (!board) throw new Error('Its project is gone.');
  const head = headOf(r);
  let fresh = !!r.fresh;
  if (head && !fresh && !head.sessionId) {
    // The last step failed before it began: go on from the session it came from.
    for (let p = head.parentId ? getTurn(head.parentId) : undefined; p && !head.sessionId; p = p.parentId ? getTurn(p.parentId) : undefined) head.sessionId = p.sessionId;
    fresh = !head.sessionId;
  }
  const wasClosed = !!head && !!getBranch(head.branchId)?.closed;
  const low = state.nodes.filter((n) => n.boardId === board.id).reduce((y, n) => Math.max(y, n.position.y), 0);
  const node = await startTurn(
    board.id,
    head?.id ?? null,
    r.prompt,
    head ? { x: head.position.x, y: head.position.y + 320 } : { x: 0, y: low + 400 },
    r.attachments ?? [],
    false,
    undefined,
    false,
    undefined,
    undefined,
    { id: r.id, ...(r.notify ? {} : { quiet: true }), ...(fresh ? { fresh: true } : {}) },
  );
  r.rootId = rootOf(node).id;
  r.branchId = node.branchId;
  r.last = { at: node.createdAt, nodeId: node.id, how: 'running' };
  // A tab you closed stays closed until there's something to tell you.
  const branch = getBranch(node.branchId);
  if (wasClosed && branch) {
    branch.closed = true;
    emitBranch(branch);
  }
  saveNow();
  tell(list());
  return node;
}

function failed(r: Repeat) {
  r.fails = (r.fails ?? 0) + 1;
  if (r.fails === 1) r.failingSince = Date.now();
  if (r.on && r.fails >= FAILS && Date.now() - (r.failingSince ?? Date.now()) >= FAIL_SPAN) turnOff(r, `it failed ${r.fails} times in a row`);
}

/** A run ended. Called before anyone is told, so a repeated failure can stay quiet. */
export function repeatEnded(node: TurnNode) {
  const r = node.repeat && list().find((x) => x.id === node.repeat!.id);
  if (!r || r.last?.nodeId !== node.id || r.last.how !== 'running') return;
  r.last.how = node.status === 'done' ? 'done' : node.status === 'error' ? 'failed' : 'stopped';
  if (r.last.how === 'failed') {
    failed(r);
    // Told once, and again when it turns off. Not every quarter of an hour in between.
    if (r.on && r.fails! > 1) node.repeat!.again = true;
  } else if (r.last.how === 'done') r.fails = r.failingSince = undefined;
  trim(r);
  changed();
}

/** Something to tell you: bring its tab back, and the chat if you had marked it done. */
export function surface(node: TurnNode) {
  const branch = getBranch(node.branchId);
  if (branch?.closed) {
    delete branch.closed;
    emitBranch(branch);
  }
  const root = rootOf(node);
  if (root.completed && !root.discarded) {
    root.completed = false;
    touch(root);
  }
}

/** You wrote to an agent you'd marked done or discarded: it's work again, so it's back in the sidebar
 * (and its tab), the same as pressing Reopen. */
export function takeBack(step: TurnNode) {
  rootOf(step).discarded = undefined;
  surface(step);
}

function trim(r: Repeat) {
  const runs = state.nodes.filter((n): n is TurnNode => n.kind === 'turn' && n.repeat?.id === r.id).sort((a, b) => b.createdAt - a.createdAt);
  for (const n of runs.slice(WHOLE_RUNS)) {
    const said = n.events.filter((e) => e.t !== 'tool' && e.t !== 'thinking');
    if (said.length === n.events.length) continue;
    n.events = said;
    touch(n);
  }
}

let lastTick = Date.now();
async function tick() {
  const now = Date.now();
  const slept = now - lastTick > TICK + 60_000;
  lastTick = now;
  // The Mac just woke: give the network a moment.
  if (slept) return;
  for (const r of [...list()]) {
    if (!r.on || !r.nextAt || starting.has(r.id)) continue;
    if (!getBoard(r.boardId)) {
      state.repeats = list().filter((x) => x.id !== r.id);
      changed();
      continue;
    }
    const gone = chatGone(r);
    if (gone) {
      turnOff(r, gone);
      continue;
    }
    if (r.nextAt > now) continue;
    const head = headOf(r);
    // Still at it, or waiting on you: one run follows when it's free. They never pile up.
    if (head && busy(head)) continue;
    starting.add(r.id);
    r.nextAt = nextRun(r.when, now, r.nextAt);
    try {
      await fire(r);
    } catch (err: any) {
      console.error(`  Repeating task ${r.id} could not start: ${err?.message ?? err}`);
      failed(r);
      if (r.on && r.fails === 1) emitToast(`“${short(r)}” could not run: ${err?.message ?? err}`, 'error');
      changed();
    } finally {
      starting.delete(r.id);
    }
  }
}

/** After a start, once what was cut off has been picked up. */
export function startRepeats() {
  // A run the restart ended for good (it wasn't carried on).
  for (const r of list()) {
    const n = r.last?.how === 'running' ? getTurn(r.last.nodeId) : undefined;
    if (r.last?.how === 'running' && !(n && isRunning(n.id))) r.last.how = 'stopped';
  }
  changed();
  lastTick = Date.now();
  setInterval(() => void tick().catch((err) => console.error('[forkspace] repeats', err)), TICK).unref();
}

/** The step that picks up a run cut off by a restart is that run. */
export function carriedRun(from: TurnNode, to: TurnNode) {
  const r = from.repeat && list().find((x) => x.id === from.repeat!.id);
  if (!r || r.last?.nodeId !== from.id) return;
  r.last = { at: r.last.at, nodeId: to.id, how: 'running' };
  changed();
}

export function saveRepeat(p: RepeatPatch): Repeat {
  if (!p || typeof p !== 'object') throw new Error('Nothing to save.');
  const old = p.id ? list().find((r) => r.id === p.id) : undefined;
  if (p.id && !old) throw new Error('That repeating task is gone.');
  const prompt = p.prompt === undefined && old ? old.prompt : String(p.prompt ?? '').trim();
  if (prompt.length > 20_000) throw new Error('That is too long (20,000 characters at most). Put the detail in a file and point to it.');
  if (!prompt) throw new Error('Say what it should do.');
  const when = p.when === undefined && old ? old.when : cleanWhen(p.when);
  if (!old && typeof p.notify !== 'boolean') throw new Error('Pick whether it tells you when a run finishes.');
  if (!old && list().length >= MAX_REPEATS) throw new Error('That is a lot of repeating tasks. Delete one first.');
  const files = p.attachments === undefined ? undefined : checkAttachments(p.attachments);
  let r = old;
  if (!r) {
    const at = p.rootId ? getTurn(p.rootId) : undefined;
    if (p.rootId && !at) throw new Error('That chat is gone.');
    const root = at && rootOf(at);
    const boardId = root?.boardId ?? p.boardId;
    if (!boardId || !getBoard(boardId)) throw new Error('Pick a project.');
    if (root?.discarded) throw new Error('That chat was discarded. Reopen it first.');
    const branch = p.branchId && subtree(root?.id ?? '').some((id) => getTurn(id)?.branchId === p.branchId) ? p.branchId : at?.branchId;
    r = { id: nanoid(8), boardId, ...(root ? { rootId: root.id, branchId: branch } : {}), prompt, when, notify: !!p.notify, on: true, createdAt: Date.now() };
    list().push(r);
  }
  const moved = !old || JSON.stringify(old.when) !== JSON.stringify(when);
  r.prompt = prompt;
  r.when = when;
  if (files) r.attachments = files.length ? files : undefined;
  if (typeof p.notify === 'boolean') r.notify = p.notify;
  if (typeof p.fresh === 'boolean') r.fresh = p.fresh || undefined;
  if (typeof p.on === 'boolean' && p.on !== r.on) {
    r.on = p.on;
    r.offWhy = undefined;
    r.fails = r.failingSince = undefined;
    r.nextAt = undefined;
    // Its chat is gone: the next run starts a new one.
    if (r.on && chatGone(r)) r.rootId = r.branchId = undefined;
  }
  if (!r.on) r.nextAt = undefined;
  else if (moved || !r.nextAt) r.nextAt = nextRun(when);
  saveNow();
  tell(list());
  return r;
}

export function deleteRepeat(id: string) {
  const r = list().find((x) => x.id === id);
  if (!r) return;
  state.repeats = list().filter((x) => x.id !== id);
  saveNow();
  tell(list());
}

export async function runRepeat(id: string): Promise<TurnNode> {
  const r = list().find((x) => x.id === id);
  if (!r) throw new Error('That repeating task is gone.');
  const gone = chatGone(r);
  if (gone) throw new Error(`It can't run: ${gone}. Turn it on again to start a new chat.`);
  const head = headOf(r);
  if (starting.has(id) || (head && busy(head))) throw new Error('Its chat is busy. Try again when it has finished.');
  starting.add(id);
  try {
    return await fire(r);
  } finally {
    starting.delete(id);
  }
}

/** What the agent is told with a run. The chat shows only your own words. */
export function repeatNote(node: TurnNode): string {
  const r = list().find((x) => x.id === node.repeat!.id);
  return `

[Forkspace started this by itself: it's a repeating task${r ? ` (${whenText(r.when).toLowerCase()})` : ''}. The person may not be watching.
- Do it now, once. Don't set up another schedule for it.
- If you need a yes for something, ask as you always would: it waits for them and they are told.
- End with the result in a sentence or two. If there was nothing to do, say so in one line.${node.repeat!.fresh ? "\n- You start without this chat's earlier messages. If you need an earlier run, read it with mcp__forkspace__read_line." : ''}]`;
}

// ---- the agent's own tools, so "do this every morning at 9" just works ----

export const LIST_REPEATS = 'mcp__forkspace__list_repeats';
const line = (r: Repeat) => `- [${r.id}] ${whenText(r.when)}. ${standing(r)}. ${r.notify ? 'Tells them when done' : 'Quiet when done'}. "${short(r)}"`;

export function repeatTools(me: TurnNode) {
  const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
  const fail = (s: string) => ({ content: [{ type: 'text' as const, text: s }], isError: true });
  return [
    tool(
      'repeat_task',
      'Set up a task that Forkspace runs by itself in this chat, every day at a time or with a gap between runs, even with no window open. Only when the person asked for it. If they did not say when, or whether to be told when a run finishes, ask them first. To change one, pass its id.',
      {
        id: z.string().optional().describe('Change this one (from list_repeats) instead of making a new one'),
        prompt: z.string().describe('What to do each time, written so it makes sense on its own'),
        at: z.string().optional().describe("Time of day on the person's clock, 24 hour, like 09:00. Use this or every_minutes"),
        days: z.array(z.number().int().min(0).max(6)).optional().describe('With at: which days, 0 is Sunday. Default: every day'),
        every_minutes: z.number().int().optional().describe('The gap between runs in minutes, 15 at least'),
        notify: z.boolean().describe('Tell the person when a run finishes. They are always told when a run needs them or fails'),
        remember: z.boolean().optional().describe("Each run remembers this chat and earlier runs (default true). false: each run starts clean, cheaper for frequent runs that don't need the past"),
      },
      async (a) => {
        if (me.repeat) return fail('This is a run of a repeating task. It cannot set up or change one; the person can.');
        if (!a.at && !a.every_minutes) return fail('Say when: at (a time of day) or every_minutes.');
        try {
          const r = saveRepeat({
            ...(a.id ? { id: a.id } : { rootId: me.id, branchId: me.branchId }),
            prompt: a.prompt,
            when: a.at ? { kind: 'daily', at: a.at, days: a.days?.length ? a.days : [0, 1, 2, 3, 4, 5, 6] } : { kind: 'every', minutes: a.every_minutes! },
            notify: a.notify,
            ...(a.remember === undefined ? {} : { fresh: !a.remember }),
          });
          return text(`Saved.\n${line(r)}\nIt runs while Forkspace is running and the Mac is awake; a missed run happens once when it's back. They can change or stop it under Repeats in the sidebar.`);
        } catch (e: any) {
          return fail(String(e?.message ?? e));
        }
      },
    ),
    tool('list_repeats', "List the person's repeating tasks in this project: when each runs, where it stands and its id.", {}, async () => {
      const mine = list().filter((r) => r.boardId === me.boardId);
      return text(mine.length ? mine.map(line).join('\n') : 'No repeating tasks in this project.');
    }),
    tool('stop_repeat', 'Turn off a repeating task in this project. It stays in the list, so the person can turn it on again.', { id: z.string() }, async (a) => {
      const r = list().find((x) => x.id === a.id && x.boardId === me.boardId);
      if (!r) return fail('No repeating task here has that id. Use list_repeats.');
      saveRepeat({ id: r.id, on: false });
      return text(`Off: "${short(r)}"`);
    }),
  ];
}
