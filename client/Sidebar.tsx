import { useEffect, useMemo, useRef, useState } from 'react';
import type { Board, TurnNode } from '../shared/types.ts';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { Icon, type IconName } from './icons.tsx';
import { useReady } from './review.ts';
import { diffTotals, prStage, prsOf, threadsOf, type ThreadRow } from './status.ts';
import { request, send, toast, useStore } from './store.ts';
import { useTick } from './ui.tsx';
import { Diff, isFinished, rootOf, statusKind, tipFrom } from './Workspace.tsx';
import { isLive, isTurn } from './tree.ts';
import { arrange, setOrder, setPinned, useTabLayout } from './tabOrder.ts';
import { subagentsIn, subRunning } from './Pane.tsx';
import type { PrInfo, TurnEvent } from '../shared/types.ts';
import { ClaudeMark, ProjectMark } from './marks.tsx';
import { Collapse, motion, useFlip } from './motion.tsx';

// The left rail: one tree. Home first, then your projects in a fixed order, each with its agents
// under it. Opening something never moves anything: only you fold a project or reorder agents.
// Pages and settings sit at the bottom.

export { boardHue } from './marks.tsx';

const secs = (ms: number) => (ms < 60000 ? `${Math.floor(ms / 1000)}s` : `${Math.floor(ms / 60000)}m`);
/** A short age: <1m, 4m, 3h, 2d. */
const age = (at: number) => {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return '<1m';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

type Page = 'board' | 'concepts' | 'notes' | 'work' | 'journal';
const OPEN_KEY = 'forkspace:sb-open';

/** Close a task everywhere: its tab, its pane, and the list (it's marked done, or discarded). */
export const closeTask = (rootId: string, discard = false) => dispatchEvent(new CustomEvent('forkspace:close-task', { detail: { rootId, discard } }));

/** Where an agent stands, most urgent first: it needs you, it failed, it finished and you haven't
 * looked, it's working, or it's resting. */
export type AgentState = 'needs' | 'failed' | 'ready' | 'checks' | 'working' | 'idle';
export const STATE_ORDER: AgentState[] = ['needs', 'failed', 'ready', 'working', 'checks', 'idle'];
export const STATE_LABEL: Record<AgentState, string> = { needs: 'Needs you', failed: 'Failed', ready: 'Ready', checks: 'Checks', working: 'Working', idle: 'Idle' };
export type AgentRow = ThreadRow & { state: AgentState };
/** Under way: the agent is working or waiting on you mid-work, or one of its pull requests is still open. */
const underWay = (t: AgentRow) => t.state === 'working' || t.state === 'needs' || t.branches.some((b) => prsOf(b.branch).some((p) => p.state === 'OPEN'));

/** Every open agent on every project, with its state, most urgent first. */
export function useAgentRows(): AgentRow[] {
  const { nodes, branches, boards } = useStore();
  const ready = useReady();
  return useMemo(() => {
    const readyRoots = new Set<string>();
    for (const id of ready) if (isTurn(nodes[id])) readyRoots.add(rootOf(nodes, id)?.id ?? '');
    return threadsOf(nodes, branches, boards, ready)
      .filter((t) => !isFinished(t) && t.root.boardId)
      .map((t): AgentRow => {
        const k = statusKind(t);
        const state: AgentState = k === 'needs' ? 'needs' : k === 'failed' ? 'failed' : k === 'working' ? 'working' : readyRoots.has(t.root.id) ? 'ready' : k === 'checks' ? 'checks' : 'idle';
        return { ...t, state };
      })
      .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || b.at - a.at);
  }, [nodes, branches, boards, ready]);
}

export function Sidebar({
  board,
  currentRootId,
  page,
  counts,
  onBoard,
  onPick,
  onPickBeside,
  onNew,
  onNewBoard,
  onBoardSettings,
  onSearch,
  onPage,
  onHistory,
  onSettings,
  onCollapse,
}: {
  board: Board | null;
  currentRootId: string | null;
  page: Page;
  counts: { work: number; notes: number };
  onBoard: (id: string) => void;
  onPick: (tip: TurnNode) => void;
  onPickBeside: (tip: TurnNode) => void;
  onNew: (boardId?: string) => void;
  onNewBoard: () => void;
  onBoardSettings: (id: string) => void;
  onSearch: () => void;
  onPage: (p: 'work' | 'notes' | 'journal') => void;
  onHistory: () => void;
  onSettings: () => void;
  onCollapse: () => void;
}) {
  useTick();
  const { nodes, boards } = useStore();
  const rows = useAgentRows();
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const layout = useTabLayout();
  // Renaming an agent here, where the whole name fits, instead of on a squeezed tab at the top.
  const [renaming, setRenamingNow] = useState<string | null>(null);
  const renameAt = useRef(0);
  const setRenaming = (id: string | null) => ((renameAt.current = id ? Date.now() : 0), setRenamingNow(id));
  const rename = (t: AgentRow, title: string) => {
    setRenaming(null);
    if (title.trim() && title.trim() !== t.title) send({ type: 'setTitle', nodeId: t.root.id, title: title.trim() });
  };
  const nameBox = (t: AgentRow, cls: string) => (
    <input
      className={`sb-rename ${cls}`}
      defaultValue={t.title}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') rename(t, e.currentTarget.value);
        if (e.key === 'Escape') setRenaming(null);
      }}
      onKeyUp={(e) => e.preventDefault()}
      onBlur={(e) => {
        // Opening the agent (the double-click's first click) moves focus to its message box: take it back.
        const box = e.currentTarget;
        if (Date.now() - renameAt.current < 500) return void setTimeout(() => box.isConnected && box.focus(), 0);
        rename(t, box.value);
      }}
      aria-label="Agent name"
    />
  );
  // The agent whose tab you're hovering at the top: lit up here, so you know which one it is.
  const [peek, setPeek] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setPeek((e as CustomEvent<string | null>).detail);
    addEventListener('forkspace:peek', on);
    return () => removeEventListener('forkspace:peek', on);
  }, []);
  useEffect(() => {
    if (peek) document.querySelector(`.sb :is(.sb-agent, .sb-pinned)[data-root="${CSS.escape(peek)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [peek]);
  // The agent on screen is always in view on the left, highlighted, whichever tab you came from.
  useEffect(() => {
    const t = setTimeout(() => document.querySelector('.sb :is(.sb-agent, .sb-pinned).on')?.scrollIntoView({ block: 'nearest' }), 50);
    return () => clearTimeout(t);
  }, [currentRootId]);
  // The ⋯ on a row opens the same menu as a right-click, under the button.
  const more = (e: React.MouseEvent, items: MenuItem[]) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4, items });
  };

  const diffs = useMemo(() => diffTotals(nodes), [nodes]);
  // State labels pop in when they change, not on first paint.
  const settled = useRef(false);
  useEffect(() => void (settled.current = true), []);
  const byBoard = new Map<string, AgentRow[]>();
  for (const t of rows) byBoard.set(t.root.boardId, [...(byBoard.get(t.root.boardId) ?? []), t]);
  const count = (st: AgentState) => rows.filter((t) => t.state === st).length;
  // Sub-agents at work right now, under the agent that started them.
  const subsOf = useMemo(() => {
    const m = new Map<string, Extract<TurnEvent, { t: 'tool' }>[]>();
    for (const n of Object.values(nodes)) {
      if (!isTurn(n) || !isLive(n)) continue;
      // Every sub-agent of a working agent stays listed, with how it's doing, until the agent is done.
      const subs = subagentsIn(n.events);
      if (!subs.length) continue;
      const r = rootOf(nodes, n.id)?.id;
      if (r) m.set(r, [...(m.get(r) ?? []), ...subs]);
    }
    return m;
  }, [nodes]);

  const boardMenu = (b: Board): MenuItem[] => [
    { label: 'Open', icon: 'folder', onClick: () => onBoard(b.id) },
    { label: 'Helper agents…', icon: 'agents', onClick: () => dispatchEvent(new CustomEvent('forkspace:subagents', { detail: b.id })) },
    { label: 'Project settings', icon: 'settings', onClick: () => onBoardSettings(b.id) },
    { label: 'Copy folder path', icon: 'copy', onClick: () => navigator.clipboard?.writeText(b.cwd).then(() => toast('Path copied'), () => toast('Could not copy', 'error')) },
  ];
  // A sub-agent in the list: open its agent and go to where it's working.
  const showSub = (rootId: string, toolId: string) => {
    onPick(tipFrom(nodes, rootId));
    let tries = 0;
    const go = () => {
      if (document.querySelector(`[data-tool="${CSS.escape(toolId)}"]`)) dispatchEvent(new CustomEvent('forkspace:show-tool', { detail: toolId }));
      else if (tries++ < 12) setTimeout(go, 100);
    };
    setTimeout(go, 80);
  };
  const agentMenu = (t: AgentRow): MenuItem[] => [
    { label: 'Open', icon: 'chevronRight', onClick: () => onPick(tipFrom(nodes, t.root.id)) },
    {
      label: (layout.pins[t.root.boardId] ?? []).includes(t.root.id) ? 'Unpin tab' : 'Pin tab',
      icon: 'pin',
      onClick: () => setPinned(t.root.boardId, t.root.id, !(layout.pins[t.root.boardId] ?? []).includes(t.root.id)),
    },
    { label: 'Open beside', icon: 'split', hint: '⌘-click', onClick: () => onPickBeside(tipFrom(nodes, t.root.id)) },
    { label: 'Rename', icon: 'note', hint: 'double-click', onClick: () => setRenaming(t.root.id) },
    ...((layout.pins[t.root.boardId] ?? []).includes(t.root.id)
      ? []
      : ([
          'sep',
          { label: 'Move up', icon: 'chevronUp', onClick: () => nudge(t, -1) },
          { label: 'Move down', icon: 'chevronDown', onClick: () => nudge(t, 1) },
        ] as MenuItem[])),
    'sep',
    { label: 'Mark done', icon: 'check', hint: 'closes it', onClick: () => closeTask(t.root.id) },
    { label: 'Discard', icon: 'trash', danger: true, onClick: () => closeTask(t.root.id, true) },
  ];
  const at = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  // Each project's agents: the ones under way on top, idle ones at the bottom. Within each part they
  // keep your order, the same as the tabs at the top. Drag a row up or down (or use Move up / Move
  // down) and its tab moves too, and the other way round.
  const ordered = (b: string, rows: AgentRow[]) => {
    const list = mineInOrder(b, rows);
    return [...list.filter(underWay), ...list.filter((t) => !underWay(t))];
  };
  const mineInOrder = (b: string, rows: AgentRow[]) =>
    arrange(b, [...rows].sort((x, y) => x.root.createdAt - y.root.createdAt), (t) => t.root.id).filter((t) => !(layout.pins[b] ?? []).includes(t.root.id));
  const place = (boardId: string, id: string, targetId: string, after: boolean) => {
    if (id === targetId) return;
    const ids = mineInOrder(boardId, byBoard.get(boardId) ?? []).map((t) => t.root.id).filter((x) => x !== id);
    const at = ids.indexOf(targetId);
    if (at < 0) return;
    ids.splice(at + (after ? 1 : 0), 0, id);
    setOrder(boardId, ids);
  };
  const nudge = (t: AgentRow, dir: -1 | 1) => {
    const list = ordered(t.root.boardId, byBoard.get(t.root.boardId) ?? []);
    const other = list[list.findIndex((x) => x.root.id === t.root.id) + dir];
    // Which part it's in comes from what it's doing, so it only moves within its part.
    if (other && underWay(other) === underWay(t)) place(t.root.boardId, t.root.id, other.root.id, dir === 1);
  };
  const [drag, setDrag] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  // Agents slide to their new place when they start, finish or reorder.
  const agentsBox = useRef<HTMLDivElement>(null);
  const flipKey = [...byBoard.entries()].map(([b, l]) => ordered(b, l).map((t) => t.root.id).join()).join('|');
  useFlip(agentsBox, flipKey);
  // Home sits first, then the projects, always in the same order.
  const homeB = boards.find((b) => b.home);
  const projects = boards.filter((b) => !b.home);
  const openHome = () =>
    homeB
      ? onBoard(homeB.id)
      : request<Board>({ type: 'ensureHome' })
          .then((b) => onBoard(b.id))
          .catch((e) => toast(String(e?.message ?? e), 'error'));
  // Which projects are folded: yours to choose, kept. Open unless you fold it.
  const [folded, setFoldedNow] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}');
    } catch {
      return {};
    }
  });
  const setFolded = (id: string, v: boolean) =>
    setFoldedNow((x) => {
      const next = { ...x, [id]: v };
      if (!v) delete next[id];
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  // The agent you open is never hidden: its project unfolds. Nothing else moves.
  const currentBoardId = currentRootId ? rows.find((t) => t.root.id === currentRootId)?.root.boardId : undefined;
  useEffect(() => {
    if (currentBoardId && folded[currentBoardId]) setFolded(currentBoardId, false);
  }, [currentBoardId]);

  const boardRow = (b: Board, open: boolean) => {
    const list = byBoard.get(b.id) ?? [];
    // Open, each agent shows its own state, so the project line stays quiet.
    const quiet = open && list.length > 0;
    const n = list.filter((t) => t.state === 'needs').length;
    const r = list.filter((t) => t.state === 'ready').length;
    const w = list.filter((t) => t.state === 'working').length;
    return (
      <button
        key={b.id}
        className={`sb-board ${b.id === board?.id ? 'on' : ''}`}
        onClick={() => onBoard(b.id)}
        onContextMenu={(e) => at(e, boardMenu(b))}
        title={b.home ? 'Home: an agent for everything else (files, Chrome, your projects and to-dos)' : b.cwd}
      >
        <span
          className={`sb-caret ${list.length ? '' : 'none'} ${open ? 'open' : ''}`}
          role="button"
          tabIndex={-1}
          aria-label={open ? `Fold ${b.name}` : `Show ${b.name}'s agents`}
          title={list.length ? (open ? 'Fold' : `Show ${list.length} agent${list.length === 1 ? '' : 's'}`) : undefined}
          onClick={(e) => {
            if (!list.length) return;
            e.stopPropagation();
            setFolded(b.id, open);
          }}
        >
          <Icon name="chevronRight" size={10} strokeWidth={2.4} />
        </span>
        {b.home ? (
          <span className="sb-home-mark">
            <Icon name="home" size={13} strokeWidth={2} />
          </span>
        ) : (
          <ProjectMark board={b} size={18} />
        )}
        <span className="sb-name ellipsis">{b.name}</span>
        {/* State and the hover button share one slot, so nothing moves on hover. */}
        <span className="sb-tail">
          <span className="sb-tail-st">
            {quiet ? null : n > 0 ? <span className="sb-pill needs">Needs you</span> : r > 0 ? <span className="sb-pill ready">{r} ready</span> : w > 0 ? <span className="sb-live" title={`${w} working`} /> : list.length ? <span className="sb-count-n">{list.length}</span> : null}
          </span>
          <span className="sb-tail-acts">
            <span className="sb-more board" role="button" tabIndex={-1} title={`New agent in ${b.name}`} aria-label={`New agent in ${b.name}`} onClick={(e) => (e.stopPropagation(), onNew(b.id))}>
              <Icon name="plus" size={12} />
            </span>
            <span className="sb-more board" role="button" tabIndex={-1} title="More: settings, copy path" aria-label={`More for ${b.name}`} onClick={(e) => more(e, boardMenu(b))}>
              <Icon name="more" size={12} />
            </span>
          </span>
        </span>
      </button>
    );
  };

  const agentRow = (t: AgentRow) => {
              const on = page === 'board' && t.root.id === currentRootId;
              return (
                <div
                  key={t.root.id}
                  className={`sb-agent-wrap ${drag === t.root.id ? 'dragging' : ''} ${dropAt?.id === t.root.id ? (dropAt.after ? 'drop-below' : 'drop-above') : ''}`}
                  data-flip={t.root.id}
                  draggable={renaming !== t.root.id}
                  onDragStart={(e) => {
                    setDrag(t.root.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', t.root.id);
                  }}
                  onDragOver={(e) => {
                    const d = drag && rows.find((x) => x.root.id === drag);
                    if (!d || d.root.id === t.root.id || d.root.boardId !== t.root.boardId || underWay(d) !== underWay(t)) return;
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const after = e.clientY > r.top + r.height / 2;
                    if (dropAt?.id !== t.root.id || dropAt.after !== after) setDropAt({ id: t.root.id, after });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (drag && dropAt) place(t.root.boardId, drag, dropAt.id, dropAt.after);
                    setDrag(null);
                    setDropAt(null);
                  }}
                  onDragEnd={() => (setDrag(null), setDropAt(null))}
                >
                <button
                  className={`sb-agent ${on ? 'on' : ''} ${peek === t.root.id ? 'peek' : ''} st-${t.state}`}
                  data-root={t.root.id}
                  onClick={(e) => renaming !== t.root.id && (e.metaKey || e.ctrlKey || e.altKey ? onPickBeside : onPick)(tipFrom(nodes, t.root.id))}
                  onDoubleClick={() => setRenaming(t.root.id)}
                  onContextMenu={(e) => at(e, agentMenu(t))}
                  title={renaming === t.root.id ? undefined : `${t.title}\n${STATE_LABEL[t.state]} · ${age(t.at)}${t.now ? ` · ${t.now}` : ''}`}
                >
                  <ClaudeMark size={13} />
                  {renaming === t.root.id ? nameBox(t, 'sb-agent-t') : <span className="sb-agent-t ellipsis">{t.title}</span>}
                  <span className="sb-tail">
                  <span className="sb-tail-st">
                  {t.state === 'needs' || t.state === 'ready' || t.state === 'failed' || t.state === 'checks' ? (
                    <motion.span
                      key={t.state}
                      className={`sb-pill ${t.state}`}
                      initial={settled.current ? { scale: 0.5, opacity: 0 } : false}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 600, damping: 22 }}
                      title={t.state === 'checks' ? 'The agent is done. GitHub checks are still running on its pull request.' : undefined}
                    >
                      {STATE_LABEL[t.state]}
                    </motion.span>
                  ) : (
                    t.state === 'working' && <span className="tx-spin sb-st" title="Working" />
                  )}
                  </span>
                  <span className="sb-tail-acts">
                  <span className="sb-more" role="button" tabIndex={-1} title="More: pin, open beside, mark done, discard" aria-label={`More for ${t.title}`} onClick={(e) => more(e, agentMenu(t))}>
                    <Icon name="more" size={12} />
                  </span>
                  <span
                    className="sb-x"
                    role="button"
                    tabIndex={-1}
                    title={t.state === 'working' || t.state === 'needs' ? 'Close: marks it done (it stops showing here; find it in History)' : 'Close: marks it done. Find it in History.'}
                    aria-label={`Close ${t.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTask(t.root.id);
                    }}
                  >
                    <Icon name="x" size={11} />
                  </span>
                  </span>
                  </span>
                </button>
                {(subsOf.get(t.root.id) ?? []).map((e) => {
                  const k = String((e.input as any)?.subagent_type ?? '');
                  return (
                    <button
                      key={e.id}
                      className={`sb-sub ${k === 'adversary' ? 'adv' : ''} ${subRunning(e) ? 'run' : 'ended'}`}
                      onClick={() => showSub(t.root.id, e.id)}
                      title={`${String((e.input as any)?.description ?? '')}${e.subNow ? `\n${e.subNow}` : ''}\nClick to see it work`}
                    >
                      <span className="sb-elbow" />
                      <Icon name={k === 'adversary' ? 'swords' : 'agents'} size={11} />
                      <span className="ellipsis">{k === 'adversary' ? 'Adversary' : String((e.input as any)?.description ?? 'Sub-agent')}</span>
                      {subRunning(e) && <SubClock e={e} />}
                      {subRunning(e) ? <span className="tx-spin sb-st" /> : e.subState === 'failed' ? <Icon name="x" size={11} className="sb-sub-end err" /> : <Icon name="check" size={11} className="sb-sub-end" />}
                    </button>
                  );
                })}
                {t.branches.flatMap((b) =>
                  prsOf(b.branch)
                    .filter((p) => p.state !== 'CLOSED')
                    .map((p) => <PrRow key={`${b.branchId} ${p.url}`} pr={p} working={isLive(b.last) && b.last.prompt.startsWith(`The pull request #${p.number} `)} onOpen={() => onPick(b.last)} />),
                )}
                </div>
              );
  };

  /** A pinned agent: a small tile under its project. */
  const pinTile = (t: AgentRow) => (
                    <button
                      key={t.root.id}
                      data-flip={t.root.id}
                      data-root={t.root.id}
                      className={`sb-pinned st-${t.state} ${page === 'board' && t.root.id === currentRootId ? 'on' : ''} ${peek === t.root.id ? 'peek' : ''}`}
                      onClick={(e) => renaming !== t.root.id && (e.metaKey || e.ctrlKey || e.altKey ? onPickBeside : onPick)(tipFrom(nodes, t.root.id))}
                      onDoubleClick={() => setRenaming(t.root.id)}
                      onContextMenu={(e) => at(e, agentMenu(t))}
                      title={renaming === t.root.id ? undefined : `${t.title}\n${STATE_LABEL[t.state]} · ${age(t.at)}`}
                    >
                      {renaming === t.root.id ? nameBox(t, 'sb-pinned-t') : <span className="sb-pinned-t ellipsis">{t.title}</span>}
                      <span className="sb-pinned-m">
                        {t.state === 'working' ? <span className="tx-spin sb-st" /> : <span className="sb-pinned-dot" />}
                        <span className="sb-pinned-s">{t.state === 'idle' ? age(t.at) : STATE_LABEL[t.state]}</span>
                        {diffs.get(t.root.id) && <Diff d={diffs.get(t.root.id)!} className="sb-pinned-d" />}
                      </span>
                      <span
                        className="sb-pinned-x"
                        role="button"
                        tabIndex={-1}
                        title="Unpin"
                        aria-label={`Unpin ${t.title}`}
                        onClick={(e) => (e.stopPropagation(), setPinned(t.root.boardId, t.root.id, false))}
                      >
                        <Icon name="x" size={10} />
                      </span>
                    </button>
  );

  /** A project and, under it, its agents: pinned ones as tiles, then the rest in your order. */
  const project = (b: Board) => {
    const all = byBoard.get(b.id) ?? [];
    const open = !folded[b.id];
    const pinIds = layout.pins[b.id] ?? [];
    const pinnedRows = pinIds.map((id) => all.find((t) => t.root.id === id)).filter((t): t is AgentRow => !!t);
    const mine = all.filter((t) => !pinIds.includes(t.root.id));
    return (
      <div key={b.id} className={`sb-proj ${b.home ? 'home' : ''}`}>
        {boardRow(b, open)}
        <Collapse open={open && all.length > 0}>
          <div className="sb-proj-body">
            {pinnedRows.length > 0 && <div className="sb-pins">{pinnedRows.map(pinTile)}</div>}
            {(() => {
              const list = ordered(b.id, mine);
              const n = list.filter(underWay).length;
              // One part only: nothing to tell apart, so no headings.
              if (!n || n === list.length) return list.map(agentRow);
              return (
                <>
                  <div className="sb-part" title="Working, waiting on you, or with an open pull request">Working</div>
                  {list.slice(0, n).map(agentRow)}
                  <div className="sb-part" title="Nothing running and no open pull request">Idle</div>
                  {list.slice(n).map(agentRow)}
                </>
              );
            })()}
          </div>
        </Collapse>
      </div>
    );
  };

  return (
    <aside className="sb" aria-label="Projects and agents">
      <div className="sb-head">
        <span className="sb-mark">
          <Icon name="branch" size={13} strokeWidth={2.2} />
        </span>
        <b>Forkspace</b>
        <span className="spacer" />
        <button className="sb-icon" onClick={onSearch} title="Search everything (⌘K)" aria-label="Search">
          <Icon name="search" size={14} />
        </button>
        <button className="sb-icon" onClick={onCollapse} title="Hide sidebar (⌘\)" aria-label="Hide sidebar">
          <Icon name="sidebar" size={14} />
        </button>
      </div>

      <div className="sb-tree" ref={agentsBox}>
        {homeB ? (
          project(homeB)
        ) : (
          <button className="sb-board" onClick={openHome} title="An agent for everything else: files, Chrome, your projects and to-dos">
            <span className="sb-caret none" />
            <span className="sb-home-mark">
              <Icon name="home" size={13} strokeWidth={2} />
            </span>
            <span className="sb-name ellipsis">Home</span>
          </button>
        )}

        <div className="sb-sec">
          <span>
            Projects
            {count('needs') > 0 && <em className="sb-sec-n needs" title="Agents that need you">{count('needs')}</em>}
            {count('ready') > 0 && <em className="sb-sec-n ready" title="Agents ready for you to look at">{count('ready')}</em>}
          </span>
          <button className="sb-icon sm" onClick={onNewBoard} title="Add a project" aria-label="Add a project">
            <Icon name="plus" size={13} />
          </button>
        </div>
        {projects.map(project)}
        {!projects.length && (
          <button className="sb-empty" onClick={onNewBoard}>
            <Icon name="plus" size={12} /> Add your first project
          </button>
        )}
      </div>

      <nav className="sb-foot">
        {(
          [
            ['history', 'History', 0, 'clock'],
            ['journal', 'Journal', 0, 'cap'],
            ['notes', 'Notes', counts.notes, 'folder'],
          ] as [string, string, number, IconName][]
        ).map(([id, label, n, icon]) => (
          <button key={id} className={`sb-link ${page === id ? 'on' : ''}`} onClick={(e) => {
              if (id !== 'history') return onPage(id as 'work' | 'notes' | 'journal');
              // The list opens beside the rail, its bottom near the link.
              const r = e.currentTarget.getBoundingClientRect();
              const aside = e.currentTarget.closest('.sb')!.getBoundingClientRect();
              dispatchEvent(new CustomEvent('forkspace:history', { detail: { x: aside.right + 8, bottom: Math.max(8, innerHeight - r.bottom) } }));
              onHistory();
            }}>
            <Icon name={icon} size={13} /> {label}
            {n > 0 && (
              <span className={`sb-count ${id === 'work' ? 'warn' : id === 'notes' ? 'accent' : ''}`} title={id === 'notes' ? `${n} saved to review` : undefined}>
                {n}
              </span>
            )}
          </button>
        ))}
        <button className="sb-link" onClick={onSettings}>
          <Icon name="settings" size={13} /> Settings
        </button>
      </nav>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  );
}

/** A running sub-agent's tool count and clock, ticking every second. */
function SubClock({ e }: { e: Extract<TurnEvent, { t: 'tool' }> }) {
  useTick(1000);
  const tools = Math.max(e.subTools ?? 0, (e.sub ?? []).filter((x) => x.t === 'tool').length);
  return (
    <span className="sb-sub-clock" title={`${tools} tool${tools === 1 ? '' : 's'} so far`}>
      {tools}t · {e.subStart ? secs(Date.now() - e.subStart) : '…'}
    </span>
  );
}

/** A pull request the agent is chasing, under its agent like a sub-agent: where it stands, and when it's over to you. */
function PrRow({ pr, working, onOpen }: { pr: PrInfo; working: boolean; onOpen: () => void }) {
  const st = prStage(pr);
  const need = pr.chase?.need;
  const [label, kind] = need
    ? [pr.chase?.push ? 'Push it' : 'Needs you', 'needs']
    : working
      ? ['Fixing', 'run']
      : st === 'failing'
        ? [pr.conflicts && !pr.checks?.failing ? 'Conflicts' : `${pr.checks?.failing} failing`, 'bad']
        : st === 'feedback'
          ? [(pr.bugs ?? 0) + (pr.comments ?? 0) ? `${(pr.bugs ?? 0) + (pr.comments ?? 0)} comment${(pr.bugs ?? 0) + (pr.comments ?? 0) === 1 ? '' : 's'}` : 'Changes asked', 'warn']
          : st === 'checking'
            ? ['Checks', 'wait']
            : st === 'ready'
              ? ['Ready', 'ok']
              : st === 'merged'
                ? ['Merged', 'merged']
                : st === 'review'
                  ? ['Draft', 'wait']
                  : ['', ''];
  return (
    <button className={`sb-sub sb-pr k-${kind}`} onClick={onOpen} title={`${pr.title ?? 'Pull request'} #${pr.number}${need ? `\n${need}` : ''}${pr.error ? `\nCouldn't read it: ${pr.error}` : ''}\nClick to open the agent`}>
      <span className="sb-elbow" />
      <Icon name="branch" size={11} />
      <span className="ellipsis">
        #{pr.number} {pr.title ?? ''}
      </span>
      {kind === 'run' ? <span className="tx-spin sb-st" /> : label && <span className={`sb-pr-st k-${kind}`}>{label}</span>}
      <span
        className="sb-pr-gh"
        role="link"
        tabIndex={-1}
        onClick={(e) => (e.stopPropagation(), window.open(pr.url, '_blank', 'noopener'))}
        title="Open on GitHub"
        aria-label={`Open #${pr.number} on GitHub`}
      >
        <Icon name="external" size={10} />
      </span>
    </button>
  );
}
