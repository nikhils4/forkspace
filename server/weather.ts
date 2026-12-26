// The weather where you are, for the widget on Today and the sky tint. Off until you pick a place:
// nothing is looked up before that. Then only the place's coordinates go to Open-Meteo (free, no
// account, no key), at most every 10 minutes, and only while a window asks.

import type { WeatherNow, WeatherPlace } from '../shared/types.ts';
import { save, state } from './store.ts';

const FRESH = 10 * 60_000;
const GEO = process.env.FORKSPACE_WEATHER_GEO || 'https://geocoding-api.open-meteo.com/v1/search';
const API = process.env.FORKSPACE_WEATHER_API || 'https://api.open-meteo.com/v1/forecast';
/** Countries that read temperatures in Fahrenheit. */
const FAHRENHEIT = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'BS', 'BZ', 'KY', 'PW', 'LR', 'FM', 'MH']);

let tell: (now: WeatherNow | null, place: WeatherPlace | null) => void = () => {};
export const setWeatherEmit = (fn: typeof tell) => (tell = fn);

let last: WeatherNow | null = null;
let reading: Promise<WeatherNow | null> | null = null;

async function json(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Forkspace' } });
  if (!r.ok) throw new Error(`The weather service said ${r.status}.`);
  return r.json() as Promise<any>;
}

/** Places called this, for you to pick from. */
export async function findPlaces(q: string): Promise<WeatherPlace[]> {
  const name = String(q ?? '').trim().slice(0, 80);
  if (name.length < 2) return [];
  const d = await json(`${GEO}?name=${encodeURIComponent(name)}&count=6&language=en&format=json`);
  return (d.results ?? []).map((p: any) => ({
    name: [p.name, p.admin1 && p.admin1 !== p.name ? p.admin1 : null, p.country_code].filter(Boolean).join(', '),
    lat: Number(p.latitude),
    lon: Number(p.longitude),
    units: FAHRENHEIT.has(p.country_code) ? 'f' : 'c',
  }));
}

export function setPlace(p: WeatherPlace | null) {
  if (p) {
    const lat = Number(p.lat);
    const lon = Number(p.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('That place has no position.');
    state.weatherPlace = { name: String(p.name ?? '').slice(0, 80) || 'Here', lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, units: p.units === 'f' ? 'f' : 'c' };
  } else delete state.weatherPlace;
  last = null;
  save();
  if (!state.weatherPlace) return void tell(null, null);
  void getWeather().catch(() => {});
}

/** The weather now: read again when it's old. Null when weather is off. */
export async function getWeather(): Promise<WeatherNow | null> {
  const p = state.weatherPlace;
  if (!p) return null;
  if (last && last.place === p.name && last.units === p.units && Date.now() - last.at < FRESH) return last;
  reading ??= (async () => {
    try {
      const q = new URLSearchParams({
        latitude: String(p.lat),
        longitude: String(p.lon),
        current: 'temperature_2m,apparent_temperature,weather_code,is_day',
        daily: 'temperature_2m_max,temperature_2m_min,sunrise,sunset',
        timezone: 'auto',
        timeformat: 'unixtime',
        forecast_days: '1',
        temperature_unit: p.units === 'f' ? 'fahrenheit' : 'celsius',
      });
      const d = await json(`${API}?${q}`);
      const c = d.current ?? {};
      const day = d.daily ?? {};
      const now: WeatherNow = {
        place: p.name,
        units: p.units,
        temp: Math.round(Number(c.temperature_2m)),
        feels: Math.round(Number(c.apparent_temperature)),
        high: Math.round(Number(day.temperature_2m_max?.[0])),
        low: Math.round(Number(day.temperature_2m_min?.[0])),
        code: Number(c.weather_code) || 0,
        isDay: c.is_day === 1,
        sunrise: Number(day.sunrise?.[0]) * 1000 || 0,
        sunset: Number(day.sunset?.[0]) * 1000 || 0,
        at: Date.now(),
      };
      if (!Number.isFinite(now.temp)) throw new Error('The weather service sent nothing usable.');
      last = now;
      tell(now, p);
      return now;
    } finally {
      reading = null;
    }
  })();
  return reading;
}
