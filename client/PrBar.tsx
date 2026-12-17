import { useState, useSyncExternalStore } from 'react';
import type { Branch, PrInfo, PrItem, TurnNode } from '../shared/types.ts';
import { prStage, prsOf } from './status.ts';
import { Icon } from './icons.tsx';
import { request, send, toast } from './store.ts';
import { isLive } from './tree.ts';

// What a pull request needs from you, and what Forkspace says about one in general.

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

/** A step Forkspace started by itself from what's on GitHub: what came in, without the instructions around it. */
export function fromGitHub(n: TurnNode): { title: string; lines: string[] } | undefined {
  const m = n.forPr && n.prompt.match(/^The pull request #(\d+)[\s\S]*?:\n\n([\s\S]*)/);
  if (!m) return;
  const body = m[2].split(/\n\n(?:The person decides on every comment|This is the pull request's own chat|Fix what is right to fix)/)[0].replace(/```[\s\S]*?```/g, '');
  const lines = [...body.matchAll(/^(?:\d+\.|-) (.+)/gm)].map((x) => plainText(x[1]).replace(/\s*\(https?:\S+\)/, '').slice(0, 300));
  if (!lines.length) return;
  return { title: n.lookOnly ? (lines.length === 1 ? 'New comment on GitHub' : `${lines.length} comments on GitHub`) : 'To fix, from GitHub', lines };
}

/** What's open on it, in GitHub's words. */
const Items = ({ items }: { items: PrItem[] }) => (
  <ul>
    {items.slice(0, 6).map((i, n) => (
      <li key={n}>
        <span className="pr-bar-k">
          {KIND[i.kind]}
          {i.who ? ` from ${i.who}` : ''}
          {i.path ? ` on ${i.path.split('/').pop()}${i.line ? `:${i.line}` : ''}` : ''}
        </span>
        {i.url ? (
          <a href={i.url} target="_blank" rel="noreferrer" title="Open it on GitHub">
            {plainText(i.body ?? i.title).slice(0, 600)}
          </a>
        ) : (
          <span>{plainText(i.body ?? i.title).slice(0, 600)}</span>
        )}
      </li>
    ))}
    {items.length > 6 && <li className="pr-bar-k">and {items.length - 6} more on GitHub</li>}
  </ul>
);

const openItems = (pr: PrInfo) => (pr.items ?? []).filter((i) => i.kind !== 'changes');
const fail = (e: any) => toast(String(e?.message ?? e), 'error');

/**
 * Above the reply box, only while a pull request needs you: the question, what the agent would do, and
 * the way on. It folds to one line. It goes as soon as you answer, and the × puts it away without answering.
 * `here`: shown in its own chat. Anywhere else its name is on it, and the way on is its chat.
 */
export function PrNeed({ at, here, onOpen, onSay }: { at: PrHere; here: boolean; onOpen?: () => void; onSay?: (text: string) => void }) {
  const { pr, owner, line } = at;
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  // In the main chat it's one line: the question, and the way to its chat.
  const [folded, setFolded] = useState(!here);
  const items = openItems(pr);
  const waits = line?.status === 'waiting';
  // Its own chat has the permission it asks for, with the buttons.
  if (!prNeeds(at) || (here && waits)) return null;
  const c = pr.chase;
  const run = (msg: Parameters<typeof request>[0]) => {
    setBusy(true);
    request(msg)
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const tell = (text: string) => (setBusy(true), setTimeout(() => setBusy(false), 4000), onSay?.(text));
  const ask = waits ? 'It wants your OK to go on.' : (c?.need ?? '').replace(/`/g, '');
  return (
    <section className={`pn ${folded ? 'fold' : ''}`} aria-label={`Pull request #${pr.number} needs you`}>
      <header className="pn-h">
        <b>{c?.push && !waits ? 'Ready to push' : 'Needs you'}</b>
        {!here && (
          <span className="ellipsis" title={pr.title}>
            #{pr.number}{folded ? '' : ` ${pr.title}`}
          </span>
        )}
        {folded ? (
          <button className="pn-one ellipsis" onClick={() => setFolded(false)} title={ask}>
            {ask}
          </button>
        ) : (
          <span className="spacer" />
        )}
        {folded && !here && (
          <button className="pn-yes" onClick={onOpen}>
            Answer
          </button>
        )}
        {here && !folded && items.length > 0 && (
          <button className="pn-link" aria-expanded={more} onClick={() => setMore(!more)} title="What's open on GitHub">
            {items.length === 1 ? `1 ${KIND[items[0].kind].toLowerCase()}` : `${items.length} open`}
            <Icon name={more ? 'chevronDown' : 'chevronRight'} size={10} />
          </button>
        )}
        <button className="px-btn" aria-expanded={!folded} onClick={() => setFolded(!folded)} title={folded ? 'Show it' : 'Fold to one line'} aria-label={folded ? 'Show it' : 'Fold to one line'}>
          <Icon name={folded ? 'chevronUp' : 'chevronDown'} size={11} />
        </button>
        {!waits && (
          <button className="px-btn" onClick={() => send({ type: 'prHide', branchId: owner.id, url: pr.url })} title="Put this away. It comes back only for something new" aria-label="Put this away">
            <Icon name="x" size={11} />
          </button>
        )}
      </header>
      {!folded && <p className="pn-q">{ask}</p>}
      {!folded && c?.suggest && !waits && (
        <p className="pn-s">
          <span>It suggests:</span> {c.suggest.replace(/`/g, '')}
        </p>
      )}
      {here && more && !folded && <Items items={items} />}
      {!folded && <div className="pn-go">
        {!here ? (
          <button className="pn-yes" onClick={onOpen}>
            Answer
          </button>
        ) : c?.push ? (
          <button className="pn-yes" disabled={busy} onClick={() => run({ type: 'refreshPr', branchId: owner.id, url: pr.url })}>
            {busy ? 'Checking…' : 'I pushed it'}
          </button>
        ) : c?.how === 'answer' ? (
          <button className="pn-yes" disabled={busy} onClick={() => tell(`Go with what you suggested for pull request #${pr.number}.`)}>
            {c.suggest ? 'Yes, do that' : 'Do what it suggests'}
          </button>
        ) : items.length > 0 ? (
          <button className="pn-yes" disabled={busy} onClick={() => run({ type: 'prFix', branchId: owner.id, url: pr.url })}>
            {busy ? 'Starting…' : 'Try again'}
          </button>
        ) : null}
        {here && !c?.push && <span>or write your answer below</span>}
      </div>}
    </section>
  );
}

/** A pull request with no chat yet: where it stands, what's open on it, and a way to hand it over. */
export function PrStart({ at }: { at: PrHere }) {
  const { pr, owner } = at;
  const [busy, setBusy] = useState(false);
  const items = openItems(pr);
  const need = pr.chase?.need;
  const s = prStage(pr);
  const say = need
    ? need.replace(/`/g, '')
    : items.length
      ? `${items.length === 1 ? 'This is' : 'These are'} still open on GitHub. The agent isn't working on ${items.length === 1 ? 'it' : 'them'}.`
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
      .catch(fail)
      .finally(() => setBusy(false));
  };
  return (
    <section className="pr-bar" aria-label={`Pull request #${pr.number}`}>
      <p>
        {need && <b>Needs you: </b>}
        {say}
      </p>
      {items.length > 0 && <Items items={items} />}
      {items.length > 0 && (
        <div className="pr-bar-go">
          <button onClick={fix} disabled={busy}>
            {busy ? 'Starting…' : `Have the agent handle ${items.length === 1 ? 'it' : 'them'}`}
          </button>
        </div>
      )}
    </section>
  );
}
