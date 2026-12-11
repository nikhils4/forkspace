import { useSyncExternalStore } from 'react';

// Terminal: selecting text copies it straight away (like iTerm). On by default; Settings → General.

const KEY = 'forkspace:term-copy';
let on = (() => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
})();
const subs = new Set<() => void>();
export const copyOnSelect = () => on;
export function setCopyOnSelect(v: boolean) {
  on = v;
  try {
    localStorage.setItem(KEY, v ? 'on' : 'off');
  } catch {}
  subs.forEach((f) => f());
}
export const useCopyOnSelect = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => on,
  );

/** Put text on the clipboard. Falls back to the old way where the clipboard API is blocked. */
export async function writeClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    const back = document.activeElement as HTMLElement | null;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    back?.focus();
    return ok;
  }
}
