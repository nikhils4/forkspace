import { ReactFlowProvider } from '@xyflow/react';
import { ChangesModal } from './ChangesModal.tsx';
import { resetTeamForNew, teamForNew } from './Team.tsx';
import { alsoForNew, resetAlsoForNew } from './AlsoPicker.tsx';
import { NoteSheet, setCodeOpener } from './ThreadNotes.tsx';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Attachment, FilesResult, NoteNode, TurnNode } from '../shared/types.ts';
import { BoardSettings, NewBoard } from './BoardForms.tsx';
import { ShotViewer } from './Shots.tsx';
// The terminal (xterm) loads only when you open it.
const MapView = lazy(() => import('./MapView.tsx').then((m) => ({ default: m.MapView })));
const TerminalPanel = lazy(() => import('./Terminal.tsx').then((m) => ({ default: m.TerminalPanel })));
import { bugReportUrl, ideaUrl } from './feedback.ts';
import { CodeView, fileCache } from './CodeView.tsx';
import { Composer, composerFocus, wantFork } from './Composer.tsx';
import { Splash, StartCommand, UnreachableScreen } from './Gate.tsx';
import { Icon } from './icons.tsx';
import { useAgents } from './Inbox.tsx';
import { WorkPage } from './Threads.tsx';
import { Dock, TaskTabs, ViewTools, rootOf, tipFrom, type ActiveTab } from './Workspace.tsx';
import { Today } from './Today.tsx';
import { Constellation } from './Constellation.tsx';
import { RingBar } from './Widgets.tsx';
import { closeTask, Sidebar } from './Sidebar.tsx';
import { ChangesPane, NewThreadPane } from './Reader.tsx';
import { openTodos, TodoPanel } from './Todos.tsx';
import { PreviewPanel, setPreviewOpen, togglePreview, usePreviewOpen } from './Preview.tsx';
import { AnimatePresence, QUICK, motion } from './motion.tsx';
import { KeySheet } from './Keys.tsx';
import { hintOf, installKeys, typingIn, useKeys } from './keys.ts';
import { ThemeStudio } from './ThemeStudio.tsx';
import { AgentPane, type Pick } from './Pane.tsx';
import { SubagentsSheet } from './Subagents.tsx';
import { prsOf, taskName, threadsOf } from './status.ts';
import { prNeeds, prsHere, showPr, usePrPick, type PrHere } from './PrBar.tsx';
import { PrWindow, ThreadWindow } from './PrWindow.tsx';
import { PrChat, PrColumn } from './PrColumn.tsx';
import { ImportSessions } from './Import.tsx';
import { JournalPage } from './Journal.tsx';
import { NotesPage } from './Notes.tsx';
import { UpdatePill } from './Updates.tsx';
import { THEMES, setTheme, toggleTerminal, useResolvedTheme, useTheme } from './theme.ts';
import { placeFor, placement } from './layout.ts';
import { Palette, type PaletteItem } from './Palette.tsx';
import { Settings, settingsTab } from './Settings.tsx';
import { inMacApp, toMac } from './native.ts';
import { dismissToast, request, send, snapshotNodes, toast, useStore } from './store.ts';
import { branchColor, STATUS_LABEL } from './nodes.tsx';
import { isLive, isTurn, latestLeaf, leaves, pathTo, plain } from './tree.ts';
import { ColumnGrips, columns, SizeGrip, useSizesFromOtherWindows } from './Grip.tsx';
import { AgentPeek } from './AgentPeek.tsx';
import { clearReady, setAttentionHandler, setLooking, useReady, useWatchFinishes } from './review.ts';
import { RepeatList, RepeatSheet, type RepeatAsk } from './Repeats.tsx';
import { AskHost, Sheet } from './ui.tsx';

type View = 'code' | 'map';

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

export default function App() {
  const { auth, loaded } = useStore();
  if (auth === 'unreachable' && !loaded) return <UnreachableScreen />;
  if (!loaded) return <Splash />;
  return (
    <ReactFlowProvider>
      <Shell />
    </ReactFlowProvider>
  );
}

function Shell() {
  const store = useStore();
  const [boardId, setBoardId] = useState<string | null>(ls.get('forkspace:board'));
  const [targets, setTargets] = useState<Record<string, string | null>>({});
  const [openId, setOpenIdRaw] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | 'new' | 'board' | 'devices' | 'import' | 'keys' | 'themes'>(null);
  // A saved response: open Notes, or go back to the step it came from.
  const goToRef = useRef<(t: TurnNode) => void>(() => {});
  useEffect(() => {
    const notes = () => setPage('notes');
    const step = (e: Event) => {
      const n = store.nodes[(e as CustomEvent<string>).detail];
      if (!n || !isTurn(n)) return toast('That step is gone.', 'error');
      // From Settings (an agent still working) or any other sheet: the agent's tab, not the sheet.
      setSheet(null);
      setPage('board');
      goToRef.current(n);
    };
    addEventListener('forkspace:open-notes', notes);
    const settings = (e: Event) => (setBoardId((e as CustomEvent<string>).detail), setSheet('board'));
    addEventListener('forkspace:board-settings', settings);
    const file = (e: Event) => setChanges((c) => c ?? { file: String((e as CustomEvent).detail) });
    addEventListener('forkspace:file', file);
    addEventListener('forkspace:open-step', step);
    return () => (removeEventListener('forkspace:open-notes', notes), removeEventListener('forkspace:open-step', step), removeEventListener('forkspace:board-settings', settings), removeEventListener('forkspace:file', file));
  }, [store.nodes]);
  // "Sub-agents…" from a project or pane menu.
  const [subFor, setSubFor] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setSubFor((e as CustomEvent<string>).detail);
    addEventListener('forkspace:subagents', on);
    return () => removeEventListener('forkspace:subagents', on);
  }, []);
  // Repeating tasks: the list, and setting one up (from a chat, a menu or the list).
  const [repeatsOpen, setRepeatsOpen] = useState(false);
  const [repeatAsk, setRepeatAsk] = useState<RepeatAsk | null>(null);
  useEffect(() => {
    const list = () => setRepeatsOpen(true);
    const one = (e: Event) => setRepeatAsk((e as CustomEvent<RepeatAsk>).detail);
    addEventListener('forkspace:repeats', list);
    addEventListener('forkspace:repeat', one);
    return () => (removeEventListener('forkspace:repeats', list), removeEventListener('forkspace:repeat', one));
  }, []);
  // Desktop: the main area shows a board, or the Concepts page.
  const [page, setPage] = useState<'board' | 'notes' | 'work' | 'journal' | 'today'>('today');
  const filedCount = Object.values(store.nodes).filter((n) => n.kind === 'note' && n.filed).length;
  const [termOpen, setTermOpen] = useState(false);
  // A card's "Terminal here": show the panel and open a terminal in that card's folder.
  const [termFor, setTermFor] = useState<{ branchId: string; n: number; type?: string; tag?: string; run?: string; runId?: string; show?: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ branchId: string; type?: string; tag?: string; run?: string; runId?: string }>).detail;
      setTermFor({ ...d, n: Date.now() });
      setTermOpen(true);
    };
    addEventListener('forkspace:term-for', on);
    return () => removeEventListener('forkspace:term-for', on);
  }, []);
  // The phone ran a command: show it, when this window is on that project.
  const boardRef = useRef<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ boardId: string; branchId?: string; id: string }>).detail;
      if (d.boardId !== boardRef.current) return;
      setTermFor({ branchId: d.branchId ?? '', show: d.id, n: Date.now() });
      setTermOpen(true);
    };
    addEventListener('forkspace:term-show', on);
    return () => removeEventListener('forkspace:term-show', on);
  }, []);
  const [palette, setPalette] = useState(false);
  /** ⌘P: pick a project and start working in it. */
  const [projectPick, setProjectPick] = useState(false);
  const [codeOpen, setCodeOpen] = useState<{ path: string; line?: number; n: number } | null>(null);
  // Views are mounted on first visit and then kept alive, so switching never loses your place.
  const [visited, setVisited] = useState<Record<string, View[]>>({});
  const { waiting, running, needs } = useAgents();
  // Branches that need you: a question, a failure, failing checks or open PR comments.
  const readySet = useReady();
  const workCount = useMemo(
    () => threadsOf(store.nodes, store.branches, store.boards, readySet).reduce((a, t) => a + t.branches.filter((b) => ['needs', 'error', 'failing', 'feedback'].includes(b.stage)).length, 0),
    [store.nodes, store.branches, store.boards, readySet],
  );
  useWatchFinishes(store.nodes, store.loaded);

  // Nothing picked: the first project. Home only when you pick it, so a fresh install still gets Welcome.
  const board = store.boards.find((b) => b.id === boardId) ?? store.boards.find((b) => !b.home) ?? null;
  boardRef.current = board?.id ?? null;
  // Desktop: which view each board shows (Threads, Code, Map) and the step last open there.
  const [activeBy, setActiveBy] = useState<Record<string, ActiveTab>>(() => {
    try {
      return JSON.parse(ls.get('forkspace:active') || '{}');
    } catch {
      return {};
    }
  });
  const [lastOpen, setLastOpen] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(ls.get('forkspace:last-open') || '{}');
    } catch {
      return {};
    }
  });
  useEffect(() => ls.set('forkspace:active', JSON.stringify(activeBy)), [activeBy]);
  useEffect(() => ls.set('forkspace:last-open', JSON.stringify(lastOpen)), [lastOpen]);
  const rawDesk = (board && activeBy[board.id]) || 'stacks';
  const desk: ActiveTab = (['stacks', 'code', 'map'] as string[]).includes(rawDesk) ? rawDesk : 'stacks';
  // What the focused agent changed, on the right. Closed until you ask for it.
  // Changes open in a window now; the old side panel stays shut.
  const [sideOpen] = useState(false);
  const [changes, setChanges] = useState<{ file?: string; tour?: boolean } | null>(null);
  // Your to-do list, at the bottom of the right column. Open unless you hid it.
  const [todoOpen, setTodoOpen] = useState(() => ls.get('forkspace:todo-drawer') === 'open');
  useEffect(() => ls.set('forkspace:todo-drawer', todoOpen ? 'open' : 'closed'), [todoOpen]);
  // Something was added to the list (a plan from a reply): show it.
  useEffect(() => {
    const on = () => setTodoOpen(true);
    addEventListener('forkspace:todo-open', on);
    return () => removeEventListener('forkspace:todo-open', on);
  }, []);
  // Agents side by side: which ones each project shows, and which pane has focus.
  const [panesBy, setPanesBy] = useState<Record<string, string[]>>(() => {
    try {
      return JSON.parse(ls.get('forkspace:panes') || '{}');
    } catch {
      return {};
    }
  });
  const [focusBy, setFocusBy] = useState<Record<string, number>>({});
  // Pull requests beside an agent's chat: whether you opened or hid them. Untouched, they show when there is something in them.
  const [prSide, setPrSide] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(ls.get('forkspace:pr-side') || '{}');
    } catch {
      return {};
    }
  });
  useEffect(() => ls.set('forkspace:pr-side', JSON.stringify(prSide)), [prSide]);
  // With several agents on screen there is room for one agent's pull requests: the one you picked last.
  const [prRoot, setPrRoot] = useState<string | null>(null);
  const [prWin, setPrWin] = useState<{ root: string; url: string } | null>(null);
  // One chat pane in a window of its own, over everything else.
  const [paneWin, setPaneWin] = useState<{ board: string; pane: string } | null>(null);
  /** Constellation: every agent at once, over everything. A card opens its chat in a window on top. */
  const [sky, setSky] = useState(false);
  /** An agent opened from Constellation: its chat goes into a window once its pane is there. */
  const [skyOpen, setSkyOpen] = useState<{ root: string; pr?: string } | null>(null);
  /** Show a step where it belongs: a pull request's own chat in its card, anything else in the main chat. */
  const showCard = useCallback(
    (t: TurnNode) => {
      const root = rootOf(store.nodes, t.id)?.id;
      if (!root) return;
      const url = store.branches[t.branchId]?.prLine?.url;
      showPr(root, url);
      if (!url) return;
      setPrSide((x) => ({ ...x, [root]: true }));
      setPrRoot(root);
    },
    [store.nodes, store.branches],
  );
  useEffect(() => ls.set('forkspace:panes', JSON.stringify(panesBy)), [panesBy]);
  // The left rail with projects and agents.
  const [railOpen, setRailOpen] = useState(() => ls.get('forkspace:rail') !== 'closed');
  useSizesFromOtherWindows();
  useEffect(() => ls.set('forkspace:rail', railOpen ? 'open' : 'closed'), [railOpen]);
  const view: View = desk === 'map' ? 'map' : 'code';
  const targetId = board ? (targets[board.id] ?? null) : null;
  const target = targetId && isTurn(store.nodes[targetId]) ? (store.nodes[targetId] as TurnNode) : undefined;

  // The details panel, the selected card and the terminal follow each other:
  // opening details on a card selects it (the terminal follows the selection), and
  // selecting another card (clicking it, or sending a prompt) moves an open panel to it.
  const setOpenId = useCallback(
    (id: string | null) => {
      setOpenIdRaw(id);
      clearReady(id);
      const n = id ? store.nodes[id] : undefined;
      // Whatever you open becomes what you reply to on its project, even when that's another
      // project than the one on screen (else switching would jump back to the old one).
      if (n && isTurn(n)) setTargets((x) => (x[n.boardId] === n.id ? x : { ...x, [n.boardId]: n.id }));
    },
    [store.nodes],
  );
  // Also when the step only just arrived: a new thread's card can land a moment after you send.
  const targetLoaded = !!(targetId && store.nodes[targetId]);
  useEffect(() => {
    if (targetId && openId && openId !== targetId && isTurn(store.nodes[targetId])) setOpenIdRaw(targetId);
  }, [targetId, targetLoaded]);
  // Desktop: a step that opens (a card clicked, a notification, a search hit) reads in the
  // Threads view, with its thread picked on the left.
  // Before the screen is drawn: the new tab is never lit up over the old chat.
  const openLoaded = !!(openId && store.nodes[openId]);
  useLayoutEffect(() => {
    if (!openId || !isTurn(store.nodes[openId])) return;
    const n = store.nodes[openId] as TurnNode;
    if (n.boardId !== board?.id) setBoardId(n.boardId);
    setActiveBy((x) => ({ ...x, [n.boardId]: 'stacks' }));
    setLastOpen((x) => ({ ...x, [n.boardId]: n.id }));
  }, [openId, openLoaded]);
  // Coming back to Threads (or to a board): open the step you were last reading.
  useLayoutEffect(() => {
    if (!board || desk !== 'stacks' || page !== 'board' || openId) return;
    const id = lastOpen[board.id];
    if (id && isTurn(store.nodes[id]) && store.nodes[id].boardId === board.id) setOpenIdRaw(id);
  }, [board?.id, desk, page]);
  // The details panel belongs to the board: going to Concepts or Notes closes it.
  useLayoutEffect(() => {
    if (page !== 'board') setOpenIdRaw(null);
  }, [page]);

  useEffect(() => {
    if (board) ls.set('forkspace:board', board.id);
  }, [board?.id]);
  useEffect(() => {
    document.title = needs ? `(${needs}) Forkspace` : running.length ? '● Forkspace' : 'Forkspace';
    toMac({ type: 'badge', n: needs });
  }, [needs, running.length]);

  const setTargetId = useCallback(
    (id: string | null) => {
      if (board) setTargets((t) => ({ ...t, [board.id]: id }));
    },
    [board?.id],
  );

  // Open each board where you left off: its most recent branch tip.
  useEffect(() => {
    if (!board || board.id in targets) return;
    const tip = leaves(store.nodes, board.id)[0];
    setTargets((t) => ({ ...t, [board.id]: tip?.id ?? null }));
  }, [board?.id, store.nodes]);

  // Forget targets / details whose card was deleted (only after we have seen it exist).
  const seen = useRef(new Set<string>());
  useEffect(() => {
    for (const id of Object.keys(store.nodes)) seen.current.add(id);
    const gone = (id?: string | null) => !!id && seen.current.has(id) && !store.nodes[id];
    if (Object.values(targets).some(gone)) setTargets((t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, gone(v) ? null : v])));
    if (gone(openId)) setOpenId(null);
  }, [store.nodes]);

  const [pick, setPick] = useState<Pick | null>(null);
  const goTo = useCallback(
    (t: TurnNode) => {
      setBoardId(t.boardId);
      const dest = isLive(t) ? t.id : latestLeaf(store.nodes, t.id).id;
      showCard(store.nodes[dest] as TurnNode);
      setTargets((x) => ({ ...x, [t.boardId]: dest }));
      setPage('board');
      setOpenIdRaw(dest);
      clearReady(dest);
    },
    [store.nodes, showCard],
  );

  // Finished or needs you: say so where you'll see it, with a way to go straight there.
  useEffect(() => {
    setAttentionHandler((news) => {
      for (const a of news.slice(0, 3)) {
        const n = store.nodes[a.id];
        if (!n || !isTurn(n)) continue;
        const title = `${n.forPr ? `#${n.forPr} · ` : ''}${rootOf(store.nodes, n.id)?.title || n.prompt}`;
        const short = title.length > 46 ? `${title.slice(0, 45)}…` : title;
        const text = a.kind === 'needs' ? `Needs you: ${short}` : a.kind === 'failed' ? `Stopped with an error: ${short}` : `Ready: ${short}`;
        toast(text, a.kind === 'needs' ? 'needs' : a.kind === 'failed' ? 'error' : 'ready', { label: 'Open', run: () => goTo(n) });
      }
    });
  }, [store.nodes, goTo]);
  // The step you're reading: finishing while you watch it isn't news.
  useEffect(() => void setLooking(openId), [openId]);
  // Saved on your phone while away: say so when you're back at the Mac (once per note).
  useEffect(() => {
    if (!store.loaded) return;
    const KEY = 'forkspace:phone-notes-told';
    const remind = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      let told: string[] = [];
      try {
        told = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      } catch {}
      const fresh = Object.values(snapshotNodes()).filter((n): n is NoteNode => n.kind === 'note' && !!n.phone && n.review === 'todo' && !told.includes(n.id));
      if (!fresh.length) return;
      try {
        localStorage.setItem(KEY, JSON.stringify([...told, ...fresh.map((n) => n.id)].slice(-300)));
      } catch {}
      // Saved seconds ago while you're here: the phone's own toast already said so.
      const away = fresh.filter((n) => Date.now() - n.createdAt > 15_000);
      if (!away.length) return;
      const first = away[0].text.split('\n').find((l) => l.trim())?.replace(/^\s*>\s*/, '').trim() ?? '';
      const short = first.length > 46 ? `${first.slice(0, 45)}…` : first;
      toast(away.length === 1 ? `You saved “${short}” on your phone. It's in Notes to review.` : `You saved ${away.length} things on your phone. They're in Notes to review.`, 'needs', {
        label: 'Open',
        run: () => setPage('notes'),
      });
    };
    remind();
    addEventListener('focus', remind);
    document.addEventListener('visibilitychange', remind);
    return () => (removeEventListener('focus', remind), document.removeEventListener('visibilitychange', remind));
  }, [store.loaded, store.nodes]);

  /** Go to exactly this card (a branch's latest step), without following newer forks. */
  const goExact = useCallback((t: TurnNode) => {
    setBoardId(t.boardId);
    setPage('board');
    setTargets((x) => ({ ...x, [t.boardId]: isLive(t) || t.sessionId ? t.id : x[t.boardId] ?? null }));
    setOpenIdRaw(t.id);
    clearReady(t.id);
  }, []);
  goToRef.current = goExact;

  // Deep links: ?board=…&node=… (a Mac app notification).
  const openUrl = useCallback(
    (href: string) => {
      const u = new URL(href, location.origin);
      if (u.searchParams.has('settings')) return setSheet('devices');
      const node = u.searchParams.get('node');
      const b = u.searchParams.get('board');
      if (b) setBoardId(b);
      if (node && isTurn(store.nodes[node])) goTo(store.nodes[node] as TurnNode);
    },
    [store.nodes, goTo],
  );
  useEffect(() => {
    if (location.search.includes('node=')) {
      openUrl(location.href);
      history.replaceState(null, '', '/');
    }
    // The Mac app opens a task (a notification click) or Settings.
    const onMsg = (e: MessageEvent) => e.source === window && e.origin === location.origin && e.data?.type === 'open' && openUrl(e.data.url);
    if (inMacApp) addEventListener('message', onMsg);
    return () => removeEventListener('message', onMsg);
  }, [openUrl]);
  // Listening now (the effect above ran first): the app can hand over a task from a notification it held while this page loaded.
  useEffect(() => {
    if (inMacApp) toMac({ type: 'ready' });
  }, []);

  // The diff on an agent's header opens what it changed.
  useEffect(() => {
    const on = (e: Event) => setChanges((e as CustomEvent).detail?.tour ? { tour: true } : {});
    addEventListener('forkspace:changes', on);
    return () => removeEventListener('forkspace:changes', on);
  }, []);
  // Global shortcuts: the keys live in keys.ts (and your keybindings.json); these are what they do.
  // An action that returns false has nothing to do right now, and the key goes on.
  useEffect(installKeys, []);
  const onBoard = () => (board && page === 'board' && desk === 'stacks' ? board : null);
  const focusBox = () => void setTimeout(() => composerFocus.current?.focus(), 0);
  useKeys({
    'palette.toggle': () => setPalette((p) => !p),
    'project.open': () => (setPalette(false), setProjectPick((v) => !v)),
    'sidebar.toggle': () => setRailOpen((v) => !v),
    'theme.terminal': () => void toggleTerminal(),
    'terminal.toggle': () => (setPage('board'), setTermOpen((v) => !v)),
    'keys.sheet': () => setSheet((v) => (v === 'keys' ? null : v ? v : 'keys')),
    'settings.open': () => setSheet((v) => (v === 'devices' ? null : 'devices')),
    'composer.focus': () => void composerFocus.current?.focus(),
    'composer.reply': () => (wantFork(null), composerFocus.current?.focus()),
    'sky.toggle': () => setSky((v) => !v),
    'agent.new': () => (board ? newThread() : false),
    // From the open card, or the one you're replying to.
    'agent.branch': () => {
      const id = openId ?? targetId;
      if (!id) return false;
      wantFork(id);
      if (!openId) setTargetId(id);
      focusBox();
    },
    'agent.done': () => (onBoard() && readingRoot ? void closeTask(readingRoot) : false),
    'agent.prs': () => {
      if (!onBoard() || !readingRoot) return false;
      if (!prsOfRoot(readingRoot).length) return void toast('This agent has no pull requests yet.');
      openPrModal(readingRoot, undefined, focusIdx);
    },
    'agent.split': () => (onBoard() ? void split() : false),
    'preview.toggle': () => (onBoard() ? void togglePreview() : false),
    'todos.toggle': () => toggleTodo(),
    'changes.toggle': () => (board && desk === 'stacks' ? setChanges((v) => (v ? null : {})) : false),
    ...Object.fromEntries((['agents', 'code', 'map'] as const).map((v, i) => [`view.${v}`, () => (board ? (setPage('board'), pickTab((['stacks', 'code', 'map'] as const)[i])) : false)])),
  });
  // Esc lets go: back to the board from another page, then off the card you were replying to.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target) || openId || sheet) return;
      if (page !== 'board') return setPage('board');
      setTargetId(null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [openId, sheet, setTargetId, page]);

  const submit = async (prompt: string, attachments: Attachment[] = [], parentId: string | null = targetId, fork = false, plan = false) => {
    if (!board) return false;
    const { position, moves } = placement(store.nodes, board.id, parentId, { x: 0, y: 0 });
    try {
      if (moves.length) send({ type: 'move', moves });
      const team = parentId ? undefined : teamForNew(board);
      const also = parentId ? undefined : alsoForNew(board.id);
      const { id, queued, sent } = await request<{ id: string; queued?: boolean; sent?: boolean }>({ type: 'send', boardId: board.id, parentId, prompt, position, attachments, fork, team, ...(also?.length ? { also } : {}), ...(plan ? { plan: 'plan' as const } : {}) });
      if (!parentId) (resetTeamForNew(board.id), resetAlsoForNew(board.id));
      // Sent to a step that's still working: it reads it straight away (it shows in the step).
      if (sent) return true;
      // It couldn't take it right then: it waits on that card and runs next.
      if (queued) return toast('Queued. It runs as the next step when this one finishes.'), true;
      setTargetId(id);
      if (!parentId) setOpenIdRaw(id);
      return id as string | true;
    } catch (err: any) {
      toast(err.message, 'error');
      return false;
    }
  };

  // ---- desktop views ----
  function pickTab(t: ActiveTab) {
    if (!board) return;
    setPage('board');
    setActiveBy((x) => ({ ...x, [board.id]: t }));
    // Threads keeps the step you're reading; the other views have their own selection.
    if (t !== 'stacks') setOpenIdRaw(null);
    else if (!openId && lastOpen[board.id] && isTurn(store.nodes[lastOpen[board.id]])) setOpenIdRaw(lastOpen[board.id]);
  }
  /** A new agent, in the project you're in or (from a project's + on the left) in that one. */
  const newThread = (forBoard?: unknown) => {
    const other = typeof forBoard === 'string' && forBoard !== board?.id ? forBoard : null;
    const bid = other ?? board?.id;
    if (other) setBoardId(other);
    setPage('board');
    if (bid) setActiveBy((x) => ({ ...x, [bid]: 'stacks' }));
    setOpenIdRaw(null);
    if (bid) setLastOpen((x) => ({ ...x, [bid]: '' }));
    setTargetId(null);
    setTimeout(() => composerFocus.current?.focus(), 60);
  };

  // A `path:line` in a thread note opens that file in the Code view, on the note's board.
  useEffect(() => {
    setCodeOpener((bid, path, line) => {
      setBoardId(bid);
      setPage('board');
      setOpenIdRaw(null);
      setActiveBy((x) => ({ ...x, [bid]: 'code' }));
      setCodeOpen({ path, line, n: Date.now() });
    });
  }, []);
  useEffect(() => {
    if (board && !(visited[board.id] ?? []).includes(view)) setVisited((x) => ({ ...x, [board.id]: [...(x[board.id] ?? []), view] }));
  }, [board?.id, view]);
  const wasOpened = (v: View) => v === view || (board ? (visited[board.id] ?? []).includes(v) : false);
  const openNode = openId && isTurn(store.nodes[openId]) ? (store.nodes[openId] as TurnNode) : null;

  const boardView = board ? (
    <div className="stage" key={board.id}>
      <div className="view">
        <div className={`pane ${view === 'code' ? 'on' : ''}`} aria-hidden={view !== 'code'} inert={view !== 'code'}>
          {wasOpened('code') && <CodeView board={board} target={target} setTargetId={setTargetId} openRequest={codeOpen} />}
        </div>
        <div className={`pane ${view === 'map' ? 'on' : ''}`} aria-hidden={view !== 'map'} inert={view !== 'map'}>
          {wasOpened('map') && (
            <Suspense fallback={null}>
              <MapView
                board={board}
                onOpenFile={(f, line) => {
                  setCodeOpen({ path: f, line, n: Date.now() });
                  pickTab('code');
                }}
                onStartThread={async (prompt) => {
                  const position = placeFor(store.nodes, board.id, null, { x: 0, y: 0 });
                  try {
                    const { id } = await request<{ id: string }>({ type: 'send', boardId: board.id, parentId: null, prompt, position });
                    return id;
                  } catch (err: any) {
                    toast(err.message, 'error');
                    return null;
                  }
                }}
                onOpenThread={(id) => {
                  setTargetId(id);
                  setOpenIdRaw(id);
                }}
              />
            </Suspense>
          )}
        </div>
      </div>
      {/* The map has its own box, for questions about the code. */}
      {desk === 'code' && (
        <Composer key={board.id} target={target} board={board} onSubmit={(p, a, f, pl) => submit(p, a, targetId, f, pl).then(Boolean)} onClear={() => setTargetId(null)} />
      )}
    </div>
  ) : null;

  // The files to search: read when the palette opens, so they're there without opening Code first.
  const paletteBranch = palette && board ? (target?.branchId ?? `main:${board.id}`) : undefined;
  const [, filesRead] = useState(0);
  useEffect(() => {
    if (!paletteBranch) return;
    request<FilesResult>({ type: 'files', branchId: paletteBranch }).then(
      (r) => (fileCache.set(paletteBranch, r.files), filesRead((n) => n + 1)),
      () => {},
    );
  }, [paletteBranch]);

  const paletteItems: PaletteItem[] = [];
  if (palette) {
    const views: [View, string, 'code' | 'grid'][] = [
      ['code', 'Code view', 'code'],
      ['map', 'Map of the codebase', 'grid'],
    ];
    for (const [v, label, icon] of views) if (board) paletteItems.push({ id: `v-${v}`, group: 'Views', label, icon, run: () => pickTab(v as ActiveTab) });
    if (board) paletteItems.push({ id: 'v-stacks', group: 'Views', label: 'Threads', icon: 'overview', run: () => pickTab('stacks') });
    paletteItems.push(
      { id: 'a-new', group: 'Actions', label: 'New thread', icon: 'plus', run: newThread },
      { id: 'a-board', group: 'Actions', label: 'New board', icon: 'folder', run: () => setSheet('new') },
      { id: 'a-devices', group: 'Actions', label: 'Settings', icon: 'settings', run: () => setSheet('devices') },
    );
    paletteItems.push(
      { id: 'a-bug', group: 'Actions', label: 'Report a bug', icon: 'external', run: () => open(bugReportUrl(), '_blank') },
      { id: 'a-idea', group: 'Actions', label: 'Suggest an idea', icon: 'spark', run: () => open(ideaUrl(), '_blank') },
    );
    if (board) paletteItems.push({ id: 'a-settings', group: 'Actions', label: 'Board settings', icon: 'settings', run: () => setSheet('board') });
    if (board) paletteItems.push({ id: 'a-import', group: 'Actions', label: 'Bring in Claude Code sessions', icon: 'download', run: () => setSheet('import') });
    if (board) paletteItems.push({ id: 'a-term', group: 'Actions', label: termOpen ? 'Hide terminal' : 'Open terminal', hint: hintOf('terminal.toggle'), icon: 'terminal', run: () => (setPage('board'), setTermOpen(!termOpen)) });
    paletteItems.push({ id: 'a-update', group: 'Actions', label: 'Check for updates', icon: 'refresh', run: () => (settingsTab('updates'), setSheet('devices')) });
    paletteItems.push({ id: 'a-keys', group: 'Actions', label: 'Keyboard shortcuts', hint: hintOf('keys.sheet'), icon: 'grid', run: () => setSheet('keys') });
    paletteItems.push({ id: 't-studio', group: 'Themes', label: 'Themes…', hint: 'try every theme live', icon: 'spark', run: () => setSheet('themes') });
    for (const x of THEMES) paletteItems.push({ id: `t-${x.id}`, group: 'Themes', label: `Theme: ${x.label}`, hint: x.note, icon: x.dark ? 'moon' : 'sun', run: () => setTheme(x.id) });
    paletteItems.push({ id: 'a-notes', group: 'Actions', label: 'Notes', hint: 'Notes kept for later', icon: 'folder', run: () => setPage('notes') });
    paletteItems.push({ id: 'a-sky', group: 'Actions', label: 'Constellation: every agent at once', hint: hintOf('sky.toggle'), icon: 'agents', run: () => setSky(true) });
    paletteItems.push({ id: 'a-journal', group: 'Actions', label: 'Journal: what you learned while coding', icon: 'cap', run: () => setPage('journal') });
    for (const b of store.boards) paletteItems.push({ id: `b-${b.id}`, group: 'Projects', label: b.name, hint: b.cwd.replace(store.home, '~'), icon: 'grid', run: () => setBoardId(b.id) });
    // Every agent, by the name the sidebar shows, this project's first. Found by its messages too.
    for (const b of board ? [board, ...store.boards.filter((x) => x.id !== board.id)] : store.boards)
      for (const t of leaves(store.nodes, b.id)) {
        const path = pathTo(store.nodes, t.id);
        const root = path[0];
        const line = t.branchId === root.branchId ? '' : store.branches[t.branchId]?.purpose || plain(path.find((x) => x.branchId === t.branchId)?.prompt ?? '').slice(0, 60);
        paletteItems.push({
          id: `t-${t.id}`,
          group: 'Agents',
          label: root.title || plain(root.prompt).slice(0, 120) || 'Agent',
          hint: [line, b.name, root.discarded ? 'In History' : STATUS_LABEL[t.status]].filter(Boolean).join(' · '),
          keywords: path.map((x) => x.prompt.slice(0, 2000)).join('\n'),
          color: branchColor(t.branchId),
          run: () => goTo(t),
        });
      }
    const branchFiles = paletteBranch ? fileCache.get(paletteBranch) : undefined;
    if (board && branchFiles)
      for (const f of branchFiles)
        paletteItems.push({
          id: `f-${f}`,
          group: 'Files',
          label: f.split('/').pop()!,
          hint: f,
          icon: 'file',
          keywords: f,
          run: () => {
            pickTab('code');
            setCodeOpen({ path: f, n: Date.now() });
          },
        });
  }

  const pickItems: PaletteItem[] = [];
  if (projectPick) {
    const homeB = store.boards.find((b) => b.home);
    const ordered = [...store.boards.filter((b) => !b.home), ...(homeB ? [homeB] : [])];
    for (const b of ordered)
      pickItems.push({ id: `p-${b.id}`, group: 'Projects', label: b.name, hint: b.home ? 'Your files, Chrome and everything else' : b.cwd.replace(store.home, '~'), icon: b.home ? 'home' : 'folder', keywords: b.cwd, run: () => newThread(b.id) });
    pickItems.push({ id: 'p-add', group: 'Projects', label: 'Add a project', hint: 'A folder on this Mac', icon: 'plus', keywords: 'new folder repo', run: () => setSheet('new') });
    // Agents you put away: the sidebar shows only what you're working on, so they're found here.
    for (const n of Object.values(store.nodes)) {
      if (!isTurn(n) || n.parentId || n.completed || n.discarded || n.shelf?.to !== 'idle') continue;
      const b = store.boards.find((x) => x.id === n.boardId);
      if (!b) continue;
      const tip = leaves(store.nodes, b.id).find((t) => pathTo(store.nodes, t.id)[0]?.id === n.id) ?? n;
      pickItems.push({ id: `i-${n.id}`, group: 'Put away', label: n.title || plain(n.prompt).slice(0, 120) || 'Agent', hint: b.name, keywords: n.prompt.slice(0, 2000), color: branchColor(n.branchId), run: () => (send({ type: 'setShelf', nodeId: n.id, to: 'active' }), goTo(tip)) });
    }
    for (const b of ordered) pickItems.push({ id: `s-${b.id}`, group: 'Settings', label: `${b.name} settings`, icon: 'settings', searchOnly: true, keywords: 'settings rename remove model approval', run: () => (setBoardId(b.id), setSheet('board')) });
  }

  const sheets = (
    <>
      {palette && <Palette items={paletteItems} onClose={() => setPalette(false)} />}
      {projectPick && <Palette items={pickItems} onClose={() => setProjectPick(false)} label="Open a project" icon="folder" placeholder="Open a project: type its name…" />}
      <AnimatePresence>
      {sheet === 'new' && (
        <NewBoard
          key="new"
          onClose={() => setSheet(null)}
          onCreated={(b) => {
            setBoardId(b.id);
            setSheet(null);
            // The folder already has Claude Code history? Offer to bring it in.
            request<{ imported: boolean }[]>({ type: 'listSessions', boardId: b.id })
              .then((l) => l.some((s) => !s.imported) && setSheet('import'))
              .catch(() => {});
          }}
        />
      )}
      {sheet === 'board' && board && <BoardSettings key="board" board={board} onClose={() => setSheet(null)} />}
      {subFor && store.boards.find((b) => b.id === subFor) && <SubagentsSheet key="subs" board={store.boards.find((b) => b.id === subFor)!} onClose={() => setSubFor(null)} />}
      {sheet === 'import' && board && (
        <ImportSessions
          key="import"
          board={board}
          onClose={() => setSheet(null)}
          onDone={(head) => {
            setSheet(null);
            if (head) {
              setTargetId(head);
            }
          }}
        />
      )}
      {repeatsOpen && !repeatAsk && <RepeatList key="repeats" onClose={() => setRepeatsOpen(false)} onOpen={(n) => openTip(tipFrom(store.nodes, n.id))} />}
      {repeatAsk && <RepeatSheet key="repeat" ask={repeatAsk} onClose={() => setRepeatAsk(null)} />}
      {sheet === 'keys' && <KeySheet key="keys" onClose={() => setSheet(null)} />}
      {sheet === 'themes' && <ThemeStudio key="themes" onClose={() => setSheet(null)} />}
      {sheet === 'devices' && (
        <Sheet key="settings" title="Settings" onClose={() => setSheet(null)} wide className="settings-sheet">
          <Settings />
        </Sheet>
      )}
      </AnimatePresence>
      <Toasts />
      <AskHost />
    </>
  );

  const reading = desk === 'stacks' && openNode && openNode.boardId === board?.id ? openNode : null;
  const openTip = (tip: TurnNode, line = false) => {
    if (line && !tip.forPr) setPick((p) => ({ id: tip.id, line, seq: (p?.seq ?? 0) + 1 }));
    showCard(tip);
    setBoardId(tip.boardId);
    setPage('board');
    setActiveBy((x) => ({ ...x, [tip.boardId]: 'stacks' }));
    setOpenId(tip.id);
  };
  // The panes on this project: agents that still exist, at most three.
  const readingRoot = reading ? rootOf(store.nodes, reading.id)?.id ?? null : null;
  // A pane is an agent ("rootId"), one branch of it ("rootId@branchId"), or held at one step
  // while you read ("rootId!stepId").
  const paneRoot = (entry: string) => entry.split(/[@!]/)[0];
  // A pull request's chat used to open as a pane of its own; it lives in its card now.
  const paneNow = (e: string) => (store.branches[e.split('@')[1] ?? '']?.prLine ? paneRoot(e) : e);
  const panes = board ? [...new Set((panesBy[board.id] ?? []).map(paneNow))].filter((e) => isTurn(store.nodes[paneRoot(e)]) && !(store.nodes[paneRoot(e)] as TurnNode).parentId).slice(0, 3) : [];
  const focusIdx = board ? Math.min(focusBy[board.id] ?? 0, Math.max(0, panes.length - 1)) : 0;
  const setPanes = (list: string[], focus: number) => {
    if (!board) return;
    setPanesBy((x) => ({ ...x, [board.id]: list }));
    setFocusBy((x) => ({ ...x, [board.id]: focus }));
  };
  // Opening an agent: focus its pane if it has one, or show it in the focused pane.
  useLayoutEffect(() => {
    if (!board || !readingRoot) return;
    if (panes[focusIdx] && paneRoot(panes[focusIdx]) === readingRoot) return;
    const at = panes.findIndex((e) => paneRoot(e) === readingRoot);
    if (at >= 0) return void (at !== focusIdx && setFocusBy((x) => ({ ...x, [board.id]: at })));
    const next = panes.length ? panes.map((id, i) => (i === focusIdx ? readingRoot : id)) : [readingRoot];
    setPanes(next, panes.length ? focusIdx : 0);
  }, [readingRoot, board?.id]);
  // A task closed (from its tab or the sidebar): its pane goes too.
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      setPanesBy((all) => Object.fromEntries(Object.entries(all).map(([b, list]) => [b, list.filter((x) => x.split('@')[0] !== id)])));
    };
    addEventListener('forkspace:task-closed', on);
    return () => removeEventListener('forkspace:task-closed', on);
  }, []);
  const openBeside = (tip: TurnNode) => {
    const r = rootOf(store.nodes, tip.id)?.id;
    if (!board || !r || tip.boardId !== board.id) return openTip(tip);
    if (!panes.some((e) => paneRoot(e) === r)) setPanes([...panes.slice(0, 2), r], Math.min(panes.length, 2));
    openTip(tip);
  };
  const split = () => {
    if (!board) return;
    const shown = new Set(panes.length ? panes.map(paneRoot) : readingRoot ? [readingRoot] : []);
    const next = threadsOf(store.nodes, store.branches, store.boards, readySet, board.id)
      .filter((t) => !t.root.completed && !shown.has(t.root.id))
      .sort((a, b) => b.at - a.at)[0];
    if (!next) return toast('Every agent in this project is already showing. Start another with +');
    openBeside(tipFrom(store.nodes, next.root.id));
  };
  const closePane = (i: number) => {
    const rest = panes.filter((_, j) => j !== i);
    const f = Math.min(i, rest.length - 1);
    setPanes(rest, Math.max(0, f));
    if (rest[f]) setOpenId(tipFrom(store.nodes, paneRoot(rest[f])).id);
  };
  // Work in parallel: the pane you're in holds on to its own branch (first, so it never moves),
  // and the new step's branch opens in a pane beside it.
  const pinPane = (i: number, stepId: string) => {
    const root = paneRoot(panes[i] ?? '');
    if (!board || !root) return;
    setPanesBy((x) => ({ ...x, [board.id]: panes.map((e, j) => (j === i ? `${root}!${stepId}` : e)) }));
  };
  const unpinPane = (i: number) => {
    if (!board || !panes[i]) return;
    setPanesBy((x) => ({ ...x, [board.id]: panes.map((e, j) => (j === i ? paneRoot(e) : e)) }));
    // A chat in its own window follows its pane's new name, so it stays open.
    setPaneWin((w) => (w && w.board === board.id && w.pane === panes[i] ? { ...w, pane: paneRoot(panes[i]!) } : w));
  };
  const addBeside = (newId: string, fromIdx: number) => {
    const place = (node: TurnNode) => {
      if (!board) return;
      setPanesBy((x) => {
        const list = [...(x[board.id] ?? [])];
        const entry = `${paneRoot(list[fromIdx] ?? node.id)}@${node.branchId}`;
        if (list.includes(entry)) return x;
        // Keep every pane where it is: add one, or reuse the last pane that isn't yours.
        if (list.length < 3) list.push(entry);
        else list[fromIdx === 2 ? 1 : 2] = entry;
        return { ...x, [board.id]: list };
      });
    };
    const tryPlace = (tries: number) => {
      const m = snapshotNodes()[newId] as TurnNode | undefined;
      if (m) place(m);
      else if (tries) setTimeout(() => tryPlace(tries - 1), 150);
    };
    tryPlace(20);
  };
  // The box belongs to the chat, not to one step: it's there from the first moment, and what you're
  // typing stays when the next step starts. What you type for a pull request stays its own, too.
  const draftOf = (t: TurnNode, fork: boolean) => {
    const url = store.branches[t.branchId]?.prLine?.url;
    return fork ? `fork:${t.id}` : url ? `pr:${url}` : `chat:${t.branchId}`;
  };
  /** A branch you started from a pull request's chat opens in the main pane, as a tab. */
  const openBranch = (root: string, id: string) => {
    showPr(root);
    setPick((p) => ({ id, line: true, seq: (p?.seq ?? 0) + 1 }));
  };
  const paneComposer = (i: number) => (t: TurnNode, done: () => void, fork: boolean, beside?: { holdAt: string }) =>
    (t.sessionId || isLive(t)) && board ? (
      <Composer
        key={draftOf(t, fork)}
        draftId={draftOf(t, fork)}
        docked
        target={t}
        board={board}
        onSubmit={async (p, a, f, pl) => {
          if (beside) pinPane(i, beside.holdAt);
          const ok = await submit(p, a, t.id, f || fork || !!beside, pl);
          if (ok) {
            done();
            if (t.forPr && (f || fork) && typeof ok === 'string') openBranch(rootOf(store.nodes, t.id).id, ok);
            if (beside && typeof ok === 'string') addBeside(ok, i);
          }
          return !!ok;
        }}
      />
    ) : null;
  // An agent's pull requests, right of its chat.
  const prsOfRoot = (root: string) =>
    prsHere(store.branches, store.nodes, new Set(Object.values(store.branches).flatMap((b) => (b?.headNodeId && (b.prLine || prsOf(b).length) && rootOf(store.nodes, b.headNodeId)?.id === root ? [b.id] : []))));
  const prLists = new Map(panes.map((e) => [paneRoot(e), prsOfRoot(paneRoot(e))]));
  const wantsPrs = (root: string) => {
    const list = prLists.get(root) ?? [];
    if (!list.length) return false;
    if (panes.length > 1) return (prRoot && prLists.has(prRoot) ? prRoot === root : true) && prSide[root] === true;
    return prSide[root] === true;
  };
  const prCol = [...prLists.keys()].find(wantsPrs);
  // Two chats side by side leave no room for a drawer between them: opening the second puts it away.
  const paneCount = panes.length;
  useEffect(() => {
    if (paneCount > 1) setPrSide((x) => (Object.values(x).some(Boolean) ? {} : x));
  }, [paneCount]);
  // One drawer on the right at a time: pull requests, the to-do list, or the preview of your app.
  const previewOn = usePreviewOpen();
  const previewShown = previewOn && !prCol;
  const todoShown = todoOpen && !prCol && !previewShown;
  const toggleTodo = () => {
    if (!todoShown && prCol) setPrSide((x) => ({ ...x, [prCol]: false }));
    if (!todoShown) setPreviewOpen(false);
    setTodoOpen(!todoShown);
  };
  // Opening the preview puts the other drawers away.
  useEffect(() => {
    if (!previewOn) return;
    setTodoOpen(false);
    if (prCol) setPrSide((x) => ({ ...x, [prCol]: false }));
  }, [previewOn]);
  const sideShown = (reading && sideOpen) || todoShown || previewShown;
  // Chats side by side, each arrangement with its own widths: "2" is two chats, "2p1" the same with pull requests after the first.
  // Pull requests open in their agent's place, so they never add a column.
  const cols = panes.length;
  const colKey = `${panes.length}`;
  // The side panel never takes more than leaves every chat readable.
  const room = cols > 1 ? cols * 240 : 320;
  const picked = usePrPick(prCol ?? '')?.url;
  const cardOn = !!prCol && !!picked && prLists.get(prCol)!.some((p) => p.pr.url === picked);
  const openPr = (root: string, url?: string) => {
    setPrSide((x) => ({ ...x, [root]: true }));
    setPrRoot(root);
    if (!url) return;
    const at = prsOfRoot(root).find((p) => p.pr.url === url);
    showPr(root, url);
    if (at?.line) setOpenId(at.line.id);
  };
  const closePrs = (root: string) => {
    setPrSide((x) => ({ ...x, [root]: false }));
    showPr(root);
    if (reading?.forPr) setOpenId(tipFrom(store.nodes, root).id);
  };
  /** A message to a pull request with no chat yet: starts its own. */
  const sayPr = async (at: PrHere, prompt: string, attachments: Attachment[]) => {
    try {
      const { id } = await request<{ id: string }>({ type: 'prSay', branchId: at.owner.id, url: at.pr.url, prompt, attachments });
      if (isTurn(snapshotNodes()[id])) setOpenId(id);
      return true;
    } catch (err: any) {
      toast(err.message, 'error');
      return false;
    }
  };
  // One pull request's chat in a window of its own, over everything else.
  const prWinList = prWin && board && store.nodes[prWin.root]?.boardId === board.id ? prsOfRoot(prWin.root) : [];
  const prWinAt = prWinList.find((p) => p.pr.url === prWin?.url);
  const openPrWindow = (root: string, at: PrHere) => {
    setPaneWin(null);
    setPrWin({ root, url: at.pr.url });
    showPr(root, at.pr.url);
    if (at.line) setOpenId(at.line.id);
  };
  const closePrWindow = useCallback(() => setPrWin(null), []);
  /** A pull request from the strip or the sidebar: opens in a window over the chat. No url: the one that needs you most. */
  const openPrModal = (root: string, url?: string, pane?: number) => {
    const list = prsOfRoot(root);
    const at = list.find((p) => p.pr.url === url) ?? list.find(prNeeds) ?? list.find((p) => p.pr.state === 'OPEN') ?? list[0];
    if (!at) return;
    if (pane != null && board) setFocusBy((x) => ({ ...x, [board.id]: pane }));
    openPrWindow(root, at);
  };
  const winIdx = paneWin && board && paneWin.board === board.id && page === 'board' && desk === 'stacks' && reading ? panes.indexOf(paneWin.pane) : -1;
  // Whatever hides the window (another project, page or view, another agent in its pane) also closes it,
  // so it never pops back up later.
  useEffect(() => {
    if (paneWin && winIdx < 0) setPaneWin(null);
  }, [paneWin, winIdx]);
  /** The branch picked in the window's chat, so the pane on the page opens on it again. */
  const winTip = useRef<string | null>(null);
  // The chat mounts afresh in its new place. It opens on the branch you were reading, handed to that
  // one pane only and only as it mounts (then dropped).
  const [carry, setCarry] = useState<{ pane: string; inWin: boolean; tip: string | null } | null>(null);
  useEffect(() => {
    if (carry) setCarry(null);
  }, [carry]);
  const openPaneWindow = (id: string, tip: string | null) => {
    setCarry({ pane: id, inWin: true, tip });
    winTip.current = tip;
    setPaneWin({ board: board!.id, pane: id });
  };
  const closePaneWindow = (tip = winTip.current) => {
    if (winIdx >= 0) {
      setCarry({ pane: panes[winIdx]!, inWin: false, tip });
      setFocusBy((x) => ({ ...x, [board!.id]: winIdx }));
    }
    setPaneWin(null);
  };
  // Opened from Constellation: once the agent's pane is on the page, its chat (or the pull request
  // that waits on you) opens in a window over the sky.
  useEffect(() => {
    if (!skyOpen || !board || store.nodes[skyOpen.root]?.boardId !== board.id || page !== 'board' || desk !== 'stacks') return;
    const at = skyOpen.pr ? prsOfRoot(skyOpen.root).find((p) => p.pr.url === skyOpen.pr) : undefined;
    if (at) {
      setSkyOpen(null);
      return openPrWindow(skyOpen.root, at);
    }
    const pane = panes.find((e) => paneRoot(e) === skyOpen.root);
    if (!pane) return;
    setSkyOpen(null);
    openPaneWindow(pane, null);
  }, [skyOpen, board?.id, page, desk, panes.join()]);
  /** A chat pane on the page, or (`inWin`) the same chat in its window, where opening anything beside it first closes the window. */
  const chatPane = (id: string, i: number, inWin: boolean) => {
    const out = <T extends unknown[]>(f: (...a: T) => void) => (...a: T) => (inWin && closePaneWindow(), f(...a));
    return (
      <AgentPane
        key={`${inWin ? 'win' : i}:${paneRoot(id)}`}
        rootId={paneRoot(id)}
        pinBranch={id.includes('@') ? id.split('@')[1] : undefined}
        holdAt={id.includes('!') ? id.split('!')[1] : undefined}
        pick={pick}
        onUnhold={() => unpinPane(i)}
        onSendBeside={out((parentId: string, prompt: string, holdAt: string) => void sendBeside(i, parentId, prompt, holdAt))}
        onOpenBeside={out((stepId: string) => addBeside(stepId, i))}
        focused={inWin || (i === focusIdx && winIdx < 0 && !prWinAt && !(cardOn && prCol === paneRoot(id)))}
        canClose={!inWin && panes.length > 1}
        solo={!inWin && panes.length === 1 && !prCol}
        onFocus={(tipId) => (showPr(paneRoot(id)), setFocusBy((x) => ({ ...x, [board!.id]: i })), setOpenId(tipId))}
        prs={{ shown: prCol === paneRoot(id), list: prLists.get(paneRoot(id)) ?? [], open: out((url?: string) => openPrModal(paneRoot(id), url, i)) }}
        win={{ on: inWin, toggle: (tip) => (inWin ? closePaneWindow(tip) : openPaneWindow(id, tip)), tip: inWin ? (t) => (winTip.current = t) : undefined }}
        startTip={carry && carry.pane === id && carry.inWin === inWin ? carry.tip : undefined}
        onClose={() => closePane(i)}
        onAsk={(nodeId, p, fork, atts) => void submit(p, atts ?? [], nodeId, !!fork)}
        onRedo={(t) => void submit(t.prompt, t.attachments ?? [], t.parentId ?? null, true)}
        composer={paneComposer(i)}
      />
    );
  };
  const prChat = (root: string, i: number, inWin: boolean) => (at: PrHere, line: TurnNode, on: boolean) => {
    const branchOff = (id: string) => (setPrWin(null), openBranch(root, id));
    return (
      <AgentPane
        key={line.branchId}
        card={at}
        rootId={root}
        pinBranch={line.branchId}
        onUnhold={() => {}}
        onSendBeside={() => {}}
        onOpenBeside={branchOff}
        focused={inWin || (on && i === focusIdx && !prWinAt && winIdx < 0)}
        canClose={false}
        onFocus={() => {}}
        onClose={() => {}}
        onAsk={(nodeId, p, fork, atts) => void submit(p, atts ?? [], nodeId, !!fork).then((id) => fork && typeof id === 'string' && branchOff(id))}
        onRedo={(t) => void submit(t.prompt, t.attachments ?? [], t.parentId ?? null, true).then((id) => typeof id === 'string' && branchOff(id))}
        composer={paneComposer(i)}
        onBig={inWin ? undefined : () => (setFocusBy((x) => ({ ...x, [board!.id]: i })), openPrWindow(root, at))}
      />
    );
  };
  const prTalk = (at: PrHere) => <Composer key={at.pr.url} draftId={`pr:${at.pr.url}`} docked board={board!} placeholder={`Message #${at.pr.number}…`} onPlan={false} onSubmit={(p, a) => sayPr(at, p, a)} />;
  const cards = (root: string, i: number) => (
    <PrColumn
      key={`prs:${root}`}
      rootId={root}
      prs={prLists.get(root)!}
      onPick={(at) => {
        setFocusBy((x) => ({ ...x, [board!.id]: i }));
        openPr(root, at.pr.url);
      }}
      onClose={() => closePrs(root)}
      onWindow={(at) => {
        setFocusBy((x) => ({ ...x, [board!.id]: i }));
        openPrWindow(root, at);
      }}
      inWindow={prWinAt?.pr.url}
      chat={prChat(root, i, false)}
      talk={prTalk}
    />
  );
  // Send something to a branch and watch it in a pane beside (PR comments, say), leaving yours be.
  const sendBeside = async (i: number, parentId: string, prompt: string, holdAt: string) => {
    pinPane(i, holdAt);
    const id = await submit(prompt, [], parentId, false);
    if (typeof id === 'string') addBeside(id, i);
  };

  // ---------------- desktop ----------------
  // Like a browser: tabs on top, the page in the middle, the terminal under it, a status bar below.
  const pageTitle = { work: 'Work', notes: 'Notes', journal: 'Journal' } as const;
  const togglePage = (p: 'work' | 'notes' | 'journal' | 'today') => setPage(p === 'today' ? 'today' : page === p ? 'board' : p);
  return (
    <div className={`app ws ${railOpen ? '' : 'no-rail'}`}>
      <AgentPeek />
      <RingBar />
      <div className="ws-row">
      {railOpen && (
        <Sidebar
          board={board}
          currentRootId={reading ? (rootOf(store.nodes, reading.id)?.id ?? null) : null}
          page={page}
          counts={{ work: workCount, notes: Object.values(store.nodes).filter((n) => n.kind === 'note' && n.filed && n.review === 'todo').length }}
          onBoard={(id) => {
            setBoardId(id);
            setOpenIdRaw(null);
            setPage('board');
          }}
          onPick={(t) => openTip(t)}
          onPickPr={(tip, root, url) => {
            openTip(tip);
            openPrModal(root, url);
          }}
          onPickPrWindow={(tip, root, url) => {
            openTip(tip);
            const at = prsOfRoot(root).find((p) => p.pr.url === url);
            if (at) openPrWindow(root, at);
          }}
          onPickBeside={openBeside}
          onNew={(id) => (setPage('board'), newThread(id))}
          onNewBoard={() => setSheet('new')}
          onBoardSettings={(id) => (setBoardId(id), setSheet('board'))}
          onSearch={() => setPalette(true)}
          onPickProject={() => setProjectPick(true)}
          onPage={togglePage}
          onHistory={() => setPage('board')}
          onSettings={() => setSheet('devices')}
          onCollapse={() => setRailOpen(false)}
          onSky={() => setSky(true)}
        />
      )}
      <div className="ws-col">
      {board && (
        <TaskTabs
          bare
          board={board}
          currentRootId={reading ? (rootOf(store.nodes, reading.id)?.id ?? null) : null}
          view={page === 'board' ? desk : ''}
          onPick={(t) => openTip(t)}
          onNew={newThread}
          onView={pickTab}
          onSearch={() => setPalette(true)}
          changesOn={!!changes}
          onChanges={() => setChanges(changes ? null : {})}
          todoOn={todoShown}
          todoCount={openTodos(board?.todos).length}
          onTodo={toggleTodo}
          onSplit={split}
          canSplit={!!reading}
        />
      )}
      <main className="main ws-main">
        <ConnectionBanner />
        {page === 'today' && board && <Today onPick={(t) => openTip(t)} onNew={() => newThread()} todoCount={openTodos(board?.todos).length} />}
        {page !== 'board' && page !== 'today' && (
          <div className="concepts-page page-enter">
            <header className="ws-page-head">
              <h1>{pageTitle[page]}</h1>
              <span className="spacer" />
              {board && (
                <button className="btn sm ghost" onClick={() => setPage('board')}>
                  <Icon name="chevronLeft" size={14} /> Back to {board.name}
                </button>
              )}
            </header>
            <div className="page">
              <div className={`page-inner ${page === 'work' ? '' : 'concepts-inner'}`}>
                {page === 'work' && <WorkPage onGo={goExact} />}
                {page === 'notes' && <NotesPage board={board ?? undefined} />}
                {page === 'journal' && <JournalPage board={board ?? undefined} />}
              </div>
            </div>
          </div>
        )}
        {/* Kept mounted behind the other tabs so the canvas and code keep their place. */}
        <div className="main-body" style={page !== 'board' || desk === 'stacks' ? { display: 'none' } : undefined}>
          {boardView}
        </div>
        {board && page === 'board' && desk === 'stacks' && (
          <div className={`tp-panes ${sideShown ? 'with-side' : ''} ${previewShown ? 'with-preview' : ''} ${reading && panes.length === 1 && !prCol && !sideShown ? 'solo' : ''}`} style={{ '--room': `${room}px` } as CSSProperties}>
            {reading && panes.length ? (
              <div className="px-wrap">
              <div className="px-grid" style={{ gridTemplateColumns: columns(colKey, cols) }}>
                {panes.map((id, i) =>
                  i === winIdx ? (
                    <section key={`${i}:away`} className="px">
                      <p className="pc-away">Open in its own window.</p>
                    </section>
                  ) : // A pull request you opened from the strip takes its agent's place, full width, until you go back.
                  prCol === paneRoot(id) && panes.findIndex((e) => paneRoot(e) === prCol) === i ? (
                    cards(prCol, i)
                  ) : (
                    chatPane(id, i, false)
                  ),
                )}
                <ColumnGrips key={colKey} id={colKey} n={cols} />
              </div>
              </div>
            ) : (
              <NewThreadPane home={!!board.home} count={leaves(store.nodes, board.id).length} composer={<Composer key={`new-${board.id}`} board={board} onSubmit={(p, a, _f, pl) => submit(p, a, null, false, pl).then(Boolean)} onPickBoard={newThread} />} />
            )}
            {sideShown && (
              <div className={`tp-side ${reading && sideOpen ? '' : 'only-todo'}`}>
                {reading && sideOpen && <ChangesPane node={tipFrom(store.nodes, reading.id)} />}
                {todoShown && <TodoPanel board={board} onClose={() => setTodoOpen(false)} />}
                {previewShown && <PreviewPanel key={board.id} board={board} />}
              </div>
            )}
            {sideShown && <SizeGrip key={previewShown ? 'pv' : 'side'} name={previewShown ? 'preview' : 'side'} dir={-1} className="grip-side" label={previewShown ? 'Width of the preview' : 'Width of the side panel'} of={(g) => g.parentElement?.querySelector(':scope > .tp-side')} min={previewShown ? 320 : 260} max={(el) => el.parentElement!.clientWidth - room} />}
          </div>
        )}
        {!board && (page === 'board' || page === 'today') && <Welcome onNew={() => setSheet('new')} />}
        {termOpen && board && (
          <Suspense fallback={null}>
            <TerminalPanel board={board} branchId={reading?.branchId ?? target?.branchId} openFor={termFor} onClose={() => setTermOpen(false)} docked />
          </Suspense>
        )}
      </main>
      </div>
      </div>
      {prWin && prWinAt && board && page === 'board' && (
        <PrWindow prs={prWinList} url={prWin.url} onPick={(at) => openPrWindow(prWin.root, at)} onClose={closePrWindow}>
          <PrChat at={prWinAt} on chat={prChat(prWin.root, focusIdx, true)} talk={prTalk} />
        </PrWindow>
      )}
      {sky && (
        <Constellation
          onExit={() => setSky(false)}
          onOpen={(tip, pr) => {
            const root = rootOf(store.nodes, tip.id)?.id ?? tip.id;
            openTip(tip);
            setSkyOpen({ root, pr });
          }}
        />
      )}
      {winIdx >= 0 && (
        <ThreadWindow name={taskName(store.nodes[paneRoot(panes[winIdx]!)] as TurnNode)} onClose={() => closePaneWindow()}>
          {chatPane(panes[winIdx]!, winIdx, true)}
        </ThreadWindow>
      )}
      {changes && board && reading && (
        <ChangesModal
          node={tipFrom(store.nodes, reading.id)}
          file={changes.file}
          tour={changes.tour}
          onClose={() => setChanges(null)}
          onBranch={(nodeId, p, atts) => {
            setChanges(null);
            void submit(p, atts ?? [], nodeId, true);
          }}
        />
      )}
      <Dock
        board={board}
        agents={[...waiting, ...running]}
        termOpen={termOpen}
        onAgent={(t) => goTo(t)}
        onTerminal={() => setTermOpen(!termOpen)}
        onSearch={() => setPalette(true)}
        onBoardSettings={() => setSheet('board')}
        sidebarHidden={!railOpen}
        onShowSidebar={() => setRailOpen(true)}
        onPick={(t) => openTip(t)}
        gitBranch={reading ? store.branches[reading.branchId]?.gitBranch : undefined}
        onKeys={() => setSheet('keys')}
        extra={
          <>
            {board && (
              <ViewTools
                view={page === 'board' ? desk : ''}
                onView={pickTab}
                changesOn={!!changes}
                onChanges={() => setChanges(changes ? null : {})}
                todoOn={todoShown}
                todoCount={openTodos(board?.todos).length}
                onTodo={toggleTodo}
                onSplit={split}
                canSplit={!!reading}
              />
            )}
            <UpdatePill onOpen={() => (settingsTab('updates'), setSheet('devices'))} />
          </>
        }
      />
      {sheets}
      <ShotViewer />
      <NoteSheet />
    </div>
  );
}

function Welcome({ onNew }: { onNew: () => void }) {
  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="app-mark big">
          <Icon name="branch" size={28} strokeWidth={2} />
        </div>
        <h1>All your agents, one place</h1>
        <ol className="welcome-steps">
          <li>
            <b>Add a project</b>
            <span>Pick a folder with your code.</span>
          </li>
          <li>
            <b>Tell an agent what to do</b>
            <span>Write it like a message. In a git project it works on its own copy.</span>
          </li>
          <li>
            <b>Look, then keep it</b>
            <span>See what changed, then commit. Or branch from any step to try another idea.</span>
          </li>
        </ol>
        <button className="btn primary lg" onClick={onNew}>
          <Icon name="plus" size={16} /> Add a project
        </button>
      </div>
    </div>
  );
}

/** The theme you're in, as a swatch and its name. Click for the theme studio. */
function ThemeToggle({ onOpen }: { onOpen: () => void }) {
  const t = useTheme();
  const resolved = useResolvedTheme();
  const shown = THEMES.find((x) => x.id === t) ?? THEMES.find((x) => x.id === (resolved === 'dark' ? 'dark' : 'light'))!;
  return (
    <button className="dock-btn dock-theme" onClick={onOpen} title="Themes (try them live)">
      <span className="dock-swatch" style={{ background: `linear-gradient(135deg, ${shown.swatch[1]} 50%, ${shown.swatch[2]} 50%)` }} />
      {t === 'system' ? 'Match Mac' : shown.label}
    </button>
  );
}

function ConnectionBanner() {
  const { connected, loaded, update } = useStore();
  const [show, setShow] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (connected) {
      setShow(false);
      setLong(false);
      return;
    }
    const t = setTimeout(() => setShow(true), 1200);
    // Still down after a while (and not mid-update): it probably stopped. Say how to start it.
    const t2 = setTimeout(() => setLong(true), 7000);
    return () => {
      clearTimeout(t);
      clearTimeout(t2);
    };
  }, [connected]);
  if (!show || !loaded) return null;
  const updating = update && !update.done && !update.error;
  if (long && !updating)
    return (
      <div className="conn-card">
        <div className="conn-card-head">
          <span className="spinner" /> Forkspace stopped running. Waiting for it…
        </div>
        <StartCommand compact />
      </div>
    );
  return (
    <div className="conn-banner">
      <span className="spinner" /> {updating ? 'Updating Forkspace. Back in a moment…' : 'Reconnecting to your Mac…'}
    </div>
  );
}

function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="toasts" aria-live="polite">
      <AnimatePresence initial={false}>
      {toasts.map((t) => (
        <motion.div
          key={t.id}
          layout
          className={`toast ${t.level} ${t.action ? 'has-action' : ''}`}
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, x: 28, scale: 0.98, transition: QUICK }}
        >
          {(t.level === 'ready' || t.level === 'needs') && <span className={`toast-dot ${t.level}`} />}
          <span className="toast-text">{t.text}</span>
          {t.action && (
            <button
              className="toast-act"
              onClick={() => {
                t.action!.run();
                dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </motion.div>
      ))}
      </AnimatePresence>
    </div>
  );
}
