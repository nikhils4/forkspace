import { useState } from 'react';
import type { Branch, TeamCheck, TeamFinding, TeamRound, TeamRun, TeamStage } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { send } from './store.ts';
import './team.css';

// The team card at the bottom of a Team mode thread: where the task stands, the brief you
// approve, every round of checks and adversary findings, and the proof for each check.

const STEPS = ['Understand', 'Approve', 'Build', 'Check', 'Challenge', 'Done'] as const;

const AT: Record<TeamStage, number> = { understanding: 0, brief: 1, building: 2, fixing: 2, proving: 3, challenging: 4, done: 5, stuck: -1, paused: -1, stopped: -1 };

const NOW: Record<TeamStage, string> = {
  understanding: 'Reading the code and writing a brief',
  brief: 'Brief ready. Approve it, or reply below with changes',
  building: 'Building the brief',
  fixing: 'Fixing what the checks found',
  proving: 'Running your checks',
  challenging: 'A fresh adversary is reviewing the work',
  done: 'Done',
  stuck: 'Needs you',
  paused: 'Paused',
  stopped: 'Stopped',
};

/** One full stop at the end, never two. */
const stop = (t: string) => t.trim().replace(/[.\s]+$/, '');

const BUSY = new Set<TeamStage>(['understanding', 'building', 'fixing', 'proving', 'challenging']);

/** Where it got to before it stopped or got stuck, for the stepper. */
function reached(t: TeamRun) {
  if (AT[t.stage] >= 0) return AT[t.stage];
  const r = t.rounds.at(-1);
  if (!t.brief) return 0;
  if (!r) return 2;
  return r.verdict ? 4 : r.checks.length ? 3 : 2;
}

export function TeamCard({ branch }: { branch: Branch }) {
  const t = branch.team!;
  const at = reached(t);
  const act = (action: 'approve' | 'stop' | 'resume') => send({ type: 'team', branchId: branch.id, action });
  const last = t.rounds.at(-1);
  const done = t.stage === 'done';
  const [briefOpen, setBriefOpen] = useState<boolean | null>(null);
  const showBrief = briefOpen ?? (t.stage === 'brief' || done);

  return (
    <section className={`tm tm-${t.stage}`} aria-label="Team">
      <ol className="tm-steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i < at || (done && i === at) ? 'past' : i === at ? 'now' : ''}>
            <i />
            {s}
          </li>
        ))}
      </ol>

      <div className="tm-now">
        {BUSY.has(t.stage) ? <span className="tx-spin" /> : <Icon name={done ? 'check' : t.stage === 'brief' ? 'pencil' : 'bell'} size={13} />}
        <b>{NOW[t.stage]}</b>
        {t.stage === 'challenging' && last?.summary && <span className="tm-doing">{last.summary}</span>}
        <span className="spacer" />
        {t.stage === 'brief' && (
          <button className="tm-go" onClick={() => act('approve')}>
            Approve and build
          </button>
        )}
        {(t.stage === 'stuck' || t.stage === 'paused' || t.stage === 'stopped') && (
          <button className="tm-go" onClick={() => act('resume')}>
            Carry on
          </button>
        )}
        {BUSY.has(t.stage) && (
          <button className="tm-ghost" onClick={() => act('stop')}>
            Stop team
          </button>
        )}
      </div>
      {t.note && <p className="tm-note">{t.note}</p>}
      {done && <p className="tm-note ok">{doneLine(t)}</p>}

      {t.brief && (
        <div className="tm-bf">
          <button className="tm-fold" onClick={() => setBriefOpen(!showBrief)} aria-expanded={showBrief}>
            <Icon name={showBrief ? 'chevronDown' : 'chevronRight'} size={12} />
            The brief
            <span className="tm-count">{t.brief.checks.length} checks</span>
          </button>
          {showBrief && (
            <div className="tm-bf-body">
              <p className="tm-goal">{t.brief.goal}</p>
              {t.brief.approach.length > 0 && (
                <ul className="tm-plain">
                  {t.brief.approach.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              )}
              <h4>Done when</h4>
              <ul className="tm-checks">
                {t.brief.checks.map((c) => {
                  const ev = t.evidence?.find((e) => e.id === c.id);
                  return (
                    <li key={c.id} className={ev ? `ev-${ev.status}` : ''}>
                      <span className="tm-id">{c.id}</span>
                      <div>
                        <span>{c.text}</span>
                        {c.how && <small>Shown by: {c.how}</small>}
                        {ev?.proof && <small className="tm-proof">{ev.proof}</small>}
                      </div>
                      {ev && <span className={`tm-chip ${ev.status}`}>{ev.status}</span>}
                    </li>
                  );
                })}
              </ul>
              {t.brief.outOfScope.length > 0 && (
                <>
                  <h4>Leaves alone</h4>
                  <ul className="tm-plain">
                    {t.brief.outOfScope.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </>
              )}
              {t.brief.stale.length > 0 && (
                <>
                  <h4>Notes that disagree with the code</h4>
                  <ul className="tm-plain">
                    {t.brief.stale.map((s, i) => (
                      <li key={i}>
                        <code>{s.file}</code> says {stop(s.says) || 'something else'}. The code: {stop(s.actual) || 'differs'}.
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {t.brief.questions.length > 0 && (
                <>
                  <h4>Questions for you</h4>
                  <ul className="tm-plain">
                    {t.brief.questions.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {t.rounds.map((r) => (
        <Round key={r.n} r={r} last={r === last} />
      ))}
    </section>
  );
}

function doneLine(t: TeamRun) {
  const r = t.rounds.at(-1);
  const ran = r?.checks.filter((c) => !c.skipped).length ?? 0;
  const skipped = r?.checks.filter((c) => c.skipped).length ?? 0;
  const parts = [`Finished in ${t.rounds.length} ${t.rounds.length === 1 ? 'round' : 'rounds'}.`];
  parts.push(ran ? `${ran} ${ran === 1 ? 'check passes' : 'checks pass'}.` : 'No checks were run.');
  if (skipped) parts.push(`${skipped} couldn't run.`);
  parts.push('The adversary found nothing left to fix.');
  return parts.join(' ');
}

function Round({ r, last }: { r: TeamRound; last: boolean }) {
  const [open, setOpen] = useState(last);
  const failing = r.checks.filter((c) => !c.ok && !c.skipped).length;
  return (
    <div className={`tm-round ${open ? 'open' : ''}`}>
      <button className="tm-fold" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
        Round {r.n}
        {r.busy && <span className="tx-spin" />}
        {r.verdict && <span className={`tm-chip v-${r.verdict}`}>{r.verdict === 'ship' ? 'ship it' : r.verdict === 'fix' ? 'fix first' : 'rethink'}</span>}
        {failing > 0 && <span className="tm-chip fail">{failing} failing</span>}
        {r.findings.length > 0 && <span className="tm-count">{r.findings.length} to fix</span>}
      </button>
      {open && (
        <div className="tm-round-body">
          {r.checks.length > 0 && (
            <ul className="tm-runs">
              {r.checks.map((c, i) => (
                <CheckRow key={i} c={c} />
              ))}
            </ul>
          )}
          {r.busy === 'checks' && <p className="tm-dim">Running your checks…</p>}
          {r.busy === 'adversary' && <p className="tm-dim">Adversary at work{r.summary ? `: ${r.summary}` : '…'}</p>}
          {!r.busy && r.summary && <p className="tm-say">{r.summary}</p>}
          {r.error && <p className="tm-note">{r.error}</p>}
          {r.findings.length > 0 && <Findings list={r.findings} />}
          {r.setAside.length > 0 && <SetAside list={r.setAside} />}
        </div>
      )}
    </div>
  );
}

function CheckRow({ c }: { c: TeamCheck }) {
  const [open, setOpen] = useState(false);
  const state = c.skipped ? 'skip' : c.ok ? 'ok' : 'fail';
  return (
    <li className={`tm-run ${state}`}>
      <button onClick={() => setOpen(!open)} disabled={!c.tail && !c.skipped}>
        <Icon name={state === 'ok' ? 'check' : state === 'fail' ? 'x' : 'minus'} size={12} />
        <code>{c.cmd}</code>
        <span className="tm-dim">{c.skipped ? "couldn't run" : `${(c.ms / 1000).toFixed(1)}s`}</span>
      </button>
      {open && (c.skipped ? <p className="tm-dim">{c.skipped}</p> : <pre>{c.tail.trim() || '(no output)'}</pre>)}
    </li>
  );
}

function Findings({ list }: { list: TeamFinding[] }) {
  return (
    <ol className="tm-finds">
      {list.map((f, i) => (
        <li key={i}>
          <span className={`tm-chip s-${f.severity}`}>{f.severity}</span>
          <div>
            <span>{f.what}</span>
            {f.where && <code>{f.where}</code>}
            {f.trigger && <small>{f.trigger}</small>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function SetAside({ list }: { list: TeamFinding[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="tm-aside">
      <button className="tm-fold small" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} />
        {list.length} set aside
        <span className="tm-dim">outside the brief, minor, or only a guess</span>
      </button>
      {open && <Findings list={list} />}
    </div>
  );
}
