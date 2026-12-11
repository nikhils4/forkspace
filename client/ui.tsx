import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { QUICK, SPRING, motion } from './motion.tsx';

export function timeAgo(t?: number) {
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Re-render every `ms` so relative times stay fresh. */
export function useTick(ms = 30000) {
  const [, set] = useState(0);
  useEffect(() => {
    const id = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/** A centred dialog. */
export function Sheet({ title, onClose, children, wide, className }: { title?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; className?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <motion.div className="sheet-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()} initial={false} exit={{ opacity: 0, transition: { duration: 0.16 } }}>
      <motion.div className={`sheet ${wide ? 'wide' : ''} ${className ?? ''}`} role="dialog" aria-modal="true" initial={false} exit={{ opacity: 0, scale: 0.97, y: 8, transition: QUICK }}>
        <div className="sheet-grip" />
        {title != null && (
          <div className="sheet-head">
            <div className="sheet-title">{title}</div>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          </div>
        )}
        <div className="sheet-body">{children}</div>
      </motion.div>
    </motion.div>
  );
}

/** `glide` names a sliding highlight that moves between options instead of jumping. */
export function Segmented<T extends string>({ value, options, onChange, glide }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; glide?: string }) {
  return (
    <div className={'segmented' + (glide ? ' glide' : '')} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          aria-label={typeof o.label === 'string' ? undefined : o.value.charAt(0).toUpperCase() + o.value.slice(1)}
          title={typeof o.label === 'string' ? undefined : o.value.charAt(0).toUpperCase() + o.value.slice(1)}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {glide && o.value === value && <motion.span layoutId={glide} className="seg-glide" transition={SPRING} />}
          {glide ? <span className="seg-label">{o.label}</span> : o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

// ---- a yes/no question, as a small dialog over everything ----
type Ask = { title: string; body?: string; ok: string; cancel?: string; danger?: boolean; resolve: (yes: boolean) => void };
let asking: Ask | null = null;
const askSubs = new Set<() => void>();
const setAsking = (a: Ask | null) => ((asking = a), askSubs.forEach((f) => f()));

/** Ask before doing something you might not have meant. Resolves true only on the OK button. */
export function ask(q: Omit<Ask, 'resolve'>): Promise<boolean> {
  asking?.resolve(false);
  return new Promise((resolve) => setAsking({ ...q, resolve }));
}

export function AskHost() {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    askSubs.add(f);
    return () => void askSubs.delete(f);
  }, []);
  const a = asking;
  useEffect(() => {
    if (!a) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      done(false);
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [a]);
  if (!a) return null;
  function done(yes: boolean) {
    setAsking(null);
    a!.resolve(yes);
  }
  return (
    <div className="sheet-bg ask-bg" onMouseDown={(e) => e.target === e.currentTarget && done(false)}>
      <div className="sheet ask" role="alertdialog" aria-modal="true" aria-labelledby="ask-title">
        <h3 id="ask-title">{a.title}</h3>
        {a.body && <p>{a.body}</p>}
        <div className="ask-actions">
          {/* The safe choice has focus, so a stray Enter or click changes nothing. */}
          <button className="btn" autoFocus onClick={() => done(false)}>
            {a.cancel ?? 'Cancel'}
          </button>
          <button className={`btn ${a.danger ? 'danger' : 'primary'}`} onClick={() => done(true)}>
            {a.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
