import { bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { EditorState, StateEffect, StateField, type Range, type Text } from '@codemirror/state';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Decoration, EditorView, WidgetType, highlightActiveLineGutter, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import type { FileResult, FilesResult, TurnNode } from '../shared/types.ts';
import { highlight, languageFor, theme } from './CodeEditor.tsx';
import { buildTree, type Dir } from './CodeView.tsx';
import { editsOf } from './diff.ts';
import { Icon } from './icons.tsx';
import { placement } from './layout.ts';
import { ProjectMark } from './marks.tsx';
import { Permission } from './nodes.tsx';
import { STATE_LABEL, useAgentRows } from './Sidebar.tsx';
import { request, send, sendQuiet, toast, useStore, wantFull } from './store.ts';
import { currentActivity, isLive, pathTo } from './tree.ts';
import { actsOf, areasOf, before, changedLines, chatOf, fileOf, glideAt, glideTime, holdsAgent, importsOf, matchFiles, paceAt, quoteFor, RATES, rateLabel, readTime, say, tipFor, typeTime, cmdTypeTime, type Act, type Rate } from './watch.ts';
import { WatchArch, type Mark } from './WatchArch.tsx';
import { WatchChat } from './WatchChat.tsx';
import { tipFrom } from './Workspace.tsx';

// Watch: one agent at work, the way you used to code. The project's files on the left, folders
// opening as it goes into them, a pointer that clicks each file it opens, and its edits typed out
// line by line in the editor. Below, like the terminal in an editor: the commands it ran with their
// output, what it said it was about to do and why, and the files it touched by part of the project.
//
// Its edits arrive whole, so the typing is a replay. Each thing it does is one beat in a queue; when
// it gets ahead, the beats play faster and then without animation, so the replay is never far behind.
// Only the editor, the tree and the pointer follow the queue. The panels are worked out from the
// agent's own events (watch.ts), so they are right even when a beat is skipped. Esc leaves.
//
// The speed you pick lives only here. Below 1× the agent itself waits while each beat plays (a hold
// on its step, server/pace.ts), so it never gets ahead of you; leaving lets it go at full speed.

/** Anything open on top takes Esc first. */
const ON_TOP = '.prw-back, .sheet-bg, .note-sheet-bg, .chm-back, .ctx, .palette-bg, .pal-bg';
/** How far back to look for new actions: the step working now and the two before it. */
const RECENT = 3;
/** Past this, a new file's text goes in at once after its first part is typed. */
const TYPE_MAX = 1600;
const TERM_MAX = 40;
/** Touched files whose imports the architecture view reads, at most, each time it opens. */
const IMPORTS_MAX = 40;
/** How many of its latest steps the chat shows. */
const CHAT_TURNS = 8;
const OUT_LINES = 60;

class Stop extends Error {}
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

// ---------------- the editor ----------------

type Deco = { lines?: [number, number, 'read' | 'add']; del?: [number, number]; caret?: number; /** Lines changed since the agent's work began. */ changed?: number[] };
/** Lines you picked in the editor. */
type Sel = { path: string; from: number; to: number; text: string };

interface Ed {
  show: (path: string, text: string) => void;
  text: () => string;
  replace: (from: number, to: number, insert: string) => void;
  decorate: (d: Deco) => void;
  /** Bring a spot into view, scrolling there over `ms` (0: at once); then where it is on screen.
   * Once `stopped` says so (you took over), it quits where it is and leaves the scroll to you. */
  reveal: (pos: number, ms?: number, stopped?: () => boolean) => Promise<{ x: number; y: number } | null>;
  /** Where a spot is on screen now, if it's in view. */
  coords: (pos: number) => { x: number; y: number } | null;
  lineAt: (pos: number) => number;
  lineStart: (line: number) => number;
}

class Caret extends WidgetType {
  toDOM() {
    const s = document.createElement('span');
    s.className = 'wt-caret';
    return s;
  }
  eq() {
    return true;
  }
}
const caret = new Caret();
const setDeco = StateEffect.define<DecorationSet>();
const decoField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDeco)) v = e.value;
    return v;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function decoSet(doc: Text, d: Deco): DecorationSet {
  const r: Range<Decoration>[] = [];
  if (d.lines) {
    const from = Math.min(Math.max(1, d.lines[0]), doc.lines);
    const to = Math.min(Math.max(from, d.lines[1]), doc.lines);
    for (let l = from; l <= to; l++) r.push(Decoration.line({ class: `wt-l-${d.lines[2]}` }).range(doc.line(l).from));
  }
  for (const l of d.changed ?? []) if (l >= 1 && l <= doc.lines) r.push(Decoration.line({ class: 'wt-l-changed' }).range(doc.line(l).from));
  if (d.del && d.del[1] > d.del[0]) r.push(Decoration.mark({ class: 'wt-del' }).range(d.del[0], Math.min(d.del[1], doc.length)));
  if (d.caret != null) r.push(Decoration.widget({ widget: caret, side: 1 }).range(Math.min(d.caret, doc.length)));
  return Decoration.set(r, true);
}

function WatchEditor({ api, onSelect, onTouch }: { api: MutableRefObject<Ed | null>; onSelect: (s: Sel | null) => void; onTouch: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const cb = useRef({ onSelect, onTouch });
  cb.current = { onSelect, onTouch };
  useEffect(() => {
    const make = (path: string, doc: string) =>
      EditorState.create({
        doc,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          bracketMatching(),
          highlightSelectionMatches(),
          search({ top: true }),
          keymap.of(searchKeymap),
          syntaxHighlighting(highlight),
          theme,
          languageFor(path),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': `Contents of ${path}` }),
          // Your hand in the editor (a click, a scroll, a key) takes over from the replay.
          EditorView.domEventHandlers({
            mousedown: (e) => void (e.isTrusted && cb.current.onTouch()),
            wheel: (e) => void (e.isTrusted && cb.current.onTouch()),
            keydown: (e) => void (e.isTrusted && cb.current.onTouch()),
          }),
          EditorView.updateListener.of((u) => {
            if (!u.selectionSet || !path) return;
            const s = u.state.selection.main;
            if (s.empty) return cb.current.onSelect(null);
            const a = u.state.doc.lineAt(s.from);
            const b = u.state.doc.lineAt(s.to);
            cb.current.onSelect({ path, from: a.number, to: b.number, text: u.state.doc.sliceString(a.from, b.to) });
          }),
          decoField,
        ],
      });
    let path = '';
    const view = new EditorView({ state: make('', ''), parent: host.current! });
    const coords = (pos: number) => {
      const c = view.coordsAtPos(Math.min(pos, view.state.doc.length));
      return c ? { x: c.left, y: (c.top + c.bottom) / 2 } : null;
    };
    api.current = {
      show(p, text) {
        if (p !== path) {
          path = p;
          view.setState(make(p, text));
          view.scrollDOM.scrollTop = 0;
        } else if (view.state.doc.toString() !== text) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
      },
      text: () => view.state.doc.toString(),
      replace(from, to, insert) {
        view.dispatch({ changes: { from, to, insert }, effects: EditorView.scrollIntoView(from + insert.length, { y: 'nearest', yMargin: 60 }) });
      },
      decorate: (d) => view.dispatch({ effects: setDeco.of(decoSet(view.state.doc, d)) }),
      async reveal(pos, ms = 0, stopped = () => false) {
        const at = Math.min(pos, view.state.doc.length);
        const was = path;
        const off = () => stopped() || path !== was;
        const sd = view.scrollDOM;
        if (ms > 0) {
          // Scrolled by hand, a little each frame, so you see it travel down the file to the spot.
          const block = view.lineBlockAt(at);
          const docTop = view.documentTop - sd.getBoundingClientRect().top + sd.scrollTop;
          const to = Math.max(0, Math.min(sd.scrollHeight - sd.clientHeight, docTop + block.top + block.height / 2 - sd.clientHeight / 2));
          const from = sd.scrollTop;
          const start = performance.now();
          if (Math.abs(to - from) > 4)
            for (let k = 0; k < 1; ) {
              await frame();
              if (off()) return null;
              k = Math.min(1, (performance.now() - start) / ms);
              sd.scrollTop = from + (to - from) * (1 - (1 - k) ** 3);
            }
          if (off()) return null;
        }
        // Lines far down are drawn only once they're near: this lands exactly on it either way.
        view.dispatch({ effects: EditorView.scrollIntoView(at, { y: ms > 0 ? 'nearest' : 'center' }) });
        await frame();
        await frame();
        return coords(at);
      },
      coords,
      lineAt: (pos) => view.state.doc.lineAt(Math.min(pos, view.state.doc.length)).number,
      lineStart: (line) => view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines)).from,
    };
    return () => {
      api.current = null;
      view.destroy();
    };
  }, []);
  return <div className="wt-editor" ref={host} />;
}

// ---------------- the file tree ----------------

interface TreeProps {
  dir: Dir;
  depth: number;
  open: Set<string>;
  active: string | null;
  marks: Map<string, Mark>;
  onDir: (path: string) => void;
  onFile: (path: string) => void;
}

function Tree({ dir, depth, ...p }: TreeProps) {
  const dirs = [...dir.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
  const files = [...dir.files].sort((a, b) => a.localeCompare(b));
  return (
    <>
      {dirs.map((d) => {
        const on = p.open.has(d.path);
        return (
          <div key={d.path}>
            <button className="wt-row" data-dir={d.path} style={{ paddingLeft: 8 + depth * 13 }} onClick={(e) => e.isTrusted && p.onDir(d.path)} aria-expanded={on}>
              <Icon name="chevronRight" size={12} className={`wt-chev ${on ? 'open' : ''}`} />
              <Icon name="folder" size={13} className="wt-folder" />
              <span className="ellipsis">{d.name}</span>
            </button>
            {on && <Tree dir={d} depth={depth + 1} {...p} />}
          </div>
        );
      })}
      {files.map((f) => {
        const m = p.marks.get(f);
        return (
          <button key={f} className={`wt-row file ${p.active === f ? 'on' : ''} ${m ? `m-${m}` : ''}`} data-file={f} style={{ paddingLeft: 8 + depth * 13 + 16 }} title={f} onClick={(e) => e.isTrusted && p.onFile(f)}>
            <Icon name="file" size={12} className="wt-fileic" />
            <span className="ellipsis">{f.split('/').pop()}</span>
            {m && <span className="wt-mark">{m === 'new' ? 'U' : m === 'edit' ? 'M' : ''}</span>}
          </button>
        );
      })}
    </>
  );
}

// ---------------- the mode ----------------

export function Watch({ startRoot, onExit }: { startRoot?: string; onExit: () => void }) {
  const { nodes, branches, boards } = useStore();
  const rows = useAgentRows();
  const [rootId, setRootId] = useState<string | null>(() => startRoot ?? rows.find((t) => t.state === 'working')?.root.id ?? rows[0]?.root.id ?? null);
  const [picking, setPicking] = useState(false);
  const root = rootId ? (nodes[rootId] as TurnNode | undefined) : undefined;
  const tip = root ? tipFrom(nodes, root.id) : undefined;
  const branchId = tip?.branchId;
  const cwd = branchId ? branches[branchId]?.cwd : undefined;
  const board = boards.find((b) => b.id === tip?.boardId);
  const turns = useMemo(() => (tip ? pathTo(nodes, tip.id).filter((t) => !t.forPr) : []), [nodes, tip?.id]);
  const recent = turns.slice(-RECENT);
  const acts = useMemo(() => actsOf(turns), [turns]);
  const live = !!tip && isLive(tip);
  // Every step's whole history (it may have been sent without it): the tree, the changes and the
  // chat cover the agent's whole line, not only its latest steps.
  useEffect(() => wantFull(turns.map((t) => t.id)));

  // ---- what the replay has shown so far ----
  const [played, setPlayed] = useState<Set<string>>(new Set());
  const [playing, setPlaying] = useState<Act | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const openRef = useRef(open);
  openRef.current = open;
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const [typing, setTyping] = useState<string | null>(null);
  const [search, setSearch] = useState<{ q: string; n?: number } | null>(null);
  /** The file list, and the branch it's for: another agent's list never shows. */
  const [fileList, setFileList] = useState<{ branchId: string; r: FilesResult } | null>(null);
  const [draft, setDraft] = useState('');
  /** The beat the pointer's box is about: it stays after the beat ends, until the next one plays. */
  const [tipAct, setTipAct] = useState<Act | null>(null);

  const ed = useRef<Ed | null>(null);
  const ptr = useRef<HTMLDivElement>(null);
  const ptrAt = useRef({ x: innerWidth / 2, y: innerHeight / 2 });
  const filesBox = useRef<HTMLDivElement>(null);
  const termBox = useRef<HTMLDivElement>(null);
  const queue = useRef<Act[]>([]);
  const seen = useRef(new Set<string>());
  const running = useRef(false);
  const gen = useRef(0);
  const speed = useRef(1);
  /** The speed you picked. Not saved: each time you open Watch it's 1×. */
  const [rate, setRate] = useState<Rate>(1);
  const rateRef = useRef<Rate>(1);
  /** The step the agent is held on while a beat plays, and the timer that keeps the hold fresh. */
  const holding = useRef<{ nodeId: string; timer: ReturnType<typeof setInterval> } | null>(null);
  const baseFor = useRef<string | null>(null);
  /** When you started watching this agent, and its steps working then: only these, and steps after, play. */
  const base = useRef({ at: 0, live: new Set<string>() });
  /** Each action as it is now: a beat waits in the queue while its result comes in. */
  const latest = useRef(new Map<string, Act>());
  latest.current = new Map(acts.map((a) => [a.key, a]));
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const ctx = useRef({ cwd, branchId });
  ctx.current = { cwd, branchId };

  // ---- you driving ----
  /** You took over: the tree, tabs and editor are yours, the replay stops showing, the panels go on. */
  const [driving, setDriving] = useState(false);
  const drivingRef = useRef(false);
  const playingRef = useRef<Act | null>(null);
  /** The file the agent is on now, and where: Follow goes back to it. */
  const agentAt = useRef<{ path: string; line?: number } | null>(null);
  const [agentFile, setAgentFile] = useState<string | null>(null);
  const [view, setView] = useState<'code' | 'arch'>('code');
  const viewRef = useRef(view);
  viewRef.current = view;
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState<Sel | null>(null);
  const [quote, setQuote] = useState<Sel | null>(null);
  /** Goes up each time something needs the chat open (Ask about lines): a folded one opens. */
  const [wake, setWake] = useState(0);
  /** What each file it opened imports, for the lines in the architecture view. */
  const [imports, setImports] = useState<Map<string, string[]>>(new Map());
  const noteImports = (rel: string, text: string) => {
    const list = importsOf(rel, text);
    setImports((m) => (JSON.stringify(m.get(rel) ?? []) === JSON.stringify(list) ? m : new Map(m).set(rel, list)));
  };

  // ---- Esc leaves; a message you're typing loses focus first ----
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // The editor's find box closes on its own Esc.
      if (e.key !== 'Escape' || document.querySelector(ON_TOP) || (document.activeElement as HTMLElement | null)?.closest('.cm-panels')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const a = document.activeElement as HTMLElement | null;
      if (a?.closest('.wt-say')) return a.blur();
      if (a?.closest('.wt-find')) return setFilter(''), a.blur();
      onExit();
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [onExit]);

  // ---- the project's files ----
  const editsN = acts.filter((a) => a.e.result != null && (editsOf(a.e) || a.e.files?.length)).length;
  const files = fileList && fileList.branchId === branchId ? fileList.r : null;
  useEffect(() => {
    if (!branchId) return;
    const t = setTimeout(
      () =>
        request<FilesResult>({ type: 'files', branchId }).then(
          (r) => ctx.current.branchId === branchId && setFileList({ branchId, r }),
          (e) => toast(e.message, 'error'),
        ),
      files ? 800 : 0,
    );
    return () => clearTimeout(t);
  }, [branchId, editsN]);
  const tree = useMemo(() => {
    const all = files?.files ?? [];
    const have = new Set(all);
    return buildTree([...all, ...extra.filter((f) => !have.has(f))]);
  }, [files, extra]);

  // ---- holding the agent at a slow speed ----
  /** The agent waits before its next call while this beat plays. The server lets a hold lapse
   * after 15s, so a long beat makes it again every few seconds. */
  const holdOn = (nodeId: string) => {
    if (holding.current?.nodeId === nodeId) return;
    holdOff();
    // Quiet when the connection is down: the server drops a closed window's holds by itself.
    sendQuiet({ type: 'watchHold', nodeId, on: true });
    holding.current = { nodeId, timer: setInterval(() => sendQuiet({ type: 'watchHold', nodeId, on: true }), 5000) };
  };
  const holdOff = () => {
    const h = holding.current;
    if (!h) return;
    clearInterval(h.timer);
    holding.current = null;
    sendQuiet({ type: 'watchHold', nodeId: h.nodeId, on: false });
  };
  const pickRate = (r: Rate) => {
    rateRef.current = r;
    setRate(r);
    // The beat playing now goes at the new speed from here on.
    if (speed.current) speed.current = paceAt(queue.current.length, r, still);
    if (!holdsAgent(r)) holdOff();
  };
  // Leaving Watch: the agent goes back to full speed at once.
  useEffect(() => () => holdOff(), []);

  /** Time to go at a reading pace: the agent is held for you, or nothing else is waiting. */
  const relaxed = () => holdsAgent(rateRef.current) || !queue.current.length;

  // ---- helpers the beats use ----
  const alive = (g: number) => {
    if (g !== gen.current) throw new Stop();
  };
  const wait = async (ms: number, g: number) => {
    const s = speed.current;
    await new Promise((r) => setTimeout(r, s ? ms / s : 0));
    alive(g);
  };
  const q = (sel: string) => filesBox.current?.closest('.wt')?.querySelector<HTMLElement>(sel) ?? null;
  const moveTo = async (to: HTMLElement | { x: number; y: number } | null, g: number) => {
    const el = ptr.current;
    if (!to || !el || !speed.current) return;
    let x: number;
    let y: number;
    if (to instanceof HTMLElement) {
      const r = to.getBoundingClientRect();
      x = r.left + Math.min(36, r.width / 2);
      y = r.top + r.height / 2;
    } else ({ x, y } = to);
    el.classList.add('on');
    el.classList.remove('typing');
    // Frame by frame along the way from where it is, so a move cut short starts the next one from there.
    const from = { ...ptrAt.current };
    const ms = glideTime(Math.hypot(x - from.x, y - from.y), speed.current);
    const start = performance.now();
    for (let k = 0; k < 1; ) {
      await frame();
      alive(g);
      k = Math.min(1, (performance.now() - start) / ms);
      putPtr(glideAt(from, { x, y }, k));
    }
    await wait(60, g);
  };
  /** How long the editor takes to scroll to the next spot: none when the replay isn't animating. */
  const scrollTime = () => (speed.current ? 480 / Math.sqrt(speed.current) : 0);
  const putPtr = (p: { x: number; y: number }) => {
    ptrAt.current = p;
    const el = ptr.current;
    if (!el) return;
    el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    // Its box sits right of and below it, and goes to the other side near an edge of the screen.
    el.classList.toggle('flip-x', p.x > innerWidth - 340);
    el.classList.toggle('flip-y', p.y > innerHeight - 150);
  };
  /** While it types: the pointer keeps up with the caret, a share of the way each frame, so a jump
   * to the next line is a quick slide, not a blink. */
  const trail = (to: { x: number; y: number } | null) => {
    if (!to || !speed.current) return;
    const p = ptrAt.current;
    putPtr({ x: p.x + (to.x + 4 - p.x) * 0.3, y: p.y + (to.y + 8 - p.y) * 0.3 });
  };
  const click = () => {
    const el = ptr.current;
    if (!el || !speed.current) return;
    el.classList.remove('click');
    void el.offsetWidth;
    el.classList.add('click');
  };
  const readText = async (rel: string) => {
    const b = ctx.current.branchId;
    if (!b) return null;
    try {
      const f = await request<FileResult>({ type: 'readFile', branchId: b, path: rel });
      return f.exists && !f.binary && !f.tooLarge ? f.text : null;
    } catch {
      return null;
    }
  };
  /** Into each folder on the way, then a click on the file: it opens in a tab. */
  const openFile = async (rel: string, g: number, isNew = false) => {
    if (isNew) {
      setExtra((x) => (x.includes(rel) ? x : [...x, rel]));
      await frame();
    }
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      if (openRef.current.has(d)) continue;
      const row = q(`[data-dir="${CSS.escape(d)}"]`);
      if (row && speed.current) {
        row.scrollIntoView({ block: 'nearest' });
        await moveTo(row, g);
        click();
        await wait(110, g);
      }
      openRef.current = new Set([...openRef.current, d]);
      setOpen(openRef.current);
      await frame();
      alive(g);
    }
    const row = q(`[data-file="${CSS.escape(rel)}"]`);
    if (row && speed.current) {
      row.scrollIntoView({ block: 'nearest' });
      await moveTo(row, g);
      click();
      await wait(150, g);
    }
    setActive(rel);
    setTabs((t) => [...t.filter((x) => x !== rel), rel].slice(-6));
  };
  const readFull = async (rel: string) => {
    const b = ctx.current.branchId;
    if (!b) return null;
    try {
      const f = await request<FileResult>({ type: 'readFile', branchId: b, path: rel });
      return f.exists && !f.binary && !f.tooLarge ? f : null;
    } catch {
      return null;
    }
  };
  const openDirsTo = (rel: string) => {
    const parts = rel.split('/');
    const next = new Set(openRef.current);
    for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join('/'));
    openRef.current = next;
    setOpen(next);
  };
  /** A file opened in the editor, with what's changed in it lit, and a line brought into view. */
  const shows = useRef(0);
  const showFile = async (rel: string, line?: number) => {
    const n = ++shows.current;
    openDirsTo(rel);
    setActive(rel);
    setTabs((t) => (t.includes(rel) ? t : [...t, rel].slice(-8)));
    const f = await readFull(rel);
    // Opened something else since: that one shows, not this.
    if (n !== shows.current || !f || !ed.current) return;
    ed.current.show(rel, f.text);
    noteImports(rel, f.text);
    ed.current.decorate({ changed: changedLines(f.base, f.text), ...(line ? { lines: [line, line, 'read'] as [number, number, 'read'] } : {}) });
    if (line) void ed.current.reveal(ed.current.lineStart(line));
  };
  /** Your hand on it: the replay stops at its next step and leaves the screen to you. */
  const takeOver = () => {
    if (drivingRef.current) return;
    drivingRef.current = true;
    setDriving(true);
    const p = playingRef.current;
    if (p) setPlayed((s) => new Set(s).add(p.key));
    gen.current++;
    holdOff();
    ptr.current?.classList.remove('on', 'typing');
    setTyping(null);
    setSearch(null);
    // A replay stopped mid-edit leaves a half-typed copy on screen: the real file comes back.
    if (active) void showFile(active);
  };
  /** Back to the agent: straight to the file it's on now, then on with the replay from there. */
  const follow = () => {
    drivingRef.current = false;
    setDriving(false);
    setSel(null);
    setFilter('');
    const at = agentAt.current;
    if (at) void showFile(at.path, at.line);
  };
  const openYours = (rel: string, line?: number) => {
    takeOver();
    setView('code');
    void showFile(rel, line);
  };
  const toggleDir = (d: string) => {
    takeOver();
    const next = new Set(openRef.current);
    if (next.has(d)) next.delete(d);
    else next.add(d);
    openRef.current = next;
    setOpen(next);
  };
  const closeTab = (rel: string) => {
    takeOver();
    const left = tabs.filter((t) => t !== rel);
    setTabs(left);
    if (active === rel) {
      const next = left[left.length - 1] ?? null;
      setActive(next);
      if (next) void showFile(next);
      else ed.current?.show('', '');
    }
  };

  /** Text typed in at a spot, a few letters each frame, the caret and the pointer following. */
  const typeIn = async (at: number, text: string, g: number) => {
    const e = ed.current!;
    const firstLine = e.lineAt(at);
    const cap = text.length > TYPE_MAX ? TYPE_MAX : text.length;
    if (!speed.current || !text) {
      e.replace(at, at, text);
    } else {
      ptr.current?.classList.add('typing');
      const total = typeTime(cap) / speed.current;
      const start = performance.now();
      let done = 0;
      while (done < cap) {
        await frame();
        alive(g);
        const want = Math.min(cap, Math.max(done + 1, Math.ceil(((performance.now() - start) / total) * cap)));
        e.replace(at + done, at + done, text.slice(done, want));
        done = want;
        e.decorate({ caret: at + done, lines: [firstLine, e.lineAt(at + done), 'add'] });
        trail(e.coords(at + done));
      }
      if (cap < text.length) e.replace(at + cap, at + cap, text.slice(cap));
    }
    e.decorate({ lines: [firstLine, e.lineAt(at + text.length), 'add'] });
  };

  // ---- one beat: what the agent did, played out ----
  const play = async (a: Act, g: number) => {
    const { e } = latest.current.get(a.key) ?? a;
    const i = (e.input ?? {}) as any;
    const { cwd } = ctx.current;
    const rel = fileOf(e, cwd);
    setPlaying(a);
    playingRef.current = a;
    const edits = editsOf(e);
    if (rel && (e.name === 'Read' || edits)) {
      const line = Number(i.offset) || undefined;
      agentAt.current = { path: rel, line };
      setAgentFile(rel);
    }
    // You're driving, or looking at the architecture: no pointer, no typing. Its imports still go on the picture.
    if (drivingRef.current || viewRef.current === 'arch') {
      if (!rel || !(e.name === 'Read' || edits) || e.isError) return;
      // Looking at the architecture: the editor quietly keeps up, so Code shows where it is.
      if (!drivingRef.current) return void (await showFile(rel, agentAt.current?.line));
      const text = await readText(rel);
      if (text != null) noteImports(rel, text);
      return;
    }
    shows.current++;
    // The pointer's box: only for a beat it really plays out on the Code view.
    setTipAct(a);
    if (e.name === 'Read' && rel) {
      await openFile(rel, g);
      const text = await readText(rel);
      alive(g);
      if (text == null || !ed.current) return;
      ed.current.show(rel, text);
      noteImports(rel, text);
      const from = Math.max(1, Number(i.offset) || 1);
      const to = Number(i.limit) ? from + Number(i.limit) - 1 : from + 30;
      ed.current.decorate({ lines: [from, to, 'read'] });
      const c = await ed.current.reveal(ed.current.lineStart(from), scrollTime(), () => g !== gen.current);
      alive(g);
      await moveTo(c && { x: c.x + 60, y: c.y }, g);
      await wait(650, g);
    } else if (edits && rel && !e.isError) {
      await openFile(rel, g, edits.isNew);
      const disk = await readText(rel);
      alive(g);
      const e2 = ed.current;
      if (!e2) return;
      if (edits.isNew) {
        e2.show(rel, '');
        const c = await e2.reveal(0);
        await moveTo(c, g);
        click();
        await typeIn(0, edits.pairs[0].after, g);
      } else {
        // The file as it was before this edit, then each change: the old lines marked and taken
        // out, the new ones typed in.
        e2.show(rel, disk == null ? '' : before(disk, edits.pairs));
        for (const p of edits.pairs) {
          const at = p.before ? e2.text().indexOf(p.before) : -1;
          if (at < 0) continue;
          const c = await e2.reveal(at, scrollTime(), () => g !== gen.current);
          alive(g);
          await moveTo(c, g);
          click();
          e2.decorate({ del: [at, at + p.before.length], caret: at });
          await wait(420, g);
          e2.replace(at, at + p.before.length, '');
          e2.decorate({ caret: at });
          await wait(120, g);
          await typeIn(at, p.after, g);
          await wait(260, g);
        }
      }
      // Settle on the real file once the edit is made.
      if (disk != null && e.result != null && !e.isError && e2.text() !== disk) e2.show(rel, disk);
      if (disk != null) noteImports(rel, disk);
      await wait(300, g);
    } else if (e.name === 'Bash') {
      await moveTo(q('.wt-prompt'), g);
      click();
      const cmd = String(i.command ?? '');
      if (speed.current) {
        const cap = Math.min(cmd.length, 240);
        const total = (relaxed() ? cmdTypeTime(cap) : typeTime(cap)) / speed.current;
        const start = performance.now();
        for (let n = 0; n < cap; ) {
          await frame();
          alive(g);
          n = Math.min(cap, Math.max(n + 1, Math.ceil(((performance.now() - start) / total) * cap)));
          setTyping(cmd.slice(0, n));
          const r = q('.wt-prompt .wt-block')?.getBoundingClientRect();
          trail(r ? { x: r.left, y: r.top + r.height / 2 } : null);
        }
      }
      await wait(160, g);
      setTyping(null);
    } else if (e.name === 'Grep' || e.name === 'Glob') {
      await moveTo(q('.wt-find'), g);
      click();
      const pat = String(i.pattern ?? '');
      setSearch({ q: pat });
      await wait(500, g);
      const n = typeof e.result === 'string' ? e.result.split('\n').filter((l) => l.trim()).length : undefined;
      setSearch({ q: pat, n });
      await wait(700, g);
      setSearch(null);
    } else await wait(350, g);
  };

  const run = async () => {
    if (running.current) return;
    running.current = true;
    const g = gen.current;
    try {
      while (queue.current.length && g === gen.current) {
        const a = queue.current.shift()!;
        // An edit plays once it's made: one waiting for your OK, or that you turn down, never shows as done.
        // A step that stops (you pressed Stop, a restart) leaves its call without a result: skip it.
        if (editsOf(a.e)) {
          setPlaying(a);
          playingRef.current = a;
          const now = () => latest.current.get(a.key);
          const open = () => {
            const c = now();
            const t = nodesRef.current[a.turnId] as TurnNode | undefined;
            return !!c && c.e.result == null && !c.e.isError && !!t && isLive(t);
          };
          while (g === gen.current && open()) await new Promise((r) => setTimeout(r, 250));
          if (g !== gen.current) break;
          const c = now();
          if (!c || (c.e.result == null && !c.e.isError)) {
            setPlayed((s) => new Set(s).add(a.key));
            continue;
          }
        }
        speed.current = paceAt(queue.current.length, rateRef.current, still);
        // Slow, and it's on screen: the agent waits until this beat has played. Not while you drive
        // or look at the architecture (nothing plays), nor for a step that has already finished.
        const t = nodesRef.current[a.turnId] as TurnNode | undefined;
        if (speed.current && holdsAgent(rateRef.current) && !drivingRef.current && viewRef.current === 'code' && t && isLive(t)) {
          // This beat's own call may be the one held (it came while the last beat played): let it
          // run first, so a search's hits are in when its beat shows them. A long command gets a
          // moment to start, then plays while it runs.
          if (latest.current.get(a.key)?.e.result == null) {
            holdOff();
            const until = Date.now() + 1500;
            do await new Promise((r) => setTimeout(r, 150));
            while (g === gen.current && latest.current.get(a.key)?.e.result == null && Date.now() < until);
            if (g !== gen.current) break;
          }
          holdOn(a.turnId);
        }
        try {
          const started = performance.now();
          await play(a, g);
          // The box with the pointer stays until it can be read: a quick beat waits out the rest
          // (the agent still held, at a slow speed). Not when nothing was on screen to read.
          // At 1× the agent isn't held, so only when nothing else is waiting: a backlog would make the replay skip.
          // In short steps, so leaving, another agent or a new speed cuts it short.
          const need = readTime(tipFor(latest.current.get(a.key) ?? a, ctx.current.cwd));
          while (speed.current && relaxed() && !drivingRef.current && viewRef.current === 'code' && performance.now() - started < need / speed.current) {
            await new Promise((r) => setTimeout(r, 150));
            alive(g);
          }
        } catch (err) {
          if (err instanceof Stop) break;
          console.warn('watch beat failed', err);
        } finally {
          holdOff();
        }
        if (g !== gen.current) break;
        setPlayed((s) => new Set(s).add(a.key));
        playingRef.current = null;
      }
    } finally {
      running.current = false;
      if (g === gen.current) {
        playingRef.current = null;
        setPlaying(null);
        ptr.current?.classList.remove('typing');
      } else if (queue.current.length) void run();
    }
  };

  // ---- a new agent: start from where it is; then each new thing it does is a beat ----
  // Also changes when an older step's history comes in, so it reaches the panels.
  const sig = `${rootId}|${tip?.id}|${recent.map((t) => `${t.id}:${t.events.length}`).join()}|${turns.filter((t) => !t.cut).length}`;
  useEffect(() => {
    if (!rootId) return;
    if (baseFor.current !== rootId) {
      baseFor.current = rootId;
      gen.current++;
      queue.current = [];
      seen.current = new Set(acts.map((a) => a.key));
      base.current = { at: Date.now(), live: new Set(turns.filter(isLive).map((t) => t.id)) };
      setPlayed(new Set(seen.current));
      setPlaying(null);
      playingRef.current = null;
      setTyping(null);
      setSearch(null);
      setExtra([]);
      drivingRef.current = false;
      setDriving(false);
      setFilter('');
      setSel(null);
      setQuote(null);
      setDraft('');
      setImports(new Map());
      asked.current = new Set();
      const recentFiles = [...new Set(acts.filter((a) => a.e.name === 'Read' || editsOf(a.e)).map((a) => fileOf(a.e, cwd)).filter((f): f is string => !!f))];
      const tabsNow = recentFiles.slice(-4);
      const dirs = new Set<string>();
      for (const f of tabsNow) f.split('/').slice(0, -1).forEach((_, k, all) => dirs.add(all.slice(0, k + 1).join('/')));
      openRef.current = dirs;
      setOpen(dirs);
      setTabs(tabsNow);
      const last = tabsNow[tabsNow.length - 1] ?? null;
      setActive(last);
      agentAt.current = last ? { path: last } : null;
      setAgentFile(last);
      ed.current?.show('', '');
      if (last) void showFile(last);
      return;
    }
    // An older step's full history can come in later (it was sent without it): that's not new work,
    // so it goes straight onto the panels instead of playing.
    const old: string[] = [];
    for (const t of turns) {
      const fresh = base.current.live.has(t.id) || t.createdAt >= base.current.at;
      for (const a of actsOf([t]))
        if (!seen.current.has(a.key)) {
          seen.current.add(a.key);
          if (fresh) queue.current.push(a);
          else old.push(a.key);
        }
    }
    if (old.length) setPlayed((s) => new Set([...s, ...old]));
    void run();
  }, [sig]);
  // Leaving, or another agent: whatever was playing stops.
  useEffect(() => () => void gen.current++, []);

  // ---- the panels, from the agent's own events ----
  const shown = acts.filter((a) => played.has(a.key) || a.key === playing?.key);
  // A command shows once it's been typed at the prompt.
  const term = acts.filter((a) => a.e.name === 'Bash' && played.has(a.key)).slice(-TERM_MAX);
  // Counted again only when an action shows or its result lands, not on every streamed word.
  const areasKey = shown.map((a) => `${a.key}${a.e.result != null ? '+' : ''}${a.e.isError ? '!' : ''}`).join();
  const areas = useMemo(() => areasOf(shown, cwd), [areasKey, cwd]);
  const marks = useMemo(() => {
    const m = new Map<string, Mark>();
    for (const a of areas) for (const f of a.files) m.set(f.path, f.isNew ? 'new' : f.edited ? 'edit' : 'read');
    return m;
  }, [areas]);
  const touched = useMemo(() => new Map(areas.flatMap((a) => a.files.map((f) => [f.path, f] as const))), [areas]);
  // On the architecture view, what each touched file uses and is used by: its imports, read once.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (view !== 'arch') return;
    const agent = rootId;
    for (const f of [...touched.keys()].filter((p) => !imports.has(p) && !asked.current.has(p)).slice(0, IMPORTS_MAX)) {
      asked.current.add(f);
      // Another agent picked meanwhile: its files aren't this one's.
      void readText(f).then((t) => t != null && baseFor.current === agent && noteImports(f, t));
    }
  }, [view, touched, imports]);
  const why = shown.slice(-60);
  const changedN = areas.reduce((n, a) => n + a.changed, 0);
  const readN = areas.reduce((n, a) => n + a.files.filter((f) => !f.edited).length, 0);
  // The chat goes as the agent goes, not as the replay does: you see its words the moment they come.
  const chat = useMemo(() => chatOf(turns.slice(-CHAT_TURNS)), [turns]);
  useEffect(() => {
    if (termBox.current) termBox.current.scrollTop = termBox.current.scrollHeight;
  }, [term.length, typing, term[term.length - 1]?.e.result]);

  const found = useMemo(() => matchFiles(files?.files ?? [], filter), [files, filter]);
  const now = playing ?? why[why.length - 1];
  // What rides with the pointer: the beat playing, as it is now (its result may have come in). It
  // stays up after the beat, until the next one takes its place, so it's never a flash.
  useEffect(() => setTipAct(null), [rootId]);
  const ptrTip = tipAct && !driving && view === 'code' ? tipFor(latest.current.get(tipAct.key) ?? tipAct, cwd) : null;
  const caption = playing ? say(playing.e, cwd) :live && tip ? currentActivity(tip) : tip ? 'Done. Send it a message to carry on.' : '';

  const sendMsg = async () => {
    // The lines you picked go with your words, the way the agent reads a file reference.
    const text = [draft.trim(), quote ? quoteFor(quote) : ''].filter(Boolean).join('\n\n');
    if (!text || !tip) return;
    const { position, moves } = placement(nodes, tip.boardId, tip.id, { x: 0, y: 0 });
    try {
      if (moves.length) send({ type: 'move', moves });
      const r = await request<{ queued?: boolean }>({ type: 'send', boardId: tip.boardId, parentId: tip.id, prompt: text, position, attachments: [], fork: false });
      setDraft('');
      setQuote(null);
      if (r.queued) toast('Queued. It runs as the next step when this one finishes.');
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const row = rows.find((t) => t.root.id === rootId);

  return createPortal(
    <div className="wt" role="dialog" aria-modal="true" aria-label="Watch an agent code">
      <header className="wt-head">
        <span className="wt-brand">
          <Icon name="code" size={14} /> <b>Watch</b>
        </span>
        <div className="wt-pick">
          <button className="wt-agent" onClick={() => setPicking((v) => !v)} aria-expanded={picking}>
            {board && <ProjectMark board={board} size={15} />}
            <span className="ellipsis">{root ? root.title || root.prompt : 'Pick an agent'}</span>
            {row && <span className={`wt-st st-${row.state}`}>{STATE_LABEL[row.state]}</span>}
            <Icon name="chevronDown" size={13} />
          </button>
          {picking && (
            <div className="wt-menu" role="menu">
              {rows.length ? (
                rows.map((t) => {
                  const b = boards.find((x) => x.id === t.root.boardId);
                  return (
                    <button
                      key={t.root.id}
                      role="menuitem"
                      className={t.root.id === rootId ? 'on' : ''}
                      onClick={() => {
                        setRootId(t.root.id);
                        setPicking(false);
                      }}
                    >
                      {b && <ProjectMark board={b} size={14} />}
                      <span className="ellipsis">{t.title}</span>
                      <span className={`wt-st st-${t.state}`}>{STATE_LABEL[t.state]}</span>
                    </button>
                  );
                })
              ) : (
                <span className="faint pad">No agents out right now.</span>
              )}
            </div>
          )}
        </div>
        <span className="spacer" />
        {!still && (
          <div className="wt-speed" role="radiogroup" aria-label="Speed" title="How fast the replay goes. Below 1× the agent waits for it before each step, so you can follow. Leaving Watch puts it back to full speed.">
            {holdsAgent(rate) && live && !driving && view === 'code' && <span className="wt-paced">Agent waits for you</span>}
            <span className="wt-speed-l">Speed</span>
            {RATES.map((r) => (
              <button key={r} role="radio" aria-checked={rate === r} className={rate === r ? 'on' : ''} onClick={() => pickRate(r)}>
                {rateLabel(r)}
              </button>
            ))}
          </div>
        )}
        <button className="wt-exit" onClick={onExit} title="Back to the workspace (Esc)">
          Leave <kbd>Esc</kbd>
        </button>
      </header>

      <div className="wt-body">
        <aside className="wt-files" ref={filesBox} aria-label="Files">
          <div className="wt-label">Explorer{board ? ` · ${board.name}` : ''}</div>
          <label className={`wt-find ${search ? 'on' : ''}`}>
            <Icon name="search" size={12} />
            {search && !driving ? (
              <span className="ellipsis">{search.q}</span>
            ) : (
              <input
                value={filter}
                placeholder="Go to file…"
                spellCheck={false}
                autoCapitalize="off"
                onChange={(e) => {
                  setFilter(e.target.value);
                  if (e.target.value) takeOver();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && found[0]) openYours(found[0]);
                }}
              />
            )}
            {search?.n != null && !driving && <span className="wt-hits">{search.n}</span>}
          </label>
          <div className="wt-tree">
            {filter.trim() ? (
              found.length ? (
                found.map((f) => (
                  <button key={f} className={`wt-row file ${active === f ? 'on' : ''} ${marks.get(f) ? `m-${marks.get(f)}` : ''}`} style={{ paddingLeft: 12 }} onClick={() => openYours(f)} title={f}>
                    <Icon name="file" size={12} className="wt-fileic" />
                    <span className="ellipsis">
                      {f.split('/').pop()} <span className="faint">{f.split('/').slice(0, -1).join('/')}</span>
                    </span>
                  </button>
                ))
              ) : (
                <div className="faint pad">No files match.</div>
              )
            ) : files ? (
              <Tree dir={tree} depth={0} open={open} active={active} marks={marks} onDir={toggleDir} onFile={(f) => openYours(f)} />
            ) : (
              <div className="faint pad">{tip ? 'Loading files…' : ''}</div>
            )}
          </div>
        </aside>

        <section className="wt-main">
          <div className="wt-tabs">
            <div className="wt-views" role="tablist" aria-label="View">
              <button role="tab" aria-selected={view === 'code'} className={view === 'code' ? 'on' : ''} onClick={() => setView('code')}>
                <Icon name="code" size={12} /> Code
              </button>
              <button role="tab" aria-selected={view === 'arch'} className={view === 'arch' ? 'on' : ''} onClick={() => setView('arch')}>
                <Icon name="grid" size={12} /> Architecture
              </button>
            </div>
            {view === 'code' &&
              tabs.map((t) => (
                <span key={t} className={`wt-tab ${t === active ? 'on' : ''} ${marks.get(t) ? `m-${marks.get(t)}` : ''} ${t === agentFile && driving ? 'agent' : ''}`} title={t}>
                  <button className="wt-tab-open" onClick={() => openYours(t)}>
                    <Icon name="file" size={11} />
                    {t.split('/').pop()}
                  </button>
                  <button className="wt-tab-x" onClick={() => closeTab(t)} aria-label={`Close ${t}`} title="Close">
                    <Icon name="x" size={10} />
                  </button>
                </span>
              ))}
            <span className="spacer" />
            {tip &&
              (driving ? (
                <button className="wt-follow" onClick={follow} title="Go back to what the agent is doing">
                  <Icon name="play" size={11} /> Follow agent
                </button>
              ) : (
                <span className="wt-following" title="Click a file, a tab or the code to take over">
                  <i /> Following
                </span>
              ))}
          </div>
          <div className="wt-now" aria-live="polite">
            {now?.why && <span className="wt-why">{now.why}</span>}
            <span className="wt-doing">
              {(playing || live) && <span className="tx-spin" />}
              {driving && live ? `You're driving. It's on: ${caption}` : caption}
            </span>
          </div>
          <div className={`wt-code ${view === 'arch' ? 'hid' : ''}`}>
            {active && <div className="wt-crumbs mono ellipsis">{active.split('/').join(' › ')}</div>}
            <WatchEditor api={ed} onSelect={setSel} onTouch={takeOver} />
            {!active && (
              <div className="wt-empty">
                <Icon name="code" size={22} />
                <b>{tip ? 'Waiting for it to open a file' : 'No agent picked'}</b>
                <span>{tip ? 'Files it reads open here, and its edits are typed out as it makes them. Click any file on the left to look yourself.' : 'Pick one at the top to watch it work.'}</span>
              </div>
            )}
            {sel && (
              <button
                className="wt-ask"
                onClick={() => {
                  setQuote(sel);
                  setSel(null);
                  // The chat opens if folded and puts the cursor in its message box.
                  setWake((n) => n + 1);
                }}
              >
                <Icon name="send" size={11} /> Ask about {sel.from === sel.to ? `line ${sel.from}` : `lines ${sel.from}–${sel.to}`}
              </button>
            )}
          </div>
          {view === 'arch' && board && (
            <div className="wt-arch">
              <WatchArch key={board.id} board={board} files={files?.files ?? []} touched={touched} now={agentFile} imports={imports} onOpen={(f) => openYours(f)} />
            </div>
          )}
        </section>

        <WatchChat items={chat} cwd={cwd} activity={live && tip ? currentActivity(tip) : null} playing={playing?.key ?? null} needsYou={!!tip?.pending} wake={wake} onOpen={(f) => openYours(f)}>
          {tip?.pending && (
            <div className="wt-perm">
              <Permission node={tip} p={tip.pending} />
            </div>
          )}
          {tip && (
            <form
              className="wt-say"
              onSubmit={(e) => {
                e.preventDefault();
                void sendMsg();
              }}
            >
              {quote && (
                <span className="wt-quote" title={quote.text}>
                  <Icon name="file" size={11} />
                  {quote.path.split('/').pop()}:{quote.from === quote.to ? quote.from : `${quote.from}–${quote.to}`}
                  <button type="button" onClick={() => setQuote(null)} aria-label="Remove these lines">
                    <Icon name="x" size={10} />
                  </button>
                </span>
              )}
              <textarea
                value={draft}
                rows={1}
                placeholder={live ? 'Tell it something while it works…' : 'Ask for the next step…'}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void sendMsg();
                  }
                }}
              />
              <button type="submit" disabled={!draft.trim() && !quote} aria-label="Send" title="Send (Enter)">
                <Icon name="send" size={14} />
              </button>
            </form>
          )}
        </WatchChat>

        <section className="wt-panel" aria-label="What it's doing">
          <div className="wt-col">
            <div className="wt-label">
              <Icon name="terminal" size={12} /> Terminal
            </div>
            <div className="wt-term mono" ref={termBox}>
              {term.map((a) => {
                const i = (a.e.input ?? {}) as any;
                const out = typeof a.e.result === 'string' ? a.e.result.split('\n') : null;
                return (
                  <div key={a.key} className={`wt-cmd ${a.e.isError ? 'err' : ''}`}>
                    {i.description && <div className="wt-cmt"># {String(i.description)}</div>}
                    <div className="wt-line">
                      <span className="wt-ps">$</span> {String(i.command ?? '')}
                    </div>
                    {out ? (
                      <pre className="wt-out">
                        {out.slice(-OUT_LINES).join('\n')}
                        {out.length > OUT_LINES && `\n… ${out.length - OUT_LINES} lines above`}
                      </pre>
                    ) : (
                      <div className="wt-out faint">
                        <span className="tx-spin" /> running…
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="wt-line wt-prompt">
                <span className="wt-ps">$</span> {typing}
                <span className="wt-block" />
              </div>
            </div>
          </div>
          <div className="wt-col">
            <div className="wt-label">
              <Icon name="folder" size={12} /> Changing
              <span className="wt-sum">
                {changedN} changed · {readN} read
              </span>
            </div>
            <div className="wt-areas">
              {areas.map((ar) => (
                <div key={ar.name} className="wt-area">
                  <div className="wt-area-h">
                    <b>{ar.name}</b>
                    <span className="faint">{ar.changed ? `${ar.changed} changed` : 'read only'}</span>
                  </div>
                  {ar.files.map((f) => (
                    <div key={f.path} className={`wt-touch ${f.isNew ? 'new' : f.edited ? 'edit' : 'read'}`} title={f.path}>
                      <span className="wt-k">{f.isNew ? 'new' : f.edited ? 'edit' : 'read'}</span>
                      <span className="ellipsis">{f.path.slice(ar.name === 'Top level' ? 0 : ar.name.length + 1)}</span>
                      {f.edited && (
                        <span className="wt-n">
                          <i className="add">+{f.add}</i> <i className="del">−{f.del}</i>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ))}
              {!areas.length && <div className="faint pad">Files it reads and changes show here, by part of the project.</div>}
            </div>
          </div>
        </section>
      </div>
      <div className="wt-ptr" ref={ptr} aria-hidden>
        <svg width="18" height="22" viewBox="0 0 18 22">
          <path d="M1.5 1.5v16.2l4.3-4 2.9 6.6 2.7-1.2-2.9-6.5h6z" />
        </svg>
        <i />
        {ptrTip && (
          <div className="wt-ptr-tip">
            <div className="wt-ptr-head">
              <span className={`ellipsis ${ptrTip.mono ? 'mono' : ''}`}>{ptrTip.mono ? `$ ${ptrTip.head}` : ptrTip.head}</span>
              {ptrTip.count && <span className="wt-ptr-n">{ptrTip.count}</span>}
            </div>
            {ptrTip.body && <div className="wt-ptr-body">{ptrTip.body}</div>}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
