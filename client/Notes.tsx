import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Board, NoteNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { NOTE_COLORS, NoteText } from './nodes.tsx';
import { ShotThumb, openShots } from './Shots.tsx';
import { send, toast, useStore } from './store.ts';
import { openStep, preview, takeWantedNote } from './saved.ts';
import { Md } from './nodes.tsx';
import { timeAgo, useTick } from './ui.tsx';
import { caretFor, placeCaret } from './noteCaret.ts';

// Notes: the ones you keep for later (on-call duties, setup steps, links), off the canvas but
// a click away. Notes you want in front of you stay on the canvas.

const uid = () => Math.random().toString(36).slice(2, 12);
// The first line, as plain words: no heading marks, list numbers, bold or code ticks.
const titleOf = (n: NoteNode) =>
  n.text
    .split('\n')
    .find((l) => l.trim())
    ?.replace(/^\s*(>\s*)?(#+\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .trim() || 'Untitled note';

export function NotesPage({ board, onBack }: { board?: Board; onBack?: () => void }) {
  useTick();
  const { nodes, boards } = useStore();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(() => takeWantedNote());
  const [only, setOnly] = useState<'all' | 'saved' | 'mine'>('all');
  useEffect(() => {
    const on = (e: Event) => (setOpen((e as CustomEvent<string>).detail), takeWantedNote());
    addEventListener('forkspace:open-note', on);
    return () => removeEventListener('forkspace:open-note', on);
  }, []);
  const filed = useMemo(
    () => Object.values(nodes).filter((n): n is NoteNode => n.kind === 'note' && !!n.filed).sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)),
    [nodes],
  );
  const needle = q.trim().toLowerCase();
  const match = (n: NoteNode) => !needle || n.text.toLowerCase().includes(needle) || !!n.from?.title.toLowerCase().includes(needle);
  // Saved responses still to look at sit on top; everything else is the grid.
  const toReview = filed.filter((n) => n.review === 'todo' && match(n));
  const shown = filed.filter((n) => n.review !== 'todo' && match(n) && (only === 'all' || (only === 'saved') === !!n.from));
  // Saved responses grouped by the agent they came from.
  if (only === 'saved') shown.sort((a, b) => (a.from!.rootId === b.from!.rootId ? 0 : a.from!.title.localeCompare(b.from!.title)));
  const current = open ? (nodes[open] as NoteNode | undefined) : undefined;
  const boardName = (id: string) => boards.find((b) => b.id === id)?.name ?? '';

  const create = () => {
    const b = board ?? boards[0];
    if (!b) return toast('Create a board first.');
    const note: NoteNode = { kind: 'note', id: uid(), boardId: b.id, text: '', color: NOTE_COLORS[0], position: { x: 0, y: 0 }, width: 220, height: 160, createdAt: Date.now(), filed: true };
    send({ type: 'upsertNote', note });
    setOpen(note.id);
  };

  return (
    <div className="notes-page">
      <div className="notes-head">
        <div className="lib-count">
          <b>{filed.length}</b> note{filed.length === 1 ? '' : 's'}
        </div>
        <div className="code-search lib-search">
          <Icon name="search" size={14} />
          <input value={q} placeholder="Search notes…" onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="btn sm primary" onClick={create}>
          <Icon name="plus" size={13} /> New note
        </button>
      </div>

      {filed.some((n) => n.from) && (
        <div className="notes-filter" role="tablist">
          {(
            [
              ['all', 'All'],
              ['saved', 'Saved from agents'],
              ['mine', 'My notes'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} className={only === v ? 'on' : ''} onClick={() => setOnly(v)}>
              {l}
            </button>
          ))}
        </div>
      )}

      {toReview.length > 0 && only !== 'mine' && (
        <section className="rv">
          <div className="rv-h">
            <Icon name="bookmark" size={13} /> To review <span>{toReview.length}</span>
          </div>
          {toReview.map((n) => (
            <div key={n.id} className="rv-item">
              <button className="rv-main" onClick={() => setOpen(n.id)} title="Read it">
                <span className="rv-title">{titleOf(n)}</span>
                <span className="rv-body">{preview(n.text.split('\n').slice(1).join('\n')).slice(0, 220)}</span>
              </button>
              <div className="rv-foot">
                {n.from && (
                  <button className="rv-from" onClick={() => openStep(n.from!.nodeId)} title="Open the agent this came from, at that step">
                    <Icon name="chevronRight" size={11} /> <span className="ellipsis">From {n.from.title}</span>
                  </button>
                )}
                <span className="faint">
                  {boardName(n.boardId)} · saved {timeAgo(n.createdAt)}{n.phone ? ` on ${n.phone}` : ''}
                </span>
                <span className="spacer" />
                <button className="btn sm" onClick={() => send({ type: 'upsertNote', note: { ...n, review: 'done' } })}>
                  <Icon name="check" size={12} /> Reviewed
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {!filed.length ? (
        <div className="empty-note">
          <Icon name="folder" size={26} />
          <div>
            Keep notes here for later, like on-call steps or setup commands.
            <br />
            Hover anything an agent says and click Save to keep it here to review later.
          </div>
        </div>
      ) : (
        <div className="notes-grid">
          {shown.map((n, i) => {
            const head = only === 'saved' && n.from && shown[i - 1]?.from?.rootId !== n.from.rootId;
            const tasks = n.text.match(/^\s*[-*] \[( |x|X)\]/gm) ?? [];
            const done = tasks.filter((t) => /\[(x|X)\]/.test(t)).length;
            return (
              <Fragment key={n.id}>
              {head && (
                <div className="notes-group">
                  <span>From {n.from!.title}</span>
                  <button className="rv-from" onClick={() => openStep(n.from!.nodeId)}>
                    Open agent <Icon name="chevronRight" size={11} />
                  </button>
                </div>
              )}
              <button key={n.id} className={`note-tile ${open === n.id ? 'on' : ''} ${n.from ? 'saved' : ''}`} style={{ ['--paper' as any]: n.color }} onClick={() => setOpen(n.id)}>
                {n.from && <span className="note-tile-from ellipsis">Saved from {n.from.title}</span>}
                <span className="note-tile-title">{titleOf(n)}</span>
                <span className="note-tile-body">{preview(n.text.split('\n').slice(1).join('\n').replace(/[-*] \[[ xX]\] /g, ' ')) || ' '}</span>
                <span className="note-tile-foot">
                  {tasks.length > 0 && (
                    <span>
                      {done}/{tasks.length} done ·{' '}
                    </span>
                  )}
                  {n.images?.length ? <span>{n.images.length} image{n.images.length === 1 ? '' : 's'} · </span> : null}
                  {boardName(n.boardId)} · {timeAgo(n.updatedAt ?? n.createdAt)}
                </span>
              </button>
              </Fragment>
            );
          })}
          {!shown.length && !toReview.length && <div className="faint pad">No notes match.</div>}
        </div>
      )}

      {current && <NoteEditor key={current.id} note={current} onClose={() => setOpen(null)} boardName={boardName(current.boardId)} />}
    </div>
  );
}

/** Tables, code, numbered lists, links: anything the simple note view can't draw gets full formatting. */
const rich = (note: NoteNode, text: string) => !!note.from || /^\s*\|.*\|\s*$|^\s*```|^\s*\d+[.)]\s|`[^`\n]+`|\[[^\]]+\]\([^)]+\)/m.test(text);

/** A filed note opened big: edit it, tick it, colour it, or send it back to the canvas. */
function NoteEditor({ note, onClose, boardName }: { note: NoteNode; onClose: () => void; boardName: string }) {
  const [text, setText] = useState(note.text);
  const [editing, setEditing] = useState(!note.text);
  const timer = useRef<number | undefined>(undefined);
  const area = useRef<HTMLTextAreaElement>(null);
  const save = (patch: Partial<NoteNode>) => send({ type: 'upsertNote', note: { ...note, ...patch } });

  useEffect(() => {
    if (!editing) setText(note.text);
  }, [note.text]);
  // Where the cursor goes when editing starts: the spot you double-clicked, or the line at the top of the view.
  const view = useRef<HTMLDivElement>(null);
  // The note keeps its height when you switch to editing, so it doesn't jump short.
  const box = useRef<HTMLDivElement>(null);
  const [keepH, setKeepH] = useState<number>();
  const caret = useRef<{ at: number; y: number } | null>(null);
  const startEdit = (target?: Node | null, clientY?: number) => {
    const v = view.current;
    if (v) {
      const r = v.getBoundingClientRect();
      const t = target ?? document.elementFromPoint(r.left + 60, r.top + 30);
      const top = target ? clientY ?? r.top : (t instanceof Element ? t.getBoundingClientRect().top : r.top);
      caret.current = { at: caretFor(text, t, v), y: top - r.top };
    }
    setKeepH(box.current?.offsetHeight);
    setEditing(true);
  };
  useEffect(() => {
    if (!editing) return;
    setTimeout(() => {
      const a = area.current;
      if (!a) return;
      if (caret.current) placeCaret(a, caret.current.at, caret.current.y);
      else a.focus();
      caret.current = null;
    }, 0);
  }, [editing]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing) {
        e.stopImmediatePropagation();
        onClose();
      }
      // E edits, when you're not typing somewhere.
      const inField = (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]');
      if (!editing && !inField && e.key.toLowerCase() === 'e' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        startEdit();
      }
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [editing, onClose, text]);

  // The Edit button keeps the focus in the text (no blur), so it saves here when you finish.
  const toggleEdit = () => {
    if (!editing) return startEdit();
    clearTimeout(timer.current);
    if (text !== note.text) save({ text });
    setEditing(false);
  };
  const toggle = (line: number) => {
    const lines = text.split('\n');
    lines[line] = lines[line].replace(/\[( |x|X)\]/, (_, c) => (c === ' ' ? '[x]' : '[ ]'));
    const v = lines.join('\n');
    setText(v);
    save({ text: v });
  };

  return (
    <div className="note-editor-bg" onClick={onClose}>
      <div ref={box} className="note-editor" style={{ ['--paper' as any]: note.color, minHeight: editing && keepH ? keepH : undefined }} onClick={(e) => e.stopPropagation()}>
        <header className="note-editor-head">
          <div className="note-editor-src">
            {note.from ? (
              <>
                <span className="note-editor-kicker">Saved from an agent · {boardName}</span>
                <button className="note-editor-from" onClick={() => (onClose(), openStep(note.from!.nodeId))} title="Open the agent this came from, at that step">
                  <span>{note.from.title}</span>
                </button>
              </>
            ) : (
              <span className="note-editor-kicker">
                {boardName} · edited {timeAgo(note.updatedAt ?? note.createdAt)}
              </span>
            )}
          </div>
          <button className="note-tool" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="x" size={14} />
          </button>
        </header>
        <div className="note-editor-bar">
          {note.from && (
            <button className={`note-review ${note.review === 'todo' ? 'todo' : ''}`} onClick={() => save({ review: note.review === 'todo' ? 'done' : 'todo' })} title={note.review === 'todo' ? 'Mark it reviewed' : 'Put it back on To review'}>
              <Icon name={note.review === 'todo' ? 'check' : 'bookmark'} size={12} /> {note.review === 'todo' ? 'Mark reviewed' : 'Review again'}
            </button>
          )}
          <button className="note-review" onMouseDown={(e) => e.preventDefault()} onClick={toggleEdit} title={editing ? 'Show it formatted (⌘↵ or Esc)' : 'Edit the text (E, or double-click it)'}>
            <Icon name={editing ? 'check' : 'pencil'} size={12} /> {editing ? 'Done editing' : 'Edit'}
          </button>
          <span className="spacer" />
          <span className="note-swatches" role="group" aria-label="Note colour">
            {NOTE_COLORS.map((c) => (
              <button key={c} className={`swatch ${c === note.color ? 'on' : ''}`} style={{ background: c }} onClick={() => save({ color: c })} aria-label="Note colour" />
            ))}
          </span>
          <button
            className="note-tool"
            title="Put back on the canvas"
            aria-label="Put back on the canvas"
            onClick={() => {
              save({ text, filed: false });
              toast('Back on the canvas');
              onClose();
            }}
          >
            <Icon name="canvas" size={13} />
          </button>
          <button
            className="note-tool"
            title="Delete note"
            aria-label="Delete note"
            onClick={() => {
              if (!confirm('Delete this note?')) return;
              send({ type: 'deleteNodes', ids: [note.id] });
              onClose();
            }}
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
        {editing ? (
          <textarea
            ref={area}
            value={text}
            placeholder={'Write anything…\n# A heading\n- [ ] a checklist item'}
            onBlur={() => {
              setEditing(false);
              clearTimeout(timer.current);
              if (text !== note.text) save({ text });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
                e.preventDefault();
                e.stopPropagation();
                (e.target as HTMLTextAreaElement).blur();
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                const el = e.currentTarget;
                const before = text.slice(0, el.selectionStart);
                const line = before.slice(before.lastIndexOf('\n') + 1);
                const m = line.match(/^(\s*[-*] (\[[ xX]\] )?)(.*)$/);
                if (!m) return;
                e.preventDefault();
                const prefix = m[1].replace(/\[[xX]\]/, '[ ]');
                const v = !m[3].trim() ? text.slice(0, el.selectionStart - line.length) + text.slice(el.selectionStart) : `${before}\n${prefix}${text.slice(el.selectionStart)}`;
                const caret = !m[3].trim() ? el.selectionStart - line.length : before.length + 1 + prefix.length;
                flushSync(() => setText(v));
                el.setSelectionRange(caret, caret);
              }
            }}
            onChange={(e) => {
              setText(e.target.value);
              clearTimeout(timer.current);
              const v = e.target.value;
              timer.current = window.setTimeout(() => save({ text: v }), 700);
            }}
          />
        ) : (
          <div
            ref={view}
            className="note-editor-view"
            onDoubleClick={(e) => startEdit(e.target as Node, e.clientY)}
            onClick={() => !text.trim() && startEdit()}
            title="Double-click to edit (or press E)"
          >
            {!text.trim() ? (
              <span className="note-placeholder">Write anything…</span>
            ) : rich(note, text) ? (
              <div className="note-md">
                <Md text={text} />
              </div>
            ) : (
              <NoteText text={text} onToggle={toggle} />
            )}
          </div>
        )}
        {!!note.images?.length && (
          <div className="note-images">
            {note.images.map((id, i) => (
              <ShotThumb
                key={id}
                id={id}
                className="note-image"
                onOpen={() =>
                  openShots(
                    note.images!.map((x) => ({ id: x, label: titleOf(note), remove: () => send({ type: 'upsertNote', note: { ...note, images: note.images!.filter((y) => y !== x) } }) })),
                    i,
                  )
                }
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
