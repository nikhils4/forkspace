import type { CanvasNode, TurnNode } from './types.ts';

// A window opens with every chat in it, and a long workspace's history is tens of megabytes. So it
// gets finished steps without their history: only what lists and previews read (what you typed, the
// last thing the agent said and what came after). A chat asks for the rest when it opens.

const KEEP = 12;
const live = (n: TurnNode) => n.status === 'running' || n.status === 'waiting';

/** An event as lists read it: tools by name only (a result of '' still says it finished), words cut. */
function brief(e: TurnNode['events'][number]): TurnNode['events'][number] {
  if (e.t === 'tool') return { t: 'tool', id: e.id, name: e.name, input: {}, ...(e.result != null ? { result: '' } : {}), ...(e.isError ? { isError: true } : {}), ...(e.shots?.length ? { shots: e.shots } : {}) };
  if ((e.t === 'text' || e.t === 'thinking') && e.text.length > 2000) return { ...e, text: `${e.text.slice(0, 2000)}…` };
  return e;
}

export function lite(n: CanvasNode): CanvasNode {
  if (n.kind !== 'turn' || live(n)) return n;
  const ev = n.events;
  let from = ev.length - 1;
  const said = (e: TurnNode['events'][number]) => e.t === 'text' && !!e.text.trim();
  while (from > 0 && !said(ev[from])) from--;
  from = Math.max(from, ev.length - KEEP);
  const events = ev.filter((e, i) => i >= from || e.t === 'you').map(brief);
  if (events.length === ev.length && events.every((e, i) => e === ev[i])) return n;
  return { ...n, events, cut: ev.length };
}
