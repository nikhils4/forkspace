import type { Clock } from './types.ts';

// Timers and alarms from one line of words: "10m tea", "1h30m", "7:30 standup", "6pm daily".
// The server keeps them and rings them; every screen reads them the same way from here.

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The longest timer: anything longer is an alarm. */
export const MAX_TIMER = DAY;
export const MAX_CLOCKS = 30;

export type ClockDraft = { kind: 'timer'; len: number; label: string } | { kind: 'alarm'; at: number; label: string; daily: boolean };

const UNIT: Record<string, number> = { s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000, m: MIN, min: MIN, mins: MIN, minute: MIN, minutes: MIN, h: HOUR, hr: HOUR, hrs: HOUR, hour: HOUR, hours: HOUR };

/** The next time the clock shows h:m, after now. */
export function nextAt(h: number, m: number, now = Date.now()): number {
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/^(for|in|at|to)\s+|\s+(for|in|at|to)$/gi, '').trim().slice(0, 60);

/** What a line asks for, or null when it isn't a time. */
export function parseClock(text: string, now = Date.now()): ClockDraft | null {
  let s = ` ${text.trim()} `;
  const daily = /\s(daily|every ?day|each day)\s/i.test(s);
  s = s.replace(/\s(daily|every ?day|each day)\s/gi, ' ');

  // A length: 10m, 1h30m, 90 sec, 1.5h, 25 minutes.
  const run = /(?:^|\s)(?:in\s+)?((?:\d+(?:\.\d+)?\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\s*)+)(?=\s)/i.exec(s);
  if (run && !/\d\s*(am|pm)/i.test(run[1])) {
    let len = 0;
    for (const p of run[1].matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)) len += Number(p[1]) * (UNIT[p[2].toLowerCase()] ?? 0);
    len = Math.round(len / 1000) * 1000;
    if (len >= 1000 && len <= MAX_TIMER && !daily) return { kind: 'timer', len, label: tidy(s.replace(run[0], ' ')) };
  }

  // A time of day: 7:30, 7:30pm, 19:30, 7pm, at 7 am.
  const t = /(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\s)/i.exec(s);
  if (t && (t[2] || t[3])) {
    let h = Number(t[1]);
    const m = Number(t[2] ?? 0);
    const ap = t[3]?.[0].toLowerCase();
    if (m > 59 || h > 23 || (ap && (h < 1 || h > 12))) return null;
    if (ap === 'p' && h < 12) h += 12;
    if (ap === 'a' && h === 12) h = 0;
    return { kind: 'alarm', at: nextAt(h, m, now), label: tidy(s.replace(t[0], ' ')), daily };
  }
  // A bare number is minutes: "5" or "5 tea".
  const n = /^\s(\d{1,3})(?=\s)/.exec(s);
  if (n && Number(n[1]) >= 1 && !daily) return { kind: 'timer', len: Number(n[1]) * MIN, label: tidy(s.slice(n[0].length)) };
  return null;
}

/** 4:05 or 1:02:09: what's left on a timer. */
export function left(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "10 min", "1 h 30 min", "45 s": a length in words. */
export function lenText(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return [h && `${h} h`, m && `${m} min`, r && !h && `${r} s`].filter(Boolean).join(' ') || '0 s';
}

/** 7:30 AM, or 07:30, as this computer shows times. */
export const timeText = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** What a clock says when it rings. */
export function ringText(c: Clock): { title: string; body: string } {
  if (c.kind === 'timer') return { title: c.label ? `${c.label} · timer` : 'Timer done', body: `${lenText(c.len ?? 0)} ${c.label ? 'are up' : 'timer is up'}.` };
  return { title: c.label ? `${c.label} · ${timeText(c.at)}` : `Alarm · ${timeText(c.at)}`, body: c.daily ? 'Rings again tomorrow.' : "It's time." };
}
