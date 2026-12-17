import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm, type IDecoration, type IDecorationOptions, type IMarker } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import type { Board, RunEntry, TerminalInfo } from '../shared/types.ts';
import { composerInsert } from './Composer.tsx';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { Icon } from './icons.tsx';
import { markRefused, markRunning } from './RunBox.tsx';
import { onTerminal, request, send, toast, useStore } from './store.ts';
import { taskName } from './status.ts';
import { copyOnSelect, writeClipboard } from './termCopy.ts';
import { isTurn, pathTo } from './tree.ts';
import { useResolvedTheme, useTheme } from './theme.ts';

// A real terminal at the bottom of the board, in the folder of the branch you're on.
// Terminals keep running when the panel is closed; reopening shows what was on screen.

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// A full 16-colour palette, tuned per theme, so programs' colours read well and never fall back to xterm's defaults.
function themeFor(dark: boolean) {
  const base = {
    background: css('--bg-2') || (dark ? '#0e0f14' : '#fafafa'),
    foreground: css('--text') || (dark ? '#ecedf2' : '#14151b'),
    cursor: css('--accent') || '#8b9cff',
    cursorAccent: css('--bg-2'),
    selectionBackground: css('--term-selection') || (dark ? 'rgba(139,156,255,0.3)' : 'rgba(80,90,200,0.2)'),
  };
  return dark
    ? { ...base, black: '#24252e', red: '#f87171', green: '#4ade80', yellow: '#fbbf24', blue: '#7aa2f7', magenta: '#c792ea', cyan: '#5ccfe6', white: '#d4d4d8',
        brightBlack: '#71717a', brightRed: '#fca5a5', brightGreen: '#86efac', brightYellow: '#fde68a', brightBlue: '#a5b4fc', brightMagenta: '#e4b5ff', brightCyan: '#a5f3fc', brightWhite: '#fafafa' }
    : { ...base, black: '#27272a', red: '#dc2626', green: '#15803d', yellow: '#a16207', blue: '#2563eb', magenta: '#9333ea', cyan: '#0e7490', white: '#52525b',
        brightBlack: '#71717a', brightRed: '#ef4444', brightGreen: '#16a34a', brightYellow: '#ca8a04', brightBlue: '#3b82f6', brightMagenta: '#a855f7', brightCyan: '#0891b2', brightWhite: '#18181b' };
}

/**
 * Each command as its own block. The shell marks prompt (A), command start (C) and done (D;exit)
 * with OSC 133. We draw a line above every prompt after the first, and a bar beside each command:
 * accent while it runs, green when it worked, red with the exit code when it failed.
 */
function commandBlocks(t: XTerm) {
  // The newest command's output: from here, to there (or to the cursor while it runs).
  let out: { from: IMarker; to?: IMarker } | null = null;
  type Block = { prompt: IMarker; ran: boolean; bar?: IDecoration };
  let cur: Block | null = null;
  let seen = 0;
  const line = () => t.buffer.active.baseY + t.buffer.active.cursorY;
  const bar = (b: Block, rows: number, kind: string) =>
    t.registerDecoration({ marker: b.prompt, width: 1, height: Math.max(1, rows), layer: 'top' })?.onRender((el) => {
      el.className = `xterm-decoration tb-bar ${kind}`;
    });
  const decorate = (marker: IMarker, opts: Partial<IDecorationOptions>, cls: string, text?: string) => {
    const d = t.registerDecoration({ marker, ...opts });
    d?.onRender((el) => {
      el.classList.add(cls);
      if (text && el.textContent !== text) el.textContent = text;
      // xterm places it by the left edge; labels sit at the right edge of the line instead.
      if (opts.anchor === 'right') (el.style.left = 'auto'), (el.style.right = '14px');
    });
    return d;
  };
  const handler = t.parser.registerOscHandler(133, (data) => {
    if (t.buffer.active.type === 'alternate') return true;
    const [kind, arg] = data.split(';');
    if (kind === 'A') {
      const prompt = t.registerMarker(0);
      if (seen++ > 0) decorate(prompt, { width: t.cols, height: 1, layer: 'bottom' }, 'tb-sep');
      cur = { prompt, ran: false };
    } else if (kind === 'C' && cur) {
      cur.ran = true;
      out = { from: t.registerMarker(0) };
      const b = cur;
      const d = t.registerDecoration({ marker: b.prompt, width: 1, height: Math.max(1, line() - b.prompt.line + 1), layer: 'top' });
      // It grows with the output.
      d?.onRender((el) => {
        el.className = 'xterm-decoration tb-bar run';
        const cell = (t.element?.querySelector('.xterm-screen')?.clientHeight ?? 0) / t.rows;
        if (cell) el.style.height = `${Math.max(1, line() - b.prompt.line + 1) * cell}px`;
      });
      b.bar = d;
    } else if (kind === 'D' && cur?.ran) {
      const b = cur;
      cur = null;
      b.bar?.dispose();
      if (out) out.to = t.registerMarker(0);
      const code = Number(arg ?? 0) || 0;
      bar(b, line() - b.prompt.line, code === 0 ? 'ok' : 'fail');
      if (code !== 0) decorate(b.prompt, { anchor: 'right', width: 9, height: 1, layer: 'top' }, 'tb-exit', `exit ${code}`);
    }
    return true;
  });
  /** What the newest command printed, as plain text. */
  const output = () => {
    if (!out || out.from.line < 0) return '';
    const b = t.buffer.normal;
    const end = out.to && out.to.line >= 0 ? out.to.line : b.baseY + b.cursorY + 1;
    let text = '';
    for (let y = out.from.line; y < end; y++) {
      const l = b.getLine(y);
      if (l) text += `${y > out.from.line && !l.isWrapped ? '\n' : ''}${l.translateToString(!b.getLine(y + 1)?.isWrapped)}`;
    }
    return text.trimEnd();
  };
  return { output, dispose: () => handler.dispose() };
}

const openLink = (url: string) => /^https?:\/\//i.test(url) && window.open(url, '_blank', 'noopener');
const URL_RE = /https?:\/\/[^\s"'<>`|\\^{}]+/g;
const tidyUrl = (u: string) => u.replace(/[.,;:!?)\]]+$/, '');
/** Web addresses in the output open on a click, also when they wrap onto the next line. */
function links(t: XTerm) {
  return t.registerLinkProvider({
    provideLinks(y, done) {
      const b = t.buffer.active;
      let top = y - 1;
      while (top > 0 && b.getLine(top)?.isWrapped) top--;
      let text = '';
      for (let i = top; i === top || b.getLine(i)?.isWrapped; i++) text += (b.getLine(i)?.translateToString() ?? '').padEnd(t.cols);
      const at = (n: number) => ({ x: (n % t.cols) + 1, y: top + Math.floor(n / t.cols) + 1 });
      done(
        [...text.matchAll(URL_RE)].map((m) => {
          const url = tidyUrl(m[0]);
          return { text: url, range: { start: at(m.index), end: at(m.index + url.length - 1) }, activate: () => void openLink(url) };
        }),
      );
    },
  });
}

/** The address of a server this command started, from what it printed. */
const localUrl = (text: string) => {
  const m = text.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d+[^\s"'<>`|\\^{}]*/);
  return m ? tidyUrl(m[0]).replace(/\/\/(?:0\.0\.0\.0|\[::1?\])/, '//localhost') : undefined;
};

/** What the panel's buttons can ask of a terminal on screen. */
type TermHandle = { output: () => string; clear: () => void; focus: () => void };
const handles = new Map<string, TermHandle>();

export function TermView({ info, active, side, onUrl }: { info: TerminalInfo; active: boolean; side?: 'l' | 'r'; onUrl?: (url?: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const theme = useResolvedTheme();
  const skin = useTheme();
  const tellUrl = useRef(onUrl);
  tellUrl.current = onUrl;

  useEffect(() => {
    const t = new XTerm({
      fontFamily: css('--mono') || 'Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      linkHandler: { activate: (_e, url) => void openLink(url) },
      theme: themeFor(theme === 'dark'),
      minimumContrastRatio: theme === 'dark' ? 1 : 4.5,
    });
    const blocks = commandBlocks(t);
    const web = links(t);
    handles.set(info.id, { output: blocks.output, clear: () => t.clear(), focus: () => t.focus() });
    // Look for a server's address a moment after it prints something.
    let look: ReturnType<typeof setTimeout> | undefined;
    const printed = t.onWriteParsed(() => {
      clearTimeout(look);
      look = setTimeout(() => tellUrl.current?.(localUrl(blocks.output())), 250);
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    term.current = t;
    fit.current = f;
    // Show what was on screen, then stream what comes next.
    request<TerminalInfo & { buffer: string }>({ type: 'termAttach', id: info.id }).then(
      (r) => t.write(r.buffer),
      () => {},
    );
    const off = onTerminal((m) => {
      if (m.type === 'termData' && m.id === info.id) t.write(m.data);
      if (m.type === 'termExit' && m.id === info.id) t.write(`\r\n\x1b[2m[process exited with code ${m.code}]\x1b[0m\r\n`);
    });
    const input = t.onData((data) => send({ type: 'termInput', id: info.id, data }));
    const resize = t.onResize(({ cols, rows }) => send({ type: 'termResize', id: info.id, cols, rows }));
    // Copy on select: when a mouse selection ends, it goes on the clipboard.
    const el = host.current!;
    const copySel = () =>
      setTimeout(() => {
        const text = t.getSelection();
        if (!copyOnSelect() || !t.hasSelection() || !text.trim()) return;
        void writeClipboard(text).then((ok) => {
          if (!ok) return toast('Could not copy', 'error');
          const lines = text.split('\n').length;
          const first = text.trim().split('\n')[0];
          toast(lines > 1 ? `Copied ${lines} lines` : `Copied “${first.length > 40 ? first.slice(0, 40) + '…' : first}”`);
        });
        t.focus();
      });
    el.addEventListener('mouseup', copySel);
    const ro = new ResizeObserver(() => {
      if (!host.current?.offsetParent) return;
      try {
        f.fit();
      } catch {}
    });
    ro.observe(host.current!);
    return () => {
      off();
      el.removeEventListener('mouseup', copySel);
      blocks.dispose();
      web.dispose();
      printed.dispose();
      clearTimeout(look);
      handles.delete(info.id);
      input.dispose();
      resize.dispose();
      ro.disconnect();
      t.dispose();
    };
  }, [info.id]);

  useEffect(() => {
    if (!term.current) return;
    term.current.options.theme = themeFor(theme === 'dark');
    term.current.options.minimumContrastRatio = theme === 'dark' ? 1 : 4.5;
  }, [theme, skin]);

  useEffect(() => {
    if (!active) return;
    setTimeout(() => {
      try {
        fit.current?.fit();
      } catch {}
      term.current?.focus();
    }, 30);
  }, [active]);

  return <div className={`term-view ${active ? 'on' : ''} ${side ?? ''}`} ref={host} />;
}

/** A new shell needs its prompt fully drawn before it takes typing, or the first letters get lost.
 * Resolves once it has printed something and then gone quiet. */
function whenReady(id: string) {
  return new Promise<void>((res) => {
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const done = () => (off(), clearTimeout(quiet), clearTimeout(cap), res());
    const off = onTerminal((m) => {
      if (m.type !== 'termData' || m.id !== id) return;
      clearTimeout(quiet);
      quiet = setTimeout(done, 450);
    });
    const cap = setTimeout(done, 5000);
  });
}

/** The end of a path, which is the part that tells you where you are. */
const shortPath = (cwd: string, home?: string) => {
  const p = home && cwd.startsWith(home) ? `~${cwd.slice(home.length)}` : cwd;
  const parts = p.split('/');
  return parts.length > 4 ? `…/${parts.slice(-2).join('/')}` : p;
};
const isBusy = (t: TerminalInfo) => t.exited === undefined && (!!t.busy || !!t.running);
/** Failed on its own. Stopping it yourself (Ctrl+C) isn't a failure. */
const failed = (code?: number) => !!code && ![130, 141, 143].includes(code);

/** Running long enough to say so: a quick `ls` shouldn't make its tab change name and back. */
function useBusy() {
  const since = useRef(new Map<string, { at: number; n?: number }>());
  const [, again] = useState(0);
  return (t: TerminalInfo) => {
    if (!isBusy(t)) return since.current.delete(t.id), false;
    const was = since.current.get(t.id);
    if (!was || was.n !== t.finished) {
      since.current.set(t.id, { at: Date.now(), n: t.finished });
      setTimeout(() => again((x) => x + 1), 620);
      return false;
    }
    return Date.now() - was.at > 600;
  };
}

export function TerminalPanel({ board, branchId, openFor, onClose, docked = false }: { board: Board; branchId?: string; openFor?: { branchId: string; n: number; type?: string; tag?: string; run?: string; runId?: string; show?: string } | null; onClose: () => void; /** Part of the layout, not floating over it. */ docked?: boolean }) {
  const { connected, branches, nodes, home } = useStore();
  const shownBusy = useBusy();
  const panel = useRef<HTMLDivElement>(null);
  // Docked extra: fill the window.
  const [max, setMax] = useState(false);
  const [list, setList] = useState<TerminalInfo[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [height, setHeight] = useState(() => {
    try {
      return Number(localStorage.getItem('forkspace:term-h')) || 280;
    } catch {
      return 280;
    }
  });
  const opened = useRef(false);
  const [menu, setMenu] = useState<{ x: number; y: number; right?: boolean; items: MenuItem[] } | null>(null);
  const [urls, setUrls] = useState<Record<string, string | undefined>>({});

  const load = () =>
    request<TerminalInfo[]>({ type: 'termList', boardId: board.id }).then(
      (l) => {
        setError('');
        setList(l);
        setActive((a) => (a && l.some((t) => t.id === a) ? a : (l[l.length - 1]?.id ?? null)));
        return l;
      },
      (e: Error) => {
        setError(e.message);
        return [] as TerminalInfo[];
      },
    );

  // A new terminal opens in the project's main folder; a card's "Terminal here" opens in its own.
  const open = async (inBranch?: string, tag?: string) => {
    try {
      const t = await request<TerminalInfo>({ type: 'termOpen', boardId: board.id, branchId: inBranch, cols: 100, rows: 24, tag });
      const ready = whenReady(t.id);
      setList((l) => [...l.filter((x) => x.id !== t.id), t]);
      setActive(t.id);
      await ready;
      return t;
    } catch (e: any) {
      setError(e.message);
    }
  };
  // Put a command at the prompt without running it (no Enter): you read it, then press Enter.
  const typeInto = (id: string, text: string, wait: number) => setTimeout(() => send({ type: 'termInput', id, data: text.replace(/\r?\n/g, ' \\\r') }), wait);
  // Run: in the task's own shell (found by its tag), so a `cd` from one Run carries to the next.
  // If that shell is busy (a dev server, a watcher), the command runs in another shell for the
  // same task instead of being turned away; the tabs read "Task 1", "Task 2".
  const runIn = async (branchId: string, tag: string, cmd: string, ident = cmd) => {
    const l = await load();
    const mine = l.filter((x) => x.tag === tag && x.exited === undefined);
    let t: TerminalInfo | undefined = mine.filter((x) => !x.running).at(-1);
    if (!t && mine.length) {
      const busy = mine.at(-1)!;
      t = await open(branchId, tag);
      if (t) toast(`${busy.running ?? 'Something'} is still running, so this runs in a new terminal beside it.`);
    }
    if (t) setActive(t.id);
    if (!t) t = await open(branchId, tag);
    if (!t) return markRefused(tag, ident);
    // The Mac types it in and logs it, so the phone and other windows see it run too.
    request<RunEntry>({ type: 'runIn', id: t.id, cmd, rootId: tag.slice(4), ident })
      .then((e) => markRunning(e.id))
      .catch(() => markRefused(tag, ident));
  };
  // Fresh: close this shell and start a new one in the same folder, keeping its place (and tag).
  const fresh = async (t: TerminalInfo) => {
    send({ type: 'termClose', id: t.id });
    setList((l) => l.filter((x) => x.id !== t.id));
    await open(t.branchId, t.tag);
  };

  // First open on a board: start a terminal if there isn't one yet (unless a card asked for its own).
  const handled = useRef(0);
  useEffect(() => {
    if (!connected) return;
    opened.current = false;
    load().then((l) => {
      if (!l.length && !opened.current && !error && !(openFor && openFor.n !== handled.current)) {
        opened.current = true;
        open();
      }
    });
  }, [board.id, connected]);

  // A card asked for a terminal in its folder: switch to one already there, or open one.
  useEffect(() => {
    if (!openFor || openFor.n === handled.current || !connected) return;
    handled.current = openFor.n;
    opened.current = true;
    if (openFor.run && openFor.tag) return void runIn(openFor.branchId, openFor.tag, openFor.run, openFor.runId);
    if (openFor.show) return void load().then(() => setActive(openFor.show!));
    const mine = list.filter((t) => t.branchId === openFor.branchId && t.exited === undefined);
    const type = openFor.type;
    if (mine.length) {
      const id = mine[mine.length - 1].id;
      setActive(id);
      if (type) typeInto(id, type, 150);
    } else
      open(openFor.branchId).then((t) => {
        if (t && type) typeInto(t.id, type, 0);
      });
  }, [openFor?.n, connected]);

  useEffect(() => onTerminal((m) => m.type === 'termList' && m.boardId === board.id && void load()), [board.id]);
  // Clicking a card while the terminal is open: if that card's folder already has a terminal,
  // show it. New ones only open when you ask (+ for the main folder, "Terminal here" on a card).
  const lastBranch = useRef(branchId);
  useEffect(() => {
    if (!branchId || branchId === lastBranch.current) return;
    lastBranch.current = branchId;
    const mine = list.filter((t) => t.branchId === branchId && t.exited === undefined);
    if (mine.length) setActive(mine[mine.length - 1].id);
  }, [branchId]);

  // The tab you're on is always in view.
  const tabsBox = useRef<HTMLDivElement>(null);
  const activeNow = list.find((t) => t.id === active);
  useEffect(() => {
    const t = setTimeout(() => tabsBox.current?.querySelector('.term-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 50);
    return () => clearTimeout(t);
  }, [active, list.length, activeNow?.finished, activeNow?.busy]);

  const close = (id: string) => {
    const t = list.find((x) => x.id === id);
    if (t && isBusy(t) && !confirm(`${t.cmd || t.running || 'A command'} is still running. Stop it and close this terminal?`)) return;
    send({ type: 'termClose', id });
    setList((l) => l.filter((t) => t.id !== id));
    if (active === id) setActive(list.filter((t) => t.id !== id).at(-1)?.id ?? null);
  };

  const drag = (e: React.PointerEvent) => {
    // Don't select text across the app while dragging.
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const move = (ev: PointerEvent) => setHeight(Math.max(140, Math.min(innerHeight - 160, startH + (startY - ev.clientY))));
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      setHeight((h) => {
        try {
          localStorage.setItem('forkspace:term-h', String(h));
        } catch {}
        return h;
      });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };

  // A tab is named after its place: the project folder, or the thread a card's own copy belongs to.
  // A task's Run shell is named after the task.
  const folder = board.cwd.replace(/\/+$/, '').split('/').pop() || 'Project';
  const place = (t: TerminalInfo) => {
    const task = t.tag?.startsWith('run:') ? (nodes[t.tag.slice(4)] as any) : undefined;
    if (task) {
      const name = taskName(task);
      return name.length > 26 ? `${name.slice(0, 25)}…` : name;
    }
    const b = t.branchId ? branches[t.branchId] : undefined;
    if (!b?.worktree) return folder;
    const first = Object.values(nodes)
      .filter(isTurn)
      .filter((n) => n.branchId === b.id)
      .sort((x, y) => x.createdAt - y.createdAt)[0];
    const root = first ? pathTo(nodes, first.id)[0] : undefined;
    const name = (root?.title || root?.prompt || b.gitBranch?.replace('forkspace/', '') || 'Card').replace(/\s+/g, ' ').trim();
    return name.length > 26 ? `${name.slice(0, 25)}…` : name;
  };
  // Same place twice: number them so the tabs can be told apart.
  const label = (t: TerminalInfo) => {
    const same = list.filter((x) => place(x) === place(t));
    return same.length > 1 ? `${place(t)} ${same.indexOf(t) + 1}` : place(t);
  };

  const current = list.find((t) => t.id === active);
  const here = current && handles.get(current.id);
  const state = (t: TerminalInfo) => (t.exited !== undefined ? 'ended' : shownBusy(t) ? 'run' : t.finished && failed(t.lastExit) ? 'fail' : 'idle');
  const now = current ? state(current) : 'idle';
  const url = current && now === 'run' ? urls[current.id] : undefined;
  // Elsewhere than the project folder: say whose folder it is.
  const away = (t: TerminalInfo) => (place(t) === folder ? '' : place(t));

  const type = (id: string, cmd: string) => {
    send({ type: 'termInput', id, data: cmd.includes('\n') ? `\x1b[200~${cmd}\x1b[201~\r` : `${cmd}\r` });
    handles.get(id)?.focus();
  };
  const under = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.left, y: r.bottom + 4 };
  };
  /** The project's own scripts. One runs in the terminal you're in, or a new one when that's busy. */
  const runMenu = async (e: React.MouseEvent) => {
    const at = under(e);
    const branch = current?.branchId;
    const scripts = await request<{ name: string; cmd: string }[]>({ type: 'scripts', boardId: board.id, branchId: branch }).catch(() => []);
    const go = async (cmd: string) => {
      const t = current && current.exited === undefined && !isBusy(current) ? current : await open(branch, current?.tag);
      if (t) type(t.id, cmd);
    };
    setMenu({ ...at, items: scripts.length ? scripts.map((x) => ({ label: x.name, icon: 'play', hint: x.cmd, onClick: () => void go(x.cmd) })) : [{ label: 'No scripts in package.json here', disabled: true, onClick: () => {} }] });
  };
  /** New: in the project folder. When the agent on screen has its own copy of the code, you choose. */
  const newMenu = (e: React.MouseEvent) => {
    const own = branchId ? branches[branchId] : undefined;
    if (!own?.worktree) return void open();
    setMenu({
      ...under(e),
      items: [
        { label: `In ${folder}`, icon: 'folder', hint: 'project folder', onClick: () => void open() },
        { label: `In ${own.prLine ? `pull request #${own.prLine.number}` : 'this agent'}’s copy`, icon: 'branch', hint: own.gitBranch, onClick: () => void open(branchId) },
      ],
    });
  };
  const moreMenu = (e: React.MouseEvent) => {
    if (!current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const t = current;
    const out = here?.output();
    setMenu({
      x: r.right,
      y: r.bottom + 4,
      right: true,
      items: [
        { label: 'Copy last output', icon: 'copy', disabled: !out, onClick: () => void writeClipboard(out ?? '').then((ok) => toast(ok ? 'Copied' : 'Could not copy', ok ? undefined : 'error')) },
        {
          label: 'Clear',
          icon: 'trash',
          hint: 'the screen only',
          onClick: () => {
            send({ type: 'termClear', id: t.id });
            here?.clear();
            // An idle shell draws its prompt again.
            if (!isBusy(t)) send({ type: 'termInput', id: t.id, data: '\x0c' });
            here?.focus();
          },
        },
        'sep',
        { label: 'Restart the shell', icon: 'refresh', hint: 'same folder', confirm: isBusy(t) ? 'Stops what’s running. Click again' : undefined, onClick: () => void fresh(t) },
      ],
    });
  };
  /** Hand the failed command and what it printed to the agent on screen. You send it. */
  const askAgent = (t: TerminalInfo) => {
    setMax(false);
    const out = (handles.get(t.id)?.output() ?? '').split('\n').slice(-60).join('\n').slice(-5000);
    composerInsert(`This command failed in the terminal (exit ${t.lastExit}, in ${t.cwd}):\n\n\`\`\`\`\n$ ${t.cmd}\n${out}\n\`\`\`\`\n\nFind out why and fix it.`, document.querySelector('.px.focused'));
  };

  return (
    <div className={`term-panel ${docked ? 'docked' : ''} ${max ? 'max' : ''}`} ref={panel} style={{ height: max ? undefined : height }}>
      <div className="term-grip" onPointerDown={drag} title="Drag to resize" />
      {menu && <ContextMenu x={menu.x} y={menu.y} right={menu.right} items={menu.items} onClose={() => setMenu(null)} />}
      <div className="term-bar">
        <div className="term-tabs" ref={tabsBox} role="tablist" aria-label="Terminals">
          {list.map((t) => {
            const st = state(t);
            const named = (st === 'run' || st === 'fail') && (t.cmd || t.running);
            return (
              <div
                key={t.id}
                className={`term-tab ${t.id === active ? 'on' : ''} ${st}`}
                onClick={() => setActive(t.id)}
                onAuxClick={(e) => e.button === 1 && close(t.id)}
                title={`${t.cwd}${t.cmd ? `\n${st === 'run' ? 'Running' : st === 'fail' ? `Failed (exit ${t.lastExit})` : 'Last'}: ${t.cmd}` : ''}`}
              >
                <button className="term-tab-go" role="tab" aria-selected={t.id === active}>
                  <i className="term-dot" aria-label={{ run: 'Running', fail: 'Failed', ended: 'Ended', idle: 'Idle' }[st]} />
                  <span className={named ? 'mono' : ''}>{named || label(t)}</span>
                  {named && away(t) && <em>{away(t)}</em>}
                  {st === 'ended' && <em>ended</em>}
                </button>
                <button
                  className="term-tab-x"
                  aria-label="Close terminal"
                  title="Close terminal"
                  onClick={(e) => {
                    e.stopPropagation();
                    close(t.id);
                  }}
                >
                  <Icon name="x" size={11} />
                </button>
              </div>
            );
          })}
        </div>
        <button className="term-new" onClick={newMenu} title="New terminal" aria-label="New terminal">
          <Icon name="plus" size={13} />
        </button>
        <button className="term-act quiet" onClick={runMenu} title="Run one of the project's scripts">
          <Icon name="play" size={11} /> <span className="term-lbl">Run</span> <Icon name="chevronDown" size={10} />
        </button>
        <span className="spacer" />
        {/* What you'd want next, for the terminal on screen. */}
        {current && now === 'run' && (
          <>
            {url && (
              <button className="term-act" onClick={() => openLink(url)} title={`Open ${url} in the browser`}>
                <Icon name="globe" size={12} /> Open {url.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}
              </button>
            )}
            <button className="term-act" onClick={() => (send({ type: 'termInput', id: current.id, data: '\x03' }), here?.focus())} title="Stop it (Ctrl+C)">
              <Icon name="stop" size={12} /> <span className="term-lbl">Stop</span>
            </button>
          </>
        )}
        {current && now === 'fail' && current.cmd && (
          <>
            <button className="term-act" onClick={() => type(current.id, current.cmd!)} title={current.cmd}>
              <Icon name="refresh" size={12} /> <span className="term-lbl">Run again</span>
            </button>
            <button className="term-act warn" onClick={() => askAgent(current)} title="Puts the command and its error in the agent's message box. You send it">
              <Icon name="chat" size={12} /> Ask the agent to fix it
            </button>
          </>
        )}
        {current && now === 'ended' && (
          <button className="term-act" onClick={() => void fresh(current)} title="A new shell in the same folder">
            <Icon name="refresh" size={12} /> Start again
          </button>
        )}
        {current && now === 'idle' && (
          <span className="term-cwd ellipsis" title={current.cwd}>
            {shortPath(current.cwd, home)}
          </span>
        )}
        <span className="term-rule" />
        {current && (
          <button className="icon-btn sm" onClick={moreMenu} title="More: copy output, clear, restart" aria-label="More">
            <Icon name="more" size={14} />
          </button>
        )}
        {docked && (
          <button className={`icon-btn sm ${max ? 'on' : ''}`} onClick={() => setMax(!max)} title={max ? 'Back to its size' : 'Fill the window'} aria-label="Fill the window" aria-pressed={max}>
            <Icon name={max ? 'shrink' : 'expand'} size={13} />
          </button>
        )}
        <button className="icon-btn sm" onClick={onClose} title="Hide (Ctrl+`). Terminals keep running" aria-label="Hide terminal">
          <Icon name="chevronDown" size={15} />
        </button>
      </div>
      <div className="term-body">
        {error ? (
          <div className="term-empty">{error}</div>
        ) : !list.length ? (
          <div className="term-empty">
            <button className="btn sm" onClick={() => open()}>
              <Icon name="terminal" size={13} /> New terminal
            </button>
          </div>
        ) : (
          list.map((t) => <TermView key={t.id} info={t} active={t.id === active} onUrl={(u) => setUrls((x) => (x[t.id] === u ? x : { ...x, [t.id]: u }))} />)
        )}
      </div>
    </div>
  );
}
