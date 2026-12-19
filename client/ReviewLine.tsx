import { useState } from 'react';
import type { Branch, TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { request, toast } from './store.ts';
import type { ReactNode } from 'react';
import './review.css';

// Under a step: what Forkspace's adversarial review made of the change. It runs by itself after every
// step that changes code; what it must fix goes back to the agent as the next step.
export function ReviewLine({ branch, node, since }: { branch?: Branch; node: TurnNode; since: (at: number) => ReactNode }) {
  const rv = branch?.review;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  if (!branch || !rv || rv.nodeId !== node.id) return null;
  const act = (action: 'skip' | 'fix' | 'again') => {
    setBusy(true);
    request({ type: 'reviewAction', branchId: branch.id, action })
      .catch((e) => toast(String(e?.message ?? e), 'error'))
      .finally(() => setBusy(false));
  };
  const found = rv.found ?? [];
  const minor = rv.minor ?? [];
  const cost = rv.costUsd ? ` · $${rv.costUsd.toFixed(2)}` : '';
  const list = (rv.stage === 'found' || open) && (found.length > 0 || minor.length > 0);
  return (
    <div className={`rv-line rv-${rv.stage}`} aria-live="polite">
      <div className="rv-head">
        <Icon name={rv.stage === 'clean' ? 'check' : rv.stage === 'checking' ? 'search' : 'shield'} size={12} />
        {rv.stage === 'checking' ? (
          <span>
            Reviewing the change for what it missed… ({since(rv.at)})
          </span>
        ) : rv.stage === 'clean' ? (
          <span>Reviewed: nothing to fix{minor.length ? `, ${minor.length} minor` : ''}{cost}</span>
        ) : rv.stage === 'fixing' ? (
          <span>
            The review found {found.length === 1 ? 'one thing' : `${found.length} things`}. Sent back to fix{rv.rounds ? ` (round ${rv.rounds + 1} of 3)` : ''}{cost}
          </span>
        ) : rv.stage === 'found' ? (
          <span>
            <b>The review found {found.length === 1 ? 'one thing' : `${found.length} things`} to fix.</b> {rv.note}
          </span>
        ) : rv.stage === 'skipped' ? (
          <span>Review skipped</span>
        ) : (
          <span>{rv.note ?? 'The review couldn’t finish.'}</span>
        )}
        <span className="rv-acts">
          {rv.stage === 'checking' && (
            <button className="pn-link" disabled={busy} onClick={() => act('skip')} title="Stop this review. The agent's work stays as it is">
              Skip
            </button>
          )}
          {(rv.stage === 'clean' || rv.stage === 'fixing') && (found.length > 0 || minor.length > 0) && (
            <button className="pn-link" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Hide' : 'What it found'}
            </button>
          )}
          {rv.stage === 'found' && found.length > 0 && (
            <button className="pn-yes" disabled={busy} onClick={() => act('fix')}>
              Fix these
            </button>
          )}
          {(rv.stage === 'failed' || rv.stage === 'skipped' || rv.stage === 'found') && (
            <button className="pn-link" disabled={busy} onClick={() => act('again')}>
              Review again
            </button>
          )}
        </span>
      </div>
      {list && (
        <ul className="rv-list">
          {found.map((f, i) => (
            <li key={`f${i}`}>{f}</li>
          ))}
          {minor.map((f, i) => (
            <li key={`m${i}`} className="rv-minor">
              Minor: {f}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
