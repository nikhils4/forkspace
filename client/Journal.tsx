import { useEffect, useMemo, useState } from 'react';
import type { Board, JournalEntry } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { Md } from './nodes.tsx';
import { putJournal, request, send, toast, useStore } from './store.ts';
import { openStep } from './saved.ts';
import { useTick } from './ui.tsx';
import { DiagramCard, asDiagram } from './Diagram.tsx';

// The journal: concepts and decisions the agents noted while they coded, kept by date.
// Live diagrams are kept too, so you can come back to how a piece fits together.
// Old Learn lessons sit in here too, as older entries.

const KIND: Record<JournalEntry['kind'], string> = { concept: 'Concept', decision: 'Decision', lesson: 'Lesson', diagram: 'How it works' };

function dayOf(at: number) {
  const d = new Date(at);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}
const timeOf = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const PAGE = 200;

export function JournalPage(_: { board?: Board }) {
  useTick();
  const { journal, boards, nodes } = useStore();
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<string>('all');
  const [kind, setKind] = useState<'all' | 'lost' | JournalEntry['kind']>('all');
  // Drawn a part at a time; the search and the count are over all of them.
  const [most, setMost] = useState(PAGE);
  useEffect(() => setMost(PAGE), [q, only, kind]);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    request<JournalEntry[]>({ type: 'journal' }).then((l) => putJournal(l ?? []), () => toast('Could not load the journal', 'error'));
  }, []);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(
    () =>
      (journal ?? []).filter(
        (e) =>
          (only === 'all' || e.boardId === only) &&
          (kind === 'all' || (kind === 'lost' ? e.mark === 'lost' : e.kind === kind)) &&
          words.every((w) => `${e.title}\n${e.text}\n${e.diagram?.remember ?? ''}\n${e.files.join(' ')}`.toLowerCase().includes(w)),
      ),
    [journal, only, kind, q],
  );
  const days: [string, JournalEntry[]][] = [];
  for (const e of shown.slice(0, most)) {
    const d = dayOf(e.at);
    if (days.at(-1)?.[0] === d) days.at(-1)![1].push(e);
    else days.push([d, [e]]);
  }
  const projects = boards.filter((b) => !b.home && journal?.some((e) => e.boardId === b.id));
  const gone = !!journal?.some((e) => !boards.some((b) => b.id === e.boardId));
  const nameOf = (id: string) => boards.find((b) => b.id === id)?.name ?? 'A removed project';
  const kinds = (['concept', 'decision', 'diagram', 'lesson', 'lost'] as const).filter((k) => journal?.some((e) => (k === 'lost' ? e.mark === 'lost' : e.kind === k)));

  return (
    <div className="jr-page">
      <div className="notes-head">
        <div className="lib-count">
          <b>{shown.length}</b> entr{shown.length === 1 ? 'y' : 'ies'}
        </div>
        <div className="code-search lib-search">
          <Icon name="search" size={14} />
          <input value={q} placeholder="Search what you learned…" onChange={(e) => setQ(e.target.value)} />
        </div>
        {projects.length + (gone ? 1 : 0) > 1 && (
          <select className="jr-project" value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Project">
            <option value="all">All projects</option>
            {projects.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {kinds.length > 1 && (
        <div className="notes-filter" role="tablist">
          {(['all', ...kinds] as const).map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : k === 'lost' ? 'Not clear yet' : k === 'diagram' ? KIND[k] : `${KIND[k]}s`}
            </button>
          ))}
        </div>
      )}

      {journal && !journal.length && (
        <div className="jr-empty">
          <Icon name="cap" size={18} />
          <p>Nothing here yet. While agents code they note the concepts they use and the decisions they make. Those land here, by date, so you can come back to them.</p>
        </div>
      )}
      {journal && journal.length > 0 && !shown.length && <p className="jr-none faint">Nothing matches.</p>}

      {days.map(([day, list]) => (
        <section key={day} className="jr-day">
          <h3>{day}</h3>
          {list.map((e) => {
            const d = e.kind === 'diagram' ? asDiagram(e.diagram) : null;
            const long = !!d || e.kind === 'lesson' || e.text.length > 360;
            const isOpen = !long || open[e.id];
            const step = e.nodeId ? nodes[e.nodeId] : undefined;
            return (
              <article key={e.id} className={`jr-entry k-${e.kind}`}>
                <div className="jr-top">
                  <span className={`jr-kind k-${e.kind}`}>{KIND[e.kind]}</span>
                  <b className="jr-title">{e.title}</b>
                  <div className="jr-acts">
                  {e.nodeId && nodes[e.nodeId] && (
                    <button onClick={() => openStep(e.nodeId!)} title="Open the step this came from">
                      <Icon name="chevronRight" size={11} /> Open the step
                    </button>
                  )}
                  <button onClick={() => send({ type: 'deleteJournal', id: e.id })} title="Remove from the journal">
                    <Icon name="trash" size={11} /> Remove
                  </button>
                </div>
                  <span className="jr-meta faint">
                    {only === 'all' && `${nameOf(e.boardId)} · `}
                    {timeOf(e.at)}
                  </span>
                </div>
                {isOpen && d ? (
                  <DiagramCard d={d} src={step?.kind === 'turn' ? { branchId: step.branchId, cwd: boards.find((b) => b.id === e.boardId)?.cwd } : undefined} />
                ) : isOpen ? (
                  <div className="jr-text">
                    <Md text={e.text} />
                  </div>
                ) : (
                  <>
                    {d && <div className={d.remember ? 'jr-text' : 'jr-text faint'}>{d.remember ?? e.text}</div>}
                    <button className="jr-more" onClick={() => setOpen({ ...open, [e.id]: true })}>
                      {d?.remember ? 'Show the card' : d ? 'Show the diagram' : 'Read'}
                    </button>
                  </>
                )}
                {e.files.length > 0 && (
                  <div className="jr-files">
                    {e.files.map((f) => (
                      <button key={f} onClick={() => navigator.clipboard?.writeText(f).then(() => toast('Path copied'))} title="Copy the path">
                        <Icon name="file" size={11} /> {f}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      ))}
      {shown.length > most && (
        <button className="btn sm ghost" onClick={() => setMost(most + PAGE)}>
          Show older ({shown.length - most} more)
        </button>
      )}
    </div>
  );
}
