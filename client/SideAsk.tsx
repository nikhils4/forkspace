import { SizeGrip } from './Grip.tsx';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Aside, Attachment, CardComment, TurnNode } from '../shared/types.ts';
import { waiting } from '../shared/notes.ts';
import { save as saveComments, uid } from './Comments.tsx';
import { type Attach, AttachButton, AttachChips, useAttach } from './Attach.tsx';
import { asidePrompt } from './Asides.tsx';
import { composerFocus, composerInsert } from './Composer.tsx';
import { Icon } from './icons.tsx';
import { MicButton, stopDictation } from './Mic.tsx';
import { Attachments } from './Shots.tsx';
import { Md, Permission } from './nodes.tsx';
import { request, send, toast, useSelect } from './store.ts';
import { timeAgo } from './ui.tsx';
import { WorkLog } from './Pane.tsx';

// Ask about any part of a thread without adding to it. Select text in the chat: ask a side
// question (the answer pops up right there and never joins the thread), or send it as a real new
// branch. The text you asked about stays highlighted with a small mark at its end; click the mark
// for the whole side conversation, with room for follow-ups.

type OnBranch = (nodeId: string, prompt: string, attachments?: Attachment[]) => void;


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
/** The same for notes (CSS ::highlight(fs-note)). */
const paintedNotes = new Map<string, Range[]>();
function paint() {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  for (const [name, map] of [['fs-aside', painted], ['fs-note', paintedNotes]] as const) {
    const all = [...map.values()].flat();
    if (all.length) CSS.highlights.set(name, new Highlight(...all));
    else CSS.highlights.delete(name);
  }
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
    const doc = el.querySelector(':scope > .px-doc');
    if (doc) ro.observe(doc);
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

type NoteMark = { nodeId: string; id: string; top: number; left: number; text: string; quote: string };

/** Notes waiting for your next message: the noted text highlighted, a small mark at its end to edit it. */
function NoteMarks({ scroller, steps, paneKey, onOpen }: { scroller: RefObject<HTMLDivElement | null>; steps: TurnNode[]; paneKey: string; onOpen: (m: NoteMark) => void }) {
  const [marks, setMarks] = useState<NoteMark[]>([]);
  const frame = useRef(0);
  useEffect(
    () => () => {
      paintedNotes.delete(paneKey);
      paint();
    },
    [paneKey],
  );
  useLayoutEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const ranges: Range[] = [];
      const out: NoteMark[] = [];
      for (const step of steps) {
        const list = waiting(step);
        if (!list.length) continue;
        const section = el.querySelector(`[data-step="${CSS.escape(step.id)}"]`);
        if (!section) continue;
        for (const c of list) {
          const r = findRange(section, c.quote!);
          const rect = r ? [...r.getClientRects()].filter((x) => x.width > 0).at(-1) : undefined;
          if (!r || !rect) continue;
          ranges.push(r);
          out.push({ nodeId: step.id, id: c.id, text: c.text, quote: c.quote!, top: rect.top - box.top + el.scrollTop + rect.height / 2, left: rect.right - box.left + el.scrollLeft });
        }
      }
      paintedNotes.set(paneKey, ranges);
      paint();
      setMarks((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out));
    });
    return () => cancelAnimationFrame(frame.current);
  });
  if (!marks.length) return null;
  const width = scroller.current?.clientWidth ?? 9999;
  return (
    <div className="sa-layer">
      {marks.map((m) => (
        <button
          key={m.id}
          className="sa-mark sa-note-mark"
          style={{ top: m.top, left: Math.min(m.left + 3, width - 26) }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => onOpen(m)}
          title={`Your note: ${m.text}. It goes with your next message. Click to change it`}
          aria-label={`Your note: ${m.text}`}
        >
          <Icon name="pencil" size={11} />
        </button>
      ))}
    </div>
  );
}

// ---- the message boxes ----

/**
 * The small box for a new branch, over the selection. Enter sends (Shift+Enter for a new line).
 * `onSend` returns true when the text should be cleared.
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
  onSend,
}: {
  attach: Attach;
  value: string;
  setValue: (v: string) => void;
  boardId: string;
  placeholder: string;
  disabled?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  send: { label: ReactNode; title: string };
  onSend: (text: string, files: Attachment[]) => Promise<boolean> | boolean;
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
  const go = async () => {
    if (blocked || !hasSomething) return;
    setSending(true);
    const dictated = await stopDictation();
    const text = (dictated ?? value).trim();
    const files = attach.ready;
    if (await onSend(text, files)) {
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
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void go();
            }
          }}
        />
        <MicButton text={value} setText={setValue} onStop={() => ref.current?.focus()} boardId={boardId} />
        <button type="button" className="btn sm primary" disabled={blocked || !hasSomething} onClick={() => void go()} title={attach.uploading ? 'Attaching…' : send.title}>
          {sending ? <span className="spinner light" /> : send.label}
        </button>
      </div>
    </div>
  );
}

/**
 * The side window's box: the main chat's box, same look and keys. Enter sends, Shift+Enter is a
 * new line, ⌘↵ sends it as a new branch instead, ↑ in an empty box brings back your last question.
 */
function ChatBox({ boardId, busy, last, inputRef, onSend, onBranch }: { boardId: string; busy: boolean; last?: string; inputRef: RefObject<HTMLTextAreaElement | null>; onSend: (text: string, files: Attachment[]) => Promise<boolean>; onBranch: (text: string, files: Attachment[]) => void }) {
  const attach = useAttach();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);
  const has = !!text.trim() || attach.ready.length > 0;
  // Sending while it works is fine: it reads the message straight away.
  const can = has && !sending && !attach.uploading;
  const go = async (branch = false) => {
    if (!can) return;
    setSending(true);
    const dictated = await stopDictation();
    const t = (dictated ?? text).trim();
    const files = attach.ready;
    const ok = branch ? (onBranch(t, files), true) : await onSend(t, files);
    if (ok) {
      setText('');
      attach.clear();
    }
    setSending(false);
  };
  return (
    <div className="px-input sa-input">
      <div className="composer docked">
        <div className={`composer-box ${attach.dragOver ? 'drag-over' : ''}`} {...attach.dropProps(() => inputRef.current?.focus())}>
          <AttachChips attach={attach} />
          <div className="composer-row">
            <AttachButton attach={attach} />
            <textarea
              ref={inputRef}
              value={text}
              rows={1}
              placeholder={busy ? 'Working… send a message, it reads it now' : last ? 'Ask a follow-up…' : 'Ask about this…'}
              onChange={(e) => setText(e.target.value)}
              onPaste={attach.onPaste}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void go(e.metaKey || e.ctrlKey);
                }
                if (e.key === 'ArrowUp' && !text && last && !e.shiftKey && !e.metaKey && !e.altKey) {
                  e.preventDefault();
                  setText(last);
                }
                if (e.key === 'Escape' && text) {
                  e.preventDefault();
                  setText('');
                }
              }}
            />
            <MicButton text={text} setText={setText} onStop={() => inputRef.current?.focus()} boardId={boardId} />
            <button className="send-btn" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} disabled={!can} onClick={() => void go()} aria-label="Ask" title="Ask (Enter). ⌘↵ sends it as a new branch">
              {sending ? <span className="spinner light" /> : <Icon name="send" size={18} strokeWidth={2.25} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---- the side window: a small chat of its own, beside the thread ----

/**
 * One side conversation, read like the chat: what you asked on a shaded line, the answer under
 * it. It sits in its own window at the side, so the thread stays as it was. `rootId` is null
 * until the first question is sent.
 */
function SideWindow({ nodeId, rootId, quote, file, onStarted, onBranch, onClose }: { nodeId: string; rootId: string | null; quote: string; file?: string; onStarted: (rootId: string) => void; onBranch: OnBranch; onClose: () => void }) {
  const node = useSelect((s) => s.nodes[nodeId]) as TurnNode | undefined;
  const cwd = useSelect((s) => (node ? s.branches[node.branchId]?.cwd : undefined));
  const conv = rootId ? conversation(node, rootId) : [];
  const first = conv[0];
  const about = first?.quote ?? quote;
  const busy = conv.some((a) => a.busy);
  const list = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // Follow the answer as it's written, like the chat, until you scroll up.
  const stick = useRef(true);
  const seen = useRef(-1);
  const toEnd = () => {
    const sc = list.current;
    if (sc && stick.current) sc.scrollTop = sc.scrollHeight;
  };
  useLayoutEffect(() => {
    const sc = list.current;
    if (!sc || conv.length === seen.current) return;
    const opening = seen.current === -1;
    seen.current = conv.length;
    // Opening a finished one: start at your latest question.
    if (opening && conv.length && !busy) {
      const steps = sc.querySelectorAll<HTMLElement>('.tx-step');
      sc.scrollTop = conv.length > 1 ? steps[steps.length - 1].offsetTop - 8 : 0;
      stick.current = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
      return;
    }
    stick.current = true;
    toEnd();
  }, [conv.length]);
  // The answer growing, and the list getting shorter as your question box grows: both keep the end in view.
  useEffect(() => {
    const el = inner.current;
    if (!el || !list.current) return;
    const ro = new ResizeObserver(toEnd);
    ro.observe(el);
    ro.observe(list.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => void setTimeout(() => input.current?.focus(), 0), [nodeId, rootId === null]);
  // Esc closes it (when the box is empty).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement)?.closest?.('.sa-side textarea')) return;
      e.stopImmediatePropagation();
      onClose();
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [onClose]);

  const withFile = (t: string) => (file && t ? `About this code in ${file} (from the changes): ${t}` : t);
  const ask1 = async (t: string, files: Attachment[]) => {
    if (!t && !files.length) return false;
    const a = await ask(nodeId, about, withFile(t), rootId ?? undefined, files);
    if (!a) return false;
    if (!rootId) onStarted(a.id);
    stick.current = true;
    return true;
  };
  const branch = (t: string, files: Attachment[]) => {
    onBranch(nodeId, asidePrompt({ quote: about, question: withFile(t) || conv.at(-1)?.question || 'Look at what I attached.' }), files);
    onClose();
  };

  return createPortal(
    <section className="sa-side" role="dialog" aria-label="Side question">
      <SizeGrip name="side" dir={-1} className="grip-ask" label="Width of the side question" of={(g) => g.parentElement} min={260} max={() => innerWidth * 0.7} />
      <header className="sa-head">
        <Icon name="spark" size={13} />
        <b>Side question</b>
        <span className="faint">not part of the thread{first ? ` · ${timeAgo(first.at)}` : ''}</span>
        <span className="spacer" />
        {rootId && (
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
        )}
        <button className="icon-btn sm" onClick={onClose} title="Close (Esc)" aria-label="Close">
          <Icon name="x" size={14} />
        </button>
      </header>
      <div
        className="sa-side-scroll"
        ref={list}
        onScroll={(e) => {
          const sc = e.currentTarget;
          stick.current = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
        }}
      >
        <div ref={inner} className="px-doc">
          <blockquote className="sa-quote">{about}</blockquote>
          {!conv.length && <div className="sa-side-hint faint">Ask anything about this, or ask it to change something. The conversation stays here and is never added to the thread. ⌘↵ sends it as a new branch instead.</div>}
          {conv.map((a) => (
            <section key={a.id} className={`tx-step ${a.busy ? 'st-running' : ''}`}>
              <div className="tx-you">
                <span className="tx-caret">›</span>
                <div className="tx-you-text">{a.question || <span className="faint">Sent {a.attachments?.length === 1 ? 'a file' : 'files'}</span>}</div>
              </div>
              <Attachments list={a.attachments} label={a.question || 'Side question'} />
              <div className="tx-body">
                {a.events?.length ? <WorkLog events={a.events} cwd={cwd} live={!!a.busy} /> : null}
                {a.answer && (
                  <div className="tx-say">
                    <span className="tx-ico tx-bullet">●</span>
                    <div className="tx-md">
                      <Md text={a.answer} partial={a.busy} />
                    </div>
                  </div>
                )}
                {a.pending && node && (
                  <Permission
                    node={node}
                    p={a.pending}
                    onReply={(decision, extra) => send({ type: 'asideAnswer', nodeId: node.id, id: a.id, requestId: a.pending!.requestId, decision, ...extra })}
                  />
                )}
                {a.busy && !a.pending && (
                  <div className="aside-doing">
                    <span className="aside-spin" />
                    {a.doing || (a.answer ? 'Writing' : 'Thinking')}…
                  </div>
                )}
                {a.error && <div className="error-box">{a.error}</div>}
              </div>
            </section>
          ))}
        </div>
      </div>
      <ChatBox boardId={node?.boardId ?? ''} busy={busy} last={conv.at(-1)?.question} inputRef={input} onSend={ask1} onBranch={branch} />
    </section>,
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
  const [mode, setMode] = useState<'bar' | 'branch' | 'note'>('bar');
  // A note you're changing (from its mark), or a new one when unset.
  const [editing, setEditing] = useState<string | null>(null);
  // The side window: a new question about a selection (no rootId yet), or one you asked before.
  const [side, setSide] = useState<{ k: number; nodeId: string; rootId: string | null; quote: string; file?: string } | null>(null);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const attach = useAttach();
  const done = () => (setSpot(null), setMode('bar'), setQ(''), setEditing(null), attach.clear());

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
      setSpot({ nodeId: step.dataset.step, quote: text.trim(), file, top: r.bottom - s.top + el.scrollTop + 6, left: r.left - s.left + r.width / 2 });
      setMode('bar');
    };
    const up = (e: Event) => {
      if ((e.target as HTMLElement).closest?.('.aside-pop, .sa-layer')) return;
      setTimeout(read, 0);
    };
    // A click elsewhere lets the toolbar go (but not a half-typed question).
    const down = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('.aside-pop, .sa-layer')) return;
      setSpot((s) => (s && (mode === 'bar' || (!q.trim() && !attach.atts.length)) ? null : s));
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
      } else if (mode === 'bar' && (e.key === '?' || e.key === 'a') && !e.metaKey && !e.ctrlKey && !(e.target as HTMLElement)?.closest?.('input, textarea')) {
        // Only this: N is also New agent, A could be something else.
        e.stopImmediatePropagation();
        e.preventDefault();
        openAsk();
      } else if (mode === 'bar' && (e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as HTMLElement)?.closest?.('input, textarea')) {
        e.stopImmediatePropagation();
        e.preventDefault();
        setMode('note');
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [spot, mode]);

  useEffect(() => {
    if (mode === 'branch' || mode === 'note') setTimeout(() => input.current?.focus(), 0);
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
  const submit = async (text: string, files: Attachment[] = []) => {
    const said = text.trim();
    if ((!said && !files.length) || !spot) return false;
    // Code picked from a diff: say which file.
    const t = spot.file && said ? `About this code in ${spot.file} (from the changes): ${said}` : said;
    onBranch(spot.nodeId, asidePrompt({ quote: spot.quote, question: t || 'Look at what I attached.' }), files);
    window.getSelection()?.removeAllRanges();
    done();
    return true;
  };
  // Note: kept on the step, not sent. The next message in this chat takes it along.
  const keepNote = (text: string) => {
    const said = text.trim();
    const step = steps.find((x) => x.id === spot?.nodeId);
    if (!spot || !step) return;
    const list = step.comments ?? [];
    if (editing) saveComments(step, said ? list.map((c) => (c.id === editing ? { ...c, text: said, at: Date.now() } : c)) : list.filter((c) => c.id !== editing));
    else if (said) {
      const note: CardComment = { id: uid(), text: said, at: Date.now(), quote: spot.quote };
      saveComments(step, [...list, note]);
      toast('Note kept. It goes with your next message');
    }
    window.getSelection()?.removeAllRanges();
    done();
  };
  const dropNote = () => {
    const step = steps.find((x) => x.id === spot?.nodeId);
    if (step && editing) saveComments(step, (step.comments ?? []).filter((c) => c.id !== editing));
    done();
  };
  // Ask: the selection goes to the side window, and the thread stays as it is.
  function openAsk() {
    if (!spot) return;
    setSide({ k: Date.now(), nodeId: spot.nodeId, rootId: null, quote: spot.quote, file: spot.file });
    window.getSelection()?.removeAllRanges();
    done();
  }

  return (
    <>
      <Marks scroller={scroller} steps={steps} paneKey={paneKey} onOpen={(nodeId, rootId) => (done(), setSide({ k: Date.now(), nodeId, rootId, quote: '' }))} />
      <NoteMarks
        scroller={scroller}
        steps={steps}
        paneKey={paneKey}
        onOpen={(m) => {
          setSpot({ nodeId: m.nodeId, quote: m.quote, top: m.top + 12, left: m.left });
          setEditing(m.id);
          setQ(m.text);
          setMode('note');
        }}
      />
      {spot && (
        <div ref={box} className={`aside-pop ${mode === 'bar' ? '' : 'wide'} sa-pop`} style={{ top: spot.top }} onMouseDown={(e) => e.stopPropagation()}>
          {mode === 'note' ? (
            <div className="aside-ask">
              <div className="aside-quote">{spot.quote}</div>
              <div className="sa-note-box">
                <textarea
                  ref={input}
                  value={q}
                  rows={2}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      keepNote(q);
                    }
                  }}
                  placeholder="Your note on this part…"
                />
                <div className="sa-note-acts">
                  {editing && (
                    <button type="button" className="btn sm ghost" onClick={dropNote}>
                      Delete
                    </button>
                  )}
                  <button type="button" className="btn sm primary" disabled={!q.trim() && !editing} onClick={() => keepNote(q)}>
                    {editing ? 'Save' : 'Keep note'}
                  </button>
                </div>
              </div>
              <div className="sa-hint faint">Not sent. Your next message in this chat takes it along.</div>
            </div>
          ) : mode === 'branch' ? (
            <div className="aside-ask">
              <div className="aside-quote">{spot.quote}</div>
              <AskBox
                attach={attach}
                value={q}
                setValue={setQ}
                boardId={boardId}
                inputRef={input}
                placeholder="What should the agent do with this?"
                send={{ label: <><Icon name="branch" size={12} /> Branch</>, title: 'Send as a new branch (Enter)' }}
                onSend={(t, files) => submit(t, files)}
              />
              <div className="sa-hint faint">Starts a new branch from this step. The thread itself stays as it is.</div>
            </div>
          ) : (
            <div className="aside-bar" role="toolbar">
              <button onClick={openAsk} title="Ask a side question about this, in a window beside the thread (A)">
                <Icon name="spark" size={14} /> Ask
              </button>
              <button onClick={() => setMode('note')} title="Leave a note on this part. It goes with your next message (N)">
                <Icon name="pencil" size={14} /> Note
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
      {side && (
        <SideWindow
          key={side.k}
          nodeId={side.nodeId}
          rootId={side.rootId}
          quote={side.quote}
          file={side.file}
          onStarted={(rootId) => setSide((x) => (x ? { ...x, rootId } : x))}
          onBranch={onBranch}
          onClose={() => setSide(null)}
        />
      )}
    </>
  );
}
