import { useEffect, useRef, useState } from 'react';
import type { Board, Lesson } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { Md } from './nodes.tsx';
import { loadWalks, putLessons, request, send, toast, useStore } from './store.ts';
import { openWalk } from './Walkthrough.tsx';
import { timeAgo, useTick } from './ui.tsx';

// The teacher for a project: ask how anything works, and read what it taught after each step.
// It reads the real code and explains it in plain words, with links to the files.

const STARTERS = ['Give me a tour of this codebase', 'What does this project do for the business?', 'Where does the data come from, and where does it go?'];

function LessonCard({ l, open, onToggle, onAsk }: { l: Lesson; open: boolean; onToggle: () => void; onAsk: (q: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent).detail !== l.id) return;
      if (!open) onToggle();
      setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    };
    addEventListener('forkspace:lesson', on);
    return () => removeEventListener('forkspace:lesson', on);
  });
  return (
    <article className={`ls ${open ? 'open' : ''}`} ref={ref}>
      <button className="ls-head" onClick={onToggle}>
        <span className={`ls-kind k-${l.kind}`}>{l.kind === 'ask' ? <Icon name="chat" size={11} /> : <Icon name="spark" size={11} />}</span>
        <span className="ls-titles">
          <b>{l.title}</b>
          <span className="ls-from">
            {l.kind === 'ask' ? `You asked: ${l.question}` : `From: ${l.question ?? 'a step'}`} · {timeAgo(l.at)}
          </span>
        </span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={13} />
      </button>
      {open && (
        <div className="ls-body">
          <Md text={l.markdown} />
          {l.files.length > 0 && (
            <div className="ls-files">
              {l.files.map((f) => (
                <button key={f} onClick={() => navigator.clipboard?.writeText(f).then(() => toast('Path copied'))} title="Copy the path">
                  <Icon name="file" size={11} />
                  {f}
                </button>
              ))}
            </div>
          )}
          {l.next.length > 0 && (
            <div className="ls-next">
              {l.next.map((q) => (
                <button key={q} onClick={() => onAsk(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
          <button className="ls-del" onClick={() => send({ type: 'deleteLesson', id: l.id })}>
            Remove
          </button>
        </div>
      )}
    </article>
  );
}

export function LearnPanel({ board, onClose }: { board: Board; onClose?: () => void }) {
  useTick();
  const { lessons, teacher, walks } = useStore();
  useEffect(loadWalks, []);
  const walksHere = (walks ?? []).filter((w) => w.boardId === board.id);
  const list = lessons[board.id];
  const doing = teacher[board.id];
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!list) request<Lesson[]>({ type: 'lessons', boardId: board.id }).then((l) => putLessons(board.id, l ?? []), () => {});
  }, [board.id]);
  // The newest lesson opens by itself.
  const newest = list?.[0]?.id;
  useEffect(() => {
    if (newest) setOpen(newest);
  }, [newest]);
  const ask = (question: string) => {
    const text = question.trim();
    if (!text) return;
    request({ type: 'teach', boardId: board.id, question: text }).then(
      () => setQ(''),
      (e: Error) => toast(e.message, 'error'),
    );
  };
  const learnOn = board.learn?.on !== false;
  return (
    <aside className="lp" aria-label="Learn">
      <header className="lp-head">
        <Icon name="cap" size={14} />
        <b>Learn</b>
        <span className="lp-sub">{board.name}</span>
        <span className="spacer" />
        <button
          className={`lp-auto ${learnOn ? 'on' : ''}`}
          onClick={() => send({ type: 'updateBoard', id: board.id, patch: { learn: { on: !learnOn, level: board.learn?.level ?? 'growing' } } })}
          title={learnOn ? 'A lesson after each step an agent finishes. Click to stop.' : 'Click to get a lesson after each step an agent finishes'}
        >
          <span className="lp-dot" /> After each step
        </button>
        {onClose && (
          <button className="px-btn" onClick={onClose} aria-label="Close Learn" title="Close">
            <Icon name="x" size={12} />
          </button>
        )}
      </header>
      <div className="lp-ask">
        <textarea
          value={q}
          rows={2}
          placeholder="Ask how anything here works…"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), ask(q));
          }}
        />
        <button className="lp-send" onClick={() => ask(q)} disabled={!q.trim()} aria-label="Ask">
          <Icon name="send" size={13} />
        </button>
      </div>
      {doing && (
        <div className="lp-doing">
          <span className="tx-spin" /> {doing}
        </div>
      )}
      {walksHere.length > 0 && (
        <div className="lp-walks">
          <span className="lp-walks-head">Walkthroughs</span>
          {walksHere.map((w) => (
            <button key={w.id} onClick={() => openWalk(w.branchId)} title="Open: code on the left, steps on the right">
              <Icon name="cap" size={12} />
              <span className="ellipsis">{w.title}</span>
              <span className="faint">{w.steps.length} steps · {timeAgo(w.at)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="lp-list">
        {list && !list.length && !doing && (
          <div className="lp-empty">
            <p>The teacher reads this project's code and explains it in plain words: how a part works, why it matters to the business, and how it connects to the rest.</p>
            <div className="ls-next">
              {STARTERS.map((s) => (
                <button key={s} onClick={() => ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {list?.map((l) => <LessonCard key={l.id} l={l} open={open === l.id} onToggle={() => setOpen(open === l.id ? null : l.id)} onAsk={ask} />)}
      </div>
    </aside>
  );
}
