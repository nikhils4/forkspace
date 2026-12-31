import { useEffect, useState } from 'react';
import type { Attachment } from '../shared/types.ts';
import { fileSize, uploadAttachment, useShot } from './Shots.tsx';
import { Icon } from './icons.tsx';
import { toast } from './store.ts';

// Files you add to a message box: picked with the clip button, pasted or dropped. Each one uploads
// straight away; sending waits until they're all up. Used by the main message box and by side
// questions, so both work the same way.

/** The server takes no more than this in one message. */
const MAX_FILES = 20;

type Pending = { key: string; name: string; size: number; preview?: string; att?: Attachment };

// A box with a draft key keeps its files when it closes (another tab, another page): in memory
// while the app is open, and the uploaded ones on disk for a reload. Uploads still running when
// the box closes finish into the kept list.
const kept = new Map<string, Pending[]>();
const diskKey = (key: string) => `forkspace:atts:${key}`;
function keptList(key: string): Pending[] {
  if (!kept.has(key)) {
    let list: Pending[] = [];
    try {
      list = (JSON.parse(localStorage.getItem(diskKey(key)) ?? '[]') as Attachment[]).map((att) => ({ key: att.id, name: att.name, size: att.size, att }));
    } catch {}
    kept.set(key, list);
  }
  return kept.get(key)!;
}
const watchers = new Map<string, Set<(l: Pending[]) => void>>();
function keep(key: string, list: Pending[]) {
  kept.set(key, list);
  watchers.get(key)?.forEach((fn) => fn(list));
  const up = list.flatMap((a) => (a.att ? [a.att] : []));
  try {
    up.length ? localStorage.setItem(diskKey(key), JSON.stringify(up)) : localStorage.removeItem(diskKey(key));
  } catch {}
}

/** Moves a box's uploaded files to another box (a new agent moving to another project). Only as many
 * as fit there; the rest stay where they were. */
export function moveAttachments(from: string, to: string) {
  const there = keptList(to);
  const fresh = keptList(from).filter((a) => a.att && !there.some((x) => x.att?.id === a.att!.id));
  const moving = fresh.slice(0, Math.max(0, MAX_FILES - there.length));
  if (fresh.length > moving.length) toast(`At most ${MAX_FILES} files in one message. ${fresh.length - moving.length === 1 ? '1 stayed' : `${fresh.length - moving.length} stayed`} in the other box.`, 'error');
  if (!moving.length) return;
  keep(to, [...there, ...moving]);
  keep(from, keptList(from).filter((a) => !moving.includes(a) && !(a.att && there.some((x) => x.att?.id === a.att!.id))));
}

/** `key`: the box's draft key, so its files stay put while it's closed. Without one they go with the box. */
export function useAttach(key?: string) {
  const [own, setOwn] = useState<Pending[]>(() => (key ? keptList(key) : []));
  const atts = own;
  // The box reopened while an upload ran: show it finishing here too.
  useEffect(() => {
    if (!key) return;
    setOwn(keptList(key));
    const set = watchers.get(key) ?? new Set();
    watchers.set(key, set.add(setOwn));
    return () => void set.delete(setOwn);
  }, [key]);
  const setAtts = (fn: (l: Pending[]) => Pending[]) => {
    if (!key) return setOwn(fn);
    keep(key, fn(keptList(key)));
  };
  const [dragOver, setDragOver] = useState(false);
  const uploading = atts.some((a) => !a.att);
  const ready = atts.flatMap((a) => (a.att ? [a.att] : []));

  const add = (files: File[]) => {
    const room = Math.max(0, MAX_FILES - atts.length);
    if (files.length > room) toast(`At most ${MAX_FILES} files in one message. ${files.length - room === 1 ? '1 was' : `${files.length - room} were`} left out.`, 'error');
    for (const f of files.slice(0, room)) {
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
  const remove = (key: string) =>
    setAtts((l) => {
      const a = l.find((x) => x.key === key);
      if (a?.preview) URL.revokeObjectURL(a.preview);
      return l.filter((x) => x.key !== key);
    });
  const clear = () => {
    atts.forEach((a) => a.preview && URL.revokeObjectURL(a.preview));
    setAtts(() => []);
  };
  /** Take out the files that went with a message. Ones added while it was being sent stay. */
  const sent = (ids: string[]) =>
    setAtts((l) =>
      l.filter((a) => {
        const gone = !!a.att && ids.includes(a.att.id);
        if (gone && a.preview) URL.revokeObjectURL(a.preview);
        return !gone;
      }),
    );
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => add([...(input.files ?? [])]);
    input.click();
  };
  /** Spread on the box that takes dropped files. `onDropped` runs after a drop (to focus the text). */
  const dropProps = (onDropped?: () => void) => ({
    onDragOver: (e: React.DragEvent) => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragOver(false),
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      setDragOver(false);
      add([...e.dataTransfer.files]);
      onDropped?.();
    },
  });
  /** For the text box: pasted files become attachments, pasted text stays text. */
  const onPaste = (e: React.ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (!files.length) return;
    e.preventDefault();
    add(files);
  };
  return { atts, ready, uploading, dragOver, add, remove, clear, sent, pick, dropProps, onPaste };
}

export type Attach = ReturnType<typeof useAttach>;

/** The files waiting to be sent, each with a remove button (and a spinner while it uploads). */
export function AttachChips({ attach }: { attach: Attach }) {
  if (!attach.atts.length) return null;
  return (
    <div className="composer-atts">
      {attach.atts.map((a) => (
        <span key={a.key} className={`catt ${a.preview || a.att?.kind === 'image' ? 'img' : ''} ${a.att ? '' : 'up'}`} title={`${a.name} · ${fileSize(a.size)}`}>
          {a.preview ? <img src={a.preview} alt="" /> : a.att?.kind === 'image' ? <KeptImage id={a.att.id} /> : <Icon name="file" size={14} />}
          {!a.preview && a.att?.kind !== 'image' && (
            <span className="catt-text">
              <span className="ellipsis">{a.name}</span>
              <em>{fileSize(a.size)}</em>
            </span>
          )}
          {!a.att && <span className="spinner" />}
          <button type="button" onClick={() => attach.remove(a.key)} aria-label={`Remove ${a.name}`} title="Remove">
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
    </div>
  );
}

/** The paperclip button. */
export function AttachButton({ attach, size = 17 }: { attach: Attach; size?: number }) {
  return (
    <button type="button" className="attach-btn" onClick={attach.pick} onPointerDown={(e) => e.preventDefault()} aria-label="Attach images or files" title="Attach images or files (or paste / drop them here)">
      <Icon name="clip" size={size} />
    </button>
  );
}

/** An image kept from before a reload: the upload is there, the local preview isn't. */
function KeptImage({ id }: { id: string }) {
  const url = useShot(id);
  return url ? <img src={url} alt="" /> : null;
}
