import { SizeGrip } from './Grip.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Board, TurnNode } from '../shared/types.ts';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { SidebarScene } from './Scene.tsx';
import { Icon } from './icons.tsx';
import { seenAt, useReady } from './review.ts';
import { prsOf, threadsOf, type ThreadRow } from './status.ts';
import { request, send, toast, useStore } from './store.ts';
import { useTick } from './ui.tsx';
import { isFinished, rootOf, statusKind, StatusIcon, tipFrom } from './Workspace.tsx';
import { isLive, isTurn } from './tree.ts';
import { arrange, setOrder, setPinned, useTabLayout } from './tabOrder.ts';
import { subagentsIn, subRunning } from './Pane.tsx';
import { isActive } from '../shared/stage.ts';
import type { PrInfo, TurnEvent } from '../shared/types.ts';
import { openRepeats, repeatThread } from './Repeats.tsx';
import { boardHue, ProjectMark } from './marks.tsx';
import { Collapse, useFlip } from './motion.tsx';
import { prLabel, prNeeds, usePrPick } from './PrBar.tsx';
import { CloudChip } from './Cloud.tsx';
import { typingIn, useKeys } from './keys.ts';

// The left rail, in two parts. Active: every agent you're working on, from all your projects, with
// its project's mark in front. Projects: Home aside, in a fixed order, each with its idle agents
// under it. Opening something never moves anything: only you fold a project or reorder agents.
// Everything starts at one of two left edges: marks, and the names beside them. An active agent has
// its name on one line and its state under it, then its pull requests and helpers branching off it.

/** The shortcut key's name here: ⌘ on a Mac, Ctrl elsewhere. */
const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl+';
const secs = (ms: number) => (ms < 60000 ? `${Math.floor(ms / 1000)}s` : `${Math.floor(ms / 60000)}m`);
/** A short age: <1m, 4m, 3h, 2d. */
const age = (at: number) => {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return '<1m';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

type Page = 'board' | 'notes' | 'work' | 'journal' | 'today';
const OPEN_KEY = 'forkspace:sb-open';

/** Close a task everywhere: its tab, its pane, and the list (it's marked done, or discarded). `how`:
 * what closed it (the E key, the × on its tab), kept on the agent so a surprise close can be traced. */
export const closeTask = (rootId: string, discard = false, how = '') => dispatchEvent(new CustomEvent('forkspace:close-task', { detail: { rootId, discard, how } }));

/** Mark an agent done, saying what did it, with Undo: a stray key or click never loses it. */
export function markDone(rootId: string, how: string) {
  send({ type: 'setCompleted', nodeId: rootId, completed: true, how });
  toast('Marked done. It’s in History.', 'info', { label: 'Undo', run: () => send({ type: 'setCompleted', nodeId: rootId, completed: false }) });
}

/** Where an agent stands, most urgent first: it needs you, it failed, it finished and you haven't
 * looked, it's working, or it's resting. */
export type AgentState = 'needs' | 'failed' | 'ready' | 'checks' | 'working' | 'idle';

// When you were last in each agent. What you've been working on stays On your desk for DESK_MS,
// and its topic word fades from that moment (or from its own last step, if later).
const TOUCH_KEY = 'forkspace:touched-at';
const DESK_MS = 4 * 3600_000;
const touchedTimes: Record<string, number> = (() => {
  try {
    return JSON.parse(localStorage.getItem(TOUCH_KEY) || '{}') ?? {};
  } catch {
    return {};
  }
})();
const touch = (id: string) => {
  const now = Date.now();
  touchedTimes[id] = now;
  for (const k of Object.keys(touchedTimes)) if (now - touchedTimes[k] > 2 * 86400_000) delete touchedTimes[k];
  try {
    localStorage.setItem(TOUCH_KEY, JSON.stringify(touchedTimes));
  } catch {}
};
// Dragged to Earlier (or put away from the menu): off the desk until you open it again.
const OFF_KEY = 'forkspace:desk-off';
const offTimes: Record<string, number> = (() => {
  try {
    return JSON.parse(localStorage.getItem(OFF_KEY) || '{}') ?? {};
  } catch {
    return {};
  }
})();
const offDesk = (id: string) => {
  offTimes[id] = Date.now();
  for (const k of Object.keys(offTimes)) if (Date.now() - offTimes[k] > 2 * 86400_000) delete offTimes[k];
  try {
    localStorage.setItem(OFF_KEY, JSON.stringify(offTimes));
  } catch {}
};
const touchedAt = (t: AgentRow) => Math.max(touchedTimes[t.root.id] ?? 0, Number.isFinite(t.seen) ? (t.seen ?? 0) : 0);
export const STATE_ORDER: AgentState[] = ['needs', 'failed', 'ready', 'working', 'checks', 'idle'];
export const STATE_LABEL: Record<AgentState, string> = { needs: 'Needs you', failed: 'Failed', ready: 'Ready', checks: 'Checks', working: 'Working', idle: 'Idle' };
/** `seen` is when you first saw what it last did. Infinity while there's a result you haven't seen.
 * `prWaits`: the agent itself is resting, but one of its pull requests waits on you, so it needs you. */
export type AgentRow = ThreadRow & { state: AgentState; seen: number; prWaits?: boolean; /** Its own state, before a waiting pull request counts. */ own: AgentState };
const underWay = (t: AgentRow) =>
  isActive({ live: (t.state === 'working' && !t.quiet) || t.state === 'needs', openPr: t.branches.some((b) => prsOf(b.branch).some((p) => p.state === 'OPEN')), last: t.at, seen: t.seen, shelf: t.root.shelf });
const shelve = (t: AgentRow, to: 'active' | 'idle') => send({ type: 'setShelf', nodeId: t.root.id, to });
/** Working or waiting on you itself: it can't be put away until it's done. A pull request waiting on you doesn't hold it. */
const held = (t: AgentRow) => t.own === 'working' || t.own === 'needs';

/** Every open agent on every project, with its state, most urgent first. */
export function useAgentRows(): AgentRow[] {
  const { nodes, branches, boards } = useStore();
  const ready = useReady();
  return useMemo(() => {
    const readyRoots = new Set<string>();
    for (const id of ready) if (isTurn(nodes[id])) readyRoots.add(rootOf(nodes, id)?.id ?? '');
    const seen = new Map<string, number>();
    for (const n of Object.values(nodes)) {
      const at = isTurn(n) ? seenAt(n.id) : 0;
      const root = at && rootOf(nodes, n.id)?.id;
      if (root) seen.set(root, Math.max(at, seen.get(root) ?? 0));
    }
    return threadsOf(nodes, branches, boards, ready)
      .filter((t) => !isFinished(t) && t.root.boardId)
      .map((t): AgentRow => {
        const k = statusKind(t);
        const own: AgentState = k === 'needs' ? 'needs' : k === 'failed' ? 'failed' : k === 'working' ? 'working' : readyRoots.has(t.root.id) ? 'ready' : k === 'checks' ? 'checks' : 'idle';
        // statusKind ignores pull requests on purpose; here, a question waiting on one of them counts.
        const prWaits = own !== 'needs' && own !== 'failed' && own !== 'working' && prsOfRow(t).some(prNeeds);
        return { ...t, state: prWaits ? 'needs' : own, own, prWaits, seen: readyRoots.has(t.root.id) ? Infinity : (seen.get(t.root.id) ?? 0) };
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
  onPickPr,
  onPickPrWindow,
  onPickBeside,
  onNew,
  onNewBoard,
  onBoardSettings,
  onSearch,
  onPickProject,
  onPage,
  onHistory,
  onSettings,
  onCollapse,
  onWatch,
}: {
  board: Board | null;
  currentRootId: string | null;
  page: Page;
  counts: { work: number; notes: number };
  onBoard: (id: string) => void;
  onPick: (tip: TurnNode) => void;
  /** Open this very branch: a pull request's tag. */
  /** A pull request: the agent's main chat (its last step), its first step's id, and the pull request. */
  onPickPr: (tip: TurnNode, root: string, url: string) => void;
  /** The same, in a window of its own. */
  onPickPrWindow: (tip: TurnNode, root: string, url: string) => void;
  onPickBeside: (tip: TurnNode) => void;
  onNew: (boardId?: string) => void;
  onNewBoard: () => void;
  onBoardSettings: (id: string) => void;
  onSearch: () => void;
  /** ⌘P: the project picker. */
  onPickProject: () => void;
  onPage: (p: 'work' | 'notes' | 'journal' | 'today') => void;
  onHistory: () => void;
  onSettings: () => void;
  onCollapse: () => void;
  /** Watch: one agent coding, like an editor. */
  onWatch: () => void;
}) {
  useTick();
  const { nodes, boards, branches } = useStore();
  const rows = useAgentRows();
  const readyIds = useReady();
  // Every open pull request you're tracking, the done agents' too: they're read until merged or let go.
  // Ones merged in the last day stay too, at the end, so the chips can say what got merged.
  const trackedPrs = useMemo(() => {
    const seen = new Set<string>();
    const since = Date.now() - MERGED_FOR_MS;
    const keep = (pr: PrInfo) => pr.state === 'OPEN' || (pr.state === 'MERGED' && (pr.mergedAt ?? pr.checkedAt ?? 0) > since);
    return threadsOf(nodes, branches, boards, readyIds)
      .filter((t) => t.root.boardId)
      .flatMap((t) =>
        t.branches.flatMap((b) =>
          prsOf(b.branch)
            .filter((pr) => keep(pr) && !pr.untracked && (pr.byYou || pr.author) && !seen.has(pr.url) && seen.add(pr.url))
            .map((pr) => ({ pr, branchId: b.branchId, t, done: isFinished(t), line: t.branches.find((x) => x.branch?.prLine?.of === b.branchId && x.branch.prLine.url === pr.url)?.last })),
        ),
      )
      .sort((a, b) => Number(a.pr.state === 'MERGED') - Number(b.pr.state === 'MERGED') || Number(prNeeds(b)) - Number(prNeeds(a)) || a.pr.number - b.pr.number);
  }, [nodes, branches, boards, readyIds]);
  const trackedUrls = useMemo(() => new Set(trackedPrs.map((x) => x.pr.url)), [trackedPrs]);
  // Tracked pull requests start folded, as a row of chips (1 needs you, 2 merged). Your choice is kept.
  const [trkFolded, setTrkFolded] = useState(() => {
    try {
      return localStorage.getItem('forkspace:sb-tracked-folded') !== '0';
    } catch {
      return true;
    }
  });
  const foldTracked = () =>
    setTrkFolded((v) => {
      try {
        localStorage.setItem('forkspace:sb-tracked-folded', v ? '0' : '1');
      } catch {}
      return !v;
    });
  // An agent and its tracked pull requests light up together: pointing at the agent lights all of
  // them, pointing at one pull request lights only that one (url) and its agent.
  const [linked, setLinked] = useState<{ root: string; url?: string } | null>(null);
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
    if (peek) document.querySelector(`.sb .sb-agent[data-root="${CSS.escape(peek)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [peek]);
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

  // State labels pop in when they change, not on first paint.
  const settled = useRef(false);
  useEffect(() => void (settled.current = true), []);
  const byBoard = new Map<string, AgentRow[]>();
  for (const t of rows) byBoard.set(t.root.boardId, [...(byBoard.get(t.root.boardId) ?? []), t]);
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
    ...(underWay(t) && groupOf(t) === 'desk' ? [{ label: 'Move to Earlier', icon: 'chevronDown', onClick: () => toDesk(t.root.id, false) } as MenuItem] : []),
    ...(underWay(t) && groupOf(t) === 'idle' ? [{ label: 'Move back to Done', icon: 'chevronUp', onClick: () => toDesk(t.root.id, true) } as MenuItem] : []),
    ...(held(t) ? [] : [{ label: underWay(t) ? 'Put away' : 'Move to Active', icon: underWay(t) ? 'chevronDown' : 'chevronUp', onClick: () => shelve(t, underWay(t) ? 'idle' : 'active') } as MenuItem]),
    { label: 'Open beside', icon: 'split', hint: '⌘-click', onClick: () => onPickBeside(tipFrom(nodes, t.root.id)) },
    { label: 'Repeat on a schedule…', icon: 'clock', onClick: () => repeatThread(nodes, t.root.id) },
    { label: 'Rename', icon: 'note', hint: 'double-click', onClick: () => setRenaming(t.root.id) },
    ...prsIn(t).map(({ pr }): MenuItem => ({ label: `Open #${pr.number} on GitHub`, icon: 'external', onClick: () => void window.open(pr.url, '_blank', 'noopener') })),
    ...((layout.pins[t.root.boardId] ?? []).includes(t.root.id)
      ? []
      : ([
          'sep',
          { label: 'Move up', icon: 'chevronUp', onClick: () => nudge(t, -1) },
          { label: 'Move down', icon: 'chevronDown', onClick: () => nudge(t, 1) },
        ] as MenuItem[])),
    'sep',
    { label: 'Mark done', icon: 'check', hint: 'closes it', onClick: () => closeTask(t.root.id, false, 'Sidebar menu, Mark done') },
    { label: 'Discard', icon: 'trash', danger: true, onClick: () => closeTask(t.root.id, true) },
  ];
  const at = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  // Each project's agents: pinned ones first, then your order, the same as the tabs at the top. Drag
  // a row up or down (or use Move up / Move down) and its tab moves too, and the other way round.
  const isPinned = (t: AgentRow) => (layout.pins[t.root.boardId] ?? []).includes(t.root.id);
  const ordered = (b: string): AgentRow[] => {
    const all = byBoard.get(b) ?? [];
    const pinned = (layout.pins[b] ?? []).map((id) => all.find((t) => t.root.id === id)).filter((t): t is AgentRow => !!t);
    return [...pinned, ...mineInOrder(b, all)];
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
    // Which part it's in comes from what it's doing, so it moves within its part.
    const list = ordered(t.root.boardId).filter((x) => !isPinned(x) && underWay(x) === underWay(t));
    const other = list[list.findIndex((x) => x.root.id === t.root.id) + dir];
    if (other) place(t.root.boardId, t.root.id, other.root.id, dir === 1);
  };
  const [drag, setDrag] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  // Dragging an agent to the other part: onto Active, or onto its own project to put it away.
  const [over, setOver] = useState<string | null>(null);
  const dropZone = (id: string, to: 'active' | 'idle') => {
    const moves = () => {
      const d = drag ? rows.find((x) => x.root.id === drag) : undefined;
      return d && (to === 'active' ? !underWay(d) : underWay(d) && !held(d) && d.root.boardId === id) ? d : undefined;
    };
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!moves()) return;
        e.preventDefault();
        if (over !== id) setOver(id);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((x) => (x === id ? null : x));
      },
      onDrop: (e: React.DragEvent) => {
        const d = moves();
        setOver(null);
        if (!d) return;
        e.preventDefault();
        shelve(d, to);
        setDrag(null);
        setDropAt(null);
      },
    };
  };
  // Agents slide to their new place when they start, finish or reorder.
  const agentsBox = useRef<HTMLDivElement>(null);
  // Home sits first, then the projects, always in the same order.
  const homeB = boards.find((b) => b.home);
  const projects = boards.filter((b) => !b.home);
  const working = [...(homeB ? [homeB] : []), ...projects].flatMap((b) => ordered(b.id).filter(underWay));
  // The moment an agent becomes ready, needs you or fails, its row flashes once.
  const seenState = useRef(new Map<string, string>());
  // Opening a Ready agent marks it seen, which would drop it to Earlier under your cursor. It keeps its
  // place while it's the one you're in, and moves once you go elsewhere. seenState still holds what the
  // last paint showed, so the state it had when you clicked is known here.
  const stay = useRef<{ id: string; ready: boolean } | null>(null);
  const inAgent = page === 'board' ? currentRootId : null;
  if (stay.current?.id !== inAgent) stay.current = inAgent ? { id: inAgent, ready: seenState.current.get(inAgent) === 'ready' } : null;
  // Only its group holds still; its dot and the end of its line already say it's been seen.
  // What you were just in stays On your desk for a few hours, instead of sinking to Earlier the moment you look away.
  // Put it away while you're in it, and that wins: being in it no longer counts until you come back.
  const kept = (id: string, since: number) => (offTimes[id] ?? 0) < since;
  const entered = useRef(0);
  useEffect(() => {
    if (!inAgent) return;
    const since = (entered.current = Date.now());
    touch(inAgent);
    const iv = setInterval(() => kept(inAgent, since) && touch(inAgent), 60_000);
    return () => {
      clearInterval(iv);
      if (kept(inAgent, since)) touch(inAgent);
    };
  }, [inAgent]);
  const groupOf = (t: AgentRow): Group => {
    // A pull request waiting on you is flagged under Tracked pull requests: its agent stays where it is.
    const g = (t.own === 'idle' || t.own === 'checks') && stay.current?.ready && stay.current.id === t.root.id ? 'ready' : t.own;
    const last = touchedAt(t);
    return g === 'idle' && ((t.root.id === inAgent && kept(t.root.id, entered.current)) || (Date.now() - last < DESK_MS && last > (offTimes[t.root.id] ?? 0))) ? 'desk' : g;
  };
  // On your desk and Earlier are yours to arrange: drag between them, or use the row's menu.
  const [, redesk] = useState(0);
  const toDesk = (id: string, on: boolean) => {
    if (on) touch(id);
    else offDesk(id);
    redesk((n) => n + 1);
  };
  const deskZone = (key: string) => {
    const to = key === 'done' ? 'desk' : key === 'idle' ? 'idle' : null;
    const moves = () => {
      const d = to && drag ? rows.find((x) => x.root.id === drag) : undefined;
      return d && underWay(d) && groupOf(d) !== to && (groupOf(d) === 'desk' || groupOf(d) === 'idle') ? d : undefined;
    };
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!moves()) return;
        e.preventDefault();
        e.stopPropagation();
        if (over !== 'g-' + key) setOver('g-' + key);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((x) => (x === 'g-' + key ? null : x));
      },
      onDrop: (e: React.DragEvent) => {
        const d = moves();
        setOver(null);
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        toDesk(d.root.id, to === 'desk');
        setDrag(null);
        setDropAt(null);
      },
    };
  };
  const [flashing, setFlashing] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const now: string[] = [];
    for (const t of working) {
      const was = seenState.current.get(t.root.id);
      if (was && was !== t.own && (t.own === 'ready' || t.own === 'needs' || t.own === 'failed')) now.push(t.root.id);
      seenState.current.set(t.root.id, t.own);
      // The agent you're in turned Ready while you were there: it holds its place too.
      if (t.own === 'ready' && stay.current?.id === t.root.id) stay.current.ready = true;
    }
    if (!now.length) return;
    setFlashing((x) => new Set([...x, ...now]));
    const tm = setTimeout(() => setFlashing((x) => new Set([...x].filter((id) => !now.includes(id)))), 1500);
    return () => clearTimeout(tm);
  }, [working.map((t) => `${t.root.id}:${t.own}`).join(',')]);
  // Agents whose pull requests are listed under them. Folded until you click the marker.
  const [prOpen, setPrOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('forkspace:sb-prs') || '[]'));
    } catch {
      return new Set();
    }
  });
  const togglePrs = (id: string) =>
    setPrOpen((x) => {
      const n = new Set(x);
      if (!n.delete(id)) n.add(id);
      try {
        localStorage.setItem('forkspace:sb-prs', JSON.stringify([...n]));
      } catch {}
      return n;
    });
  const idle = (b: Board) => ordered(b.id).filter((t) => !underWay(t));
  // j/k move down and up the inbox, Enter opens, e marks done, Esc lets go. Not while you type.
  const [kbSel, setKbSel] = useState<string | null>(null);
  const inbox = byState(working, groupOf).flatMap((g) => g.rows);
  const inboxKey = inbox.map((t) => t.root.id).join();
  // The keys are in keys.ts; Esc is fixed. Mark done goes to the picked agent first, else the one you're in.
  const ids = inbox.map((t) => t.root.id);
  const picked = kbSel && ids.includes(kbSel) ? kbSel : null;
  const move = (d: 1 | -1) => {
    if (!ids.length) return false;
    // With nothing picked yet, j/k start from the agent you're in.
    const start = picked ?? (currentRootId && ids.includes(currentRootId) ? currentRootId : null);
    const i = start ? ids.indexOf(start) : d === 1 ? -1 : ids.length;
    const next = ids[Math.max(0, Math.min(ids.length - 1, i + d))];
    setKbSel(next);
    document.querySelector(`.sb .sb-agent[data-root="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  useKeys(
    {
      'sidebar.down': () => move(1),
      'sidebar.up': () => move(-1),
      'sidebar.open': () => (picked ? void onPick(tipFrom(nodes, picked)) : false),
      'agent.done': () => {
        if (!picked) return false;
        const i = ids.indexOf(picked);
        void closeTask(picked, false, 'E key on the agent picked in the sidebar');
        setKbSel(ids[i + 1] ?? ids[i - 1] ?? null);
      },
    },
    { prio: 10 },
  );
  useEffect(() => {
    if (!picked) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !typingIn(e.target) && (e.preventDefault(), setKbSel(null));
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [picked]);
  // Opening an agent any other way lets go of the j/k mark.
  useEffect(() => setKbSel((x) => (x === currentRootId ? x : null)), [currentRootId]);
  useFlip(agentsBox, [...working, ...boards.flatMap(idle)].map((t) => t.root.id).join());
  // Home is also where Today lives: what needs you, what's ready, and a box for the next agent.
  const openHome = () => {
    const show = (id: string) => (onBoard(id), onPage('today'));
    if (homeB) return show(homeB.id);
    request<Board>({ type: 'ensureHome' })
      .then((b) => show(b.id))
      .catch((e) => toast(String(e?.message ?? e), 'error'));
  };
  // Counted like Today, which the Home line opens: a pull request waiting on you counts.
  const needsN = working.filter((t) => t.state === 'needs' || t.state === 'failed').length;
  const workingN = working.filter((t) => t.own === 'working').length;
  // Which projects are folded: yours to choose, kept. Open unless you fold it; Home is the other way
  // round, so it stays one line above Active.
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
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  const isFolded = (id: string) => folded[id] ?? id === homeB?.id;
  // The agent you open is never hidden: its project unfolds. Nothing else moves.
  const currentBoardId = currentRootId ? rows.find((t) => t.root.id === currentRootId)?.root.boardId : undefined;
  useEffect(() => {
    const t = rows.find((x) => x.root.id === currentRootId);
    if (currentBoardId && isFolded(currentBoardId) && t && !underWay(t)) setFolded(currentBoardId, false);
  }, [currentBoardId]);

  const mark = (b: Board | undefined, size = 18) =>
    !b || b.home ? (
      <span className="sb-home-mark" style={size !== 18 ? { width: size, height: size } : undefined}>
        <Icon name="home" size={size - 6} strokeWidth={2} />
      </span>
    ) : (
      <ProjectMark board={b} size={size} />
    );
  const boardRow = (b: Board, open: boolean) => {
    const list = idle(b);
    // Open, each agent shows its own state, so the project line stays quiet.
    const quiet = open && list.length > 0;
    const r = list.filter((t) => t.state === 'ready').length;
    return (
      <button
        key={b.id}
        className={`sb-board ${(b.home ? page === 'today' : b.id === board?.id && page !== 'today') ? 'on' : ''}`}
        onClick={() => (b.home ? openHome() : onBoard(b.id))}
        onContextMenu={(e) => at(e, boardMenu(b))}
        title={b.home ? 'Home: an agent for everything else (files, Chrome, your projects and to-dos)' : b.cwd}
      >
        {/* The fold arrow shows over the mark on hover, so it takes no column of its own. */}
        <span className={`sb-slot ${list.length ? 'folds' : ''}`}>
          {mark(b)}
          {list.length > 0 && (
            <span
              className={`sb-caret ${open ? 'open' : ''}`}
              role="button"
              tabIndex={-1}
              aria-label={open ? `Fold ${b.name}` : `Show ${b.name}'s agents`}
              title={open ? 'Fold' : `Show ${list.length} agent${list.length === 1 ? '' : 's'}`}
              onClick={(e) => {
                e.stopPropagation();
                setFolded(b.id, open);
              }}
            >
              <Icon name="chevronRight" size={11} strokeWidth={2.4} />
            </span>
          )}
        </span>
        <span className="sb-name ellipsis">{b.name}</span>
        {/* State and the hover button share one slot, so nothing moves on hover. */}
        <span className="sb-tail">
          <span className="sb-tail-st">
            {b.home && needsN > 0 ? <span className="sb-fact st-needs" title={`${needsN} need${needsN === 1 ? 's' : ''} you`}>{needsN}</span> : quiet ? null : list.some((t) => t.state === 'failed') ? <span className="sb-pill failed">Failed</span> : r > 0 ? <span className="sb-pill ready">{r} ready</span> : list.length ? <span className="sb-count-n">{list.length}</span> : null}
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
              const up = underWay(t);
              const own = boards.find((b) => b.id === t.root.boardId);
              const prs = prsIn(t).sort((a, b) => a.pr.number - b.pr.number);
              const kinds = prs.map((p) => prLabel(p.pr, p.line).kind);
              const prWorst = ['warn', 'bad', 'talk', 'fix', 'run', 'ok'].find((k) => kinds.includes(k)) ?? (kinds.every((k) => k === 'done') ? 'done' : '');
              // Folded, one waiting on you still shows here, unless Tracked pull requests already counts it.
              const prsShown = prOpen.has(t.root.id) ? prs : prs.filter((p) => prNeeds(p) && !trackedUrls.has(p.pr.url));
              return (
                <div
                  key={t.root.id}
                  style={{ '--hue': own && !own.home ? boardHue(boards, own.id) : 'var(--accent)' } as React.CSSProperties}
                  className={`sb-agent-wrap ${up ? 'up' : ''} ${linked?.root === t.root.id && trackedPrs.some((x) => x.t.root.id === t.root.id) ? 'linked' : ''} ${flashing.has(t.root.id) ? 'flash' : ''} ${drag === t.root.id ? 'dragging' : ''} ${dropAt?.id === t.root.id ? (dropAt.after ? 'drop-below' : 'drop-above') : ''}`}
                  data-flip={t.root.id}
                  onMouseEnter={() => setLinked({ root: t.root.id })}
                  onMouseLeave={() => setLinked((x) => (x?.root === t.root.id && !x.url ? null : x))}
                  draggable={renaming !== t.root.id}
                  onDragStart={(e) => {
                    setDrag(t.root.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', t.root.id);
                  }}
                  onDragOver={(e) => {
                    const d = drag && rows.find((x) => x.root.id === drag);
                    if (!d || isPinned(d) || isPinned(t) || d.root.id === t.root.id || d.root.boardId !== t.root.boardId || underWay(d) !== underWay(t)) return;
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const after = e.clientY > r.top + r.height / 2;
                    if (dropAt?.id !== t.root.id || dropAt.after !== after) setDropAt({ id: t.root.id, after });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (drag && dropAt?.id === t.root.id) place(t.root.boardId, drag, dropAt.id, dropAt.after);
                    setDrag(null);
                    setDropAt(null);
                  }}
                  onDragEnd={() => (setDrag(null), setDropAt(null), setOver(null))}
                >
                <button
                  className={`sb-agent ${on ? 'on' : ''} ${kbSel === t.root.id ? 'kb' : ''} ${peek === t.root.id ? 'peek' : ''} st-${t.state} ${t.seen === Infinity ? 'unseen' : ''}`}
                  data-root={t.root.id}
                  onClick={(e) => renaming !== t.root.id && (e.metaKey || e.ctrlKey || e.altKey ? onPickBeside : onPick)(tipFrom(nodes, t.root.id))}
                  onDoubleClick={() => setRenaming(t.root.id)}
                  onContextMenu={(e) => at(e, agentMenu(t))}
                  data-peek={renaming === t.root.id ? undefined : t.root.id}
                  title={`${t.title}\n${own?.name ?? ''} · ${STATE_LABEL[t.own]}${t.prWaits ? ' · its pull request needs you' : ''}`}
                >
                  {/* One glyph for where it stands. The group above says the rest; the project is in the tooltip. */}
                  <span className={`sb-slot sb-glyph st-${t.state}`}>
                    <StatusIcon kind={t.state} size={13} />
                  </span>
                  {renaming === t.root.id ? nameBox(t, 'sb-agent-t') : <span className="sb-agent-t ellipsis">{t.title}</span>}
                  {prs.length > 0 && (
                    <span
                      className={`sb-prmark k-${prWorst} ${prOpen.has(t.root.id) ? 'open' : ''}`}
                      role="button"
                      tabIndex={-1}
                      aria-expanded={prOpen.has(t.root.id)}
                      title={`${prs.length === 1 ? 'One pull request' : `${prs.length} pull requests`}. Click to ${prOpen.has(t.root.id) ? (prs.some((p) => prNeeds(p) && !trackedUrls.has(p.pr.url)) ? 'fold all but the ones waiting on you' : 'fold them') : prsShown.length ? 'list them all here' : 'list them here'}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePrs(t.root.id);
                      }}
                    >
                      <Icon name="branch" size={12} />
                    </span>
                  )}
                  <span className="sb-tail">
                  <span className="sb-tail-st">
                  {isPinned(t) ? <Icon name="pin" size={11} /> : <span className="sb-age">{age(t.at)}</span>}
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
                      closeTask(t.root.id, false, '× on its sidebar row');
                    }}
                  >
                    <Icon name="x" size={11} />
                  </span>
                  </span>
                  </span>
                </button>
                <Collapse open={prsShown.length > 0} className="sb-prlist">
                  {prsShown.map(({ pr, line }) => (
                    <PrRow
                      key={pr.url}
                      rootId={t.root.id}
                      pr={pr}
                      line={line}
                      here={on}
                      onOpen={() => onPickPr(tipFrom(nodes, t.root.id), t.root.id, pr.url)}
                      onMenu={(e) =>
                        at(e, [
                          { label: 'Open its chat', icon: 'chevronRight', onClick: () => onPickPr(tipFrom(nodes, t.root.id), t.root.id, pr.url) },
                          { label: 'Open in its own window', icon: 'expand', onClick: () => onPickPrWindow(tipFrom(nodes, t.root.id), t.root.id, pr.url) },
                          { label: 'Open on GitHub', icon: 'external', hint: '⌘-click', onClick: () => void window.open(pr.url, '_blank', 'noopener') },
                        ])
                      }
                    />
                  ))}
                </Collapse>
                {(subsOf.get(t.root.id) ?? []).map((e) => {
                  const k = String((e.input as any)?.subagent_type ?? '');
                  return (
                    <button
                      key={e.id}
                      className={`sb-sub ${k === 'adversary' ? 'adv' : ''} ${subRunning(e) ? 'run' : 'ended'}`}
                      onClick={() => showSub(t.root.id, e.id)}
                      title={`${String((e.input as any)?.description ?? '')}${e.subNow ? `\n${e.subNow}` : ''}\nClick to see it work`}
                    >
                      <span className="sb-elbow" aria-hidden />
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

  /** A project and, under it, its idle agents. */
  const project = (b: Board) => {
    const list = idle(b);
    const open = !isFolded(b.id);
    return (
      <div key={b.id} className={`sb-proj ${b.home ? 'home' : ''} ${over === b.id ? 'drop-in' : ''}`} {...dropZone(b.id, 'idle')}>
        {boardRow(b, open)}
        <Collapse open={open && list.length > 0}>
          <div className="sb-proj-body">{list.map((t) => agentRow(t))}</div>
        </Collapse>
      </div>
    );
  };

  return (
    <aside className="sb" aria-label="Projects and agents">
      <SidebarScene />
      <SizeGrip name="sidebar" className="grip-sb" label="Width of the sidebar" of={(g) => g.parentElement} min={200} max={() => Math.min(560, innerWidth * 0.45)} />
      <div className="sb-head">
        <span className="sb-mark">
          <Icon name="branch" size={13} strokeWidth={2.2} />
        </span>
        <b>Forkspace</b>
        <span className="spacer" />
        <button className="sb-icon sb-watch" onClick={onWatch} title="Watch an agent code, live (O)" aria-label="Watch">
          <Icon name="code" size={14} />
          {workingN > 0 && <span className="sb-watch-n">{workingN}</span>}
        </button>
        <button className="sb-icon" onClick={onSearch} title="Search everything (⌘K)" aria-label="Search">
          <Icon name="search" size={14} />
        </button>
        <button className="sb-icon" onClick={onCollapse} title="Hide sidebar (⌘\)" aria-label="Hide sidebar">
          <Icon name="sidebar" size={14} />
        </button>
      </div>

      <button className="sb-new" onClick={() => onNew(board?.id)} title={board ? `New agent in ${board.name} (N)` : 'New agent (N)'} disabled={!board && !projects.length && !homeB}>
        <Icon name="plus" size={13} />
        <span>New agent</span>
        {board && <span className="sb-new-in ellipsis">{board.name}</span>}
      </button>

      <div className="sb-tree" ref={agentsBox}>
        {homeB ? (
          project(homeB)
        ) : (
          <button className="sb-board" onClick={openHome} title="An agent for everything else: files, Chrome, your projects and to-dos">
            <span className="sb-slot">{mark(undefined)}</span>
            <span className="sb-name ellipsis">Home</span>
            {needsN > 0 && <span className="sb-fact st-needs">{needsN}</span>}
          </button>
        )}
        {/* Projects aren't listed: ⌘P finds one and opens a new agent in it. */}
        {projects.length ? (
          <button className="sb-pick" onClick={onPickProject} title="Pick a project and start an agent in it">
            <Icon name="folder" size={13} />
            <span className="ellipsis">Open a project</span>
            <kbd>{MOD}P</kbd>
          </button>
        ) : (
          <button className="sb-empty" onClick={onNewBoard}>
            <Icon name="plus" size={12} /> Add your first project
          </button>
        )}


        {working.length > 0 && (
          <div className={`sb-active ${over === 'active' ? 'drop-in' : ''}`} {...dropZone('active', 'active')}>
            {byState(working, groupOf, !!drag && ['desk', 'idle'].includes(groupOf(rows.find((x) => x.root.id === drag) ?? working[0]))).map((g) => (
              <div className={`sb-group g-${g.key} ${over === 'g-' + g.key ? 'drop-in' : ''}`} key={g.key} {...deskZone(g.key)}>
                <div className="sb-sec">
                  <span>{g.name}</span>
                  <span className="sb-count-n">{g.rows.length}</span>
                </div>
                {g.rows.map((t) => agentRow(t))}
              </div>
            ))}
          </div>
        )}

        {trackedPrs.length > 0 && (
          <div className="sb-tracked">
            {/* The heading, with one small chip per state at its end: just the count, in the state's colour
                (1 needs you, 2 merged). Folded by default; the heading or any chip opens the list. */}
            <div className="sb-sec sb-trk-head">
              <button
                className={`sb-sec-fold ${trkFolded ? '' : 'open'}`}
                onClick={foldTracked}
                aria-expanded={!trkFolded}
                title={`Open pull requests Forkspace keeps reading, even after you mark their agent done, and the ones merged in the last day. When one needs you again, its agent comes back.\nClick to ${trkFolded ? 'list them' : 'fold them'}.`}
              >
                <span className="sb-sec-name">
                  <Icon name="chevronRight" size={10} strokeWidth={2.4} />
                  Pull requests
                </span>
              </button>
              <span className="sb-trk-chips">
                {CHIPS.map(([kind, word]) => {
                  const n = trackedPrs.filter((x) => prLabel(x.pr, x.line).kind === kind).length;
                  return n ? (
                    <button
                      key={kind || 'plain'}
                      className={`sb-pr sb-chip ${kind}`}
                      onClick={foldTracked}
                      aria-expanded={!trkFolded}
                      aria-label={`${n} ${word}`}
                      title={`${n} ${word}. Click to ${trkFolded ? 'list them' : 'fold them'}`}
                    >
                      {n}
                    </button>
                  ) : null;
                })}
              </span>
            </div>
            <Collapse open={!trkFolded}>
            {trackedPrs.map((x) => {
              const st = prLabel(x.pr, x.line);
              const open = () => {
                onPickPr(tipFrom(nodes, x.t.root.id), x.t.root.id, x.pr.url);
                // Its agent, if it's in the list, shows where it is.
                document.querySelector(`.sb-agent[data-root="${x.t.root.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                setFlashing((f) => new Set([...f, x.t.root.id]));
                setTimeout(() => setFlashing((f) => new Set([...f].filter((id) => id !== x.t.root.id))), 1500);
              };
              return (
                <button
                  key={x.pr.url}
                  className={`sb-trk k-${st.kind} ${linked?.root === x.t.root.id && (!linked.url || linked.url === x.pr.url) ? 'linked' : ''} ${x.done || x.pr.state === 'MERGED' ? 'away' : ''}`}
                  onMouseEnter={() => setLinked({ root: x.t.root.id, url: x.pr.url })}
                  onMouseLeave={() => setLinked((l) => (l?.url === x.pr.url ? null : l))}
                  onClick={(e) => (e.metaKey || e.ctrlKey ? window.open(x.pr.url, '_blank', 'noopener') : open())}
                  onContextMenu={(e) =>
                    at(e, [
                      { label: 'Open its chat', icon: 'chevronRight', onClick: open },
                      { label: `Open #${x.pr.number} on GitHub`, icon: 'external', onClick: () => void window.open(x.pr.url, '_blank', 'noopener') },
                      { label: 'Stop tracking', icon: 'x', onClick: () => send({ type: 'trackPr', branchId: x.branchId, url: x.pr.url, on: false }) },
                    ])
                  }
                  title={`${x.pr.title ?? 'Pull request'} #${x.pr.number}\n${st.label}\nAgent: ${x.t.title}${x.done ? ' (done: still watched, and it comes back when this needs you)' : ''}\nClick for its chat. ⌘-click for GitHub. Right-click to stop tracking`}
                >
                  <span className="sb-pr-n">#{x.pr.number}</span>
                  <span className="sb-trk-t ellipsis">{x.pr.title ?? 'Pull request'}</span>
                  <span className={`sb-pr ${st.kind}`}>
                    {st.working && <span className="tx-spin sb-st" />}
                    {st.label}
                  </span>
                </button>
              );
            })}
            </Collapse>
          </div>
        )}
      </div>

      <CloudChip />
      <nav className="sb-foot">
        <button className="sb-link" title="History" aria-label="History" onClick={(e) => {
            // The list opens beside the rail, its bottom near the link.
            const r = e.currentTarget.getBoundingClientRect();
            const aside = e.currentTarget.closest('.sb')!.getBoundingClientRect();
            dispatchEvent(new CustomEvent('forkspace:history', { detail: { x: aside.right + 8, bottom: Math.max(8, innerHeight - r.bottom) } }));
            onHistory();
          }}>
          <Icon name="clock" size={17} />
        </button>
        <button className={`sb-link ${page === 'notes' ? 'on' : ''}`} onClick={() => onPage('notes')} title={counts.notes ? `Notes: ${counts.notes} saved to review` : 'Notes'} aria-label="Notes">
          <Icon name="folder" size={17} />
          {counts.notes > 0 && <span className="sb-count accent">{counts.notes}</span>}
        </button>
        <button className={`sb-link ${page === 'journal' ? 'on' : ''}`} onClick={() => onPage('journal')} title="Journal" aria-label="Journal">
          <Icon name="cap" size={17} />
        </button>
        <button className="sb-link" onClick={openRepeats} title="Repeats" aria-label="Repeats">
          <Icon name="refresh" size={17} />
        </button>
        <span className="spacer" />
        <button className="sb-link" onClick={onSettings} title="Settings" aria-label="Settings">
          <Icon name="settings" size={17} />
        </button>
      </nav>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  );
}

/** How long a merged pull request stays under Tracked pull requests, and in its chip. */
const MERGED_FOR_MS = 24 * 3600_000;
/** The chips folded Tracked pull requests shows, most urgent first: a state's kind (from prLabel), and its words. */
const CHIPS: [string, string][] = [
  ['warn', 'need you'],
  ['bad', 'failing'],
  ['talk', 'with comments'],
  ['fix', 'being fixed'],
  ['run', 'checks running'],
  ['ok', 'ready to merge'],
  ['', 'open'],
  ['done', 'merged'],
];

/** The one short fact on an agent's row. The project is in the header and the row's tooltip. */
/** A pull request under its agent: its number, what it is, and where it stands. Lit while its row on the right is the one you're in. */
function PrRow({ rootId, pr, line, here, onOpen, onMenu }: { rootId: string; pr: PrInfo; line?: TurnNode; here: boolean; onOpen: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const st = prLabel(pr, line);
  const need = pr.chase?.need;
  const on = usePrPick(rootId)?.url === pr.url && here;
  return (
    <button
      className={`sb-kid ${on ? 'on' : ''} k-${st.kind} ${st.working ? 'busy' : ''}`}
      onContextMenu={onMenu}
      onClick={(e) => (e.metaKey || e.ctrlKey ? window.open(pr.url, '_blank', 'noopener') : onOpen())}
      title={`${pr.title ?? 'Pull request'} #${pr.number}${need ? `\n${need}` : ''}${pr.error ? `\nCouldn't read it: ${pr.error}` : ''}\nClick to open its chat beside the main one. Right-click for its own window. ⌘-click for GitHub`}
    >
      <span className="sb-pr-n">#{pr.number}</span>
      <span className="sb-kid-t ellipsis">{pr.title ?? 'Pull request'}</span>
      <span className={`sb-pr ${st.kind}`}>
        {st.working && <span className="tx-spin sb-st" />}
        {st.label}
      </span>
    </button>
  );
}

function fact(t: AgentRow): string {
  const pr = prsIn(t).find((p) => p.pr.state === 'OPEN')?.pr;
  switch (t.own) {
    case 'needs':
      return 'needs you';
    case 'failed':
      return 'failed';
    case 'checks':
      return 'checks';
    case 'ready':
      return pr ? 'PR open' : 'ready';
    default:
      return age(t.at);
  }
}

/** Active agents, by what they need from you. */
type Group = AgentState | 'desk';
function byState(rows: AgentRow[], groupOf: (t: AgentRow) => Group, dragging = false) {
  // A triage inbox: what needs you (its own question, a failure, or a pull request waiting on you),
  // what's running, what's done, and Earlier: done ones you haven't opened for a few hours, or moved
  // there yourself. Ties keep their order: pins and your own arrangement.
  const done = rows.filter((t) => t.state === 'ready' || t.state === 'idle');
  const groups = [
    { key: 'needs', name: 'Needs you', rows: rows.filter((t) => t.state === 'needs' || t.state === 'failed') },
    { key: 'running', name: 'Running', rows: rows.filter((t) => t.state === 'working' || t.state === 'checks') },
    { key: 'done', name: 'Done', rows: done.filter((t) => groupOf(t) !== 'idle') },
    { key: 'idle', name: 'Earlier', rows: done.filter((t) => groupOf(t) === 'idle') },
  ];
  // While a Done or Earlier row is held, both show, so the empty one is somewhere to drop it.
  return groups.filter((g) => g.rows.length || (dragging && (g.key === 'done' || g.key === 'idle')));
}

/** A running sub-agent's tool count and clock, ticking every second. */
function SubClock({ e }: { e: Extract<TurnEvent, { t: 'tool' }> }) {
  useTick(1000);
  const tools = Math.max(e.subTools ?? 0, (e.sub ?? []).filter((x) => x.t === 'tool').length);
  return (
    <span className="sb-sub-clock" title={`${tools} tool${tools === 1 ? '' : 's'} so far`}>
      {e.subStart ? secs(Date.now() - e.subStart) : '…'}
    </span>
  );
}

export const prsIn = (t: ThreadRow) => prsOfRow(t);
const prsOfRow = (t: ThreadRow) =>
  t.branches.flatMap((b) =>
    prsOf(b.branch)
      .map((pr) => {
        const line = t.branches.find((x) => x.branch?.prLine?.of === b.branchId && x.branch.prLine.url === pr.url);
        return { pr, line: line?.last };
      }),
  );

