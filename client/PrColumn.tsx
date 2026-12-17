import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TurnNode } from '../shared/types.ts';
import { PrBar, prLabel, prNeeds, usePrPick, type PrHere } from './PrBar.tsx';
import { Icon } from './icons.tsx';
import { Grip } from './Grip.tsx';
import { useStore } from './store.ts';

// Right of the main chat: one card for each of its pull requests, joined to it by a line. Each card is
// that pull request's own chat with its own reply box, so it goes on whatever the others are doing.

/** This many cards start open; the rest start as one line. */
const OPEN_AT_FIRST = 2;

export function PrColumn({
  rootId,
  prs,
  onPick,
  onClose,
  chat,
  talk,
}: {
  rootId: string;
  prs: PrHere[];
  onPick: (at: PrHere) => void;
  onClose: () => void;
  /** Its own chat, once it has one. */
  chat: (at: PrHere, line: TurnNode, on: boolean) => ReactNode;
  /** A reply box that starts its chat. */
  talk: (at: PrHere) => ReactNode;
}) {
  const { branches } = useStore();
  const pick = usePrPick(rootId);
  const now = prs.filter((p) => p.pr.state === 'OPEN' || p.pr.url === pick?.url || prLabel(p.pr, p.line).live);
  const past = prs.filter((p) => !now.includes(p));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // Decided once per pull request, so a card never opens or folds by itself while you read.
  const first = useRef<Record<string, boolean>>({});
  // The ones with something in them go first.
  const busy = (p: PrHere) => (prNeeds(p) ? 0 : p.line ? 1 : p.pr.items?.length || p.pr.checks?.failing ? 2 : 3);
  for (const p of now.filter((x) => first.current[x.pr.url] === undefined).sort((a, b) => busy(a) - busy(b)))
    first.current[p.pr.url] = now.filter((x) => first.current[x.pr.url]).length < OPEN_AT_FIRST;
  // A card you made taller or shorter stays that way while it's on screen.
  const [tall, setTall] = useState<Record<string, number>>({});
  const isOpen = (url: string) => open[url] ?? first.current[url];
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pick?.url) return;
    setOpen((o) => ({ ...o, [pick.url!]: true }));
    const t = setTimeout(() => list.current?.querySelector(`[data-pr="${CSS.escape(pick.url!)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
    return () => clearTimeout(t);
  }, [pick?.seq]);

  return (
    <section className="pc-col" aria-label="Pull requests">
      <header className="pc-top">
        <span>
          {now.length === 1 ? '1 pull request' : `${now.length} pull requests`}
        </span>
        <button className="px-btn" onClick={onClose} title="Hide the pull requests. They keep going" aria-label="Hide the pull requests">
          <Icon name="x" size={12} />
        </button>
      </header>
      <div className="pc-list" ref={list}>
        {now.map((at, i) => {
          const { pr, line } = at;
          const on = pr.url === pick?.url;
          const shown = isOpen(pr.url);
          const st = prLabel(pr, line);
          const own = line && branches[line.branchId]?.changes;
          return (
            <article key={pr.url} style={shown && tall[pr.url] ? { flex: 'none', height: tall[pr.url] } : undefined} data-pr={pr.url} className={`pc ${shown ? 'open' : ''} ${on ? 'on' : ''} ${st.kind}`} onMouseDown={() => !on && shown && onPick(at)} aria-label={`Pull request #${pr.number}`}>
              <header className="pc-head">
                <button
                  className="pc-fold"
                  aria-expanded={shown}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => (shown ? setOpen((o) => ({ ...o, [pr.url]: false })) : onPick(at))}
                  title={`${pr.title ?? 'Pull request'} #${pr.number}\n${shown ? 'Click to fold' : 'Click to open its chat'}`}
                >
                  <Icon name={shown ? 'chevronDown' : 'chevronRight'} size={11} />
                  <b>#{pr.number}</b>
                  <span className="ellipsis">{pr.title ?? 'Pull request'}</span>
                </button>
                {!!own && own.files > 0 && (
                  <button className="px-diff" onClick={() => setTimeout(() => dispatchEvent(new CustomEvent('forkspace:changes')), 50)} title="See what changed here (])">
                    {own.insertions > 0 && <span className="add">+{own.insertions}</span>}
                    {own.deletions > 0 && <span className="del">−{own.deletions}</span>}
                  </button>
                )}
                <span className={`sb-pr ${st.kind}`}>
                  {st.working && <span className="tx-spin sb-st" />}
                  {st.label}
                </span>
                <a className="px-btn" href={pr.url} target="_blank" rel="noreferrer" title="Open on GitHub" aria-label={`Open #${pr.number} on GitHub`} onMouseDown={(e) => e.stopPropagation()}>
                  <Icon name="external" size={12} />
                </a>
              </header>
              {shown &&
                (line ? (
                  chat(at, line, on)
                ) : (
                  <div className="pc-new">
                    <div className="pc-new-in">
                      <PrBar at={at} here card />
                    </div>
                    <div className="px-input">{talk(at)}</div>
                  </div>
                ))}
              {shown && i < now.length - 1 && (
                <Grip
                  axis="y"
                  className="grip-card"
                  label={`Height of #${pr.number}`}
                  start={(g) => {
                    const card = g.parentElement!;
                    const to = (h: number) => setTall((t) => ({ ...t, [pr.url]: h }));
                    return { at: card.offsetHeight, min: 180, max: Math.max(list.current!.clientHeight, 320), to, done: to };
                  }}
                  reset={() => setTall(({ [pr.url]: _, ...t }) => t)}
                />
              )}
            </article>
          );
        })}
      </div>
      {past.length > 0 && (
        <footer className="pc-past">
          Finished:
          {past.map((at) => (
            <button key={at.pr.url} onClick={() => onPick(at)} title={`${at.pr.title ?? 'Pull request'}\nOpen its chat`}>
              #{at.pr.number}
            </button>
          ))}
        </footer>
      )}
    </section>
  );
}
