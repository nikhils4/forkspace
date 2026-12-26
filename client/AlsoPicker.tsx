import { useEffect, useRef, useState } from 'react';
import type { Board } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { useStore } from './store.ts';

// The new-thread box's "Also in": other projects this agent works in too. Each click adds or removes
// one, and the list stays open, so you can pick several. Like the Team switch, it's for the next new
// agent only and clears after it starts.

const nextAlso = new Map<string, string[]>();
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
/** The projects picked for the next new agent in this project. */
export const alsoForNew = (boardId: string) => (nextAlso.get(boardId) ?? []).filter((id) => id !== boardId);
/** A new agent moved to another project before it started: its other projects go with it. Home has
 * none (it reaches every project itself), so moving there leaves them where they were. */
export function moveAlsoForNew(from: string, to: string, toHome: boolean) {
  const picked = alsoForNew(from);
  if (toHome || !picked.length) return;
  nextAlso.set(to, [...new Set([...alsoForNew(to), ...picked])].filter((id) => id !== to));
  nextAlso.delete(from);
  tell();
}
export function resetAlsoForNew(boardId: string) {
  nextAlso.delete(boardId);
  tell();
}

export function AlsoPicker({ board }: { board: Board }) {
  const { boards } = useStore();
  const [, tick] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = () => tick((x) => x + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false));
    addEventListener('mousedown', away);
    addEventListener('keydown', esc, true);
    return () => (removeEventListener('mousedown', away), removeEventListener('keydown', esc, true));
  }, [open]);
  const others = boards.filter((b) => !b.home && b.id !== board.id);
  if (board.home || !others.length) return null;
  const picked = alsoForNew(board.id).filter((id) => others.some((b) => b.id === id));
  const flip = (id: string) => {
    nextAlso.set(board.id, picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
    tell();
  };
  const names = picked.map((id) => others.find((b) => b.id === id)!.name);
  return (
    <div className="also" ref={box}>
      <button
        type="button"
        className={`also-btn ${picked.length ? 'on' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={picked.length ? `This agent also works in ${names.join(', ')}` : 'Let this agent work in other projects too'}
      >
        <Icon name="folder" size={12} />
        <span className="ellipsis">{picked.length ? `+ ${names.join(', ')}` : 'Also in'}</span>
      </button>
      {open && (
        <div className="also-pop" role="listbox" aria-multiselectable>
          <div className="also-head">Also work in</div>
          {others.map((b) => {
            const on = picked.includes(b.id);
            return (
              <button key={b.id} type="button" role="option" aria-selected={on} className={`also-row ${on ? 'on' : ''}`} onClick={() => flip(b.id)}>
                <span className="also-box">{on && <Icon name="check" size={11} />}</span>
                <span className="ellipsis">{b.name}</span>
              </button>
            );
          })}
          <div className="also-foot">Each gets its own copy on this agent's branch, so the project's own folder stays as it is.</div>
        </div>
      )}
    </div>
  );
}
