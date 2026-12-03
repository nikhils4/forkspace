import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm, type IDecoration, type IDecorationOptions, type IMarker } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import type { Board, TerminalInfo } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { markRefused, markRunning, settleTag } from './RunBox.tsx';
import { onTerminal, request, send, toast, useStore } from './store.ts';
import { taskName } from './status.ts';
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
  return t.parser.registerOscHandler(133, (data) => {
    if (t.buffer.active.type === 'alternate') return true;
    const [kind, arg] = data.split(';');
    if (kind === 'A') {
      const prompt = t.registerMarker(0);
      if (seen++ > 0) decorate(prompt, { width: t.cols, height: 1, layer: 'bottom' }, 'tb-sep');
      cur = { prompt, ran: false };
    } else if (kind === 'C' && cur) {
      cur.ran = true;
      const b = cur;
      const d = t.registerDecoration({ marker: b.prompt, width: 1, height: Math.max(1, line() - b.prompt.line + 1), layer: 'top' });
      d?.onRender((el) => (el.className = 'xterm-decoration tb-bar run'));
      b.bar = d;
    } else if (kind === 'D' && cur?.ran) {
      const b = cur;
      cur = null;
      b.bar?.dispose();
      const code = Number(arg ?? 0) || 0;
      bar(b, line() - b.prompt.line, code === 0 ? 'ok' : 'fail');
      if (code !== 0) decorate(b.prompt, { anchor: 'right', width: 9, height: 1, layer: 'top' }, 'tb-exit', `exit ${code}`);
    }
    return true;
  });
}

export function TermView({ info, active, side }: { info: TerminalInfo; active: boolean; side?: 'l' | 'r' }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const theme = useResolvedTheme();
  const skin = useTheme();

  useEffect(() => {
    const t = new XTerm({
      fontFamily: css('--mono') || 'Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      theme: themeFor(theme === 'dark'),
      minimumContrastRatio: theme === 'dark' ? 1 : 4.5,
    });
    const blocks = commandBlocks(t);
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
    const ro = new ResizeObserver(() => {
      if (!host.current?.offsetParent) return;
      try {
        f.fit();
      } catch {}
    });
    ro.observe(host.current!);
    return () => {
      off();
      blocks.dispose();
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

/**
 * The details panel floats over the right side. While it's open the terminal stops at its left
 * edge (the middle space), and takes the full width again once it closes.
 */
function useDrawerCover(drawerOpen: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState(0);
  useEffect(() => {
    if (!drawerOpen) return setCover(0);
    const measure = () => {
      const d = document.querySelector('.drawer') as HTMLElement | null;
      const el = panel.current;
      if (!d || !el) return setCover(0);
      // The container's edges, not ours: our own right edge moves with the margin we set.
      const r = (el.parentElement ?? el).getBoundingClientRect();
      const dr = d.getBoundingClientRect();
      // Only when it floats over us (on a phone it covers the whole screen; beside us it doesn't overlap).
      setCover(dr.left > r.left + 200 && dr.left < r.right ? Math.round(r.right - dr.left + 10) : 0);
    };
    const raf = requestAnimationFrame(measure);
    const settled = setTimeout(measure, 400); // after the panel's slide-in
    const ro = new ResizeObserver(measure);
    const d = document.querySelector('.drawer');
    if (d) ro.observe(d);
    addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(settled);
      ro.disconnect();
      removeEventListener('resize', measure);
    };
  }, [drawerOpen]);
  return { panel, cover };
}

export function TerminalPanel({ board, branchId, openFor, onClose, drawerOpen = false, docked = false }: { board: Board; branchId?: string; openFor?: { branchId: string; n: number; type?: string; tag?: string; run?: string } | null; onClose: () => void; drawerOpen?: boolean; /** Part of the layout (desktop), not floating over it. */ docked?: boolean }) {
  const { connected, branches, nodes } = useStore();
  const { panel, cover } = useDrawerCover(drawerOpen && !docked);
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
  const runIn = async (branchId: string, tag: string, cmd: string) => {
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
    if (!t) return markRefused(tag, cmd);
    // Several lines go in as one paste so zsh takes them as one block; otherwise line by line.
    const multi = cmd.includes('\n');
    send({ type: 'termInput', id: t.id, data: multi && /zsh/.test(t.title) ? `\x1b[200~${cmd}\x1b[201~\r` : `${cmd.replace(/\r?\n/g, '\r')}\r` });

    markRunning(board.id, t.id, tag, cmd);
  };
  // Fresh: close this shell and start a new one in the same folder, keeping its place (and tag).
  const fresh = async (t: TerminalInfo) => {
    send({ type: 'termClose', id: t.id });
    setList((l) => l.filter((x) => x.id !== t.id));
    if (t.tag) settleTag(t.tag);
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
    if (openFor.run && openFor.tag) return void runIn(openFor.branchId, openFor.tag, openFor.run);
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

  const close = (id: string) => {
    send({ type: 'termClose', id });
    setList((l) => l.filter((t) => t.id !== id));
    if (active === id) setActive(list.filter((t) => t.id !== id).at(-1)?.id ?? null);
  };

  const drag = (e: React.PointerEvent) => {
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

  return (
    <div className={`term-panel ${docked ? 'docked' : ''} ${max ? 'max' : ''}`} ref={panel} style={{ height: max ? undefined : height, marginRight: cover || undefined }}>
      <div className="term-grip" onPointerDown={drag} title="Drag to resize" />
      <div className="term-bar">
        <div className="term-tabs">
          {list.map((t) => (
            <div
              key={t.id}
              className={`term-tab ${t.id === active ? 'on' : ''} ${t.exited !== undefined ? 'exited' : ''}`}
              onClick={() => setActive(t.id)}
              title={`${t.cwd}${t.running ? `\nRunning: ${t.running}` : ''}`}
            >
              <span>{label(t)}</span>
              {t.exited !== undefined ? <em>ended</em> : t.running && <em className="term-running">{t.running}</em>}
              <button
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
          ))}
          <button className="term-new" onClick={() => open()} title={`New terminal in ${folder}`} aria-label="New terminal">
            <Icon name="plus" size={13} />
          </button>
        </div>
        <span className="spacer" />
        {current && (
          <button className="icon-btn sm" onClick={() => void fresh(current)} title="Fresh: close this shell and start a new one in the same folder" aria-label="Fresh shell">
            <Icon name="refresh" size={13} />
          </button>
        )}
        {docked && (
          <button className={`icon-btn sm ${max ? 'on' : ''}`} onClick={() => setMax(!max)} title={max ? 'Restore' : 'Fill the window'} aria-label="Maximize" aria-pressed={max}>
            <Icon name={max ? 'chevronDown' : 'chevronUp'} size={15} />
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
          list.map((t) => <TermView key={t.id} info={t} active={t.id === active} />)
        )}
      </div>
    </div>
  );
}
