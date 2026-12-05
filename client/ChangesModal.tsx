import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import type { Attachment, TurnNode } from '../shared/types.ts';
import { DiffFile } from './DiffReview.tsx';
import { parseDiff } from './diff.ts';
import { Icon } from './icons.tsx';
import { PaneAsk } from './SideAsk.tsx';
import { request, useStore } from './store.ts';
import { PrSection } from './Threads.tsx';
import { turnsOfBranch } from './status.ts';
import { isLive, pathTo } from './tree.ts';
import { Segmented } from './ui.tsx';
import './changes.css';

// Changes, in a window over everything else: the files on the left, every diff on the right, the
// whole task or just the last step. Select any code to ask about it (answered beside it, never
// added to the thread), branch from it, or quote it in a reply. Comment on lines as before.

type Scope = 'whole' | 'step';

export function ChangesModal({ node, file, onClose, onBranch }: { node: TurnNode; file?: string | null; onClose: () => void; onBranch: (nodeId: string, prompt: string, attachments?: Attachment[]) => void }) {
  const { nodes, branches } = useStore();
  const branch = branches[node.branchId];
  const [scope, setScope] = useState<Scope>('whole');
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [tries, setTries] = useState(0);
  const ask = useRef(0);
  const [at, setAt] = useState<string | null>(file ?? null);
  const scroll = useRef<HTMLDivElement>(null);
  const working = isLive(node);
  const toolsDone = node.events.filter((e) => e.t === 'tool' && e.result != null).length;

  // Only the latest answer counts (switching scope while one is on its way), and drawing a big
  // diff happens as a transition, so Close and Esc keep working while it renders.
  const load = (fresh: boolean) => {
    const n = ++ask.current;
    if (fresh) (setDiff(null), setError(null), setSlow(false));
    const t = fresh ? setTimeout(() => n === ask.current && setSlow(true), 4000) : undefined;
    request<string>({ type: 'diff', nodeId: node.id, whole: scope === 'whole' }).then(
      (d) => n === ask.current && startTransition(() => setDiff(d ?? '')),
      (e) => n === ask.current && fresh && setError(String(e?.message ?? e)),
    ).finally(() => clearTimeout(t));
  };
  useEffect(() => load(true), [node.id, node.commit, scope, tries]);
  // While the agent works, keep up with its edits.
  useEffect(() => {
    if (!working) return;
    const t = setTimeout(() => load(false), 800);
    return () => clearTimeout(t);
  }, [toolsDone, node.status]);

  // Esc closes, unless the ask popup is open (it takes Esc first).
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  // An "Edited" chip or a comment asks for one file while this is open.
  useEffect(() => {
    const on = (e: Event) => setAt(String((e as CustomEvent).detail));
    addEventListener('forkspace:file', on);
    return () => removeEventListener('forkspace:file', on);
  }, []);

  const files = useMemo(() => parseDiff(diff ?? ''), [diff]);
  // Open the first few small files; lockfiles, build output and anything past the budget start closed.
  const opens = useMemo(() => {
    let budget = 1500;
    return files.map((f, i) => {
      const gen = generated(f.path);
      const open = !gen && i < 6 && f.lines.length <= budget;
      if (open) budget -= f.lines.length;
      return { open, gen };
    });
  }, [files]);
  const go = (path: string) => {
    const el = scroll.current?.querySelector(`[data-path="${CSS.escape(path)}"]`) as HTMLDetailsElement | null;
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1200);
  };
  useEffect(() => {
    if (!at || diff == null) return;
    const f = files.find((x) => at === x.path || at.endsWith('/' + x.path));
    setAt(null);
    if (f) setTimeout(() => go(f.path), 50);
  }, [at, diff]);

  const steps = pathTo(nodes, node.id);
  const last = turnsOfBranch(nodes, node.branchId).slice(-1)[0] ?? node;
  const add = files.reduce((a, f) => a + f.add, 0);
  const del = files.reduce((a, f) => a + f.del, 0);

  return (
    <div className="chm-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="chm" role="dialog" aria-label="Changes">
        <header className="chm-head">
          <b>Changes</b>
          {files.length > 0 && (
            <span className="chm-count">
              {files.length} file{files.length === 1 ? '' : 's'} <span className="add-text">+{add}</span> <span className="del-text">−{del}</span>
            </span>
          )}
          <span className="spacer" />
          <span className="chm-hint">Select code to ask about it</span>
          <Segmented<Scope>
            value={scope}
            onChange={setScope}
            options={[
              { value: 'whole', label: 'Whole task' },
              { value: 'step', label: 'Last step' },
            ]}
          />
          <button className="icon-btn sm" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="x" size={14} />
          </button>
        </header>
        <div className="chm-body">
          {files.length > 1 && (
            <nav className="chm-files" aria-label="Files">
              {files.map((f) => (
                <button key={f.path} onClick={() => go(f.path)} title={f.path}>
                  <span className="ellipsis">
                    <b>{f.path.split('/').pop()}</b>
                    {f.path.includes('/') && <span className="faint"> {f.path.slice(0, f.path.lastIndexOf('/'))}</span>}
                  </span>
                  <span className="add-text">+{f.add}</span>
                  <span className="del-text">−{f.del}</span>
                </button>
              ))}
            </nav>
          )}
          <div className="chm-scroll" ref={scroll}>
            {branch?.pr && <PrSection branch={branch} last={last} />}
            <div data-step={node.id} className="chm-diffs">
              {!node.baseCommit ? (
                <p className="cp-quiet">{node.imported ? 'Made in Claude Code before it came here, so changes weren’t recorded.' : 'Changes show for projects in git.'}</p>
              ) : error ? (
                <div className="chm-state">
                  <p>Couldn't read the changes: {error}</p>
                  <button className="btn sm" onClick={() => setTries((n) => n + 1)}>
                    Try again
                  </button>
                </div>
              ) : diff == null ? (
                <Skeleton slow={slow} />
              ) : !files.length ? (
                <p className="cp-quiet">
                  <Icon name="check" size={13} /> {working ? 'Nothing changed yet.' : scope === 'whole' ? 'This task changed no files.' : 'The last step changed no files.'}
                </p>
              ) : (
                <div className="cp-files">
                  {files.map((f, i) => (
                    <DiffFile key={`${scope}:${f.path}`} node={node} f={f} open={opens[i].open} note={opens[i].gen ? 'generated' : undefined} />
                  ))}
                </div>
              )}
            </div>
            {working && <p className="cp-live">Updates as the agent edits.</p>}
            <PaneAsk scroller={scroll} steps={steps} onBranch={onBranch} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Lockfiles, minified bundles, build output and snapshots: long, and rarely what you want to read. */
const GENERATED = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|Gemfile\.lock|composer\.lock)$|\.min\.(js|css)$|\.map$|\.snap$|(^|\/)(dist|build|out|\.next|coverage|vendor)\//;
const generated = (path: string) => GENERATED.test(path);

/** While the diff is on its way: the shape of what's coming, not a word. */
function Skeleton({ slow }: { slow: boolean }) {
  return (
    <div className="chm-skel" aria-busy="true" aria-label="Reading the changes">
      {[0, 1, 2].map((f) => (
        <div key={f} className="chm-skel-file">
          <i className="sk sk-head" />
          {[78, 52, 64, 40, 70, 30].slice(0, f === 0 ? 6 : 3).map((w, i) => (
            <i key={i} className="sk" style={{ width: `${w}%` }} />
          ))}
        </div>
      ))}
      {slow && <p className="chm-slow">Still reading. Big projects take a moment; you can close this any time.</p>}
    </div>
  );
}
