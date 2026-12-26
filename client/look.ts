import { useSyncExternalStore } from 'react';
import { ratio, type RGB } from './contrast.ts';

// How Forkspace looks on this screen: accent colour, font, size and spacing. Kept per browser.
// Deeper changes go in ~/.forkspace/custom.css, which loads after everything and reloads on save.

export type FontChoice = 'geist' | 'system' | 'mono';
export type Density = 'comfortable' | 'compact';
/** A living scene behind the sidebar. */
export type SceneChoice = 'off' | 'weather' | 'meadow' | 'space';
export type LookPrefs = { accent: string | null; font: FontChoice; size: number; density: Density; /** The accent follows the time of day and the weather. */ sky: boolean; scene: SceneChoice };

const KEY = 'forkspace:look';
const DEFAULTS: LookPrefs = { accent: null, font: 'geist', size: 1, density: 'comfortable', sky: false, scene: 'off' };

export const ACCENTS: { value: string | null; label: string }[] = [
  { value: null, label: 'Blue (default)' },
  { value: '#e8912a', label: 'Amber' },
  { value: '#3fb67f', label: 'Green' },
  { value: '#c26ad8', label: 'Violet' },
  { value: '#e0605a', label: 'Coral' },
  { value: '#3aa9c9', label: 'Teal' },
  { value: '#a1a1aa', label: 'Graphite' },
];
export const FONTS: { value: FontChoice; label: string; stack: string }[] = [
  { value: 'geist', label: 'Geist', stack: "'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
  { value: 'system', label: 'System', stack: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, sans-serif" },
  { value: 'mono', label: 'Mono everywhere', stack: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace" },
];
export const SIZES = [0.9, 1, 1.1, 1.2];

let prefs: LookPrefs = (() => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
})();
const subs = new Set<() => void>();

/** Text on a button of this colour: white or near-black, whichever reads better. */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#ffffff';
  const c: RGB = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) as RGB;
  return ratio(c, [255, 255, 255]) >= ratio(c, [10, 10, 12]) ? '#ffffff' : '#0a0a0c';
}

/** The sky's colour right now (sky.ts sets it), used as the accent while Follow the sky is on. */
let skyAccent: string | null = null;
export function setSkyAccent(hex: string | null) {
  if (hex === skyAccent) return;
  skyAccent = hex;
  if (prefs.sky) applyLook();
}

export function applyLook(p: LookPrefs = prefs) {
  const el = document.documentElement;
  const st = el.style;
  const accent = (p.sky && skyAccent) || p.accent;
  if (p.sky) el.dataset.sky = '';
  else delete el.dataset.sky;
  if (accent) {
    st.setProperty('--accent', accent);
    st.setProperty('--accent-2', `color-mix(in srgb, ${accent} 86%, #000)`);
    st.setProperty('--accent-soft', `color-mix(in srgb, ${accent} 13%, transparent)`);
    st.setProperty('--accent-ink', inkOn(accent));
    el.dataset.accent = 'own';
  } else {
    ['--accent', '--accent-2', '--accent-soft', '--accent-ink'].forEach((v) => st.removeProperty(v));
    delete el.dataset.accent;
  }
  const font = FONTS.find((f) => f.value === p.font) ?? FONTS[0];
  if (p.font === 'geist') st.removeProperty('--font');
  else st.setProperty('--font', font.stack);
  el.dataset.density = p.density;
  // Scales the whole app, like a browser's zoom, but only for Forkspace.
  st.setProperty('zoom', p.size === 1 ? '' : String(p.size));
}

export function setLook(patch: Partial<LookPrefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
  applyLook();
  subs.forEach((f) => f());
}
export const resetLook = () => setLook({ ...DEFAULTS });
export const useLook = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => prefs,
  );

/** Your custom.css, loaded last. Called again whenever the file is saved. */
export function loadCustomCss(at = Date.now()) {
  let link = document.getElementById('fs-custom-css') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.id = 'fs-custom-css';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  link.href = `/custom.css?v=${at}`;
}
