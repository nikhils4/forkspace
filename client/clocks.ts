import { useSyncExternalStore } from 'react';
import type { Clock, WeatherNow, WeatherPlace } from '../shared/types.ts';
import { setSkyAccent } from './look.ts';
import { inMacApp } from './native.ts';
import { skyNow } from './sky.ts';
import { playSound } from './sound.ts';

// Your timers, alarms and weather, as the server keeps them. The server rings them; a window only
// shows them, and in a browser plays the sound until you stop it (the Mac app chimes by itself).

type Snap = { clocks: Clock[]; weather: WeatherNow | null; place: WeatherPlace | null };
let snap: Snap = { clocks: [], weather: null, place: null };
const subs = new Set<() => void>();
const set = (p: Partial<Snap>) => {
  snap = { ...snap, ...p };
  subs.forEach((f) => f());
  paintSky();
  ringOn();
};
export const useClocks = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => snap,
  );

export const setClocks = (clocks: Clock[]) => set({ clocks });
export const setWeather = (weather: WeatherNow | null, place: WeatherPlace | null) => set({ weather, place });

/** Follow the sky: the accent from the sky right now. Checked every minute, so dusk comes on time. */
function paintSky() {
  if (typeof document === 'undefined') return;
  setSkyAccent(skyNow(snap.weather).accent);
}
if (typeof window !== 'undefined') setInterval(paintSky, 60_000);
paintSky();

/** In a browser, a rung clock sounds every few seconds for a minute, until you stop it. */
let ringing: number | undefined;
function ringOn() {
  const due = snap.clocks.some((c) => c.rang && Date.now() - c.rang < 60_000);
  if (!due || inMacApp) {
    clearInterval(ringing);
    ringing = undefined;
    return;
  }
  ringing ??= window.setInterval(() => {
    if (!snap.clocks.some((c) => c.rang && Date.now() - c.rang < 60_000)) ringOn();
    else playSound('needs');
  }, 4000);
}
export const heardRing = () => playSound('needs');
