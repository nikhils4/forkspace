import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Branch, Diagram, NoteStats, TurnNode } from '../shared/types.ts';
import { NOTE_SHAPE } from '../shared/types.ts';
import { DiagramCard, type CodeSource } from './Diagram.tsx';
import { Icon } from './icons.tsx';
import { CodeRefCtx } from './Markdown.tsx';
import { Md } from './nodes.tsx';
import { request, toast, useStore } from './store.ts';
import { timeAgo, useTick } from './ui.tsx';
import { isTurn } from './tree.ts';

// Thread notes: one summary per thread, of its big ideas, written like a PRD (the problem, what changes
// for people, key decisions, how it ended, learnings, then technical details with diagrams and the work
// in numbers), brought up to date when you open it. Code in it, and boxes in its diagrams, link to the file.
// When a thread is deleted, its note (if one was written) moves to Concepts.

type Open = { branchId: string } | { conceptId: string } | null;
let openState: Open = null;
const subs = new Set<(o: Open) => void>();
const setOpen = (o: Open) => {
  openState = o;
  subs.forEach((f) => f(o));
};
export const openThreadNote = (branchId: string) => setOpen({ branchId });
export const openConcept = (conceptId: string) => setOpen({ conceptId });

let codeOpener: (boardId: string, path: string, line?: number) => void = () => {};
/** How a `path:line` in a note opens: set once by the app. */
export const setCodeOpener = (fn: typeof codeOpener) => (codeOpener = fn);

/** Is this step where its thread (branch) starts? Its note hangs above it. */
export function startsThread(node: TurnNode, nodes: Record<string, unknown>) {
  const parent = node.parentId ? (nodes[node.parentId] as TurnNode | undefined) : undefined;
  return !parent || parent.branchId !== node.branchId;
}

/**
 * A thread's one note, wherever you look from (any card or branch in it): the note lives on the
 * branch of the thread's first card and covers every branch. Also says how many finished steps
 * aren't in it yet.
 */
export function useThreadNote(branchId: string) {
  const { nodes, branches } = useStore();
  return useMemo(() => {
    const turns = Object.values(nodes).filter(isTurn);
    const byId = new Map(turns.map((t) => [t.id, t]));
    const first = turns.filter((t) => t.branchId === branchId).sort((a, b) => a.createdAt - b.createdAt)[0];
    let root = first;
    for (let p = root && byId.get(root.parentId ?? ''); p; p = byId.get(p.parentId ?? '')) root = p;
    const rootId = root?.branchId ?? branchId;
    // Every finished step under the thread's first card.
    const kids = new Map<string, string[]>();
    for (const t of turns) if (t.parentId) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t.id]);
    const done: string[] = [];
    const walk = (id: string) => {
      const t = byId.get(id);
      if (!t) return;
      if (t.status !== 'running' && t.status !== 'waiting') done.push(id);
      for (const k of kids.get(id) ?? []) walk(k);
    };
    if (root) walk(root.id);
    const branch = branches[rootId];
    const note = branch?.note;
    const behind = !note || (note.markdown && note.shape !== NOTE_SHAPE) ? done.length : note.stepIds ? done.filter((id) => !note.stepIds!.includes(id)).length : Math.max(0, done.length - note.steps);
    return { rootId, branch, note, behind, total: done.length };
  }, [nodes, branches, branchId]);
}

const sync = (branchId: string, mode: 'sync' | 'rewrite') => request({ type: 'refreshNote', branchId, mode }).catch((e: Error) => toast(e.message, 'error'));

const copy = (text: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast('Copied'),
    () => toast('Could not copy', 'error'),
  );

/** A note opens with "**Now:** …" and "**Next:** …": pulled out to show as a status block. */
export function splitStatus(md: string) {
  let now = '';
  let next = '';
  const rest = md
    .split('\n')
    .filter((l) => {
      const m = l.match(/^\s*\*\*(Now|Next):\*\*\s*(.+)$/i);
      if (!m) return true;
      if (m[1].toLowerCase() === 'now') now = m[2].trim();
      else next = m[2].trim();
      return false;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  return { now, next, rest };
}

/** How many lines a section of the summary has ("## Decisions": its bullets). */
const linesUnder = (md: string, heading: string) => {
  const at = md.search(new RegExp(`^##\\s+${heading}\\s*$`, 'im'));
  if (at < 0) return 0;
  const body = md.slice(at).split('\n').slice(1);
  const end = body.findIndex((l) => /^#{1,2}\s/.test(l));
  return (end < 0 ? body : body.slice(0, end)).filter((l) => /^\s*[-*]\s+\S/.test(l)).length;
};

/** At the top of the chat: the chat's summary in one click. What happened, what was decided, how it's built. */
export function SummaryChip({ branchId }: { branchId: string }) {
  useTick();
  const { rootId, note: n, behind, total } = useThreadNote(branchId);
  if (!total && !n?.markdown) return null;
  const decided = n?.markdown ? linesUnder(n.markdown, 'Key decisions') || linesUnder(n.markdown, 'Decisions') : 0;
  const status = n?.busy ? 'Catching up with the latest step…' : !n?.markdown ? 'Not written yet. Click to write it.' : behind ? `${behind} new step${behind === 1 ? '' : 's'} not in it yet. Opening it catches up.` : `Up to date · ${timeAgo(n.updatedAt)}`;
  return (
    <button className={`px-summary ${behind && !n?.busy ? 'behind' : ''}`} onClick={() => openThreadNote(rootId)} title={`What happened in this chat, what was decided and why, in plain words. ${status}`}>
      {n?.busy ? <span className="spinner" /> : <Icon name="note" size={12} />}
      <span className="px-lbl">Summary</span>
      {decided > 0 && <span className="px-summary-n">{decided} decision{decided === 1 ? '' : 's'}</span>}
    </button>
  );
}

export function NoteSheet() {
  useTick();
  const [o, setO] = useState<Open>(openState);
  const { branches, concepts, boards } = useStore();
  const thread = useThreadNote(o && 'branchId' in o ? o.branchId : '');
  // Opening notes that are behind brings them up to date on its own (once per open).
  const autoSynced = useRef<string | null>(null);
  useEffect(() => {
    if (!o || !('branchId' in o)) {
      autoSynced.current = null;
      return;
    }
    if (autoSynced.current === thread.rootId || thread.note?.busy || !thread.behind) return;
    autoSynced.current = thread.rootId;
    sync(thread.rootId, 'sync');
  }, [o, thread.rootId, thread.behind, thread.note?.busy]);
  useEffect(() => {
    subs.add(setO);
    return () => void subs.delete(setO);
  }, []);
  useEffect(() => {
    if (!o) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        setOpen(null);
      }
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [!!o]);
  if (!o) return null;

  const branch = 'branchId' in o ? thread.branch : undefined;
  const doc = 'conceptId' in o ? concepts.find((c) => c.id === o.conceptId) : undefined;
  const kept = branch ? concepts.find((c) => c.branchId === branch.id) : undefined;
  const note = branch?.note;
  const boardId = branch?.boardId ?? doc?.boardId ?? '';
  const boardName = boards.find((b) => b.id === boardId)?.name ?? doc?.boardName ?? '';
  const markdown = note?.markdown ?? doc?.markdown ?? '';
  const title = note?.title || doc?.title || 'Summary';
  if (!branch && !doc) return null;

  const openCode = (path: string, line?: number) => {
    setOpen(null);
    codeOpener(boardId, path, line);
  };

  return createPortal(
    <div className="note-sheet-bg" onClick={() => setOpen(null)}>
      <article className="note-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="ns-head">
          <div className="ns-kicker">
            <Icon name={doc ? 'spark' : 'note'} size={13} /> {doc ? 'Concept' : 'Summary of this chat'}
            {boardName && <span>· {boardName}</span>}
          </div>
          <div className="ns-actions">
            {branch && (note?.busy || thread.behind > 0 || note?.error) && (
              <button className="btn sm primary" disabled={note?.busy} onClick={() => sync(branch.id, 'sync')} title="Add the steps that aren't in the summary yet">
                {note?.busy ? <span className="spinner" /> : <Icon name="refresh" size={13} />} {note?.busy ? 'Syncing…' : thread.behind ? `Sync ${thread.behind} new` : 'Try again'}
              </button>
            )}
            {branch && !note?.busy && (
              <button className="btn sm ghost" onClick={() => sync(branch.id, 'rewrite')} title="Write the summary again from scratch, from every step in the chat">
                Rewrite
              </button>
            )}
            {branch && markdown && (
              <button
                className={`btn sm ${kept ? 'ghost' : ''}`}
                onClick={() =>
                  request({ type: 'keepNote', branchId: branch.id }).then(
                    () => toast(kept ? 'Concepts copy updated' : 'Kept in Concepts. It stays in sync while the chat lives'),
                    (e: Error) => toast(e.message, 'error'),
                  )
                }
              >
                <Icon name={kept ? 'check' : 'bookmark'} size={13} /> {kept ? 'In Concepts' : 'Keep in Concepts'}
              </button>
            )}
            {markdown && (
              <button className="icon-btn sm" onClick={() => copy(markdown)} title="Copy as markdown" aria-label="Copy">
                <Icon name="copy" size={14} />
              </button>
            )}
            {doc && (
              <button
                className="icon-btn sm"
                title="Delete from Concepts"
                aria-label="Delete"
                onClick={() => {
                  if (!confirm('Delete this from Concepts?')) return;
                  request({ type: 'deleteConcept', id: doc.id }).catch(() => {});
                  setOpen(null);
                }}
              >
                <Icon name="trash" size={14} />
              </button>
            )}
            <button className="icon-btn sm" onClick={() => setOpen(null)} aria-label="Close" title="Close (Esc)">
              <Icon name="x" size={15} />
            </button>
          </div>
        </header>
        <div className="ns-meta faint small">
          {note?.busy
            ? 'Updating with the latest steps…'
            : note
              ? thread.behind
                ? `${thread.behind} of ${thread.total} steps aren't in the summary yet · updated ${timeAgo(note.updatedAt)}`
                : `Up to date with all ${thread.total} step${thread.total === 1 ? '' : 's'} · updated ${timeAgo(note.updatedAt)}`
              : doc
                ? `${doc.steps} step${doc.steps === 1 ? '' : 's'} · kept ${timeAgo(doc.at)}${branches[doc.branchId] ? '' : ' · the thread was deleted'}`
                : ''}
          {note?.error && <span className="ns-error"> · Last update failed: {note.error}</span>}
        </div>
        <div className="ns-body">
          {markdown ? (
            <CodeRefCtx.Provider value={openCode}>
              {(() => {
                const { now, next, rest } = splitStatus(markdown.startsWith('# ') ? markdown : `# ${title}\n\n${markdown}`);
                const h1 = rest.match(/^# .*\n?/)?.[0] ?? '';
                return (
                  <>
                    {h1 && <Md text={h1} />}
                    {(now || next) && (
                      <div className="ns-status">
                        {now && (
                          <div className="ns-st now">
                            <span>Now</span>
                            <Md text={now} />
                          </div>
                        )}
                        {next && (
                          <div className="ns-st next">
                            <span>Next</span>
                            <Md text={next} />
                          </div>
                        )}
                      </div>
                    )}
                    <NoteBody text={rest.slice(h1.length)} diagrams={note?.diagrams ?? doc?.diagrams ?? []} stats={note?.stats ?? doc?.stats} src={branch ? { branchId: branch.id, cwd: branch.cwd } : undefined} />
                  </>
                );
              })()}
            </CodeRefCtx.Provider>
          ) : (
            <div className="ns-empty">
              <span className="spinner" /> Writing the summary of this chat…
            </div>
          )}
        </div>
      </article>
    </div>,
    document.body,
  );
}

const fmtTime = (ms: number) => {
  const m = Math.round(ms / 60000);
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60 ? `${m % 60}m` : ''}`.trim();
  return `${Math.round(h / 24)}d`;
};
const fmtN = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** The work in numbers: totals, and one bar per step, lines added above the line and removed below. */
function WorkInNumbers({ stats }: { stats: NoteStats }) {
  const [hover, setHover] = useState<number | null>(null);
  const steps = stats.steps;
  const top = Math.max(1, ...steps.map((s) => s.added));
  const bottom = Math.max(1, ...steps.map((s) => s.removed));
  // The baseline sits where added and removed share the height fairly, never squashing either side flat.
  const split = Math.min(0.78, Math.max(0.5, top / (top + bottom)));
  const W = 100;
  const H = 120;
  const base = H * split;
  const gap = steps.length > 30 ? 0.3 : 0.8;
  const bw = W / Math.max(steps.length, 6);
  const h = hover != null ? steps[hover] : undefined;
  return (
    <section className="nn">
      <div className="nn-figs">
        <div>
          <b>{steps.length}</b>
          <span>{steps.length === 1 ? 'step' : 'steps'}</span>
        </div>
        <div>
          <b>{stats.files}</b>
          <span>{stats.files === 1 ? 'file' : 'files'}</span>
        </div>
        <div>
          <b>
            <i className="add">+{fmtN(stats.added)}</i> <i className="del">−{fmtN(stats.removed)}</i>
          </b>
          <span>lines</span>
        </div>
        <div>
          <b>{fmtTime(stats.workMs)}</b>
          <span>agent time{stats.spanMs > stats.workMs * 1.5 ? ` over ${fmtTime(stats.spanMs)}` : ''}</span>
        </div>
      </div>
      {steps.length > 1 && (stats.added > 0 || stats.removed > 0) && (
        <div className="nn-chart" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label="Lines changed in each step">
            <line x1="0" x2={W} y1={base} y2={base} className="nn-base" />
            {steps.map((s, i) => {
              const x = i * bw + gap / 2;
              const up = (s.added / top) * (base - 4);
              const dn = (s.removed / bottom) * (H - base - 4);
              return (
                <g key={s.id} className={`${hover === i ? 'on' : ''} ${s.failed ? 'failed' : ''}`} onMouseEnter={() => setHover(i)}>
                  <rect x={i * bw} y={0} width={bw} height={H} className="nn-hit" />
                  {s.added > 0 && <rect x={x} y={base - Math.max(up, 1)} width={Math.max(bw - gap, 0.4)} height={Math.max(up, 1)} rx={0.6} className="nn-add" />}
                  {s.removed > 0 && <rect x={x} y={base} width={Math.max(bw - gap, 0.4)} height={Math.max(dn, 1)} rx={0.6} className="nn-del" />}
                  {!s.added && !s.removed && <rect x={x} y={base - 0.6} width={Math.max(bw - gap, 0.4)} height={1.2} className="nn-none" />}
                </g>
              );
            })}
          </svg>
          <div className="nn-cap">
            {h ? (
              <>
                <span className="ellipsis">
                  Step {hover! + 1}: {h.label}
                </span>
                <span className="nn-cap-n">
                  {h.failed ? 'failed · ' : ''}
                  {h.files} {h.files === 1 ? 'file' : 'files'} · <i className="add">+{h.added}</i> <i className="del">−{h.removed}</i>
                </span>
              </>
            ) : (
              <span>Lines changed in each step. Rest on a bar for its step</span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const MARKER = /^\[\[diagram (\d+)\]\]$/;

/** The summary's text, with its diagrams drawn where it placed them and the numbers at the top of the technical part. */
function NoteBody({ text, diagrams, stats, src }: { text: string; diagrams: Diagram[]; stats?: NoteStats; src?: CodeSource }) {
  const parts = useMemo(() => {
    const out: ({ md: string } | { d: Diagram } | { stats: true })[] = [];
    let buf: string[] = [];
    const flush = () => {
      if (buf.join('').trim()) out.push({ md: buf.join('\n') });
      buf = [];
    };
    let statsPlaced = false;
    for (const line of text.split('\n')) {
      const m = line.trim().match(MARKER);
      if (m) {
        const d = diagrams[Number(m[1]) - 1];
        if (d) {
          flush();
          out.push({ d });
        }
        continue;
      }
      buf.push(line);
      if (!statsPlaced && /^##\s+Technical details\s*$/i.test(line.trim())) {
        flush();
        if (stats?.steps.length) out.push({ stats: true });
        statsPlaced = true;
      }
    }
    flush();
    if (!statsPlaced && stats?.steps.length) out.push({ stats: true });
    return out;
  }, [text, diagrams, stats]);
  return (
    <>
      {parts.map((p, i) =>
        'md' in p ? (
          <Md key={i} text={p.md} />
        ) : 'd' in p ? (
          <div key={i} className="ns-dg">
            <DiagramCard d={p.d} src={src} />
          </div>
        ) : (
          stats && <WorkInNumbers key={i} stats={stats} />
        ),
      )}
    </>
  );
}
