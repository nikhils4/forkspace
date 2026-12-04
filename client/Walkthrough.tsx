import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FileResult, Walkthrough } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { CodeRefCtx } from './Markdown.tsx';
import { Md } from './nodes.tsx';
import { useThreadNote } from './ThreadNotes.tsx';
import { loadWalks, request, toast, useStore } from './store.ts';
import { timeAgo, useTick } from './ui.tsx';

const CodeEditor = lazy(() => import('./CodeEditor.tsx'));

// Learn this thread in depth, on demand: a walkthrough with the code on the left and the steps on
// the right. Each step is told in plain words first, then the technical detail. Around it: the big
// picture, the tables and data, every file, a glossary, and answers to questions people may ask.
// Written by Claude from the thread's work and the real code; kept until you delete it.

let openId: string | null = null;
const subs = new Set<(id: string | null) => void>();
const setOpen = (id: string | null) => {
  openId = id;
  subs.forEach((f) => f(id));
};
/** Open the walkthrough of the thread this branch belongs to. */
export const openWalk = (branchId: string) => setOpen(branchId);
addEventListener('forkspace:walk', (e) => openWalk(String((e as CustomEvent).detail)));

const build = (branchId: string) => request({ type: 'walkBuild', branchId }).catch((e: Error) => toast(e.message, 'error'));

/** A thread's walkthrough and what its writer is doing, from any branch in the thread. */
export function useWalk(branchId: string) {
  const { walks, walkStatus } = useStore();
  const thread = useThreadNote(branchId);
  useEffect(loadWalks, []);
  const walk = walks?.find((w) => w.branchId === thread.rootId);
  const st = walkStatus[thread.rootId];
  const behind = walk ? Math.max(0, thread.total - walk.stepIds.length) : 0;
  return { rootId: thread.rootId, walk, busy: !!st?.text, progress: st?.text ?? null, error: st?.error, behind, total: thread.total };
}

/** The "Learn" button on a thread's pane. */
export function LearnButton({ branchId }: { branchId: string }) {
  const { rootId, walk, busy } = useWalk(branchId);
  return (
    <button
      className={`px-learn ${walk ? 'has' : ''}`}
      onClick={() => openWalk(rootId)}
      title={walk ? 'Open the walkthrough of this thread: code on the left, steps on the right' : 'Learn this thread in depth: a walkthrough of the code, the data and how it fits'}
    >
      {busy ? <span className="spinner" /> : <Icon name="cap" size={12} />}
      <span className="px-lbl">{busy ? 'Learning…' : 'Learn'}</span>
    </button>
  );
}

type Tab = 'steps' | 'picture' | 'data' | 'files' | 'qa';
const TABS: [Tab, string][] = [
  ['steps', 'Steps'],
  ['picture', 'Big picture'],
  ['data', 'Data'],
  ['files', 'Files'],
  ['qa', 'If asked'],
];

type At = { path: string; from: number; to: number; n: number };

export function WalkSheet() {
  useTick();
  const [id, setId] = useState<string | null>(openId);
  useEffect(() => {
    subs.add(setId);
    return () => void subs.delete(setId);
  }, []);
  if (!id) return null;
  return createPortal(<Sheet key={id} branchId={id} />, document.body);
}

function Sheet({ branchId }: { branchId: string }) {
  const { branches, boards } = useStore();
  const { rootId, walk, busy, progress, error, behind, total } = useWalk(branchId);
  const [tab, setTab] = useState<Tab>('steps');
  const [i, setI] = useState(0);
  const [at, setAt] = useState<At | null>(null);
  const close = () => setOpen(null);

  const steps = walk?.steps ?? [];
  const step = steps[Math.min(i, steps.length - 1)];
  const go = (n: number) => {
    const k = Math.max(0, Math.min(steps.length - 1, n));
    setI(k);
    setTab('steps');
    const s = steps[k];
    if (s) setAt({ path: s.path, from: s.line, to: s.end ?? s.line, n: Date.now() });
  };
  // The first step shows as soon as the walkthrough is there.
  useEffect(() => {
    if (walk && !at && steps[0]) go(0);
  }, [walk?.id, walk?.at]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea');
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        close();
      } else if (!typing && tab === 'steps' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        go(i + (e.key === 'ArrowRight' ? 1 : -1));
      }
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  });

  const branch = branches[rootId];
  const boardId = branch?.boardId ?? walk?.boardId ?? '';
  const boardName = boards.find((b) => b.id === boardId)?.name ?? walk?.boardName ?? '';
  // Files are read from the thread's folder, or the project's own once the thread is gone.
  const source = branch ? branch.id : `main:${boardId}`;
  const openCode = (path: string, line?: number, end?: number) => setAt({ path: path.replace(/^\.?\//, ''), from: line ?? 1, to: end ?? line ?? 1, n: Date.now() });

  return (
    <div className="wk-bg" onClick={close}>
      <div className="wk" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Walkthrough">
        <header className="wk-head">
          <div className="wk-titles">
            <div className="ns-kicker">
              <Icon name="cap" size={13} /> Walkthrough{boardName && <span>· {boardName}</span>}
            </div>
            <b className="ellipsis">{walk?.title ?? (branch?.note?.title || 'Learn this thread')}</b>
          </div>
          <span className="spacer" />
          {walk && !busy && (
            <span className="wk-meta faint small">
              {behind ? `${behind} new step${behind === 1 ? '' : 's'} since · ` : ''}written {timeAgo(walk.at)}
              {!branch ? ' · the thread was deleted' : ''}
            </span>
          )}
          {walk && branch && (
            <button className={`btn sm ${behind ? 'primary' : 'ghost'}`} disabled={busy} onClick={() => build(rootId)} title="Read the thread and the code again, and write the walkthrough from scratch">
              {busy ? <span className="spinner" /> : <Icon name="refresh" size={13} />} {busy ? 'Writing…' : behind ? 'Update' : 'Rewrite'}
            </button>
          )}
          {walk && (
            <button
              className="icon-btn sm"
              title="Delete this walkthrough"
              aria-label="Delete"
              onClick={() => {
                if (!confirm('Delete this walkthrough?')) return;
                request({ type: 'walkDelete', id: walk.id }).catch(() => {});
                close();
              }}
            >
              <Icon name="trash" size={14} />
            </button>
          )}
          <button className="icon-btn sm" onClick={close} aria-label="Close" title="Close (Esc)">
            <Icon name="x" size={15} />
          </button>
        </header>
        {busy && walk && (
          <div className="wk-progress">
            <span className="spinner" /> {progress}
          </div>
        )}

        {!walk ? (
          <Start busy={busy} progress={progress} error={error} total={total} canBuild={!!branch} onBuild={() => build(rootId)} />
        ) : (
          <div className="wk-body">
            <Code source={source} at={at} />
            <aside className="wk-side">
              <nav className="wk-tabs">
                {TABS.map(([k, label]) => (
                  <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                    {label}
                    {k === 'steps' && <em>{steps.length}</em>}
                    {k === 'data' && walk.tables.length > 0 && <em>{walk.tables.length}</em>}
                    {k === 'files' && <em>{walk.files.length}</em>}
                  </button>
                ))}
              </nav>
              <div className="wk-scroll" key={tab}>
                <CodeRefCtx.Provider value={(p, l) => openCode(p, l)}>
                  {tab === 'steps' && step && <Steps walk={walk} i={Math.min(i, steps.length - 1)} go={go} />}
                  {tab === 'picture' && <Picture walk={walk} />}
                  {tab === 'data' && <Data walk={walk} open={openCode} />}
                  {tab === 'files' && <Files walk={walk} open={openCode} at={at?.path} />}
                  {tab === 'qa' && <Qa walk={walk} />}
                </CodeRefCtx.Provider>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}

function Start({ busy, progress, error, total, canBuild, onBuild }: { busy: boolean; progress: string | null; error?: string; total: number; canBuild: boolean; onBuild: () => void }) {
  return (
    <div className="wk-start">
      <Icon name="cap" size={28} />
      <h2>Learn this thread in depth</h2>
      <p>
        Claude reads what this thread did and the code around it, without changing anything. Then it writes a walkthrough you can step through: the code on the left, and on the right what each part does, first in plain words and
        then the technical detail.
      </p>
      <ul>
        <li>Every step points at the exact lines, in the order the code runs.</li>
        <li>The tables and data involved, with their fields, and one real example followed from start to end.</li>
        <li>Where this sits in the whole app, a file-by-file reference and a glossary of every term.</li>
        <li>The logic behind it: every rule and why, the options turned down, edge cases and what happens when things fail.</li>
        <li>Answers to the questions people are likely to ask you about it, hard ones included.</li>
      </ul>
      <p className="faint small">It is saved, and stays even after the thread is deleted. It takes a minute or two.</p>
      {busy ? (
        <div className="wk-progress inline">
          <span className="spinner" /> {progress}
        </div>
      ) : (
        <button className="btn primary" onClick={onBuild} disabled={!canBuild || !total}>
          <Icon name="spark" size={14} /> Write the walkthrough
        </button>
      )}
      {!busy && !total && <p className="faint small">Let a step finish first: there's nothing to learn yet.</p>}
      {!busy && error && <p className="wk-err small">Last try failed: {error}</p>}
    </div>
  );
}

function Steps({ walk, i, go }: { walk: Walkthrough; i: number; go: (n: number) => void }) {
  const s = walk.steps[i];
  const top = useRef<HTMLDivElement>(null);
  // Braces matter: newer browsers return a promise from scrollIntoView, and React would call it as a cleanup.
  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start' });
  }, [i]);
  return (
    <div className="wk-steps" ref={top}>
      <div className="wk-nav">
        <button className="btn sm ghost" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous step">
          <Icon name="chevronLeft" size={14} />
        </button>
        <span className="faint small">
          Step {i + 1} of {walk.steps.length} · ← →
        </span>
        <button className="btn sm" onClick={() => go(i + 1)} disabled={i === walk.steps.length - 1}>
          Next <Icon name="chevronRight" size={14} />
        </button>
      </div>
      <article className="wk-step">
        <h3>{s.title}</h3>
        <button className="wk-loc" onClick={() => go(i)} title="Show these lines">
          <Icon name="file" size={11} /> {s.path}:{s.line}
          {s.end && s.end !== s.line ? `–${s.end}` : ''}
        </button>
        <section className="wk-plain">
          <span className="wk-label">In plain words</span>
          <Md text={s.plain} />
        </section>
        <section>
          <span className="wk-label">The technical detail</span>
          <Md text={s.tech} />
        </section>
        {s.data && (
          <section>
            <span className="wk-label">The data at this point</span>
            <pre className="wk-data">{s.data}</pre>
          </section>
        )}
      </article>
      <ol className="wk-list">
        {walk.steps.map((x, k) => (
          <li key={k} className={k === i ? 'on' : ''}>
            <button onClick={() => go(k)}>
              <span className="wk-n">{k + 1}</span>
              <span className="ellipsis">{x.title}</span>
              <span className="wk-path ellipsis">{x.path.split('/').pop()}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Picture({ walk }: { walk: Walkthrough }) {
  return (
    <div className="wk-doc">
      <h3>In short</h3>
      <Md text={walk.summary} />
      <h3>Where it sits in the whole app</h3>
      <Md text={walk.place} />
      <h3>One example, start to end</h3>
      <Md text={walk.flow} />
      {walk.logic && (
        <>
          <h3>Why it works this way</h3>
          <Md text={walk.logic} />
        </>
      )}
      {walk.terms.length > 0 && (
        <>
          <h3>Words used here</h3>
          <dl className="wk-terms">
            {walk.terms.map((t) => (
              <div key={t.term}>
                <dt>{t.term}</dt>
                <dd>{t.plain}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}

function Data({ walk, open }: { walk: Walkthrough; open: (p: string, l?: number) => void }) {
  if (!walk.tables.length) return <p className="faint wk-doc">This work doesn't read or write any table or stored data.</p>;
  return (
    <div className="wk-doc">
      {walk.tables.map((t) => (
        <section key={t.name} className="wk-table">
          <header>
            <Icon name="db" size={13} />
            <b>{t.name}</b>
            {t.path && (
              <button className="wk-loc" onClick={() => open(t.path!, t.line)}>
                {t.path}
                {t.line ? `:${t.line}` : ''}
              </button>
            )}
          </header>
          <Md text={t.plain} />
          {t.use && (
            <div className="wk-use small">
              <span className="wk-label">How this work uses it</span>
              <Md text={t.use} />
            </div>
          )}
          {t.fields.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Type</th>
                  <th>Means</th>
                </tr>
              </thead>
              <tbody>
                {t.fields.map((f) => (
                  <tr key={f.name}>
                    <td>
                      <code>{f.name}</code>
                    </td>
                    <td className="faint">{f.type}</td>
                    <td>{f.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
    </div>
  );
}

function Files({ walk, open, at }: { walk: Walkthrough; open: (p: string) => void; at?: string }) {
  return (
    <ul className="wk-files">
      {walk.files.map((f) => (
        <li key={f.path} className={at === f.path ? 'on' : ''}>
          <button onClick={() => open(f.path)}>
            <code>{f.path}</code>
            <span>{f.role}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Qa({ walk }: { walk: Walkthrough }) {
  return (
    <div className="wk-doc wk-qa">
      {walk.qa.map((x, k) => (
        <details key={k} open={k === 0}>
          <summary>{x.q}</summary>
          <Md text={x.a} />
        </details>
      ))}
    </div>
  );
}

const cache = new Map<string, Promise<FileResult>>();

function Code({ source, at }: { source: string; at: At | null }) {
  const [file, setFile] = useState<FileResult | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!at) return;
    const key = `${source}|${at.path}`;
    if (!cache.has(key)) cache.set(key, request<FileResult>({ type: 'readFile', branchId: source, path: at.path }));
    let live = true;
    setErr('');
    cache.get(key)!.then(
      (f) => live && setFile(f),
      (e: Error) => {
        cache.delete(key);
        if (live) (setFile(null), setErr(e.message));
      },
    );
    return () => void (live = false);
  }, [source, at?.path]);
  const mark = useMemo(() => (at ? { from: at.from, to: at.to } : null), [at?.n]);
  const shown = file && at && file.path === at.path ? file : null;
  return (
    <section className="wk-code">
      <div className="wk-codebar">
        <Icon name="file" size={12} />
        <code className="ellipsis">{at?.path ?? 'Pick a step'}</code>
        {at && (
          <span className="faint small">
            line {at.from}
            {at.to !== at.from ? `–${at.to}` : ''}
          </span>
        )}
      </div>
      <div className="wk-codebody">
        {err ? (
          <p className="wk-msg">Couldn't open this file: {err}</p>
        ) : !shown ? (
          <p className="wk-msg">
            <span className="spinner" />
          </p>
        ) : !shown.exists ? (
          <p className="wk-msg">This file isn't there any more. It may have been moved or deleted since the walkthrough was written.</p>
        ) : shown.binary || shown.tooLarge ? (
          <p className="wk-msg">This file can't be shown here ({shown.binary ? 'not text' : 'too large'}).</p>
        ) : (
          <Suspense fallback={<p className="wk-msg"><span className="spinner" /></p>}>
            <CodeEditor path={shown.path} text={shown.text} diff={false} mark={mark} />
          </Suspense>
        )}
      </div>
    </section>
  );
}
