// Timers and alarms. They live here, not in a window, so they ring with every window closed: the Mac
// app chimes and shows a banner, open windows show it ringing until you stop it. Forkspace has to be
// running and the Mac awake; one that came due meanwhile rings when it's back, if it was in the last hour.

import { nanoid } from 'nanoid';
import { MAX_CLOCKS, MAX_TIMER, ringText } from '../shared/clock.ts';
import type { Clock, ClientMsg } from '../shared/types.ts';
import { save, state } from './store.ts';

const DAY = 24 * 3600_000;
/** Rang but never stopped: put away after this long. A daily alarm just waits for its next day. */
const KEEP_RANG = 3600_000;
/** Came due while Forkspace was off: still worth ringing if it's this recent. */
const LATE_OK = 3600_000;

type Ring = (c: Clock, note: { title: string; body: string }) => void;
let tell: (list: Clock[]) => void = () => {};
let ring: Ring = () => {};
export const setClocksEmit = (list: (l: Clock[]) => void, rang: Ring) => ((tell = list), (ring = rang));

const all = () => (state.clocks ??= []);
const changed = () => {
  save();
  tell(all());
  plan();
};

/** A daily alarm's next day, keeping its time of day. */
const nextDay = (at: number, now: number) => {
  const d = new Date(at);
  while (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
};

let timer: NodeJS.Timeout | undefined;
/** Wake up for the next one due. Long waits are cut short, so a Mac that slept still rings on time. */
function plan() {
  clearTimeout(timer);
  const due = all().filter((c) => !c.rang && c.paused == null).map((c) => c.at);
  if (!due.length) return;
  timer = setTimeout(tick, Math.max(50, Math.min(Math.min(...due) - Date.now(), 30_000)));
  timer.unref?.();
}

export function tick(now = Date.now()) {
  let dirty = false;
  for (const c of [...all()]) {
    if (c.rang) {
      if (now - c.rang > KEEP_RANG) {
        if (c.daily) {
          c.rang = undefined;
          c.at = nextDay(c.at, now);
        } else state.clocks = all().filter((x) => x !== c);
        dirty = true;
      }
      continue;
    }
    if (c.paused != null || c.at > now) continue;
    dirty = true;
    if (now - c.at > LATE_OK) {
      // Missed by a long way (the Mac was off): don't ring hours late.
      if (c.daily) c.at = nextDay(c.at, now);
      else state.clocks = all().filter((x) => x !== c);
      continue;
    }
    c.rang = now;
    ring(c, ringText(c));
  }
  if (dirty) changed();
  else plan();
}

export function startClocks() {
  tick();
}

type Add = Extract<ClientMsg, { type: 'clockAdd' }>['clock'];
export function addClock(p: Add, now = Date.now()): Clock {
  if (all().length >= MAX_CLOCKS) throw new Error(`That's ${MAX_CLOCKS} timers and alarms already. Stop one first.`);
  const label = String(p?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  let c: Clock;
  if (p?.kind === 'timer') {
    const len = Math.round(Number(p.len) / 1000) * 1000;
    if (!Number.isFinite(len) || len < 1000 || len > MAX_TIMER) throw new Error('A timer runs from 1 second to 24 hours.');
    c = { id: nanoid(10), kind: 'timer', label, at: now + len, len };
  } else if (p?.kind === 'alarm') {
    const at = Math.round(Number(p.at));
    if (!Number.isFinite(at) || at <= now || at > now + 8 * DAY) throw new Error('Pick a time in the next week.');
    c = { id: nanoid(10), kind: 'alarm', label, at, daily: !!p.daily || undefined };
  } else throw new Error('A timer or an alarm.');
  all().push(c);
  changed();
  return c;
}

const find = (id: string) => {
  const c = all().find((x) => x.id === id);
  if (!c) throw new Error('That one is gone.');
  return c;
};

export function stopClock(id: string, remove = false, now = Date.now()) {
  const c = find(id);
  if (c.daily && c.rang && !remove) {
    c.rang = undefined;
    c.at = nextDay(c.at, now);
  } else state.clocks = all().filter((x) => x !== c);
  changed();
}

export function pauseClock(id: string, now = Date.now()): Clock {
  const c = find(id);
  if (c.kind !== 'timer' || c.rang) throw new Error('Only a running timer pauses.');
  if (c.paused == null) c.paused = Math.max(1000, c.at - now);
  else {
    c.at = now + c.paused;
    c.paused = undefined;
  }
  changed();
  return c;
}

export function snoozeClock(id: string, minutes: number, now = Date.now()): Clock {
  const c = find(id);
  const m = Math.round(Number(minutes));
  if (!Number.isFinite(m) || m < 1 || m > 120) throw new Error('Snooze for 1 to 120 minutes.');
  if (c.daily) {
    // The daily one keeps its time: the snooze is a one-off timer beside it.
    stopClock(id, false, now);
    return addClock({ kind: 'timer', len: m * 60_000, label: c.label || 'Snoozed alarm' }, now);
  }
  c.rang = undefined;
  c.paused = undefined;
  c.at = now + m * 60_000;
  if (c.kind === 'timer') c.len = m * 60_000;
  changed();
  return c;
}
