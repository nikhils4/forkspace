import { useEffect, useMemo, useRef, useState } from 'react';
import type { Board, TrackTask, TurnNode } from '../shared/types.ts';
import { ContextMenu } from './ContextMenu.tsx';
import { addPlan } from './Todos.tsx';
import { Icon } from './icons.tsx';
import { useReady } from './review.ts';
import { threadsOf, type ThreadRow } from './status.ts';
import { send, useStore } from './store.ts';
import { arrange, useTabLayout } from './tabOrder.ts';
import { isFinished, StatusIcon, statusKind, tipFrom } from './Workspace.tsx';

// A card per open tab: the tasks asked for in that tab's chat, with their sub-steps, ticked off as
// the work gets done. The agent posts them as it works; otherwise Claude reads the chat after the
// step. Open suggestions wait for your yes.

const ls = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

type Op = 'approve' | 'dismiss' | 'toggle' | 'toggleStep' | 'remove' | 'add' | 'approveAll' | 'read' | 'clearDone';
const act = (rootId: string, op: Op, taskId?: string, text?: string, step?: number) =>
  send({ type: 'track', rootId, op, ...(taskId ? { taskId } : {}), ...(text ? { text } : {}), ...(step != null ? { step } : {}) });

const shown = (t: TrackTask) => !t.dismissed;
export const suggestionsOf = (root: TurnNode) => (root.track?.tasks ?? []).filter((t) => shown(t) && !t.approved && !t.done);

/** The open tabs, as the tab bar shows them. */
export function useOpenTabs(board: Board, currentRootId: string | null): ThreadRow[] {
  const { nodes, branches, boards } = useStore();
  const ready = useReady();
  const layout = useTabLayout();
  return useMemo(() => {
    const all = threadsOf(nodes, branches, boards, ready, board.id);
    const current = all.find((t) => t.root.id === currentRootId);
    const live = all.filter((t) => !isFinished(t)).sort((a, b) => a.root.createdAt - b.root.createdAt);
    return arrange(board.id, [...live, ...(current && isFinished(current) ? [current] : [])], (t) => t.root.id);
  }, [nodes, branches, boards, ready, board.id, currentRootId, layout]);
}

// Tabs read once already this session (so opening the panel doesn't read them again and again).
const asked = new Set<string>();

export function TabTasks({ board, currentRootId, onOpen }: { board: Board; currentRootId: string | null; onOpen: (t: TurnNode) => void }) {
  const { nodes } = useStore();
  const tabs = useOpenTabs(board, currentRootId);
  const off = board.track === false;
  // Cards stay small, in the same order as the tabs. The tab you're on opens its card; switching
  // tabs folds the others away. Any card opens with a click.
  const [open, setOpen] = useState<Set<string>>(() => new Set(currentRootId ? [currentRootId] : []));
  useEffect(() => {
    setOpen(new Set(currentRootId ? [currentRootId] : []));
    if (!currentRootId) return;
    requestAnimationFrame(() => document.querySelector(`.tt-card[data-root="${currentRootId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }, [currentRootId]);
  // Tabs never read before (made before this, or while it was off): read them now.
  useEffect(() => {
    if (off) return;
    for (const t of tabs) if (!t.root.track && !asked.has(t.root.id)) (asked.add(t.root.id), act(t.root.id, 'read'));
  }, [off, tabs.map((t) => t.root.id).join()]);

  if (off)
    return (
      <div className="tt-off">
        <p>Claude isn't reading your tabs. Turn it on to get a card per tab with the tasks you asked for, ticked off as they're done.</p>
        <button className="btn sm" onClick={() => send({ type: 'updateBoard', id: board.id, patch: { track: true } })}>
          Turn on
        </button>
      </div>
    );
  if (!tabs.length) return <p className="td-empty">No open tabs. Start one, and its tasks show up here as you ask for them.</p>;
  return (
    <div className="tt">
      {tabs.map((t) => (
        <Card
          key={t.root.id}
          boardId={board.id}
          row={t}
          on={t.root.id === currentRootId}
          open={open.has(t.root.id)}
          onToggle={() => setOpen((o) => {
            const n = new Set(o);
            n.has(t.root.id) ? n.delete(t.root.id) : n.add(t.root.id);
            return n;
          })}
          onOpen={(stepId) => onOpen(stepId && nodes[stepId] ? (nodes[stepId] as TurnNode) : tipFrom(nodes, t.root.id))} />
      ))}
      <p className="tt-foot">
        Tasks come from each tab's chat as the agent works. Open suggestions wait for your yes.{' '}
        <button className="tt-link" onClick={() => send({ type: 'updateBoard', id: board.id, patch: { track: false } })}>
          Turn off
        </button>
      </p>
    </div>
  );
}

/** Your change, shown at once; the server's copy replaces it when it comes back. */
function optimistic(list: TrackTask[], ops: { op: Op; id?: string; step?: number }[]): TrackTask[] {
  let out = list.map((t) => ({ ...t, steps: t.steps?.map((s) => ({ ...s })) }));
  for (const { op, id, step } of ops) {
    const t = out.find((x) => x.id === id);
    if (op === 'toggle' && t) Object.assign(t, { done: !t.done, approved: true });
    if (op === 'toggleStep' && t?.steps?.[step!]) t.steps[step!].done = !t.steps[step!].done;
    if (op === 'approve' && t) t.approved = true;
    if (op === 'approveAll') out = out.map((x) => (x.dismissed ? x : { ...x, approved: true }));
    if ((op === 'dismiss' || op === 'remove') && t) t.dismissed = true;
    if (op === 'clearDone') out = out.map((x) => (x.done ? { ...x, dismissed: true } : x));
  }
  return out;
}

function Card({ row, on, open, onToggle, onOpen, boardId }: { row: ThreadRow; on: boolean; open: boolean; onToggle: () => void; onOpen: (stepId?: string) => void; boardId: string }) {
  const root = row.root;
  const tr = root.track;
  // Your clicks show at once. Each holds only until the server sends the card again, which then
  // already has it (so it's never applied twice).
  const [pending, setPending] = useState<{ base: unknown; op: Op; id?: string; step?: number }[]>([]);
  const doIt = (op: Op, id?: string, step?: number) => (setPending((p) => [...p.filter((x) => x.base === tr), { base: tr, op, id, step }]), act(root.id, op, id, undefined, step));
  const tasks = optimistic(tr?.tasks ?? [], pending.filter((x) => x.base === tr)).filter(shown);
  const [menu, setMenu] = useState<{ x: number; y: number; t: TrackTask } | null>(null);
  // Finished suggestions have nothing to approve: they sit on the list.
  const mine = tasks.filter((t) => t.approved || t.done);
  const offered = tasks.filter((t) => !t.approved && !t.done);
  const done = mine.filter((t) => t.done).length;
  const shut = !open;
  const [adding, setAdding] = useState(false);
  const busy = !!tr?.busy;
  // Done tasks and steps are hidden unless you ask to see them.
  const doneKey = `forkspace:tt-done:${root.id}`;
  const [showDone, setShowDoneRaw] = useState(() => ls.get(doneKey) === '1');
  const setShowDone = (v: boolean) => (setShowDoneRaw(v), ls.set(doneKey, v ? '1' : ''));
  // Light up a task or step the moment it's ticked, and keep it in view for that moment before it hides.
  const marks = () => new Map(tasks.flatMap((t) => [[t.id, !!t.done] as const, ...(t.steps ?? []).map((st, i) => [`${t.id}:${i}`, !!st.done] as const)]));
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const was = useRef<Map<string, boolean>>(marks());
  useEffect(() => {
    const cur = marks();
    const now = new Set<string>();
    for (const [k, d] of cur) if (d && was.current.get(k) === false) now.add(k);
    was.current = cur;
    if (!now.size) return;
    setFresh((f) => new Set([...f, ...now]));
    // Each has its own timer: a second tick soon after must not keep the first in view.
    setTimeout(() => setFresh((f) => new Set([...f].filter((k) => !now.has(k)))), 1800);
  }, [[...marks()].map(([k, d]) => `${k}${d ? 1 : 0}`).join()]);
  const seen = (t: TrackTask) => showDone || !t.done || fresh.has(t.id);
  const visible = mine.filter(seen);
  const doneSteps = mine.filter((t) => !t.done).reduce((n, t) => n + (t.steps ?? []).filter((x) => x.done).length, 0);

  const pct = mine.length ? Math.round((done / mine.length) * 100) : 0;
  const next = mine.find((t) => !t.done);
  return (
    <section className={`tt-card ${on ? 'on' : ''} ${shut ? 'shut' : ''}`} data-root={root.id}>
      <header className="tt-head">
        <button className="tt-name" onClick={onToggle} aria-expanded={open} title={open ? 'Fold this card' : 'Show its tasks'}>
          <span className="tt-chev">
            <Icon name={shut ? 'chevronRight' : 'chevronDown'} size={11} />
          </span>
          <StatusIcon kind={statusKind(row)} size={13} />
          <span className="tt-titles">
            <span className="ellipsis">{row.title}</span>
            {shut && next && <small className="ellipsis">Next: {next.text}</small>}
          </span>
        </button>
        {offered.length > 0 && <span className="tt-new" title={`${offered.length} suggested`}>{offered.length} new</span>}
        {mine.length > 0 && (
          <span className="tt-count" title={`${done} of ${mine.length} done`}>
            {done}/{mine.length}
          </span>
        )}
        {!on && (
          <button className="tt-icon" onClick={() => onOpen()} title="Go to this tab" aria-label={`Go to ${row.title}`}>
            <Icon name="external" size={12} />
          </button>
        )}
        {open && <button className={`tt-icon ${busy ? 'spin' : ''}`} onClick={() => act(root.id, 'read')} disabled={busy} title={busy ? 'Reading the chat…' : 'Read the chat again'} aria-label="Read the chat again">
          <Icon name="refresh" size={12} />
        </button>}
      </header>
      {mine.length > 0 && (
        <div className="tt-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Done">
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
      {!shut && (
        <div className="tt-body">
          {visible.length > 0 && (
            <ul className="tt-list">
              {visible.map((t) => (
                <li key={t.id} className={`tt-task ${t.done ? 'done' : ''} ${fresh.has(t.id) ? 'fresh' : ''} ${menu?.t.id === t.id ? 'menu-open' : ''}`}>
                  <div className="tt-line">
                    <button className="tt-main" onClick={() => doIt('toggle', t.id)} aria-pressed={!!t.done} title={t.done ? 'Click to mark not done' : 'Click to mark done'}>
                      <span className="tt-tick">
                        <Tick done={!!t.done} />
                      </span>
                      <span className="tt-text">
                        <span className="tt-label">{t.text}</span>
                        {t.done && t.why && <small>{t.why}</small>}
                        {!t.done && !!t.steps?.length && (
                          <small>
                            {t.steps.filter((x) => x.done).length} of {t.steps.length} steps
                          </small>
                        )}
                      </span>
                    </button>
                    <button
                      className="tt-more"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setMenu({ x: r.right, y: r.bottom + 4, t });
                      }}
                      aria-label="More"
                      title="More"
                    >
                      <Icon name="more" size={12} />
                    </button>
                  </div>
                  {!t.done && !!t.steps?.length && (
                    <ul className="tt-steps">
                      {t.steps.map((st, i) =>
                        st.done && !showDone && !fresh.has(`${t.id}:${i}`) ? null : (
                        <li key={i}>
                          <button className={`tt-step ${st.done ? 'done' : ''}`} onClick={() => doIt('toggleStep', t.id, i)} aria-pressed={!!st.done}>
                            <Tick done={!!st.done} small />
                            <span>{st.text}</span>
                          </button>
                        </li>
                        ),
                      )}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          {menu && (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              right
              onClose={() => setMenu(null)}
              items={[
                { label: menu.t.stepId ? 'Open the step that did it' : 'Open the tab', icon: 'external', onClick: () => onOpen(menu.t.stepId) },
                { label: menu.t.done ? 'Mark not done' : 'Mark done', icon: 'check', onClick: () => doIt('toggle', menu.t.id) },
                { label: 'Add to My list', icon: 'listAdd', onClick: () => addPlan(boardId, [{ text: menu.t.text, done: false }]) },
                'sep',
                { label: 'Remove', icon: 'x', danger: true, onClick: () => doIt('remove', menu.t.id) },
              ]}
            />
          )}
          {offered.length > 0 && (
            <div className="tt-offer">
              <div className="tt-offer-head">
                <span>Suggested from the chat</span>
                <span className="spacer" />
                {offered.length > 1 && (
                  <button className="tt-link" onClick={() => doIt('approveAll')}>
                    Approve all
                  </button>
                )}
              </div>
              <ul className="tt-list">
                {offered.map((t) => (
                  <li key={t.id} className={`tt-task offer ${t.done ? 'done' : ''}`}>
                    <span className="tt-tick" aria-hidden>
                      <Tick done={!!t.done} dashed />
                    </span>
                    <span className="tt-text plain" title={t.text}>
                      <span className="tt-label">{t.text}</span>
                      {!!t.steps?.length && (
                        <span className="tt-psteps">
                          {t.steps.map((st, i) => (
                            <span key={i} className={st.done ? 'done' : ''}>
                              {st.text}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                    <span className="tt-yesno">
                      <button className="yes" onClick={() => doIt('approve', t.id)} aria-label={`Approve: ${t.text}`} title="Approve">
                        <Icon name="check" size={12} />
                      </button>
                      <button className="no" onClick={() => doIt('dismiss', t.id)} aria-label={`Dismiss: ${t.text}`} title="Dismiss">
                        <Icon name="x" size={11} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {mine.length > 0 && !visible.length && !offered.length && <p className="tt-none">All {mine.length} done.</p>}
          {!tasks.length && <p className="tt-none">{busy ? 'Reading the chat…' : tr?.error ? '' : 'No tasks asked for yet.'}</p>}
          {tr?.error && !busy && (
            <p className="tt-err">
              Couldn't read the chat.{' '}
              <button className="tt-link" onClick={() => act(root.id, 'read')}>
                Try again
              </button>
            </p>
          )}
          {adding ? (
            <AddTask onAdd={(v) => act(root.id, 'add', undefined, v)} onDone={() => setAdding(false)} />
          ) : (
            <div className="tt-tools">
              <button className="tt-link" onClick={() => setAdding(true)}>
                <Icon name="plus" size={11} /> Add a task
              </button>
              {(done > 0 || doneSteps > 0) && (
                <button className="tt-link" onClick={() => setShowDone(!showDone)} aria-pressed={showDone}>
                  <Icon name={showDone ? 'chevronUp' : 'chevronDown'} size={11} />
                  {showDone ? 'Hide done' : `Show ${done || doneSteps} done${done ? '' : ` step${doneSteps === 1 ? '' : 's'}`}`}
                </button>
              )}
              {done > 0 && showDone && (
                <button className="tt-link" onClick={() => doIt('clearDone')}>
                  Clear done
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Tick({ done, dashed, small }: { done: boolean; dashed?: boolean; small?: boolean }) {
  return (
    <svg width={small ? 12 : 14} height={small ? 12 : 14} viewBox="0 0 14 14" aria-hidden className="tt-tickmark">
      {done ? (
        <>
          <circle cx="7" cy="7" r="6.25" fill="currentColor" />
          <path d="M4.4 7.1l1.8 1.8 3.5-3.6" fill="none" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={dashed ? '2.2 2' : undefined} />
      )}
    </svg>
  );
}

function AddTask({ onAdd, onDone }: { onAdd: (v: string) => void; onDone: () => void }) {
  const [v, setV] = useState('');
  const cancelled = useRef(false);
  return (
    <div className="tt-add">
      <Icon name="plus" size={11} />
      <input
        autoFocus
        value={v}
        placeholder="A task for this tab, then Enter"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => (!cancelled.current && v.trim() && onAdd(v.trim()), onDone())}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && v.trim()) (e.preventDefault(), onAdd(v.trim()), setV(''));
          if (e.key === 'Escape') (e.stopPropagation(), (cancelled.current = true), onDone());
        }}
      />
    </div>
  );
}
