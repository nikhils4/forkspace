import { useEffect, useMemo, useState } from 'react';
import { ACTIONS, BY_ID, GROUP_ORDER, comboOf, conflicts, display, getOverrides, keysOf, normalize, setOverrides, setRecording, useKeyTable, type Overrides } from './keys.ts';
import { request, toast, useStore } from './store.ts';
import { Sheet } from './ui.tsx';

// Every shortcut, from keys.ts. Press ? anywhere (outside a text box) to see it.
// Click a shortcut and press new keys to change it. Saved in keybindings.json, beside custom.css.

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function save(next: Overrides) {
  const before = getOverrides();
  setOverrides(next);
  request({ type: 'setKeybindings', map: next }).catch((e: Error) => (setOverrides(before), toast(`Couldn't save: ${e.message}`, 'error')));
}

function change(id: string, keys: string[] | null) {
  const next = { ...getOverrides() };
  const def = BY_ID.get(id)!.keys.map((k) => normalize(k)!);
  if (keys === null || same(keys, def)) delete next[id];
  else next[id] = keys;
  save(next);
}

export function KeySheet({ onClose }: { onClose: () => void }) {
  const over = useKeyTable();
  const { customCss, home } = useStore();
  const [q, setQ] = useState('');
  const [rec, setRec] = useState<string | null>(null);
  const path = customCss ? customCss.replace(/custom\.css$/, 'keybindings.json') : '~/.forkspace/keybindings.json';
  const file = home ? path.replace(home, '~') : path;

  // Waiting for keys: the next press is the new shortcut. Esc cancels, ⌫ turns it off.
  useEffect(() => {
    if (!rec) return;
    setRecording(true);
    const k = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return setRec(null);
      if (e.key === 'Backspace' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return change(rec, []), setRec(null);
      const c = comboOf(e);
      if (!c) return;
      change(rec, [c]);
      setRec(null);
    };
    const away = (e: MouseEvent) => !(e.target as HTMLElement).closest?.('.keys-edit.rec') && setRec(null);
    addEventListener('keydown', k, true);
    addEventListener('mousedown', away, true);
    return () => (setRecording(false), removeEventListener('keydown', k, true), removeEventListener('mousedown', away, true));
  }, [rec]);

  const clashes = useMemo(() => conflicts(over), [over]);
  const clashWith = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of clashes) for (const id of c.ids) m.set(id, [...(m.get(id) ?? []), ...c.ids.filter((x) => x !== id).map((x) => BY_ID.get(x)!.label)]);
    return m;
  }, [clashes]);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = ACTIONS.filter((a) => {
    const hay = `${a.label} ${a.group} ${keysOf(a.id).map((k) => `${k} ${display(k)}`).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const changed = Object.keys(over).length;

  return (
    <Sheet title="Keyboard shortcuts" onClose={rec ? () => {} : onClose}>
      <div className="keys">
        <input className="keys-find" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a shortcut" aria-label="Find a shortcut" autoFocus spellCheck={false} />
        {clashes.length > 0 && <p className="keys-warn">{clashes.length === 1 ? 'Two shortcuts use the same keys.' : `${clashes.length} keys are used twice.`} Only one of them runs. They're marked below.</p>}
        {GROUP_ORDER.map((g) => {
          const list = rows.filter((a) => a.group === g);
          if (!list.length) return null;
          return (
            <section key={g}>
              <h3>{g}</h3>
              {list.map((a) => {
                const keys = keysOf(a.id);
                const mine = a.id in over;
                const clash = clashWith.get(a.id);
                return (
                  <div key={a.id} className={`keys-row ${clash ? 'clash' : ''}`}>
                    <span className="keys-what">
                      {a.label}
                      {clash && <span className="keys-clash">Same keys as {clash.join(', ')}</span>}
                    </span>
                    <span className="keys-k">
                      {mine && rec !== a.id && (
                        <button className="link-btn keys-reset" onClick={() => change(a.id, null)}>
                          Reset
                        </button>
                      )}
                      {a.fixed ? (
                        keys.map((k) => <kbd key={k}>{display(k)}</kbd>)
                      ) : (
                        <button className={`keys-edit ${rec === a.id ? 'rec' : ''}`} onClick={() => setRec(rec === a.id ? null : a.id)} title={rec === a.id ? 'Esc cancels. ⌫ turns it off.' : 'Click, then press new keys'} aria-label={`Change: ${a.label}`}>
                          {rec === a.id ? <span className="keys-press">Press keys</span> : keys.length ? keys.map((k) => <kbd key={k}>{display(k)}</kbd>) : <span className="keys-off">Off</span>}
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
            </section>
          );
        })}
        {!rows.length && <p className="keys-none">No shortcut matches.</p>}
        <div className="keys-foot">
          <span>
            Click a shortcut to change it. Saved in <code>{file}</code>
          </span>
          {changed > 0 && (
            <button className="link-btn" onClick={() => save({})}>
              Reset all
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
