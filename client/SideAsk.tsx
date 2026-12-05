import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Aside, Attachment, TurnNode } from '../shared/types.ts';
import { type Attach, AttachButton, AttachChips, useAttach } from './Attach.tsx';
import { asidePrompt } from './Asides.tsx';
import { composerFocus, composerInsert } from './Composer.tsx';
import { Icon } from './icons.tsx';
import { MicButton, stopDictation } from './Mic.tsx';
import { Attachments } from './Shots.tsx';
import { Md } from './nodes.tsx';
import { request, send, toast, useSelect } from './store.ts';
import { timeAgo } from './ui.tsx';

// Ask about any part of a thread without adding to it. Select text in the chat: ask a side
// question (the answer pops up right there and never joins the thread), or send it as a real new
// branch. The text you asked about stays highlighted with a small mark at its end; click the mark
// for the whole side conversation, with room for follow-ups.

type OnBranch = (nodeId: string, prompt: string, attachments?: Attachment[]) => void;

const SUGGEST = ['What is this?', 'Explain simply', 'Why this way?', 'Show me in the code', 'What if it fails?'];
const FOLLOW = ['Explain simply', 'Go deeper', 'Give an example', 'Show me in the code', 'Why not another way?', 'What if it fails?'];

/** A step's side conversations: each first question with its follow-ups, oldest first. */
function conversation(node: TurnNode | undefined, rootId: string): Aside[] {
  return (node?.asides ?? []).filter((a) => a.id === rootId || a.root === rootId).sort((x, y) => x.at - y.at);
}
const firsts = (node: TurnNode) => (node.asides ?? []).filter((a) => !a.root);

const quoteOf = (q: string) =>
  q
    .trim()
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');

async function ask(nodeId: string, quote: string, question: string, root?: string, attachments: Attachment[] = []) {
  try {
    return await request<Aside>({ type: 'askAside', nodeId, quote, question, root, ...(attachments.length ? { attachments } : {}) });
  } catch (e: any) {
    toast(e.message, 'error');
    return null;
  }
}

// ---- the highlight on the text you asked about ----

/** Every pane's highlighted ranges, painted as one highlight (CSS ::highlight(fs-aside)). */
const painted = new Map<string, Range[]>();
function paint() {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  const all = [...painted.values()].flat();
  if (all.length) CSS.highlights.set('fs-aside', new Highlight(...all));
  else CSS.highlights.delete('fs-aside');
}

/** Find the quoted text inside a step again (ignoring spaces and line breaks, which selections add). */
function findRange(root: Element, quote: string): Range | null {
  const want = quote.replace(/\s+/g, '');
  if (want.length < 2) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('.sa-layer, .aside-pop, .tx-you-acts, .tx-working, .tx-worked') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const at: [Text, number][] = [];
  let flat = '';
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null)
    for (let i = 0; i < n.data.length; i++)
      if (!/\s/.test(n.data[i])) {
        flat += n.data[i];
        at.push([n, i]);
      }
  let i = flat.indexOf(want);
  let len = want.length;
  // A long quote may have changed a little (a streamed answer was tidied): match its start.
  if (i < 0 && want.length > 60) {
    len = 60;
    i = flat.indexOf(want.slice(0, len));
  }
  if (i < 0) return null;
  const end = Math.min(i + len - 1, at.length - 1);
  const r = document.createRange();
  r.setStart(at[i][0], at[i][1]);
  r.setEnd(at[end][0], at[end][1] + 1);
  return r;
}

type Mark = { nodeId: string; id: string; top: number; left: number; count: number; busy: boolean; question: string; exact: boolean };

/** The marks at the end of every asked-about passage in a pane, and the highlight on the text. */
function Marks({ scroller, steps, paneKey, onOpen }: { scroller: RefObject<HTMLDivElement | null>; steps: TurnNode[]; paneKey: string; onOpen: (nodeId: string, id: string) => void }) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const [tick, setTick] = useState(0);
  const frame = useRef(0);
  // Text reflows when the pane is resized: measure again.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTick((t) => t + 1));
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [scroller]);
  useEffect(
    () => () => {
      painted.delete(paneKey);
      paint();
    },
    [paneKey],
  );
  // After every render (the text may have streamed in or changed), once per frame.
  useLayoutEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const ranges: Range[] = [];
      const out: Mark[] = [];
      for (const step of steps) {
        const list = firsts(step);
        if (!list.length) continue;
        const section = el.querySelector(`[data-step="${CSS.escape(step.id)}"]`);
        if (!section) continue;
        for (const a of list) {
          const conv = conversation(step, a.id);
          const base = { nodeId: step.id, id: a.id, count: conv.length, busy: conv.some((x) => x.busy), question: conv.at(-1)!.question };
          const r = findRange(section, a.quote);
          const rect = r ? [...r.getClientRects()].filter((x) => x.width > 0).at(-1) : undefined;
          if (r && rect) {
            ranges.push(r);
            out.push({ ...base, top: rect.top - box.top + el.scrollTop + rect.height / 2, left: rect.right - box.left + el.scrollLeft, exact: true });
          } else {
            // The text isn't on screen (folded away, or it changed): mark the step's first line.
            const head = (section.querySelector('.tx-you') ?? section).getBoundingClientRect();
            out.push({ ...base, top: head.top - box.top + el.scrollTop + 12, left: head.right - box.left - 28, exact: false });
          }
        }
      }
      // Marks on the same spot step aside for each other.
      out.sort((a, b) => a.top - b.top || a.left - b.left);
      for (let k = 1; k < out.length; k++) if (Math.abs(out[k].top - out[k - 1].top) < 6 && Math.abs(out[k].left - out[k - 1].left) < 22) out[k].left = out[k - 1].left + 24;
      painted.set(paneKey, ranges);
      paint();
      setMarks((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out));
    });
    return () => cancelAnimationFrame(frame.current);
  });
  void tick;
  if (!marks.length) return null;
  const width = scroller.current?.clientWidth ?? 9999;
  return (
    <div className="sa-layer" aria-hidden={false}>
      {marks.map((m) => (
        <button
          key={m.id}
          className={`sa-mark ${m.busy ? 'busy' : ''} ${m.exact ? '' : 'loose'}`}
          style={{ top: m.top, left: Math.min(m.left + 3, width - 26) }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => onOpen(m.nodeId, m.id)}
          title={`Side question: ${m.question}${m.count > 1 ? ` (+${m.count - 1} more)` : ''}. Click to open`}
          aria-label={`Open side question: ${m.question}`}
        >
          {m.busy ? <span className="sa-spin" /> : <Icon name="spark" size={11} />}
          {m.count > 1 && <b>{m.count}</b>}
        </button>
      ))}
    </div>
  );
}

// ---- the message box: like the main one, with files and the microphone ----

/**
 * Type, paste or drop files, or dictate. Enter sends (Shift+Enter for a new line), ⌘↵ does the
 * other action (send as a branch). `onSend` returns true when the text should be cleared.
 */
function AskBox({
  attach,
  value,
  setValue,
  boardId,
  placeholder,
  disabled,
  inputRef,
  send,
  alt,
  onSend,
  onAlt,
}: {
  attach: Attach;
  value: string;
  setValue: (v: string) => void;
  boardId: string;
  placeholder: string;
  disabled?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  send: { label: ReactNode; title: string };
  alt?: { label: ReactNode; title: string; needsText?: boolean };
  onSend: (text: string, files: Attachment[]) => Promise<boolean> | boolean;
  onAlt?: (text: string, files: Attachment[]) => void;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? own;
  const [sending, setSending] = useState(false);
  // Grows with the text, up to about eight lines.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [value]);
  const blocked = !!disabled || attach.uploading || sending;
  const hasSomething = !!value.trim() || attach.ready.length > 0;
  const go = async (other = false) => {
    if (blocked || (other ? !onAlt || (alt?.needsText && !hasSomething) : !hasSomething)) return;
    setSending(true);
    // Still dictating? Stop and use what it heard, tidied.
    const dictated = await stopDictation();
    const text = (dictated ?? value).trim();
    const files = attach.ready;
    const ok = other ? (onAlt!(text, files), true) : await onSend(text, files);
    if (ok) {
      setValue('');
      attach.clear();
    }
    setSending(false);
  };
  return (
    <div className={`sa-box ${attach.dragOver ? 'drag-over' : ''} ${disabled ? 'off' : ''}`} {...attach.dropProps(() => ref.current?.focus())}>
      <AttachChips attach={attach} />
      <div className="sa-box-row">
        <AttachButton attach={attach} size={15} />
        <textarea
          ref={ref}
          rows={1}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onPaste={attach.onPaste}
          onKeyDown={(e) => {
            // Keys typed here are for this box, not the pane's shortcuts.
            e.stopPropagation();
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            if (e.metaKey || e.ctrlKey) {
              e.preventDefault();
              void go(true);
            } else if (!e.shiftKey) {
              e.preventDefault();
              void go();
            }
          }}
        />
        <MicButton text={value} setText={setValue} onStop={() => ref.current?.focus()} boardId={boardId} />
        <button type="button" className="btn sm primary" disabled={blocked || !hasSomething} onClick={() => void go()} title={attach.uploading ? 'Attaching…' : send.title}>
          {sending ? <span className="spinner light" /> : send.label}
        </button>
        {alt && (
          <button type="button" className="btn sm" disabled={blocked || (alt.needsText && !hasSomething)} onClick={() => void go(true)} title={alt.title}>
            {alt.label}
          </button>
        )}
      </div>
    </div>
  );
}

// ---- one side conversation: used in the popup and in the window ----

function Conversation({ nodeId, rootId, compact, onBranch, onClose, onExpand }: { nodeId: string; rootId: string; compact?: boolean; onBranch: OnBranch; onClose: () => void; onExpand?: () => void }) {
  const node = useSelect((s) => s.nodes[nodeId]) as TurnNode | undefined;
  const conv = conversation(node, rootId);
  const [q, setQ] = useState('');
  const attach = useAttach();
  const list = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const last = conv.at(-1);
  // Follow the answer to the end as it's written, like the chat does, until you scroll up.
  const stick = useRef(true);
  const seen = useRef(0);
  const toEnd = () => {
    const sc = list.current;
    if (sc && stick.current) sc.scrollTop = sc.scrollHeight;
  };
  useLayoutEffect(() => {
    const sc = list.current;
    if (!sc || conv.length === seen.current) return;
    const opening = seen.current === 0;
    seen.current = conv.length;
    // Opening a finished conversation: show its latest question from the start.
    if (opening && conv.length > 1 && !conv.some((a) => a.busy)) {
      const qa = sc.querySelectorAll<HTMLElement>('.sa-qa');
      sc.scrollTop = qa[qa.length - 1].offsetTop - 8;
      stick.current = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
      return;
    }
    // You asked something: go to the end and keep following.
    stick.current = true;
    toEnd();
  }, [conv.length]);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(toEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!node || !conv.length) return <div className="sa-empty faint">This side question was removed.</div>;
  const first = conv[0];
  const busy = conv.some((a) => a.busy);
  const follow = (text: string, files: Attachment[] = []) => {
    const t = text.trim();
    if ((!t && !files.length) || busy) return false;
    void ask(nodeId, first.quote, t, rootId, files);
    return true;
  };
  // A suggestion chip takes the files waiting in the box along with it.
  const chip = (text: string) => {
    if (attach.uploading || !follow(text, attach.ready)) return;
    attach.clear();
  };
  const branch = (text: string, files: Attachment[]) => {
    const t = text.trim() || last?.question || first.question;
    onBranch(nodeId, asidePrompt({ quote: first.quote, question: t }), files);
    onClose();
  };
  return (
    <div className={`sa-conv ${compact ? 'compact' : ''}`}>
      <header className="sa-head">
        <Icon name="spark" size={13} />
        <b>Side question</b>
        <span className="faint">not part of the thread · {timeAgo(first.at)}</span>
        <span className="spacer" />
        {onExpand && (
          <button className="icon-btn sm" onClick={onExpand} title="Open in a window" aria-label="Open in a window">
            <Icon name="external" size={13} />
          </button>
        )}
        <button
          className="icon-btn sm"
          title="Delete this side conversation"
          aria-label="Delete"
          onClick={() => {
            send({ type: 'dropAside', nodeId, id: rootId, all: true });
            onClose();
          }}
        >
          <Icon name="trash" size={13} />
        </button>
        <button className="icon-btn sm" onClick={onClose} title="Close (Esc)" aria-label="Close">
          <Icon name="x" size={14} />
        </button>
      </header>
      <div
        className="sa-scroll"
        ref={list}
        onScroll={(e) => {
          const sc = e.currentTarget;
          stick.current = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
        }}
      >
        <div ref={inner}>
        <blockquote className="sa-quote">{first.quote}</blockquote>
        {conv.map((a) => (
          <div key={a.id} className="sa-qa">
            <div className="sa-q">{a.question || <span className="faint">Sent {a.attachments?.length === 1 ? 'a file' : 'files'}</span>}</div>
            <Attachments list={a.attachments} label={a.question || 'Side question'} />
            <div className="sa-a">
              {a.answer ? <Md text={a.answer} partial={a.busy} /> : null}
              {a.busy && (
                <div className="aside-doing">
                  <span className="aside-spin" />
                  {a.doing || (a.answer ? 'Writing' : 'Thinking')}…
                </div>
              )}
              {a.error && <div className="error-box">{a.error}</div>}
            </div>
          </div>
        ))}
        </div>
      </div>
      <div className="sa-foot">
        {!busy && (
          <div className="aside-chips">
            {FOLLOW.map((x) => (
              <button key={x} type="button" className="chip" onClick={() => chip(x)}>
                {x}
              </button>
            ))}
          </div>
        )}
        <AskBox
          attach={attach}
          value={q}
          setValue={setQ}
          boardId={node.boardId}
          placeholder={busy ? 'Answering…' : 'Ask a follow-up… (paste or drop files, or use the mic)'}
          disabled={busy}
          send={{ label: 'Ask', title: 'Ask (Enter)' }}
          alt={{ label: <><Icon name="branch" size={12} /> Branch</>, title: 'Send this as a real step on a new branch from here (⌘↵)' }}
          onSend={follow}
          onAlt={branch}
        />
      </div>
    </div>
  );
}

/** The side conversation in a window, opened from its mark. */
function Window({ nodeId, rootId, onBranch, onClose }: { nodeId: string; rootId: string; onBranch: OnBranch; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, []);
  return createPortal(
    <div className="sa-bg" onMouseDown={onClose}>
      <div className="sa-window" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Side question">
        <Conversation nodeId={nodeId} rootId={rootId} onBranch={onBranch} onClose={onClose} />
      </div>
    </div>,
    document.body,
  );
}

// ---- selecting text in a pane ----

interface Spot {
  nodeId: string;
  quote: string;
  /** Selected inside a file's diff: which file. */
  file?: string;
  top: number;
  left: number;
}

/**
 * Everything for one pane: the toolbar over a selection, the ask box (side question or new
 * branch), the answer popup, the marks on asked-about text, and the window a mark opens.
 */
export function PaneAsk({ scroller, steps, onBranch }: { scroller: RefObject<HTMLDivElement | null>; steps: TurnNode[]; onBranch: OnBranch }) {
  const paneKey = useId();
  const [spot, setSpot] = useState<Spot | null>(null);
  const [mode, setMode] = useState<'bar' | 'ask' | 'branch' | { rootId: string }>('bar');
  const [open, setOpen] = useState<{ nodeId: string; rootId: string } | null>(null);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const attach = useAttach();
  const done = () => (setSpot(null), setMode('bar'), setQ(''), attach.clear());

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => {
      const sel = window.getSelection();
      const text = sel?.toString() ?? '';
      if (!sel || sel.isCollapsed || text.trim().length < 2 || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      const host = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
      if (!host || !el.contains(host) || host.closest('input, textarea, .aside-pop, .sa-layer')) return;
      const step = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest<HTMLElement>('[data-step]');
      if (!step?.dataset.step) return;
      const r = range.getBoundingClientRect();
      const s = el.getBoundingClientRect();
      const file = host.closest<HTMLElement>('[data-path]')?.dataset.path;
      setSpot({ nodeId: step.dataset.step, quote: text.trim().slice(0, 4000), file, top: r.bottom - s.top + el.scrollTop + 6, left: r.left - s.left + r.width / 2 });
      setMode('bar');
    };
    const up = (e: Event) => {
      if ((e.target as HTMLElement).closest?.('.aside-pop, .sa-layer')) return;
      setTimeout(read, 0);
    };
    // A click elsewhere lets the toolbar go (but not a half-typed question).
    const down = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('.aside-pop, .sa-layer')) return;
      setSpot((s) => (s && (mode === 'bar' || (mode !== 'ask' && mode !== 'branch') || (!q.trim() && !attach.atts.length)) ? null : s));
    };
    el.addEventListener('mouseup', up);
    el.addEventListener('keyup', up);
    el.addEventListener('mousedown', down);
    return () => {
      el.removeEventListener('mouseup', up);
      el.removeEventListener('keyup', up);
      el.removeEventListener('mousedown', down);
    };
  }, [scroller, mode, q, attach.atts.length]);

  // Esc closes the popup before anything else; A or ? opens the ask box from the toolbar.
  useEffect(() => {
    if (!spot) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        done();
      } else if (mode === 'bar' && (e.key === '?' || e.key === 'a') && !(e.target as HTMLElement)?.closest?.('input, textarea')) {
        e.preventDefault();
        setMode('ask');
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [spot, mode]);

  useEffect(() => {
    if (mode === 'ask' || mode === 'branch') setTimeout(() => input.current?.focus(), 0);
    if (mode !== 'bar') setTimeout(() => box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30);
  }, [mode]);

  // Keep the popup inside the pane.
  useLayoutEffect(() => {
    const b = box.current;
    const el = scroller.current;
    if (!b || !el || !spot) return;
    b.style.left = `${Math.min(Math.max(12, spot.left - b.offsetWidth / 2), el.clientWidth - b.offsetWidth - 12)}px`;
  });

  const boardId = steps.find((x) => x.id === spot?.nodeId)?.boardId ?? steps[0]?.boardId ?? '';
  const submit = async (text: string, as: 'ask' | 'branch', files: Attachment[] = []) => {
    const said = text.trim();
    if ((!said && !files.length) || !spot) return false;
    // Code picked from a diff: say which file, so the answer can open it.
    const t = spot.file && said ? `About this code in ${spot.file} (from the changes): ${said}` : said;
    if (as === 'branch') {
      onBranch(spot.nodeId, asidePrompt({ quote: spot.quote, question: t || 'Look at what I attached.' }), files);
      window.getSelection()?.removeAllRanges();
      done();
      return true;
    }
    const a = await ask(spot.nodeId, spot.quote, t, undefined, files);
    if (!a) return false;
    setQ('');
    attach.clear();
    setMode({ rootId: a.id });
    window.getSelection()?.removeAllRanges();
    return true;
  };

  return (
    <>
      <Marks scroller={scroller} steps={steps} paneKey={paneKey} onOpen={(nodeId, rootId) => (done(), setOpen({ nodeId, rootId }))} />
      {spot && (
        <div ref={box} className={`aside-pop ${mode === 'bar' ? '' : 'wide'} sa-pop`} style={{ top: spot.top }} onMouseDown={(e) => e.stopPropagation()}>
          {typeof mode === 'object' ? (
            <Conversation
              nodeId={spot.nodeId}
              rootId={mode.rootId}
              compact
              onBranch={onBranch}
              onClose={done}
              onExpand={() => {
                setOpen({ nodeId: spot.nodeId, rootId: mode.rootId });
                done();
              }}
            />
          ) : mode === 'ask' || mode === 'branch' ? (
            <div className="aside-ask">
              <div className="sa-modes" role="tablist">
                <button type="button" className={mode === 'ask' ? 'on' : ''} onClick={() => setMode('ask')} title="Answered in a popup. Never added to the thread">
                  <Icon name="spark" size={12} /> Side question
                </button>
                <button type="button" className={mode === 'branch' ? 'on' : ''} onClick={() => setMode('branch')} title="Sent as a real step on a new branch from this step">
                  <Icon name="branch" size={12} /> New branch
                </button>
              </div>
              <div className="aside-quote">{spot.quote}</div>
              <AskBox
                attach={attach}
                value={q}
                setValue={setQ}
                boardId={boardId}
                inputRef={input}
                placeholder={mode === 'branch' ? 'What should the agent do with this?' : 'Ask about this… (paste or drop files, or use the mic)'}
                send={mode === 'branch' ? { label: <><Icon name="branch" size={12} /> Branch</>, title: 'Send as a new branch (Enter)' } : { label: 'Ask', title: 'Ask (Enter)' }}
                onSend={(t, files) => submit(t, mode, files)}
                onAlt={(t, files) => void submit(t, mode === 'ask' ? 'branch' : 'ask', files)}
              />
              {mode === 'ask' && (
                <div className="aside-chips">
                  {SUGGEST.map((x) => (
                    <button
                      key={x}
                      type="button"
                      className="chip"
                      disabled={attach.uploading}
                      onClick={() => void submit(x, 'ask', attach.ready)}
                    >
                      {x}
                    </button>
                  ))}
                </div>
              )}
              <div className="sa-hint faint">{mode === 'branch' ? 'Starts a new branch from this step. The thread itself stays as it is.' : 'Answered here. Never added to the thread. ⌘↵ sends it as a branch instead.'}</div>
            </div>
          ) : (
            <div className="aside-bar" role="toolbar">
              <button onClick={() => setMode('ask')} title="Ask a side question about this (A)">
                <Icon name="spark" size={14} /> Ask
              </button>
              <button onClick={() => setMode('branch')} title="Ask on a new branch from this step">
                <Icon name="branch" size={14} /> Branch
              </button>
              <button
                onClick={() => {
                  composerInsert(`${quoteOf(spot.quote)}\n\n`, scroller.current?.closest('.px'));
                  setTimeout(() => composerFocus.current?.focus(), 0);
                  done();
                }}
                title="Quote it in your reply"
              >
                <Icon name="comment" size={14} /> Quote
              </button>
              <button onClick={() => navigator.clipboard?.writeText(spot.quote).then(() => (toast('Copied'), done()), () => toast('Could not copy', 'error'))} title="Copy">
                <Icon name="copy" size={14} />
              </button>
            </div>
          )}
        </div>
      )}
      {open && <Window nodeId={open.nodeId} rootId={open.rootId} onBranch={onBranch} onClose={() => setOpen(null)} />}
    </>
  );
}
