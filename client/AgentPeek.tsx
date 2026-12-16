import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { askedFor, threadsOf } from './status.ts';
import { useReady } from './review.ts';
import { useStore } from './store.ts';
import { timeAgo } from './ui.tsx';
import { taskWord } from './Workspace.tsx';

// Rest on an agent, in the left bar or on a tab, and see what it's about: its full name, what you
// asked for, and where it is now. Anything with data-peek="<first step's id>" gets it. It floats on
// top and takes no clicks, so nothing moves.

const WAIT = 350;
const WIDTH = 320;

export function AgentPeek() {
  const { nodes, branches, boards } = useStore();
  const ready = useReady();
  const [at, setAt] = useState<{ id: string; x: number; y: number; side: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = useRef(false);
  open.current = !!at;
  useEffect(() => {
    let timer = 0;
    let over: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      over = null;
      setAt(null);
    };
    const move = (e: MouseEvent) => {
      // A button inside the row has its own words (Close, More).
      const near = (e.target as Element | null)?.closest?.('[data-peek], [title], input');
      const el = near?.hasAttribute('data-peek') ? near : null;
      if (el === over) return;
      if (!el || e.buttons) return hide();
      over = el;
      clearTimeout(timer);
      const show = () => {
        if (!el.isConnected) return hide();
        const r = el.getBoundingClientRect();
        const side = !!el.closest('.sb');
        setAt({ id: el.getAttribute('data-peek')!, side, x: side ? r.right + 8 : Math.min(r.left, innerWidth - WIDTH - 10), y: side ? r.top : r.bottom + 6 });
      };
      // Already reading one: the next follows at once.
      if (open.current || el.classList.contains('pinned')) show();
      else timer = window.setTimeout(show, WAIT);
    };
    addEventListener('mouseover', move);
    addEventListener('mousedown', hide, true);
    addEventListener('wheel', hide, { passive: true, capture: true });
    addEventListener('keydown', hide, true);
    addEventListener('blur', hide);
    document.documentElement.addEventListener('mouseleave', hide);
    return () => {
      clearTimeout(timer);
      removeEventListener('mouseover', move);
      removeEventListener('mousedown', hide, true);
      removeEventListener('wheel', hide, true);
      removeEventListener('keydown', hide, true);
      removeEventListener('blur', hide);
      document.documentElement.removeEventListener('mouseleave', hide);
    };
  }, []);
  const t = useMemo(() => (at ? threadsOf(nodes, branches, boards, ready).find((x) => x.root.id === at.id) : undefined), [at?.id, nodes, branches, boards, ready]);
  // Near the bottom of the window: moved up so all of it shows.
  useEffect(() => {
    const el = box.current;
    if (el && at) el.style.top = `${Math.max(8, Math.min(at.y, innerHeight - el.offsetHeight - 8))}px`;
  });
  if (!at || !t) return null;
  const asked = askedFor(t.root);
  const working = t.stage === 'working' || t.stage === 'checking' || t.stage === 'needs';
  return createPortal(
    <div ref={box} className="tk-peek ag-peek" style={{ left: at.x, top: at.y, width: WIDTH }} role="tooltip">
      <div className="tk-peek-t">{t.title}</div>
      <div className="tk-peek-s">{[t.board?.home ? 'Home' : t.board?.name, taskWord(t), timeAgo(t.at)].filter(Boolean).join(' · ')}</div>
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
