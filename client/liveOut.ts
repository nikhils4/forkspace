import { useSyncExternalStore } from 'react';

// A running command's newest output, from the server (server/liveout.ts). Kept apart from the main
// store: it changes several times a second, and only the one command's row should redraw.

type Out = { tail: string; since: number };
const outs = new Map<string, Out>();
const subs = new Map<string, Set<() => void>>();

export function setLiveOut(toolId: string, tail: string | null) {
  if (tail == null) outs.delete(toolId);
  else outs.set(toolId, { tail, since: outs.get(toolId)?.since ?? Date.now() });
  for (const f of subs.get(toolId) ?? []) f();
}

/** The end of a running command's output, or undefined when there's none (yet, or any more). */
export function useLiveOut(toolId: string): Out | undefined {
  return useSyncExternalStore(
    (f) => {
      const set = subs.get(toolId) ?? new Set();
      set.add(f);
      subs.set(toolId, set);
      return () => {
        set.delete(f);
        if (!set.size) subs.delete(toolId);
      };
    },
    () => outs.get(toolId),
  );
}
