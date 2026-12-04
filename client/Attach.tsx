import { useState } from 'react';
import type { Attachment } from '../shared/types.ts';
import { fileSize, uploadAttachment } from './Shots.tsx';
import { Icon } from './icons.tsx';
import { toast } from './store.ts';

// Files you add to a message box: picked with the clip button, pasted or dropped. Each one uploads
// straight away; sending waits until they're all up. Used by the main message box and by side
// questions, so both work the same way.

type Pending = { key: string; name: string; size: number; preview?: string; att?: Attachment };

export function useAttach() {
  const [atts, setAtts] = useState<Pending[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const uploading = atts.some((a) => !a.att);
  const ready = atts.flatMap((a) => (a.att ? [a.att] : []));

  const add = (files: File[]) => {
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
  const remove = (key: string) =>
    setAtts((l) => {
      const a = l.find((x) => x.key === key);
      if (a?.preview) URL.revokeObjectURL(a.preview);
      return l.filter((x) => x.key !== key);
    });
  const clear = () => {
    atts.forEach((a) => a.preview && URL.revokeObjectURL(a.preview));
    setAtts([]);
  };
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
  return { atts, ready, uploading, dragOver, add, remove, clear, pick, dropProps, onPaste };
}

export type Attach = ReturnType<typeof useAttach>;

/** The files waiting to be sent, each with a remove button (and a spinner while it uploads). */
export function AttachChips({ attach }: { attach: Attach }) {
  if (!attach.atts.length) return null;
  return (
    <div className="composer-atts">
      {attach.atts.map((a) => (
        <span key={a.key} className={`catt ${a.preview ? 'img' : ''} ${a.att ? '' : 'up'}`} title={`${a.name} · ${fileSize(a.size)}`}>
          {a.preview ? <img src={a.preview} alt="" /> : <Icon name="file" size={14} />}
          {!a.preview && (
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
