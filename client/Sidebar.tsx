import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentGroup, Board, TurnNode } from '../shared/types.ts';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { Icon, type IconName } from './icons.tsx';
import { useReady } from './review.ts';
import { threadsOf, type ThreadRow } from './status.ts';
import { request, send, toast, useStore } from './store.ts';
import { useTick } from './ui.tsx';
import { GROUP_COLORS, isFinished, rootOf, statusKind, StatusIcon, tipFrom } from './Workspace.tsx';
import { isLive, isTurn } from './tree.ts';
import { setPinned, useTabLayout } from './tabOrder.ts';
import { subagentsIn, subRunning } from './Pane.tsx';
import type { TurnEvent } from '../shared/types.ts';
import { ClaudeMark, ProjectMark } from './marks.tsx';
import { Collapse, useFlip } from './motion.tsx';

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

const folder = (b: Board) => {
  const parts = b.cwd.replace(/\/+$/, '').split('/');
  return parts[parts.length - 1] || b.cwd;
};

type Page = 'board' | 'concepts' | 'notes' | 'work';

/** Symbols a group can wear. You can also type your own (an emoji) at the start of its name. */
const SYMBOLS = ['★', '●', '◆', '▲', '⚑', '🐛', '🚀', '🔒', '⚙️', '💡', '🎨', '📦', '🧪', '📝'];
const gid = () => Math.random().toString(36).slice(2, 10);
const AGENT_DRAG = 'application/x-forkspace-agent';
/** "🚀 Launch" → symbol 🚀, name Launch. A plain name keeps the symbol it had. */
function splitSymbol(text: string, symbol?: string): { name: string; symbol?: string } {
  const m = text.trim().match(/^(\p{Extended_Pictographic}\uFE0F?)\s*(.*)$/u);
  return m && m[2].trim() ? { symbol: m[1], name: m[2].trim() } : { name: text.trim(), symbol };
}

/** Name a group: a symbol to pick (or none) and its name. Enter keeps it, Esc lets it go. */
function GroupEditor({ start, onDone }: { start?: AgentGroup; onDone: (g: { name: string; symbol?: string } | null) => void }) {
  const [name, setName] = useState(start?.name ?? '');
  const [symbol, setSymbol] = useState(start?.symbol);
  const finish = (keep: boolean) => onDone(keep && name.trim() ? splitSymbol(name, symbol) : null);
  return (
    <div className="sb-gedit">
      <div className="sb-gedit-row">
        <span className="sb-fold-sym">{symbol ?? <Icon name="folder" size={12} />}</span>
        <input
          autoFocus
          value={name}
          placeholder="Group name"
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') finish(true);
            if (e.key === 'Escape') finish(false);
          }}
        />
      </div>
      <div className="sb-gedit-syms" onMouseDown={(e) => e.preventDefault()}>
        <button className={!symbol ? 'on' : ''} onClick={() => setSymbol(undefined)} title="No symbol">
          <Icon name="folder" size={11} />
        </button>
        {SYMBOLS.map((x) => (
          <button key={x} className={symbol === x ? 'on' : ''} onClick={() => setSymbol(x)}>
            {x}
          </button>
        ))}
      </div>
    </div>
  );
}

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
  // Groups: which one you're naming (a new one when id is null; agent: move it in once made), and where a drag is over.
  const [editing, setEditing] = useState<{ boardId: string; id: string | null; agent?: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // The agent whose tab you're hovering at the top: lit up here, so you know which one it is.
  const [peek, setPeek] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setPeek((e as CustomEvent<string | null>).detail);
    addEventListener('forkspace:peek', on);
    // "Add to a new group…" from a tab's menu: name it here, and the tab moves in.
    const fresh = (e: Event) => setEditing({ ...(e as CustomEvent<{ boardId: string; agent: string }>).detail, id: null });
    addEventListener('forkspace:new-group', fresh);
    return () => (removeEventListener('forkspace:peek', on), removeEventListener('forkspace:new-group', fresh));
  }, []);
  useEffect(() => {
    if (peek) document.querySelector(`.sb .sb-agent[data-root="${CSS.escape(peek)}"], .sb .sb-fold.peek`)?.scrollIntoView({ block: 'nearest' });
  }, [peek]);
  const setGroups = (b: Board, groups: AgentGroup[]) => send({ type: 'updateBoard', id: b.id, patch: { groups } });
  const moveTo = (rootId: string, group: string | null) => send({ type: 'setTaskGroup', nodeId: rootId, group });
  const saveGroup = (b: Board, id: string | null, agent: string | undefined, v: { name: string; symbol?: string } | null) => {
    setEditing(null);
    if (!v) return;
    const groups = b.groups ?? [];
    if (id) return setGroups(b, groups.map((g) => (g.id === id ? { ...g, name: v.name, symbol: v.symbol } : g)));
    const g: AgentGroup = { id: gid(), name: v.name, ...(v.symbol ? { symbol: v.symbol } : {}) };
    setGroups(b, [...groups, g]);
    if (agent) moveTo(agent, g.id);
  };
  // Drop an agent on a group (or on the project's name, to take it out of its group).
  const dropOn = (b: Board, group: string | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(AGENT_DRAG)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver(`${b.id}:${group ?? ''}`);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(null);
      const [boardId, rootId] = e.dataTransfer.getData(AGENT_DRAG).split(' ');
      if (boardId !== b.id) return toast('Groups hold agents of their own project.', 'error');
      if (rootId) moveTo(rootId, group);
    },
  });
  // The agent on screen is always in view on the left, highlighted, whichever tab you came from.
  useEffect(() => {
    const t = setTimeout(() => document.querySelector('.sb .sb-agent.on')?.scrollIntoView({ block: 'nearest' }), 50);
    return () => clearTimeout(t);
  }, [currentRootId]);
  // The ⋯ on a row opens the same menu as a right-click, under the button.
  const more = (e: React.MouseEvent, items: MenuItem[]) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4, items });
  };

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
    { label: 'New group', icon: 'plus', hint: 'for its agents', onClick: () => setEditing({ boardId: b.id, id: null }) },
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
  const groupItems = (t: AgentRow): MenuItem[] => {
    const b = boards.find((x) => x.id === t.root.boardId);
    if (!b) return [];
    const others = (b.groups ?? []).filter((g) => g.id !== t.root.group);
    return [
      'sep',
      ...others.map((g): MenuItem => ({ label: `Move to ${g.symbol ? g.symbol + ' ' : ''}${g.name}`, icon: 'folder', onClick: () => moveTo(t.root.id, g.id) })),
      ...(t.root.group ? [{ label: 'Take out of group', icon: 'minus', onClick: () => moveTo(t.root.id, null) } as MenuItem] : []),
      { label: 'New group with this…', icon: 'plus', onClick: () => setEditing({ boardId: b.id, id: null, agent: t.root.id }) },
    ];
  };
  const foldMenu = (b: Board, g: AgentGroup): MenuItem[] => {
    const list = b.groups ?? [];
    const i = list.findIndex((x) => x.id === g.id);
    const swap = (j: number) => {
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      setGroups(b, next);
    };
    return [
      { label: 'Rename or change symbol', icon: 'pencil', onClick: () => setEditing({ boardId: b.id, id: g.id }) },
      { label: 'Move up', icon: 'chevronUp', disabled: i <= 0, onClick: () => swap(i - 1) },
      { label: 'Move down', icon: 'chevronDown', disabled: i >= list.length - 1, onClick: () => swap(i + 1) },
      'sep',
      { label: 'Delete group', icon: 'trash', danger: true, confirm: 'Delete it? Its agents stay', onClick: () => setGroups(b, list.filter((x) => x.id !== g.id)) },
    ];
  };
  const agentMenu = (t: AgentRow): MenuItem[] => [
    { label: 'Open', icon: 'chevronRight', onClick: () => onPick(tipFrom(nodes, t.root.id)) },
    {
      label: (layout.pins[t.root.boardId] ?? []).includes(t.root.id) ? 'Unpin tab' : 'Pin tab',
      icon: 'pin',
      onClick: () => setPinned(t.root.boardId, t.root.id, !(layout.pins[t.root.boardId] ?? []).includes(t.root.id)),
    },
    { label: 'Open beside', icon: 'split', hint: '⌘-click', onClick: () => onPickBeside(tipFrom(nodes, t.root.id)) },
    ...groupItems(t),
    'sep',
    { label: 'Mark done', icon: 'check', hint: 'closes it', onClick: () => closeTask(t.root.id) },
    { label: 'Discard', icon: 'trash', danger: true, onClick: () => closeTask(t.root.id, true) },
  ];
  const at = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  // Projects with agents first, the current one at the top of those.
  // Tidy: Claude sorts a project's agents into a few groups by topic. One click, and Undo.
  const [sorting, setSorting] = useState<string | null>(null);
  const tidy = async (b: Board, rows: AgentRow[]) => {
    const before = { groups: b.groups ?? [], of: rows.map((t) => [t.root.id, t.root.group ?? null] as const) };
    setSorting(b.id);
    toast(`Sorting ${b.name}’s agents by topic…`);
    try {
      const r = await request<{ moved: number; groups: number }>({ type: 'sortAgents', boardId: b.id, ids: rows.map((t) => t.root.id) });
      if (!r.moved) return toast('Nothing to tidy: these agents don’t share a topic yet.');
      toast(`Sorted ${r.moved} agent${r.moved === 1 ? '' : 's'}${r.groups ? ` into ${r.groups} new group${r.groups === 1 ? '' : 's'}` : ''}.`, 'info', {
        label: 'Undo',
        run: () => {
          for (const [id, g] of before.of) send({ type: 'setTaskGroup', nodeId: id, group: before.groups.some((x) => x.id === g) ? g : null });
          send({ type: 'updateBoard', id: b.id, patch: { groups: before.groups } });
        },
      });
    } catch (e: any) {
      toast(String(e?.message ?? e), 'error');
    } finally {
      setSorting(null);
    }
  };
  // Loose agents, split by when they last moved: shown only when there's more than one.
  const byAge = (rows: AgentRow[]): [string, AgentRow[]][] => {
    const day = new Date().setHours(0, 0, 0, 0);
    const label = (at: number) => (at >= day ? 'Today' : at >= day - 6 * 864e5 ? 'This week' : 'Older');
    const out = new Map<string, AgentRow[]>();
    for (const t of rows) out.set(label(t.at), [...(out.get(label(t.at)) ?? []), t]);
    const order = ['Today', 'This week', 'Older'].filter((k) => out.has(k));
    if (order.length < 2) return [['', rows]];
    return order.map((k) => [k, out.get(k)!]);
  };
  // Agents slide to their new place when they move group, start, finish or reorder.
  const agentsBox = useRef<HTMLDivElement>(null);
  const flipKey = [...byBoard.values()].flat().map((t) => `${t.root.id}:${t.root.group ?? ''}`).join() + '|' + boards.map((b) => (b.groups ?? []).map((g) => `${g.id}${g.closed ? '-' : '+'}`).join()).join();
  useFlip(agentsBox, flipKey);
  const agentBoards = boards.filter((b) => byBoard.has(b.id) || b.groups?.length || editing?.boardId === b.id).sort((a, b) => (a.id === board?.id ? -1 : b.id === board?.id ? 1 : 0));

  const agentRow = (t: AgentRow) => {
              const on = page === 'board' && t.root.id === currentRootId;
              return (
                <div key={t.root.id} className="sb-agent-wrap" data-flip={t.root.id}>
                <button
                  className={`sb-agent ${on ? 'on' : ''} ${peek === t.root.id ? 'peek' : ''} st-${t.state}`}
                  data-root={t.root.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(AGENT_DRAG, `${t.root.boardId} ${t.root.id}`);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => setOver(null)}
                  onClick={(e) => (e.metaKey || e.ctrlKey || e.altKey ? onPickBeside : onPick)(tipFrom(nodes, t.root.id))}
                  onContextMenu={(e) => at(e, agentMenu(t))}
                  title={`${t.title}\n${STATE_LABEL[t.state]} · ${age(t.at)}${t.now ? ` · ${t.now}` : ''}`}
                >
                  <ClaudeMark size={13} />
                  <span className="sb-agent-t ellipsis">{t.title}</span>
                  <span className="sb-tail">
                  <span className="sb-tail-st">
                  {t.state === 'needs' || t.state === 'ready' || t.state === 'failed' || t.state === 'checks' ? (
                    <span className={`sb-pill ${t.state}`} title={t.state === 'checks' ? 'The agent is done. GitHub checks are still running on its pull request.' : undefined}>
                      {STATE_LABEL[t.state]}
                    </span>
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

      <div className="sb-sec">
        <span>Projects</span>
        <button className="sb-icon sm" onClick={onNewBoard} title="Add a project" aria-label="Add a project">
          <Icon name="plus" size={13} />
        </button>
      </div>
      <div className="sb-boards">
        {boards.map((b) => {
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
              <ProjectMark board={b} size={18} />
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
        })}
        {!boards.length && (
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
          const groups = b.groups ?? [];
          const known = new Set(groups.map((g) => g.id));
          const loose = mine.filter((t) => !t.root.group || !known.has(t.root.group));
          return (
            <div key={b.id} className="sb-group">
              <div className={`sb-group-h ${over === `${b.id}:` ? 'drop' : ''}`} {...dropOn(b, null)} title={groups.length ? 'Drop an agent here to take it out of its group' : undefined}>
                <ProjectMark board={b} size={14} />
                <span className="sb-group-n ellipsis">{b.name}</span>
                {all.length > 0 && <span className="sb-group-c">{all.length}</span>}
                <span className="sb-group-acts">
                  {mine.length > 2 && (
                    <button className={`sb-group-add ${sorting === b.id ? 'busy' : ''}`} onClick={() => tidy(b, mine)} disabled={!!sorting} title="Tidy: sort these agents into a few groups by topic" aria-label={`Tidy ${b.name} into groups`}>
                      <Icon name="spark" size={11} />
                    </button>
                  )}
                  <button className="sb-group-add" onClick={() => setEditing({ boardId: b.id, id: null })} title="New group" aria-label={`New group in ${b.name}`}>
                    <Icon name="plus" size={11} />
                  </button>
                </span>
              </div>
              {pinnedRows.length > 0 && (
                <div className="sb-pins">
                  {pinnedRows.map((t) => (
                    <button
                      key={t.root.id}
                      data-flip={t.root.id}
                      data-root={t.root.id}
                      className={`sb-pinned st-${t.state} ${page === 'board' && t.root.id === currentRootId ? 'on' : ''} ${peek === t.root.id ? 'peek' : ''}`}
                      onClick={(e) => (e.metaKey || e.ctrlKey || e.altKey ? onPickBeside : onPick)(tipFrom(nodes, t.root.id))}
                      onContextMenu={(e) => at(e, agentMenu(t))}
                      title={`${t.title}\n${STATE_LABEL[t.state]} · pinned`}
                    >
                      {t.state === 'working' ? <span className="tx-spin sb-st" /> : <span className="sb-pinned-dot" />}
                      <span className="ellipsis">{t.title}</span>
                    </button>
                  ))}
                </div>
              )}
              {groups.map((g) => {
                const list = mine.filter((t) => t.root.group === g.id);
                if (editing?.boardId === b.id && editing.id === g.id) return <GroupEditor key={g.id} start={g} onDone={(v) => saveGroup(b, g.id, undefined, v)} />;
                const n = list.filter((t) => t.state === 'needs').length;
                const rd = list.filter((t) => t.state === 'ready').length;
                const w = list.filter((t) => t.state === 'working').length;
                const open = !g.closed;
                return (
                  <div key={g.id} className={`sb-fold-wrap ${over === `${b.id}:${g.id}` ? 'drop' : ''}`} {...dropOn(b, g.id)}>
                    <button
                      className={`sb-fold ${!open && list.some((t) => t.root.id === peek) ? 'peek' : ''}`}
                      onClick={() => setGroups(b, groups.map((x) => (x.id === g.id ? { ...x, closed: open || undefined } : x)))}
                      onContextMenu={(e) => at(e, foldMenu(b, g))}
                      aria-expanded={open}
                      title={`${g.name}: ${list.length} agent${list.length === 1 ? '' : 's'}`}
                    >
                      <Icon name="chevronRight" size={11} className={`sb-fold-caret ${open ? 'open' : ''}`} />
                      <span className="sb-fold-dot" style={{ background: GROUP_COLORS[groups.indexOf(g) % GROUP_COLORS.length] }} />
                      <span className="sb-fold-sym">{g.symbol ?? <Icon name="folder" size={12} />}</span>
                      <span className="sb-fold-n ellipsis">{g.name}</span>
                      <span className="sb-tail">
                        <span className="sb-tail-st">
                          {/* Folded shut, it still says when something inside needs you. */}
                          {!open && n > 0 ? <span className="sb-pill needs">Needs you</span> : !open && rd > 0 ? <span className="sb-pill ready">{rd} ready</span> : !open && w > 0 ? <span className="sb-live" title={`${w} working`} /> : null}
                          <span className="sb-fold-count">{list.length}</span>
                        </span>
                        <span className="sb-tail-acts">
                          <span className="sb-more" role="button" tabIndex={-1} title="Rename, symbol, order, delete" aria-label={`More for ${g.name}`} onClick={(e) => more(e, foldMenu(b, g))}>
                            <Icon name="more" size={12} />
                          </span>
                        </span>
                      </span>
                    </button>
                    <Collapse open={open}>
                      <div className="sb-fold-body">
                        {list.map(agentRow)}
                        {!list.length && <div className="sb-fold-empty">Drag agents here</div>}
                      </div>
                    </Collapse>
                  </div>
                );
              })}
              {editing?.boardId === b.id && editing.id === null && <GroupEditor onDone={(v) => saveGroup(b, null, editing.agent, v)} />}
              {byAge(loose).map(([label, rows]) => (
                <div key={label} className="sb-when">
                  {label && <div className="sb-when-h">{label}</div>}
                  {rows.map(agentRow)}
                </div>
              ))}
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
