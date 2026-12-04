import { useEffect, useState } from 'react';

/**
 * Every look Forkspace has. 'system' follows the Mac between light and dark.
 * 'terminal' is a dark look of its own: everything mono, phosphor green, square, like a shell.
 * The rest are colour themes from themes.css, each either light or dark underneath.
 */
export interface ThemeInfo {
  id: Exclude<Theme, 'system'>;
  label: string;
  note: string;
  dark: boolean;
  /** Page, panel, accent, text: drawn as the little preview in Settings. */
  swatch: [string, string, string, string];
}

export const THEMES: ThemeInfo[] = [
  { id: 'light', label: 'Light', note: 'Clean and bright', dark: false, swatch: ['#fbfbfa', '#ffffff', '#3d6fe0', '#17181b'] },
  { id: 'dark', label: 'Dark', note: 'Quiet graphite', dark: true, swatch: ['#0e0f11', '#17181b', '#6e9bff', '#f3f3f4'] },
  { id: 'midnight', label: 'Midnight', note: 'Deep blue, aurora glow', dark: true, swatch: ['#050916', '#0c1530', '#5ee6ff', '#e6edff'] },
  { id: 'neon', label: 'Neon', note: 'Synthwave pink and cyan', dark: true, swatch: ['#0d0518', '#1a0b2e', '#ff4fd8', '#f6e9ff'] },
  { id: 'dune', label: 'Dune', note: 'Warm dark, amber light', dark: true, swatch: ['#17110a', '#231a10', '#ffb347', '#f3e6d4'] },
  { id: 'paper', label: 'Paper', note: 'Cream paper, red ink', dark: false, swatch: ['#f3eee4', '#fbf8f1', '#d9482b', '#1f1b16'] },
  { id: 'glacier', label: 'Glacier', note: 'Cool blue and ice', dark: false, swatch: ['#e3edf8', '#f6faff', '#1f7ae0', '#0f1b2b'] },
  { id: 'terminal', label: 'Terminal', note: 'Green on black, all mono', dark: true, swatch: ['#030603', '#071007', '#39ff7a', '#b9f7b0'] },
];

export type Theme = 'system' | 'light' | 'dark' | 'terminal' | 'midnight' | 'neon' | 'dune' | 'paper' | 'glacier';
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

/** Apply before first paint (called from main.tsx) and whenever it changes. */
export function applyTheme(t: Theme = getTheme()) {
  const el = document.documentElement;
  if (t === 'system') delete el.dataset.theme;
  else el.dataset.theme = t;
  const dark = isDark(t);
  // For your own styles: which one is showing, whatever picked it.
  el.dataset.resolved = dark ? 'dark' : 'light';
  const bar = t === 'system' ? (dark ? '#0b0c10' : '#f6f6f8') : info(t)!.swatch[0];
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bar));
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
