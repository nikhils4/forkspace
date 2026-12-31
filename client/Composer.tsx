import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { TeamNewToggle, moveTeamForNew, teamForNew } from './Team.tsx';
import { AlsoPicker, alsoForNew, moveAlsoForNew } from './AlsoPicker.tsx';
import { MicButton, stopDictation } from './Mic.tsx';
import { useMention, warmMentions } from './Mention.tsx';
import type { Attachment, Board, TurnNode } from '../shared/types.ts';
import { AttachButton, AttachChips, moveAttachments, useAttach } from './Attach.tsx';
import { Icon } from './icons.tsx';
import { ProjectMark } from './marks.tsx';
import { Pop } from './motion.tsx';
import { branchColor } from './nodes.tsx';
import { request, send, toast, useStore } from './store.ts';
import { notesFor } from '../shared/notes.ts';
import { isLive } from './tree.ts';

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

export const composerFocus = { current: null as HTMLTextAreaElement | null };

// Typing a new task: the server fetches the newest code now, so Send doesn't wait on the network.
// Again every 30 seconds of typing at most, inside the minute the server reuses a fetch for.
const warmedAt = new Map<string, number>();
function warmStart(boardId: string) {
  if (Date.now() - (warmedAt.get(boardId) ?? 0) < 30_000) return;
  warmedAt.set(boardId, Date.now());
  const also = alsoForNew(boardId);
  request({ type: 'warmStart', boardId, ...(also.length ? { also } : {}) }).catch(() => {});
}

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

// Plan: the next step reads and writes a plan, and changes nothing. A box starts in Plan when the
// project says so (new agents) or the step it replies to was a plan. Flipping it lasts until you send.
const planFlip = new Map<string, boolean>();
const planSubs = new Set<() => void>();
const flipPlan = (key: string, on: boolean) => (planFlip.set(key, on), planSubs.forEach((f) => f()));
const usePlanFlip = (key: string) =>
  useSyncExternalStore(
    (f) => (planSubs.add(f), () => planSubs.delete(f)),
    () => planFlip.get(key),
  );

/** Where a new agent starts: Home or one of your projects. Picking one moves to that project's box. */
function ProjectPick({ board, onPick, uploading }: { board: Board; onPick: (boardId: string) => void; uploading: boolean }) {
  const { boards } = useStore();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false));
    addEventListener('mousedown', away);
    addEventListener('keydown', esc, true);
    return () => (removeEventListener('mousedown', away), removeEventListener('keydown', esc, true));
  }, [open]);
  // A file dropped in while the list is open: it closes, as the button locks until the upload is done.
  useEffect(() => {
    if (uploading) setOpen(false);
  }, [uploading]);
  // Home first, then the projects, as in the sidebar.
  const list = [...boards.filter((b) => b.home), ...boards.filter((b) => !b.home)];
  const name = (b: Board) => (b.home ? 'Home' : b.name);
  return (
    <div className="pp" ref={box}>
      {/* A file still uploading belongs to this box: wait for it before moving. */}
      <button type="button" className="also-btn pp-btn" aria-haspopup="listbox" aria-expanded={open} disabled={uploading} onClick={() => setOpen(!open)} title={uploading ? 'Wait for your files to finish uploading' : 'Start this agent in another project'}>
        <ProjectMark board={board} size={13} />
        <span className="ellipsis">{name(board)}</span>
        <Icon name="chevronDown" size={11} />
      </button>
      <Pop show={open} className="also-pop pp-pop" role="listbox" aria-label="Start in">
        <div className="also-head">Start in</div>
        {list.map((b) => (
          <button
            key={b.id}
            type="button"
            role="option"
            aria-selected={b.id === board.id}
            className={`also-row ${b.id === board.id ? 'on' : ''}`}
            onClick={() => {
              setOpen(false);
              // Still clickable while the list fades out after an upload starts.
              if (b.id !== board.id && !uploading) onPick(b.id);
            }}
          >
            <ProjectMark board={b} size={15} />
            <span className="ellipsis">{name(b)}</span>
            {b.id === board.id && <Icon name="check" size={12} className="pp-on" />}
          </button>
        ))}
      </Pop>
    </div>
  );
}

/** The message box: under the board, and (docked) under an agent's pane for that step. */
export function Composer({
  target,
  board,
  onSubmit,
  onClear,
  docked = false,
  draftId,
  placeholder,
  onPickBoard,
  onPlan = true,
}: {
  target?: TurnNode;
  board: Board;
  onSubmit: (p: string, attachments: Attachment[], fork?: boolean, plan?: boolean) => Promise<boolean>;
  onClear?: () => void;
  docked?: boolean;
  /** Keeps what you've typed under this name, so it stays while the chat moves on to its next step. */
  draftId?: string;
  placeholder?: string;
  /** A new agent's box: start it in another project (or Home) instead. */
  onPickBoard?: (boardId: string) => void;
  /** Offer Plan in this box (off for a pull request's chat). */
  onPlan?: boolean;
}) {
  const { branches, boards, nodes } = useStore();
  // Notes you left on its answers: they go with this message.
  const notes = target ? notesFor((id) => (nodes[id]?.kind === 'turn' ? (nodes[id] as TurnNode) : undefined), target.id) : [];
  const key = draftId ? `${draftKey(board.id)}:${draftId}` : docked && target ? `${draftKey(board.id)}:${target.id}` : draftKey(board.id);
  const [text, setText] = useState(() => readDraft(key));
  // A send on its way. Not shown: the box is free at once. It only stops a second press sending before the first is in.
  const sending = useRef(false);
  const again = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const isHead = !!target && branches[target.branchId]?.headNodeId === target.id;
  const targetBusy = !!target && isLive(target);
  const forced = useForkFor() === target?.id && isHead && !targetBusy;
  const isFork = (!!target && !isHead) || forced;
  // On the latest step you can still choose: carry on, or start a new path from here.
  const canSwitch = isHead && !targetBusy && !!target?.sessionId;
  // Plan: not for a step at work (what you send goes into it), Team tasks (they write a brief) or a Plan only project.
  const flipped = usePlanFlip(key);
  const canPlan = !!onPlan && !targetBusy && board.permissionMode !== 'plan' && !(target ? branches[target.branchId]?.team : teamForNew(board));
  const planOn = canPlan && (flipped ?? (target ? target.plan === 'plan' && !isFork : !!board.planFirst));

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
  // Typed or dictated, a new task is on its way.
  useEffect(() => {
    if (!target && !board.home && text.trim()) warmStart(board.id);
  }, [text, target, board.id, board.home]);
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

  // Auto-grow.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 240) + 'px';
  }, [text]);

  // Attachments: picked, pasted or dropped. Each uploads straight away; Send waits for them.
  const attach = useAttach(key);
  const { ready, uploading } = attach;
  const canSend = (!!text.trim() || ready.length > 0 || notes.length > 0) && !uploading;
  const queued = target?.queued ?? [];

  const go = async () => {
    if (!canSend) return;
    // Pressed again before the last one is in: this one goes right after it, to where that one landed.
    if (sending.current) return void (again.current = true);
    sending.current = true;
    // Emptied right away, so you can go on typing while it's being sent. It comes back if it couldn't be.
    setText('');
    const files = ready;
    try {
      // Still dictating? Stop the microphone and send what it heard.
      const dictated = await stopDictation();
      const prompt = (dictated ?? text).trim();
      if (!prompt && !files.length && !notes.length) return;
      if (await onSubmit(prompt, files, forced, planOn)) {
        if (forced) wantFork(null);
        planFlip.delete(key);
        attach.sent(files.map((a) => a.id));
      } else setText((cur) => (cur.trim() ? `${prompt}\n\n${cur}` : prompt));
    } finally {
      sending.current = false;
      // After the box has redrawn for where the last one went (a new agent opens, say).
      if (again.current) setTimeout(() => ((again.current = false), goNow.current()), 0);
    }
  };
  const goNow = useRef<() => unknown>(go);
  goNow.current = go;
  // The box closed meanwhile: the waiting press is dropped, and its text stays in this box's draft.
  useEffect(() => () => void (goNow.current = () => {}), []);

  const color = target ? branchColor(target.branchId) : undefined;
  // @file mentions: from the agent's own folder, or the project's for a new agent.
  const folder = target?.branchId ?? `main:${board.id}`;
  const mention = useMention({ branchId: folder, text, setText, box: ref, off: !!board.home });

  return (
    <div className={`composer ${docked ? 'docked' : ''}`} ref={box}>
      <div
        className={`composer-box ${attach.dragOver ? 'drag-over' : ''}`}
        style={color ? { ['--branch' as any]: color } : undefined}
        {...attach.dropProps(() => ref.current?.focus())}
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
              {onPickBoard ? (
                <ProjectPick
                  board={board}
                  uploading={uploading}
                  onPick={(id) => {
                    // What you've typed and attached goes with you to the other project's box.
                    moveAttachments(key, draftKey(id));
                    if (text.trim()) {
                      const there = readDraft(draftKey(id)).replace(/\s+$/, '');
                      writeDraft(draftKey(id), there && there !== text.trim() ? `${there}\n\n${text}` : text);
                      // Saved empty now: this box goes away before its own save would run.
                      writeDraft(key, '');
                      setText('');
                    }
                    moveAlsoForNew(board.id, id, !!boards.find((b) => b.id === id)?.home);
                    moveTeamForNew(board.id, id);
                    onPickBoard(id);
                  }}
                />
              ) : (
                <span className="target-text faint">{board.name}</span>
              )}
              <AlsoPicker board={board} />
              <TeamNewToggle board={board} />
            </>
          )}
        </div>
        {mention.pop}
        {target && queued.length > 0 && <QueuedList node={target} live={targetBusy} />}
        {notes.length > 0 && <NotesStrip notes={notes} />}
        <AttachChips attach={attach} />
        <div className="composer-row">
          <AttachButton attach={attach} />
          <textarea
            ref={ref}
            value={text}
            rows={1}
            placeholder={(target?.status === 'waiting' ? (target.pending?.toolName === 'AskUserQuestion' ? 'Pick above, or type your answer here…' : 'Allow or skip above first. It reads what you send after that…') : placeholder) ?? ( targetBusy ? 'Working. It reads this now…' : planOn ? (target?.plan === 'plan' ? 'What should change in the plan?' : 'What should it plan? It changes nothing yet…') : target ? 'What next?' : board.home ? 'Sort my Downloads, apply to this job, start a project…' : 'Describe a task for a new agent…')}
            onChange={(e) => (setText(e.target.value), mention.sync(e.target))}
            onSelect={(e) => mention.sync(e.currentTarget)}
            onFocus={() => !board.home && warmMentions(folder)}
            onBlur={mention.close}
            onPaste={attach.onPaste}
            onKeyDown={(e) => {
              if (mention.onKey(e)) return;
              // Shift+Tab, as in Claude Code: Plan on or off.
              if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && canPlan) {
                e.preventDefault();
                flipPlan(key, !planOn);
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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
          {canPlan && (
            <button
              type="button"
              className={`plan-tog ${planOn ? 'on' : ''}`}
              aria-pressed={planOn}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => flipPlan(key, !planOn)}
              title={planOn ? 'Plan is on: it reads the code and writes a plan for you to approve, changing nothing (Shift+Tab)' : 'Plan first: it reads the code and writes a plan for you to approve before it changes anything (Shift+Tab)'}
            >
              Plan
            </button>
          )}
          <MicButton text={text} setText={(v) => setText(v)} onStop={() => ref.current?.focus()} boardId={board.id} />
          <button
            className="send-btn"
            // Keep focus in the textarea.
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            disabled={!canSend} onClick={go} aria-label="Send" title={target?.pending?.toolName === 'AskUserQuestion' ? 'Send as your answer (Enter)' : target?.status === 'waiting' ? 'Send. The agent reads it after you allow or skip (Enter)' : targetBusy ? 'Send. The agent reads it while it works (Enter)' : uploading ? 'Attaching…' : 'Send (Enter)'}>
            <Icon name={targetBusy ? 'clock' : 'send'} size={18} strokeWidth={2.25} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Messages waiting on a working step, shown above the box. They run together as its next step. */
/** The notes this message takes along, each with the part it's about. × takes one out (it's deleted). */
function NotesStrip({ notes }: { notes: { node: TurnNode; c: import('../shared/types.ts').CardComment }[] }) {
  const [open, setOpen] = useState(false);
  const drop = (node: TurnNode, id: string) => {
    const left = (node.comments ?? []).filter((c) => c.id !== id);
    send({ type: 'setComments', nodeId: node.id, comments: left });
  };
  return (
    <div className="cx-notes">
      <button type="button" className="cx-notes-head" aria-expanded={open} onClick={() => setOpen(!open)} title="These go with your message, each under the part it's about">
        <Icon name="pencil" size={11} /> {notes.length === 1 ? '1 note goes with this message' : `${notes.length} notes go with this message`}
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={10} />
      </button>
      {open && (
        <ul className="cx-notes-list">
          {notes.map(({ node, c }) => (
            <li key={c.id}>
              <span className="cx-note-quote">{c.quote}</span>
              <span className="cx-note-text">{c.text}</span>
              <button type="button" className="icon-btn sm" onClick={() => drop(node, c.id)} title="Delete this note" aria-label="Delete this note">
                <Icon name="x" size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function QueuedList({ node, live }: { node: TurnNode; live: boolean }) {
  const list = node.queued ?? [];
  const drop = (id: string) => request({ type: 'unqueue', nodeId: node.id, id }).catch((e: Error) => toast(e.message, 'error'));
  const sendNow = () => request({ type: 'sendQueued', nodeId: node.id }).catch((e: Error) => toast(e.message, 'error'));
  return (
    <div className="queued-list">
      <div className="queued-head">
        <Icon name="clock" size={12} />
        {live ? (
          <span>{list.length === 1 ? 'Goes next, when the agent finishes or you stop it' : `${list.length} messages go next, together, when the agent finishes or you stop it`}</span>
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
