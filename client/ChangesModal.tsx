import { useEffect, useRef, useState } from 'react';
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
  const [at, setAt] = useState<string | null>(file ?? null);
  const scroll = useRef<HTMLDivElement>(null);
  const working = isLive(node);
  const toolsDone = node.events.filter((e) => e.t === 'tool' && e.result != null).length;

  useEffect(() => {
    setDiff(null);
    request<string>({ type: 'diff', nodeId: node.id, whole: scope === 'whole' }).then(setDiff, () => setDiff(''));
  }, [node.id, node.commit, scope]);
  // While the agent works, keep up with its edits.
  useEffect(() => {
    if (!working) return;
    const t = setTimeout(() => request<string>({ type: 'diff', nodeId: node.id, whole: scope === 'whole' }).then(setDiff, () => {}), 800);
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

  const files = parseDiff(diff ?? '');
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
              ) : diff == null ? (
                <p className="cp-quiet">Loading…</p>
              ) : !files.length ? (
                <p className="cp-quiet">
                  <Icon name="check" size={13} /> {working ? 'Nothing changed yet.' : scope === 'whole' ? 'This task changed no files.' : 'The last step changed no files.'}
                </p>
              ) : (
                <div className="cp-files">
                  {files.map((f) => (
                    <DiffFile key={f.path} node={node} f={f} open />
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
