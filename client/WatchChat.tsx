import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Press, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { Md } from './nodes.tsx';
import { fileOf, say, type ChatItem } from './watch.ts';

// Watch's chat: the conversation with the agent in a card floating over the code, so the editor
// keeps the whole width. What you asked, what it said back, and each thing it did as one small line
// (click a file's line to open it). It follows the newest line unless you've scrolled up to read; the
// message box sits at the bottom. Drag it by its top bar; fold it to a pill with its latest line.
// Where it sits and whether it's folded are kept for next time.

/** Past this many lines, the oldest are left out: Watch is for now, the full chat has the rest. */
const MAX = 300;
const KEY = 'forkspace:watch-chat';
/** Space kept between the card and the edges it's dragged to. */
const EDGE = 8;

const ICON: Record<string, string> = { Read: 'file', Edit: 'code', MultiEdit: 'code', Write: 'code', Bash: 'terminal', Grep: 'search', Glob: 'search' };

/** How far it sits from the right and bottom of the screen below the header; none: where the styles put it. */
type Spot = { r: number; b: number } | null;

function saved(): { folded: boolean; spot: Spot } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    const spot = typeof v.r === 'number' && typeof v.b === 'number' ? { r: v.r, b: v.b } : null;
    return { folded: v.folded === true, spot };
  } catch {
    return { folded: false, spot: null };
  }
}

export function WatchChat({
  items,
  cwd,
  activity,
  playing,
  needsYou,
  wake,
  onOpen,
  children,
}: {
  items: ChatItem[];
  cwd?: string;
  /** What it's doing right now, while it works. */
  activity: string | null;
  /** The action the replay is on. */
  playing: string | null;
  /** It's asking you something: the chat stays open, folded or not, so you see the question. */
  needsYou: boolean;
  /** Each time this goes up, a folded chat opens (you pressed Ask about lines). */
  wake: number;
  onOpen: (path: string) => void;
  /** The question waiting on you, and the message box. */
  children: ReactNode;
}) {
  const [state, setState] = useState(saved);
  const { spot } = state;
  const folded = state.folded && !needsYou;
  useEffect(() => {
    if (wake) setState((v) => ({ ...v, folded: false }));
  }, [wake]);
  // After an Ask, the message box gets the cursor once the opened chat has drawn it.
  const focused = useRef(0);
  useLayoutEffect(() => {
    if (!wake || folded || focused.current === wake) return;
    focused.current = wake;
    card.current?.querySelector<HTMLTextAreaElement>('.wt-say textarea')?.focus();
  }, [wake, folded]);
  // Opened again, it starts at the newest line even if you'd scrolled up before folding it.
  useLayoutEffect(() => {
    if (!folded) stick.current = true;
  }, [folded]);
  const card = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const shown = items.slice(-MAX);
  const last = shown[shown.length - 1];
  const sig = `${shown.length}:${last?.k === 'says' ? last.text.length : ''}:${activity}:${folded}`;
  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [sig]);
  // The list getting shorter (a question for you or a longer message below it, the card resized)
  // keeps its newest line in view too. The list is drawn again each time the chat is opened.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => stick.current && (el.scrollTop = el.scrollHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [folded]);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ folded: state.folded, ...spot }));
    } catch {}
  }, [state]);

  /** Kept inside the screen: a window made smaller since never leaves it out of reach. */
  const clamp = (s: NonNullable<Spot>): NonNullable<Spot> => {
    const el = card.current;
    const area = el?.offsetParent as HTMLElement | null;
    if (!el || !area) return s;
    return {
      r: Math.round(Math.max(EDGE, Math.min(area.clientWidth - el.offsetWidth - EDGE, s.r))),
      b: Math.round(Math.max(EDGE, Math.min(area.clientHeight - el.offsetHeight - EDGE, s.b))),
    };
  };
  useEffect(() => {
    const fit = () => setState((v) => (v.spot ? { ...v, spot: clamp(v.spot) } : v));
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [folded]);

  const drag = (e: Press) => {
    const el = card.current;
    const area = el?.offsetParent as HTMLElement | null;
    if (e.button !== 0 || !el || !area || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const a = area.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY, r: a.right - c.right, b: a.bottom - c.bottom };
    let moved = false;
    const move = (m: PointerEvent) => {
      moved ||= Math.hypot(m.clientX - from.x, m.clientY - from.y) > 3;
      if (moved) setState((v) => ({ ...v, spot: clamp({ r: from.r - (m.clientX - from.x), b: from.b - (m.clientY - from.y) }) }));
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      // A click on the folded pill, not a drag: it opens.
      if (!moved && folded) setState((v) => ({ ...v, folded: false }));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  const fold = (on: boolean) => setState((v) => ({ ...v, folded: on }));
  const place = spot ? { right: spot.r, bottom: spot.b } : undefined;

  if (folded) {
    const lastSaid = [...shown].reverse().find((it) => it.k === 'says');
    const line = activity ?? (lastSaid?.k === 'says' ? lastSaid.text.replace(/\s+/g, ' ').trim() : 'Chat with the agent');
    return (
      <aside className="wc folded" ref={card} style={place} aria-label="Chat with the agent" onPointerDown={drag}>
        <Icon name="chat" size={13} />
        {activity && <span className="tx-spin" />}
        <span className="ellipsis">{line}</span>
        <button className="wc-fold" onClick={() => fold(false)} aria-label="Open the chat" title="Open the chat">
          <Icon name="chevronUp" size={13} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="wc" ref={card} style={place} aria-label="Chat with the agent">
      <div className="wc-head" onPointerDown={drag} title="Drag to move">
        <Icon name="chat" size={12} /> Chat
        <span className="spacer" />
        {/* While it's asking you something the chat stays open, so there's nothing to fold. */}
        {!needsYou && (
          <button className="wc-fold" onClick={() => fold(true)} aria-label="Fold the chat" title="Fold it out of the way">
            <Icon name="chevronDown" size={13} />
          </button>
        )}
      </div>
      <div
        className="wc-list"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {items.length > MAX && <div className="wc-info">Earlier messages are in its chat.</div>}
        {shown.map((it) => {
          if (it.k === 'you')
            return (
              <div key={it.id} className={`wc-you ${it.waiting ? 'waiting' : ''}`}>
                <div className="wc-bubble">{it.text}</div>
                {it.waiting && <span className="wc-wait">Waiting: runs when this step finishes</span>}
              </div>
            );
          if (it.k === 'says')
            return (
              <div key={it.id} className="wc-says">
                <Md text={it.text} partial={it.partial} />
              </div>
            );
          if (it.k === 'info')
            return (
              <div key={it.id} className="wc-info">
                {it.text}
              </div>
            );
          const e = it.act.e;
          const file = fileOf(e, cwd);
          const running = e.result == null && !e.isError;
          const line = (
            <>
              {running ? <span className="tx-spin" /> : <Icon name={ICON[e.name] ?? 'spark'} size={11} />}
              <span className="ellipsis">{say(e, cwd)}</span>
            </>
          );
          const cls = `wc-act ${e.isError ? 'err' : ''} ${playing === it.act.key ? 'on' : ''}`;
          return file ? (
            <button key={it.id} className={cls} onClick={() => onOpen(file)} title={`Open ${file}`}>
              {line}
            </button>
          ) : (
            <div key={it.id} className={cls} title={e.name}>
              {line}
            </div>
          );
        })}
        {activity && (
          <div className="wc-now">
            <span className="tx-spin" /> {activity}
          </div>
        )}
        {!items.length && <div className="wc-info">Its messages and what it does show here.</div>}
      </div>
      <div className="wc-foot">{children}</div>
    </aside>
  );
}
