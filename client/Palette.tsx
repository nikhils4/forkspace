import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from './icons.tsx';

export interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon?: IconName;
  color?: string;
  keywords?: string;
  /** Only shown once you type (rarely needed, like a project's settings). */
  searchOnly?: boolean;
  run: () => void;
}

function score(q: string, label: string, text: string) {
  if (!q) return 1;
  q = q.toLowerCase();
  text = text.toLowerCase();
  label = label.toLowerCase();
  const at = label.indexOf(q);
  if (at >= 0) return 3000 - Math.min(at, 900) - Math.min(label.length / 50, 90);
  const i = text.indexOf(q);
  if (i >= 0) return 2000 - Math.min(i, 900) - Math.min(text.length / 50, 90);
  // All the words, in any order.
  const words = q.split(/\s+/);
  if (words.length > 1 && words.every((w) => text.includes(w))) return 1000;
  // The letters in order, in the name only: in a long path or message almost anything matches.
  const name = label.slice(0, 160);
  let j = 0;
  for (const ch of name) if (ch === q[j]) j++;
  return j === q.length ? 100 - name.length / 20 : -1;
}

export function Palette({ items, onClose, placeholder, label, icon }: { items: PaletteItem[]; onClose: () => void; placeholder?: string; label?: string; icon?: IconName }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const { shown, hidden } = useMemo(() => {
    const scored = items
      .map((it) => ({ it, s: score(q.trim(), it.label, `${it.label} ${it.hint ?? ''} ${it.keywords ?? ''}`) }))
      .filter((x) => x.s >= 0 && (!x.it.searchOnly || q.trim()));
    if (q.trim()) scored.sort((a, b) => b.s - a.s);
    // Without a query, keep groups in order and cap long ones (files).
    const out: PaletteItem[] = [];
    const per = new Map<string, number>();
    let hidden = 0;
    for (const { it } of scored) {
      const n = per.get(it.group) ?? 0;
      if (!q.trim() && n >= 6) continue;
      if (n >= 40) {
        hidden++;
        continue;
      }
      per.set(it.group, n + 1);
      out.push(it);
    }
    return { shown: out, hidden };
  }, [items, q]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = (it?: PaletteItem) => {
    if (!it) return;
    onClose();
    it.run();
  };

  let lastGroup = '';
  return (
    <div className="sheet-bg palette-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label={label ?? 'Command palette'}>
        <div className="palette-input">
          <Icon name={icon ?? 'spark'} size={16} />
          <input
            autoFocus
            value={q}
            placeholder={placeholder ?? 'Search projects, agents, files and actions…'}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, shown.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(shown[sel]);
              } else if (e.key === 'Escape') onClose();
            }}
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-list" ref={list}>
          {shown.length === 0 && <div className="faint pad">Nothing found</div>}
          {shown.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <div key={it.id}>
                {head && <div className="palette-group">{head}</div>}
                <button data-i={i} className={`palette-item ${i === sel ? 'on' : ''}`} onMouseMove={() => setSel(i)} onClick={() => run(it)}>
                  {it.color ? <span className="branch-swatch" style={{ ['--branch' as any]: it.color }} /> : <Icon name={it.icon ?? 'chevronRight'} size={15} />}
                  <span className="ellipsis">{it.label}</span>
                  {it.hint && <span className="palette-hint ellipsis">{it.hint}</span>}
                </button>
              </div>
            );
          })}
          {hidden > 0 && q.trim() && <div className="faint pad small">{hidden} more match. Type more to narrow it down.</div>}
        </div>
        <div className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>↵</kbd> open
          </span>
        </div>
      </div>
    </div>
  );
}
