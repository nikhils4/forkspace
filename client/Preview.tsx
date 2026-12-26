import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Board, TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { request, send, useSelect } from './store.ts';
import './preview.css';

// Your app, live, right of the chat. It shows the project's app address (or one you typed here),
// reloads after a step that changed files, and never starts anything itself.

const OPEN = 'forkspace:preview';
const ADDR = 'forkspace:preview-url';
const WIDTH = 'forkspace:preview-phone';
const PHONE = 390;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {}
};

// Open or shut, shared by the button on the chat, the shortcut and the panel itself.
let open = read(OPEN) === 'open';
const listeners = new Set<() => void>();
export function setPreviewOpen(v: boolean) {
  if (v === open) return;
  open = v;
  write(OPEN, v ? 'open' : 'closed');
  listeners.forEach((l) => l());
}
export const togglePreview = () => setPreviewOpen(!open);
export const usePreviewOpen = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => open,
  );

/** The address you last loaded here, per project. */
const saved = (): Record<string, string> => {
  try {
    return JSON.parse(read(ADDR) || '{}');
  } catch {
    return {};
  }
};

/** "localhost:3000" becomes http://localhost:3000. Anything that isn't http(s) is refused. */
export function normalUrl(text: string): string | null {
  let t = text.trim();
  if (!t) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `${/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(t) ? 'http' : 'https'}://${t}`;
  try {
    const u = new URL(t);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** When this project's latest step that changed files ended (0: none yet). A number, so it only moves when one ends. */
const lastChange = (boardId: string) => (s: { nodes: Record<string, unknown> }) => {
  let at = 0;
  for (const n of Object.values(s.nodes) as TurnNode[]) {
    if (n.kind !== 'turn' || n.boardId !== boardId || n.status !== 'done' || !n.finishedAt || n.finishedAt <= at) continue;
    if (n.diffStat?.files || n.events.some((e) => e.t === 'tool' && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(e.name))) at = n.finishedAt;
  }
  return at;
};

type Seen = 'loading' | 'ok' | 'slow' | 'down' | 'blocked';

export function PreviewPanel({ board }: { board: Board }) {
  const [url, setUrl] = useState(() => saved()[board.id] || board.previewUrl || '');
  const [text, setText] = useState(url);
  const [phone, setPhone] = useState(() => read(WIDTH) === '1');
  const [n, setN] = useState(0);
  const [seen, setSeen] = useState<Seen>('loading');
  const [bad, setBad] = useState(false);
  const loaded = useRef(false);

  // Another project: its own address.
  useEffect(() => {
    const u = saved()[board.id] || board.previewUrl || '';
    setUrl(u);
    setText(u);
  }, [board.id, board.previewUrl]);
  useEffect(() => write(WIDTH, phone ? '1' : '0'), [phone]);

  // Each load: look at the address on the server, and give the frame a while before saying it may be refused.
  useEffect(() => {
    if (!url) return;
    loaded.current = false;
    setSeen('loading');
    let live = true;
    request<{ up: boolean; blocked?: boolean }>({ type: 'previewCheck', url }).then(
      (r) => live && (!r.up ? setSeen('down') : r.blocked ? setSeen('blocked') : undefined),
      () => {},
    );
    const slow = setTimeout(() => live && !loaded.current && setSeen((s) => (s === 'loading' ? 'slow' : s)), 8000);
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [url, n]);

  // A step that changed files ended: reload once things settle.
  const changed = useSelect(lastChange(board.id));
  const first = useRef(changed);
  useEffect(() => {
    if (!changed || changed === first.current) return;
    const t = setTimeout(() => setN((x) => x + 1), 1200);
    return () => clearTimeout(t);
  }, [changed]);

  const go = (raw: string) => {
    const u = normalUrl(raw);
    setBad(!u);
    if (!u) return;
    setText(u);
    write(ADDR, JSON.stringify({ ...saved(), [board.id]: u }));
    // No address on the project yet: this one becomes it, so screenshots use it too.
    if (!board.previewUrl) send({ type: 'updateBoard', id: board.id, patch: { previewUrl: u } });
    if (u === url) setN((x) => x + 1);
    else setUrl(u);
  };
  const outside = () => url && void window.open(url, '_blank', 'noopener');

  return (
    <section className="pv">
      <header className="pv-head">
        <Icon name="globe" size={14} />
        {url ? (
          <form
            className="pv-form"
            onSubmit={(e) => {
              e.preventDefault();
              go(text);
            }}
          >
            <input className={`pv-addr ${bad ? 'bad' : ''}`} value={text} onChange={(e) => (setText(e.target.value), setBad(false))} onKeyDown={(e) => e.key === 'Escape' && (setText(url), e.currentTarget.blur())} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label="Address" title="Address. Enter to load" />
          </form>
        ) : (
          <b className="pv-title">Preview</b>
        )}
        {!url && <span className="spacer" />}
        <button className="px-btn" onClick={() => setN((x) => x + 1)} disabled={!url} title="Reload" aria-label="Reload">
          <Icon name="refresh" size={13} />
        </button>
        <button className={`px-btn ${phone ? 'on' : ''}`} onClick={() => setPhone((v) => !v)} title={phone ? 'Full width' : `Phone width (${PHONE}px)`} aria-label={phone ? 'Full width' : 'Phone width'} aria-pressed={phone}>
          <Icon name={phone ? 'monitor' : 'phone'} size={13} />
        </button>
        <button className="px-btn" onClick={outside} disabled={!url} title="Open in your browser" aria-label="Open in your browser">
          <Icon name="external" size={13} />
        </button>
        <button className="px-btn" onClick={() => setPreviewOpen(false)} title="Close preview (W)" aria-label="Close preview">
          <Icon name="x" size={12} />
        </button>
      </header>
      <div className={`pv-body ${phone ? 'phone' : ''}`}>
        {!url ? (
          <form
            className="pv-start"
            onSubmit={(e) => {
              e.preventDefault();
              go(text);
            }}
          >
            <input className={`pv-addr ${bad ? 'bad' : ''}`} value={text} onChange={(e) => (setText(e.target.value), setBad(false))} placeholder="http://localhost:3000" spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label="Your app's address" autoFocus />
            <span className="pv-hint">{bad ? 'Use a web address, like http://localhost:3000' : "Your app's address while it runs. Enter to open."}</span>
          </form>
        ) : seen === 'down' || seen === 'blocked' ? (
          <div className="pv-msg">
            <p>{seen === 'down' ? 'Nothing answers at this address. Start your app, then reload.' : "This site won't show inside Forkspace."}</p>
            <div className="pv-msg-acts">
              {seen === 'down' && (
                <button className="btn sm" onClick={() => setN((x) => x + 1)}>
                  <Icon name="refresh" size={12} /> Reload
                </button>
              )}
              <button className="btn sm" onClick={outside}>
                <Icon name="external" size={12} /> Open in browser
              </button>
            </div>
          </div>
        ) : (
          <>
            <iframe
              key={`${url}#${n}`}
              className="pv-frame"
              src={url}
              title="Your app"
              // Everything an app needs, except taking over the Forkspace window.
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
              onLoad={() => {
                loaded.current = true;
                setSeen((s) => (s === 'loading' || s === 'slow' ? 'ok' : s));
              }}
            />
            {seen === 'slow' && (
              <div className="pv-slow">
                <span>Still blank? The site may not allow showing here.</span>
                <button className="btn sm" onClick={outside}>
                  <Icon name="external" size={12} /> Open in browser
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
