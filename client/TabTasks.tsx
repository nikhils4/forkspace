import { useEffect, useMemo, useRef, useState } from 'react';
import type { Board, TrackTask, TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { useReady } from './review.ts';
import { threadsOf, type ThreadRow } from './status.ts';
import { send, useStore } from './store.ts';
import { arrange, useTabLayout } from './tabOrder.ts';
import { isFinished, StatusIcon, statusKind, tipFrom } from './Workspace.tsx';

// A card per open tab: the tasks asked for in that tab's chat, ticked off as the chat finishes
// them. Claude reads the chat after every step and suggests tasks; they wait for your yes.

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

const act = (rootId: string, op: 'approve' | 'dismiss' | 'toggle' | 'remove' | 'add' | 'approveAll' | 'read' | 'clearDone', taskId?: string, text?: string) =>
  send({ type: 'track', rootId, op, ...(taskId ? { taskId } : {}), ...(text ? { text } : {}) });

const shown = (t: TrackTask) => !t.dismissed;
export const suggestionsOf = (root: TurnNode) => (root.track?.tasks ?? []).filter((t) => shown(t) && !t.approved);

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
  // The tab you're on first, then the rest in tab order.
  const ordered = [...tabs.filter((t) => t.root.id === currentRootId), ...tabs.filter((t) => t.root.id !== currentRootId)];
  return (
    <div className="tt">
      {ordered.map((t) => (
        <Card key={t.root.id} row={t} on={t.root.id === currentRootId} onOpen={(stepId) => onOpen(stepId && nodes[stepId] ? (nodes[stepId] as TurnNode) : tipFrom(nodes, t.root.id))} />
      ))}
      <p className="tt-foot">
        Claude reads each tab after every step. Suggestions wait for your yes.{' '}
        <button className="tt-link" onClick={() => send({ type: 'updateBoard', id: board.id, patch: { track: false } })}>
          Turn off
        </button>
      </p>
    </div>
  );
}

function Card({ row, on, onOpen }: { row: ThreadRow; on: boolean; onOpen: (stepId?: string) => void }) {
  const root = row.root;
  const tr = root.track;
  const tasks = (tr?.tasks ?? []).filter(shown);
  const mine = tasks.filter((t) => t.approved);
  const offered = tasks.filter((t) => !t.approved);
  const done = mine.filter((t) => t.done).length;
  const key = `forkspace:tt-shut:${root.id}`;
  const [shut, setShutRaw] = useState(() => ls.get(key) === '1');
  const setShut = (v: boolean) => (setShutRaw(v), ls.set(key, v ? '1' : ''));
  const [adding, setAdding] = useState(false);
  const busy = !!tr?.busy;
  // Light up a task the moment Claude ticks it.
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const was = useRef<Map<string, boolean>>(new Map(tasks.map((t) => [t.id, !!t.done])));
  useEffect(() => {
    const now = new Set<string>();
    for (const t of tasks) if (t.done && was.current.get(t.id) === false) now.add(t.id);
    was.current = new Map(tasks.map((t) => [t.id, !!t.done]));
    if (!now.size) return;
    setFresh(now);
    const id = setTimeout(() => setFresh(new Set()), 1600);
    return () => clearTimeout(id);
  }, [tasks.map((t) => `${t.id}${t.done ? 1 : 0}`).join()]);

  const pct = mine.length ? Math.round((done / mine.length) * 100) : 0;
  return (
    <section className={`tt-card ${on ? 'on' : ''} ${shut ? 'shut' : ''}`} data-root={root.id}>
      <header className="tt-head">
        <button className="tt-fold" onClick={() => setShut(!shut)} aria-expanded={!shut} aria-label={shut ? 'Show tasks' : 'Hide tasks'}>
          <Icon name={shut ? 'chevronRight' : 'chevronDown'} size={11} />
        </button>
        <button className="tt-name" onClick={() => onOpen()} title={`Open ${row.title}`}>
          <StatusIcon kind={statusKind(row)} size={13} />
          <span className="ellipsis">{row.title}</span>
        </button>
        {offered.length > 0 && <span className="tt-new" title={`${offered.length} suggested`}>{offered.length} new</span>}
        {mine.length > 0 && (
          <span className="tt-count" title={`${done} of ${mine.length} done`}>
            {done}/{mine.length}
          </span>
        )}
        <button className={`tt-icon ${busy ? 'spin' : ''}`} onClick={() => act(root.id, 'read')} disabled={busy} title={busy ? 'Reading the chat…' : 'Read the chat again'} aria-label="Read the chat again">
          <Icon name="refresh" size={12} />
        </button>
      </header>
      {mine.length > 0 && (
        <div className="tt-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Done">
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
      {!shut && (
        <div className="tt-body">
          {mine.length > 0 && (
            <ul className="tt-list">
              {mine.map((t) => (
                <li key={t.id} className={`tt-task ${t.done ? 'done' : ''} ${fresh.has(t.id) ? 'fresh' : ''}`}>
                  <button className="tt-tick" onClick={() => act(root.id, 'toggle', t.id)} aria-label={t.done ? 'Mark not done' : 'Mark done'} aria-pressed={!!t.done} title={t.done ? 'Mark not done' : 'Mark done'}>
                    <Tick done={!!t.done} />
                  </button>
                  <button className="tt-text" onClick={() => onOpen(t.stepId)} title={t.done && t.why ? `Done: ${t.why}` : t.text}>
                    <span className="tt-label">{t.text}</span>
                    {t.done && t.why && <small>{t.why}</small>}
                  </button>
                  <button className="tt-x" onClick={() => act(root.id, 'remove', t.id)} aria-label="Remove" title="Remove">
                    <Icon name="x" size={10} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {offered.length > 0 && (
            <div className="tt-offer">
              <div className="tt-offer-head">
                <span>Suggested from the chat</span>
                <span className="spacer" />
                {offered.length > 1 && (
                  <button className="tt-link" onClick={() => act(root.id, 'approveAll')}>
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
                    <span className="tt-text plain" title={t.done && t.why ? `Already done: ${t.why}` : t.text}>
                      {t.text}
                      {t.done && <small>Already done{t.why ? `: ${t.why}` : ''}</small>}
                    </span>
                    <span className="tt-yesno">
                      <button className="yes" onClick={() => act(root.id, 'approve', t.id)} aria-label={`Approve: ${t.text}`} title="Approve">
                        <Icon name="check" size={12} />
                      </button>
                      <button className="no" onClick={() => act(root.id, 'dismiss', t.id)} aria-label={`Dismiss: ${t.text}`} title="Dismiss">
                        <Icon name="x" size={11} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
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
              {done > 0 && (
                <button className="tt-link" onClick={() => act(root.id, 'clearDone')}>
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

function Tick({ done, dashed }: { done: boolean; dashed?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="tt-tickmark">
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
