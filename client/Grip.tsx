import { useEffect, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

// Every edge you can drag. Sizes live in CSS variables (--sz-name) on the page, so a drag only moves
// the layout: nothing redraws while you pull. They are remembered on this computer.

const KEY = 'forkspace:sizes';
const read = (): Record<string, string> => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};
/** Only a plain length or share goes into the page's style. */
const VALID = /^\d+(\.\d+)?(px|fr)$/;
const sizes = Object.fromEntries(Object.entries(read()).filter(([k, v]) => /^[\w-]+$/.test(k) && typeof v === 'string' && VALID.test(v)));
const show = (name: string, v: string | null) => (v ? document.documentElement.style.setProperty(`--sz-${name}`, v) : document.documentElement.style.removeProperty(`--sz-${name}`));
/** The sizes you picked, before the first paint. */
export const applySizes = () => Object.entries(sizes).forEach(([k, v]) => show(k, v));
const save = (next: Record<string, string | null>) => {
  for (const [k, v] of Object.entries(next)) {
    show(k, v);
    v ? (sizes[k] = v) : delete sizes[k];
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(sizes));
  } catch {}
};

export interface Drag {
  /** The size now, and how far it may go. */
  at: number;
  min: number;
  max: number;
  /** Show a size. Called at most once a frame. */
  to: (px: number) => void;
  /** Let go: remember it. */
  done: (px: number) => void;
}

/** A thin edge to drag. `dir` is 1 when dragging right or down makes the part bigger. */
export function Grip({ axis = 'x', dir = 1, label, className = '', style, start, reset }: { axis?: 'x' | 'y'; dir?: 1 | -1; label: string; className?: string; style?: CSSProperties; start: (grip: HTMLElement) => Drag | null; reset: () => void }) {
  const fit = (d: Drag, px: number) => Math.round(Math.max(d.min, Math.min(Math.max(d.min, d.max), px)));
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    // Keeps the cursor in the box you're typing in, and no text gets selected on the way.
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    const d = start(el);
    if (!d) return;
    const from = axis === 'x' ? e.clientX : e.clientY;
    let px = d.at;
    let moved = false;
    let frame = 0;
    el.setPointerCapture(e.pointerId);
    el.classList.add('on');
    document.documentElement.classList.add('sizing', `sizing-${axis}`);
    const move = (ev: globalThis.PointerEvent) => {
      const by = ((axis === 'x' ? ev.clientX : ev.clientY) - from) * dir;
      if (!moved && Math.abs(by) < 3) return;
      moved = true;
      px = fit(d, d.at + by);
      frame ||= requestAnimationFrame(() => ((frame = 0), d.to(px)));
    };
    const up = () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('lostpointercapture', up);
      el.classList.remove('on');
      document.documentElement.classList.remove('sizing', 'sizing-x', 'sizing-y');
      if (moved) d.done(px);
    };
    el.addEventListener('pointermove', move);
    // Fires on letting go, and also if the window loses the mouse half way.
    el.addEventListener('lostpointercapture', up);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowRight: axis === 'x' ? 1 : 0, ArrowLeft: axis === 'x' ? -1 : 0, ArrowDown: axis === 'y' ? 1 : 0, ArrowUp: axis === 'y' ? -1 : 0 }[e.key];
    if (e.key !== 'Enter' && !by) return;
    e.preventDefault();
    e.stopPropagation();
    if (!by) return reset();
    const d = start(e.currentTarget);
    d?.done(fit(d, d.at + by * dir * (e.shiftKey ? 64 : 16)));
  };
  return (
    <div
      className={`grip grip-${axis} ${className}`}
      style={style}
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      tabIndex={0}
      title="Drag to resize. Double-click to reset"
      onPointerDown={down}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => (e.stopPropagation(), reset())}
      onKeyDown={key}
    />
  );
}

/** The edge of one part with a size of its own: the sidebar, the side panel, a file list. */
export function SizeGrip({ name, of, min, max, ...rest }: { name: string; /** The part it sizes, from the handle. */ of: (grip: HTMLElement) => Element | null | undefined; min: number; max: (part: HTMLElement) => number; axis?: 'x' | 'y'; dir?: 1 | -1; label: string; className?: string; style?: CSSProperties }) {
  return (
    <Grip
      {...rest}
      start={(g) => {
        const el = of(g) as HTMLElement | null;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { at: rest.axis === 'y' ? r.height : r.width, min, max: max(el), to: (px) => show(name, `${px}px`), done: (px) => save({ [name]: `${px}px` }) };
      }}
      reset={() => save({ [name]: null })}
    />
  );
}

/** Chats side by side share the width. Each arrangement keeps its own shares. */
export const colVar = (key: string, i: number) => `col-${key}-${i}`;
export const columns = (key: string, n: number) => Array.from({ length: n }, (_, i) => `minmax(0, var(--sz-${colVar(key, i)}, 1fr))`).join(' ');

/** The edges between the columns of a grid, laid over it. */
export function ColumnGrips({ id, n }: { id: string; n: number }) {
  return Array.from({ length: n - 1 }, (_, i) => (
    <Grip
      key={`grip:${i}`}
      className="grip-col"
      style={{ gridColumn: i + 2, gridRow: 1 }}
      label={`Width of chats ${i + 1} and ${i + 2}`}
      start={(g) => {
        const grid = g.parentElement!;
        const w = getComputedStyle(grid).gridTemplateColumns.split(' ').map(parseFloat);
        if (w.length < n) return null;
        const both = w[i] + w[i + 1];
        const min = Math.min(220, both * 0.45);
        // Every column's share, so the ones you don't touch keep their width.
        const all = (px: number) => Object.fromEntries(w.slice(0, n).map((x, j) => [colVar(id, j), `${(j === i ? px : j === i + 1 ? both - px : x).toFixed(1)}fr`]));
        return { at: w[i], min, max: both - min, to: (px) => Object.entries(all(px)).forEach(([k, v]) => show(k, v)), done: (px) => save(all(px)) };
      }}
      reset={() => save(Object.fromEntries(Array.from({ length: n }, (_, j) => [colVar(id, j), null])))}
    />
  ));
}

/** A size changed in another window: follow it. */
export function useSizesFromOtherWindows() {
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      const next = read();
      for (const k of Object.keys(sizes)) if (!next[k]) (delete sizes[k], show(k, null));
      for (const [k, v] of Object.entries(next)) if (/^[\w-]+$/.test(k) && VALID.test(String(v))) show(k, (sizes[k] = v));
    };
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  }, []);
}
