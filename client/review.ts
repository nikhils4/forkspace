import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { CanvasNode } from '../shared/types.ts';
import { isQuiet } from '../shared/repeat.ts';
import { playSound } from './sound.ts';
import { onNotice } from './store.ts';
import { isLive, isTurn } from './tree.ts';

// Cards that finished while you weren't looking: "Ready for review" until you click the card,
// open it, or start the next step from it. Kept in this browser only.

const KEY = 'forkspace:ready';
const load = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) || '[]'));
  } catch {
    return new Set();
  }
};
let ready = load();
const listeners = new Set<() => void>();
const save = (next: Set<string>) => {
  ready = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {}
  listeners.forEach((l) => l());
};

export const useReady = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => ready,
  );

// When you first looked at each finished step, for two days: an agent stays Active for a while after
// you've seen its result, even when it finished long before (overnight, say).
const SEEN_KEY = 'forkspace:seen-at';
const seenTimes: Record<string, number> = (() => {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') ?? {};
  } catch {
    return {};
  }
})();
export const seenAt = (id: string) => seenTimes[id] ?? 0;
const markSeen = (id: string) => {
  const now = Date.now();
  seenTimes[id] = now;
  for (const k of Object.keys(seenTimes)) if (now - seenTimes[k] > 2 * 86400_000) delete seenTimes[k];
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seenTimes));
  } catch {}
};

export const clearReady = (id: string | null | undefined) => {
  if (!id || !ready.has(id)) return;
  markSeen(id);
  const next = new Set(ready);
  next.delete(id);
  save(next);
};

// The step on screen right now, so finishing while you watch it gets no toast or Ready badge. Watching
// means you used this window in the last few seconds. The chime plays either way.
let looking: string | null = null;
export const setLooking = (id: string | null) => (looking = id);
let activeAt = 0;
if (typeof window !== 'undefined') for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel']) addEventListener(ev, () => (activeAt = Date.now()), { passive: true, capture: true });
const seen = (id: string) => looking === id && document.visibilityState === 'visible' && document.hasFocus() && Date.now() - activeAt < 15_000;

/** Something worth telling you about: it finished, or it needs you. The app shows it and chimes. */
export type Attention = { id: string; kind: 'done' | 'failed' | 'needs' };
let onAttention: (a: Attention[]) => void = () => {};
export const setAttentionHandler = (fn: (a: Attention[]) => void) => (onAttention = fn);

// What no step's own status shows: a brief to approve, a team that is stuck or done, a pull request with a question.
onNotice((id, kind) => {
  playSound(kind);
  if (!seen(id)) onAttention([{ id, kind }]);
});

/** Watches every card: working → done (or failed) marks it ready; a new step from it, or deleting it, clears it. */
export function useWatchFinishes(nodes: Record<string, CanvasNode>, loaded: boolean) {
  const wasLive = useRef<Set<string> | null>(null);
  const wasWaiting = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const live = new Set<string>();
    const waiting = new Set<string>();
    const next = new Set(ready);
    const news: Attention[] = [];
    let chime: 'done' | 'needs' | null = null;
    for (const n of Object.values(nodes)) {
      if (!isTurn(n)) continue;
      if (n.status === 'waiting') {
        waiting.add(n.id);
        if (wasWaiting.current && !wasWaiting.current.has(n.id)) {
          chime = 'needs';
          if (!seen(n.id)) news.push({ id: n.id, kind: 'needs' });
        }
      }
      if (isLive(n)) {
        live.add(n.id);
        // A repeating task's quiet run isn't you moving on: a result you haven't seen still waits.
        if (isQuiet(n)) {
          if (n.parentId && next.delete(n.parentId)) next.add(n.id);
          continue;
        }
        // You gave it something next: the step it grew from no longer waits for you. Work on a pull
        // request isn't you moving on.
        if (n.parentId && !n.forPr) next.delete(n.parentId);
        next.delete(n.id);
      } else if (wasLive.current?.has(n.id) && (n.status === 'done' || n.status === 'error')) {
        if (isQuiet(n)) continue;
        // A team's steps, a review's fix rounds and reading a pull request's comments aren't news one by
        // one: Forkspace says when the team or the rounds are done, or it needs you.
        const step = (!!n.teamRole || !!n.lookOnly || !!n.fromReview) && n.status === 'done';
        if (!step) chime ??= 'done';
        if (seen(n.id)) continue;
        // A pull request's own line tells you, but never marks the agent Ready: its tag shows the rest.
        if (!n.forPr) next.add(n.id);
        if (!step) news.push({ id: n.id, kind: n.status === 'error' ? 'failed' : 'done' });
      }
    }
    for (const id of next) if (!nodes[id]) next.delete(id);
    wasLive.current = live;
    wasWaiting.current = waiting;
    if (next.size !== ready.size || [...next].some((id) => !ready.has(id))) save(next);
    if (chime) playSound(chime);
    if (news.length) onAttention(news);
  }, [nodes, loaded]);
}
