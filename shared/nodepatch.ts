import type { CanvasNode, ServerMsg, TurnNode } from './types.ts';

// A working step is sent many times a second, and a long one is hundreds of kilobytes. After the
// first time, only its own fields and the events that changed go out. What was sent is remembered
// while a step works, and dropped when it ends.

const sent = new Map<string, string[]>();
const live = (n: TurnNode) => n.status === 'running' || n.status === 'waiting';

/** The message as it should go to open windows: a whole step, or just what changed in it. */
export function slim(msg: ServerMsg): ServerMsg {
  if (msg.type === 'nodesDeleted') for (const id of msg.ids) sent.delete(id);
  if (msg.type !== 'node' || msg.node.kind !== 'turn') return msg;
  const node: TurnNode = msg.node;
  const was = sent.get(node.id);
  if (!was && !live(node)) return msg;
  const now = node.events.map((e) => JSON.stringify(e));
  if (live(node)) sent.set(node.id, now);
  else sent.delete(node.id);
  if (!was) return msg;
  const ev: [number, TurnNode['events'][number]][] = [];
  now.forEach((s, i) => s !== was[i] && ev.push([i, node.events[i]]));
  const { events: _, ...rest } = node;
  return { type: 'nodePatch', node: rest, n: now.length, ev };
}

/** Nobody is listening: the next window gets everything when it opens. */
export const forgetSent = () => sent.clear();

/** Lay a patch over the step a window has. Events that didn't change stay the same objects. null: it doesn't fit. */
export function applyPatch(had: CanvasNode | undefined, p: Extract<ServerMsg, { type: 'nodePatch' }>): TurnNode | null {
  if (had?.kind !== 'turn') return null;
  const events = had.events.slice(0, p.n);
  for (const [i, e] of p.ev) events[i] = e;
  for (let i = 0; i < p.n; i++) if (!events[i]) return null;
  return { ...p.node, events } as TurnNode;
}
