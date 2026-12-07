import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Board, Todo, TodoPriority, TodoStatus, TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { printPage } from './native.ts';
import { send, snapshotBoards, toast } from './store.ts';
import { suggestionsOf, TabTasks, useOpenTabs } from './TabTasks.tsx';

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

type View = 'list' | 'tabs';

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
function StatusIcon({ s }: { s: TodoStatus }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" className={`td-st st-${s === 'done' ? 'done' : 'todo'}`} aria-hidden>
      {s !== 'done' && <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />}
      {s === 'done' && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="currentColor" />
          <path d="M4.4 7.1l1.8 1.8 3.5-3.6" fill="none" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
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

/** A small menu under a button; closes on a click outside or Esc. */
function Pop({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // No room under the row (the list's bottom edge cuts it off)? Open upward.
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.closest('.td-body')?.getBoundingClientRect();
    if (el && box && el.getBoundingClientRect().bottom > box.bottom) el.classList.add('up');
  }, []);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    setTimeout(() => addEventListener('mousedown', down));
    addEventListener('keydown', key, true);
    return () => (removeEventListener('mousedown', down), removeEventListener('keydown', key, true));
  }, []);
  return (
    <div ref={ref} className="td-pop" role="menu">
      {children}
    </div>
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
  drag: { on: boolean; over: Drop; start: () => void; end: () => void; overRow: (before: boolean) => void; drop: () => void };
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(t.text);
  const [menu, setMenu] = useState<null | 'priority'>(null);
  const s = statusOf(t);
  const p = t.priority ?? 0;
  const finish = () => {
    setEditing(false);
    if (draft.trim() !== t.text) draft.trim() ? change({ text: draft.trim() }) : remove();
  };
  const over = drag.over && 'id' in drag.over && drag.over.id === t.id ? (drag.over.before ? 'over-before' : 'over-after') : '';
  return (
    <li
      data-id={t.id}
      className={`td-row s-${s} ${flash ? 'flash' : ''} ${drag.on ? 'dragging' : ''} ${over} ${menu ? 'menu-open' : ''}`}
      draggable={!editing}
      tabIndex={0}
      onDragStart={(e) => (e.dataTransfer.setData('text/plain', t.text), (e.dataTransfer.effectAllowed = 'move'), drag.start())}
      onDragEnd={drag.end}
      onDragOver={(e) => {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        drag.overRow(e.clientY < r.top + r.height / 2);
      }}
      onDrop={(e) => (e.preventDefault(), drag.drop())}
      onKeyDown={(e) => {
        if (editing || e.target !== e.currentTarget || e.metaKey || e.ctrlKey) return;
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) move(e.key === 'ArrowUp' ? -1 : 1);
        else if (e.key === 'Enter') (setDraft(t.text), setEditing(true));
        else if (e.key === 'Backspace' || e.key === 'Delete') remove();
        else if (e.key === ' ' || e.key === 'x') change({ status: s === 'done' ? 'todo' : 'done' });
        else if (/^[0-4]$/.test(e.key)) change({ priority: Number(e.key) ? (Number(e.key) as TodoPriority) : undefined });
        else return;
        // The row's own keys: keep them from the app's shortcuts.
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <span className="td-grip" aria-hidden title="Drag to move">
        <Icon name="more" size={11} />
      </span>
      <span className="td-anchor left">
        <button className="td-sbtn" onClick={() => change({ status: s === 'done' ? 'todo' : 'done' })} aria-pressed={s === 'done'} aria-label={s === 'done' ? 'Mark not done' : 'Mark done'} title={s === 'done' ? 'Mark not done' : 'Mark done'}>
          <StatusIcon s={s} />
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
    </li>
  );
}

export function TodoPanel({ board, currentRootId = null, onOpen, onClose }: { board: Board; currentRootId?: string | null; onOpen?: (t: TurnNode) => void; onClose?: () => void }) {
  // Changes show at once here; the server's copy wins when it comes back.
  const [list, setList] = useState<Todo[]>(board.todos ?? []);
  useEffect(() => setList(board.todos ?? []), [board.id, board.todos]);
  const [view, setViewRaw] = useState<View>(() => (ls.get('forkspace:todo-view') === 'list' ? 'list' : 'tabs'));
  const setView = (v: View) => (setViewRaw(v), ls.set('forkspace:todo-view', v));
  const tabs = useOpenTabs(board, currentRootId);
  const waiting = board.track === false ? 0 : tabs.reduce((n, t) => n + suggestionsOf(t.root).length, 0);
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
        toast('Update the Mac app to print: Settings → General → Mac app.', 'error');
        done();
      }
    }, 60);
    return () => (clearTimeout(t), removeEventListener('afterprint', done));
  }, [printing]);
  const [over, setOver] = useState<Drop>(null);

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
  const groups: Group[] = [
    ...PRIORITIES.map((p) => ({ key: `p:${p}`, label: PRIORITY_LABEL[p], icon: <PriorityIcon p={p} />, items: [] as Todo[], set: { priority: p || undefined } as Partial<Todo> })),
    { key: 'p:done', label: 'Done', icon: <StatusIcon s="done" />, items: [], set: { status: 'done' } },
  ];
  for (const t of list) groups.find((g) => g.key === groupOf(t))?.items.push(t);

  /** Move one item to sit before or after another (or at the end of a group), taking that group's status or priority. */
  const place = (id: string, target: Drop) => {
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
    save(rest);
  };
  const move = (t: Todo, by: -1 | 1) => {
    const g = groups.find((x) => x.key === groupOf(t))!;
    const i = g.items.findIndex((x) => x.id === t.id);
    const other = g.items[i + by];
    if (other) place(t.id, { id: other.id, before: by < 0 });
  };

  const rowFor = (t: Todo) => (
    <Row
      key={t.id}
      t={t}
      flash={flash === t.id}
      change={(patch) => change(t.id, patch)}
      remove={() => remove(t.id)}
      move={(by) => move(t, by)}
      drag={{
        on: dragId === t.id,
        over,
        start: () => setDragId(t.id),
        end: () => (setDragId(null), setOver(null)),
        overRow: (before) => dragId && (over && 'id' in over && over.id === t.id && over.before === before ? null : setOver({ id: t.id, before })),
        drop: () => (dragId && place(dragId, over), setDragId(null), setOver(null)),
      }}
    />
  );

  return (
    <aside className={`td v-${view}`} aria-label="To-do">
      <header className="lp-head td-head">
        <Icon name="list" size={14} />
        <b className="td-title">To-do</b>
        <span className="spacer" />
        <div className="td-view" role="tablist" aria-label="Show">
          {(['tabs', 'list'] as View[]).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)} title={v === 'tabs' ? 'A card per open tab, with the tasks from its chat' : 'Your own list, by priority'}>
              {v === 'tabs' ? 'Tabs' : 'My list'}
              {v === 'tabs' && waiting > 0 && <span className="td-badge" aria-label={`${waiting} suggested`}>{waiting}</span>}
            </button>
          ))}
        </div>
        <button className="px-btn" onClick={() => setPrinting(true)} title="Print the list, or save it as a PDF" aria-label="Print the to-do list">
          <Icon name="printer" size={13} />
        </button>
        {onClose && (
          <button className="px-btn" onClick={onClose} title="Hide the to-do list" aria-label="Hide the to-do list">
            <Icon name="x" size={12} />
          </button>
        )}
      </header>
      {printing &&
        createPortal(
          <TodoSheet
            name={board.name}
            groups={groups.filter((g) => !g.key.endsWith('done') && g.items.length)}
            tabs={
              board.track === false
                ? []
                : tabs
                    .map((t) => ({ title: t.title.length > 70 ? `${t.title.slice(0, 70).trim()}…` : t.title, items: (t.root.track?.tasks ?? []).filter((x) => x.approved && !x.dismissed && !x.done).map((x) => x.text) }))
                    .filter((t) => t.items.length)
            }
          />,
          document.body,
        )}
      {view === 'tabs' ? (
        <div className="td-body">
          <TabTasks board={board} currentRootId={currentRootId} onOpen={(t) => onOpen?.(t)} />
        </div>
      ) : (
      <div className="td-body">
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
            const dropHere = over && 'group' in over && over.group === g.key;
            return (
              <section
                key={g.key}
                className={`td-group g-${g.key.replace(':', '-')} ${dropHere ? 'over' : ''} ${g.items.length ? '' : 'empty'}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (e.target === e.currentTarget || (e.target as HTMLElement).closest('.td-gh')) !(over && 'group' in over && over.group === g.key) && setOver({ group: g.key });
                }}
                onDrop={(e) => {
                  if ((e.target as HTMLElement).closest('.td-row')) return;
                  e.preventDefault();
                  dragId && place(dragId, { group: g.key });
                  setDragId(null);
                  setOver(null);
                }}
              >
                <div className="td-gh">
                  <button className="td-gt" onClick={() => toggle(g.key)} aria-expanded={!isShut}>
                    <Icon name={isShut ? 'chevronRight' : 'chevronDown'} size={11} />
                    {g.icon}
                    <span>{g.label}</span>
                    <span className="td-gn">{g.items.length}</span>
                  </button>
                  <span className="td-gline" />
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
                {!isShut && (
                  <ul className="td-list">
                    {addTo === g.key && (
                      <li className="td-row td-adding">
                        {g.icon}
                        <GroupAdd onDone={() => setAddTo(null)} onAdd={(v) => add(v, g.set)} />
                      </li>
                    )}
                    {g.items.map(rowFor)}
                    {dragId && !g.items.length && <li className="td-dropzone">Drop here</li>}
                  </ul>
                )}
              </section>
            );
          })
        )}
      </div>
      )}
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
function TodoSheet({ name, groups, tabs }: { name: string; groups: Group[]; tabs: { title: string; items: string[] }[] }) {
  const day = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const total = groups.reduce((n, g) => n + g.items.length, 0) + tabs.reduce((n, t) => n + t.items.length, 0);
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
      {tabs.map((t, i) => (
        <section key={i} className="tdp-group">
          <h2>
            {t.title} <span>{t.items.length}</span>
          </h2>
          <ul>
            {t.items.map((x, j) => (
              <li key={j}>
                <span className="tdp-box" />
                <span className="tdp-text">{x}</span>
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
