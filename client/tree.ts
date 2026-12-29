import type { CanvasNode, TurnNode } from '../shared/types.ts';

export const isTurn = (n: CanvasNode | undefined): n is TurnNode => n?.kind === 'turn';
export const isLive = (t: TurnNode) => t.status === 'running' || t.status === 'waiting';

export function turnsOf(nodes: Record<string, CanvasNode>, boardId: string) {
  return Object.values(nodes).filter((n): n is TurnNode => n.kind === 'turn' && n.boardId === boardId);
}

// Every update makes a new nodes object, and one render asks for children hundreds of times (each
// level of every chat). So the children of every step are found once per nodes object.
const kidsIndex = new WeakMap<Record<string, CanvasNode>, Map<string, TurnNode[]>>();
export function childrenOf(nodes: Record<string, CanvasNode>, id: string): TurnNode[] {
  let index = kidsIndex.get(nodes);
  if (!index) {
    index = new Map();
    for (const n of Object.values(nodes)) {
      if (n.kind !== 'turn' || !n.parentId) continue;
      const list = index.get(n.parentId);
      if (list) list.push(n);
      else index.set(n.parentId, [n]);
    }
    for (const list of index.values()) list.sort((a, b) => a.createdAt - b.createdAt);
    kidsIndex.set(nodes, index);
  }
  return [...(index.get(id) ?? [])];
}

/** Root → node. */
export function pathTo(nodes: Record<string, CanvasNode>, id: string): TurnNode[] {
  const out: TurnNode[] = [];
  let cur: CanvasNode | undefined = nodes[id];
  while (isTurn(cur)) {
    out.unshift(cur);
    cur = cur.parentId ? nodes[cur.parentId] : undefined;
  }
  return out;
}

/** Most recently active leaf under a node (follow it to see where that branch ended up). */
export function latestLeaf(nodes: Record<string, CanvasNode>, id: string): TurnNode {
  let cur = nodes[id] as TurnNode;
  for (;;) {
    // Never into a pull request's own line, unless that's where you started.
    const kids = childrenOf(nodes, cur.id).filter((k) => !k.forPr || cur.forPr);
    if (!kids.length) return cur;
    cur = kids.reduce((a, b) => (activity(nodes, b.id) > activity(nodes, a.id) ? b : a));
  }
}

function activity(nodes: Record<string, CanvasNode>, id: string): number {
  const n = nodes[id] as TurnNode;
  let t = n.finishedAt ?? n.createdAt;
  for (const k of childrenOf(nodes, id)) t = Math.max(t, activity(nodes, k.id));
  return t;
}

/** Every branch tip on a board, newest first. */
export function leaves(nodes: Record<string, CanvasNode>, boardId: string) {
  const turns = turnsOf(nodes, boardId);
  const hasKid = new Set(turns.map((t) => t.parentId).filter(Boolean));
  return turns.filter((t) => !hasKid.has(t.id)).sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt));
}

// Every list shows each chat's last message, worked out again on every streamed word: the long
// ones are cleaned once and remembered.
// A reply still being written is a new, longer text each time, so the cache is kept small by size.
const plainSeen = new Map<string, string>();
let plainChars = 0;
/** Markdown stripped to one plain line, for previews. */
export const plain = (s: string) => {
  const hit = plainSeen.get(s);
  if (hit !== undefined) return hit;
  const out = s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plainSeen.size >= 1000 || plainChars > 2_000_000) {
    plainSeen.clear();
    plainChars = 0;
  }
  plainSeen.set(s, out);
  plainChars += s.length + out.length;
  return out;
};

export function lastText(t: TurnNode) {
  for (let i = t.events.length - 1; i >= 0; i--) {
    const e = t.events[i];
    if (e.t === 'text' && e.text.trim()) return plain(e.text);
  }
  return '';
}

export function currentActivity(t: TurnNode) {
  const e = t.events[t.events.length - 1];
  if (!e) return 'Thinking…';
  if (e.t === 'tool' && e.result == null) return `${e.name}…`;
  return lastText(t) || 'Working…';
}
