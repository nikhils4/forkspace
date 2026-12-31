import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Board, CodeMap } from '../shared/types.ts';
import { buildTree, type Dir } from './CodeView.tsx';
import { Icon } from './icons.tsx';
import { onMapProgress, request, toast } from './store.ts';
import { linksOf, noteFor, type Touched } from './watch.ts';

// Watch's architecture view: the project's folder tree, drawn out, with the files the agent touched
// lit up where they live. Folders it works in are open; the rest are folded with how many files they
// hold. A touched file says what happened to it (read, edited, new, lines in and out), what it is
// (from the project's map, when there is one), what it imports and what uses it (from the files it
// opened). Click a folder to fold it; click a file to open it in Code.

export type Mark = 'read' | 'edit' | 'new';
const markOf = (t: Touched): Mark => (t.isNew ? 'new' : t.edited ? 'edit' : 'read');
const MARK_LABEL: Record<Mark, string> = { read: 'read', edit: 'edited', new: 'new' };
/** Untouched files shown in a folder it works in, before "and N more". */
const QUIET_MAX = 8;
/** Files shown in a folder you opened yourself, before "and N more". */
const FOLDER_MAX = 200;
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);

export function WatchArch({
  board,
  files,
  touched,
  now,
  imports,
  onOpen,
}: {
  board: Board;
  files: string[];
  touched: Map<string, Touched>;
  /** The file the agent is on right now. */
  now: string | null;
  imports: Map<string, string[]>;
  onOpen: (path: string) => void;
}) {
  const [map, setMap] = useState<CodeMap | null>(null);
  const [building, setBuilding] = useState(false);
  const [progress, setProgress] = useState('');
  /** Folders you opened or folded yourself, against what it would do on its own. */
  const [flip, setFlip] = useState<Set<string>>(new Set());
  const [more, setMore] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (board.home) return;
    let live = true;
    request<{ map: CodeMap | null }>({ type: 'mapGet', boardId: board.id }).then(
      (r) => live && setMap(r.map),
      () => {},
    );
    return () => void (live = false);
  }, [board.id]);
  useEffect(() => onMapProgress((m) => m.boardId === board.id && setProgress(m.text)), [board.id]);
  const draw = async () => {
    setBuilding(true);
    try {
      setMap((await request<{ map: CodeMap }>({ type: 'mapBuild', boardId: board.id })).map);
    } catch (e: any) {
      toast(e.message, 'error');
    }
    setBuilding(false);
    setProgress('');
  };

  const all = useMemo(() => {
    const have = new Set(files);
    return [...files, ...[...touched.keys()].filter((f) => !have.has(f))];
  }, [files, touched]);
  const fileSet = useMemo(() => new Set(all), [all]);
  const tree = useMemo(() => buildTree(all), [all]);
  const { uses, usedBy } = useMemo(() => linksOf(imports, fileSet), [imports, fileSet]);
  // Folders on the way to a file it touched: open, and how many touched files each holds.
  const hot = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of touched.keys()) {
      const parts = f.split('/');
      for (let i = 1; i < parts.length; i++) {
        const d = parts.slice(0, i).join('/');
        m.set(d, (m.get(d) ?? 0) + 1);
      }
    }
    return m;
  }, [touched]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    const walk = (d: Dir): number => {
      let n = d.files.length;
      for (const c of d.dirs.values()) n += walk(c);
      m.set(d.path, n);
      return n;
    };
    walk(tree);
    return m;
  }, [tree]);
  const isOpen = (d: string) => hot.has(d) !== flip.has(d);
  const toggle = (d: string) => setFlip((s) => (s.has(d) ? new Set([...s].filter((x) => x !== d)) : new Set(s).add(d)));

  const changed = [...touched.values()].filter((t) => t.edited).length;
  const read = touched.size - changed;
  const folders = new Set([...touched.keys()].map((f) => f.split('/').slice(0, -1).join('/'))).size;

  const link = (list: string[] | undefined, label: string) =>
    list?.length ? (
      <span className="wa-link">
        {label}{' '}
        {list.slice(0, 4).map((p, i) => (
          <span key={p}>
            {i > 0 && ', '}
            <button onClick={() => onOpen(p)} title={p}>
              {base(p)}
            </button>
          </span>
        ))}
        {list.length > 4 && ` +${list.length - 4}`}
      </span>
    ) : null;

  const fileRow = (f: string, depth: number) => {
    const t = touched.get(f);
    if (!t)
      return (
        <button key={f} className="wa-row wa-file quiet" style={{ paddingLeft: 14 + depth * 18 }} onClick={() => onOpen(f)} title={f}>
          <Icon name="file" size={11} />
          <span className="ellipsis">{base(f)}</span>
        </button>
      );
    const m = markOf(t);
    const note = noteFor(map, f);
    return (
      <div key={f} className={`wa-hit m-${m} ${now === f ? 'now' : ''}`} style={{ marginLeft: 6 + depth * 18 }}>
        <button className="wa-hit-h" onClick={() => onOpen(f)} title={`Open ${f}`}>
          <Icon name="file" size={12} />
          <b className="ellipsis">{base(f)}</b>
          <span className="wa-m">{MARK_LABEL[m]}</span>
          {t.edited && (
            <span className="wa-n">
              <i className="add">+{t.add}</i> <i className="del">−{t.del}</i>
            </span>
          )}
          {now === f && <span className="wa-on">it's here</span>}
        </button>
        {note && <span className="wa-note">{note}</span>}
        {link(uses.get(f), 'uses')}
        {link(usedBy.get(f), 'used by')}
      </div>
    );
  };

  const dirRows = (d: Dir, depth: number): ReactNode[] => {
    const out: ReactNode[] = [];
    for (const c of [...d.dirs.values()].sort((a, b) => Number(hot.has(b.path)) - Number(hot.has(a.path)) || a.name.localeCompare(b.name))) {
      const open = isOpen(c.path);
      const h = hot.get(c.path);
      const note = noteFor(map, c.path);
      out.push(
        <div key={c.path} className="wa-branch">
          <button className={`wa-row wa-dir ${h ? 'hot' : ''}`} style={{ paddingLeft: 6 + depth * 18 }} onClick={() => toggle(c.path)} aria-expanded={open}>
            <Icon name="chevronRight" size={12} className={`wa-chev ${open ? 'open' : ''}`} />
            <Icon name="folder" size={13} />
            <b>{c.name}</b>
            <span className="wa-count">
              {counts.get(c.path)} file{counts.get(c.path) === 1 ? '' : 's'}
              {h ? ` · ${h} touched` : ''}
            </span>
            {note && <span className="wa-note inline ellipsis">{note}</span>}
          </button>
          {open && (
            <div className="wa-kids" style={{ ['--guide' as string]: `${12 + depth * 18}px` }}>
              {dirRows(c, depth + 1)}
            </div>
          )}
        </div>,
      );
    }
    const list = [...d.files].sort((a, b) => Number(touched.has(b)) - Number(touched.has(a)) || a.localeCompare(b));
    const hits = list.filter((f) => touched.has(f));
    const quiet = list.filter((f) => !touched.has(f));
    // In a folder it works in, its files first and a few others for context; elsewhere, all of them.
    const cap = more.has(d.path) ? Infinity : hits.length ? QUIET_MAX : FOLDER_MAX;
    for (const f of hits) out.push(fileRow(f, depth));
    for (const f of quiet.slice(0, cap)) out.push(fileRow(f, depth));
    if (quiet.length > cap)
      out.push(
        <button key={`${d.path}:more`} className="wa-row wa-more" style={{ paddingLeft: 14 + depth * 18 }} onClick={() => setMore((s) => new Set(s).add(d.path))}>
          and {quiet.length - cap} more
        </button>,
      );
    return out;
  };

  return (
    <div className="wa">
      <div className="wa-bar">
        <span>
          {touched.size ? (
            <>
              <b>{changed}</b> changed, <b>{read}</b> read, in {folders} folder{folders === 1 ? '' : 's'}
            </>
          ) : (
            'Nothing touched yet. Files light up here as it reads and changes them.'
          )}
        </span>
        <span className="wa-legend">
          <i className="m-new" /> new <i className="m-edit" /> edited <i className="m-read" /> read
        </span>
        <span className="spacer" />
        {!board.home && (
          <button className="wa-draw" onClick={draw} disabled={building} title="Claude reads the code (read-only) and writes what each part is. A minute or two, and some usage.">
            {building ? (
              <>
                <span className="tx-spin" /> {progress || 'Reading the code…'}
              </>
            ) : map ? (
              'Update notes'
            ) : (
              'Add notes from the map'
            )}
          </button>
        )}
      </div>
      <div className="wa-tree">
        <div className="wa-root">
          <Icon name="folder" size={13} /> <b>{board.name}</b>
          <span className="wa-count">{all.length} files</span>
        </div>
        {dirRows(tree, 0)}
      </div>
    </div>
  );
}
