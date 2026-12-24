import os from 'node:os';
import type { TurnNode } from '../shared/types.ts';
import { emitNode } from './runner.ts';
import { save, state } from './store.ts';
import { ask } from './tutor.ts';

// Each agent's topic: one word under its name in the sidebar (checkout, auth, tests), so you can
// tell what it's about at a glance and related work looks alike. One small Haiku call names the
// agents that have none yet, or whose name changed since. Words already in use are offered again,
// so agents on the same thing share one. Nothing is asked while every agent has its word.

const EVERY_MS = Number(process.env.FORKSPACE_TOPICS_MS) || 30_000;
/** The most agents named in one call. */
const MOST = 24;
/** After a call that failed (offline, signed out), wait this long before asking again. */
const BACKOFF_MS = 10 * 60_000;

export interface Unnamed {
  id: string;
  project: string;
  title: string;
  ask: string;
}

/** Every agent still in the sidebar: a thread's first step, not finished, not thrown away. */
const listed = () =>
  state.nodes.filter((n): n is TurnNode => n.kind === 'turn' && !n.parentId && !!n.boardId && !n.completed && !n.discarded);

/** Agents that need a word: named, and with no word for the name they have now. */
export function needTopics(): Unnamed[] {
  const boards = new Map(state.boards.map((b) => [b.id, b]));
  return listed()
    .filter((n) => n.title && boards.has(n.boardId) && n.topicFor !== n.title)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MOST)
    .map((n) => ({ id: n.id, project: boards.get(n.boardId)!.home ? 'Home' : boards.get(n.boardId)!.name, title: n.title!, ask: n.prompt.replace(/\s+/g, ' ').slice(0, 300) }));
}

/** The words agents carry now, most used first. */
export const topicsInUse = () => {
  const count = new Map<string, number>();
  for (const n of listed()) if (n.topic) count.set(n.topic, (count.get(n.topic) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([t]) => t);
};

/** A word made safe: lower case, letters, digits and hyphens, at most 14 characters. Empty if it isn't one word. */
export function tidyTopic(raw: unknown): string {
  const w = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^["'\s.]+|["'\s.]+$/g, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(w) || w.length > 14) return '';
  return w;
}

const SCHEMA = {
  type: 'object',
  properties: {
    topics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          topic: { type: 'string', description: 'One lower-case word for what the agent works on, like checkout, auth, tests, sidebar, release, ios.' },
        },
        required: ['id', 'topic'],
      },
    },
  },
  required: ['topics'],
};

async function name(agents: Unnamed[], inUse: string[]) {
  const res = await ask<{ topics: { id: string; topic: string }[] }>(
    `Give each coding agent one word for the area of the work it's on.\n\n` +
      agents.map((a) => `- id ${a.id} (project ${a.project}): "${a.title}". Asked: "${a.ask}"`).join('\n') +
      `\n\n${inUse.length ? `Words already in use: ${inUse.slice(0, 30).join(', ')}. Reuse one whenever it fits, so related work shares a word.\n` : ''}` +
      `Each word is lower case, one word, at most 12 letters: the feature or part of the code (checkout, auth, sidebar, release), not a verb and not the project's name.`,
    'You label a developer’s open work with short, plain topic words, like a tidy tracker would.',
    SCHEMA,
    os.homedir(),
  );
  if (!res) throw new Error('No answer.');
  return res.topics ?? [];
}

let busy = false;
let failedAt = 0;

/** Look once: name the agents that need a word. */
export async function nameTopics() {
  if (busy || process.env.FORKSPACE_TOPICS === 'off' || Date.now() - failedAt < BACKOFF_MS) return;
  const agents = needTopics();
  if (!agents.length) return;
  busy = true;
  try {
    const got = await name(agents, topicsInUse()).catch(() => null);
    if (!got) {
      failedAt = Date.now();
      return;
    }
    const words = new Map(got.map((x) => [String(x?.id), tidyTopic(x?.topic)]));
    let changed = false;
    for (const a of agents) {
      const n = state.nodes.find((x) => x.id === a.id) as TurnNode | undefined;
      // Renamed while it was asked: the next look names it again.
      if (!n || n.title !== a.title) continue;
      const w = words.get(a.id);
      if (w) n.topic = w;
      // No usable word: marked as asked, so it isn't sent again and again until its name changes.
      n.topicFor = a.title;
      emitNode(n);
      changed = true;
    }
    if (changed) save();
  } finally {
    busy = false;
  }
}

export function startTopics() {
  if (process.env.FORKSPACE_TOPICS === 'off') return;
  setTimeout(() => void nameTopics(), 10_000).unref();
  setInterval(() => void nameTopics(), EVERY_MS).unref();
}
