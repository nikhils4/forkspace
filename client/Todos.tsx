import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Board, Todo } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { send } from './store.ts';

// Your own to-do list and notes for a project, at the bottom right. One line per thing: tick it when
// it's done, click it to change it. Kept on the server, so the phone and every window see the same
// list. Agents never see it.

const uid = () => Math.random().toString(36).slice(2, 12);

/** A text box that grows with what you type. */
function Grow({ value, onChange, onKeyDown, onBlur, placeholder, autoFocus, className }: { value: string; onChange: (v: string) => void; onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void; onBlur?: () => void; placeholder?: string; autoFocus?: boolean; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  useEffect(() => {
    if (!autoFocus || !ref.current) return;
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} onBlur={onBlur} spellCheck />;
}

function Row({ t, onToggle, onText, onDelete }: { t: Todo; onToggle: () => void; onText: (text: string) => void; onDelete: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(t.text);
  const done = () => {
    setEditing(false);
    if (draft.trim() !== t.text) draft.trim() ? onText(draft.trim()) : onDelete();
  };
  return (
    <li className={`td-row ${t.done ? 'done' : ''}`}>
      <button className="td-check" onClick={onToggle} aria-label={t.done ? 'Mark not done' : 'Mark done'} title={t.done ? 'Not done' : 'Done'}>
        {t.done && <Icon name="check" size={10} strokeWidth={2.6} />}
      </button>
      {editing ? (
        <Grow
          className="td-edit"
          value={draft}
          onChange={setDraft}
          autoFocus
          onBlur={done}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), done());
            if (e.key === 'Escape') (setDraft(t.text), setEditing(false));
          }}
        />
      ) : (
        <span className="td-text" onClick={() => (setDraft(t.text), setEditing(true))} title="Click to change">
          {t.text}
        </span>
      )}
      <button className="td-del" onClick={onDelete} aria-label="Delete" title="Delete">
        <Icon name="x" size={11} />
      </button>
    </li>
  );
}

export function TodoPanel({ board, onClose }: { board: Board; onClose?: () => void }) {
  // Changes show at once here; the server's copy wins when it comes back.
  const [list, setList] = useState<Todo[]>(board.todos ?? []);
  useEffect(() => setList(board.todos ?? []), [board.id, board.todos]);
  const [text, setText] = useState('');
  const [showDone, setShowDone] = useState(false);
  const save = (next: Todo[]) => {
    setList(next);
    send({ type: 'updateBoard', id: board.id, patch: { todos: next } });
  };
  const add = () => {
    const t = text.trim();
    if (!t) return;
    save([...list, { id: uid(), text: t, at: Date.now() }]);
    setText('');
  };
  const change = (id: string, patch: Partial<Todo>) => save(list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const remove = (id: string) => save(list.filter((x) => x.id !== id));
  const open = list.filter((x) => !x.done);
  const finished = list.filter((x) => x.done);
  const row = (t: Todo) => <Row key={t.id} t={t} onToggle={() => change(t.id, { done: !t.done || undefined })} onText={(v) => change(t.id, { text: v })} onDelete={() => remove(t.id)} />;
  return (
    <aside className="td" aria-label="To-do">
      <header className="lp-head td-head">
        <Icon name="list" size={14} />
        <b>To-do</b>
        <span className="lp-sub">{board.name}</span>
        {open.length > 0 && <span className="td-n">{open.length}</span>}
        <span className="spacer" />
        {onClose && (
          <button className="px-btn" onClick={onClose} title="Hide the to-do list" aria-label="Hide the to-do list">
            <Icon name="x" size={12} />
          </button>
        )}
      </header>
      <div className="td-body">
        <div className="td-add">
          <Icon name="plus" size={12} />
          <Grow
            className="td-input"
            value={text}
            onChange={setText}
            placeholder="Add a to-do or a note"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), add());
              if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();
            }}
          />
        </div>
        {open.length > 0 ? <ul className="td-list">{open.map(row)}</ul> : <p className="td-empty">{finished.length ? 'All done.' : 'What do you want to do next? Notes go here too. Only you see this list.'}</p>}
        {finished.length > 0 && (
          <div className="td-done">
            <div className="td-done-h">
              <button className="td-done-t" onClick={() => setShowDone(!showDone)}>
                <Icon name={showDone ? 'chevronDown' : 'chevronRight'} size={11} /> Done · {finished.length}
              </button>
              <span className="spacer" />
              {showDone && (
                <button className="td-clear" onClick={() => save(open)}>
                  Clear
                </button>
              )}
            </div>
            {showDone && <ul className="td-list">{finished.map(row)}</ul>}
          </div>
        )}
      </div>
    </aside>
  );
}
