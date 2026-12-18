import { useEffect, useRef, useState } from 'react';
import type { Tour } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { inline } from './Markdown.tsx';
import { request } from './store.ts';
import './tour.css';

// "Walk me through it": the change as a guided tour, one stop at a time, in the order the code runs.
// Each stop is a few real lines with what they do, what to notice and sometimes a quick check.
// Written by one model call on your Mac when you ask, and kept until the change moves on.

export function useTour(nodeId: string) {
  const [state, set] = useState<{ data?: Tour; busy?: boolean; error?: string }>({});
  const turn = useRef(0);
  const run = (fresh = false) => {
    const n = ++turn.current;
    set((s) => ({ data: s.data, busy: true }));
    request<Tour>({ type: 'tour', nodeId, fresh }).then(
      (data) => n === turn.current && set({ data }),
      (e) => n === turn.current && set({ error: String(e?.message ?? e) }),
    );
  };
  return { ...state, run };
}

/** The stops, for the list on the left. */
export function TourStops({ tour, at, onPick }: { tour?: Tour; at: number; onPick: (i: number) => void }) {
  if (!tour) return null;
  const end = tour.stops.length;
  return (
    <ol className="tr-stops" aria-label="Stops">
      {tour.stops.map((s, i) => (
        <li key={i}>
          <button className={i === at ? 'on' : i < at ? 'seen' : ''} onClick={() => onPick(i)} title={`${s.file}, lines ${s.from} to ${s.to}`}>
            <span className="tr-num">{i + 1}</span>
            <span className="tr-st">
              <span className="ellipsis">{s.title}</span>
              <span className="tr-sf ellipsis">{s.file.split('/').pop()}</span>
            </span>
          </button>
        </li>
      ))}
      <li>
        <button className={at === end ? 'on' : ''} onClick={() => onPick(end)}>
          <span className="tr-num">
            <Icon name="check" size={11} />
          </span>
          <span className="tr-st">
            <span>The rest</span>
          </span>
        </button>
      </li>
    </ol>
  );
}

export function TourView({ t, at, onAt, onFile, onClose }: { t: ReturnType<typeof useTour>; at: number; onAt: (i: number) => void; onFile: (path: string) => void; onClose: () => void }) {
  const d = t.data;
  const [shown, setShown] = useState<Set<number>>(() => new Set());
  const top = useRef<HTMLDivElement>(null);
  const end = d?.stops.length ?? 0;
  const go = (i: number) => onAt(Math.max(0, Math.min(end, i)));

  // ← and → move between stops, as long as you aren't typing.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (!d || e.metaKey || e.ctrlKey || e.altKey || el.closest('input, textarea, [contenteditable="true"]')) return;
      if (e.key === 'ArrowRight' || e.key === 'j') (e.preventDefault(), go(at + 1));
      if (e.key === 'ArrowLeft' || e.key === 'k') (e.preventDefault(), go(at - 1));
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [d, at]);
  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start' });
  }, [at]);

  if (t.error)
    return (
      <div className="tr">
        <p className="ex-err">
          {t.error}{' '}
          <button className="ex-link" onClick={() => t.run()}>
            Try again
          </button>
        </p>
      </div>
    );
  if (!d)
    return (
      <div className="tr" aria-busy="true">
        <p className="tr-wait">Reading the change and planning a tour. This takes about 20 seconds.</p>
        <div className="ex-wait">
          {[92, 70, 84, 55, 76].map((w, i) => (
            <i key={i} className="sk" style={{ width: `${w}%` }} />
          ))}
        </div>
      </div>
    );

  const s = d.stops[at];
  return (
    <div className={t.busy ? 'tr dim' : 'tr'} ref={top}>
      {at === 0 && (
        <div className="tr-intro">
          <b>{d.title}</b>
          <p>{inline(d.intro)}</p>
          {!!d.left?.length && <p className="ex-stale">This change is too big to read at once. The tour doesn't cover {d.left.map((l) => (l.part ? `the end of ${l.file}` : l.file)).join(', ')}.</p>}
        </div>
      )}
      {s ? (
        <article className="tr-stop" key={at}>
          <header>
            <span className="tr-count">
              Stop {at + 1} of {end}
            </span>
            <h3>{s.title}</h3>
          </header>
          <div className="tr-code" data-path={s.file}>
            <button className="tr-where" onClick={() => onFile(s.file)} title="See this file's whole change">
              <Icon name="file" size={12} />
              <span className="ellipsis">{s.file}</span>
              <span className="faint">
                {s.from === s.to ? `line ${s.from}` : `lines ${s.from}–${s.to}`}
              </span>
            </button>
            <div className="dr">
              {s.code.map((l, i) => {
                const n = s.from + i;
                return (
                  <div key={n} className={`dr-line ${s.added.includes(n) ? 'add' : ''}`}>
                    <span className="dr-n">{n}</span>
                    <span className="dr-code">{l || ' '}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <p className="tr-say">{inline(s.say)}</p>
          {s.notice && (
            <p className="tr-notice">
              <b>Notice</b> {inline(s.notice)}
            </p>
          )}
          {s.check && (
            <div className="tr-check">
              <p>
                <b>Quick check</b> {inline(s.check.q)}
              </p>
              {shown.has(at) ? (
                <p className="tr-answer">{inline(s.check.a)}</p>
              ) : (
                <button className="ex-link" onClick={() => setShown((x) => new Set(x).add(at))}>
                  Show the answer
                </button>
              )}
            </div>
          )}
        </article>
      ) : (
        <article className="tr-stop">
          <header>
            <h3>That's the tour</h3>
          </header>
          <p className="tr-say">
            You saw {end} stop{end === 1 ? '' : 's'}. Select any code in Changes to ask about it.
          </p>
          {d.skipped.length > 0 && (
            <div className="tr-skipped">
              <b>Not on the tour</b>
              <ul>
                {d.skipped.map((x) => (
                  <li key={x.file}>
                    <button className="ex-file" onClick={() => onFile(x.file)} title={`Go to ${x.file}`}>
                      {x.file.split('/').pop()}
                    </button>
                    <span>{x.why}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p>
            <button className="ex-link" onClick={() => t.run(true)} disabled={t.busy}>
              Write the tour again
            </button>
          </p>
        </article>
      )}
      <nav className="tr-nav">
        <button className="btn sm" onClick={() => go(at - 1)} disabled={at === 0}>
          <Icon name="chevronLeft" size={12} /> Back
        </button>
        <span className="tr-dots" aria-hidden="true">
          {Array.from({ length: end + 1 }, (_, i) => (
            <i key={i} className={i === at ? 'on' : i < at ? 'seen' : ''} />
          ))}
        </span>
        {at < end ? (
          <button className="btn sm primary" onClick={() => go(at + 1)}>
            {at === end - 1 ? 'Finish' : 'Next stop'} <Icon name="chevronRight" size={12} />
          </button>
        ) : (
          <button className="btn sm" onClick={onClose}>
            See all changes
          </button>
        )}
      </nav>
    </div>
  );
}
