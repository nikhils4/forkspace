import { useEffect, useState } from 'react';

/**
 * Every look Forkspace has. 'system' follows the Mac between your light and dark picks.
 * 'terminal' is a dark look of its own: everything mono, phosphor green, square, like a shell.
 * The rest are colour themes from themes.css, each either light or dark underneath.
 */
export interface ThemeInfo {
  id: Exclude<Theme, 'system'>;
  label: string;
  note: string;
  dark: boolean;
  /** core: the two defaults. dev: the classic editor palettes. mood: Forkspace's own. */
  group: 'core' | 'dev' | 'mood';
  /** For the preview cards: page, panel, raised, border, text, dim text, accent, added, removed,
   * then code: keyword, string, function, comment. */
  palette: string[];
  /** Page, panel, accent, text. */
  swatch: [string, string, string, string];
}

const LIST: Omit<ThemeInfo, 'swatch'>[] = [
  { id: 'light', label: 'Light', note: 'Clean and bright', dark: false, group: 'core', palette: ["#fbfbfa", "#fff", "#f1f1ef", "#e8e8e5", "#17181b", "#62656c", "#3d6fe0", "#17915a", "#e5484d", "#8b3fd9", "#18794e", "#2f5fd0", "#8a8fa3"] },
  { id: 'dark', label: 'Dark', note: 'Quiet graphite', dark: true, group: 'core', palette: ["#0a0a0c", "#17181b", "#202125", "#26282d", "#f3f3f4", "#8a8e96", "#6e9bff", "#3fb67f", "#ff6b6b", "#c792ea", "#a5d6a7", "#82aaff", "#676e95"] },
  { id: 'frost', label: 'Frost', note: 'Arctic slate, frosted blue', dark: true, group: 'dev', palette: ["#242933", "#2e3440", "#3b4252", "rgba(216,222,233, 0.12)", "#eceff4", "#a7b1c2", "#88c0d0", "#a3be8c", "#bf616a", "#81a1c1", "#a3be8c", "#88c0d0", "#616e88"] },
  { id: 'mocha', label: 'Mocha', note: 'Soft pastels on deep plum', dark: true, group: 'dev', palette: ["#181825", "#1e1e2e", "#262637", "rgba(205,214,244, 0.12)", "#cdd6f4", "#a6adc8", "#cba6f7", "#a6e3a1", "#f38ba8", "#cba6f7", "#a6e3a1", "#89b4fa", "#6c7086"] },
  { id: 'harbor', label: 'Harbor', note: 'Night city blues', dark: true, group: 'dev', palette: ["#16161e", "#1a1b26", "#222436", "rgba(169,177,214, 0.12)", "#c0caf5", "#9aa5ce", "#7aa2f7", "#9ece6a", "#f7768e", "#bb9af7", "#9ece6a", "#7aa2f7", "#565f89"] },
  { id: 'vamp', label: 'Vamp', note: 'Purple and pink, after dark', dark: true, group: 'dev', palette: ["#1e1f29", "#282a36", "#313442", "rgba(248,248,242, 0.12)", "#f8f8f2", "#b6b9cc", "#bd93f9", "#50fa7b", "#ff5555", "#ff79c6", "#f1fa8c", "#50fa7b", "#6272a4"] },
  { id: 'retro', label: 'Retro', note: 'Warm, groovy, easy on the eyes', dark: true, group: 'dev', palette: ["#1d2021", "#282828", "#32302f", "rgba(235,219,178, 0.12)", "#ebdbb2", "#bdae93", "#fabd2f", "#b8bb26", "#fb4934", "#fb4934", "#b8bb26", "#fabd2f", "#7c6f64"] },
  { id: 'ink', label: 'Ink', note: 'True black, high contrast', dark: true, group: 'dev', palette: ["#000000", "#0b0b0b", "#161616", "rgba(255,255,255, 0.18000000000000002)", "#ffffff", "#c8c8c8", "#4da3ff", "#3ddc84", "#ff5c5c", "#ff7ab6", "#7ee787", "#79c0ff", "#8b949e"] },
  { id: 'solar', label: 'Solar', note: 'Warm beige, calm accents', dark: false, group: 'dev', palette: ["#fdf6e3", "#fffbef", "#eee8d5", "rgba(88,110,117, 0.18000000000000002)", "#073642", "#586e75", "#268bd2", "#859900", "#dc322f", "#859900", "#2aa198", "#268bd2", "#93a1a1"] },
  { id: 'dawn', label: 'Dawn', note: 'Rosy morning light', dark: false, group: 'dev', palette: ["#faf4ed", "#fffaf3", "#f2e9e1", "rgba(87,82,121, 0.16)", "#575279", "#797593", "#d7827e", "#56949f", "#b4637a", "#286983", "#ea9d34", "#d7827e", "#9893a5"] },
  { id: 'midnight', label: 'Midnight', note: 'Deep blue, aurora glow', dark: true, group: 'mood', palette: ["#050916", "#0c1530", "#111c3b", "rgba(120, 160, 255, 0.12)", "#e6edff", "#94a3c7", "#5ee6ff", "#3ee0a1", "#ff6b8b", "#c3a6ff", "#7ee8c4", "#5ee6ff", "#52618a"] },
  { id: 'neon', label: 'Neon', note: 'Synthwave pink and cyan', dark: true, group: 'mood', palette: ["#0d0518", "#1a0b2e", "#22103a", "rgba(255, 79, 216, 0.15)", "#f6e9ff", "#b9a0d6", "#ff4fd8", "#29e7ff", "#ff5470", "#ff4fd8", "#29e7ff", "#c49bff", "#6c5590"] },
  { id: 'dune', label: 'Dune', note: 'Warm dark, amber light', dark: true, group: 'mood', palette: ["#17110a", "#231a10", "#2c2115", "rgba(255, 200, 140, 0.08)", "#f3e6d4", "#b8a48c", "#ffb347", "#9ccf6a", "#f0715a", "#f0822a", "#b5cf6a", "#f3c58a", "#6f5f4c"] },
  { id: 'paper', label: 'Paper', note: 'Cream paper, red ink', dark: false, group: 'mood', palette: ["#f3eee4", "#fbf8f1", "#f1ebdf", "rgba(60, 45, 25, 0.1)", "#1f1b16", "#5f564a", "#d9482b", "#3d8a4f", "#c2302a", "#a3344d", "#3d7a3a", "#2d5fa8", "#a2967f"] },
  { id: 'glacier', label: 'Glacier', note: 'Cool blue and ice', dark: false, group: 'mood', palette: ["#e3edf8", "#f6faff", "#edf3f9", "rgba(20, 50, 90, 0.09)", "#0f1b2b", "#4b5d75", "#1f7ae0", "#0f9d78", "#d6334a", "#7a3fd0", "#0f7a5c", "#1f6ad6", "#8a9ab0"] },
  { id: 'terminal', label: 'Terminal', note: 'Green on black, all mono', dark: true, group: 'mood', palette: ["#010401", "#030a03", "#061206", "rgba(57, 255, 122, 0.22)", "#9dfba6", "#5fd36a", "#39ff7a", "#39ff7a", "#ff5f56", "#39ff7a", "#ffd479", "#b9f7b0", "#3f8a3d"] },
];
export const THEMES: ThemeInfo[] = LIST.map((t) => ({ ...t, swatch: [t.palette[0], t.palette[1], t.palette[6], t.palette[4]] }));

export type Theme = 'system' | 'light' | 'dark' | 'frost' | 'mocha' | 'harbor' | 'vamp' | 'retro' | 'ink' | 'solar' | 'dawn' | 'midnight' | 'neon' | 'dune' | 'paper' | 'glacier' | 'terminal';
const KEY = 'forkspace:theme';
const info = (t: string) => THEMES.find((x) => x.id === t);

export function getTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t && info(t) ? (t as Theme) : 'system';
  } catch {
    return 'system';
  }
}

const listeners = new Set<(t: Theme) => void>();
try {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => getTheme() === 'system' && applyTheme('system'));
} catch {}

const isDark = (t: Theme) => (t === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : !!info(t)?.dark);

/** Which theme "Match my Mac" uses on each side. Light and Dark unless you pick others. */
export function getPair(): { light: Theme; dark: Theme } {
  const pick = (k: string, fallback: Theme, dark: boolean) => {
    try {
      const v = localStorage.getItem(k);
      return v && info(v)?.dark === dark ? (v as Theme) : fallback;
    } catch {
      return fallback;
    }
  };
  return { light: pick(KEY + '-light', 'light', false), dark: pick(KEY + '-dark', 'dark', true) };
}
export function setPair(side: 'light' | 'dark', t: Theme) {
  try {
    localStorage.setItem(`${KEY}-${side}`, t);
  } catch {}
  if (getTheme() === 'system') applyTheme('system');
  listeners.forEach((l) => l(getTheme()));
}

/** Apply before first paint (called from main.tsx) and whenever it changes. */
export function applyTheme(t: Theme = getTheme()) {
  const el = document.documentElement;
  const dark = isDark(t);
  // System: whichever of your two picks matches the Mac right now.
  const shown = t === 'system' ? getPair()[dark ? 'dark' : 'light'] : t;
  if (t === 'system' && (shown === 'light' || shown === 'dark')) delete el.dataset.theme;
  else el.dataset.theme = shown;
  // For your own styles: which one is showing, whatever picked it.
  el.dataset.resolved = dark ? 'dark' : 'light';
  const bar = info(shown)?.swatch[0] ?? (dark ? '#0b0c10' : '#f6f6f8');
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bar));
}

/** Show a theme for a moment (hovering a card in the theme studio); null puts yours back. */
export function previewTheme(t: Theme | null) {
  const el = document.documentElement;
  if (t === null) return applyTheme();
  el.dataset.theme = t === 'system' ? (getPair()[isDark('system') ? 'dark' : 'light'] as string) : t;
  el.dataset.resolved = isDark(t) ? 'dark' : 'light';
}

// ---- the code font ----

/** Monospace fonts worth offering. Only ones already on this computer are used; nothing downloads. */
export const MONO_FONTS = ['SF Mono', 'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'IBM Plex Mono', 'Source Code Pro', 'Menlo', 'Monaco'];
const MONO_KEY = 'forkspace:mono';
const FALLBACK = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

/** Is this font on the computer? Compares text widths against the generic fallbacks. */
export function fontInstalled(name: string) {
  try {
    const c = document.createElement('canvas').getContext('2d')!;
    const probe = 'mmmmmmmmmlli10OO@@';
    return ['monospace', 'serif', 'sans-serif'].some((base) => {
      c.font = `16px ${base}`;
      const a = c.measureText(probe).width;
      c.font = `16px '${name}', ${base}`;
      return c.measureText(probe).width !== a;
    });
  } catch {
    return false;
  }
}
export function getMono(): { font: string | null; ligatures: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(MONO_KEY) || '{}');
    return { font: typeof v.font === 'string' ? v.font : null, ligatures: v.ligatures !== false };
  } catch {
    return { font: null, ligatures: true };
  }
}
export function applyMono(m = getMono()) {
  const el = document.documentElement;
  if (m.font) el.style.setProperty('--mono', `'${m.font}', ${FALLBACK}`);
  else el.style.removeProperty('--mono');
  el.dataset.liga = m.ligatures ? 'on' : 'off';
  dispatchEvent(new CustomEvent('forkspace:mono', { detail: m }));
}
export function setMono(patch: Partial<{ font: string | null; ligatures: boolean }>) {
  const next = { ...getMono(), ...patch };
  try {
    localStorage.setItem(MONO_KEY, JSON.stringify(next));
  } catch {}
  applyMono(next);
}

export function setTheme(t: Theme) {
  const el = document.documentElement;
  // A short cross-fade between looks, unless you asked for less motion.
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!calm) {
    el.classList.add('theme-fade');
    setTimeout(() => el.classList.remove('theme-fade'), 450);
  }
  try {
    t === 'system' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, t);
  } catch {}
  applyTheme(t);
  listeners.forEach((l) => l(t));
}

export function useTheme() {
  const [t, set] = useState<Theme>(getTheme());
  useEffect(() => {
    listeners.add(set);
    return () => void listeners.delete(set);
  }, []);
  return t;
}

/** Light or dark underneath the theme showing right now (resolves 'system'). */
export function useResolvedTheme(): 'light' | 'dark' {
  const t = useTheme();
  const [sysDark, setSysDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => {
      setSysDark(mq.matches);
      if (getTheme() === 'system') applyTheme('system');
    };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return t === 'system' ? (sysDark ? 'dark' : 'light') : info(t)!.dark ? 'dark' : 'light';
}

/** Switch terminal mode on or off; off goes back to the theme you had before. */
export function toggleTerminal() {
  const t = getTheme();
  if (t === 'terminal') {
    let back: Theme = 'system';
    try {
      const b = localStorage.getItem(KEY + '-before');
      if (b && b !== 'terminal' && info(b)) back = b as Theme;
    } catch {}
    setTheme(back);
  } else {
    try {
      localStorage.setItem(KEY + '-before', t);
    } catch {}
    setTheme('terminal');
  }
}
