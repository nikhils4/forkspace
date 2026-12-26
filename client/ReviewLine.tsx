import { useState } from 'react';
import type { Branch, TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { request, toast } from './store.ts';
import type { ReactNode } from 'react';
import './review.css';

// Under a step: what Forkspace's adversarial review made of the change. It runs by itself after a step
// that changes code (a small one waits for the next review); what it must fix goes back to the agent.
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
  // Newer steps came after this one: what it asked for is history now, not a to-do.
  const later = branch.headNodeId !== rv.nodeId;
  // Skipped keeps saying so: "Reviewed" would claim a read that never happened.
  const stage = later && (rv.stage === 'found' || rv.stage === 'failed') ? 'past' : rv.stage;
  const things = found.length === 1 ? 'one thing' : `${found.length} things`;
  const list = (stage === 'found' || open) && (found.length > 0 || minor.length > 0);
  return (
    <div className={`rv-line rv-${stage}`} aria-live="polite">
      <div className="rv-head">
        <Icon name={stage === 'clean' || stage === 'settled' ? 'check' : stage === 'checking' ? 'search' : 'shield'} size={12} />
        {stage === 'past' ? (
          <span>{found.length ? `The review found ${things} here. Later steps came after it.` : 'Reviewed. Later steps came after it.'}</span>
        ) : stage === 'settled' ? (
          <span>The agent checked what the review found and changed nothing. Its reply says why.</span>
        ) : stage === 'checking' ? (
          <span>
            Reviewing the change for what it missed… ({since(rv.at)})
          </span>
        ) : stage === 'clean' ? (
          <span>Reviewed: nothing to fix{minor.length ? `, ${minor.length} minor` : ''}</span>
        ) : stage === 'fixing' ? (
          <span>
            The review found {things}. Sent back to fix{rv.rounds ? ` (round ${rv.rounds + 1} of 3)` : ''}
          </span>
        ) : stage === 'found' ? (
          <span>
            <b>The review found {things} to fix.</b> {rv.note}
          </span>
        ) : stage === 'skipped' ? (
          <span>{rv.note ?? 'Review skipped'}</span>
        ) : (
          <span>{rv.note ?? 'The review couldn’t finish.'}</span>
        )}
        <span className="rv-acts">
          {stage === 'checking' && (
            <button className="pn-link" disabled={busy} onClick={() => act('skip')} title="Stop this review. The agent's work stays as it is">
              Skip
            </button>
          )}
          {(stage === 'clean' || stage === 'fixing' || stage === 'settled' || stage === 'past') && (found.length > 0 || minor.length > 0) && (
            <button className="pn-link" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Hide' : 'What it found'}
            </button>
          )}
          {stage === 'found' && found.length > 0 && (
            <button className="pn-yes" disabled={busy} onClick={() => act('fix')}>
              Fix these
            </button>
          )}
          {(stage === 'failed' || stage === 'skipped' || stage === 'found') && (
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
