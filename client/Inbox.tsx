import type { TurnNode } from '../shared/types.ts';
import { useStore } from './store.ts';
import { isLive } from './tree.ts';

/** Agents that need you, that are working, and that finished in the last day. */
export function useAgents() {
  const { nodes } = useStore();
  const turns = Object.values(nodes).filter((n): n is TurnNode => n.kind === 'turn');
  const waiting = turns.filter((t) => t.status === 'waiting').sort((a, b) => a.createdAt - b.createdAt);
  const running = turns.filter((t) => t.status === 'running').sort((a, b) => b.createdAt - a.createdAt);
  const dayAgo = Date.now() - 86400000;
  const recent = turns
    .filter((t) => !isLive(t) && (t.finishedAt ?? t.createdAt) > dayAgo)
    .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))
    .slice(0, 12);
  return { waiting, running, recent };
}
