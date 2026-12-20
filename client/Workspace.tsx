import { repeatThread } from './Repeats.tsx';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Board, CanvasNode, PermissionMode, TerminalInfo, TurnNode } from '../shared/types.ts';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { Icon, type IconName } from './icons.tsx';
import { useReady } from './review.ts';
import { STAGE_LABEL, threadsOf, type Stage, type ThreadRow } from './status.ts';
import { getSnapshot, onTerminal, request, send, toast, useStore } from './store.ts';
import { ask, timeAgo, useTick } from './ui.tsx';
import { childrenOf, isTurn, pathTo } from './tree.ts';
import { STATE_LABEL, useAgentRows, type AgentState } from './Sidebar.tsx';
import { ClaudeMark } from './marks.tsx';
import { MODES, ModePicker } from './BoardForms.tsx';
import { arrange, setOrder, setPinned, useTabLayout } from './tabOrder.ts';
import { motion, Pop, SPRING, useFlip } from './motion.tsx';

// Chrome's tab group colours, given to the left bar's groups in order.

// The desktop frame: a tab per task along the top, the page in the middle, a status bar below.

export type Pinned = 'stacks' | 'code' | 'map';
export type ActiveTab = Pinned;

const PINNED: { id: Pinned; label: string; icon: IconName }[] = [
  { id: 'stacks', label: 'Agent', icon: 'overview' },
  { id: 'code', label: 'Code', icon: 'code' },
  { id: 'map', label: 'Map', icon: 'grid' },
];

/** The step a thread is at: follow the newest child, staying on the same branch when it goes on. */
export function tipFrom(nodes: Record<string, CanvasNode>, id: string): TurnNode {
  let cur = nodes[id] as TurnNode;
  for (;;) {
    // Never into a pull request's own line, unless that's where you started.
    const kids = childrenOf(nodes, cur.id).filter((k) => !k.forPr || cur.forPr);
    if (!kids.length) return cur;
    cur = kids.find((k) => k.branchId === cur.branchId) ?? kids[kids.length - 1];
  }
}

export function rootOf(nodes: Record<string, CanvasNode>, id: string) {
  return pathTo(nodes, id)[0];
}

// ---------------- the bar along the top: a tab per task ----------------

const urgentStage = (s: Stage) => s === 'needs' || s === 'error' || s === 'failing' || s === 'feedback';
/** Only you finish an agent, by closing it (its tab or the sidebar). A merged pull request or a commit never does. */
export const isFinished = (t: ThreadRow) => !!t.root.completed;

export type StatusKind = 'needs' | 'failed' | 'working' | 'checks' | 'ready' | 'idle' | 'kept' | 'done' | 'discarded';

/** One status for a task, for its icon. */
export function statusKind(t: ThreadRow): StatusKind {
  if (t.root.completed) return t.root.discarded ? 'discarded' : t.root.kept ? 'kept' : 'done';
  // Only what the agent itself is doing counts. Pull request comments and checks never change it.
  if (t.stage === 'needs') return 'needs';
  if (t.stage === 'error') return 'failed';
  if (t.stage === 'working') return 'working';
  return 'ready';
}

/** A small status mark, the same everywhere: a ring when ready, a half circle while working, a check when kept. */
export function StatusIcon({ kind, size = 14, fresh = false }: { kind: StatusKind; size?: number; fresh?: boolean }) {
  const c = 7;
  const body = (() => {
    switch (kind) {
      case 'working':
        return (
          <>
            <circle cx={c} cy={c} r={5.5} fill="none" stroke="currentColor" strokeWidth={1.5} />
            <path d={`M${c} ${c} L${c} 3.5 A3.5 3.5 0 0 1 ${c} 10.5 Z`} fill="currentColor" />
          </>
        );
      case 'checks':
        return (
          <>
            <circle cx={c} cy={c} r={5.5} fill="none" stroke="currentColor" strokeWidth={1.5} strokeDasharray="2 2.2" />
            <circle cx={c} cy={c} r={1.8} fill="currentColor" />
          </>
        );
      case 'ready':
        return (
          <>
            <circle cx={c} cy={c} r={5.5} fill="none" stroke="currentColor" strokeWidth={1.5} />
            <path d={`M${c} ${c} L${c} 3.5 A3.5 3.5 0 1 1 3.5 ${c} Z`} fill="currentColor" />
          </>
        );
      case 'needs':
        return (
          <>
            <circle cx={c} cy={c} r={6.5} fill="currentColor" />
            <path d="M7 3.8v3.9" stroke="var(--si-fg)" strokeWidth={1.6} strokeLinecap="round" />
            <circle cx={7} cy={10} r={0.95} fill="var(--si-fg)" />
          </>
        );
      case 'failed':
      case 'discarded':
        return (
          <>
            <circle cx={c} cy={c} r={6.5} fill="currentColor" />
            <path d="M4.9 4.9l4.2 4.2M9.1 4.9l-4.2 4.2" stroke="var(--si-fg)" strokeWidth={1.5} strokeLinecap="round" />
          </>
        );
      case 'kept':
      case 'done':
        return (
          <>
            <circle cx={c} cy={c} r={6.5} fill="currentColor" />
            <path d="M4.3 7.2l1.8 1.8 3.6-3.8" fill="none" stroke="var(--si-fg)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      default:
        return <circle cx={c} cy={c} r={5.5} fill="none" stroke="currentColor" strokeWidth={1.5} strokeDasharray="2.2 2" />;
    }
  })();
  return (
    <span className={`si si-${kind} ${fresh ? 'fresh' : ''}`} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 14 14" width={size} height={size}>
        {body}
      </svg>
    </span>
  );
}

/** What a task's tab says under its title. */
export function taskWord(t: ThreadRow) {
  if (t.root.completed && t.root.discarded) return 'Discarded';
  if (t.root.completed && t.root.kept) return t.root.kept.mode === 'commit' ? `Kept · ${t.root.kept.commit ?? 'committed'}` : 'Kept in your folder';
  if (t.stage === 'working' || t.stage === 'checking') return `${STAGE_LABEL[t.stage]}…`;
  if (t.stage === 'idle' || t.stage === 'review') return 'Ready to review';
  if (t.stage === 'done' && !t.root.completed) return 'Pull request closed';
  return STAGE_LABEL[t.stage];
}
/** A tab worth a beacon when it's scrolled out of sight: it needs you, or it just finished. */
const alertOf = (t: ThreadRow, ready: Set<string>, nodes: Record<string, CanvasNode>): 'needs' | 'ready' | null => {
  if (isFinished(t)) return null;
  if (urgentStage(t.stage)) return 'needs';
  if (t.stage === 'working' || t.stage === 'checking') return null;
  return Object.values(nodes).some((n) => isTurn(n) && ready.has(n.id) && rootOf(nodes, n.id)?.id === t.root.id) ? 'ready' : null;
};


export function TaskTabs({
  board,
  currentRootId,
  view,
  onPick,
  onNew,
  onView,
  onSearch,
  changesOn,
  onChanges,
  onSplit,
  canSplit,
  todoOn,
  todoCount,
  onTodo,
  bare,
}: {
  /** No strip: the sidebar is the tabs. Keys, History and the close events still work. */
  bare?: boolean;
  board: Board;
  currentRootId: string | null;
  view: ActiveTab | '';
  onPick: (root: TurnNode) => void;
  onNew: () => void;
  onView: (v: ActiveTab) => void;
  onSearch: () => void;
  changesOn: boolean;
  onChanges: () => void;
  onSplit: () => void;
  canSplit: boolean;
  todoOn: boolean;
  todoCount: number;
  onTodo: () => void;
}) {
  useTick();
  const { nodes, branches, boards } = useStore();
  const ready = useReady();
  const threads = useMemo(() => threadsOf(nodes, branches, boards, ready, board.id), [nodes, branches, boards, ready, board.id]);
  // The tabs are this project's agents in the sidebar: every task not yet done. A finished task
  // (opened from History, or just marked done) shows as a tab only while you're on it.
  const current = threads.find((t) => t.root.id === currentRootId);
  const live = threads.filter((t) => !isFinished(t)).sort((a, b) => a.root.createdAt - b.root.createdAt);
  const layout = useTabLayout();
  const pins = layout.pins[board.id] ?? [];
  const open = arrange(board.id, [...live, ...(current && isFinished(current) ? [current] : [])], (t) => t.root.id);
  const pinned = (t: ThreadRow) => pins.includes(t.root.id);
  // Move a tab within its group (pinned or not): to another tab's place, or one step left/right.
  const moveTo = (id: string, targetId: string, after: boolean) => {
    if (id === targetId) return;
    const t = open.find((x) => x.root.id === id);
    const target = open.find((x) => x.root.id === targetId);
    if (!t || !target || pinned(t) !== pinned(target)) return;
    const group = open.filter((x) => pinned(x) === pinned(t)).map((x) => x.root.id).filter((x) => x !== id);
    group.splice(group.indexOf(targetId) + (after ? 1 : 0), 0, id);
    if (pinned(t)) {
      for (const x of [...pins]) setPinned(board.id, x, false);
      for (const x of group) setPinned(board.id, x, true);
    } else setOrder(board.id, group);
  };
  const step = (t: ThreadRow, dir: -1 | 1) => {
    const group = open.filter((x) => pinned(x) === pinned(t));
    const i = group.findIndex((x) => x.root.id === t.root.id);
    const other = group[i + dir];
    if (other) moveTo(t.root.id, other.root.id, dir === 1);
  };
  const [drag, setDrag] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const history = threads.filter(isFinished).sort((a, b) => (b.root.discarded ?? b.root.kept?.at ?? b.at) - (a.root.discarded ?? a.root.kept?.at ?? a.at));
  const alerts = new Map(open.map((t) => [t.root.id, alertOf(t, ready, nodes)]));
  // Lines each agent has changed, shown git-style on its tab.
  const strip = useRef<HTMLDivElement>(null);
  // Tabs slide over when one opens, closes, moves or is pinned.
  useFlip(strip, open.map((t) => t.root.id + (pinned(t) ? '*' : '')).join());
  const [edges, setEdges] = useState<{ left: string[]; right: string[] }>({ left: [], right: [] });
  const [histAt, setHistAt] = useState<{ x: number; bottom: number } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; t: ThreadRow } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Hovering a tab: its agent lights up in the left bar. AgentPeek shows what it's about.
  const peekAt = (t: ThreadRow | null) => dispatchEvent(new CustomEvent('forkspace:peek', { detail: t?.root.id ?? null }));
  useEffect(() => () => void dispatchEvent(new CustomEvent('forkspace:peek', { detail: null })), []);
  // Tabs from the keyboard, like a browser: ⌘1 to ⌘8 for a tab, ⌘9 for the last,
  // ⌃Tab and ⌃⇧Tab (or ⌘⇧] and ⌘⇧[) for the next and previous.
  const keyTabs = useRef({ open, currentRootId, onPick, nodes });
  keyTabs.current = { open, currentRootId, onPick, nodes };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const { open, currentRootId, onPick, nodes } = keyTabs.current;
      if (!open.length) return;
      const go = (t: ThreadRow | undefined) => t && (e.preventDefault(), onPick(tipFrom(nodes, t.root.id)));
      const at = open.findIndex((t) => t.root.id === currentRootId);
      const step = (d: number) => go(open[(Math.max(at, 0) + d + open.length) % open.length]);
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^Digit[1-9]$/.test(e.code)) {
        const n = Number(e.code.slice(5));
        return go(n === 9 ? open[open.length - 1] : open[n - 1]);
      }
      if (e.ctrlKey && e.key === 'Tab') return step(e.shiftKey ? -1 : 1);
      if (e.metaKey && e.shiftKey && (e.code === 'BracketRight' || e.code === 'BracketLeft')) return step(e.code === 'BracketRight' ? 1 : -1);
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  // The sidebar's History link opens the same list.
  useEffect(() => {
    const on = (e: Event) => setHistAt((cur) => (cur ? null : (e as CustomEvent<{ x: number; bottom: number }>).detail));
    addEventListener('forkspace:history', on);
    return () => removeEventListener('forkspace:history', on);
  }, []);
  const measure = () => {
    const el = strip.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const left: string[] = [];
    const right: string[] = [];
    el.querySelectorAll<HTMLElement>('.tk[data-alert]').forEach((b) => {
      const r = b.getBoundingClientRect();
      // Even half hidden counts: the beacon is what says it's there.
      if (r.left < box.left - 8) left.push(b.dataset.id!);
      else if (r.right > box.right + 8) right.push(b.dataset.id!);
    });
    setEdges((e) => (e.left.join() === left.join() && e.right.join() === right.join() ? e : { left, right }));
  };
  const alertKey = open.map((t) => `${t.root.id}:${alerts.get(t.root.id) ?? ''}`).join();
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [alertKey]);
  useEffect(() => {
    const el = strip.current?.querySelector('.tk.on') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [currentRootId]);
  // ← → move between tasks, like switching browser tabs.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // ⌘⇧[ and ⌘⇧] : previous and next tab, from anywhere (like a browser or an editor).
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        e.preventDefault();
        const at = open.findIndex((t) => t.root.id === currentRootId);
        const next = open[(at + (e.code === 'BracketRight' ? 1 : -1) + open.length) % open.length];
        if (next) onPick(tipFrom(nodes, next.root.id));
        return;
      }
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.metaKey || e.ctrlKey || e.altKey || view !== 'stacks') return;
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable], .cm-editor, .xterm')) return;
      const at = open.findIndex((t) => t.root.id === currentRootId);
      const next = open[e.key === 'ArrowRight' ? Math.min(open.length - 1, at + 1) : Math.max(0, at - 1)];
      if (next && next.root.id !== currentRootId) (e.preventDefault(), onPick(tipFrom(nodes, next.root.id)));
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });
  // Turns the wheel into sideways scrolling, so a mouse can move along the tabs.
  const onWheel = (e: React.WheelEvent) => {
    if (strip.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) strip.current.scrollLeft += e.deltaY;
  };
  const show = (ids: string[]) => {
    const el = strip.current?.querySelector(`.tk[data-id="${ids[0]}"]`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  };
  const beacon = (side: 'left' | 'right') => {
    const ids = edges[side];
    if (!ids.length) return null;
    const needs = ids.filter((id) => alerts.get(id) === 'needs');
    const fresh = ids.length - needs.length;
    const list = needs.length ? needs : ids;
    const text = [needs.length ? `${needs.length} need${needs.length === 1 ? 's' : ''} you` : '', fresh ? `${fresh} ready` : ''].filter(Boolean).join(' · ');
    return (
      <div className={`tk-edge ${side}`}>
        <button className={`tk-beacon ${needs.length ? 'needs' : 'ready'}`} onClick={() => show(list)} title={`Show ${needs.length ? 'what needs you' : 'what finished'}`}>
          {side === 'left' && <Icon name="chevronLeft" size={12} />}
          <span className="tk-pulse" />
          {text}
          {side === 'right' && <Icon name="chevronRight" size={12} />}
        </button>
      </div>
    );
  };
  // Closing a tab: a finished task just leaves the tabs (it's in History); a live one is marked
  // done first. Either way, the tab next to it opens. An agent still at work asks first: an ×
  // is easy to hit by mistake.
  const close = async (t: ThreadRow, discard = false) => {
    const k = statusKind(t);
    if (k === 'working' || k === 'needs') {
      const yes = await ask({
        title: k === 'working' ? 'This agent is still working' : 'This agent is waiting on you',
        body: `“${t.title.length > 60 ? `${t.title.slice(0, 59)}…` : t.title}” ${discard ? 'is discarded' : 'is marked done'} and moves to History. Closing doesn't stop the agent; you can reopen it there.`,
        ok: discard ? 'Discard' : 'Close it',
        cancel: 'Keep it open',
        danger: true,
      });
      if (!yes) return;
    }
    const at = open.findIndex((x) => x.root.id === t.root.id);
    const rest = open.filter((x) => x.root.id !== t.root.id);
    setPinned(board.id, t.root.id, false);
    if (discard) {
      send({ type: 'setDiscarded', nodeId: t.root.id, discarded: true });
      toast('Discarded. It’s in History.');
    } else if (!isFinished(t)) {
      send({ type: 'setCompleted', nodeId: t.root.id, completed: true });
      toast('Marked done. It’s in History.');
    }
    if (t.root.id === currentRootId) {
      const next = rest[Math.min(at, rest.length - 1)];
      if (next) onPick(tipFrom(nodes, next.root.id));
      else onNew();
    }
    // Its pane goes too.
    dispatchEvent(new CustomEvent('forkspace:task-closed', { detail: t.root.id }));
  };
  // Closing from the sidebar closes the tab the same way.
  const closeRef = useRef(close);
  closeRef.current = close;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  useEffect(() => {
    const on = (e: Event) => {
      const { rootId, discard } = (e as CustomEvent<{ rootId: string; discard?: boolean }>).detail;
      const t = threadsRef.current.find((x) => x.root.id === rootId);
      if (t) return closeRef.current(t, discard);
      // An agent from another project (the left bar lists them all): no tab here to close, so
      // just mark it done or discard it.
      const n = getSnapshot().nodes[rootId] as TurnNode | undefined;
      if (n) setPinned(n.boardId, rootId, false);
      send(discard ? { type: 'setDiscarded', nodeId: rootId, discarded: true } : { type: 'setCompleted', nodeId: rootId, completed: true });
      toast(discard ? 'Discarded. It’s in History.' : 'Marked done. It’s in History.');
    };
    addEventListener('forkspace:close-task', on);
    return () => removeEventListener('forkspace:close-task', on);
  }, []);
  // Right-click a tab: what a browser tab offers, plus what a task can do.
  const menuFor = (t: ThreadRow): MenuItem[] => {
    const done = isFinished(t);
    const group = open.filter((x) => pinned(x) === pinned(t));
    const gi = group.findIndex((x) => x.root.id === t.root.id);
    return [
      { label: pinned(t) ? 'Unpin tab' : 'Pin tab', icon: 'pin', hint: pinned(t) ? undefined : 'stays at the left', onClick: () => setPinned(board.id, t.root.id, !pinned(t)) },
      { label: 'Move left', icon: 'chevronLeft', disabled: gi <= 0, onClick: () => step(t, -1) },
      { label: 'Move right', icon: 'chevronRight', disabled: gi >= group.length - 1, onClick: () => step(t, 1) },
      'sep',
      { label: 'Repeat on a schedule…', icon: 'clock', onClick: () => repeatThread(nodes, t.root.id) },
      { label: 'Rename', icon: 'note', onClick: () => setRenaming(t.root.id) },
      { label: 'Copy title', icon: 'copy', onClick: () => navigator.clipboard?.writeText(t.title).then(() => toast('Title copied'), () => toast('Could not copy', 'error')) },
      'sep',
      ...(done
        ? [{ label: 'Reopen', icon: 'refresh' as const, onClick: () => send({ type: 'setCompleted', nodeId: t.root.id, completed: false }) }]
        : [
            { label: 'Mark done', icon: 'check' as const, onClick: () => send({ type: 'setCompleted', nodeId: t.root.id, completed: true }) },
            {
              label: 'Discard',
              icon: 'trash' as const,
              danger: true,
              onClick: () => close(t, true),
            },
          ]),
      'sep',
      { label: 'Close tab', icon: 'x', hint: done ? undefined : 'marks it done', onClick: () => close(t) },
    ];
  };
  const rename = (t: ThreadRow, title: string) => {
    setRenaming(null);
    if (title.trim() && title.trim() !== t.title) send({ type: 'setTitle', nodeId: t.root.id, title: title.trim() });
  };
  const openFromHistory = (t: ThreadRow) => onPick(tipFrom(nodes, t.root.id));
  if (bare)
    return (
      <>
        {tabMenu && <ContextMenu x={tabMenu.x} y={tabMenu.y} items={menuFor(tabMenu.t)} onClose={() => setTabMenu(null)} />}
        {histAt && <HistoryPanel at={histAt} rows={history} openIds={new Set(open.map((t) => t.root.id))} onOpen={openFromHistory} onClose={() => setHistAt(null)} />}
      </>
    );
  return (
    <header className="ws-tabs tk-bar">
      <div className="tk-wrap">
        {beacon('left')}
        <div className="tk-strip" ref={strip} onScroll={measure} onWheel={onWheel} role="tablist" aria-label="Tasks">
          {open.map((t) => {
            const on = view === 'stacks' && t.root.id === currentRootId;
            const alert = alerts.get(t.root.id);
            return (
              <div
                key={t.root.id}
                data-flip={t.root.id}
                className={`tk ${on ? 'on' : ''} stage-${t.stage} ${isFinished(t) ? 'done' : ''} ${t.root.discarded ? 'discarded' : ''} ${pinned(t) ? 'pinned' : ''} ${drag === t.root.id ? 'dragging' : ''} ${dropAt?.id === t.root.id ? (dropAt.after ? 'drop-r' : 'drop-l') : ''}`}
                data-id={t.root.id}
                data-alert={alert ?? undefined}
                draggable={renaming !== t.root.id}
                onDragStart={(e) => {
                  setDrag(t.root.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', t.root.id);
                }}
                onDragOver={(e) => {
                  const d = open.find((x) => x.root.id === drag);
                  if (!drag || drag === t.root.id || !d || pinned(d) !== pinned(t)) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientX > r.left + r.width / 2;
                  if (dropAt?.id !== t.root.id || dropAt.after !== after) setDropAt({ id: t.root.id, after });
                }}
                onDragLeave={() => dropAt?.id === t.root.id && setDropAt(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag && dropAt) moveTo(drag, dropAt.id, dropAt.after);
                  setDrag(null);
                  setDropAt(null);
                }}
                onDragEnd={() => (setDrag(null), setDropAt(null))}
                onMouseEnter={() => !drag && peekAt(t)}
                onMouseLeave={() => peekAt(null)}
                data-peek={renaming === t.root.id ? undefined : t.root.id}
              >
                {/* The open tab's surface glides to whichever tab you open. */}
                {on && <motion.span layoutId={`tk-surface-${board.id}`} className="tk-surface" transition={SPRING} aria-hidden />}
                <button
                  className="tk-main"
                  role="tab"
                  aria-selected={on}
                  onClick={() => renaming !== t.root.id && onPick(tipFrom(nodes, t.root.id))}
                  onContextMenu={(e) => (e.preventDefault(), setTabMenu({ x: e.clientX, y: e.clientY, t }))}
                  onAuxClick={(e) => e.button === 1 && isFinished(t) && close(t)}
                >
                  <span className="tk-title">
                    <ClaudeMark size={13} />
                    {renaming === t.root.id ? (
                      <input
                        className="tk-rename"
                        defaultValue={t.title}
                        autoFocus
                        onFocus={(e) => e.currentTarget.select()}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') rename(t, e.currentTarget.value);
                          if (e.key === 'Escape') setRenaming(null);
                        }}
                        onBlur={(e) => rename(t, e.currentTarget.value)}
                        aria-label="Task name"
                      />
                    ) : (
                      <TabTitle text={t.title} />
                    )}
                    <TabState kind={statusKind(t)} ready={alert === 'ready'} />
                  </span>
                </button>
                {!pinned(t) && (
                  <button className="tk-x" onClick={() => close(t)} title={isFinished(t) ? 'Close tab (it stays in History)' : 'Mark done and close'} aria-label={`Close ${t.title}`}>
                    <Icon name="x" size={11} />
                  </button>
                )}
              </div>
            );
          })}
          <button className="tk-new" onClick={onNew} title="New task" aria-label="New task">
            <Icon name="plus" size={15} />
          </button>
        </div>
        {beacon('right')}
      </div>
      <div className="tk-tools">
        {view === 'stacks' && (
          <>
            <button className="tk-act" onClick={onSplit} disabled={!canSplit} title="Split: show another agent beside this one" aria-label="Split">
              <Icon name="split" size={14} />
            </button>
            <button className={`tk-act ${changesOn ? 'on' : ''}`} onClick={onChanges} disabled={!canSplit} title="Changes: what the focused agent changed (])" aria-label="Changes">
              <Icon name="changes" size={14} />
            </button>
          </>
        )}
        {view === 'stacks' && (
          <button className={`tk-act ${todoOn ? 'on' : ''}`} onClick={onTodo} title={`To-do: one list for all your projects${todoCount ? ` (${todoCount} open)` : ''}`} aria-label="To-do">
            <Icon name="list" size={14} />
            {todoCount > 0 && <span className="tk-act-n">{todoCount}</span>}
          </button>
        )}
        <span className="tk-sep" />
        <div className="tk-views" role="tablist" aria-label="Views">
          {PINNED.map((p, i) => (
            <button key={p.id} role="tab" aria-selected={view === p.id} className={`tk-view ${view === p.id ? 'on' : ''}`} onClick={() => onView(p.id)} title={`${p.label} (${i + 1})`} aria-label={p.label}>
              <Icon name={p.icon} size={13} />
            </button>
          ))}
        </div>
      </div>
      {tabMenu && <ContextMenu x={tabMenu.x} y={tabMenu.y} items={menuFor(tabMenu.t)} onClose={() => setTabMenu(null)} />}
      {histAt && <HistoryPanel at={histAt} rows={history} openIds={new Set(open.map((t) => t.root.id))} onOpen={openFromHistory} onClose={() => setHistAt(null)} />}
    </header>
  );
}

/** Split, Changes, To-do and the views, in the status line now that there's no bar at the top. */
export function ViewTools({ view, onView, changesOn, onChanges, onSplit, canSplit, todoOn, todoCount, onTodo }: { view: ActiveTab | ''; onView: (v: ActiveTab) => void; changesOn: boolean; onChanges: () => void; onSplit: () => void; canSplit: boolean; todoOn: boolean; todoCount: number; onTodo: () => void }) {
  return (
    <div className="dock-tools">
      {view === 'stacks' && (
        <>
          <button className="dock-btn" onClick={onSplit} disabled={!canSplit} title="Split: show another agent beside this one" aria-label="Split">
            <Icon name="split" size={13} />
          </button>
          <button className={`dock-btn ${changesOn ? 'on' : ''}`} onClick={onChanges} disabled={!canSplit} title="Changes: what the focused agent changed (])" aria-label="Changes">
            <Icon name="changes" size={13} />
          </button>
          <button className={`dock-btn ${todoOn ? 'on' : ''}`} onClick={onTodo} title={`To-do: one list for all your projects${todoCount ? ` (${todoCount} open)` : ''}`} aria-label="To-do">
            <Icon name="list" size={13} />
            {todoCount > 0 && <span className="dock-n">{todoCount}</span>}
          </button>
          <span className="dock-sep" />
        </>
      )}
      <div className="dock-views" role="tablist" aria-label="Views">
        {PINNED.map((p, i) => (
          <button key={p.id} role="tab" aria-selected={view === p.id} className={`dock-btn ${view === p.id ? 'on' : ''}`} onClick={() => onView(p.id)} title={`${p.label} (${i + 1})`} aria-label={p.label}>
            <Icon name={p.icon} size={13} />
          </button>
        ))}
      </div>
      <span className="dock-sep" />
    </div>
  );
}

/**
 * Every finished task: kept, done or discarded. Click one to look at it; the list stays put. Reopen puts one back to work; Delete for good is the only real delete.
 */
function HistoryPanel({ at, rows, openIds, onOpen, onClose }: { at: { x: number; bottom: number }; rows: ThreadRow[]; openIds: Set<string>; onOpen: (t: ThreadRow) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.tk-tool, .sb-link') && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('mousedown', down);
    addEventListener('keydown', key);
    return () => (removeEventListener('mousedown', down), removeEventListener('keydown', key));
  }, []);
  const shown = rows.filter((t) => !q.trim() || t.title.toLowerCase().includes(q.trim().toLowerCase()));
  const when = (t: ThreadRow) => timeAgo(t.root.discarded ?? t.root.kept?.at ?? t.at);
  const forget = (t: ThreadRow) => {
    if (!confirm(`Delete “${t.title}” for good?\n\nIts steps and its copy of the code are removed. This can’t be undone.`)) return;
    send({ type: 'deleteNodes', ids: [t.root.id] });
  };
  return (
    <div className="hp" ref={box} style={{ left: at.x, bottom: at.bottom }} role="dialog" aria-label="History">
      <div className="hp-head">
        <b>History</b>
        <span>{rows.length} finished</span>
      </div>
      {rows.length > 6 && (
        <div className="hp-find">
          <Icon name="search" size={13} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task" />
        </div>
      )}
      <div className="hp-list">
        {!shown.length && <div className="hp-empty">{rows.length ? 'Nothing matches.' : 'Tasks you keep, finish or discard land here.'}</div>}
        {shown.map((t) => (
          <div key={t.root.id} className={`hp-row ${t.root.discarded ? 'discarded' : t.root.kept ? 'kept' : ''}`}>
            <button className="hp-main" onClick={() => onOpen(t)} title="Open as a tab">
              <StatusIcon kind={statusKind(t)} size={15} />
              <span className="hp-text">
                <span className="hp-title">{t.title}</span>
                <span className="hp-sub">
                  {taskWord(t)} · {when(t)}
                </span>
              </span>
              {openIds.has(t.root.id) && <span className="hp-open">open</span>}
            </button>
            <button className="hp-act" onClick={() => send({ type: 'setCompleted', nodeId: t.root.id, completed: false })} title="Reopen: put it back with your tasks">
              <Icon name="refresh" size={13} />
            </button>
            <button className="hp-act danger" onClick={() => forget(t)} title="Delete for good">
              <Icon name="trash" size={13} />
            </button>
          </div>
        ))}
      </div>
      <div className="hp-foot">Click to open as a tab. Open as many as you like.</div>
    </div>
  );
}

// ---------------- the status bar along the bottom ----------------

/** What runs in this project's terminals (a dev server, say), so you know with the panel hidden. */
function useTermBusy(boardId?: string) {
  const { connected } = useStore();
  const [busy, setBusy] = useState('');
  useEffect(() => {
    setBusy('');
    if (!boardId || !connected) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const look = () =>
      request<TerminalInfo[]>({ type: 'termList', boardId }).then(
        (l) => !gone && setBusy(l.filter((t) => t.exited === undefined && (t.busy || t.running)).map((t) => t.cmd || t.running || 'a command').join(', ')),
        () => {},
      );
    void look();
    // A moment later, so quick commands don't make it blink.
    const off = onTerminal((m) => {
      if (m.type === 'termData') return;
      clearTimeout(wait);
      wait = setTimeout(look, 700);
    });
    return () => ((gone = true), clearTimeout(wait), off());
  }, [boardId, connected]);
  return busy;
}

export function Dock({
  board,
  agents,
  termOpen,
  onAgent,
  onTerminal,
  onSearch,
  onBoardSettings,
  sidebarHidden,
  onShowSidebar,
  onPick,
  extra,
  gitBranch,
  onKeys,
}: {
  gitBranch?: string;
  onKeys: () => void;
  board: Board | null;
  agents: TurnNode[];
  termOpen: boolean;
  onAgent: (t: TurnNode) => void;
  onTerminal: () => void;
  onSearch: () => void;
  onBoardSettings: () => void;
  sidebarHidden: boolean;
  onShowSidebar: () => void;
  onPick: (tip: TurnNode) => void;
  extra?: ReactNode;
}) {
  const { connected } = useStore();
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const busy = useTermBusy(board?.id);
  // Switch the approval mode right from the bar.
  const [modeAt, setModeAt] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!modeAt) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setModeAt(null);
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [modeAt]);
  const pickMode = (b: Board, m: PermissionMode) => {
    setModeAt(null);
    if (m === b.permissionMode) return;
    if (m === 'bypassPermissions' && !confirm('Full access: agents never ask, even before risky steps. Use it only in throwaway folders. Turn it on?')) return;
    send({ type: 'updateBoard', id: b.id, patch: { permissionMode: m } });
    const x = MODES.find((y) => y.value === m)!;
    toast(`${b.name}: ${x.label}. ${x.hint}.`);
  };
  return (
    <footer className="dock">
      {menu && <ContextMenu x={menu.x} y={menu.y} above items={menu.items} onClose={() => setMenu(null)} />}
      {board &&
        createPortal(
          <>
            {modeAt && <div className="mode-pop-veil" onMouseDown={() => setModeAt(null)} />}
            <Pop show={!!modeAt} className="mode-pop" style={modeAt ? { left: modeAt.left, bottom: modeAt.bottom } : undefined}>
              <div className="mode-pop-h">How much agents in {board.name} do without asking</div>
              <ModePicker value={board.permissionMode} onChange={(m) => pickMode(board, m)} />
            </Pop>
          </>,
          document.body,
        )}
      {sidebarHidden && (
        <button className="dock-btn" onClick={onShowSidebar} title="Show sidebar (⌘\)" aria-label="Show sidebar">
          <Icon name="sidebar" size={13} />
        </button>
      )}
      <span className="dock-txt" title={connected ? 'Connected' : 'Reconnecting'}>
        <span className={`conn ${connected ? 'on' : ''}`} />
      </span>
      {board && (
        <span className="dock-txt mono" title={board.cwd}>
          {board.name}
        </span>
      )}
      {board && gitBranch && (
        <span className="dock-txt mono dock-branch" title={`Git branch of the agent you're on: ${gitBranch}`}>
          <Icon name="branch" size={11} />
          {gitBranch}
        </span>
      )}
      {board && (
        <button
          className={`dock-btn mode ${board.permissionMode === 'go' ? 'go' : board.permissionMode === 'bypassPermissions' ? 'danger' : ''}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setModeAt(modeAt ? null : { left: r.left, bottom: innerHeight - r.top + 6 });
          }}
          title="How much agents in this project do without asking. Click to change"
        >
          <Icon name={board.permissionMode === 'go' ? 'spark' : 'shield'} size={12} /> {board.permissionMode === 'go' ? 'Go mode' : MODES.find((m) => m.value === board.permissionMode)?.label}
        </button>
      )}
      <DockStates onPick={onPick} />
      <span className="spacer" />
      {extra}
      <button className={`dock-btn ${termOpen ? 'on' : ''}`} onClick={onTerminal} title={`Terminal (Ctrl+\`)${busy ? `\nRunning: ${busy}` : ''}`}>
        <Icon name="terminal" size={13} /> Terminal
        {busy && <i className="term-dot" aria-label="Running" />}
      </button>
      <button className="dock-btn dock-keys" onClick={onKeys} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
        <kbd>?</kbd>
      </button>
      <button className="dock-btn dock-keys" onClick={onSearch} title="Commands and search">
        <kbd>⌘K</kbd>
      </button>
    </footer>
  );
}

/** The status line's count of agents by state; each one opens the first agent in it. */
function DockStates({ onPick }: { onPick: (tip: TurnNode) => void }) {
  const { nodes } = useStore();
  const rows = useAgentRows();
  if (!rows.length) return null;
  const shown = (['needs', 'failed', 'ready', 'checks', 'working'] as AgentState[]).map((st) => [st, rows.filter((t) => t.state === st)] as const).filter(([, l]) => l.length);
  return (
    <>
      {shown.map(([st, list]) => (
        <button key={st} className={`dock-btn dock-state st-${st}`} onClick={() => onPick(tipFrom(nodes, list[0].root.id))} title={list.map((t) => t.title).join('\n')}>
          <span className="dock-state-dot" />
          {list.length} {st === 'needs' ? (list.length === 1 ? 'needs you' : 'need you') : st === 'checks' ? 'with checks running' : STATE_LABEL[st].toLowerCase()}
        </button>
      ))}

    </>
  );
}

/** After a tab's title: a spinner while working, amber when it needs you, blue when it's ready, red when it failed. */
function TabState({ kind, ready }: { kind: StatusKind; ready: boolean }) {
  if (kind === 'working') return <span className="tx-spin tk-st" title="Working" />;
  if (kind === 'needs') return <span className="tk-st dot needs" title="Needs you" />;
  if (kind === 'failed') return <span className="tk-st dot failed" title="Failed" />;
  if (kind === 'checks') return <span className="tk-st dot checks" title="GitHub checks are running on its pull request" />;
  if (ready) return <span className="tk-st dot ready" title="Ready" />;
  return null;
}

/** Lines added and removed, git style: +12 −3. A side that's zero is left out. */
export function Diff({ d, className }: { d: { ins: number; del: number }; className: string }) {
  return (
    <span className={className} aria-label={`${d.ins} lines added, ${d.del} removed`}>
      {d.ins > 0 && <span className="add">+{d.ins}</span>}
      {d.del > 0 && <span className="del">−{d.del}</span>}
    </span>
  );
}

/** A tab's title. It fades at the tab's end only when it doesn't fit, so a short title never loses its last letters. */
function TabTitle({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOver(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <span ref={ref} className={'ellipsis' + (over ? ' over' : '')}>
      {text}
    </span>
  );
}
