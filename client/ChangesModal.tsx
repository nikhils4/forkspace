import { SizeGrip } from './Grip.tsx';
import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import type { Attachment, TurnNode } from '../shared/types.ts';
import { DiffFile } from './DiffReview.tsx';
import { ChangesExplained, useExplain } from './Explain.tsx';
import { TourStops, TourView, useTour } from './Tour.tsx';
import { parseDiff } from './diff.ts';
import { Icon } from './icons.tsx';
import { PaneAsk } from './SideAsk.tsx';
import { request, useStore, wantFull } from './store.ts';
import { PrSection } from './Threads.tsx';
import { turnsOfBranch } from './status.ts';
import { isLive, pathTo } from './tree.ts';
import './changes.css';

// Changes, in a window over everything else: the files on the left, every diff the task made on the
// right. Select any code to ask about it (answered beside it, never
// added to the thread), branch from it, or quote it in a reply. Comment on lines as before.

export function ChangesModal({ node, file, tour: startTour, onClose, onBranch }: { node: TurnNode; file?: string | null; /** Open on the guided tour. */ tour?: boolean; onClose: () => void; onBranch: (nodeId: string, prompt: string, attachments?: Attachment[]) => void }) {
  const { nodes, branches } = useStore();
  const branch = branches[node.branchId];
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [tries, setTries] = useState(0);
  const ask = useRef(0);
  const [at, setAt] = useState<string | null>(file ?? null);
  const scroll = useRef<HTMLDivElement>(null);
  const working = isLive(node);
  // "Explain": the whole change in plain words, written when asked. `told` is the diff it was written for.
  const ex = useExplain(node.id, 'changes');
  const told = useRef<string | null>(null);
  // "Walk me through it": the same change as a guided tour, one stop at a time.
  const [mode, setMode] = useState<'diff' | 'tour'>(startTour ? 'tour' : 'diff');
  const tr = useTour(node.id);
  const [stop, setStop] = useState(0);
  useEffect(() => {
    if (mode === 'tour' && !tr.data && !tr.busy && !tr.error) tr.run();
  }, [mode]);
  const toFile = (path: string) => (setMode('diff'), setAt(path));
  const toolsDone = node.events.filter((e) => e.t === 'tool' && e.result != null).length;

  // Only the latest answer counts, and drawing a big
  // diff happens as a transition, so Close and Esc keep working while it renders.
  const load = (fresh: boolean) => {
    const n = ++ask.current;
    if (fresh) (setDiff(null), setError(null), setSlow(false));
    const t = fresh ? setTimeout(() => n === ask.current && setSlow(true), 4000) : undefined;
    request<string>({ type: 'diff', nodeId: node.id, whole: true }).then(
      (d) => n === ask.current && startTransition(() => setDiff(d ?? '')),
      (e) => n === ask.current && fresh && setError(String(e?.message ?? e)),
    ).finally(() => clearTimeout(t));
  };
  useEffect(() => load(true), [node.id, node.commit, tries]);
  // While the agent works, keep up with its edits.
  useEffect(() => {
    if (!working) return;
    const t = setTimeout(() => load(false), 800);
    return () => clearTimeout(t);
  }, [toolsDone, node.status]);

  // Esc closes, unless the ask popup is open (it takes Esc first).
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  // An "Edited" chip or a comment asks for one file while this is open.
  useEffect(() => {
    const on = (e: Event) => setAt(String((e as CustomEvent).detail));
    addEventListener('forkspace:file', on);
    return () => removeEventListener('forkspace:file', on);
  }, []);

  // Diffs follow the tree's order, so the right side reads in the same order as the left.
  const files = useMemo(() => treeOrder(parseDiff(diff ?? '')), [diff]);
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
    if (!at || diff == null || mode !== 'diff') return;
    const f = files.find((x) => at === x.path || at.endsWith('/' + x.path));
    setAt(null);
    if (f) setTimeout(() => go(f.path), 50);
  }, [at, diff, mode]);

  const steps = pathTo(nodes, node.id);
  // Its steps' history, if this window was sent them without it (shared/lite.ts).
  useEffect(() => wantFull(turnsOfBranch(nodes, node.branchId).map((t) => t.id)));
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
          <span className="chm-mode" role="tablist" aria-label="How to read the changes">
            <button role="tab" aria-selected={mode === 'diff'} className={mode === 'diff' ? 'on' : ''} onClick={() => setMode('diff')}>
              Changes
            </button>
            <button role="tab" aria-selected={mode === 'tour'} className={mode === 'tour' ? 'on' : ''} disabled={!files.length && diff != null} onClick={() => setMode('tour')} title="A guided tour of the code, one stop at a time, in the order it runs (← →)">
              <Icon name="cap" size={12} /> Walk me through it
            </button>
          </span>
          {mode === 'diff' && <button
            className={`chm-explain ${ex.open ? 'on' : ''}`}
            disabled={!files.length}
            onClick={() => {
              if (ex.open) return ex.clear();
              told.current = diff;
              ex.run();
              scroll.current?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            title="Explain these changes in plain words: what they do, why, and what to check"
          >
            <Icon name="spark" size={12} /> Explain
          </button>}
          <span className="chm-hint">Select code to ask about it</span>
          <button className="icon-btn sm" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="x" size={14} />
          </button>
        </header>
        <div className="chm-body">
          {mode === 'tour' && tr.data ? (
            <nav className="chm-files" aria-label="Stops">
              <TourStops tour={tr.data} at={stop} onPick={setStop} />
            </nav>
          ) : mode === 'diff' && files.length > 1 && (
            <nav className="chm-files" aria-label="Files">
              <FileTree files={files} onPick={go} />
            </nav>
          )}
          {(mode === 'tour' ? !!tr.data : files.length > 1) && <SizeGrip name="files" className="grip-files" label="Width of the file list" of={(g) => g.parentElement?.querySelector('.chm-files')} min={160} max={(el) => el.parentElement!.clientWidth * 0.6} />}
          <div className="chm-scroll" ref={scroll}>
            {mode === 'tour' ? <div data-step={node.id}><TourView t={tr} at={stop} onAt={setStop} onFile={toFile} onClose={() => setMode('diff')} /></div> : <>
            {branch?.pr && <PrSection branch={branch} last={last} />}
            {ex.open && <ChangesExplained ex={{ ...ex, run: (fresh?: boolean) => ((told.current = diff), ex.run(fresh)) }} stale={told.current !== diff} onFile={go} />}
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
                  <Icon name="check" size={13} /> {working ? 'Nothing changed yet.' : 'This task changed no files.'}
                </p>
              ) : (
                <div className="cp-files">
                  {files.map((f, i) => (
                    <DiffFile key={f.path} node={node} f={f} open={opens[i].open} note={opens[i].gen ? 'generated' : undefined} explain={!opens[i].gen} />
                  ))}
                </div>
              )}
            </div>
            {working && <p className="cp-live">Updates as the agent edits.</p>}
            </>}
            <PaneAsk scroller={scroll} steps={steps} onBranch={onBranch} />
          </div>
        </div>
      </div>
    </div>
  );
}

type DiffStat = { path: string; add: number; del: number; isNew: boolean };
type Dir = { name: string; path: string; dirs: Dir[]; files: DiffStat[]; add: number; del: number; count: number };

/** Files grouped by folder. A folder holding only one folder folds into it ("client/src"), like an editor does. */
function buildTree(files: DiffStat[]): Dir {
  const root: Dir = { name: '', path: '', dirs: [], files: [], add: 0, del: 0, count: 0 };
  for (const f of files) {
    const parts = f.path.split('/');
    let d = root;
    for (const name of parts.slice(0, -1)) {
      d.add += f.add, d.del += f.del, d.count++;
      let next = d.dirs.find((x) => x.name === name);
      if (!next) d.dirs.push((next = { name, path: d.path ? d.path + '/' + name : name, dirs: [], files: [], add: 0, del: 0, count: 0 }));
      d = next;
    }
    d.add += f.add, d.del += f.del, d.count++;
    d.files.push(f);
  }
  const squash = (d: Dir): Dir => {
    d.dirs = d.dirs.map(squash).sort((a, b) => a.name.localeCompare(b.name));
    d.files.sort((a, b) => a.path.localeCompare(b.path));
    if (d.path && d.dirs.length === 1 && !d.files.length) {
      const c = d.dirs[0];
      return { ...c, name: d.name + '/' + c.name };
    }
    return d;
  };
  return squash(root);
}

function treeOrder<T extends DiffStat>(files: T[]): T[] {
  const out: DiffStat[] = [];
  const walk = (d: Dir) => (d.dirs.forEach(walk), out.push(...d.files));
  walk(buildTree(files));
  return out as T[];
}

function FileTree({ files, onPick }: { files: DiffStat[]; onPick: (path: string) => void }) {
  const tree = useMemo(() => buildTree(files), [files]);
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  const [cur, setCur] = useState<string | null>(null);
  const flip = (p: string) => setShut((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const pad = (depth: number) => ({ paddingLeft: 6 + depth * 12 });
  const render = (d: Dir, depth: number): React.ReactNode => (
    <>
      {d.dirs.map((x) => {
        const open = !shut.has(x.path);
        return (
          <div key={'d:' + x.path} role="group">
            <button className="chm-dir" style={pad(depth)} onClick={() => flip(x.path)} aria-expanded={open} title={x.path}>
              <span className={'chm-caret' + (open ? ' open' : '')}><Icon name="chevronRight" size={11} /></span>
              <Icon name="folder" size={13} />
              <span className="ellipsis">{x.name}</span>
              {!open && <span className="chm-n">{x.count}</span>}
            </button>
            {open && render(x, depth + 1)}
          </div>
        );
      })}
      {d.files.map((f) => (
        <button key={f.path} className={'chm-file' + (cur === f.path ? ' on' : '')} style={pad(depth)} onClick={() => (setCur(f.path), onPick(f.path))} title={f.path}>
          <span className="chm-caret" />
          <span className="ellipsis">{f.path.split('/').pop()}</span>
          {f.isNew && <span className="chm-new" title="New file">N</span>}
          <span className="add-text">+{f.add}</span>
          <span className="del-text">−{f.del}</span>
        </button>
      ))}
    </>
  );
  return <div className="chm-tree" role="tree">{render(tree, 0)}</div>;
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
