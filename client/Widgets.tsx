import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { left, lenText, parseClock, timeText } from '../shared/clock.ts';
import type { Clock, WeatherPlace } from '../shared/types.ts';
import { useClocks } from './clocks.ts';
import './widgets.css';
import { Icon } from './icons.tsx';
import { setLook, useLook } from './look.ts';
import { skyNow, type Scene } from './sky.ts';
import { request, toast } from './store.ts';
import { useTick } from './ui.tsx';

// The little things on Today: the time, the sky outside, and your timers and alarms. They sit above
// the agents and stay out of the way. Timers ring from the server, so a closed window still hears them.

const fail = (e: any) => toast(String(e?.message ?? e), 'error');
const stop = (c: Clock, remove = false) => request({ type: 'clockStop', id: c.id, remove }).catch(fail);
const snooze = (c: Clock, minutes = 5) => request({ type: 'clockSnooze', id: c.id, minutes }).catch(fail);
const pause = (c: Clock) => request({ type: 'clockPause', id: c.id }).catch(fail);

export function Widgets() {
  return (
    <div className="wg-row">
      <ClockCard />
      <WeatherCard />
      <TimerCard />
    </div>
  );
}

/** The time, big; the date; and how far through the daylight you are. */
function ClockCard() {
  useTick(1000);
  const { weather } = useClocks();
  const now = new Date();
  const [hm, ap] = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).split(' ');
  const date = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  // Daylight left, when we know the sun; otherwise how far through the day.
  const rise = weather?.sunrise && new Date(weather.sunrise).setFullYear(now.getFullYear(), now.getMonth(), now.getDate());
  const set = weather?.sunset && new Date(weather.sunset).setFullYear(now.getFullYear(), now.getMonth(), now.getDate());
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const t = now.getTime();
  const sun = rise && set && t > rise && t < set ? { p: (t - rise) / (set - rise), say: `Sunset ${timeText(set)}` } : rise && t < rise ? { p: 0, say: `Sunrise ${timeText(rise)}` } : set && t >= set ? { p: 1, say: `Sunrise ${timeText(rise ? rise + 864e5 : t)}` } : null;
  const p = sun ? sun.p : (t - dayStart) / 864e5;
  return (
    <section className="wg wg-clock" aria-label="Clock">
      <div className="wg-time">
        <b>{hm}</b>
        {ap && <span className="wg-ap">{ap}</span>}
        <span className="wg-sec">{String(now.getSeconds()).padStart(2, '0')}</span>
      </div>
      <div className="wg-date">{date}</div>
      <div className="wg-day" title={sun ? sun.say : `${Math.round(p * 100)}% of the day gone`}>
        <i style={{ width: `${Math.round(p * 1000) / 10}%` }} />
      </div>
      <div className="wg-foot">{sun?.say ?? `${Math.round(p * 100)}% of today gone`}</div>
    </section>
  );
}

const deg = (n: number) => `${n}°`;

/** The sky outside, drawn: sun, moon, cloud, rain or snow, in its own colours. */
function SkyArt({ scene }: { scene: Scene }) {
  const n = scene === 'snow' ? 14 : scene === 'rain' || scene === 'storm' ? 16 : 0;
  return (
    <div className={`wx-art sc-${scene}`} aria-hidden>
      {scene === 'sun' && <i className="wx-sun" />}
      {scene === 'moon' && (
        <>
          <i className="wx-moon" />
          {[...Array(7)].map((_, i) => (
            <i key={i} className="wx-star" style={{ left: `${(i * 37 + 11) % 92}%`, top: `${(i * 23 + 7) % 60}%`, animationDelay: `${(i * 0.7) % 3}s` }} />
          ))}
        </>
      )}
      {(scene === 'cloud' || scene === 'rain' || scene === 'storm' || scene === 'snow') && (
        <>
          <i className="wx-cloud c1" />
          <i className="wx-cloud c2" />
        </>
      )}
      {scene === 'fog' && [0, 1, 2].map((i) => <i key={i} className="wx-band" style={{ top: `${30 + i * 20}%`, animationDelay: `${i * -4}s` }} />)}
      {[...Array(n)].map((_, i) => (
        <i key={i} className={scene === 'snow' ? 'wx-flake' : 'wx-drop'} style={{ left: `${(i * 61 + 5) % 100}%`, animationDelay: `${((i * 37) % 100) / (scene === 'snow' ? 25 : 80)}s` }} />
      ))}
      {scene === 'storm' && <i className="wx-flash" />}
    </div>
  );
}

function WeatherCard() {
  useTick(60_000);
  const { weather, place } = useClocks();
  const look = useLook();
  const [editing, setEditing] = useState(false);
  // Read again every 15 minutes while Today is open; the server keeps it for 10, so this is cheap.
  useEffect(() => {
    if (!place) return;
    const id = setInterval(() => void request({ type: 'weatherGet' }).catch(() => {}), 15 * 60_000);
    return () => clearInterval(id);
  }, [place?.name]);
  const sky = skyNow(weather);
  const style = { '--wx-top': sky.top, '--wx-bottom': sky.bottom } as CSSProperties;

  if (!place || editing)
    return (
      <section className="wg wg-wx" style={style} aria-label="Weather">
        <SkyArt scene={sky.scene} />
        <PlacePicker onDone={() => setEditing(false)} canCancel={!!place} />
      </section>
    );
  return (
    <section className="wg wg-wx" style={style} aria-label={`Weather in ${place.name}`}>
      <SkyArt scene={sky.scene} />
      <div className="wx-top">
        <button className="wx-place" onClick={() => setEditing(true)} title="Change the place">
          {place.name.split(',')[0]}
        </button>
        <button
          className={`wx-tint ${look.sky ? 'on' : ''}`}
          onClick={() => setLook({ sky: !look.sky })}
          title={look.sky ? 'Forkspace follows the sky. Click to stop.' : 'Let Forkspace’s accent follow the sky'}
          aria-pressed={look.sky}
        >
          <Icon name="sun" size={12} />
          {look.sky ? 'Following' : 'Follow'}
        </button>
      </div>
      {weather ? (
        <>
          <div className="wx-temp">{deg(weather.temp)}</div>
          <div className="wx-say">{sky.label}</div>
          <div className="wx-foot">
            <span>
              H {deg(weather.high)} · L {deg(weather.low)}
            </span>
            {Math.abs(weather.feels - weather.temp) >= 3 && <span>Feels {deg(weather.feels)}</span>}
            <button className="wx-unit" title="Switch °C and °F" onClick={() => request({ type: 'weatherSet', place: { ...place, units: place.units === 'c' ? 'f' : 'c' } }).catch(fail)}>
              °{place.units.toUpperCase()}
            </button>
          </div>
        </>
      ) : (
        <div className="wx-say">Reading the weather…</div>
      )}
    </section>
  );
}

/** Pick where the weather is for. Only that place's position is ever sent anywhere. */
function PlacePicker({ onDone, canCancel }: { onDone: () => void; canCancel: boolean }) {
  const { place } = useClocks();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<WeatherPlace[] | null>(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    if (q.trim().length < 2) return;
    setBusy(true);
    try {
      setFound(await request<WeatherPlace[]>({ type: 'weatherFind', q }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const pick = (p: WeatherPlace | null) => request({ type: 'weatherSet', place: p }).then(onDone, fail);
  return (
    <div className="wx-pick">
      <div className="wx-say">{found ? (found.length ? 'Which one?' : 'Nothing by that name') : 'The sky where you are'}</div>
      {found?.length ? (
        <div className="wx-found">
          {found.map((p) => (
            <button key={`${p.lat},${p.lon}`} onClick={() => pick(p)}>
              {p.name}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="wx-q"
          onSubmit={(e) => {
            e.preventDefault();
            void look();
          }}
        >
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Your city" aria-label="Your city" autoFocus={canCancel} />
          <button type="submit" disabled={busy || q.trim().length < 2} aria-label="Find">
            <Icon name={busy ? 'refresh' : 'search'} size={13} />
          </button>
        </form>
      )}
      <div className="wx-foot">
        {found && <button onClick={() => setFound(null)}>Back</button>}
        {canCancel && <button onClick={onDone}>Cancel</button>}
        {place && <button onClick={() => pick(null)}>Turn weather off</button>}
        {!found && !place && <span>From Open-Meteo. Only your city goes there.</span>}
      </div>
    </div>
  );
}

const QUICK = [5, 15, 25];

/** Timers and alarms: say it in a few words, or tap a length. */
function TimerCard() {
  useTick(1000);
  const { clocks } = useClocks();
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const draft = text.trim() ? parseClock(text) : null;
  const add = (d = draft) => {
    if (!d) return;
    const clock = d.kind === 'timer' ? { kind: 'timer' as const, len: d.len, label: d.label } : { kind: 'alarm' as const, at: d.at, label: d.label, daily: d.daily };
    void request({ type: 'clockAdd', clock }).then(() => setText(''), fail);
  };
  const list = [...clocks].sort((a, b) => (a.rang ? 0 : 1) - (b.rang ? 0 : 1) || (a.paused != null ? 1 : 0) - (b.paused != null ? 1 : 0) || a.at - b.at);
  return (
    <section className="wg wg-timer" aria-label="Timers and alarms">
      <form
        className="tm-q"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Icon name="clock" size={14} />
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="10m tea · 7:30 standup" aria-label="Set a timer or alarm" />
        {text.trim() && <span className={`tm-hint ${draft ? '' : 'no'}`}>{draft ? (draft.kind === 'timer' ? lenText(draft.len) : `${draft.daily ? 'Daily ' : ''}${timeText(draft.at)}`) : 'Say a time'}</span>}
      </form>
      {list.length ? (
        <div className="tm-list">
          {list.slice(0, 2).map((c) => (
            <ClockRow key={c.id} c={c} />
          ))}
          {list.length > 2 && <div className="tm-more">{list.length - 2} more: {list.slice(2).map((c) => c.label || (c.kind === 'timer' ? left(c.paused ?? c.at - Date.now()) : timeText(c.at))).join(', ')}</div>}
        </div>
      ) : (
        <div className="tm-quick">
          {QUICK.map((m) => (
            <button key={m} onClick={() => add({ kind: 'timer', len: m * 60_000, label: '' })}>
              {m} min
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function ClockRow({ c }: { c: Clock }) {
  const now = Date.now();
  const rest = c.paused ?? Math.max(0, c.at - now);
  const p = c.kind === 'timer' && c.len ? 1 - rest / c.len : null;
  const R = 9;
  const L = 2 * Math.PI * R;
  return (
    <div className={`tm-row ${c.rang ? 'rang' : ''} ${c.paused != null ? 'paused' : ''}`}>
      <span className="tm-ring" aria-hidden>
        <svg viewBox="0 0 24 24" width="22" height="22">
          <circle cx="12" cy="12" r={R} className="bg" />
          {p != null ? <circle cx="12" cy="12" r={R} className="fg" strokeDasharray={L} strokeDashoffset={L * (c.rang ? 0 : 1 - p)} /> : <circle cx="12" cy="12" r={3} className="dot" />}
        </svg>
      </span>
      <span className="tm-w">
        <b>{c.rang ? (c.kind === 'timer' ? 'Done' : timeText(c.at)) : c.kind === 'timer' ? left(rest) : timeText(c.at)}</b>
        <span className="ellipsis">{c.label || (c.kind === 'timer' ? lenText(c.len ?? 0) : c.daily ? 'Every day' : 'Alarm')}</span>
      </span>
      {c.rang ? (
        <>
          <button className="tm-btn" onClick={() => snooze(c)} title="Ring again in 5 minutes">
            +5
          </button>
          <button className="tm-btn p" onClick={() => stop(c)}>
            Stop
          </button>
        </>
      ) : (
        <>
          {c.kind === 'timer' && (
            <button className="tm-btn ic" onClick={() => pause(c)} title={c.paused != null ? 'Carry on' : 'Pause'} aria-label={c.paused != null ? 'Carry on' : 'Pause'}>
              <Icon name={c.paused != null ? 'play' : 'pause'} size={12} />
            </button>
          )}
          <button className="tm-btn ic" onClick={() => stop(c, true)} title={c.kind === 'timer' ? 'Cancel' : 'Remove'} aria-label="Remove">
            <Icon name="x" size={12} />
          </button>
        </>
      )}
    </div>
  );
}

/** What just rang, in the corner by the status bar's timer. Several fold into one line. */
export function RingBar() {
  useTick(1000);
  const { clocks } = useClocks();
  // A minute in the corner, then it folds into the status bar's orange chip, out of the way of your work.
  const rang = clocks.filter((c) => c.rang && Date.now() - c.rang < 60_000).sort((a, b) => (b.rang ?? 0) - (a.rang ?? 0));
  if (!rang.length) return null;
  const c = rang[0];
  const name = (x: Clock) => x.label || (x.kind === 'timer' ? `${lenText(x.len ?? 0)} timer` : 'Alarm');
  return (
    <div className="ringbar" role="alert">
      <div className="ring-one">
        <span className="ring-bell">
          <Icon name="bell" size={14} />
        </span>
        <b className="ellipsis" title={rang.map(name).join(', ')}>
          {rang.length > 1 ? `${name(c)} and ${rang.length - 1} more` : name(c)}
        </b>
        <span className="ring-at">{c.kind === 'timer' ? 'done' : timeText(c.at)}</span>
        {rang.length === 1 && <button onClick={() => snooze(c)}>+5 min</button>}
        <button className="p" onClick={() => rang.forEach((x) => void stop(x))}>
          {rang.length > 1 ? 'Stop all' : 'Stop'}
        </button>
      </div>
    </div>
  );
}

/** The sky as a glyph the size of a letter, for the status bar. */
function SkyGlyph({ scene }: { scene: Scene }) {
  const cloud = <path d="M4.5 10.5h6.2a2.3 2.3 0 0 0 .2-4.6 3.3 3.3 0 0 0-6.3.9 1.9 1.9 0 0 0-.1 3.7z" />;
  return (
    <svg className="dk-glyph" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {scene === 'sun' && (
        <>
          <circle cx="8" cy="8" r="2.8" />
          <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1" />
        </>
      )}
      {scene === 'moon' && <path d="M12.6 9.6A5 5 0 1 1 6.4 3.4a4 4 0 0 0 6.2 6.2z" />}
      {scene === 'cloud' && cloud}
      {scene === 'fog' && <path d="M2.5 6h11M3.5 9h9M2.5 12h11" />}
      {scene === 'rain' && (
        <>
          {cloud}
          <path d="M6 12.5l-.6 1.6M9 12.5l-.6 1.6M12 12.5l-.6 1.6" />
        </>
      )}
      {scene === 'snow' && (
        <>
          {cloud}
          <path d="M5.5 13.4h.01M8.5 14h.01M11.5 13.4h.01" strokeWidth="2" />
        </>
      )}
      {scene === 'storm' && (
        <>
          {cloud}
          <path d="M8.6 11.2l-1.4 2h2l-1.2 2" />
        </>
      )}
    </svg>
  );
}

/** One thing in the status bar that grows into its card: on hover, or held open with a click. */
function DockItem({ id, label, title, children, className = '' }: { id: string; label: React.ReactNode; title: string; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState<'hover' | 'pinned' | null>(null);
  const [at, setAt] = useState<{ right: number; bottom: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const shut = useRef<number | undefined>(undefined);
  const place = () => {
    const r = btn.current!.getBoundingClientRect();
    setAt({ right: Math.max(8, innerWidth - r.right - 8), bottom: innerHeight - r.top + 6 });
  };
  const show = () => {
    clearTimeout(shut.current);
    if (open) return;
    place();
    setOpen('hover');
  };
  const leave = () => {
    clearTimeout(shut.current);
    if (open === 'hover') shut.current = window.setTimeout(() => setOpen(null), 220);
  };
  useEffect(() => {
    if (open !== 'pinned') return;
    const away = (e: PointerEvent) => !pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setOpen(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', esc);
    return () => (removeEventListener('pointerdown', away, true), removeEventListener('keydown', esc));
  }, [open]);
  // Typing in the card holds it open, so moving the pointer away doesn't lose what you wrote.
  const hold = () => open === 'hover' && setOpen('pinned');
  return (
    <>
      <button
        ref={btn}
        className={`dock-btn dk-item ${open ? 'on' : ''} ${className}`}
        onMouseEnter={show}
        onMouseLeave={leave}
        onClick={() => (place(), setOpen(open === 'pinned' ? null : 'pinned'))}
        title={open ? undefined : title}
        aria-label={title}
        aria-expanded={!!open}
        data-dk={id}
      >
        {label}
      </button>
      {open &&
        at &&
        createPortal(
          <div ref={pop} className="dk-pop" style={{ right: at.right, bottom: at.bottom }} onMouseEnter={show} onMouseLeave={leave} onFocusCapture={hold} onPointerDown={hold}>
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

/** The widgets, small, in the status bar: always there, a hover away from their cards. */
export function DockWidgets() {
  useTick(1000);
  const { clocks, weather, place } = useClocks();
  const sky = skyNow(weather);
  const now = Date.now();
  const rang = clocks.filter((c) => c.rang);
  const next = clocks.filter((c) => !c.rang && c.paused == null).sort((a, b) => a.at - b.at)[0];
  const paused = clocks.filter((c) => c.paused != null).length;
  const timerLabel = rang.length ? (
    <>
      <Icon name="bell" size={12} />
      <b>{rang.length === 1 ? rang[0].label || 'Done' : `${rang.length} rang`}</b>
    </>
  ) : next ? (
    <>
      <Icon name="clock" size={12} />
      <b className="dk-num">{next.kind === 'timer' ? left(next.at - now) : timeText(next.at)}</b>
      {next.label && <span className="dk-sub ellipsis">{next.label}</span>}
      {clocks.length > 1 && <span className="dk-sub">+{clocks.length - 1}</span>}
    </>
  ) : (
    <>
      <Icon name="clock" size={12} />
      {paused > 0 && <span className="dk-sub">{paused} paused</span>}
    </>
  );
  const nextTitle = next ? `${next.label || (next.kind === 'timer' ? 'Timer' : 'Alarm')}: ${next.kind === 'timer' ? `${left(next.at - now)} left` : timeText(next.at)}` : 'Set a timer or alarm';
  return (
    <>
      <DockItem id="timer" className={rang.length ? 'rang' : ''} label={timerLabel} title={nextTitle}>
        <TimerCard />
      </DockItem>
      <DockItem
        id="weather"
        label={
          <>
            <SkyGlyph scene={sky.scene} />
            {weather && place && <b className="dk-num">{deg(weather.temp)}</b>}
          </>
        }
        title={weather && place ? `${place.name.split(',')[0]}: ${deg(weather.temp)}, ${sky.label.toLowerCase()}` : 'Weather: add your city'}
      >
        <WeatherCard />
      </DockItem>
      <DockItem id="clock" label={<b className="dk-num">{timeText(now)}</b>} title={new Date(now).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}>
        <ClockCard />
      </DockItem>
    </>
  );
}
