import type { TurnNode } from './types.ts';

// Plan, approve, then build. A plan step reads and writes a plan; Build it starts the next step,
// which gets that plan in its message. The desktop, the server and the review all read it here.

/** The plan a plan step wrote: its last message. Empty when it has none yet. */
export function planText(node: TurnNode) {
  if (node.plan !== 'plan') return '';
  const said = node.events.findLast((e) => e.t === 'text' && e.text.trim());
  return said?.t === 'text' ? said.text.trim() : '';
}

/** A finished plan step, still the newest in its chat: it shows Build it and Change plan. */
export const awaitsBuild = (node: TurnNode, headId?: string) => node.plan === 'plan' && node.status === 'done' && headId === node.id && !!planText(node);

/** What Build it sends as the person's message. */
export const BUILD_IT = 'Build it.';
