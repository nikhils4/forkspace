import type { HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import type { WebSocket } from 'ws';

// Watch mode's slow speeds. Watch replays what an agent does (the pointer, the typing); at a slow
// speed the agent itself waits before each tool call while the replay is still showing the one
// before, so it is never more than one call ahead of what you can follow. (A call reaches this hook
// as soon as the agent writes it, before Watch has heard of it, so that one call isn't held.) The
// Watch screen puts a hold on a step while a beat plays and lifts it when the beat ends. A hold is a lease: it lapses by itself after HOLD_MS, and
// when the screen that made it goes away, so an agent can never be left waiting on a closed window.
// Nobody watching, or watching at normal speed: no holds, and the hook returns at once.

/** The longest one hold lasts unless it's made again. */
const HOLD_MS = 15_000;
/** The longest one tool call waits in all, holds or not. */
const WAIT_MAX = 40_000;
const TICK = 120;

const holds = new Map<string, { until: number; ws: WebSocket }>();

/** Hold this step's next tool calls (on), or let them go (off). */
export function setHold(nodeId: string, on: boolean, ws: WebSocket) {
  if (on) holds.set(nodeId, { until: Date.now() + HOLD_MS, ws });
  else if (holds.get(nodeId)?.ws === ws) holds.delete(nodeId);
}

/** A screen closed: every hold it made goes. */
export function dropHolds(ws: WebSocket) {
  for (const [id, h] of holds) if (h.ws === ws) holds.delete(id);
}

const held = (nodeId: string) => {
  const h = holds.get(nodeId);
  if (h && h.until <= Date.now()) holds.delete(nodeId);
  return !!h && h.until > Date.now();
};

/** Wait while the step is held: not past WAIT_MAX, and not once the call is stopped. */
export async function waitHold(nodeId: string, signal?: AbortSignal) {
  const end = Date.now() + WAIT_MAX;
  while (held(nodeId) && Date.now() < end && !signal?.aborted) await new Promise((r) => setTimeout(r, TICK));
}

/** The hook that makes a step's tool calls wait while Watch holds it. */
export const paceHook = (nodeId: string): HookCallbackMatcher => ({
  hooks: [async (_input, _id, { signal }) => (await waitHold(nodeId, signal), {})],
  timeout: Math.ceil(WAIT_MAX / 1000) + 10,
});
