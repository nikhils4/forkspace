import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { Md } from './nodes.tsx';
import { fileOf, say, type ChatItem } from './watch.ts';

// Watch's chat: the conversation with the agent down the right side, like the chat in an editor.
// What you asked, what it said back, and each thing it did as one small line (click a file's line
// to open it). It follows the newest line unless you've scrolled up to read; the message box sits
// at the bottom.

/** Past this many lines, the oldest are left out: Watch is for now, the full chat has the rest. */
const MAX = 300;

const ICON: Record<string, string> = { Read: 'file', Edit: 'code', MultiEdit: 'code', Write: 'code', Bash: 'terminal', Grep: 'search', Glob: 'search' };

export function WatchChat({
  items,
  cwd,
  activity,
  playing,
  onOpen,
  children,
}: {
  items: ChatItem[];
  cwd?: string;
  /** What it's doing right now, while it works. */
  activity: string | null;
  /** The action the replay is on. */
  playing: string | null;
  onOpen: (path: string) => void;
  /** The question waiting on you, and the message box. */
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const shown = items.slice(-MAX);
  const last = shown[shown.length - 1];
  const sig = `${shown.length}:${last?.k === 'says' ? last.text.length : ''}:${activity}`;
  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [sig]);

  return (
    <aside className="wc" aria-label="Chat with the agent">
      <div className="wt-label">
        <Icon name="chat" size={12} /> Chat
      </div>
      <div
        className="wc-list"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {items.length > MAX && <div className="wc-info">Earlier messages are in its chat.</div>}
        {shown.map((it) => {
          if (it.k === 'you')
            return (
              <div key={it.id} className={`wc-you ${it.waiting ? 'waiting' : ''}`}>
                <div className="wc-bubble">{it.text}</div>
                {it.waiting && <span className="wc-wait">Waiting: runs when this step finishes</span>}
              </div>
            );
          if (it.k === 'says')
            return (
              <div key={it.id} className="wc-says">
                <Md text={it.text} partial={it.partial} />
              </div>
            );
          if (it.k === 'info')
            return (
              <div key={it.id} className="wc-info">
                {it.text}
              </div>
            );
          const e = it.act.e;
          const file = fileOf(e, cwd);
          const running = e.result == null && !e.isError;
          const line = (
            <>
              {running ? <span className="tx-spin" /> : <Icon name={ICON[e.name] ?? 'spark'} size={11} />}
              <span className="ellipsis">{say(e, cwd)}</span>
            </>
          );
          const cls = `wc-act ${e.isError ? 'err' : ''} ${playing === it.act.key ? 'on' : ''}`;
          return file ? (
            <button key={it.id} className={cls} onClick={() => onOpen(file)} title={`Open ${file}`}>
              {line}
            </button>
          ) : (
            <div key={it.id} className={cls} title={e.name}>
              {line}
            </div>
          );
        })}
        {activity && (
          <div className="wc-now">
            <span className="tx-spin" /> {activity}
          </div>
        )}
        {!items.length && <div className="wc-info">Its messages and what it does show here.</div>}
      </div>
      <div className="wc-foot">{children}</div>
    </aside>
  );
}
