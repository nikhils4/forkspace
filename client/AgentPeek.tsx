import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CanvasNode, PendingPermission, TurnNode } from '../shared/types.ts';
import { askedFor, threadsOf, turnsOfBranch, type ThreadRow } from './status.ts';
import { useReady } from './review.ts';
import { send, useStore } from './store.ts';
import { Icon } from './icons.tsx';
import { timeAgo } from './ui.tsx';
import { Md, OwnScroll, Permission } from './nodes.tsx';
import { prNeeds } from './PrBar.tsx';
import { prsIn } from './Sidebar.tsx';
import { taskWord, tipFrom } from './Workspace.tsx';

// Rest on an agent, in the left bar or on a tab, and see what it's about: its full name, what you
// asked for, and where it is now. Anything with data-peek="<first step's id>" gets it. It floats on
// top and takes no clicks, so nothing moves.
// When the agent needs you, it opens for use instead: what it said last and its question or
// approval, answered right there. It stays while the pointer is on the row or on it.

const WAIT = 350;
const WIDTH = 320;
const LIVE_WIDTH = 380;
// Time to cross the gap from the row to the open preview before it closes.
const GRACE = 300;

/** What the agent waits on that you can answer here: a tool to allow, its question, or a side question's. */
type Ask = { node: TurnNode; p: PendingPermission; aside?: { id: string; question: string } };
function askOf(nodes: Record<string, CanvasNode>, t: ThreadRow): Ask | null {
  for (const b of t.branches)
    for (const n of turnsOfBranch(nodes, b.branchId)) {
      if (n.status === 'waiting' && n.pending) return { node: n, p: n.pending };
      const a = n.asides?.find((x) => x.pending);
      if (a) return { node: n, p: a.pending!, aside: { id: a.id, question: a.question } };
    }
  return null;
}

/** Why it needs you when there's nothing to answer here. */
function waitsOn(t: ThreadRow) {
  if (prsIn(t).some(prNeeds)) return 'Its pull request needs you.';
  if (t.branches.some((b) => b.branch?.review?.stage === 'found' && b.branch.review.nodeId === b.branch.headNodeId)) return 'Forkspace’s review found problems for you to look at.';
  if (t.branches.some((b) => ['brief', 'stuck', 'paused'].includes(b.branch?.team?.stage ?? ''))) return 'The team is waiting for you.';
  return 'It’s waiting for you.';
}

/** The agent's own words on that step, the last thing it said before it asked. */
const saidLast = (n: TurnNode) => {
  for (let i = n.events.length - 1; i >= 0; i--) {
    const e = n.events[i];
    if (e.t === 'text' && e.text.trim()) return e.text.trim();
  }
  return '';
};

export function AgentPeek() {
  const { nodes, branches, boards } = useStore();
  const ready = useReady();
  const [at, setAt] = useState<{ id: string; x: number; y: number; side: boolean } | null>(null);
  // The answer just sent: a short "Sent" before it closes.
  const [sent, setSent] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const open = useRef(false);
  open.current = !!at;
  const live = useRef(false);
  const close = useRef(() => {});
  useEffect(() => {
    let timer = 0;
    let leaving = 0;
    let over: Element | null = null;
    // The row the preview is showing, so reaching the preview keeps it.
    let shown: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      clearTimeout(leaving);
      over = shown = null;
      setAt(null);
      setSent(false);
    };
    close.current = hide;
    const inBox = (e: Event) => !!box.current?.contains(e.target as Node);
    const move = (e: MouseEvent) => {
      if (inBox(e)) {
        // On the way here the pointer may have crossed other rows: stay on this one.
        clearTimeout(leaving);
        clearTimeout(timer);
        over = shown;
        return;
      }
      // A button inside the row has its own words (Close, More).
      const near = (e.target as Element | null)?.closest?.('[data-peek], [title], input');
      const el = near?.hasAttribute('data-peek') ? near : null;
      if (el === over) return clearTimeout(leaving);
      if (!el || e.buttons) {
        // One you can use waits a moment, so the pointer can get from the row onto it.
        if (live.current && !e.buttons) {
          clearTimeout(leaving);
          leaving = window.setTimeout(hide, GRACE);
          return;
        }
        return hide();
      }
      over = el;
      clearTimeout(timer);
      clearTimeout(leaving);
      const show = () => {
        if (!el.isConnected) return hide();
        const r = el.getBoundingClientRect();
        const side = !!el.closest('.sb');
        shown = el;
        setSent(false);
        setAt({ id: el.getAttribute('data-peek')!, side, x: side ? r.right + 8 : r.left, y: side ? r.top : r.bottom + 6 });
      };
      // Already reading one: the next follows at once. Not from one you can use: the pointer may
      // only be crossing rows on its way to its buttons.
      if ((open.current && !live.current) || el.classList.contains('pinned')) show();
      else timer = window.setTimeout(show, WAIT);
    };
    const outside = (f: () => void) => (e: Event) => !inBox(e) && f();
    const down = outside(hide);
    const key = (e: KeyboardEvent) => (inBox(e) ? e.key === 'Escape' && hide() : hide());
    addEventListener('mouseover', move);
    addEventListener('mousedown', down, true);
    addEventListener('wheel', down, { passive: true, capture: true });
    addEventListener('keydown', key, true);
    addEventListener('blur', hide);
    document.documentElement.addEventListener('mouseleave', hide);
    return () => {
      clearTimeout(timer);
      clearTimeout(leaving);
      removeEventListener('mouseover', move);
      removeEventListener('mousedown', down, true);
      removeEventListener('wheel', down, true);
      removeEventListener('keydown', key, true);
      removeEventListener('blur', hide);
      document.documentElement.removeEventListener('mouseleave', hide);
    };
  }, []);
  const t = useMemo(() => (at ? threadsOf(nodes, branches, boards, ready).find((x) => x.root.id === at.id) : undefined), [at?.id, nodes, branches, boards, ready]);
  const ask = useMemo(() => (t ? askOf(nodes, t) : null), [t, nodes]);
  const needs = !!t && !t.root.completed && (!!ask || t.stage === 'needs' || prsIn(t).some(prNeeds));
  live.current = needs || sent;
  // Sent: closes by itself a moment later.
  useEffect(() => {
    if (!sent) return;
    const h = setTimeout(() => close.current(), 900);
    return () => clearTimeout(h);
  }, [sent]);
  // Near the bottom or right of the window: moved in so all of it shows.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !at) return;
    el.style.top = `${Math.max(8, Math.min(at.y, innerHeight - el.offsetHeight - 8))}px`;
    if (!at.side) el.style.left = `${Math.max(8, Math.min(at.x, innerWidth - el.offsetWidth - 10))}px`;
  });
  if (!at || !t) return null;
  const asked = askedFor(t.root);
  const working = t.stage === 'working' || t.stage === 'checking' || t.stage === 'needs';
  const head = (
    <>
      <div className="tk-peek-t">{t.title}</div>
      <div className="tk-peek-s">{[t.board?.home ? 'Home' : t.board?.name, taskWord(t), timeAgo(t.at)].filter(Boolean).join(' · ')}</div>
    </>
  );
  if (sent || needs) {
    const reply = (decision: 'allow' | 'always' | 'deny' | 'skip' | 'self', extra?: object) => {
      if (!ask) return;
      if (ask.aside) send({ type: 'asideAnswer', nodeId: ask.node.id, id: ask.aside.id, requestId: ask.p.requestId, decision, ...extra });
      else send({ type: 'permission', nodeId: ask.node.id, requestId: ask.p.requestId, decision, ...extra });
      setSent(true);
    };
    const openChat = () => {
      dispatchEvent(new CustomEvent('forkspace:open-step', { detail: ask?.node.id ?? tipFrom(nodes, t.root.id).id }));
      close.current();
    };
    const said = ask && !ask.aside ? saidLast(ask.node) : '';
    return createPortal(
      <div ref={box} className="tk-peek ag-peek ag-peek-live" style={{ left: at.x, top: at.y, width: LIVE_WIDTH }} role="dialog"
        aria-label={`${t.title} needs you`}
        // Keys here are for the preview: the app's shortcuts (Y allows, E marks done) would act on the open chat.
        onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
      >
        {head}
        {sent ? (
          <div className="ag-peek-sent">
            <Icon name="check" size={13} /> Sent. It carries on.
          </div>
        ) : (
          <>
            {ask?.aside ? (
              <div className="ag-peek-b">
                <b>Side question</b>
                <p>{ask.aside.question}</p>
              </div>
            ) : said ? (
              <div className="ag-peek-b">
                <b>It said</b>
                <OwnScroll className="ag-peek-said">
                  <Md text={said.slice(-2000)} />
                </OwnScroll>
              </div>
            ) : null}
            {ask ? <Permission node={ask.node} p={ask.p} onReply={reply} /> : <p className="ag-peek-why">{waitsOn(t)}</p>}
            <div className="ag-peek-foot">
              <button className="pn-link" onClick={openChat}>
                Open chat
              </button>
            </div>
          </>
        )}
      </div>,
      document.body,
    );
  }
  return createPortal(
    <div ref={box} className="tk-peek ag-peek" style={{ left: at.x, top: at.y, width: WIDTH }} role="tooltip">
      {head}
      {asked && asked !== t.title && (
        <div className="ag-peek-b">
          <b>You asked</b>
          <p>{asked.slice(0, 400)}</p>
        </div>
      )}
      {t.now && (
        <div className="ag-peek-b">
          <b>{working ? 'Now' : 'Last'}</b>
          <p>{t.now.slice(0, 400)}</p>
        </div>
      )}
      {t.root.memo && (
        <div className="ag-peek-b">
          <b>Your note</b>
          <p>{t.root.memo.slice(0, 300)}</p>
        </div>
      )}
    </div>,
    document.body,
  );
}
