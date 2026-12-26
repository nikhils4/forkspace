import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TurnNode } from '../shared/types.ts';
import { MERGED_SHOWN, PrStart, prLabel, prNeeds, usePrPick, type PrHere } from './PrBar.tsx';
import { Icon } from './icons.tsx';
import { opensBig } from './Pane.tsx';
import { useStore } from './store.ts';

// Right of the main chat: its pull requests as a list, and under it the chat of the one you picked,
// with one reply box. The others keep going while you read one; their rows say where each stands.

/** Its own chat, or, before it has one, where it stands and a box that starts it. */
export const PrChat = ({ at, on, chat, talk, onBig }: { at: PrHere; on: boolean; chat: (at: PrHere, line: TurnNode, on: boolean) => ReactNode; talk: (at: PrHere) => ReactNode; onBig?: () => void }) =>
  at.line ? (
    chat(at, at.line, on)
  ) : at.pr.state !== 'OPEN' ? (
    <p className="pc-away">{at.pr.state === 'MERGED' ? 'Merged' : 'Closed'}. It had no chat of its own, so ask about it in the main chat.</p>
  ) : (
    <div className="pc-new">
      <div className="pc-new-in">
        <PrStart at={at} />
      </div>
      <div className="px-input" onDoubleClick={(e) => onBig && opensBig(e) && onBig()}>
        {talk(at)}
      </div>
    </div>
  );

export function PrColumn({
  rootId,
  prs,
  onPick,
  onClose,
  onWindow,
  inWindow,
  chat,
  talk,
}: {
  rootId: string;
  prs: PrHere[];
  onPick: (at: PrHere) => void;
  onClose: () => void;
  /** Open one in a window of its own. */
  onWindow: (at: PrHere) => void;
  /** The one that's in that window now. */
  inWindow?: string;
  /** Its own chat, once it has one. */
  chat: (at: PrHere, line: TurnNode, on: boolean) => ReactNode;
  /** A reply box that starts its chat. */
  talk: (at: PrHere) => ReactNode;
}) {
  const { branches } = useStore();
  const pick = usePrPick(rootId);
  const merged = prs.filter((p) => p.pr.state === 'MERGED').slice(-MERGED_SHOWN);
  const now = prs.filter((p) => p.pr.state === 'OPEN' || merged.includes(p) || p.pr.url === pick?.url || prLabel(p.pr, p.line).live);
  const openOnes = now.filter((p) => p.pr.state === 'OPEN').length;
  const mergedOnes = now.filter((p) => p.pr.state === 'MERGED').length;
  const past = prs.filter((p) => !now.includes(p));
  // The ones that want something go first: it needs you, it's being worked on, GitHub has something, it's quiet, it's done.
  const rank = (p: PrHere) => (p.pr.state !== 'OPEN' ? 4 : prNeeds(p) ? 0 : prLabel(p.pr, p.line).working ? 1 : p.pr.items?.length || p.pr.checks?.failing ? 2 : 3);
  // The order is set when a pull request first shows, so rows never jump while you read.
  const order = useRef<string[]>([]);
  for (const p of [...now].sort((a, b) => rank(a) - rank(b))) if (!order.current.includes(p.pr.url)) order.current.push(p.pr.url);
  const rows = [...now].sort((a, b) => order.current.indexOf(a.pr.url) - order.current.indexOf(b.pr.url));
  const [chosen, setChosen] = useState<string | null>(null);
  const has = (url?: string | null) => !!url && rows.some((p) => p.pr.url === url);
  const sel = has(pick?.url) ? pick!.url! : has(chosen) ? chosen! : rows[0]?.pr.url;
  const at = rows.find((p) => p.pr.url === sel);
  useEffect(() => {
    if (pick?.url) setChosen(pick.url);
  }, [pick?.seq]);
  const choose = (p: PrHere) => {
    setChosen(p.pr.url);
    onPick(p);
  };
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    list.current?.querySelector('.pr-row.on')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [sel]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable], .cm-editor, .xterm, [role=dialog]')) return;
      onClose();
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  const st = at && prLabel(at.pr, at.line);
  const own = at?.line && branches[at.line.branchId]?.changes;

  return (
    <section className="pc-col" aria-label="Pull requests">
      <header className="pc-top">
        <button className="pc-back" onClick={onClose} title="Back to the agent's main chat (Esc). The pull requests keep going">
          <Icon name="chevronLeft" size={13} />
          Main chat
        </button>
        <b>Pull requests</b>
        <span className="pc-count">
          {openOnes ? `${openOnes} open` : ''}
          {openOnes && mergedOnes ? ' · ' : ''}
          {mergedOnes ? `${mergedOnes} merged` : ''}
        </span>
      </header>
      {rows.length > 1 && (
        <nav className="pr-rows" ref={list} aria-label="This agent's pull requests">
          {rows.map((p) => {
            const s = prLabel(p.pr, p.line);
            const on = p.pr.url === sel;
            return (
              <button key={p.pr.url} className={`pr-row ${on ? 'on' : ''} k-${s.kind || 'plain'} ${s.working ? 'busy' : ''}`} aria-current={on} onClick={() => choose(p)} onDoubleClick={() => onWindow(p)} title={`${p.pr.title ?? 'Pull request'} #${p.pr.number}\n${s.label}. Double-click to open it large`}>
                <i className={`pr-dot k-${s.kind || 'plain'} ${s.working ? 'busy' : ''}`} aria-hidden />
                <span className="pr-row-n">#{p.pr.number}</span>
                <span className="pr-row-t ellipsis">{p.pr.title ?? 'Pull request'}</span>
                <span className={`pr-row-s k-${s.kind || 'plain'}`}>{s.label}</span>
              </button>
            );
          })}
        </nav>
      )}
      {at && st ? (
        <div className={`pr-detail k-${st.kind || 'plain'} ${st.working ? 'busy' : ''}`} key={at.pr.url}>
          {st.working && <span className="pc-glow" aria-hidden />}
          <header className="pr-detail-head">
            <div className="pr-detail-t">
              <span className="pr-detail-n">#{at.pr.number}</span>
              <span className="pr-detail-name">{at.pr.title ?? 'Pull request'}</span>
            </div>
            <div className="pr-detail-meta">
              <span className={`sb-pr ${st.kind}`}>
                {st.working && <span className="tx-spin sb-st" />}
                {st.label}
              </span>
              {!!own && own.files > 0 && (
                <button className="px-diff" onClick={() => setTimeout(() => dispatchEvent(new CustomEvent('forkspace:changes')), 50)} title="See what changed here (])">
                  {own.insertions > 0 && <span className="add">+{own.insertions}</span>}
                  {own.deletions > 0 && <span className="del">−{own.deletions}</span>}
                </button>
              )}
              <span className="spacer" />
              <button className="px-btn" onClick={() => onWindow(at)} title="Open this chat in its own window" aria-label={`Open #${at.pr.number} in its own window`}>
                <Icon name="expand" size={12} />
              </button>
              <a className="px-btn" href={at.pr.url} target="_blank" rel="noreferrer" title="Open on GitHub" aria-label={`Open #${at.pr.number} on GitHub`}>
                <Icon name="external" size={12} />
              </a>
            </div>
          </header>
          <div className="pr-detail-body" onMouseDown={() => pick?.url !== at.pr.url && onPick(at)}>
            {inWindow === at.pr.url ? <p className="pc-away">Open in its own window.</p> : <PrChat at={at} on={pick?.url === at.pr.url} chat={chat} talk={talk} onBig={() => onWindow(at)} />}
          </div>
        </div>
      ) : (
        <p className="pc-away">No pull requests open.</p>
      )}
      {past.length > 0 && (
        <footer className="pc-past">
          Finished:
          {past.map((p) => (
            <button key={p.pr.url} onClick={() => choose(p)} title={`${p.pr.title ?? 'Pull request'}\nOpen its chat`}>
              #{p.pr.number}
            </button>
          ))}
        </footer>
      )}
    </section>
  );
}

/** Merged ones stay on the strip this long. */
const STRIP_MERGED_MS = 24 * 3600_000;
/** The most rows the strip shows; the rest are one click away. */
const STRIP_ROWS = 3;

/** Under an agent's chat header: one thin line per pull request, the ones that need you first.
 * A row opens that pull request's own chat in the same place; ↗ opens it on GitHub. */
export function PrStrip({ list, onOpen }: { list: PrHere[]; onOpen: (url?: string) => void }) {
  const since = Date.now() - STRIP_MERGED_MS;
  const shown = list.filter((p) => p.pr.state === 'OPEN' || (p.pr.state === 'MERGED' && (p.pr.mergedAt ?? p.pr.checkedAt ?? 0) > since) || prLabel(p.pr, p.line).live);
  if (!shown.length) return null;
  const rank = (p: PrHere) => (p.pr.state !== 'OPEN' ? 5 : prNeeds(p) ? 0 : p.pr.checks?.failing || p.pr.conflicts ? 1 : prLabel(p.pr, p.line).working ? 2 : 3);
  const rows = [...shown].sort((a, b) => rank(a) - rank(b) || a.pr.number - b.pr.number);
  const more = rows.length - STRIP_ROWS;
  return (
    <div className="pr-strip" role="list" aria-label="Pull requests">
      {rows.slice(0, STRIP_ROWS).map((p) => {
        const s = prLabel(p.pr, p.line);
        const k = s.kind || 'plain';
        return (
          <div key={p.pr.url} role="listitem" className={`prs-row k-${k} ${p.pr.state !== 'OPEN' ? 'past' : ''}`}>
            <button className="prs-main" onClick={() => onOpen(p.pr.url)} title={`${p.pr.title ?? 'Pull request'} #${p.pr.number}\n${s.label}${p.pr.chase?.need ? `\n${p.pr.chase.need}` : ''}\nClick to open it in a window`}>
              <i className={`pr-dot k-${k} ${s.working ? 'busy' : ''}`} aria-hidden />
              <span className="prs-n">#{p.pr.number}</span>
              <span className="prs-t ellipsis">{p.pr.title ?? 'Pull request'}</span>
              <span className={`prs-s k-${k}`}>{s.label}</span>
            </button>
            <a className="prs-gh" href={p.pr.url} target="_blank" rel="noreferrer" title="Open on GitHub" aria-label={`Open #${p.pr.number} on GitHub`}>
              <Icon name="external" size={11} />
            </a>
          </div>
        );
      })}
      {more > 0 && (
        <button className="prs-more" onClick={() => onOpen()}>
          +{more} more
        </button>
      )}
    </div>
  );
}
