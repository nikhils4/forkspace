import { useEffect, useState } from 'react';
import type { Board, Branch, TeamCheck, TeamFinding, TeamRound, TeamRule, TeamRun, TeamStage } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { CodeBlock } from './nodes.tsx';
import { openStep } from './saved.ts';
import { send, useSelect } from './store.ts';
import { Segmented, Switch, timeAgo } from './ui.tsx';
import './team.css';

// The team bar pinned above a Team mode thread: where the task stands and what to press.
// The brief, every round of checks and adversary findings fold open under it, so the
// agent's own work always stays at the end of the thread.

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
  const act = (action: 'approve' | 'stop' | 'resume', parallel = false) => send({ type: 'team', branchId: branch.id, action, parallel });
  const branches = useSelect((s) => s.branches);
  const nodes = useSelect((s) => s.nodes);
  const cost = teamCost(branch, branches, nodes);
  const parent = t.partOf ? branches[t.partOf.branchId] : undefined;
  const last = t.rounds.at(-1);
  const done = t.stage === 'done';
  const [briefOpen, setBriefOpen] = useState<boolean | null>(null);
  const showBrief = briefOpen ?? (t.stage === 'brief' || done);
  // Details open on their own when you have something to read or decide, and close once it builds.
  const wants = t.stage === 'brief' || t.stage === 'stuck';
  const [more, setMore] = useState(wants);
  useEffect(() => setMore(wants), [wants]);
  const hasMore = !!t.brief || t.rounds.length > 0;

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
        <b>{(t.stage === 'paused' && t.handoff ? 'Waiting for you to run its steps' : NOW[t.stage])}</b>
        {t.stage === 'challenging' && last?.summary && <span className="tm-doing">{last.summary}</span>}
        <span className="spacer" />
        {cost > 0 && (
          <span className="tm-cost" title="What this task has cost so far: every team step, check review and part">
            ${cost.toFixed(2)}
          </span>
        )}
        {t.stage === 'brief' && t.brief?.parts && branch.worktree && (
          <button className="tm-ghost" title="Each part is built in its own copy at the same time, checked on its own, then joined and checked together" onClick={() => act('approve', true)}>
            Build {t.brief.parts.length} parts at once
          </button>
        )}
        {t.stage === 'brief' && (
          <button className="tm-go" onClick={() => act('approve')}>
            {t.brief?.questions.length ? 'Approve its picks and build' : 'Approve and build'}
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
        {hasMore && (
          <button className="tm-ghost tm-more-btn" onClick={() => setMore(!more)} aria-expanded={more} title={more ? 'Hide the brief and rounds' : 'Show the brief, checks and every round'}>
            <Icon name={more ? 'chevronUp' : 'chevronDown'} size={12} />
            Details
          </button>
        )}
      </div>
      {t.note && <p className="tm-note">{t.note}</p>}
      {t.stage === 'paused' && t.handoff && t.handoff.do.length > 0 && (
        <div className="tm-handoff">
          {t.handoff.do.map((d, i) => (looksLikeCommand(d) ? <CodeBlock key={i} code={d.replace(/^\$\s+/, '')} lang="sh" /> : <p key={i}>{d}</p>))}
          <p className="tm-dim">Done? Reply here, or press Carry on. Either one runs the checks.</p>
        </div>
      )}
      {t.partOf && (
        <p className="tm-dim">
          Part {t.partOf.partId} of a bigger task.{' '}
          {parent?.headNodeId && (
            <button className="linkish" onClick={() => openStep(parent.headNodeId!)}>
              Open the whole task
            </button>
          )}
        </p>
      )}
      {done && <p className="tm-note ok">{doneLine(t)}</p>}
      {more && hasMore && (
      <div className="tm-more">
      {t.brief?.parts?.some((p) => p.branchId) && (
        <ul className="tm-parts">
          {t.brief.parts.map((p) => {
            const b = p.branchId ? branches[p.branchId] : undefined;
            const st = b?.team?.stage;
            return (
              <li key={p.id}>
                <span className="tm-id">{p.id}</span>
                <span className="tm-part-title">{p.title}</span>
                {st && <span className={`tm-chip st-${st}`}>{NOW[st].split('.')[0]}</span>}
                {b?.headNodeId && (
                  <button className="linkish" onClick={() => openStep(b.headNodeId!)}>
                    Open
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {t.brief && (
        <div className="tm-bf">
          <button className="tm-fold" onClick={() => setBriefOpen(!showBrief)} aria-expanded={showBrief}>
            <Icon name={showBrief ? 'chevronDown' : 'chevronRight'} size={12} />
            The brief
            <span className="tm-count">{t.brief.checks.length} checks</span>
          </button>
          {showBrief && (
            <div className="tm-bf-body">
              {t.brief.questions.length > 0 && (
                <div className="tm-ask">
                  <h4>{t.stage === 'brief' ? 'Questions for you, before it builds' : 'It asked'}</h4>
                  <ul className="tm-plain">
                    {t.brief.questions.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                  {t.stage === 'brief' && <small>Reply to answer any of them. Approving as it is goes with what it recommends.</small>}
                </div>
              )}
              <p className="tm-goal">{t.brief.goal}</p>
              {t.brief.approach.length > 0 && (
                <ul className="tm-plain">
                  {t.brief.approach.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              )}
              {t.brief.parts && !t.brief.parts.some((p) => p.branchId) && (
                <>
                  <h4>Separate parts</h4>
                  <ul className="tm-plain">
                    {t.brief.parts.map((p) => (
                      <li key={p.id}>
                        {p.id}. {p.title} <span className="tm-dim">({p.files.join(', ')}; checks {p.checks.join(', ')})</span>
                      </li>
                    ))}
                  </ul>
                </>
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
              {!!t.brief.assumptions?.length && (
                <>
                  <h4>It assumes</h4>
                  <ul className="tm-plain">
                    {t.brief.assumptions.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </>
              )}
              {!!t.brief.risks?.length && (
                <>
                  <h4>Could break</h4>
                  <ul className="tm-plain">
                    {t.brief.risks.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </>
              )}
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
            </div>
          )}
        </div>
      )}

      {t.rounds.map((r) => (
        <Round key={r.n} r={r} last={r === last} />
      ))}
      </div>
      )}
    </section>
  );
}

/** Every team step on this thread and its parts, plus each adversary review. */
function teamCost(branch: Branch, branches: Record<string, Branch>, nodes: Record<string, any>): number {
  const ids = [branch.id, ...(branch.team?.brief?.parts ?? []).map((p) => p.branchId).filter((x): x is string => !!x)];
  let sum = 0;
  for (const id of ids) {
    for (const n of Object.values(nodes)) if (n.kind === 'turn' && n.branchId === id && n.teamRole && n.costUsd) sum += n.costUsd;
    for (const r of branches[id]?.team?.rounds ?? []) sum += r.costUsd ?? 0;
  }
  return sum;
}

function doneLine(t: TeamRun) {
  const r = t.rounds.at(-1);
  const ran = r?.checks.filter((c) => !c.skipped).length ?? 0;
  const skipped = r?.checks.filter((c) => c.skipped).length ?? 0;
  const parts = [`Finished in ${t.rounds.length} ${t.rounds.length === 1 ? 'round' : 'rounds'}.`];
  parts.push(ran ? `${ran} ${ran === 1 ? 'check passes' : 'checks pass'}.` : 'No checks were run.');
  if (skipped) parts.push(`${skipped} couldn't run.`);
  parts.push(r?.verdict && !r.unread?.length ? 'The adversary found nothing left to fix.' : (r?.summary ?? ''));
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
            {f.rule && <small className="tm-rule">Breaks project rule {f.rule}</small>}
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

// ---------- project settings: what the team remembers ----------

const DAY = 86_400_000;
const left = (at: number) => {
  const d = Math.max(0, Math.round((at - Date.now()) / DAY));
  return d <= 1 ? 'lapses tomorrow' : `lapses in ${d} days`;
};
const FROM: Record<TeamRule['source'], string> = { finding: 'From a fix the adversary asked for', review: 'From a pull request review', sweep: 'From the sweep', you: 'Yours' };

/** Rules, the weekly sweep and pull request fixes, under Team mode in project settings. */
export function TeamMemory({ board }: { board: Board }) {
  const [text, setText] = useState('');
  const rule = (action: 'keep' | 'drop' | 'renew' | 'add', id?: string, t?: string) => send({ type: 'teamRule', boardId: board.id, action, id, text: t });
  const rules = board.rules ?? [];
  const proposed = rules.filter((r) => r.status === 'proposed');
  const active = rules.filter((r) => r.status === 'active');
  const sw = board.sweep;
  const staleRules = new Set(sw?.staleRules ?? []);

  return (
    <div className="tm-mem">
      <div className="setting-row">
        <div className="setting-text">
          <b>Fix pull requests on their own</b>
          <span>When a finished task's pull request gets a failing check or a conflict, the team fixes it, checks it again and tells you to push. Up to 3 times, then it asks you. Comments always wait for you.</span>
        </div>
        <Switch on={board.autoFix !== false} onChange={(on) => send({ type: 'updateBoard', id: board.id, patch: { autoFix: on } })} />
      </div>

      <div className="tm-mem-head">
        <b>Rules the team learned</b>
        <span className="tm-dim">Every brief, build and adversary reads these. They lapse after 90 days unless they catch something.</span>
      </div>
      {proposed.map((r) => (
        <div key={r.id} className="tm-rule-row proposed">
          <div>
            <span>{r.text}</span>
            <small>
              {FROM[r.source]}: {r.why}
              {r.link?.startsWith('http') && (
                <>
                  {' '}
                  <a href={r.link} target="_blank" rel="noreferrer">
                    See it
                  </a>
                </>
              )}
            </small>
          </div>
          <button className="tm-go" onClick={() => rule('keep', r.id)}>
            Keep
          </button>
          <button className="tm-ghost" onClick={() => rule('drop', r.id)}>
            Drop
          </button>
        </div>
      ))}
      {active.map((r) => (
        <div key={r.id} className={`tm-rule-row ${staleRules.has(r.id) ? 'stale' : ''}`}>
          <span className="tm-id">{r.id}</span>
          <div>
            <span>{r.text}</span>
            <small>
              {staleRules.has(r.id) ? 'The sweep says the code no longer matches this. ' : ''}
              {r.hits ? `Caught ${r.hits} ${r.hits === 1 ? 'change' : 'changes'}. ` : ''}
              {r.source === 'you' ? 'Yours' : r.why}. {left(r.expiresAt)}.
            </small>
          </div>
          <button className="tm-ghost" title="Keep it another 90 days" onClick={() => rule('renew', r.id)}>
            Renew
          </button>
          <button className="tm-ghost" aria-label="Drop rule" onClick={() => rule('drop', r.id)}>
            <Icon name="x" size={12} />
          </button>
        </div>
      ))}
      {!rules.length && <p className="tm-dim">None yet. They come from review comments and the adversary's fixes, or add your own.</p>}
      <form
        className="tm-rule-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) rule('add', undefined, text.trim());
          setText('');
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a rule, like: money is always whole cents" />
        <button className="tm-ghost" disabled={!text.trim()}>
          Add
        </button>
      </form>

      <div className="tm-mem-head">
        <b>Weekly notes sweep</b>
        <span className="tm-dim">
          {sw?.running
            ? 'Reading your notes against the code…'
            : sw?.at
              ? `Last read ${timeAgo(sw.at)}.${sw.costUsd ? ` Cost $${sw.costUsd.toFixed(2)}.` : ''}`
              : 'Checks CLAUDE.md, the README, docs and plans against the code once a week, so agents never follow a stale note.'}
        </span>
      </div>
      {sw?.error && <p className="tm-note">It couldn't finish: {sw.error}</p>}
      {sw && sw.items.length > 0 && (
        <ul className="tm-plain tm-sweep">
          {sw.items.map((i, k) => (
            <li key={k}>
              <code>{i.file}</code> says {stop(i.says)}. The code: {stop(i.actual)}.
            </li>
          ))}
        </ul>
      )}
      {sw?.at && !sw.running && !sw.error && !sw.items.length && !staleRules.size && <p className="tm-dim">Nothing stale.</p>}
      <div className="tm-mem-actions">
        <button className="tm-ghost" disabled={sw?.running} onClick={() => send({ type: 'sweep', boardId: board.id, action: 'run' })}>
          {sw?.running ? <span className="tx-spin" /> : null} Sweep now
        </button>
        {sw && sw.items.length > 0 && !sw.running && (
          <>
            <button className="tm-go" onClick={() => send({ type: 'sweep', boardId: board.id, action: 'fix' })}>
              {sw.fixBranchId ? 'Fix them again' : 'Fix these notes'}
            </button>
            <button className="tm-ghost" onClick={() => send({ type: 'sweep', boardId: board.id, action: 'dismiss' })}>
              Clear
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Team mode per tab ----------

// The new-task box's Team switch. It starts at the project's default and goes back to it after
// each new task, so a quick fix never ends up a team by accident.
const nextTeam = new Map<string, boolean>();
const nextSubs = new Set<() => void>();
export const teamForNew = (b: Board) => nextTeam.get(b.id) ?? !!b.team;
export function resetTeamForNew(boardId: string) {
  nextTeam.delete(boardId);
  nextSubs.forEach((f) => f());
}

/** The Team switch in the box where you start a new task. */
export function TeamNewToggle({ board }: { board: Board }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((x) => x + 1);
    nextSubs.add(f);
    return () => void nextSubs.delete(f);
  }, []);
  const on = teamForNew(board);
  return (
    <button
      type="button"
      className={`tm-new ${on ? 'on' : ''}`}
      aria-pressed={on}
      onClick={() => {
        nextTeam.set(board.id, !on);
        nextSubs.forEach((f) => f());
      }}
      title={on ? 'This task runs as a team: a brief for you to approve, then build, checks and a review. Click for a single agent instead' : 'A single agent, quick and cheap. Click to run this task as a team: brief, your approval, build, checks and a review'}
    >
      <Icon name="agents" size={12} />
      {on ? 'Team' : 'Solo'}
    </button>
  );
}

/** In every tab's header: quiet when the tab is solo, a clear Team chip when it's on. Opens the tab's Team card. */
export function TeamTabChip({ board, branch }: { board: Board; branch: Branch }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const on = !!branch.team || !!branch.teamNext;
  return (
    <>
      <button
        className={`px-team tmp-anchor ${on ? 'on' : 'off'}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: r.left, y: r.bottom + 6 });
        }}
        title={on ? 'Team mode is on for this tab' : 'Single agent. Click to turn Team mode on for this tab'}
        aria-label={on ? 'Team mode on for this tab' : 'Team mode off for this tab'}
      >
        <Icon name="agents" size={11} />
        {on && <span>{branch.teamNext && !branch.team ? 'Team next' : 'Team'}</span>}
      </button>
      {at && <TeamModePop board={board} branch={branch} at={at} onClose={() => setAt(null)} onSettings={() => dispatchEvent(new CustomEvent('forkspace:board-settings', { detail: board.id }))} />}
    </>
  );
}

const FLOW = ['Brief', 'You approve', 'Build', 'Checks and review', 'Done, or it asks you'];

/** One tab's Team mode: the switch, who reviews, and what it means. */
export function TeamModePop({ board, branch, at, onClose, onSettings }: { board: Board; branch: Branch; at: { x: number; y: number; above?: boolean }; onClose: () => void; onSettings?: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const down = (e: MouseEvent) => !(e.target as HTMLElement).closest?.('.tmp, .tmp-anchor') && onClose();
    addEventListener('keydown', key);
    addEventListener('mousedown', down);
    return () => (removeEventListener('keydown', key), removeEventListener('mousedown', down));
  }, [onClose]);
  const on = !!branch.team || !!branch.teamNext;
  const busy = !!branch.team && BUSY.has(branch.team.stage);
  const style = { left: Math.max(8, Math.min(at.x, innerWidth - 348)), ...(at.above ? { bottom: innerHeight - at.y } : { top: at.y }) };
  const flip = (v: boolean) => {
    if (!v && busy && !confirm('The team is working on this. Turning Team mode off stops it and this tab carries on as a single agent. Turn it off?')) return;
    send({ type: 'teamTab', branchId: branch.id, on: v });
  };
  return (
    <div className="tmp" style={style} role="dialog" aria-label="Team mode for this tab">
      <div className="tmp-head">
        <b>Team mode</b>
        <span className="tm-dim">this tab</span>
        <span className="spacer" />
        <Switch on={on} onChange={flip} />
      </div>
      <p>
        {branch.team
          ? `On. ${NOW[branch.team.stage]}.`
          : branch.teamNext
            ? 'On. Your next message starts with a brief for you to approve.'
            : 'Off. A single agent works on this tab: quick and cheap, best for small fixes.'}
      </p>
      <ol className="tmp-flow">
        {FLOW.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div className="tmp-row">
        <span className="tm-dim">Reviewer</span>
        <Segmented<'sonnet' | 'builder'>
          value={branch.reviewer === 'sonnet' ? 'sonnet' : 'builder'}
          onChange={(r) => send({ type: 'teamTab', branchId: branch.id, reviewer: r })}
          options={[
            { value: 'sonnet', label: 'Sonnet, cheaper' },
            { value: 'builder', label: 'Builder’s model, thorough' },
          ]}
        />
      </div>
      <p className="tm-dim">
        Use Team for features, a single agent for small fixes. New tabs in {board.name} start {board.team ? 'with Team on' : 'solo'}; the switch in the new task box picks for each one.
      </p>
      {onSettings && (
        <button className="linkish" onClick={() => (onClose(), onSettings())}>
          Project defaults, checks, learned rules and the notes sweep
        </button>
      )}
    </div>
  );
}

/** A step that reads as a shell command (`git push`, `./deploy.sh`, `$ gh pr create`) rather than a sentence. */
const looksLikeCommand = (s: string) => /^(\$\s+)?(\.{0,2}\/|[a-z][\w.-]*(\s|$))/.test(s) && !/^[a-z]+\s+(the|your|a|an|to|it|in|on)\b/i.test(s);
