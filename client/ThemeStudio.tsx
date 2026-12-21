import { useEffect, useMemo, useState } from 'react';
import { Icon } from './icons.tsx';
import { motion } from './motion.tsx';
import { MONO_FONTS, THEMES, fontInstalled, getMono, getPair, previewTheme, setMono, setPair, setTheme, useResolvedTheme, useTheme, type Theme, type ThemeInfo } from './theme.ts';
import { Sheet } from './ui.tsx';

// The theme studio: every theme drawn as a little Forkspace, so you see the real thing before you
// pick. Hover a card and the whole app wears it; click to keep it. Also: which two themes "Match
// my Mac" switches between, and the font for code.

const GROUPS: [ThemeInfo['group'], string][] = [
  ['dev', 'Developer classics'],
  ['core', 'Forkspace'],
  ['mood', 'Moods'],
];

/** A tiny Forkspace in this theme's colours: left bar, tabs joined to the page, code, a diff. */
function Preview({ t }: { t: ThemeInfo }) {
  const [bg, panel, raised, border, text, dim, accent, add, del, kw, str, fn, cm] = t.palette;
  const sq = t.id === 'terminal';
  const mono = { fontFamily: 'var(--mono)' };
  return (
    <div className="ts-mini" style={{ background: bg, borderColor: border, borderRadius: sq ? 0 : undefined }}>
      <div className="ts-side">
        <i style={{ background: accent, width: '55%' }} />
        <i style={{ background: text, opacity: 0.55 }} />
        <i style={{ background: text, opacity: 0.3, width: '70%' }} />
        <i style={{ background: text, opacity: 0.3, width: '60%' }} />
      </div>
      <div className="ts-right">
        <div className="ts-tabs">
          <span className="ts-tab on" style={{ background: panel, borderColor: border }}>
            <b style={{ background: text }} />
          </span>
          <span className="ts-tab" style={{ background: raised }}>
            <b style={{ background: dim, opacity: 0.6 }} />
          </span>
        </div>
        <div className="ts-page" style={{ background: panel, borderColor: border, borderRadius: sq ? 0 : undefined }}>
          <code style={{ ...mono, color: text }}>
            <span style={{ color: kw }}>const</span> <span style={{ color: fn }}>ship</span> = <span style={{ color: str }}>'now'</span>
          </code>
          <code style={{ ...mono, color: cm }}>// all tests pass</code>
          <div className="ts-diff" style={mono}>
            <span style={{ color: add, background: `color-mix(in srgb, ${add} 14%, transparent)` }}>+ 42</span>
            <span style={{ color: del, background: `color-mix(in srgb, ${del} 14%, transparent)` }}>− 7</span>
            <span className="ts-btn" style={{ background: accent, borderRadius: sq ? 0 : undefined }} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function ThemeStudioBody() {
  const t = useTheme();
  const [pair, setPairState] = useState(getPair);
  const [mono, setMonoState] = useState(getMono);
  const fonts = useMemo(() => MONO_FONTS.map((f) => ({ f, ok: fontInstalled(f) })), []);
  const system = t === 'system';
  const side = useResolvedTheme();
  // Leaving the studio (or a card) puts your own theme back.
  useEffect(() => () => previewTheme(null), []);
  const pick = (id: Theme) => {
    if (system) {
      const side = THEMES.find((x) => x.id === id)!.dark ? 'dark' : 'light';
      setPair(side, id);
      setPairState(getPair());
    } else setTheme(id);
  };
  // One card is picked: the theme showing now. Under Match my Mac, the other side's pick only says so in words.
  const isOn = (id: string) => (system ? pair[side] === id : t === id);
  const otherSide = (id: string) => system && pair[side === 'dark' ? 'light' : 'dark'] === id;
  return (
    <div className="ts">
      <div className="ts-bar">
        <div className="ts-seg" role="radiogroup" aria-label="How the theme is chosen">
          <button role="radio" aria-checked={!system} className={!system ? 'on' : ''} onClick={() => system && setTheme(pair.dark)}>
            One theme
          </button>
          <button role="radio" aria-checked={system} className={system ? 'on' : ''} onClick={() => !system && setTheme('system')}>
            Match my Mac
          </button>
        </div>
        <span className="ts-hint">
          {system ? (
            <>
              Light: <b>{THEMES.find((x) => x.id === pair.light)?.label}</b> · Dark: <b>{THEMES.find((x) => x.id === pair.dark)?.label}</b>. Click a theme to use it on its side.
            </>
          ) : (
            'Hover to try one on the whole app. Click to keep it.'
          )}
        </span>
      </div>
      <div className="ts-groups" onMouseLeave={() => previewTheme(null)}>
        {GROUPS.map(([g, name]) => (
          <section key={g}>
            <h3>{name}</h3>
            <div className="ts-grid" role="radiogroup" aria-label={name}>
              {THEMES.filter((x) => x.group === g).map((x) => (
                <motion.button
                  key={x.id}
                  role="radio"
                  aria-checked={isOn(x.id)}
                  className={`ts-card ${isOn(x.id) ? 'on' : ''}`}
                  onMouseEnter={() => previewTheme(x.id)}
                  onFocus={() => previewTheme(x.id)}
                  onClick={() => pick(x.id)}
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.97 }}
                >
                  <Preview t={x} />
                  <span className="ts-name">
                    <b>{x.label}</b>
                    {isOn(x.id) && <Icon name="check" size={12} />}
                    {system && (isOn(x.id) || otherSide(x.id)) && <em>{isOn(x.id) ? `${side}, now` : `when your Mac is ${x.dark ? 'dark' : 'light'}`}</em>}
                  </span>
                  <span className="ts-note">{x.note}</span>
                </motion.button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <section className="ts-font">
        <h3>Code font</h3>
        <div className="ts-fonts">
          <button className={!mono.font ? 'on' : ''} onClick={() => (setMono({ font: null }), setMonoState(getMono()))}>
            <span>System</span>
          </button>
          {fonts.map(({ f, ok }) => (
            <button
              key={f}
              className={mono.font === f ? 'on' : ''}
              disabled={!ok}
              title={ok ? f : `${f} isn't installed on this computer`}
              style={{ fontFamily: `'${f}', monospace` }}
              onClick={() => (setMono({ font: f }), setMonoState(getMono()))}
            >
              <span>{f}</span>
              <small>{ok ? '=> != {}' : 'not installed'}</small>
            </button>
          ))}
        </div>
        <label className="ts-liga">
          <input type="checkbox" checked={mono.ligatures} onChange={(e) => (setMono({ ligatures: e.target.checked }), setMonoState(getMono()))} />
          Ligatures (=&gt; and != drawn as one symbol, in fonts that have them)
        </label>
      </section>
    </div>
  );
}

export function ThemeStudio({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Themes" onClose={onClose} wide>
      <ThemeStudioBody />
    </Sheet>
  );
}
