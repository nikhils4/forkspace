import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { ProjectMark, boardHue } from './marks.tsx';
import { prLabel, prNeeds } from './PrBar.tsx';
import { STATE_LABEL, prsIn, useAgentRows, type AgentRow, type AgentState } from './Sidebar.tsx';
import { useStore } from './store.ts';
import { ChatLog } from './Pane.tsx';
import { useTick } from './ui.tsx';
import { tipFrom } from './Workspace.tsx';

// Constellation: every open agent at once, as cards across the whole screen over a moving field of
// dots, small enough that the screen fills with them, like a control room. A card's edge says where
// it stands: amber that breathes when it needs you, light running round it while it works, green once
// it's done. Cards only show; nothing on them can be pressed. Click one and it grows into its chat, in
// a window on top, where you answer and act; close the window and you're back here. Esc leaves.

/** Anything open on top takes Esc first. */
const ON_TOP = '.prw-back, .sheet-bg, .note-sheet-bg, .chm-back, .ctx, .palette-bg, .pal-bg';

/** A number from 0 to 1 that stays the same for an id, so a card keeps its shape and its drift. */
const seed = (id: string, salt = 0) => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

/** A bento grid: a card's size by where it stands, in cells of one column by one row (half a small
 * card). What needs you is the biggest; work in progress is wide, so more of its log shows; the rest
 * are small. The grid packs the gaps, so the screen stays full. */
const spanOf = (t: AgentRow) =>
  t.state === 'needs' || t.state === 'failed' ? { c: 2, r: 3 } : t.state === 'working' ? (seed(t.root.id, 5) < 0.5 ? { c: 2, r: 2 } : { c: 1, r: 3 }) : { c: 1, r: 2 };

const since = (at: number) => {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d`;
};

export function Constellation({ onOpen, onExit }: { onOpen: (tip: TurnNode, prUrl?: string) => void; onExit: () => void }) {
  useTick(1000);
  const { nodes, boards, branches } = useStore();
  const rows = useAgentRows();
  const shown = rows.filter((t) => t.state !== 'idle' || rows.length <= 40).slice(0, 60);
  const few = shown.length <= 4;
  // The card you clicked, growing from where it sat to where its chat window will be.
  const [grow, setGrow] = useState<{ id: string; from: DOMRect; t: AgentRow } | null>(null);
  const needs = rows.filter((t) => t.state === 'needs' || t.state === 'failed').length;
  const working = rows.filter((t) => t.state === 'working').length;
  const ready = rows.filter((t) => t.state === 'ready' || t.state === 'checks').length;

  // A card whose state just changed flares once, so a change catches your eye.
  const was = useRef(new Map<string, AgentState>());
  const [flare, setFlare] = useState<Record<string, number>>({});
  useEffect(() => {
    const next: Record<string, number> = {};
    for (const t of rows) {
      const before = was.current.get(t.root.id);
      if (before && before !== t.state) next[t.root.id] = Date.now();
      was.current.set(t.root.id, t.state);
    }
    if (Object.keys(next).length) setFlare((f) => ({ ...f, ...next }));
  }, [rows]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector(ON_TOP)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onExit();
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [onExit]);

  // Each state's count, as a colour, for the dots going round in the background.
  const moons = useMemo(() => shown.map((t) => ({ id: t.root.id, state: t.state })), [shown.map((t) => `${t.root.id}:${t.state}`).join()]);

  const open = (t: AgentRow) => {
    const pr = t.prWaits ? prsIn(t).find((p) => prNeeds(p)) : undefined;
    onOpen(tipFrom(nodes, t.root.id), pr?.pr.url);
  };
  const start = (t: AgentRow, el: HTMLElement) => {
    if (grow) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return open(t);
    setGrow({ id: t.root.id, from: el.getBoundingClientRect(), t });
  };
  // Once the window is up over it, the grown card goes.
  useEffect(() => {
    if (!grow) return;
    const k = setTimeout(() => setGrow(null), 900);
    return () => clearTimeout(k);
  }, [grow]);
  const to = () => {
    const w = Math.min(980, innerWidth * 0.94);
    const h = Math.min(900, innerHeight * 0.9);
    return { left: (innerWidth - w) / 2, top: (innerHeight - h) / 2, width: w, height: h };
  };

  return createPortal(
    <div className="sky" role="dialog" aria-modal="true" aria-label="Constellation: every agent at once">
      <Sky moons={moons} />
      <header className="sky-head">
        <div className="sky-brand">
          <span className="sky-logo" aria-hidden>
            <i />
          </span>
          <b>Constellation</b>
        </div>
        <div className="sky-sum">
          {needs > 0 && (
            <span className="sky-chip k-needs">
              <i /> {needs} {needs === 1 ? 'needs' : 'need'} you
            </span>
          )}
          {working > 0 && (
            <span className="sky-chip k-working">
              <i /> {working} working
            </span>
          )}
          {ready > 0 && (
            <span className="sky-chip k-ready">
              <i /> {ready} ready
            </span>
          )}
          {!needs && !working && !ready && <span className="sky-chip">All quiet</span>}
        </div>
        <button className="sky-exit" onClick={onExit} title="Back to the workspace (Esc)">
          Leave <kbd>Esc</kbd>
        </button>
      </header>
      {shown.length ? (
        <div className={`sky-grid ${few ? 'few' : ''}`}>
          <AnimatePresence>
            {shown.map((t, i) => {
              const board = boards.find((b) => b.id === t.root.boardId);
              const tip = tipFrom(nodes, t.root.id);
              const box = spanOf(t);
              const prs = prsIn(t).filter((p) => p.pr.state === 'OPEN' || p.pr.state === 'MERGED');
              const own = branches[t.root.branchId]?.changes;
              const steps = t.branches.reduce((n, b) => n + b.steps, 0);
              const live = t.state === 'working';
              const hue = board ? boardHue(boards, board.id) : 0;
              const d = seed(t.root.id, 3);
              return (
                <motion.div
                  key={t.root.id}
                  layout
                  role="button"
                  tabIndex={0}
                  className={`sky-card st-${t.state} ${box.c > 1 && box.r > 2 ? 'big' : ''} ${box.c > 1 ? 'wide' : ''} ${grow?.id === t.root.id ? 'growing' : ''} ${flare[t.root.id] && Date.now() - flare[t.root.id] < 2400 ? 'flare' : ''}`}
                  style={{ gridColumn: `span ${box.c}`, gridRow: `span ${box.r}`, '--hue': hue, '--drift': `${8 + d * 7}s`, '--delay': `${-d * 9}s`, '--tilt': `${(d - 0.5) * 1.4}deg` } as CSSProperties}
                  initial={{ opacity: 0, scale: 0.55, rotate: (d - 0.5) * 40, y: 60 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0, y: 0, transition: { type: 'spring', stiffness: 200, damping: 22, delay: Math.min(i, 12) * 0.05 } }}
                  exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.1 } }}
                  onClick={(e) => start(t, e.currentTarget)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), start(t, e.currentTarget))}
                  onMouseMove={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    const x = (e.clientX - r.left) / r.width;
                    const y = (e.clientY - r.top) / r.height;
                    e.currentTarget.style.setProperty('--mx', `${x * 100}%`);
                    e.currentTarget.style.setProperty('--my', `${y * 100}%`);
                    e.currentTarget.style.setProperty('--ry', `${(x - 0.5) * 5}deg`);
                    e.currentTarget.style.setProperty('--rx', `${(0.5 - y) * 5}deg`);
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.setProperty('--ry', '0deg');
                    e.currentTarget.style.setProperty('--rx', '0deg');
                  }}
                  title={`${t.title}\nClick to open its chat`}
                >
                  {live && <span className="sky-ring" aria-hidden />}
                  <span className="sky-shine" aria-hidden />
                  <span className="sky-in">
                    <span className="sky-top">
                      {board && <ProjectMark board={board} size={16} />}
                      <span className="sky-proj ellipsis">{board?.home ? 'Home' : board?.name}</span>
                      <span className={`sky-state st-${t.state}`}>
                        {(t.state === 'needs' || t.state === 'failed') && <i className="sky-ping" />}
                        {live && <span className="tx-spin" />}
                        {t.prWaits ? 'PR needs you' : STATE_LABEL[t.state]}
                      </span>
                    </span>
                    <span className="sky-title">{t.title}</span>
                    <span className="sky-log">
                      <ChatLog tipId={tip.id} cwd={branches[tip.branchId]?.cwd} steps={box.r > 2 ? 2 : 1} />
                    </span>
                    <span className="sky-foot">
                      <span title={live ? 'Working for' : 'Last activity'}>
                        <Icon name="clock" size={11} /> {live ? since(tip.createdAt) : `${since(t.at)} ago`}
                      </span>
                      {steps > 0 && (
                        <span>
                          {steps} {steps === 1 ? 'step' : 'steps'}
                        </span>
                      )}
                      {!!own && own.files > 0 && (
                        <span className="sky-diff">
                          <i className="add">+{own.insertions}</i> <i className="del">−{own.deletions}</i>
                        </span>
                      )}
                      {prs.length > 0 && (
                        <span className="sky-prs">
                          {prs.slice(0, 4).map((p) => {
                            const s = prLabel(p.pr, p.line);
                            return <i key={p.pr.url} className={`pr-dot k-${s.kind || 'plain'} ${s.working ? 'busy' : ''}`} title={`#${p.pr.number} ${s.label}`} />;
                          })}
                          PR{prs.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </span>
                  </span>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      ) : (
        <div className="sky-empty">
          <b>No agents out right now</b>
          <span>Start one and it takes its place here.</span>
        </div>
      )}
      {grow && (
        <motion.div
          className={`sky-grow st-${grow.t.state}`}
          aria-hidden
          initial={{ left: grow.from.left, top: grow.from.top, width: grow.from.width, height: grow.from.height, opacity: 1 }}
          animate={{ ...to(), opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 30 }}
          onAnimationComplete={() => open(grow.t)}
        >
          <span className="sky-title">{grow.t.title}</span>
        </motion.div>
      )}
    </div>,
    document.body,
  );
}

// ---- the sky: a field of dots that swells and settles like weather, and rings with a moon per agent ----

const STATE_VAR: Record<AgentState, string> = { needs: '--warn', failed: '--err', ready: '--ok', checks: '--ok', working: '--accent', idle: '--text-3' };

/** Smooth value noise, from a hash of the grid corners. */
function makeNoise() {
  const p = new Float32Array(512);
  for (let i = 0; i < 512; i++) p[i] = Math.random();
  const h = (x: number, y: number) => p[(((x * 73856093) ^ (y * 19349663)) >>> 0) & 511];
  const s = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = s(x - xi);
    const v = s(y - yi);
    const a = h(xi, yi);
    const b = h(xi + 1, yi);
    const c = h(xi, yi + 1);
    const d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

function Sky({ moons }: { moons: { id: string; state: AgentState }[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const moonsRef = useRef(moons);
  moonsRef.current = moons;
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const noise = makeNoise();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let resized = true;
    const css = getComputedStyle(document.documentElement);
    const col = (v: string, fb: string) => css.getPropertyValue(v).trim() || fb;
    const ink1 = col('--accent', '#5ee6ff');
    const ink2 = col('--ready', col('--accent-2', '#7c8cff'));
    const size = () => {
      dpr = Math.min(devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      resized = true;
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    const GAP = 15;
    let raf = 0;
    let last = 0;
    const sky = canvas.closest('.sky');
    const draw = (ms: number) => {
      raf = requestAnimationFrame(draw);
      // A chat window over the sky: the dots hold still under it, and so does the rest (.sky.held in
      // constellation.css). A resize clears the canvas, so one frame is drawn after it even then.
      const held = !!document.querySelector('.prw-back');
      sky?.classList.toggle('held', held);
      if (document.hidden || ms - last < 33 || (!resized && held)) return;
      resized = false;
      last = ms;
      const t = still ? 0 : ms / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // Two screens of dots, a little out of register, like ink printed twice.
      const layer = (ink: string, ox: number, oy: number, sx: number, sy: number, alpha: number) => {
        ctx.fillStyle = ink;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        for (let y = GAP / 2 + oy; y < h + GAP; y += GAP) {
          for (let x = GAP / 2 + ox; x < w + GAP; x += GAP) {
            const n = noise(x * 0.0045 + t * sx, y * 0.0045 + t * sy);
            const m = noise(x * 0.012 - t * 0.05, y * 0.012 + 3);
            const r = Math.max(0, (n * 0.8 + m * 0.35 - 0.48) * GAP * 0.62);
            if (r < 0.35) continue;
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, Math.PI * 2);
          }
        }
        ctx.fill();
      };
      layer(ink1, 0, 0, 0.06, -0.035, 0.34);
      layer(ink2, GAP * 0.42, GAP * 0.3, -0.04, 0.05, 0.22);
      // Rings round the middle, and a moon on them for each agent, coloured by where it stands.
      const cx = w / 2;
      const cy = h * 0.56;
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = ink1;
      ctx.lineWidth = 1;
      const rings = [0.26, 0.4, 0.56];
      for (const k of rings) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, w * k, h * k * 0.55, -0.12, 0, Math.PI * 2);
        ctx.stroke();
      }
      moonsRef.current.forEach((m, i) => {
        const k = rings[i % rings.length];
        const speed = m.state === 'working' ? 0.12 : m.state === 'needs' || m.state === 'failed' ? 0.05 : 0.025;
        const a = seed(m.id, 11) * Math.PI * 2 + t * speed * (i % 2 ? 1 : -1);
        const rx = w * k;
        const ry = h * k * 0.55;
        const x0 = Math.cos(a) * rx;
        const y0 = Math.sin(a) * ry;
        const x = cx + x0 * Math.cos(-0.12) - y0 * Math.sin(-0.12);
        const y = cy + x0 * Math.sin(-0.12) + y0 * Math.cos(-0.12);
        const c = col(STATE_VAR[m.state], ink1);
        const pulse = m.state === 'needs' || m.state === 'failed' ? 1 + 0.5 * Math.sin(t * 3 + i) : 1;
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(x, y, 12 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      if (still) cancelAnimationFrame(raf);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);
  return <canvas ref={ref} className="sky-sky" aria-hidden />;
}
