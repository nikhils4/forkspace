import { useEffect, useRef } from 'react';
import { useClocks } from './clocks.ts';
import { useLook, type SceneChoice } from './look.ts';
import { skyNow, type Sky } from './sky.ts';

// A living scene behind the sidebar, in big pixels. Weather: the real weather where you are, so snow
// falls and piles up along the bottom, and rain runs down. Meadow: hills that turn with the real sun,
// with the weather on top. Space: a planet lit from where the sun is right now. Quiet on purpose: faint
// behind the words, 30 frames a second at most, stopped while the window is hidden, and still when
// you ask for less motion.

const PX = 3;
const FPS = 30;

type Part = { x: number; y: number; v: number; s: number; p: number };
type World = { w: number; h: number; drops: Part[]; flakes: Part[]; stars: Part[]; clouds: Part[]; pile: Float32Array; splash: Part[]; fx: Part[]; flash: number; comet: Part | null; seeded?: boolean };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const H = 3600_000;

/** Where the sun is: 0 at sunrise to 1 at sunset by day; the same across the night. */
function sunAt(now: number, sky: { sunrise?: number; sunset?: number }) {
  const d = new Date(now);
  const at = (t: number | undefined, h: number) => {
    const x = t ? new Date(t) : null;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), x ? x.getHours() : h, x ? x.getMinutes() : 30).getTime();
  };
  const rise = at(sky.sunrise, 6);
  const set = at(sky.sunset, 18);
  if (now >= rise && now <= set) return { day: true, f: (now - rise) / (set - rise) };
  const nightStart = now > set ? set : set - 24 * H;
  const nightEnd = now > set ? rise + 24 * H : rise;
  return { day: false, f: (now - nightStart) / (nightEnd - nightStart) };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const rgba = (c: string, a: number) => `rgba(${hex(c).join(',')},${a})`;

function isDark() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  const probe = document.createElement('span');
  probe.style.color = bg;
  document.body.appendChild(probe);
  const n = getComputedStyle(probe).color.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
  probe.remove();
  return (n[0] * 0.299 + n[1] * 0.587 + n[2] * 0.114) / 255 < 0.5;
}

function makeWorld(w: number, h: number, old?: World): World {
  return {
    w,
    h,
    drops: Array.from({ length: Math.round((w * h) / 330) }, () => ({ x: rnd(0, w), y: rnd(-h, h), v: rnd(4.5, 6.5), s: rnd(2, 4), p: 0 })),
    flakes: Array.from({ length: Math.round((w * h) / 420) }, () => ({ x: rnd(0, w), y: rnd(-h, h), v: rnd(0.25, 0.6), s: Math.random() < 0.25 ? 2 : 1, p: rnd(0, 6.28) })),
    stars: Array.from({ length: Math.round((w * h) / 260) }, () => ({ x: rnd(0, w), y: rnd(0, h), v: Math.random() < 0.3 ? 0.05 : 0.02, s: Math.random() < 0.12 ? 2 : 1, p: rnd(0, 6.28) })),
    // Clouds at every height down the top half, near ones bigger and quicker.
    clouds: Array.from({ length: 9 }, (_, i) => {
      const near = i / 8;
      return { x: ((i * 0.618 + 0.1) % 1) * (w + 24) - 12, y: Math.round(4 + i * Math.min(9, h * 0.05) + rnd(-2, 2)), v: lerp(0.04, 0.14, near), s: Math.round(lerp(3, 6, near) + rnd(0, 1.5)), p: rnd(0, 1) };
    }),
    pile: old && old.w === w ? old.pile : new Float32Array(w),
    splash: [],
    fx: Array.from({ length: 9 }, () => ({ x: rnd(0, w), y: rnd(h * 0.7, h - 8), v: rnd(0.1, 0.3), s: 1, p: rnd(0, 6.28) })),
    flash: 0,
    comet: null,
  };
}

/** A filled pixel circle. */
function disc(g: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  for (let y = -r; y <= r; y++) {
    const half = Math.floor(Math.sqrt(r * r - y * y));
    g.fillRect(Math.round(cx - half), Math.round(cy + y), half * 2 + 1, 1);
  }
}

const HILLS = {
  dawn: ['#9cc28a', '#6f9e68', '#4f7f52'],
  day: ['#8fcf7e', '#5fae62', '#3f8a4a'],
  dusk: ['#a3a06a', '#7c7f52', '#59613f'],
  night: ['#3a5a4c', '#2a4639', '#1d3329'],
} as const;

type Look = { scene: SceneChoice; sky: Sky; sunrise?: number; sunset?: number; dark: boolean };

function draw(g: CanvasRenderingContext2D, wd: World, L: Look, t: number, now: number, still: boolean) {
  const { w, h } = wd;
  g.clearRect(0, 0, w, h);
  const sun = sunAt(now, L);
  const part = sun.day ? (sun.f < 0.08 ? 'dawn' : sun.f > 0.92 ? 'dusk' : 'day') : 'night';
  const fall = L.sky.scene === 'rain' || L.sky.scene === 'storm' ? 'rain' : L.sky.scene === 'snow' ? 'snow' : null;
  // How strong the scene is over the sidebar: enough to feel, never enough to fight the words.
  const A = L.dark ? 0.5 : 0.45;

  // ---- the ground: meadow hills, or a planet ----
  const ground = L.scene === 'meadow' ? Math.min(64, Math.round(h * 0.2)) : 0;
  // Where the ground is in each column: the hilltops, or the bottom. Rain and snow land on it.
  const top = new Int16Array(w).fill(h);
  if (L.scene === 'meadow') {
    // The sky low down, warming at dawn and dusk.
    const tint = part === 'night' ? '#1b2550' : part === 'day' ? L.sky.top : '#f08a5d';
    const grad = g.createLinearGradient(0, h - ground * 2.6, 0, h);
    grad.addColorStop(0, rgba(tint, 0));
    grad.addColorStop(1, rgba(tint, (L.dark ? 0.32 : 0.22) * A));
    g.fillStyle = grad;
    g.fillRect(0, h - ground * 2.6, w, ground * 2.6);
    // The sun or moon, on its arc over the hills, where it really is.
    const sx = lerp(-4, w + 4, sun.f);
    const sy = h - ground - 6 - Math.sin(sun.f * Math.PI) * ground * 1.4;
    g.fillStyle = sun.day ? rgba('#ffd27a', 0.85 * A) : rgba('#f3ecd2', 0.8 * A);
    disc(g, sx, sy, sun.day ? 4 : 3);
    if (!sun.day) {
      g.globalCompositeOperation = 'destination-out';
      disc(g, sx + 2, sy - 1, 3);
      g.globalCompositeOperation = 'source-over';
      for (const s of wd.stars) if (s.y < h - ground && s.y > h - ground * 3) {
        g.fillStyle = rgba('#ffffff', (0.35 + 0.35 * Math.sin(t * 1.3 + s.p)) * A);
        g.fillRect(Math.round(s.x), Math.round(s.y), 1, 1);
      }
    }
    const [c0, c1, c2] = HILLS[part];
    const layer = (base: number, amp: number, k: number, ph: number, col: string) => {
      g.fillStyle = rgba(col, (L.dark ? 0.75 : 0.6) * A);
      for (let x = 0; x < w; x++) {
        const y = Math.round(h - base - amp * Math.sin(x * k + ph) - amp * 0.5 * Math.sin(x * k * 2.3 + ph * 1.7));
        g.fillRect(x, y, 1, h - y);
        if (y < top[x]) top[x] = y;
      }
    };
    layer(ground * 0.75, ground * 0.18, 0.06, 1.2, c0);
    // A few pines on the far hill.
    g.fillStyle = rgba(c2, (L.dark ? 0.8 : 0.65) * A);
    for (const tx of [0.18, 0.24, 0.62, 0.7, 0.86]) {
      const x = Math.round(tx * w);
      const y = Math.round(h - ground * 0.75 - ground * 0.18 * Math.sin(x * 0.06 + 1.2) - ground * 0.09 * Math.sin(x * 0.138 + 2.04));
      for (let i = 0; i < 7; i++) g.fillRect(x - Math.floor(i / 2), y - 7 + i, Math.floor(i / 2) * 2 + 1, 1);
    }
    layer(ground * 0.45, ground * 0.14, 0.045, 3.1, c1);
    layer(ground * 0.18, ground * 0.08, 0.08, 0.4, c2);
    // Birds by day, fireflies at night.
    if (part === 'day' && !fall) {
      g.fillStyle = rgba(L.dark ? '#d6dde6' : '#3c4a5a', 0.7 * A);
      for (let i = 0; i < 2; i++) {
        const bx = ((t * (3 + i) + i * 47) % (w + 20)) - 10;
        const by = h - ground * (2 + i * 0.4) + Math.sin(t * 2 + i) * 2;
        const flap = Math.sin(t * 8 + i * 2) > 0 ? 1 : 0;
        g.fillRect(Math.round(bx) - 2, Math.round(by) - flap, 2, 1);
        g.fillRect(Math.round(bx) + 1, Math.round(by) - flap, 2, 1);
        g.fillRect(Math.round(bx), Math.round(by), 1, 1);
      }
    }
    if (part === 'night' && !fall)
      for (const f of wd.fx) {
        f.x = (f.x + Math.sin(t * 0.7 + f.p) * f.v + w) % w;
        f.y += Math.cos(t * 0.5 + f.p) * f.v * 0.6;
        f.y = Math.min(h - 3, Math.max(h - ground * 1.2, f.y));
        g.fillStyle = rgba('#e9f78a', Math.max(0, Math.sin(t * 1.7 + f.p)) * 0.9 * A);
        g.fillRect(Math.round(f.x), Math.round(f.y), 1, 1);
      }
  }

  if (L.scene === 'space') {
    // Stars drift up past you, two speeds deep.
    for (const s of wd.stars) {
      if (!still) s.y -= s.v;
      if (s.y < 0) (s.y = h), (s.x = rnd(0, w));
      g.fillStyle = rgba(L.dark ? '#ffffff' : '#41506a', (0.3 + 0.3 * Math.sin(t * 1.1 + s.p)) * A);
      g.fillRect(Math.round(s.x), Math.round(s.y), s.s, s.s);
    }
    // The planet, lit from where the sun is now: the lit side turns with the day.
    const R = Math.round(Math.min(w * 0.42, 34));
    const cx = Math.round(w * 0.62);
    const cy = h - Math.round(R * 0.55);
    const ang = sun.day ? lerp(Math.PI * 0.95, Math.PI * 0.05, sun.f) : lerp(Math.PI * 1.05, Math.PI * 1.95, sun.f);
    const lx = Math.cos(ang);
    const ly = -Math.sin(ang) * 0.8;
    const lz = 0.55;
    const base = hex(L.sky.key === 'night' || !sun.day ? '#5e6bd8' : L.sky.accent);
    for (let y = -R; y <= R; y++)
      for (let x = -R; x <= R; x++) {
        const d = x * x + y * y;
        if (d > R * R) continue;
        const nx = x / R;
        const ny = y / R;
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        let l = nx * lx + ny * ly + nz * lz;
        // Bands across it, and a dither at the edge of the light: big pixels, on purpose.
        const band = Math.sin(ny * 9 + nx * 1.5) * 0.08;
        l = l + band + ((x + y) & 1 ? 0.05 : -0.05);
        const k = l > 0.55 ? 1 : l > 0.25 ? 0.72 : l > 0.02 ? 0.45 : 0.18;
        g.fillStyle = `rgba(${base.map((c) => Math.round(c * k + (L.dark ? 0 : 255 * (1 - k) * 0.35))).join(',')},${0.85 * A})`;
        g.fillRect(cx + x, cy + y, 1, 1);
      }
    // A moon on its orbit, behind the planet for half of it.
    const mo = t * 0.25;
    const mx = cx + Math.cos(mo) * R * 1.5;
    const my = cy - R * 0.45 + Math.sin(mo) * R * 0.35;
    if (Math.sin(mo) < 0 || (mx - cx) ** 2 + (my - cy) ** 2 > R * R) {
      g.fillStyle = rgba(L.dark ? '#d9dce6' : '#7d879a', 0.9 * A);
      disc(g, mx, my, 2);
    }
    // Now and then, a comet.
    if (!still && !wd.comet && Math.random() < 0.0025) wd.comet = { x: rnd(w * 0.3, w), y: -4, v: rnd(1.4, 2.2), s: 0, p: 0 };
    if (wd.comet) {
      const c = wd.comet;
      c.x -= c.v * 0.6;
      c.y += c.v;
      for (let i = 0; i < 9; i++) {
        g.fillStyle = rgba(L.dark ? '#ffffff' : '#41506a', (1 - i / 9) * 0.8 * A);
        g.fillRect(Math.round(c.x + i * 0.6), Math.round(c.y - i), 1, 1);
      }
      if (c.y > h * 0.7 || c.x < -10) wd.comet = null;
    }
  }

  // ---- the weather, over everything ----
  const sky = L.sky.scene;
  if (L.scene === 'weather') {
    if (sky === 'sun' && sun.day) {
      // A low sun in the corner, its rays turning slowly.
      const cx = w - 6;
      const cy = 10;
      g.fillStyle = rgba('#ffcf6a', (L.dark ? 0.55 : 0.6) * A);
      disc(g, cx, cy, 5);
      g.fillStyle = rgba('#ffcf6a', (L.dark ? 0.35 : 0.4) * A);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + t * 0.15;
        for (let r = 8; r < 13; r++) g.fillRect(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), 1, 1);
      }
    }
    if (sky === 'moon' || (!sun.day && (sky === 'sun' || sky === 'cloud'))) {
      for (const s of wd.stars)
        if (s.y < h * 0.45) {
          g.fillStyle = rgba(L.dark ? '#ffffff' : '#41506a', (0.25 + 0.3 * Math.sin(t * 1.3 + s.p)) * A);
          g.fillRect(Math.round(s.x), Math.round(s.y), 1, 1);
        }
      g.fillStyle = rgba('#f3ecd2', (L.dark ? 0.7 : 0.8) * A);
      disc(g, w - 9, 11, 4);
      g.clearRect(w - 8, 7, 4, 7);
    }
  }
  if (L.scene !== 'space' && (sky === 'cloud' || sky === 'fog' || fall)) {
    // Overcast: a grey haze along the top, then puffy pixel clouds drifting at every height.
    const grey = sky === 'storm' ? (L.dark ? '#8d89b0' : '#6b6790') : L.dark ? '#c9d3e0' : '#8796a8';
    const deep = Math.round(h * 0.34);
    const haze = g.createLinearGradient(0, 0, 0, deep);
    haze.addColorStop(0, rgba(grey, (L.dark ? 0.6 : 1) * (fall ? 0.34 : 0.26) * A));
    haze.addColorStop(1, rgba(grey, 0));
    g.fillStyle = haze;
    g.fillRect(0, 0, w, deep);
    // Fewer when it's only fog or the meadow's own sky is busy; all of them when it's grey and wet.
    const many = sky === 'fog' ? 4 : L.scene === 'meadow' ? 6 : wd.clouds.length;
    for (let i = 0; i < many; i++) {
      const c = wd.clouds[i];
      if (!still) c.x += c.v * (fall ? 1.4 : 1);
      const r = c.s;
      if (c.x - r * 3 > w) {
        c.x = -r * 3;
        c.p = Math.random();
      }
      const x = Math.round(c.x);
      const y = c.y + r;
      const a = (L.dark ? (fall ? 0.3 : 0.24) : fall ? 0.48 : 0.4) * A * lerp(0.7, 1, i / 8);
      // The body: three discs on a flat base, lighter on top.
      g.fillStyle = rgba(grey, a);
      disc(g, x - r, y, Math.max(2, r - 1));
      disc(g, x + Math.round(r * 0.3), y - Math.round(r * 0.45), r);
      disc(g, x + Math.round(r * 1.3), y, Math.max(2, r - 2 + Math.round(c.p * 2)));
      g.fillRect(x - r * 2 + 1, y, r * 4, Math.max(2, Math.round(r * 0.6)));
      g.fillStyle = rgba(L.dark ? '#ffffff' : '#c3ccd8', a * 0.5);
      disc(g, x + Math.round(r * 0.1), y - Math.round(r * 0.75), Math.max(1, Math.round(r * 0.45)));
    }
  }
  if (sky === 'fog' && L.scene !== 'space')
    for (let i = 0; i < 4; i++) {
      g.fillStyle = rgba(L.dark ? '#c9d3e0' : '#8796a8', 0.08 * A);
      const y = Math.round(h * (0.25 + i * 0.2) + Math.sin(t * 0.2 + i) * 6);
      g.fillRect(0, y, w, 4 + (i % 2) * 3);
    }

  if (fall === 'rain' && L.scene !== 'space') {
    g.fillStyle = rgba(L.dark ? '#a9c4e4' : '#5d7a9a', (L.dark ? 0.32 : 0.36) * A);
    for (const d of wd.drops) {
      if (!still) {
        d.y += d.v;
        d.x -= d.v * 0.12;
      }
      const floor = top[Math.max(0, Math.min(w - 1, Math.round(d.x)))] - 1;
      if (d.y > floor) {
        if (wd.splash.length < 40) wd.splash.push({ x: d.x, y: floor, v: -rnd(0.6, 1.1), s: Math.random() < 0.5 ? -0.4 : 0.4, p: 0 });
        d.y = rnd(-20, 0);
        d.x = rnd(0, w + 10);
      }
      g.fillRect(Math.round(d.x), Math.round(d.y), 1, Math.round(d.s));
    }
    g.fillStyle = rgba(L.dark ? '#a9c4e4' : '#5d7a9a', 0.45 * A);
    wd.splash = wd.splash.filter((s) => {
      s.y += s.v;
      s.v += 0.18;
      s.x += s.s;
      g.fillRect(Math.round(s.x), Math.round(s.y), 1, 1);
      return s.y < top[Math.max(0, Math.min(w - 1, Math.round(s.x)))];
    });
    if (sky === 'storm') {
      if (!still && Math.random() < 0.004) wd.flash = 1;
      if (wd.flash > 0) {
        g.fillStyle = rgba(L.dark ? '#ffffff' : '#ffffff', wd.flash * 0.18);
        g.fillRect(0, 0, w, h);
        wd.flash = Math.max(0, wd.flash - 0.12);
      }
    }
  }

  // Snow drifts down and settles: the pile grows where it lands, slides off steep bits, and melts
  // away slowly once it stops snowing.
  const pile = wd.pile;
  const MAXP = L.scene === 'meadow' ? 5 : Math.min(16, h * 0.06);
  if (fall === 'snow' && L.scene !== 'space') {
    // It was snowing before you looked: the ground is already white.
    if (!wd.seeded) {
      wd.seeded = true;
      for (let x = 0; x < w; x++) pile[x] = Math.max(pile[x], MAXP * (0.35 + 0.12 * Math.sin(x * 0.21) + 0.08 * Math.sin(x * 0.53 + 1)));
    }
    g.fillStyle = rgba(L.dark ? '#ffffff' : '#9fb0c4', (L.dark ? 0.6 : 0.75) * A);
    for (const f of wd.flakes) {
      if (!still) {
        f.y += f.v;
        f.x += Math.sin(t * 0.8 + f.p) * 0.25;
      }
      const col = Math.max(0, Math.min(w - 1, Math.round(f.x)));
      if (f.y >= top[col] - pile[col]) {
        if (pile[col] < MAXP) pile[col] += f.s * 0.5;
        f.y = rnd(-10, 0);
        f.x = rnd(0, w);
      }
      g.fillRect(Math.round(f.x), Math.round(f.y), f.s, f.s);
    }
    for (let x = 1; x < w - 1; x++) {
      for (const n of [x - 1, x + 1])
        if (pile[x] - pile[n] > 1.6) {
          pile[x] -= 0.4;
          pile[n] += 0.4;
        }
    }
  } else if (!still) for (let x = 0; x < w; x++) pile[x] = Math.max(0, pile[x] - 0.004);
  if (L.scene !== 'space') {
    for (let x = 0; x < w; x++) {
      const p = Math.round(pile[x]);
      if (p < 1) continue;
      g.fillStyle = rgba(L.dark ? '#eef3f8' : '#ffffff', (L.dark ? 0.55 : 0.95) * A);
      g.fillRect(x, top[x] - p, 1, p);
      g.fillStyle = rgba(L.dark ? '#ffffff' : '#a7b6c8', (L.dark ? 0.8 : 0.9) * A);
      g.fillRect(x, top[x] - p, 1, 1);
    }
  }
}

/** The sidebar's icons take the scene's colour: green in the meadow, icy in snow, the planet's in space. */
function inkOf(L: Look, now: number) {
  const sun = sunAt(now, L);
  const part = sun.day ? (sun.f < 0.08 ? 'dawn' : sun.f > 0.92 ? 'dusk' : 'day') : 'night';
  if (L.scene === 'meadow') return L.dark ? (part === 'night' ? '#7fae8f' : HILLS[part][0]) : HILLS[part === 'night' ? 'night' : part][2];
  if (L.scene === 'space') return !sun.day ? (L.dark ? '#8f99ee' : '#5e6bd8') : L.sky.accent;
  const a = L.sky.accent;
  return a;
}

/** The scene layer: put it first inside the sidebar. */
export function SidebarScene() {
  const look = useLook();
  const { weather } = useClocks();
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef<Look>({ scene: 'off', sky: skyNow(null), dark: true });
  live.current = { scene: look.scene, sky: skyNow(weather), sunrise: weather?.sunrise, sunset: weather?.sunset, dark: live.current.dark };

  useEffect(() => {
    const cv = ref.current;
    if (!cv || look.scene === 'off') return;
    const g = cv.getContext('2d')!;
    let wd: World | undefined;
    const fit = () => {
      const r = cv.parentElement!.getBoundingClientRect();
      const w = Math.max(1, Math.ceil(r.width / PX));
      const h = Math.max(1, Math.ceil(r.height / PX));
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
        wd = makeWorld(w, h, wd);
      }
      live.current.dark = isDark();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(cv.parentElement!);
    // The theme can change under it.
    const mo = new MutationObserver(() => (live.current.dark = isDark()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let last = 0;
    let slow: number | undefined;
    const aside = cv.parentElement!;
    aside.dataset.scene = look.scene;
    let ink = '';
    const tint = () => {
      const next = inkOf(live.current, Date.now());
      if (next !== ink) aside.style.setProperty('--scene-ink', (ink = next));
    };
    tint();
    const tinter = window.setInterval(tint, 5000);
    const frame = (ms: number) => {
      raf = requestAnimationFrame(frame);
      if (ms - last < 1000 / FPS || document.hidden) return;
      last = ms;
      if (wd) draw(g, wd, live.current, ms / 1000, Date.now(), false);
    };
    if (still.matches) {
      // Less motion: one still picture, redrawn each minute so the sun still moves.
      const paint = () => wd && draw(g, wd, live.current, 0, Date.now(), true);
      paint();
      slow = window.setInterval(paint, 60_000);
    } else raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(slow);
      clearInterval(tinter);
      delete aside.dataset.scene;
      aside.style.removeProperty('--scene-ink');
      ro.disconnect();
      mo.disconnect();
      g.clearRect(0, 0, cv.width, cv.height);
    };
  }, [look.scene]);

  if (look.scene === 'off') return null;
  return <canvas ref={ref} className="sb-scene" aria-hidden />;
}
