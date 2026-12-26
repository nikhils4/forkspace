import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Board, Todo, TodoPriority, TodoStatus } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { AnimatePresence, Collapse, SPRING, SOFT, animate, motion, useFlip } from './motion.tsx';
import { printPage } from './native.ts';
import { request, send, snapshotBoards, toast } from './store.ts';

// The to-do panel, beside the threads. Two views: your own list, grouped by priority (new items
// land at the top, to sort), and Tabs: a card per open tab with the tasks Claude read from its
// chat. Kept on the server, so every window sees the same thing.

const ls = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

const uid = () => Math.random().toString(36).slice(2, 12);

export const statusOf = (t: Todo): TodoStatus => t.status ?? (t.done ? 'done' : 'todo');
/** Items still to do: everything but done. */
export const openTodos = (list: Todo[] = []) => list.filter((t) => statusOf(t) !== 'done');

// Unsorted first: that's where new items land, so you can give them a priority.
const PRIORITIES: (TodoPriority | 0)[] = [0, 1, 2, 3, 4];
const PRIORITY_LABEL = ['No priority', 'Urgent', 'High', 'Medium', 'Low'];


/** Plain text from one markdown line: no emphasis, code ticks or link targets. */
const plain = (s: string) =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|`)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[:\s]+$/, '')
    .trim();

/** The items of a plan in a reply: its top-level list items, or the rows of its table. Ticked boxes come back done. */
export function planItems(md: string): { text: string; done: boolean }[] {
  const out: { text: string; done: boolean }[] = [];
  let fence = false;
  let base: number | null = null;
  const lines = md.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const li = line.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.+)$/);
    if (li) {
      const indent = li[1].replace(/\t/g, '  ').length;
      base ??= indent;
      if (indent > base) continue;
      const text = plain(li[3]);
      if (text) out.push({ text, done: !!li[2] && li[2] !== ' ' });
      continue;
    }
    // A table: every row under the header line, its cells joined.
    if (/^\s*\|?\s*:?-{3,}/.test(line) && i > 0 && lines[i - 1].includes('|')) {
      for (let j = i + 1; j < lines.length && lines[j].includes('|'); j++) {
        const cells = lines[j].split('|').map(plain).filter(Boolean);
        if (cells.length) out.push({ text: cells.join(' · '), done: false });
        i = j;
      }
    }
  }
  return out;
}

/** Add a reply's plan to a project's to-do list, at the top, in order. Offers Undo. */
export function addPlan(boardId: string, items: { text: string; done: boolean }[]) {
  const board = snapshotBoards().find((b) => b.id === boardId);
  if (!board || !items.length) return;
  const now = Date.now();
  const made: Todo[] = items.map((x, i) => ({ id: uid(), text: x.text.slice(0, 500), at: now + i, status: x.done ? 'done' : 'todo', done: x.done || undefined }));
  send({ type: 'updateBoard', id: boardId, patch: { todos: [...made, ...(board.todos ?? [])] } });
  dispatchEvent(new CustomEvent('forkspace:todo-open'));
  const ids = new Set(made.map((t) => t.id));
  toast(`Added ${made.length} to-do${made.length === 1 ? '' : 's'}`, 'info', {
    label: 'Undo',
    run: () => {
      const b = snapshotBoards().find((x) => x.id === boardId);
      if (b) send({ type: 'updateBoard', id: boardId, patch: { todos: (b.todos ?? []).filter((t) => !ids.has(t.id)) } });
    },
  });
}
type GroupKey = string; // 'p:2' or 'p:done'
type Group = { key: GroupKey; label: string; icon: React.ReactNode; items: Todo[]; set: Partial<Todo> };

/** Open (a ring) or done (a filled check). Older items marked in progress or backlog count as open. */
function StatusIcon({ s, fresh = false }: { s: TodoStatus; fresh?: boolean }) {
  // Ticked just now: the dot fills with a little bounce, then the check draws itself.
  const grow = fresh ? { initial: { scale: 0.2 }, animate: { scale: 1 }, transition: { type: 'spring' as const, stiffness: 700, damping: 18 } } : {};
  const draw = fresh ? { initial: { pathLength: 0 }, animate: { pathLength: 1 }, transition: { delay: 0.03, duration: 0.12, ease: 'easeOut' as const } } : {};
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" className={`td-st st-${s === 'done' ? 'done' : 'todo'}`} aria-hidden>
      {s !== 'done' && <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />}
      {s === 'done' && (
        <>
          <motion.circle cx="7" cy="7" r="6.25" fill="currentColor" style={{ transformOrigin: '7px 7px' }} {...grow} />
          <motion.path d="M4.4 7.1l1.8 1.8 3.5-3.6" fill="none" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" {...draw} />
        </>
      )}
    </svg>
  );
}

function PriorityIcon({ p }: { p: TodoPriority | 0 }) {
  if (p === 1)
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" className="td-pr pr-1" aria-hidden>
        <rect x="1.5" y="1.5" width="11" height="11" rx="3" fill="currentColor" />
        <path d="M7 4v3.6M7 9.6v.1" stroke="var(--surface)" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  const bars = p ? 5 - p : 0; // high 3, medium 2, low 1
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" className={`td-pr pr-${p}`} aria-hidden>
      {[0, 1, 2].map((i) =>
        p ? <rect key={i} x={2 + i * 3.8} y={9 - i * 3} width="2.4" height={3 + i * 3} rx="0.8" fill="currentColor" opacity={i < bars ? 1 : 0.25} /> : <rect key={i} x={2 + i * 3.8} y="6.3" width="2.4" height="1.4" rx="0.7" fill="currentColor" opacity="0.5" />,
      )}
    </svg>
  );
}

/** A text box that grows with what you type. */
function Grow({ value, onChange, onKeyDown, onBlur, placeholder, autoFocus, className }: { value: string; onChange: (v: string) => void; onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void; onBlur?: () => void; placeholder?: string; autoFocus?: boolean; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  useEffect(() => {
    if (!autoFocus || !ref.current) return;
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} onBlur={onBlur} spellCheck />;
}

/** A small menu under a button; closes on a click outside, Esc or a scroll. Drawn over the whole
 *  page (not inside the list), so a section below or the panel's edge never covers it. */
function Pop({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const mark = useRef<HTMLSpanElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const anchor = mark.current?.parentElement;
    const el = ref.current;
    if (!anchor || !el) return;
    const a = anchor.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    const left = anchor.classList.contains('left') ? a.left : a.right - m.width;
    // Under the button, or above it when there's no room below.
    const top = a.bottom + 4 + m.height > innerHeight - 8 ? a.top - 4 - m.height : a.bottom + 4;
    setAt({ top: Math.max(8, top), left: Math.max(8, Math.min(left, innerWidth - m.width - 8)) });
  }, []);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    const scroll = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    setTimeout(() => addEventListener('mousedown', down));
    addEventListener('keydown', key, true);
    addEventListener('scroll', scroll, true);
    addEventListener('resize', onClose);
    return () => (removeEventListener('mousedown', down), removeEventListener('keydown', key, true), removeEventListener('scroll', scroll, true), removeEventListener('resize', onClose));
  }, []);
  return (
    <span ref={mark} hidden>
      {createPortal(
        <div ref={ref} className="td-pop" role="menu" style={at ? { top: at.top, left: at.left } : { visibility: 'hidden' }}>
          {children}
        </div>,
        document.body,
      )}
    </span>
  );
}

type Drop = { id: string; before: boolean } | { group: GroupKey } | null;

function Row({
  t,
  flash,
  change,
  remove,
  move,
  drag,
}: {
  t: Todo;
  flash: boolean;
  change: (patch: Partial<Todo>) => void;
  remove: () => void;
  move: (by: -1 | 1) => void;
  drag: { on: boolean; down: (e: React.PointerEvent<HTMLLIElement>) => void };
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(t.text);
  const [menu, setMenu] = useState<null | 'priority'>(null);
  // Ticking it off plays out before it leaves: check, strike through, then it slides into Done.
  const [closing, setClosing] = useState(false);
  const s = closing ? 'done' : statusOf(t);
  const p = t.priority ?? 0;
  const tick = () => {
    if (closing) return;
    if (statusOf(t) === 'done') return change({ status: 'todo' });
    setClosing(true);
    setTimeout(() => change({ status: 'done' }), 560);
  };
  const finish = () => {
    setEditing(false);
    if (draft.trim() !== t.text) draft.trim() ? change({ text: draft.trim() }) : remove();
  };
  return (
    <motion.li
      data-id={t.id}
      data-flip={t.id}
      initial={false}
      exit={{ opacity: 0, x: 28, height: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, transition: { opacity: { duration: 0.08 }, x: { duration: 0.1, ease: [0.4, 0, 1, 1] }, default: { ...SOFT, delay: 0.02 } } }}
      className={`td-row s-${s} ${closing ? 'closing' : ''} ${flash ? 'flash' : ''} ${drag.on ? 'lifted' : ''} ${menu ? 'menu-open' : ''}`}
      tabIndex={0}
      onPointerDown={(e) => !editing && drag.down(e)}
      onKeyDown={(e) => {
        if (editing || e.target !== e.currentTarget || e.metaKey || e.ctrlKey) return;
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) move(e.key === 'ArrowUp' ? -1 : 1);
        else if (e.key === 'Enter') (setDraft(t.text), setEditing(true));
        else if (e.key === 'Backspace' || e.key === 'Delete') remove();
        else if (e.key === ' ' || e.key === 'x') tick();
        else if (/^[0-4]$/.test(e.key)) change({ priority: Number(e.key) ? (Number(e.key) as TodoPriority) : undefined });
        else return;
        // The row's own keys: keep them from the app's shortcuts.
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <span className="td-grip" aria-hidden title="Drag to move (or Alt+↑ / Alt+↓)">
        <Icon name="grip" size={12} />
      </span>
      <span className="td-anchor left">
        <button className="td-sbtn" onClick={tick} aria-pressed={s === 'done'} aria-label={s === 'done' ? 'Mark not done' : 'Mark done'} title={s === 'done' ? 'Mark not done' : 'Mark done'}>
          <StatusIcon s={s} fresh={closing} />
        </button>
      </span>
      {editing ? (
        <Grow
          className="td-edit"
          value={draft}
          onChange={setDraft}
          autoFocus
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), finish());
            if (e.key === 'Escape') (setDraft(t.text), setEditing(false));
          }}
        />
      ) : (
        <span className="td-text" onClick={() => (setDraft(t.text), setEditing(true))} title="Click to change">
          {t.text}
        </span>
      )}
      {/* Floats over the end of the row on hover, so the text keeps the full width. */}
      <span className="td-tools">
      <span className="td-anchor">
        <button className={`td-pbtn ${p ? 'set' : ''}`} onClick={() => setMenu(menu === 'priority' ? null : 'priority')} aria-label={`Priority: ${PRIORITY_LABEL[p]}`} title={`${PRIORITY_LABEL[p]} · click to change`}>
          <PriorityIcon p={p} />
        </button>
        {menu === 'priority' && (
          <Pop onClose={() => setMenu(null)}>
            {PRIORITIES.map((x) => (
              <button key={x} role="menuitem" className={x === p ? 'on' : ''} onClick={() => (change({ priority: x || undefined }), setMenu(null))}>
                <PriorityIcon p={x} /> {PRIORITY_LABEL[x]}
                <kbd>{x}</kbd>
              </button>
            ))}
          </Pop>
        )}
      </span>
      <button className="td-del" onClick={remove} aria-label="Delete" title="Delete">
        <Icon name="x" size={11} />
      </button>
      </span>
    </motion.li>
  );
}

export function TodoPanel({ board, onClose }: { board: Board; onClose?: () => void }) {
  // Changes show at once here; the server's copy wins when it comes back.
  const [list, setList] = useState<Todo[]>(board.todos ?? []);
  // Not while you're holding an item: an update arriving mid-drag would snap it back. The drop
  // saves the list you made, and the server's copy follows.
  const holding = useRef(false);
  useEffect(() => {
    if (!holding.current) setList(board.todos ?? []);
  }, [board.id, board.todos]);
  const [shut, setShutRaw] = useState<Set<GroupKey>>(() => new Set(JSON.parse(ls.get('forkspace:todo-shut') ?? '["p:done"]')));
  const toggle = (k: GroupKey) => {
    const n = new Set(shut);
    n.has(k) ? n.delete(k) : n.add(k);
    setShutRaw(n);
    ls.set('forkspace:todo-shut', JSON.stringify([...n]));
  };
  const [text, setText] = useState('');
  const [addTo, setAddTo] = useState<GroupKey | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  // Printing: the sheet is drawn only for the print, then taken away.
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    addEventListener('afterprint', done);
    const t = setTimeout(() => {
      if (!printPage()) {
        // The app on disk can print; the one open is older (it was updated while running).
        toast('Restart the Mac app to print. It takes a second and you stay where you are.', 'error', {
          label: 'Restart',
          run: () => request({ type: 'macAppRelaunch' }).catch(() => toast('Quit Forkspace (⌘Q) and open it again.', 'error')),
        });
        done();
      }
    }, 60);
    return () => (clearTimeout(t), removeEventListener('afterprint', done));
  }, [printing]);

  const save = (next: Todo[]) => {
    const clean = next.map((t) => ({ ...t, done: statusOf(t) === 'done' || undefined }));
    setList(clean);
    send({ type: 'updateBoard', id: board.id, patch: { todos: clean } });
  };
  const add = (value: string, set: Partial<Todo> = {}) => {
    const t = value.trim();
    if (!t) return false;
    // New items go to the very top (the unsorted group comes first), or the top of the group you added to.
    const item: Todo = { id: uid(), text: t, at: Date.now(), status: 'todo', ...set };
    save([item, ...list]);
    if (shut.has(groupOf(item))) toggle(groupOf(item));
    return true;
  };
  const [flash, setFlash] = useState<string | null>(null);
  const change = (id: string, patch: Partial<Todo>) => {
    const old = list.find((x) => x.id === id);
    if (!old) return;
    const next = { ...old, ...patch };
    // Moved to another group: it goes to the top of that group.
    if (groupOf(next) !== groupOf(old)) {
      const rest = list.filter((x) => x.id !== id);
      const first = rest.findIndex((x) => groupOf(x) === groupOf(next));
      save(first < 0 ? [...rest, next] : [...rest.slice(0, first), next, ...rest.slice(first)]);
    } else save(list.map((x) => (x.id === id ? next : x)));
    // It may jump to another group: light it up where it lands.
    if ('priority' in patch || 'status' in patch) {
      setFlash(id);
      setTimeout(() => setFlash((f) => (f === id ? null : f)), 1100);
      requestAnimationFrame(() => document.querySelector(`.td-row[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
  };
  const remove = (id: string) => save(list.filter((x) => x.id !== id));

  const groupOf = (t: Todo): GroupKey => (statusOf(t) === 'done' ? 'p:done' : `p:${t.priority ?? 0}`);
  const listBox = useRef<HTMLDivElement>(null);
  const groups: Group[] = [
    ...PRIORITIES.map((p) => ({ key: `p:${p}`, label: PRIORITY_LABEL[p], icon: <PriorityIcon p={p} />, items: [] as Todo[], set: { priority: p || undefined } as Partial<Todo> })),
    { key: 'p:done', label: 'Done', icon: <StatusIcon s="done" />, items: [], set: { status: 'done' } },
  ];
  for (const t of list) groups.find((g) => g.key === groupOf(t))?.items.push(t);
  // Items slide to their new place when added, ticked off, re-prioritised or dragged.
  useFlip(listBox, groups.map((g) => `${g.key}${shut.has(g.key) ? '-' : '+'}:${g.items.map((t) => t.id).join(',')}`).join('|'));

  /** Move one item to sit before or after another (or at the end of a group), taking that group's status or priority. */
  const place = (id: string, target: Drop, commit = true) => {
    if (!target) return;
    const item = list.find((x) => x.id === id);
    if (!item || !target) return;
    let into: Group | undefined;
    let rest = list.filter((x) => x.id !== id);
    let at: number;
    const takes: Partial<Todo> = {};
    if ('id' in target) {
      if (target.id === id) return;
      const other = list.find((x) => x.id === target.id);
      into = groups.find((g) => g.key === (other && groupOf(other)));
      at = rest.findIndex((x) => x.id === target.id) + (target.before ? 0 : 1);
    } else {
      into = groups.find((g) => g.key === target.group);
      const last = rest.map((x) => groupOf(x)).lastIndexOf(target.group);
      at = last < 0 ? rest.length : last + 1;
    }
    let moved = { ...item, ...takes };
    if (into && groupOf(item) !== into.key) {
      moved = { ...moved, ...into.set };
      // Pulled out of Done: it's open again.
      if (into.key !== 'p:done' && statusOf(item) === 'done') moved.status = 'todo';
    }
    rest = [...rest.slice(0, at), moved, ...rest.slice(at)];
    if (commit) save(rest);
    else setList(rest);
  };
  const move = (t: Todo, by: -1 | 1) => {
    const g = groups.find((x) => x.key === groupOf(t))!;
    const i = g.items.findIndex((x) => x.id === t.id);
    const other = g.items[i + by];
    if (other) place(t.id, { id: other.id, before: by < 0 });
  };

  // Pick an item up and move it: the row follows the pointer and the others slide out of its way
  // (useFlip). Crossing into another group gives it that group's priority. Saved on drop; Esc
  // puts everything back.
  const latest = useRef({ list, place, save });
  latest.current = { list, place, save };
  const lift = useRef<{ id: string; grab: number; y: number; from: Todo[]; target: string } | null>(null);
  const liftedEl = () => listBox.current?.querySelector<HTMLElement>(`.td-row[data-flip="${lift.current?.id}"]`) ?? null;
  const follow = () => {
    const d = lift.current;
    const el = liftedEl();
    if (!d || !el) return;
    el.style.transform = '';
    el.style.transform = `translateY(${d.y - d.grab - el.getBoundingClientRect().top}px) scale(1.02)`;
  };
  // The list re-ordered under the pointer: keep the row where the pointer is.
  useLayoutEffect(() => follow(), [list, dragId]);
  const pickUp = (e: React.PointerEvent<HTMLLIElement>, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, textarea, input, .td-pop')) return;
    if (e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('.td-grip')) return;
    const startY = e.clientY;
    const row = e.currentTarget;
    // No text selection or native drag from a press on the row: in the Mac app (Safari's engine)
    // either one can cancel the move. Focus it by hand, since that stops it focusing itself.
    if (e.pointerType === 'mouse') (e.preventDefault(), row.focus({ preventScroll: true }));
    const grab = startY - row.getBoundingClientRect().top;
    let started = false;
    const layoutTop = (el: HTMLElement) => el.getBoundingClientRect().top - new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.abs(ev.clientY - startY) < 4) return;
        started = true;
        lift.current = { id, grab, y: ev.clientY, from: latest.current.list, target: '' };
        holding.current = true;
        setDragId(id);
        getSelection()?.removeAllRanges();
      }
      const d = lift.current!;
      d.y = ev.clientY;
      follow();
      // Scroll the list when the pointer nears its top or bottom.
      const box = listBox.current!;
      const b = box.getBoundingClientRect();
      if (ev.clientY < b.top + 36) box.scrollTop -= 10;
      else if (ev.clientY > b.bottom - 36) box.scrollTop += 10;
      // Where it would land: before the first row (or empty group) whose middle is below the
      // pointer. A group's heading is a border: just above it means the end of the group before.
      const spots = [...box.querySelectorAll<HTMLElement>('.td-gh, .td-row[data-flip], .td-dropzone')].filter((x) => x.dataset.flip !== id);
      const as = (x: HTMLElement, before: boolean): Drop => (x.dataset.group ? { group: x.dataset.group as GroupKey } : { id: x.dataset.flip!, before });
      let target: Drop = null;
      for (let i = 0; i < spots.length && !target; i++) {
        const x = spots[i];
        if (ev.clientY >= layoutTop(x) + x.offsetHeight / 2) continue;
        if (!x.classList.contains('td-gh')) target = as(x, true);
        else {
          const prev = spots.slice(0, i).reverse().find((y) => !y.classList.contains('td-gh'));
          const next = spots.slice(i + 1).find((y) => !y.classList.contains('td-gh'));
          target = prev ? as(prev, false) : next ? as(next, true) : null;
        }
      }
      if (!target) {
        const last = spots.filter((x) => !x.classList.contains('td-gh')).pop();
        if (last) target = as(last, false);
      }
      const key = JSON.stringify(target);
      if (!target || key === d.target) return;
      d.target = key;
      latest.current.place(id, target, false);
    };
    const end = (ev: Event) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      removeEventListener('keydown', esc, true);
      if (!started) return;
      const d = lift.current!;
      const el = liftedEl();
      const cancelled = ev.type === 'keydown' || ev.type === 'pointercancel';
      if (cancelled) setList(d.from);
      else latest.current.save(latest.current.list);
      lift.current = null;
      holding.current = false;
      setDragId(null);
      // Settle into its place.
      if (el) {
        const from = el.style.transform;
        el.style.transform = '';
        if (!cancelled && from) animate(el, { transform: [from, 'translateY(0px) scale(1)'] }, SPRING).then(() => (el.style.transform = ''));
      }
      // A drag isn't a click: don't open the text for editing.
      addEventListener('click', stop, true);
      setTimeout(() => removeEventListener('click', stop, true), 0);
    };
    const stop = (c: Event) => c.stopPropagation();
    const esc = (k: KeyboardEvent) => k.key === 'Escape' && lift.current && (k.stopPropagation(), end(k));
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    addEventListener('keydown', esc, true);
  };

  // Counts only bump once the panel is open, not as it first appears.
  const settled = useRef(false);
  useEffect(() => void (settled.current = true), []);
  const rowFor = (t: Todo) => (
    <Row
      key={t.id}
      t={t}
      flash={flash === t.id}
      change={(patch) => change(t.id, patch)}
      remove={() => remove(t.id)}
      move={(by) => move(t, by)}
      drag={{ on: dragId === t.id, down: (e) => pickUp(e, t.id) }}
    />
  );

  return (
    <aside className="td v-list" aria-label="To-do">
      <header className="td-head">
        <Icon name="list" size={14} />
        <b className="td-title">To-do</b>
        <span className="spacer" />
        <button className="px-btn" onClick={() => setPrinting(true)} title="Print the list, or save it as a PDF" aria-label="Print the to-do list">
          <Icon name="printer" size={14} />
        </button>
        {onClose && (
          <button className="px-btn" onClick={onClose} title="Hide the to-do list" aria-label="Hide the to-do list">
            <Icon name="x" size={14} />
          </button>
        )}
      </header>
      {printing &&
        createPortal(
          <TodoSheet
            name={board.name}
            groups={groups.filter((g) => !g.key.endsWith('done') && g.items.length)}
          />,
          document.body,
        )}
      <div className="td-body" ref={listBox}>
        <div className="td-add">
          <Icon name="plus" size={12} />
          <Grow
            className="td-input"
            value={text}
            onChange={setText}
            placeholder="Add a to-do or a note"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), add(text) && setText(''));
              if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();
            }}
          />
        </div>
        {!list.length ? (
          <p className="td-empty">What do you want to do next? Notes go here too. Only you see this list. New items land at the top; give them a priority from the bars on the right, or drag them.</p>
        ) : (
          groups.map((g) => {
            // Empty groups stay out of the way unless you're dragging something into one.
            if (!g.items.length && !dragId && addTo !== g.key) return null;
            const isShut = shut.has(g.key) && !dragId;
            return (
              <section
                key={g.key}
                className={`td-group g-${g.key.replace(':', '-')} ${g.items.length ? '' : 'empty'}`}
              >
                <div className="td-gh">
                  <button className="td-gt" onClick={() => toggle(g.key)} aria-expanded={!isShut}>
                    <Icon name={isShut ? 'chevronRight' : 'chevronDown'} size={11} />
                    {g.icon}
                    <span>{g.label}</span>
                    {/* The count ticks over with a little bump, so you see where the item went. */}
                    <motion.span key={g.items.length} className="td-gn" initial={settled.current ? { scale: 1.6, opacity: 0.4 } : false} animate={{ scale: 1, opacity: 1 }} transition={SPRING}>
                      {g.items.length}
                    </motion.span>
                  </button>
                  <span className="td-gfill" />
                  {g.key.endsWith('done') && g.items.length > 0 && !isShut && (
                    <button className="td-clear" onClick={() => save(list.filter((x) => statusOf(x) !== 'done'))}>
                      Clear
                    </button>
                  )}
                  {!g.key.endsWith('done') && (
                    <button className="td-gadd" onClick={() => (setAddTo(g.key), shut.has(g.key) && toggle(g.key))} title={`Add to ${g.label}`} aria-label={`Add to ${g.label}`}>
                      <Icon name="plus" size={11} />
                    </button>
                  )}
                </div>
                <Collapse open={!isShut}>
                  <ul className="td-list">
                    {addTo === g.key && (
                      <li className="td-row td-adding">
                        {g.icon}
                        <GroupAdd onDone={() => setAddTo(null)} onAdd={(v) => add(v, g.set)} />
                      </li>
                    )}
                    <AnimatePresence initial={false}>{g.items.map(rowFor)}</AnimatePresence>
                    {/* Kept while the item you're holding is the only thing in it, so the page doesn't shift under you. */}
                    {dragId && !g.items.some((x) => x.id !== dragId) && <li className="td-dropzone" data-group={g.key}>Drop here</li>}
                  </ul>
                </Collapse>
              </section>
            );
          })
        )}
      </div>
    </aside>
  );
}

function GroupAdd({ onAdd, onDone }: { onAdd: (v: string) => boolean; onDone: () => void }) {
  const [v, setV] = useState('');
  const cancelled = useRef(false);
  return (
    <Grow
      className="td-edit"
      value={v}
      onChange={setV}
      autoFocus
      placeholder="Add, then Enter"
      onBlur={() => (cancelled.current || onAdd(v), onDone())}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), onAdd(v) && setV(''));
        if (e.key === 'Escape') ((cancelled.current = true), onDone());
      }}
    />
  );
}

/** The list on paper: a box to tick on every open item, grouped as on screen, and room for notes. */
function TodoSheet({ name, groups }: { name: string; groups: Group[] }) {
  const day = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="tdp">
      <header className="tdp-head">
        <div>
          <h1>To-do</h1>
          <p>{name}</p>
        </div>
        <div className="tdp-date">
          <b>{day}</b>
          <span>
            {total} open
          </span>
        </div>
      </header>
      {groups.map((g) => (
        <section key={g.key} className="tdp-group">
          <h2>
            {g.label} <span>{g.items.length}</span>
          </h2>
          <ul>
            {g.items.map((t) => (
              <li key={t.id}>
                <span className="tdp-box" />
                <span className="tdp-text">{t.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!total && <p className="tdp-none">Nothing open.</p>}
      <section className="tdp-notes">
        <h2>Notes</h2>
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} />
        ))}
      </section>
    </div>
  );
}
