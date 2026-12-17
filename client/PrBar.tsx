import { useState, useSyncExternalStore } from 'react';
import type { Branch, PrInfo, PrItem, TurnNode } from '../shared/types.ts';
import { prStage, prsOf } from './status.ts';
import { request, toast } from './store.ts';
import { isLive } from './tree.ts';

// Above the reply box: a pull request that needs you. What it needs in plain
// words, the comments or failing checks themselves, and the one button that moves it on.

/** The pull request picked for each agent (its first step's id), from the sidebar or by clicking its card. */
type PrPick = { url?: string; seq: number };
let shown: Record<string, PrPick | undefined> = {};
const hear = new Set<() => void>();
export const showPr = (rootId: string, url?: string) => {
  if (!url && !shown[rootId]?.url) return;
  shown = { ...shown, [rootId]: { url, seq: (shown[rootId]?.seq ?? 0) + 1 } };
  for (const f of hear) f();
};
const listen = (f: () => void) => (hear.add(f), () => void hear.delete(f));
export const usePrPick = (rootId: string) => useSyncExternalStore(listen, () => shown[rootId]);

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

const KIND: Record<PrItem['kind'], string> = { check: 'Failing check', bug: 'Bug report', comment: 'Comment', conflict: 'Conflict', changes: 'Changes asked' };
const plainText = (s: string) => s.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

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

/** `here`: shown in its own chat. `card`: in its card, which already has its name and state on top. */
export function PrBar({ at, here, card, onOpen, onSay }: { at: PrHere; here: boolean; card?: boolean; onOpen?: () => void; onSay?: (text: string) => void }) {
  const { pr, owner, line } = at;
  const [busy, setBusy] = useState(false);
  const need = pr.chase?.need;
  const how = need ? (pr.chase?.push ? 'push' : (pr.chase?.how ?? 'fix')) : undefined;
  const live = !!line && isLive(line);
  const waits = line?.status === 'waiting';
  const items = (pr.items ?? []).filter((i) => i.kind !== 'changes');
  const s = prStage(pr);
  // New ones start a step by themselves, so what's left in a pull request's own chat has been gone through.
  const dealt = !!line && !live && !need && items.length > 0 && items.every((i) => i.kind === 'comment' || i.kind === 'bug');
  const say = waits
    ? here
      ? 'It asks for your OK above.'
      : 'Its chat is waiting for your OK.'
    : live
      ? line.lookOnly
        ? 'The agent is reading the comments. It will ask you what to do.'
        : 'The agent is working on it.'
      : need
        ? need.replace(/`/g, '')
        : dealt
          ? `The agent has answered ${items.length === 1 ? 'this' : 'these'} in ${here ? 'this' : 'its own'} chat. Still open on GitHub until someone replies or resolves ${items.length === 1 ? 'it' : 'them'} there.`
          : items.length
          ? `${items.length === 1 ? 'This is' : 'These are'} still open on GitHub. The agent isn't working on ${items.length === 1 ? 'it' : 'them'}.`
          : s === 'merged'
            ? 'Merged.'
            : s === 'ready'
              ? 'Nothing open. Ready to merge.'
              : s === 'checking'
                ? 'Checks are running. Nothing for you to do.'
                : s === 'failing'
                  ? pr.conflicts ? 'It conflicts with its base branch.' : 'A check is failing.'
                : s === 'feedback'
                  ? 'A reviewer asked for changes.'
                  : 'Nothing for you to do.';
  const fix = () => {
    setBusy(true);
    request({ type: 'prFix', branchId: owner.id, url: pr.url })
      .catch((e) => toast(String(e?.message ?? e), 'error'))
      .finally(() => setBusy(false));
  };
  const needs = waits || (!!need && !live);
  // Only its own chat has the question and the answer box; from anywhere else, go there first.
  const go = !!line && !here;
  // Its own chat says the rest: what it's doing, or the permission it asks for.
  if (card && line && (live || (!needs && !items.length))) return null;
  return (
    <section className={`pr-bar ${needs ? 'needs' : ''} ${card ? 'in-card' : ''}`} aria-label={`Pull request #${pr.number}`}>
      {!card && (
      <div className="pr-bar-h">
        <b>#{pr.number}</b>
        <span className="pr-bar-t ellipsis">{pr.title ?? 'Pull request'}</span>
        <a href={pr.url} target="_blank" rel="noreferrer">
          Open on GitHub
        </a>
      </div>
      )}
      <p>
        {needs && <b>Needs you: </b>}
        {say}
      </p>
      {items.length > 0 && !go && (
        <ul>
          {items.slice(0, 4).map((i, n) => (
            <li key={n}>
              <span className="pr-bar-k">
                {KIND[i.kind]}
                {i.who ? ` from ${i.who}` : ''}
                {i.path ? ` on ${i.path.split('/').pop()}${i.line ? `:${i.line}` : ''}` : ''}
              </span>
              {i.url ? (
                <a href={i.url} target="_blank" rel="noreferrer" title="Open it on GitHub">
                  {plainText(i.body ?? i.title).slice(0, 400)}
                </a>
              ) : (
                <span>{plainText(i.body ?? i.title).slice(0, 400)}</span>
              )}
            </li>
          ))}
          {items.length > 4 && <li className="pr-bar-k">and {items.length - 4} more on GitHub</li>}
        </ul>
      )}
      {(go || (!live && (how === 'answer' || (items.length > 0 && how !== 'push' && !dealt)))) && (
        <div className="pr-bar-go">
          {go ? (
            <button onClick={onOpen}>{needs ? 'Open its chat to answer' : 'Open its chat'}</button>
          ) : how === 'answer' ? (
            <>
              <button onClick={() => onSay?.(`Go with what you suggested for pull request #${pr.number}.`)}>Do what it suggests</button>
              <span>or reply below with what you want</span>
            </>
          ) : (
            <button onClick={fix} disabled={busy}>
              {busy ? 'Starting…' : `Have the agent handle ${items.length === 1 ? 'it' : 'them'}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
