import { useEffect, useState } from 'react';
import type { Board, TurnEvent } from '../shared/types.ts';
import { Icon, type IconName } from './icons.tsx';
import { getToken, useStore } from './store.ts';

// Marks that say what a thing is: Claude for the agents (every agent here is Claude Code), the
// project's own icon for a project, and a picture of the tool for each thing an agent did.

/** Claude Code's mark: the little orange pixel creature its terminal shows. */
const CLAWD = [
  '..#######..',
  '..#.###.#..',
  '###########',
  '..#######..',
  '..#.#.#.#..',
];
export function ClaudeMark({ size = 14, mono = false }: { size?: number; mono?: boolean }) {
  const w = CLAWD[0].length;
  const h = CLAWD.length;
  return (
    <svg className="claude-mark" width={size} height={size} viewBox={`0 ${-(w - h) / 2} ${w} ${w}`} shapeRendering="crispEdges" aria-hidden>
      <g fill={mono ? 'currentColor' : '#d97757'}>
        {CLAWD.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? <rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} /> : null)))}
      </g>
    </svg>
  );
}

const HUES = ['#2fb58c', '#e8912a', '#5b8def', '#c26ad8', '#e0605a', '#3aa9c9', '#9a8cff', '#b49a3c'];
/** Each project's colour, from its id. Taken by an earlier project: the next free one, so two never look alike while there are enough. */
export function boardHue(boards: Pick<Board, 'id' | 'home'>[], id: string) {
  const used = new Set<number>();
  for (const b of boards) {
    if (b.home) continue;
    let h = 0;
    for (const c of b.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    h %= HUES.length;
    if (used.size < HUES.length) while (used.has(h)) h = (h + 1) % HUES.length;
    used.add(h);
    if (b.id === id) return HUES[h];
  }
  return HUES[0];
}

// Fetched once per project and kept for the session (the access key can't go on an <img>).
const icons = new Map<string, Promise<string | null>>();
function useProjectIcon(id: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!icons.has(id))
      icons.set(
        id,
        fetch(`/api/board-icon?id=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${getToken() ?? ''}` } })
          .then((r) => (r.ok ? r.blob() : null))
          .then((b) => (b && b.size ? URL.createObjectURL(b) : null))
          .catch(() => null),
      );
    icons.get(id)!.then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [id]);
  return url;
}

/** A project's own favicon or logo when its folder has one; its first letter otherwise. */
export function ProjectMark({ board, size = 18 }: { board: Board; size?: number }) {
  const url = useProjectIcon(board.id);
  const { boards } = useStore();
  const [broken, setBroken] = useState(false);
  if (url && !broken)
    return (
      <span className="pm pm-img" style={{ width: size, height: size }}>
        <img src={url} alt="" onError={() => setBroken(true)} />
      </span>
    );
  return (
    <span className="pm" style={{ width: size, height: size, background: boardHue(boards, board.id), fontSize: Math.round(size * 0.58) }}>
      {board.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

type Tool = Extract<TurnEvent, { t: 'tool' }>;
const TOOL_ICON: Record<string, IconName> = {
  Read: 'file',
  Edit: 'pencil',
  MultiEdit: 'pencil',
  Write: 'filePlus',
  NotebookEdit: 'pencil',
  Bash: 'terminal',
  BashOutput: 'terminal',
  KillShell: 'stop',
  Grep: 'search',
  Glob: 'folderSearch',
  WebFetch: 'globe',
  WebSearch: 'globe',
  Task: 'agents',
  Agent: 'agents',
  TodoWrite: 'list',
  Skill: 'spark',
  AskUserQuestion: 'chat',
  ExitPlanMode: 'list',
};
/** The picture for a tool: a file to read, a pencil to edit, a terminal for commands. */
export function ToolMark({ e, size = 13 }: { e: Tool; size?: number }) {
  if (e.name.startsWith('mcp__')) return <Icon name="plug" size={size} />;
  return <Icon name={TOOL_ICON[e.name] ?? 'dot'} size={size} />;
}
