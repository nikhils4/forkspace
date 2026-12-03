import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MicButton, stopDictation } from './Mic.tsx';
import type { Attachment, Board, TurnNode } from '../shared/types.ts';
import { fileSize, uploadAttachment } from './Shots.tsx';
import { Icon } from './icons.tsx';
import { branchColor } from './nodes.tsx';
import { request, toast, useStore } from './store.ts';
import { isLive } from './tree.ts';
import { useIsMobile } from './ui.tsx';

const draftKey = (boardId: string) => `forkspace:draft:${boardId}`;
const readDraft = (k: string) => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const writeDraft = (k: string, v: string) => {
  try {
    v ? localStorage.setItem(k, v) : localStorage.removeItem(k);
  } catch {}
};

type Pending = { key: string; name: string; size: number; preview?: string; att?: Attachment };

export const composerFocus = { current: null as HTMLTextAreaElement | null };

/** Put text into the message box (after what's there) and focus it. */
// The newest box on screen wins: with the details panel open, that's the one inside it.
// Pass `within` (a pane) to fill that pane's box instead.
const inserters: { fn: (t: string) => void; el: () => HTMLElement | null }[] = [];
export function composerInsert(t: string, within?: Element | null) {
  const pick = within ? inserters.filter((x) => { const el = x.el(); return !!el && within.contains(el); }).at(-1) : undefined;
  (pick ?? inserters[inserters.length - 1])?.fn(t);
}

// "Branch" on the latest step of a thread: the next message starts a new path instead of
// continuing. Keyed by card, so it only applies to the card it was asked for.
let forkFor: string | null = null;
const forkSubs = new Set<() => void>();
export function wantFork(id: string | null) {
  forkFor = id;
  forkSubs.forEach((f) => f());
}
const useForkFor = () =>
  useSyncExternalStore(
    (f) => (forkSubs.add(f), () => forkSubs.delete(f)),
    () => forkFor,
  );

/** The message box: under the board, and (docked) inside the details panel for that step. */
export function Composer({
  target,
  board,
  onSubmit,
  onClear,
  drawerOpen,
  docked = false,
}: {
  target?: TurnNode;
  board: Board;
  onSubmit: (p: string, attachments: Attachment[], fork?: boolean) => Promise<boolean>;
  onClear?: () => void;
  drawerOpen?: boolean;
  docked?: boolean;
}) {
  const { branches } = useStore();
  const mobile = useIsMobile();
  const key = docked && target ? `${draftKey(board.id)}:${target.id}` : draftKey(board.id);
  const [text, setText] = useState(() => readDraft(key));
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const isHead = !!target && branches[target.branchId]?.headNodeId === target.id;
  const targetBusy = !!target && isLive(target);
  const forced = useForkFor() === target?.id && isHead && !targetBusy;
  const isFork = (!!target && !isHead) || forced;
  // On the latest step you can still choose: carry on, or start a new path from here.
  const canSwitch = isHead && !targetBusy && !!target?.sessionId;

  // Keys focus the box that's on screen: the panel's when a card is open (the board's is hidden then).
  useEffect(() => {
    composerFocus.current = ref.current;
    return () => {
      if (composerFocus.current === ref.current) composerFocus.current = null;
    };
  });
  // Views pad themselves by this much so nothing hides under the floating composer.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || docked) return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--composer-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => writeDraft(key, text), [text, key]);
  useEffect(() => {
    const insert = (t: string) => {
      setText((cur) => (cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${t}` : t));
      setTimeout(() => {
        const el = ref.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 0);
      toast('Added to your prompt');
    };
    const entry = { fn: insert, el: () => ref.current };
    inserters.push(entry);
    return () => {
      const i = inserters.indexOf(entry);
      if (i >= 0) inserters.splice(i, 1);
    };
  }, []);

  // The details panel floats over the right side: the box moves into the space left of it
  // (narrower, centred there) so the mic and send buttons never hide behind the panel.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (!drawerOpen) {
      el.style.removeProperty('--drawer-cover');
      return;
    }
    const measure = () => {
      const d = document.querySelector('.drawer') as HTMLElement | null;
      if (!d) return;
      const r = el.getBoundingClientRect();
      const dr = d.getBoundingClientRect();
      const cover = dr.left > r.left + 200 ? Math.max(0, r.right - dr.left + 14) : 0;
      el.style.setProperty('--drawer-cover', `${cover}px`);
    };
    const raf = requestAnimationFrame(measure);
    const d = document.querySelector('.drawer');
    const ro = new ResizeObserver(measure);
    if (d) ro.observe(d);
    addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      removeEventListener('resize', measure);
    };
  }, [drawerOpen]);

  // Auto-grow.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, mobile ? 160 : 240) + 'px';
  }, [text, mobile]);

  // Attachments: picked, pasted or dropped. Each uploads straight away; Send waits for them.
  const [atts, setAtts] = useState<Pending[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const uploading = atts.some((a) => !a.att);
  const ready = atts.flatMap((a) => (a.att ? [a.att] : []));
  const addFiles = (files: File[]) => {
    for (const f of files.slice(0, 20 - atts.length)) {
      const key = Math.random().toString(36).slice(2);
      const name = f.name && f.name !== 'image.png' ? f.name : `pasted-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
      const preview = f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined;
      setAtts((l) => [...l, { key, name, size: f.size, preview }]);
      uploadAttachment(f, name).then(
        (att) => setAtts((l) => l.map((a) => (a.key === key ? { ...a, att } : a))),
        (e: Error) => {
          toast(e.message, 'error');
          setAtts((l) => l.filter((a) => a.key !== key));
        },
      );
    }
  };
  const removeAtt = (key: string) =>
    setAtts((l) => {
      const a = l.find((x) => x.key === key);
      if (a?.preview) URL.revokeObjectURL(a.preview);
      return l.filter((x) => x.key !== key);
    });
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => addFiles([...(input.files ?? [])]);
    input.click();
  };
  const canSend = (!!text.trim() || ready.length > 0) && !uploading && !busy;
  const queued = target?.queued ?? [];

  const go = async () => {
    if (!canSend) return;
    setBusy(true);
    // Still dictating? Stop the microphone and send what it heard, tidied.
    const dictated = await stopDictation();
    const prompt = (dictated ?? text).trim();
    if (dictated !== null) setText(dictated);
    if (await onSubmit(prompt, ready, forced)) {
      if (forced) wantFork(null);
      setText('');
      atts.forEach((a) => a.preview && URL.revokeObjectURL(a.preview));
      setAtts([]);
      // Phones: drop the keyboard so you can watch the agent work.
      if (mobile) ref.current?.blur();
    }
    setBusy(false);
  };

  const color = target ? branchColor(target.branchId) : undefined;

  return (
    <div className={`composer ${docked ? 'docked' : ''}`} ref={box}>
      <div
        className={`composer-box ${dragOver ? 'drag-over' : ''}`}
        style={color ? { ['--branch' as any]: color } : undefined}
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes('Files')) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragOver(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDragOver(false);
          addFiles([...e.dataTransfer.files]);
          ref.current?.focus();
        }}
      >
        <div className="composer-target">
          {target ? (
            <>
              {canSwitch ? (
                <span className="target-switch" role="radiogroup" aria-label="Reply or branch">
                  <button type="button" role="radio" aria-checked={!forced} className={!forced ? 'on' : ''} onClick={() => wantFork(null)} title="Continue this thread">
                    <Icon name="chat" size={12} /> {docked ? 'Reply' : 'Continue'}
                  </button>
                  <button type="button" role="radio" aria-checked={forced} className={forced ? 'on fork' : ''} onClick={() => wantFork(target!.id)} title="Start a new path from here; the original stays">
                    <Icon name="branch" size={12} /> Branch
                  </button>
                </span>
              ) : (
                <span className={`target-chip ${isFork ? 'fork' : ''}`}>
                  <Icon name={isFork ? 'branch' : 'chat'} size={12} />
                  {docked ? (isFork ? 'Branch' : 'Reply') : isFork ? 'New branch from' : 'Continue'}
                </span>
              )}
              {docked ? (
                <span className="target-text faint">{isFork ? 'starts a new path from here; the original stays' : 'continues this thread'}</span>
              ) : (
                <>
                  <span className="target-text">{target.prompt}</span>
                  <button className="link-btn" onClick={onClear}>
                    New thread
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <span className="target-chip new">
                <Icon name="plus" size={12} /> New thread
              </span>
              <span className="target-text faint">{board.name}</span>
            </>
          )}
        </div>
        {target && queued.length > 0 && <QueuedList node={target} live={targetBusy} />}
        {atts.length > 0 && (
          <div className="composer-atts">
            {atts.map((a) => (
              <span key={a.key} className={`catt ${a.preview ? 'img' : ''} ${a.att ? '' : 'up'}`} title={`${a.name} · ${fileSize(a.size)}`}>
                {a.preview ? <img src={a.preview} alt="" /> : <Icon name="file" size={14} />}
                {!a.preview && (
                  <span className="catt-text">
                    <span className="ellipsis">{a.name}</span>
                    <em>{fileSize(a.size)}</em>
                  </span>
                )}
                {!a.att && <span className="spinner" />}
                <button onClick={() => removeAtt(a.key)} aria-label={`Remove ${a.name}`} title="Remove">
                  <Icon name="x" size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="composer-row">
          <button className="attach-btn" onClick={pick} onPointerDown={(e) => e.preventDefault()} aria-label="Attach images or files" title="Attach images or files (or paste / drop them here)">
            <Icon name="clip" size={17} />
          </button>
          <textarea
            ref={ref}
            value={text}
            rows={1}
            enterKeyHint={mobile ? 'enter' : 'send'}
            placeholder={target?.status === 'waiting' ? 'The agent is waiting on you: answer above, or queue a message…' : targetBusy ? 'Agent is working. Send anything you forgot: it goes next…' : target ? 'What next?' : 'Describe a task for a new agent…'}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (!files.length) return;
              e.preventDefault();
              addFiles(files);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !mobile && !e.nativeEvent.isComposing) {
                e.preventDefault();
                go();
              }
              // Like a shell: up in an empty box brings back what you last sent here, to edit and resend.
              if (e.key === 'ArrowUp' && !text && target?.prompt && !e.shiftKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                setText(target.prompt);
                requestAnimationFrame(() => {
                  const el = ref.current;
                  if (el) el.selectionStart = el.selectionEnd = el.value.length;
                });
              }
              // Esc in an empty box is left for the pane (it stops a working agent).
              if (e.key === 'Escape' && text) (e.target as HTMLTextAreaElement).blur();
            }}
          />
          <MicButton text={text} setText={(v) => setText(v)} onStop={() => ref.current?.focus()} boardId={board.id} />
          <button
            className="send-btn"
            // Keep focus in the textarea: on phones a blur here hides the keyboard and shifts the layout mid-tap.
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            disabled={!canSend} onClick={go} aria-label="Send" title={targetBusy ? 'Queue it: runs as soon as the agent finishes (Enter)' : uploading ? 'Attaching…' : 'Send (Enter)'}>
            {busy ? <span className="spinner light" /> : <Icon name={targetBusy ? 'clock' : 'send'} size={18} strokeWidth={2.25} />}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Messages waiting on a working step, shown above the box. They run together as its next step. */
function QueuedList({ node, live }: { node: TurnNode; live: boolean }) {
  const list = node.queued ?? [];
  const drop = (id: string) => request({ type: 'unqueue', nodeId: node.id, id }).catch((e: Error) => toast(e.message, 'error'));
  const sendNow = () => request({ type: 'sendQueued', nodeId: node.id }).catch((e: Error) => toast(e.message, 'error'));
  return (
    <div className="queued-list">
      <div className="queued-head">
        <Icon name="clock" size={12} />
        {live ? (
          <span>{list.length === 1 ? 'Goes next, when the agent finishes' : `${list.length} messages go next, together, when the agent finishes`}</span>
        ) : (
          <>
            <span>{node.status === 'done' ? 'Waiting to send' : `Not sent: the agent ${node.status === 'error' ? 'failed' : 'was stopped'}`}</span>
            <button className="link-btn" onClick={sendNow}>
              Send now
            </button>
          </>
        )}
      </div>
      {list.map((q) => (
        <div key={q.id} className="queued-item">
          <span className="queued-text" title={q.prompt}>
            {q.prompt}
          </span>
          {!!q.attachments?.length && (
            <span className="queued-att" title={q.attachments.map((a) => a.name).join(', ')}>
              <Icon name="clip" size={11} />
              {q.attachments.length}
            </span>
          )}
          <button className="queued-x" onClick={() => drop(q.id)} aria-label="Don’t send this" title="Don’t send this">
            <Icon name="x" size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
