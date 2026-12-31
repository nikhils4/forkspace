import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Board, CodeMap } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { onMapProgress, request, toast } from './store.ts';
import { LANE_COLOR, LANE_ORDER, areaLinks, areaOf, itemFor } from './watch.ts';

// Watch's architecture view: the parts of the project, with the ones the agent is touching lit up
// and lines for what uses what. With the project's map (the Map view's, drawn by Claude reading
// the code) the parts are its screens, routes, logic and data. Without one, the parts are the
// project's folders, and the lines come from the imports in the files it opens, so they draw in as
// it works. Click a part to see its files; click a file to open it.

export type Mark = 'read' | 'edit' | 'new';
const RANK: Record<Mark, number> = { read: 1, edit: 2, new: 3 };
const strongest = (a: Mark | undefined, b: Mark) => (!a || RANK[b] > RANK[a] ? b : a);

interface Part {
  id: string;
  name: string;
  kind: string;
  lane: string;
  color: string;
  /** Files in it you can open: what it touched first. */
  files: string[];
  mark?: Mark;
  now: boolean;
}

export function WatchArch({
  board,
  files,
  marks,
  now,
  imports,
  onOpen,
}: {
  board: Board;
  files: string[];
  marks: Map<string, Mark>;
  /** The file the agent is on right now. */
  now: string | null;
  imports: Map<string, string[]>;
  onOpen: (path: string) => void;
}) {
  const [map, setMap] = useState<CodeMap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [building, setBuilding] = useState(false);
  const [progress, setProgress] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    setLoaded(false);
    setMap(null);
    if (board.home) return void setLoaded(true);
    let live = true;
    request<{ map: CodeMap | null }>({ type: 'mapGet', boardId: board.id }).then(
      (r) => live && (setMap(r.map), setLoaded(true)),
      () => live && setLoaded(true),
    );
    return () => void (live = false);
  }, [board.id]);
  useEffect(() => onMapProgress((m) => m.boardId === board.id && setProgress(m.text)), [board.id]);

  const draw = async () => {
    setBuilding(true);
    try {
      const r = await request<{ map: CodeMap }>({ type: 'mapBuild', boardId: board.id });
      setMap(r.map);
    } catch (e: any) {
      toast(e.message, 'error');
    }
    setBuilding(false);
    setProgress('');
  };

  // The parts, and the lines between them.
  const { parts, links } = useMemo(() => {
    const touched = [...marks.keys()];
    const have = new Set(files);
    if (map) {
      const byItem = new Map<string, string[]>();
      for (const f of touched) {
        const id = itemFor(map, f);
        if (id) byItem.set(id, [...(byItem.get(id) ?? []), f]);
      }
      const lanes = new Map(map.layers.map((l) => [l.id, l]));
      const parts: Part[] = map.items
        .filter((i) => lanes.has(i.layer))
        .map((i) => {
          const mine = byItem.get(i.id) ?? [];
          let mark: Mark | undefined;
          for (const f of mine) mark = strongest(mark, marks.get(f)!);
          const extra = [i.path, ...(map.zoom?.[i.id]?.files.map((f) => f.path) ?? [])].filter((f) => !mine.includes(f) && have.has(f));
          const kind = lanes.get(i.layer)!.kind;
          return { id: i.id, name: i.name, kind: i.kind, lane: i.layer, color: LANE_COLOR[kind] ?? LANE_COLOR.infra, files: [...mine, ...new Set(extra)], mark, now: !!now && mine.includes(now) };
        });
      return { parts, links: map.links.filter((l) => parts.some((p) => p.id === l.from) && parts.some((p) => p.id === l.to)) };
    }
    // No map: the project's folders.
    const by = new Map<string, string[]>();
    for (const f of files) {
      const a = areaOf(f);
      const list = by.get(a);
      if (list) list.push(f);
      else by.set(a, [f]);
    }
    const parts: Part[] = [...by.entries()].map(([name, list]) => {
      let mark: Mark | undefined;
      const mine = list.filter((f) => marks.has(f));
      for (const f of mine) mark = strongest(mark, marks.get(f)!);
      return { id: name, name, kind: `${list.length} file${list.length === 1 ? '' : 's'}`, lane: 'folders', color: LANE_COLOR.logic, files: [...mine, ...list.filter((f) => !marks.has(f))], mark, now: !!now && areaOf(now) === name };
    });
    parts.sort((a, b) => Number(!!b.mark) - Number(!!a.mark) || b.files.length - a.files.length);
    return { parts: parts.slice(0, 60), links: areaLinks(imports) };
  }, [map, files, marks, now, imports]);

  const lanes = useMemo(() => {
    if (!map) return [{ id: 'folders', name: 'Folders', color: LANE_COLOR.logic }];
    return [...map.layers]
      .sort((a, b) => LANE_ORDER.indexOf(a.kind) - LANE_ORDER.indexOf(b.kind))
      .filter((l) => parts.some((p) => p.lane === l.id))
      .map((l) => ({ id: l.id, name: l.name, color: LANE_COLOR[l.kind] ?? LANE_COLOR.infra }));
  }, [map, parts]);

  // Lines are drawn over the cards once they're laid out, from the middle of one card's edge to the next.
  const box = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; lit: boolean; key: string }[]>([]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const base = el.getBoundingClientRect();
      const at = (id: string) => el.querySelector<HTMLElement>(`[data-part="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      const lit = new Set(parts.filter((p) => p.mark).map((p) => p.id));
      const out: { d: string; lit: boolean; key: string }[] = [];
      for (const l of links) {
        const a = at(l.from);
        const b = at(l.to);
        if (!a || !b) continue;
        const right = b.left >= a.right - 4;
        const x1 = (right ? a.right : a.left) - base.left + el.scrollLeft;
        const y1 = a.top + a.height / 2 - base.top + el.scrollTop;
        const x2 = (right ? b.left : b.right) - base.left + el.scrollLeft;
        const y2 = b.top + b.height / 2 - base.top + el.scrollTop;
        const bend = Math.max(30, Math.abs(x2 - x1) / 2);
        const s = right ? 1 : -1;
        out.push({ key: `${l.from}>${l.to}`, lit: lit.has(l.from) && lit.has(l.to), d: `M${x1},${y1} C${x1 + bend * s},${y1} ${x2 - bend * s},${y2} ${x2},${y2}` });
      }
      setPaths(out);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [parts, links, open]);

  if (!loaded) return <div className="wa-wait faint">Loading the map…</div>;
  const lit = parts.filter((p) => p.mark).length;

  return (
    <div className="wa">
      <div className="wa-bar">
        {map ? (
          <span>
            <b>{lit}</b> of {parts.length} parts touched. From the project's map.
          </span>
        ) : (
          <span>
            {board.home ? 'Home has no map: these are its folders.' : "This project has no map yet, so these are its folders. Lines show the imports in the files it opens."}
          </span>
        )}
        <span className="spacer" />
        {!board.home && (
          <button className="wa-draw" onClick={draw} disabled={building} title="Claude reads the code (read-only) and draws its parts. A minute or two, and some usage.">
            {building ? (
              <>
                <span className="tx-spin" /> {progress || 'Drawing…'}
              </>
            ) : map ? (
              'Draw again'
            ) : (
              'Draw the real map'
            )}
          </button>
        )}
      </div>
      <div className="wa-lanes" ref={box}>
        <svg className="wa-lines" aria-hidden>
          {paths.map((p) => (
            <path key={p.key} d={p.d} className={p.lit ? 'lit' : ''} />
          ))}
        </svg>
        {lanes.map((l) => (
          <div key={l.id} className={`wa-lane ${map ? '' : 'flat'}`} style={{ ['--lane' as string]: l.color }}>
            <div className="wa-lane-h">{l.name}</div>
            {parts
              .filter((p) => p.lane === l.id)
              .map((p) => (
                <div key={p.id} className={`wa-part ${p.mark ? `m-${p.mark}` : ''} ${p.now ? 'now' : ''} ${open === p.id ? 'open' : ''}`} style={{ ['--lane' as string]: p.color }} data-part={p.id}>
                  <button className="wa-part-h" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                    <span className="ellipsis">{p.name}</span>
                    {p.mark && <span className="wa-m">{p.mark === 'new' ? 'new' : p.mark === 'edit' ? 'edited' : 'read'}</span>}
                    <span className="wa-k ellipsis">{p.kind}</span>
                  </button>
                  {open === p.id && (
                    <div className="wa-files">
                      {p.files.slice(0, 40).map((f) => (
                        <button key={f} className={marks.get(f) ? `m-${marks.get(f)}` : ''} onClick={() => onOpen(f)} title={`Open ${f}`}>
                          <Icon name="file" size={11} />
                          <span className="ellipsis">{f}</span>
                        </button>
                      ))}
                      {!p.files.length && <span className="faint">No files of it in this copy.</span>}
                    </div>
                  )}
                </div>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}
