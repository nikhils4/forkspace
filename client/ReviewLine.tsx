import { useState } from 'react';
import type { Branch, ReviewTrail, TurnNode } from '../shared/types.ts';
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
  const [how, setHow] = useState(false);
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
          {stage !== 'checking' && !!rv.trail?.lookCount && (
            <button className="pn-link" aria-expanded={how} onClick={() => setHow(!how)}>
              {how ? 'Hide' : 'How it reviewed'}
            </button>
          )}
          {stage === 'found' && found.length > 0 && (
            <button className="pn-yes" disabled={busy} onClick={() => act('fix')}>
              Fix these
            </button>
          )}
          {(stage === 'failed' || stage === 'skipped' || stage === 'found') && (
            <button className="pn-link" disabled={busy} onClick={() => act('again')}>
              {stage === 'skipped' && !rv.found?.length && rv.rounds === 0 ? 'Review now' : 'Review again'}
            </button>
          )}
        </span>
      </div>
      {stage === 'checking' && rv.trail && <Trail t={rv.trail} live />}
      {stage !== 'checking' && how && rv.trail && <Trail t={rv.trail} />}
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

const TOOL: Record<string, string> = { Read: 'Read', Grep: 'Searched', Glob: 'Listed', Bash: 'Ran' };
const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
};

/** The review in the open: the files, where it is, what it just opened or ran, and what it raised. */
function Trail({ t, live }: { t: ReviewTrail; live?: boolean }) {
  const [all, setAll] = useState(false);
  const files = all ? t.files : t.files.slice(0, 6);
  const looks = live ? t.looks.slice(-5) : t.looks;
  const raised = t.raised ?? [];
  return (
    <div className={`rv-trail ${live ? 'live' : ''}`}>
      {live && t.stage && t.stage !== 'Done' && <div className="rv-stage">{t.stage}</div>}
      {!live && (
        <div className="rv-stage">
          Read {t.files.length} {t.files.length === 1 ? 'file' : 'files'} with {t.lookCount} {t.lookCount === 1 ? 'lookup' : 'lookups'}.
          {raised.length ? ` The reviewers raised ${raised.length}; the checker kept ${t.kept ?? 0} and dropped ${Math.max(0, raised.length - (t.kept ?? 0))}.` : ' The reviewers raised nothing.'}
        </div>
      )}
      {t.files.length > 0 && (
        <div className="rv-files">
          {files.map((f) => (
            <code key={f} title={f}>
              {f.split('/').pop()}
            </code>
          ))}
          {t.files.length > 6 && (
            <button className="pn-link" onClick={() => setAll(!all)}>
              {all ? 'fewer' : `+${t.files.length - 6} more`}
            </button>
          )}
        </div>
      )}
      {live && t.thought && <div className="rv-thought">“{t.thought}”</div>}
      {looks.length > 0 && (
        <ul className={`rv-looks ${live ? '' : 'past'}`}>
          {looks.map((l, i) => (
            <li key={`${l.at}-${i}`} className={live && i === looks.length - 1 ? 'now' : ''}>
              <span className="rv-tool">{TOOL[l.tool] ?? l.tool}</span>
              <span className="rv-what">{l.what}</span>
              {live && <span className="rv-ago">{ago(l.at)}</span>}
            </li>
          ))}
        </ul>
      )}
      {raised.length > 0 && (
        <div className="rv-raised">
          <div className="rv-stage">{live ? `Raised ${raised.length}. The checker is trying each one before anything goes back.` : 'What the reviewers raised'}</div>
          <ul>
            {raised.map((f, i) => (
              <li key={i}>
                <span className={`rv-sev ${f.severity}`}>{f.severity}</span> {f.what}
                {f.where && <code>{f.where}</code>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
