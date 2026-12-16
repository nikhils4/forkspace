import type { Repeat, RepeatWhen, TurnNode } from './types.ts';

// When a repeating task runs next, and how that reads. Used by the server (which runs them) and the
// desktop; the phones get the words from the Mac, so every screen says the same thing.

/** The shortest gap. Each run is a real agent turn, so anything tighter is mostly cost. */
export const MIN_GAP = 15;
export const MAX_GAP = 7 * 24 * 60;

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A schedule from a client, checked. Throws in words the person can read. */
export function cleanWhen(w: any): RepeatWhen {
  if (w?.kind === 'every') {
    const minutes = Math.round(Number(w.minutes));
    if (!Number.isFinite(minutes) || minutes < MIN_GAP || minutes > MAX_GAP) throw new Error(`Pick a gap between ${MIN_GAP} minutes and 7 days.`);
    return { kind: 'every', minutes };
  }
  if (w?.kind === 'daily') {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(w.at ?? '').trim());
    if (!m) throw new Error('Pick a time, like 09:00.');
    const days = [...new Set((Array.isArray(w.days) ? w.days : [0, 1, 2, 3, 4, 5, 6]).map(Number))].filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6).sort();
    if (!days.length) throw new Error('Pick at least one day.');
    return { kind: 'daily', at: `${m[1].padStart(2, '0')}:${m[2]}`, days };
  }
  throw new Error('Say when it should run.');
}

/** The next time after `now`, on this computer's clock. A gap keeps its rhythm from `from`. */
export function nextRun(when: RepeatWhen, now = Date.now(), from = now): number {
  if (when.kind === 'every') {
    const gap = when.minutes * 60_000;
    return from + gap > now ? from + gap : now + gap - ((now - from) % gap);
  }
  const [h, m] = when.at.split(':').map(Number);
  for (let i = 0; i < 9; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    d.setHours(h, m, 0, 0);
    if (d.getTime() > now && when.days.includes(d.getDay())) return d.getTime();
  }
  return now + 86_400_000;
}

export const clock = (t: number | Date) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "Every day at 9:00 AM", "Weekdays at 9:00 AM", "Every 2 hours". */
export function whenText(when: RepeatWhen): string {
  if (when.kind === 'every') {
    const { minutes: n } = when;
    if (n % 1440 === 0) return n === 1440 ? 'Every 24 hours' : `Every ${n / 1440} days`;
    if (n % 60 === 0) return n === 60 ? 'Every hour' : `Every ${n / 60} hours`;
    return `Every ${n} minutes`;
  }
  const [h, m] = when.at.split(':').map(Number);
  const at = clock(new Date(2026, 0, 1, h, m));
  const key = when.days.join('');
  const days = key === '0123456' ? 'Every day' : key === '12345' ? 'Weekdays' : key === '06' ? 'Weekends' : when.days.map((d) => DAY[d]).join(', ');
  return `${days} at ${at}`;
}

/** "today at 9:00 AM", "tomorrow at 9:00 AM", "Fri at 9:00 AM". */
export function dayTime(t: number, now = Date.now()): string {
  const day = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const gap = Math.round((day(t) - day(now)) / 86_400_000);
  const d = gap === 0 ? 'today' : gap === 1 ? 'tomorrow' : gap === -1 ? 'yesterday' : Math.abs(gap) < 7 ? DAY[new Date(t).getDay()] : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${d} at ${clock(t)}`;
}

/** Where it stands, in a few words: the next run, or why it's off. */
export function standing(r: Repeat): string {
  if (!r.on) return r.offWhy ? `Off: ${r.offWhy}` : 'Off';
  if (r.last?.how === 'running') return 'Running now';
  return r.nextAt ? (r.nextAt <= Date.now() ? 'Next as soon as the chat is free' : `Next ${dayTime(r.nextAt)}`) : 'On';
}

/** A run you asked not to hear about (or one that failed the same way as the last). Typing to it while it works makes it yours again. */
export const isQuiet = (n: TurnNode) => !!n.repeat && (!!n.repeat.again || (!!n.repeat.quiet && n.status !== 'error' && !n.events.some((e) => e.t === 'you')));

/** An agent asking to set one up or stop one, in words: the name and what you'd be saying yes to. */
export function repeatAsk(tool: string, input: any): { name: string; what: string } | undefined {
  if (tool === 'mcp__forkspace__stop_repeat') return { name: 'Stop repeating', what: 'It stays under Repeats, switched off.' };
  if (tool !== 'mcp__forkspace__repeat_task') return undefined;
  let when = 'On a schedule';
  try {
    when = whenText(cleanWhen(input?.at ? { kind: 'daily', at: input.at, days: input.days?.length ? input.days : undefined } : { kind: 'every', minutes: input?.every_minutes }));
  } catch {}
  return { name: input?.id ? 'Change a repeating task' : 'Repeat on a schedule', what: `${when} · ${input?.notify ? 'notifies you when done' : 'quiet when done'}\n${String(input?.prompt ?? '')}` };
}
