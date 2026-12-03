import { useEffect, useState } from 'react';

/** 'terminal' is a dark look of its own: everything mono, phosphor green, square, like a shell. */
export type Theme = 'system' | 'light' | 'dark' | 'terminal';
const KEY = 'forkspace:theme';

export function getTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' || t === 'terminal' ? t : 'system';
  } catch {
    return 'system';
  }
}

const listeners = new Set<(t: Theme) => void>();
try {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => getTheme() === 'system' && applyTheme('system'));
} catch {}

/** Apply before first paint (called from main.tsx) and whenever it changes. */
export function applyTheme(t: Theme = getTheme()) {
  const el = document.documentElement;
  if (t === 'system') delete el.dataset.theme;
  else el.dataset.theme = t;
  const dark = t === 'dark' || t === 'terminal' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  // For your own styles: which one is showing, whatever picked it.
  el.dataset.resolved = dark ? 'dark' : 'light';
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', t === 'terminal' ? '#030603' : dark ? '#0b0c10' : '#f6f6f8'));
}

export function setTheme(t: Theme) {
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

/** The theme actually showing right now (resolves 'system'). */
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
  return t === 'system' ? (sysDark ? 'dark' : 'light') : t === 'terminal' ? 'dark' : t;
}

/** Switch terminal mode on or off; off goes back to the theme you had before. */
export function toggleTerminal() {
  const t = getTheme();
  if (t === 'terminal') {
    let back: Theme = 'system';
    try {
      const b = localStorage.getItem(KEY + '-before');
      if (b === 'light' || b === 'dark') back = b;
    } catch {}
    setTheme(back);
  } else {
    try {
      localStorage.setItem(KEY + '-before', t);
    } catch {}
    setTheme('terminal');
  }
}
