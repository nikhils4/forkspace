import type { Todo } from '../shared/types.ts';

// To-dos changed on a phone, put into the Mac's list by id. The phone's copy can be old (it was
// offline, or the Mac added something since), so it says what changed and never replaces the list.

export interface TodoEdits {
  /** New or changed to-dos. */
  set?: Partial<Todo>[];
  /** Ids you deleted. */
  del?: string[];
  /** The phone's list in order, to place new ones. */
  order?: string[];
  /** You moved to-dos around: follow the phone's order for the ones it has. */
  moved?: boolean;
}

/** What a to-do says, to tell whether it changed. */
export const todoKey = (t: { text?: unknown; status?: unknown; priority?: unknown }) => JSON.stringify([t.text ?? '', t.status ?? 'todo', t.priority || 0]);

/**
 * The changes in a whole list from an older phone. `base`: what that phone was last sent (id to todoKey);
 * unknown after a restart. `late`: the list waited for a connection, so it can be older than `base`.
 * In both cases a to-do that's missing is one the phone may never have seen: nothing is deleted.
 */
export function editsFrom(list: any[], base?: Map<string, string>, late = false): TodoEdits {
  const items = list.filter((t) => t && typeof t.id === 'string');
  const ids = new Set(items.map((t) => t.id));
  const order = items.map((t) => t.id as string);
  return {
    set: items.filter((t) => base?.get(t.id) !== todoKey(t)),
    del: base && !late ? [...base.keys()].filter((id) => !ids.has(id)) : [],
    order,
    moved: !!base && !late && differs(order, [...base.keys()]),
  };
}

/** Whether the ones in both lists are in another order. */
function differs(a: string[], b: string[]) {
  const inB = new Set(b);
  const inA = new Set(a);
  const x = a.filter((id) => inB.has(id));
  return b.filter((id) => inA.has(id)).some((id, i) => id !== x[i]);
}

export function mergeTodos(mac: Todo[], e: TodoEdits): Todo[] {
  const str = (v: unknown): v is string => typeof v === 'string';
  const del = new Set((Array.isArray(e.del) ? e.del : []).filter(str));
  const order = (Array.isArray(e.order) ? e.order : []).filter(str);
  const set = new Map((Array.isArray(e.set) ? e.set : []).filter((t) => t && str(t.id)).map((t) => [t.id!, t]));
  let out = mac.filter((t) => !del.has(t.id)).map((t) => {
    const s = set.get(t.id);
    // Priority 0 or none: taken off. `done` follows the status.
    return s ? ({ ...t, text: s.text ?? t.text, status: s.status ?? t.status, done: undefined, priority: s.priority || undefined, at: s.at ?? t.at } as Todo) : t;
  });
  if (e.moved) {
    const rank = new Map(order.map((id, i) => [id, i]));
    const known = out.filter((t) => rank.has(t.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    let i = 0;
    out = out.map((t) => (rank.has(t.id) ? known[i++] : t));
  }
  // New ones go just before the to-do that follows them on the phone. From the end, so a run keeps its order.
  const have = new Set(mac.map((t) => t.id));
  const fresh = [...set.values()].filter((t) => !have.has(t.id!) && !del.has(t.id!));
  fresh.sort((a, b) => order.indexOf(b.id!) - order.indexOf(a.id!));
  for (const t of fresh) {
    const next = order.slice(order.indexOf(t.id!) + 1).find((id) => out.some((x) => x.id === id));
    const at = order.includes(t.id!) ? (next ? out.findIndex((x) => x.id === next) : out.length) : 0;
    out.splice(at, 0, t as Todo);
  }
  if (fresh.length && out.length > 500) throw new Error('Your to-do list is full (500 at most). Delete some first.');
  return out;
}
