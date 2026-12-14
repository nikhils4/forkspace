import { useEffect, useMemo, useRef, useState } from 'react';
import type { Board, TurnNode } from '../shared/types.ts';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { Icon, type IconName } from './icons.tsx';
import { useReady } from './review.ts';
import { diffTotals, threadsOf, type ThreadRow } from './status.ts';
import { request, send, toast, useStore } from './store.ts';
import { useTick } from './ui.tsx';
import { Diff, isFinished, rootOf, statusKind, tipFrom } from './Workspace.tsx';
import { isLive, isTurn } from './tree.ts';
import { arrange, setOrder, setPinned, useTabLayout } from './tabOrder.ts';
import { subagentsIn, subRunning } from './Pane.tsx';
import type { TurnEvent } from '../shared/types.ts';
import { ClaudeMark, ProjectMark } from './marks.tsx';
import { Collapse, motion, useFlip } from './motion.tsx';

// The left rail: your projects, then every agent across them, grouped by project. Click an agent
// to read it, wherever it lives. Pages and settings sit at the bottom.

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

type Page = 'board' | 'concepts' | 'notes' | 'work';
const FOLD_KEY = 'forkspace:sb-projects';

/** Close a task everywhere: its tab, its pane, and the list (it's marked done, or discarded). */
export const closeTask = (rootId: string, discard = false) => dispatchEvent(new CustomEvent('forkspace:close-task', { detail: { rootId, discard } }));

/** Where an agent stands, most urgent first: it needs you, it failed, it finished and you haven't
 * looked, it's working, or it's resting. */
export type AgentState = 'needs' | 'failed' | 'ready' | 'checks' | 'working' | 'idle';
export const STATE_ORDER: AgentState[] = ['needs', 'failed', 'ready', 'working', 'checks', 'idle'];
export const STATE_LABEL: Record<AgentState, string> = { needs: 'Needs you', failed: 'Failed', ready: 'Ready', checks: 'Checks', working: 'Working', idle: 'Idle' };
export type AgentRow = ThreadRow & { state: AgentState };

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
  learnOn,
  onLearn,
  onHistory,
  onSettings,
  onCollapse,
}: {
  board: Board | null;
  currentRootId: string | null;
  page: Page;
  counts: { work: number; notes: number };
  learnOn: boolean;
  onLearn: () => void;
  onBoard: (id: string) => void;
  onPick: (tip: TurnNode) => void;
  onPickBeside: (tip: TurnNode) => void;
  onNew: () => void;
  onNewBoard: () => void;
  onBoardSettings: (id: string) => void;
  onSearch: () => void;
  onPage: (p: 'work' | 'notes') => void;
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

  // Each project's agents in your order: the same order as the tabs at the top. Drag a row up or
  // down (or use Move up / Move down) and its tab moves too, and the other way round.
  const ordered = (b: string, rows: AgentRow[]) =>
    arrange(b, [...rows].sort((x, y) => x.root.createdAt - y.root.createdAt), (t) => t.root.id).filter((t) => !(layout.pins[b] ?? []).includes(t.root.id));
  const place = (boardId: string, id: string, targetId: string, after: boolean) => {
    if (id === targetId) return;
    const ids = ordered(boardId, byBoard.get(boardId) ?? []).map((t) => t.root.id).filter((x) => x !== id);
    const at = ids.indexOf(targetId);
    if (at < 0) return;
    ids.splice(at + (after ? 1 : 0), 0, id);
    setOrder(boardId, ids);
  };
  const nudge = (t: AgentRow, dir: -1 | 1) => {
    const list = ordered(t.root.boardId, byBoard.get(t.root.boardId) ?? []);
    const other = list[list.findIndex((x) => x.root.id === t.root.id) + dir];
    if (other) place(t.root.boardId, t.root.id, other.root.id, dir === 1);
  };
  const [drag, setDrag] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  // Agents slide to their new place when they start, finish or reorder.
  const agentsBox = useRef<HTMLDivElement>(null);
  const flipKey = [...byBoard.entries()].map(([b, l]) => ordered(b, l).map((t) => t.root.id).join()).join('|');
  useFlip(agentsBox, flipKey);
  const agentBoards = boards.filter((b) => byBoard.has(b.id)).sort((a, b) => (a.id === board?.id ? -1 : b.id === board?.id ? 1 : 0));
  // The Projects list is folded to the project you're in until you open it. Your choice is kept.
  const [allProjects, setAllProjectsNow] = useState(() => {
    try {
      return localStorage.getItem(FOLD_KEY) === 'all';
    } catch {
      return false;
    }
  });
  const setAllProjects = (v: boolean) => {
    setAllProjectsNow(v);
    try {
      localStorage.setItem(FOLD_KEY, v ? 'all' : 'one');
    } catch {}
  };
  // Home sits above the projects, on its own line; the Projects list is everything else.
  const homeB = boards.find((b) => b.home);
  const projects = boards.filter((b) => !b.home);
  const openHome = () =>
    homeB
      ? onBoard(homeB.id)
      : request<Board>({ type: 'ensureHome' })
          .then((b) => onBoard(b.id))
          .catch((e) => toast(String(e?.message ?? e), 'error'));
  // Folding keeps the project you're in; on Home every project shows.
  const canFold = projects.length > 1 && projects.some((b) => b.id === board?.id);
  const showAll = allProjects || !canFold;

  const boardRow = (b: Board) => {
    const list = byBoard.get(b.id) ?? [];
    const n = list.filter((t) => t.state === 'needs').length;
    const r = list.filter((t) => t.state === 'ready').length;
    const w = list.filter((t) => t.state === 'working').length;
    return (
      <button
        key={b.id}
        className={`sb-board ${b.id === board?.id ? 'on' : ''}`}
        onClick={() => onBoard(b.id)}
        onContextMenu={(e) => at(e, boardMenu(b))}
        title={b.cwd}
      >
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
          <span className="sb-tail-st">{n > 0 ? <span className="sb-pill needs">Needs you</span> : r > 0 ? <span className="sb-pill ready">{r} ready</span> : w > 0 ? <span className="sb-live" title={`${w} working`} /> : list.length ? <span className="sb-idle" /> : null}</span>
          <span className="sb-tail-acts">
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
                    if (!d || d.root.id === t.root.id || d.root.boardId !== t.root.boardId) return;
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

      <div className="sb-homes">
        {homeB ? (
          boardRow(homeB)
        ) : (
          <button className="sb-board" onClick={openHome} title="An agent for everything else: files, Chrome, your projects and to-dos">
            <span className="sb-home-mark">
              <Icon name="home" size={13} strokeWidth={2} />
            </span>
            <span className="sb-name ellipsis">Home</span>
          </button>
        )}
      </div>

      <div className="sb-sec">
        {canFold ? (
          <button
            className="sb-fold"
            onClick={() => setAllProjects(!allProjects)}
            aria-expanded={allProjects}
            title={allProjects ? "Show only the project you're in" : `Show all ${projects.length} projects`}
          >
            Projects
            <Icon name={allProjects ? 'chevronDown' : 'chevronRight'} size={11} />
            {!allProjects && <span className="sb-group-c">{projects.length}</span>}
          </button>
        ) : (
          <span>Projects</span>
        )}
        <button className="sb-icon sm" onClick={onNewBoard} title="Add a project" aria-label="Add a project">
          <Icon name="plus" size={13} />
        </button>
      </div>
      <div className="sb-boards">
        {/* Folded, only the project you're in shows. Each row folds on its own, so it stays put when you switch. */}
        {projects.map((b) => (
          <Collapse key={b.id} open={showAll || b.id === board?.id}>
            {boardRow(b)}
          </Collapse>
        ))}
        {!projects.length && (
          <button className="sb-empty" onClick={onNewBoard}>
            <Icon name="plus" size={12} /> Add your first project
          </button>
        )}
      </div>

      <div className="sb-sec">
        <span>
          Agents
          {count('needs') > 0 && <em className="sb-sec-n needs" title="Need you">{count('needs')}</em>}
          {count('ready') > 0 && <em className="sb-sec-n ready" title="Ready for you to look at">{count('ready')}</em>}
        </span>
        <button className="sb-icon sm" onClick={onNew} title="New agent (N)" aria-label="New agent" disabled={!board}>
          <Icon name="plus" size={13} />
        </button>
      </div>
      <div className="sb-agents" ref={agentsBox}>
        {agentBoards.map((b) => {
          const all = byBoard.get(b.id) ?? [];
          // Pinned agents sit as small tiles under the project name, out of the lists below.
          const pinIds = layout.pins[b.id] ?? [];
          const pinnedRows = pinIds.map((id) => all.find((t) => t.root.id === id)).filter((t): t is AgentRow => !!t);
          const mine = all.filter((t) => !pinIds.includes(t.root.id));
          return (
            <div key={b.id} className="sb-group">
              <div className="sb-group-h">
                {b.home ? (
                  <span className="sb-home-mark sm">
                    <Icon name="home" size={10} strokeWidth={2.2} />
                  </span>
                ) : (
                  <ProjectMark board={b} size={14} />
                )}
                <span className="sb-group-n ellipsis">{b.name}</span>
                {all.length > 0 && <span className="sb-group-c">{all.length}</span>}
              </div>
              {pinnedRows.length > 0 && (
                <div className="sb-pins">
                  {pinnedRows.map((t) => (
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
                  ))}
                </div>
              )}
              {ordered(b.id, mine).map(agentRow)}
            </div>
          );
        })}
        {!agentBoards.length && (
          <div className="sb-quiet">
            No agents running.
            {board && (
              <button className="linkish" onClick={onNew}>
                Start one
              </button>
            )}
          </div>
        )}
      </div>

      <nav className="sb-foot">
        {(
          [
            ['history', 'History', 0, 'clock'],
            ['learn', 'Learn', 0, 'cap'],
            ['notes', 'Notes', counts.notes, 'folder'],
          ] as [string, string, number, IconName][]
        ).map(([id, label, n, icon]) => (
          <button key={id} className={`sb-link ${page === id || (id === 'learn' && learnOn) ? 'on' : ''}`} onClick={(e) => {
              if (id === 'learn') return onLearn();
              if (id !== 'history') return onPage(id as 'work' | 'notes');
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
