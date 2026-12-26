import type { WeatherNow } from '../shared/types.ts';

// The sky right now: from the time of day, and the weather once you've picked a place. It colours the
// weather card, and with Follow the sky on, the accent everywhere.

export type Scene = 'sun' | 'moon' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm';
export type Sky = { key: string; label: string; scene: Scene; accent: string; top: string; bottom: string };

/** WMO weather codes, in plain words. */
export function sayCode(code: number): string {
  if (code === 0) return 'Clear';
  if (code === 1) return 'Mostly clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code === 66 || code === 67) return 'Freezing rain';
  if (code >= 61 && code <= 65) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Showers';
  if (code === 85 || code === 86) return 'Snow showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Clear';
}

const kindOf = (code: number): Scene | null =>
  code >= 95 ? 'storm' : (code >= 71 && code <= 77) || code === 85 || code === 86 ? 'snow' : code >= 51 && code <= 82 ? 'rain' : code === 45 || code === 48 ? 'fog' : code === 3 ? 'cloud' : null;

/** Dawn, day, dusk or night, by the sun where you are (or a usual day without a place). */
function partOfDay(now: number, w?: WeatherNow | null): 'dawn' | 'day' | 'dusk' | 'night' {
  const d = new Date(now);
  const at = (h: number, m = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
  // Today's sunrise and sunset, moved to today if the reading is from yesterday.
  const shift = (t: number | undefined, h: number) => {
    if (!t) return at(h, 30);
    const x = new Date(t);
    return at(x.getHours(), x.getMinutes());
  };
  const rise = shift(w?.sunrise, 6);
  const set = shift(w?.sunset, 18);
  const H = 3600_000;
  if (now >= rise - 0.75 * H && now < rise + 0.75 * H) return 'dawn';
  if (now >= set - 0.75 * H && now < set + 0.75 * H) return 'dusk';
  return now > rise && now < set ? 'day' : 'night';
}

const SKIES: Record<string, Omit<Sky, 'key' | 'label'>> = {
  dawn: { scene: 'sun', accent: '#e0775c', top: '#f4a582', bottom: '#7b6aa8' },
  day: { scene: 'sun', accent: '#3a8ad4', top: '#5fb0ee', bottom: '#2f72c2' },
  dusk: { scene: 'sun', accent: '#dd6a57', top: '#ee8a5c', bottom: '#5e4590' },
  night: { scene: 'moon', accent: '#7c84ea', top: '#2c3768', bottom: '#11162f' },
  cloud: { scene: 'cloud', accent: '#6e86a4', top: '#8fa3bb', bottom: '#56688a' },
  cloudNight: { scene: 'cloud', accent: '#7a86a8', top: '#3d4660', bottom: '#1c2134' },
  fog: { scene: 'fog', accent: '#86909f', top: '#a9b1bc', bottom: '#6e7785' },
  rain: { scene: 'rain', accent: '#3a9ab8', top: '#5b7c9a', bottom: '#2c4864' },
  snow: { scene: 'snow', accent: '#5f9bd0', top: '#a7bfd8', bottom: '#6788ae' },
  storm: { scene: 'storm', accent: '#8b6ef0', top: '#55488a', bottom: '#221d3d' },
};

export function skyNow(w?: WeatherNow | null, now = Date.now()): Sky {
  const part = partOfDay(now, w);
  const kind = w ? kindOf(w.code) : null;
  const key = kind === 'cloud' && part === 'night' ? 'cloudNight' : kind ?? part;
  const label = w ? sayCode(w.code) : part === 'dawn' ? 'Dawn' : part === 'dusk' ? 'Dusk' : part === 'day' ? 'Daytime' : 'Night';
  const s = SKIES[key];
  // A clear night still shows the moon, not the sun.
  const scene = !kind && part === 'night' ? 'moon' : s.scene;
  return { key, label, ...s, scene };
}
