import { prStage, prsOf } from './stage.ts';
import type { Branch, PrInfo, TurnNode } from './types.ts';

// What the desktop and the phones both say about a pull request.

const isLive = (t: TurnNode) => t.status === 'running' || t.status === 'waiting';
export const plainText = (s: string) => s.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Where a pull request stands, in two words, and its colour. `last`: the last step of its own chat. */
export function prLabel(pr: PrInfo, last?: TurnNode): { label: string; kind: string; working: boolean; live: boolean } {
  const live = !!last && isLive(last);
  const st = prStage(pr);
  const talk = (pr.bugs ?? 0) + (pr.comments ?? 0);
  const is = (label: string, kind = '', working = false) => ({ label, kind, working, live });
  if (live) return last.status === 'waiting' ? is('Needs you', 'warn') : is(last.lookOnly ? 'Reading' : 'Working', 'fix', true);
  if (st === 'merged') return is('Merged', 'done');
  if (pr.state === 'CLOSED') return is('Closed');
  if (pr.chase?.need) return is(pr.chase.push ? 'Push it' : 'Needs you', 'warn');
  if (st === 'failing') return is(pr.conflicts && !pr.checks?.failing ? 'Conflicts' : `${pr.checks?.failing} failing`, 'bad');
  if (st === 'feedback') return is(talk ? `${talk} comment${talk === 1 ? '' : 's'}` : 'Changes asked');
  if (st === 'checking') return is('Checks running', 'run');
  if (st === 'ready') return is('Ready to merge', 'ok');
  return is(st === 'review' ? 'Draft' : 'Open');
}

export interface PrHere {
  pr: PrInfo;
  /** The branch that opened it. */
  owner: Branch;
  /** The last step of its own chat, once it has one. */
  line?: TurnNode;
}

/** An agent's pull requests, oldest first, each with its own chat. A merged one stays, marked merged; a closed one stays while it has a chat to read. */
export function prsHere(branches: Record<string, Branch | undefined>, nodes: Record<string, unknown>, ids: Set<string>): PrHere[] {
  const all = Object.values(branches).filter((b): b is Branch => !!b && ids.has(b.id));
  return all
    .flatMap((owner) =>
      prsOf(owner).map((pr) => {
        const own = all.find((b) => b.prLine?.of === owner.id && b.prLine.url === pr.url);
        return { pr, owner, line: own?.headNodeId ? (nodes[own.headNodeId] as TurnNode | undefined) : undefined };
      }),
    )
    .filter((p) => p.pr.state === 'OPEN' || p.pr.state === 'MERGED' || p.line)
    .sort((a, b) => a.pr.number - b.pr.number);
}
/** Merged ones that still show as a line of their own: the newest few. The rest are one click away. */
export const MERGED_SHOWN = 3;
/** Waiting on the person, with nothing at work on it. */
export const prNeeds = (p: PrHere) => p.pr.state === 'OPEN' && (p.line?.status === 'waiting' || (!!p.pr.chase?.need && !(p.line && isLive(p.line))));

/** A step Forkspace started by itself from what's on GitHub: what came in, without the instructions around it. */
export function fromGitHub(n: TurnNode): { title: string; lines: string[] } | undefined {
  const m = n.forPr && n.prompt.match(/^The pull request #(\d+)[\s\S]*?:\n\n([\s\S]*)/);
  if (!m) return;
  const body = m[2].split(/\n\n(?:The person decides on every comment|This is the pull request's own chat|Fix what is right to fix)/)[0].replace(/```[\s\S]*?```/g, '');
  const lines = [...body.matchAll(/^(?:\d+\.|-) (.+)/gm)].map((x) => plainText(x[1]).replace(/\s*\(https?:\S+\)/, '').slice(0, 300));
  if (!lines.length) return;
  return { title: n.lookOnly ? (lines.length === 1 ? 'New comment on GitHub' : `${lines.length} comments on GitHub`) : 'To fix, from GitHub', lines };
}
