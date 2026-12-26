import { useEffect, useRef, useState } from 'react';
import { mentionAt, mentionText, rankMentions } from '../shared/mentions.ts';
import { Icon } from './icons.tsx';
import { Pop } from './motion.tsx';
import { request } from './store.ts';
import './mention.css';

// @file mentions: type "@" in the message box to pick a file or folder from the agent's folder.

type List = { paths: string[]; truncated: boolean };
const TTL = 15_000;
const lists = new Map<string, { at: number; p: Promise<List> }>();

/** The folder's paths, fetched once and kept for a few seconds. */
function listFor(branchId: string): Promise<List> {
  const hit = lists.get(branchId);
  if (hit && Date.now() - hit.at < TTL) return hit.p;
  const p = request<List>({ type: 'mentionFiles', branchId });
  lists.set(branchId, { at: Date.now(), p });
  p.catch(() => lists.delete(branchId));
  return p;
}

/** Fetch ahead (when the box gets focus), so the list is there by the time you type "@". */
export const warmMentions = (branchId: string) => void listFor(branchId).catch(() => {});

export function useMention({ branchId, text, setText, box, off }: { branchId: string; text: string; setText: (t: string) => void; box: React.RefObject<HTMLTextAreaElement | null>; off?: boolean }) {
  const [at, setAt] = useState<{ start: number; q: string } | null>(null);
  const [list, setList] = useState<List | null>(null);
  const [far, setFar] = useState<{ q: string; paths: string[] } | null>(null);
  const [active, setActive] = useState(0);
  // Esc closes it until you start another mention.
  const shut = useRef<number | null>(null);

  const sync = (el: HTMLTextAreaElement) => {
    if (off) return setAt(null);
    const m = el.selectionStart === el.selectionEnd ? mentionAt(el.value, el.selectionStart) : null;
    if (!m || shut.current === m.start) return setAt(null);
    shut.current = null;
    setAt((cur) => (cur && cur.start === m.start && cur.q === m.q ? cur : m));
  };

  const open = !!at;
  useEffect(() => {
    if (!open) return;
    let live = true;
    listFor(branchId).then((l) => live && setList(l), () => live && setList({ paths: [], truncated: false }));
    return () => {
      live = false;
    };
  }, [open, branchId]);

  // A folder too big to send whole is searched on the Mac as you type.
  const q = at?.q ?? '';
  useEffect(() => {
    if (!open || !list?.truncated || !q) return;
    let live = true;
    const t = setTimeout(() => request<List>({ type: 'mentionFiles', branchId, q }).then((r) => live && setFar({ q, paths: r.paths })).catch(() => {}), 60);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [open, q, list, branchId]);

  const hits = !at || !list ? [] : far && far.q === q ? far.paths.slice(0, 8) : rankMentions(list.paths, q);
  useEffect(() => setActive(0), [q, list]);

  const pick = (p: string) => {
    const el = box.current;
    if (!el || !at) return;
    const end = el.selectionStart;
    const dir = p.endsWith('/');
    // A folder keeps the list open on what's inside; a file ends the mention.
    const ins = dir && !/\s/.test(p) ? `@${p}` : `${mentionText(p)} `;
    const next = text.slice(0, at.start) + ins + text.slice(end).replace(/^\S*/, '');
    setText(next);
    const caret = at.start + ins.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
      sync(el);
    });
  };

  /** True when the key was the picker's. */
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!at || e.nativeEvent.isComposing) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      shut.current = at.start;
      setAt(null);
      return true;
    }
    if (!hits.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length);
      return true;
    }
    if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      pick(hits[Math.min(active, hits.length - 1)]);
      return true;
    }
    return false;
  };

  const pop = (
    <Pop show={open && !!list} className="mention-pop" role="listbox" aria-label="Files">
      {hits.length ? (
        hits.map((p, i) => {
          const dir = p.endsWith('/');
          const trim = dir ? p.slice(0, -1) : p;
          const cut = trim.lastIndexOf('/') + 1;
          return (
            <button
              key={p}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`mention-row ${i === active ? 'on' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(p)}
            >
              <Icon name={dir ? 'folder' : 'file'} size={12} />
              <span className="mention-name">{trim.slice(cut) + (dir ? '/' : '')}</span>
              {cut > 0 && <span className="mention-dir ellipsis">{trim.slice(0, cut - 1)}</span>}
            </button>
          );
        })
      ) : (
        <div className="mention-none">{list?.paths.length ? 'No match' : 'No files here'}</div>
      )}
    </Pop>
  );

  return { sync, onKey, pop, open, close: () => setAt(null) };
}
