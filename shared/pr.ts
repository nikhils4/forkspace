import { prStage, prsOf } from './stage.ts';
import type { Branch, PrInfo, TurnNode } from './types.ts';

// What the desktop and the phones both say about a pull request.

const isLive = (t: TurnNode) => t.status === 'running' || t.status === 'waiting';
/** The HTML GitHub draws in a comment. Anything else in angle brackets is code someone wrote (`Map<string, User>`, `<Button>`). */
const TAGS = 'a|b|i|p|br|hr|em|strong|sub|sup|kbd|img|picture|source|video|details|summary|div|span|center|font|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|code|pre';
const ATTRS = `(?:\\s+[\\w:-]+(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+))?)*`;
const CODE = '(`{3,}|~{3,})[\\s\\S]*?(?:\\1|$)|(`{1,2})(?!`)[^\\n]*?\\2';
const MARKUP = new RegExp(`${CODE}|<!--[\\s\\S]*?-->|</?(?:${TAGS})${ATTRS}\\s*/?>`, 'g');
const FOLDED = new RegExp(`${CODE}|<details${ATTRS}\\s*>[\\s\\S]*?</details>`, 'g');
/** A comment without GitHub's markup and hidden markers. Code, in fences or backticks, stays as written.
 * folded: leave out what's folded away too (a bot's long extras). */
export function cleanMarkup(s: string, gap = '', folded = false) {
  const strip = (t: string, re: RegExp) => t.replace(re, (m, fence, tick) => (fence || tick ? m : gap));
  return strip(folded ? strip(s, FOLDED) : s, MARKUP);
}
export const plainText = (s: string) => cleanMarkup(s, ' ').replace(/\s+/g, ' ').trim();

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
  if (st === 'feedback') return is(talk ? `${talk} comment${talk === 1 ? '' : 's'}` : 'Changes asked', 'talk');
  if (st === 'checking') return is('Checks running', 'run');
  if (st === 'ready') return is('Ready to merge', 'ok');
  if (st === 'review' && !pr.draft) return is(pr.unread || pr.blocked ? 'Check GitHub' : pr.needsApproval ? 'Waiting for approval' : `${pr.toResolve} to resolve`);
  return is(st === 'review' ? 'Draft' : 'Open');
}

/** Go mode's auto-merge, in a line: why it couldn't merge this commit, or that it merged it. */
export function autoMergeLine(pr: PrInfo): string | undefined {
  const a = pr.autoMerge;
  if (!a) return undefined;
  if (pr.state === 'MERGED' && !a.error) return 'Forkspace merged it, as your project settings say.';
  if (pr.state === 'OPEN' && a.held && a.sha === pr.sha) return `Forkspace left this one for you to merge: ${a.held}.`;
  if (pr.state === 'OPEN' && a.error && a.sha === pr.sha) return `Forkspace couldn’t merge it: ${a.error}. Merge it on GitHub, or push a new commit and it tries again.`;
  return undefined;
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
export const prNeeds = (p: Pick<PrHere, 'pr' | 'line'>) => p.pr.state === 'OPEN' && (p.line?.status === 'waiting' || (!!p.pr.chase?.need && !(p.line && isLive(p.line))));

/** A failed step that had already done something carries on as a new one, with this as its message. */
export const AGAIN = 'Carry on from where you stopped.';
/** What the chat shows when an agent carries on after a restart. */
export const CARRY_ON = 'Forkspace restarted while you were working on this. Carry on from where you stopped.';
/** Team mode's own messages: a round of fixes, the build after you approve a brief, parts joined, a brief redone. */
const TEAM_SAYS = /^(Round \d+\. Forkspace checked|Brief approved\. Build|All \d+ parts were built at once|Write the brief again, ending with the forkspace-brief block)/;

/** A step Forkspace wrote the message for (what came in on GitHub, the review's findings, a team round, a
 * carry on, the Home agent starting it), not one you typed. A pull request's own chat marks every step
 * forPr, and your reply in a team gets the 'fix' role too: Forkspace's own start with fixed words.
 * A carry on that brings along something you wrote is yours. */
export const byForkspace = (n: TurnNode) =>
  (!!(n.forPr || n.teamRole === 'fix') && /^The pull request #\d+/.test(n.prompt)) || TEAM_SAYS.test(n.prompt) || n.prompt === AGAIN || n.prompt === CARRY_ON || !!n.fromReview || !!n.fromHome;

/** A step Forkspace started by itself from what's on GitHub: what came in, without the instructions around it. */
export function fromGitHub(n: TurnNode): { title: string; lines: string[] } | undefined {
  const m = n.forPr && n.prompt.match(/^The pull request #(\d+)[\s\S]*?:\n\n([\s\S]*)/);
  if (!m) return;
  const body = m[2].split(/\n\n(?:The person decides on every comment|This is the pull request's own chat|Fix what is right to fix)/)[0].replace(/```[\s\S]*?```/g, '');
  const lines = [...body.matchAll(/^(?:\d+\.|-) (.+)/gm)].map((x) => plainText(x[1]).replace(/\s*\(https?:\S+\)/, '').slice(0, 300));
  if (!lines.length) return;
  return { title: n.lookOnly ? (lines.length === 1 ? 'New comment on GitHub' : `${lines.length} comments on GitHub`) : 'To fix, from GitHub', lines };
}
