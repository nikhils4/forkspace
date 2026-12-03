import { useSyncExternalStore } from 'react';

// Where tabs sit: the order you dragged them into, and which ones are pinned (pinned ones sit at
// the left, as icons). Per project, kept in this browser.

type Saved = { order: Record<string, string[]>; pins: Record<string, string[]> };
const KEY = 'forkspace:tab-layout';

let saved: Saved = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { order: v.order ?? {}, pins: v.pins ?? {} };
  } catch {
    return { order: {}, pins: {} };
  }
})();
const subs = new Set<() => void>();
function commit(next: Saved) {
  saved = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {}
  subs.forEach((f) => f());
}
export const useTabLayout = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => saved,
  );

export const isPinned = (boardId: string, rootId: string) => (saved.pins[boardId] ?? []).includes(rootId);

export function setPinned(boardId: string, rootId: string, pin: boolean) {
  const list = (saved.pins[boardId] ?? []).filter((id) => id !== rootId);
  commit({ ...saved, pins: { ...saved.pins, [boardId]: pin ? [...list, rootId] : list } });
}

/** Put these tabs in this order (the ones given; others keep their place after them). */
export function setOrder(boardId: string, ids: string[]) {
  commit({ ...saved, order: { ...saved.order, [boardId]: ids } });
}

/** Arrange tabs: pinned first (in pin order), then the rest in your order, new ones at the end. */
export function arrange<T>(boardId: string, list: T[], idOf: (t: T) => string) {
  const pins = saved.pins[boardId] ?? [];
  const order = saved.order[boardId] ?? [];
  const rank = (id: string) => {
    const p = pins.indexOf(id);
    if (p >= 0) return p - 100000;
    const o = order.indexOf(id);
    return o >= 0 ? o : 50000;
  };
  return list
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(idOf(a.t)) - rank(idOf(b.t)) || a.i - b.i)
    .map((x) => x.t);
}
