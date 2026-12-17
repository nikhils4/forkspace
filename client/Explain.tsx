import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Explained } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { inline } from './Markdown.tsx';
import { request } from './store.ts';
import './explain.css';

// Explain, on a click: the whole change, one file, or where an agent has got to. Written by a
// small model call on your Mac only when you ask, and kept until what it explains changes.

type Scope = Explained['scope'];
type Of<S extends Scope> = Extract<Explained, { scope: S }>;

export function useExplain<S extends Scope>(nodeId: string, scope: S, file?: string) {
  const [state, set] = useState<{ data?: Of<S>; busy?: boolean; error?: string }>({});
  const turn = useRef(0);
  const run = (fresh = false) => {
    const n = ++turn.current;
    set((s) => ({ data: s.data, busy: true }));
    request<Of<S>>({ type: 'explain', nodeId, scope, file, fresh }).then(
      (data) => n === turn.current && set({ data }),
      (e) => n === turn.current && set({ error: String(e?.message ?? e) }),
    );
  };
  const clear = () => (turn.current++, set({}));
  return { ...state, run, clear, open: !!(state.data || state.busy || state.error) };
}

function Waiting({ lines = 3 }: { lines?: number }) {
  return (
    <div className="ex-wait" aria-busy="true" aria-label="Writing the explanation">
      {[92, 78, 60, 85].slice(0, lines).map((w, i) => (
        <i key={i} className="sk" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

function Failed({ error, again }: { error: string; again: () => void }) {
  return (
    <p className="ex-err">
      {error}{' '}
      <button className="ex-link" onClick={again}>
        Try again
      </button>
    </p>
  );
}

/** What didn't fit: this explanation doesn't cover it, so it says which files. */
function NotRead({ left, onFile }: { left: NonNullable<Of<'changes'>['left']>; onFile: (path: string) => void }) {
  return (
    <p className="ex-stale">
      This change is too big to read at once. Not covered here:{' '}
      <span className="ex-files">
        {left.slice(0, 12).map((l) => (
          <button key={l.file} className="ex-file" onClick={() => onFile(l.file)} title={`Go to ${l.file}`}>
            {l.part ? 'the end of ' : ''}
            {l.file.split('/').pop()}
          </button>
        ))}
        {left.length > 12 && <span>and {left.length - 12} more</span>}
      </span>
    </p>
  );
}

/** The whole change in plain words: what it does, its parts, and what deserves a careful look. */
export function ChangesExplained({ ex, stale, onFile }: { ex: ReturnType<typeof useExplain<'changes'>>; stale: boolean; onFile: (path: string) => void }) {
  const d = ex.data;
  return (
    <section className="ex ex-changes" aria-label="These changes, explained">
      <header className="ex-head">
        <Icon name="spark" size={13} />
        <b>In plain words</b>
        <span className="spacer" />
        {d && !ex.busy && (
          <button className="ex-link" onClick={() => ex.run(true)} title="Write it again">
            {stale ? 'Update' : 'Again'}
          </button>
        )}
        <button className="icon-btn sm" onClick={ex.clear} aria-label="Hide the explanation" title="Hide">
          <Icon name="x" size={12} />
        </button>
      </header>
      {ex.error ? (
        <Failed error={ex.error} again={() => ex.run()} />
      ) : !d ? (
        <Waiting lines={4} />
      ) : (
        <div className={ex.busy ? 'ex-body dim' : 'ex-body'}>
          {stale && !ex.busy && <p className="ex-stale">The changes have moved on since this was written.</p>}
          <p className="ex-sum">{inline(d.summary)}</p>
          {!!d.left?.length && <NotRead left={d.left} onFile={onFile} />}
          {d.parts.length > 0 && (
            <ol className="ex-parts">
              {d.parts.map((p, i) => (
                <li key={i}>
                  <b>{p.title}</b>
                  <span>{inline(p.what)}</span>
                  {p.files.length > 0 && (
                    <span className="ex-files">
                      {p.files.map((f) => (
                        <button key={f} className="ex-file" onClick={() => onFile(f)} title={`Go to ${f}`}>
                          {f.split('/').pop()}
                        </button>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
          {d.look.length > 0 && (
            <div className="ex-look">
              <b>Worth a careful look</b>
              <ul>
                {d.look.map((l, i) => (
                  <li key={i}>
                    <button className="ex-file" onClick={() => onFile(l.file)} title={`Go to ${l.file}`}>
                      {l.file.split('/').pop()}
                    </button>
                    <span>{inline(l.note)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** One file's change, explained under its name. */
export function FileExplained({ ex }: { ex: ReturnType<typeof useExplain<'file'>> }) {
  const d = ex.data;
  return (
    <div className="ex ex-file-box">
      {ex.error ? (
        <Failed error={ex.error} again={() => ex.run()} />
      ) : !d ? (
        <Waiting lines={2} />
      ) : (
        <>
          <p className="ex-sum">{inline(d.summary)}</p>
          {d.cut && <p className="ex-stale">This file's change is very long. Only its start was read.</p>}
          {d.points.length > 1 && (
            <ul className="ex-points">
              {d.points.map((p, i) => (
                <li key={i}>{inline(p)}</li>
              ))}
            </ul>
          )}
          {d.look.map((l, i) => (
            <p key={i} className="ex-warn">
              <b>Check</b> {inline(l)}
            </p>
          ))}
        </>
      )}
      <button className="icon-btn sm ex-x" onClick={ex.clear} aria-label="Hide the explanation" title="Hide">
        <Icon name="x" size={11} />
      </button>
    </div>
  );
}

/** "Explain" on an agent: what was asked, what it has done, where it stands, what it needs. */
export function ThreadExplainButton({ nodeId, version }: { nodeId: string; /** Changes when the agent has done more. */ version: string }) {
  const ex = useExplain(nodeId, 'thread');
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const seen = useRef(version);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const close = () => (setAt(null), ex.clear());
  useEffect(() => {
    if (!at) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close());
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && close();
    addEventListener('keydown', key, true);
    addEventListener('mousedown', down);
    return () => (removeEventListener('keydown', key, true), removeEventListener('mousedown', down));
  }, [at]);
  // Keep the whole box on screen.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !at) return;
    const r = el.getBoundingClientRect();
    const x = Math.max(8, Math.min(at.x, innerWidth - r.width - 8));
    if (x !== at.x) setAt({ ...at, x });
  }, [at, ex.data]);
  const d = ex.data;
  const stale = !!d && seen.current !== version;
  return (
    <>
      <button
        ref={btn}
        className={`px-review px-explain ${at ? 'on' : ''}`}
        onClick={(e) => {
          if (at) return close();
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom + 6 });
          seen.current = version;
          ex.run();
        }}
        title="Explain what this agent was asked, what it has done and where it stands"
      >
        <Icon name="spark" size={12} />
        <span className="px-lbl">Explain</span>
      </button>
      {at && (
        <div ref={box} className="ex ex-pop" style={{ left: at.x, top: at.y }} role="dialog" aria-label="This agent, explained">
          {ex.error ? (
            <Failed error={ex.error} again={() => ex.run()} />
          ) : !d ? (
            <Waiting lines={4} />
          ) : (
            <div className={ex.busy ? 'ex-body dim' : 'ex-body'}>
              <h4>You asked</h4>
              <p>{inline(d.asked)}</p>
              {d.done.length > 0 && (
                <>
                  <h4>So far</h4>
                  <ul className="ex-points">
                    {d.done.map((p, i) => (
                      <li key={i}>{inline(p)}</li>
                    ))}
                  </ul>
                </>
              )}
              <h4>Now</h4>
              <p>{inline(d.now)}</p>
              {d.needs.trim() && (
                <p className="ex-warn">
                  <b>Needs you</b> {inline(d.needs)}
                </p>
              )}
              {stale && !ex.busy && (
                <button className="ex-link" onClick={() => ((seen.current = version), ex.run())}>
                  It has done more since. Update
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
