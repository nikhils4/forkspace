import { prNeeds, prsHere } from '../shared/pr.ts';
import type { TurnNode } from '../shared/types.ts';
import { useStore } from './store.ts';
import { isLive } from './tree.ts';

/** Agents that need you (`needs` counts them all: questions, team briefs and stops, pull requests), that are working, and that finished in the last day. */
export function useAgents() {
  const { nodes, branches } = useStore();
  const turns = Object.values(nodes).filter((n): n is TurnNode => n.kind === 'turn');
  const waiting = turns.filter((t) => t.status === 'waiting').sort((a, b) => a.createdAt - b.createdAt);
  const running = turns.filter((t) => t.status === 'running').sort((a, b) => b.createdAt - a.createdAt);
  const dayAgo = Date.now() - 86400000;
  const recent = turns
    .filter((t) => !isLive(t) && (t.finishedAt ?? t.createdAt) > dayAgo)
    .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))
    .slice(0, 12);
  // Waiting on you with no step asking: a team's brief or stop, a pull request with a question. Closed agents don't count.
  const open = (id?: string) => {
    let n = id ? nodes[id] : undefined;
    while (n?.kind === 'turn' && n.parentId && nodes[n.parentId]) n = nodes[n.parentId];
    return n?.kind === 'turn' && !n.completed;
  };
  const asking = new Set(waiting.map((t) => t.branchId));
  const busy = new Set(running.map((t) => t.branchId));
  const teams = Object.values(branches).filter((b) => !b.closed && ['brief', 'stuck', 'paused'].includes(b.team?.stage ?? '') && !asking.has(b.id) && !busy.has(b.id) && open(b.headNodeId));
  const prs = prsHere(branches, nodes, new Set(Object.keys(branches))).filter((p) => prNeeds(p) && p.line?.status !== 'waiting' && open(p.owner.headNodeId));
  return { waiting, running, recent, needs: waiting.length + teams.length + prs.length };
}
