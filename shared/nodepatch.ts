import type { CanvasNode, ServerMsg, TurnNode } from './types.ts';

// A working step is sent many times a second, and a long one is hundreds of kilobytes. After the
// first time, only its own fields and the events that changed go out. What was sent is remembered
// while a step works, and dropped when it ends.

// A sub-agent's whole transcript is one event (hundreds of kilobytes), and it changes each time the
// sub-agent does something. So its actions are compared one by one too, and only the changed end goes.

type Event = TurnNode['events'][number];
/** An event as sent: its own fields, and a sub-agent's actions each on their own. */
type Sent = { own: string; sub?: string[] };
const sent = new Map<string, Sent[]>();
const live = (n: TurnNode) => n.status === 'running' || n.status === 'waiting';

function seen(e: Event): Sent {
  if (e.t !== 'tool' || !Array.isArray(e.sub)) return { own: JSON.stringify(e) };
  return { own: JSON.stringify({ ...e, sub: undefined }), sub: e.sub.map((x) => JSON.stringify(x)) };
}
/** How many of a sub-agent's actions are as they were sent. */
function same(a: string[] = [], b: string[] = []) {
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return k;
}

/** The message as it should go to open windows: a whole step, or just what changed in it. */
export function slim(msg: ServerMsg): ServerMsg {
  if (msg.type === 'nodesDeleted') for (const id of msg.ids) sent.delete(id);
  if (msg.type !== 'node' || msg.node.kind !== 'turn') return msg;
  const node: TurnNode = msg.node;
  const was = sent.get(node.id);
  if (!was && !live(node)) return msg;
  const now = node.events.map(seen);
  if (live(node)) sent.set(node.id, now);
  else sent.delete(node.id);
  if (!was) return msg;
  const ev: [number, Event, number?][] = [];
  now.forEach((s, i) => {
    const w = was[i];
    const subSame = s.sub ? !!w?.sub && w.sub.length === s.sub.length && same(s.sub, w.sub) === s.sub.length : !w?.sub;
    if (w && s.own === w.own && subSame) return;
    const e = node.events[i];
    // Its first actions are as the window has them: only the ones after.
    const k = s.sub && w?.sub ? same(s.sub, w.sub) : 0;
    if (k > 0 && e.t === 'tool' && e.sub) ev.push([i, { ...e, sub: e.sub.slice(k) }, k]);
    else ev.push([i, e]);
  });
  const { events: _, ...rest } = node;
  return { type: 'nodePatch', node: rest, n: now.length, ev };
}

/** Nobody is listening: the next window gets everything when it opens. */
export const forgetSent = () => sent.clear();

/** Lay a patch over the step a window has. Events that didn't change stay the same objects. null: it doesn't fit. */
export function applyPatch(had: CanvasNode | undefined, p: Extract<ServerMsg, { type: 'nodePatch' }>): TurnNode | null {
  if (had?.kind !== 'turn') return null;
  const events = had.events.slice(0, p.n);
  for (const [i, e, from] of p.ev) {
    if (!from) {
      events[i] = e;
      continue;
    }
    // Only a sub-agent's newest actions came: the ones before are what this window has.
    const before = had.events[i];
    if (before?.t !== 'tool' || e.t !== 'tool' || !before.sub || before.sub.length < from) return null;
    events[i] = { ...e, sub: [...before.sub.slice(0, from), ...(e.sub ?? [])] };
  }
  for (let i = 0; i < p.n; i++) if (!events[i]) return null;
  return { ...p.node, events } as TurnNode;
}
