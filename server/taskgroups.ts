import os from 'node:os';
import type { TurnNode } from '../shared/types.ts';
import { emitNode } from './runner.ts';
import { save, state } from './store.ts';
import { ask } from './tutor.ts';

// The sidebar's Active list, grouped by the piece of work each agent is on rather than its state:
// the iOS and Android halves of one feature sit together, so do the agents on one bug. One small
// Haiku call names the groups, only when the set of open agents or their names change. An agent
// with nothing related stays on its own. Names already given are offered again, so groups stay put.

/** How often the list is looked at. Nothing is asked unless it changed. */
const EVERY_MS = Number(process.env.FORKSPACE_TASK_GROUPS_MS) || 45_000;
/** Fewer open agents than this: no groups, there's nothing to sort. */
const FEWEST = 3;
/** The most agents sent in one call. */
const MOST = 40;

export interface Agent {
  id: string;
  project: string;
  title: string;
  ask: string;
  task?: string;
}

/** Open agents: a thread's first step, not finished, not thrown away, not put away under its project. */
export function openAgents(): Agent[] {
  const boards = new Map(state.boards.map((b) => [b.id, b]));
  return state.nodes
    .filter((n): n is TurnNode => n.kind === 'turn' && !n.parentId && !!n.boardId && !n.completed && !n.discarded && n.shelf?.to !== 'idle')
    .filter((n) => boards.has(n.boardId))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MOST)
    .map((n) => ({ id: n.id, project: boards.get(n.boardId)!.home ? 'Home' : boards.get(n.boardId)!.name, title: n.title ?? '', ask: n.prompt.replace(/\s+/g, ' ').slice(0, 300), task: n.task }));
}

/** What the grouping depends on. Same key, same groups: nothing is asked. */
export const keyOf = (agents: Agent[]) =>
  agents
    .map((a) => `${a.id}:${a.title}`)
    .sort()
    .join('|');

/** The model's answer, made safe: known ids only, each in one group, groups of two or more, short names. */
export function tidyGroups(agents: Agent[], groups: { name: string; ids: string[] }[] | undefined): Map<string, string> {
  const known = new Set(agents.map((a) => a.id));
  const out = new Map<string, string>();
  for (const g of groups ?? []) {
    const name = String(g?.name ?? '').replace(/^["'\s]+|["'.\s]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const ids = [...new Set((g?.ids ?? []).filter((id) => known.has(id) && !out.has(id)))];
    if (!name || ids.length < 2) continue;
    for (const id of ids) out.set(id, name);
  }
  return out;
}

const SCHEMA = {
  type: 'object',
  properties: {
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'What these agents are all working on, 1 to 4 words, like "Phone terminal" or "Checkout bugs".' },
          ids: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'ids'],
      },
    },
  },
  required: ['groups'],
};

async function group(agents: Agent[]) {
  const had = [...new Set(agents.map((a) => a.task).filter(Boolean))];
  const res = await ask<{ groups: { name: string; ids: string[] }[] }>(
    `Group these coding agents by the piece of work they're on.\n\n` +
      agents.map((a) => `- id ${a.id} (project ${a.project}): "${a.title || a.ask.slice(0, 80)}". Asked: "${a.ask}"${a.task ? ` [now in "${a.task}"]` : ''}`).join('\n') +
      `\n\n${had.length ? `Groups so far: ${had.map((h) => `"${h}"`).join(', ')}. Keep these names and members where they still fit.\n` : ''}` +
      `Put agents together only when they're clearly on the same feature, bug or area, even across projects (an iOS and an Android change for one feature belong together). Every group has at least two agents. Leave out any agent that has nothing related.`,
    'You sort a developer’s open work into a few clear groups, like a good tracker would. You never force a group.',
    SCHEMA,
    os.homedir(),
  );
  if (!res) throw new Error('No answer.');
  return res.groups ?? [];
}

let last = '';
let busy = false;

/** Look once: regroup when the open agents changed. */
export async function regroup() {
  if (busy || process.env.FORKSPACE_TASK_GROUPS === 'off') return;
  const agents = openAgents();
  const key = keyOf(agents);
  if (key === last) return;
  busy = true;
  try {
    // Too few to sort, or still unnamed: wait. Names come a moment after the first message.
    const named = agents.filter((a) => a.title);
    const failed = Symbol();
    const raw = named.length >= FEWEST ? await group(named).catch(() => failed) : undefined;
    const next = raw && raw !== failed ? tidyGroups(named, raw as Awaited<ReturnType<typeof group>>) : new Map<string, string>();
    // An answer of no groups clears them; only a call that failed keeps what's there.
    if (raw === failed && agents.some((a) => a.task)) {
      // Nothing came back (offline, no sign-in): keep the groups you have rather than wipe them.
      last = key;
      return;
    }
    for (const a of agents) {
      const n = state.nodes.find((x) => x.id === a.id) as TurnNode | undefined;
      if (!n || (next.get(a.id) ?? undefined) === n.task) continue;
      if (next.has(a.id)) n.task = next.get(a.id);
      else delete n.task;
      emitNode(n);
    }
    save();
    last = key;
  } finally {
    busy = false;
  }
}

export function startTaskGroups() {
  if (process.env.FORKSPACE_TASK_GROUPS === 'off') return;
  setTimeout(() => void regroup(), 15_000).unref();
  setInterval(() => void regroup(), EVERY_MS).unref();
}
