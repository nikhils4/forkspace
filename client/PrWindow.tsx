import { useEffect, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { prLabel, type PrHere } from './PrBar.tsx';

// One pull request's chat, large, over the workspace. The agent's other pull requests are along the top.

/** Anything opened from the window takes Esc first. */
const ON_TOP = '.ctx, .aside-pop, .sa-side, .sheet-bg, .chm-back, .mode-pop';

/** Esc closes the window and nothing else: it never stops the agent you're reading. */
function useEscCloses(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector(ON_TOP)) return;
      const box = (e.target as HTMLElement)?.closest?.('textarea');
      // A half-typed message: the first Esc only leaves the box.
      if (box?.value.trim()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [onClose]);
}

export function PrWindow({ prs, url, onPick, onClose, children }: { prs: PrHere[]; url: string; onPick: (at: PrHere) => void; onClose: () => void; children: ReactNode }) {
  const at = prs.find((p) => p.pr.url === url)!;
  useEscCloses(onClose);
  const st = prLabel(at.pr, at.line);
  return (
    <div className="prw-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className={`prw k-${st.kind} ${st.working ? 'busy' : ''}`} role="dialog" aria-modal="true" aria-label={`Pull request #${at.pr.number}`}>
        {st.working && <span className="pc-glow" aria-hidden />}
        <header className="prw-head">
          <b>#{at.pr.number}</b>
          <span className="prw-t ellipsis">{at.pr.title ?? 'Pull request'}</span>
          <span className={`sb-pr ${st.kind}`}>
            {st.working && <span className="tx-spin sb-st" />}
            {st.label}
          </span>
          <span className="spacer" />
          <a className="px-btn" href={at.pr.url} target="_blank" rel="noreferrer" title="Open on GitHub" aria-label={`Open #${at.pr.number} on GitHub`}>
            <Icon name="external" size={13} />
          </a>
          <button className="px-btn" onClick={onClose} title="Close this window. The chat goes on (Esc)" aria-label="Close">
            <Icon name="x" size={13} />
          </button>
        </header>
        {prs.length > 1 && (
          <nav className="prw-tabs" aria-label="This agent's pull requests">
            {prs.map((p) => {
              const s = prLabel(p.pr, p.line);
              return (
                <button key={p.pr.url} className={p.pr.url === url ? 'on' : ''} aria-current={p.pr.url === url} onClick={() => onPick(p)} title={`${p.pr.title ?? 'Pull request'}\n${s.label}`}>
                  <i className={`prw-dot ${s.kind} ${s.working ? 'busy' : ''}`} />#{p.pr.number}
                  <span className="ellipsis">{p.pr.title ?? 'Pull request'}</span>
                </button>
              );
            })}
          </nav>
        )}
        <div className="prw-body" key={url}>
          {children}
        </div>
      </section>
    </div>
  );
}

/** The main chat, large, over the workspace. Its own header has the name and the button back. */
export function ThreadWindow({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
  useEscCloses(onClose);
  return (
    <div className="prw-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="prw prw-thread" role="dialog" aria-modal="true" aria-label={name}>
        <div className="prw-body">{children}</div>
      </section>
    </div>
  );
}
