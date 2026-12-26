// Timers and alarms: the words they're set with, and how the server rings them. Run: npm run check:clocks
process.env.FORKSPACE_HOME ??= (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'fs-clocks-'));
const { parseClock, left, lenText } = await import('../shared/clock.ts');
const { state } = await import('../server/store.ts');
const { addClock, setClocksEmit, stopClock, pauseClock, snoozeClock, tick } = await import('../server/clocks.ts');
let bad = 0;
let n = 0;
const ok = (name: string, v: boolean) => (n++, console.log(`${v ? 'ok  ' : 'FAIL'} ${name}`), v || bad++);
const M = 60_000;
const now = new Date(2026, 11, 26, 14, 0, 0).getTime();
const p = (s: string) => parseClock(s, now) as any;

ok('10m tea is a 10 minute timer called tea', p('10m tea')?.kind === 'timer' && p('10m tea').len === 10 * M && p('10m tea').label === 'tea');
ok('1h30m is 90 minutes', p('1h30m')?.len === 90 * M);
ok('tea for 25 minutes', p('tea for 25 minutes')?.len === 25 * M && p('tea for 25 minutes').label === 'tea');
ok('a bare 5 is 5 minutes', p('5')?.len === 5 * M);
ok('90 sec', p('90 sec')?.len === 90_000);
ok('7:30 standup is the next 7:30, tomorrow morning', p('7:30 standup')?.kind === 'alarm' && new Date(p('7:30 standup').at).getDate() === 27 && p('7:30 standup').label === 'standup');
ok('6pm is today at 18:00', new Date(p('6pm call').at).getHours() === 18 && new Date(p('6pm call').at).getDate() === 26);
ok('12am is midnight', new Date(p('12am').at).getHours() === 0);
ok('6pm daily repeats', p('6pm daily')?.daily === true);
ok('19:30 every day repeats', p('19:30 every day')?.daily === true);
ok('plain words are not a time', parseClock('buy milk', now) === null);
ok('25:00 is not a time', parseClock('25:00', now) === null);
ok('13pm is not a time', parseClock('13pm', now) === null);
ok('left reads like a clock', left(65_000) === '1:05' && left(3_725_000) === '1:02:05');
ok('lenText in words', lenText(90 * M) === '1 h 30 min' && lenText(45_000) === '45 s');

// The server.
const rang: string[] = [];
setClocksEmit(() => {}, (c) => rang.push(c.id));
const t = addClock({ kind: 'timer', len: 10 * M, label: 'tea' }, now);
tick(now + 9 * M);
ok('a timer does not ring early', !rang.length);
tick(now + 10 * M);
ok('a timer rings when its time comes', rang[0] === t.id && !!state.clocks!.find((c) => c.id === t.id)?.rang);
tick(now + 10 * M + 1000);
ok('it rings once, not every tick', rang.length === 1);
stopClock(t.id, false, now + 11 * M);
ok('stopping a rung timer removes it', !state.clocks!.some((c) => c.id === t.id));

const a = addClock({ kind: 'alarm', at: now + 60 * M, daily: true, label: 'walk' }, now);
tick(now + 60 * M);
stopClock(a.id, false, now + 61 * M);
const a2 = state.clocks!.find((c) => c.id === a.id);
ok('a daily alarm waits for tomorrow once stopped', !!a2 && !a2.rang && a2.at === now + 60 * M + 24 * 60 * M);
stopClock(a.id, true, now + 62 * M);
ok('removing it ends it', !state.clocks!.some((c) => c.id === a.id));

const late = addClock({ kind: 'timer', len: 5 * M }, now);
rang.length = 0;
tick(now + 5 * M + 2 * 3600_000);
ok('one missed by hours (Mac off) does not ring late', !rang.length && !state.clocks!.some((c) => c.id === late.id));

const pz = addClock({ kind: 'timer', len: 10 * M }, now);
pauseClock(pz.id, now + 4 * M);
tick(now + 30 * M);
ok('a paused timer does not ring', !rang.length);
pauseClock(pz.id, now + 30 * M);
ok('carrying on keeps what was left', state.clocks!.find((c) => c.id === pz.id)!.at === now + 36 * M);
tick(now + 36 * M);
snoozeClock(pz.id, 5, now + 37 * M);
const sz = state.clocks!.find((c) => c.id === pz.id)!;
ok('snooze rings again in 5 minutes', !sz.rang && sz.at === now + 42 * M);

let threw = false;
try {
  addClock({ kind: 'alarm', at: now - 1000 } as any, now);
} catch {
  threw = true;
}
ok('an alarm in the past is refused', threw);

console.log(bad ? `\n${bad} failed` : `\nAll ${n} passed`);
process.exit(bad ? 1 : 0);
