import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { ProjectMark, boardHue } from './marks.tsx';
import { prLabel, prNeeds } from './PrBar.tsx';
import { STATE_LABEL, prsIn, useAgentRows, type AgentRow, type AgentState } from './Sidebar.tsx';
import { useStore } from './store.ts';
import { currentActivity } from './tree.ts';
import { useTick } from './ui.tsx';
import { tipFrom } from './Workspace.tsx';

// Constellation: every open agent at once, as cards across the whole screen over a moving field of
// dots. A card's size and edge say where it stands: one that needs you is big, with an amber edge
// that breathes; one at work has light running round its edge; one that's done is green. Click a card
// and its chat opens in a window on top; close the window and you're back here. Esc leaves.

/** Anything open on top takes Esc first. */
const ON_TOP = '.prw-back, .sheet-bg, .note-sheet-bg, .chm-back, .ctx, .palette-bg, .pal-bg';

type Size = 'xl' | 'wide' | 'tall' | 'sm';

/** A number from 0 to 1 that stays the same for an id, so a card keeps its shape and its drift. */
const seed = (id: string, salt = 0) => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

const sizeOf = (t: AgentRow, few: boolean): Size => {
  if (t.state === 'needs' || t.state === 'failed') return 'xl';
  if (t.state === 'working') return few ? 'xl' : seed(t.root.id) < 0.5 ? 'wide' : 'tall';
  if (t.state === 'ready' || t.state === 'checks') return few ? 'wide' : seed(t.root.id, 7) < 0.6 ? 'wide' : 'sm';
  return few ? 'wide' : 'sm';
};

/** A tool call in a few words: "Edit Cart.tsx", "Bash npm test". */
const base = (p: string) => p.split('/').pop() || p;
const toolWords = (name: string, input: unknown) => {
  const i = (input ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
  const arg = s(i.file_path) ? base(s(i.file_path)) : s(i.notebook_path) ? base(s(i.notebook_path)) : s(i.command) || s(i.pattern) || s(i.url) || s(i.query) || s(i.description) || s(i.prompt);
  const short = name.replace(/^mcp__[^_]+__/, '').replace(/_/g, ' ');
  return arg ? `${short} ${arg.slice(0, 80)}` : short;
};
/** The last few things an agent did, oldest first: tools it ran and what it said. */
function trailOf(tip: TurnNode, n: number): { text: string; tool: boolean; open: boolean }[] {
  const out: { text: string; tool: boolean; open: boolean }[] = [];
  for (let i = tip.events.length - 1; i >= 0 && out.length < n; i--) {
    const e = tip.events[i];
    if (e.t === 'tool') out.push({ text: toolWords(e.name, e.input), tool: true, open: e.result == null });
    else if (e.t === 'text' && e.text.trim()) out.push({ text: e.text.replace(/[#*`_>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140), tool: false, open: false });
  }
  return out.reverse();
}
/** What it's asking you, in a line. */
const askLine = (tip: TurnNode) => {
  const p = tip.pending;
  if (!p) return '';
  return `Allow ${p.toolName.replace(/^mcp__[^_]+__/, '')}? ${toolWords('', p.input).trim()}`.trim();
};

/** What it's doing this moment: the call it's in, in words, or what it said last. */
const nowDoing = (tip: TurnNode) => {
  const e = tip.events[tip.events.length - 1];
  return e?.t === 'tool' && e.result == null ? `${toolWords(e.name, e.input)}…` : currentActivity(tip);
};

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
  const shown = rows.filter((t) => t.state !== 'idle' || rows.length <= 12).slice(0, 24);
  const few = shown.length <= 4;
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

  return createPortal(
    <div className="cn" role="dialog" aria-modal="true" aria-label="Constellation: every agent at once">
      <Sky moons={moons} />
      <header className="cn-head">
        <div className="cn-brand">
          <span className="cn-logo" aria-hidden>
            <i />
          </span>
          <b>Constellation</b>
        </div>
        <div className="cn-sum">
          {needs > 0 && (
            <span className="cn-chip k-needs">
              <i /> {needs} {needs === 1 ? 'needs' : 'need'} you
            </span>
          )}
          {working > 0 && (
            <span className="cn-chip k-working">
              <i /> {working} working
            </span>
          )}
          {ready > 0 && (
            <span className="cn-chip k-ready">
              <i /> {ready} ready
            </span>
          )}
          {!needs && !working && !ready && <span className="cn-chip">All quiet</span>}
        </div>
        <button className="cn-exit" onClick={onExit} title="Back to the workspace (Esc)">
          Leave <kbd>Esc</kbd>
        </button>
      </header>
      {shown.length ? (
        <div className={`cn-grid ${few ? 'few' : ''}`}>
          <AnimatePresence>
            {shown.map((t, i) => {
              const board = boards.find((b) => b.id === t.root.boardId);
              const tip = tipFrom(nodes, t.root.id);
              const size = sizeOf(t, few);
              const prs = prsIn(t).filter((p) => p.pr.state === 'OPEN' || p.pr.state === 'MERGED');
              const waiting = t.prWaits ? prs.find((p) => prNeeds(p)) : undefined;
              const own = branches[t.root.branchId]?.changes;
              const steps = t.branches.reduce((n, b) => n + b.steps, 0);
              const live = t.state === 'working';
              const line =
                waiting
                  ? `PR #${waiting.pr.number}: ${waiting.pr.chase?.need?.replace(/`/g, '') || 'its chat is waiting for you'}`
                  : t.state === 'needs'
                    ? askLine(tip) || t.now || 'Waiting for you'
                    : t.state === 'failed'
                      ? (tip.error ?? 'It stopped with an error').split('\n')[0]
                      : live
                        ? nowDoing(tip)
                        : t.now || 'Finished';
              const hue = board ? boardHue(boards, board.id) : 0;
              const room = size === 'xl' ? (few ? 6 : 5) : size === 'tall' ? 6 : size === 'wide' && live ? 2 : 0;
              const trail = room && (live || t.state === 'needs' || t.state === 'failed') ? trailOf(tip, room + 1).slice(0, room) : [];
              const d = seed(t.root.id, 3);
              return (
                <motion.button
                  key={t.root.id}
                  layout
                  className={`cn-card s-${size} st-${t.state} ${flare[t.root.id] && Date.now() - flare[t.root.id] < 2400 ? 'flare' : ''}`}
                  style={{ '--hue': hue, '--drift': `${7 + d * 6}s`, '--delay': `${-d * 9}s`, '--tilt': `${(d - 0.5) * 1.6}deg` } as CSSProperties}
                  initial={{ opacity: 0, scale: 0.6, rotate: (d - 0.5) * 30, y: 40 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0, y: 0, transition: { type: 'spring', stiffness: 220, damping: 22, delay: Math.min(i, 12) * 0.045 } }}
                  exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.2 } }}
                  onClick={() => open(t)}
                  onMouseMove={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    e.currentTarget.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
                    e.currentTarget.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
                  }}
                  title={`${t.title}\nClick to open its chat`}
                >
                  {live && <span className="cn-ring" aria-hidden />}
                  <span className="cn-shine" aria-hidden />
                  <span className="cn-in">
                    <span className="cn-top">
                      {board && <ProjectMark board={board} size={16} />}
                      <span className="cn-proj ellipsis">{board?.home ? 'Home' : board?.name}</span>
                      <span className={`cn-state st-${t.state}`}>
                        {(t.state === 'needs' || t.state === 'failed') && <i className="cn-ping" />}
                        {live && <span className="tx-spin" />}
                        {t.prWaits ? 'PR needs you' : STATE_LABEL[t.state]}
                      </span>
                    </span>
                    <span className="cn-title">{t.title}</span>
                    <span className={`cn-now ${live ? 'live' : ''}`} key={line}>
                      {line}
                    </span>
                    {trail.length > 0 && (
                      <span className="cn-trail" aria-label="What it did last">
                        {trail.map((x, j) => (
                          <span key={j} className={`cn-tr ${x.tool ? 'tool' : 'say'} ${x.open && j === trail.length - 1 ? 'open' : ''}`} style={{ '--k': trail.length - 1 - j } as CSSProperties}>
                            <i />
                            <span className="ellipsis">{x.text}</span>
                          </span>
                        ))}
                      </span>
                    )}
                    <span className="cn-foot">
                      <span title={live ? 'Working for' : 'Last activity'}>
                        <Icon name="clock" size={11} /> {live ? since(tip.createdAt) : `${since(t.at)} ago`}
                      </span>
                      {steps > 0 && (
                        <span>
                          {steps} {steps === 1 ? 'step' : 'steps'}
                        </span>
                      )}
                      {!!own && own.files > 0 && (
                        <span className="cn-diff">
                          <i className="add">+{own.insertions}</i> <i className="del">−{own.deletions}</i>
                        </span>
                      )}
                      {prs.length > 0 && (
                        <span className="cn-prs">
                          {prs.slice(0, 4).map((p) => {
                            const s = prLabel(p.pr, p.line);
                            return (
                              <i key={p.pr.url} className={`pr-dot k-${s.kind || 'plain'} ${s.working ? 'busy' : ''}`} title={`#${p.pr.number} ${s.label}`} />
                            );
                          })}
                          PR{prs.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </span>
                  </span>
                  {(t.state === 'needs' || t.state === 'failed') && <span className="cn-go">{t.state === 'failed' ? 'Look' : 'Answer'} →</span>}
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>
      ) : (
        <div className="cn-empty">
          <b>No agents out right now</b>
          <span>Start one and it takes its place here.</span>
        </div>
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
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    const GAP = 15;
    let raf = 0;
    let last = 0;
    const draw = (ms: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || ms - last < 33) return;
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
  return <canvas ref={ref} className="cn-sky" aria-hidden />;
}
