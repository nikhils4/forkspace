import { useState, useSyncExternalStore } from 'react';
import { autoMergeLine, plainText, prNeeds, type PrHere } from '../shared/pr.ts';
import type { PrInfo, PrItem } from '../shared/types.ts';
import { prStage } from './status.ts';
import { Icon } from './icons.tsx';
import { request, runInTerminal, send, toast } from './store.ts';
import { asOneRun } from '../shared/prrun.ts';

// What a pull request needs from you. Its label and the rules both screens share are in shared/pr.ts.
export { MERGED_SHOWN, fromGitHub, prLabel, prNeeds, prsHere, type PrHere } from '../shared/pr.ts';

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

const KIND: Record<PrItem['kind'], string> = { check: 'Failing check', bug: 'Bug report', comment: 'Comment', conflict: 'Conflict', changes: 'Changes asked' };
/** What's open on it, in GitHub's words. */
const Items = ({ items, more = 0 }: { items: PrItem[]; more?: number }) => (
  <ul>
    {items.slice(0, 6).map((i, n) => (
      <li key={n}>
        <span className="pr-bar-k">
          {KIND[i.kind]}
          {i.who ? ` from ${i.who}` : ''}
          {i.path ? ` on ${i.path.split('/').pop()}${i.line ? `:${i.line}` : ''}` : ''}
          {i.moved ? ', lines changed since' : ''}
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
    {items.length + more > 6 && <li className="pr-bar-k">and {items.length + more - Math.min(items.length, 6)} more on GitHub</li>}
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
  // Commands for you to run: a to-do, shown in its own colour, never a question.
  const runs = !!c?.push && !waits;
  const cmds = runs ? (c?.commands ?? []) : [];
  const gitHere = c?.local;
  const left = gitHere && (gitHere.ahead || gitHere.dirty) ? [gitHere.ahead ? `${gitHere.ahead} commit${gitHere.ahead === 1 ? '' : 's'} not pushed` : '', gitHere.dirty ? `${gitHere.dirty} changed file${gitHere.dirty === 1 ? '' : 's'} not committed` : ''].filter(Boolean).join(', ') : '';
  return (
    <section className={`pn ${folded ? 'fold' : ''} ${runs ? 'pn-run' : ''}`} aria-label={`Pull request #${pr.number} ${runs ? 'has commands for you to run' : 'needs you'}`}>
      <header className="pn-h">
        <b>{runs ? 'For you to run' : 'Needs you'}</b>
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
          <button className="pn-yes" disabled={busy} onClick={runs ? () => run({ type: 'refreshPr', branchId: owner.id, url: pr.url }) : onOpen}>
            {runs ? (busy ? 'Checking…' : 'I ran them') : 'Answer'}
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
      {!folded && <p className="pn-q">{ask}{left ? <span className="pn-left"> Git here: {left}.</span> : null}</p>}
      {!folded && cmds.length > 0 && (
        <div className="pn-cmds">
          <pre>{cmds.join('\n')}</pre>
          <div className="pn-cmd-acts">
            <button className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(cmds.join('\n')).then(() => toast('Commands copied'), () => toast('Could not copy', 'error'))}>
              <Icon name="copy" size={12} /> Copy
            </button>
            {here && (
              <button className="btn sm ghost" onClick={() => runInTerminal(line?.branchId ?? owner.id, `pr:${pr.number}`, asOneRun(cmds))} title="Runs them in this agent's terminal, one after another">
                <Icon name="terminal" size={12} /> Run in terminal
              </button>
            )}
          </div>
        </div>
      )}
      {!folded && !waits && c?.points?.length ? (
        <ol className="pn-pts" aria-label="Each comment">
          {c.points.map((p, i) => (
            <li key={i}>
              <span className="pn-n">{i + 1}</span>
              <div>
                <p>
                  <span>Comment</span> {p.said.replace(/`/g, '')}
                </p>
                {p.fix && (
                  <p>
                    <span>Fix</span> {p.fix.replace(/`/g, '')}
                  </p>
                )}
                {p.plan && (
                  <p>
                    <span>Plan</span> {p.plan.replace(/`/g, '')}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        !folded &&
        c?.suggest &&
        !waits && (
          <p className="pn-s">
            <span>It suggests:</span> {c.suggest.replace(/`/g, '')}
          </p>
        )
      )}
      {here && more && !folded && <Items items={items} more={pr.moreItems} />}
      {!folded && <div className="pn-go">
        {!here && !runs ? (
          <button className="pn-yes" onClick={onOpen}>
            Answer
          </button>
        ) : c?.push ? (
          <button className="pn-yes" disabled={busy} onClick={() => run({ type: 'refreshPr', branchId: owner.id, url: pr.url })} title="Forkspace checks git and GitHub again. This goes once nothing is left to push">
            {busy ? 'Checking…' : 'I ran them'}
          </button>
        ) : c?.how === 'answer' && c.suggest ? (
          <button className="pn-yes" disabled={busy} onClick={() => tell(`Go with what you suggested for pull request #${pr.number}.`)}>
            Yes, do that
          </button>
        ) : items.length > 0 ? (
          <button className="pn-yes" disabled={busy} onClick={() => run({ type: 'prFix', branchId: owner.id, url: pr.url })}>
            {busy ? 'Starting…' : 'Try again'}
          </button>
        ) : null}
        {here && !c?.push && <span>{c?.how === 'answer' && !c.suggest ? 'Write your answer below' : 'or write your answer below'}</span>}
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
  const merging = autoMergeLine(pr);
  const say = need
    ? need.replace(/`/g, '')
    : merging
      ? merging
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
              : pr.draft
                ? 'A draft. Nothing for you to do.'
                : pr.unread
                  ? `Forkspace couldn't read all of its ${pr.unread === 'checks' ? 'checks' : 'review comments'}. Look on GitHub before you merge.`
                  : pr.blocked
                    ? "Nothing open here, but GitHub says it can't merge yet. Look on GitHub for why."
                  : pr.needsApproval
                    ? 'Nothing open. A reviewer still has to approve it.'
                    : pr.toResolve
                      ? `GitHub won't merge it yet: resolve ${pr.toResolve === 1 ? 'its last review thread' : `its ${pr.toResolve} open review threads`}.${pr.approved ? '' : ' It may need an approval after that.'}`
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
      {items.length > 0 && <Items items={items} more={pr.moreItems} />}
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
