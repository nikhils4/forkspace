// Every theme gets readable faint text and visible lines. Themes set their own colours; after one
// is applied this measures the real ones and, where faint text or a border is too weak against the
// panels, lifts it just enough. It only ever raises contrast, never changes a theme's hues.

export type RGB = [number, number, number];
const OWN = ['--text-2', '--text-3', '--border', '--border-2'] as const;
/** WCAG: 4.5:1 for small text. Secondary text sits well above it. */
const NEED = { '--text-3': 4.6, '--text-2': 6.5 } as const;
/** Lines: enough to see an edge without shouting. */
const LINE = { '--border': 1.32, '--border-2': 1.6 } as const;

let probe: HTMLSpanElement | null = null;
/** A colour as the browser resolves it (vars, color-mix, alpha), flattened onto `under`. */
function read(v: string, under?: RGB): RGB | null {
  probe ??= Object.assign(document.createElement('span'), { hidden: true });
  if (!probe.isConnected) document.body.appendChild(probe);
  probe.style.color = '';
  probe.style.color = v;
  const c = getComputedStyle(probe).color;
  const n = c.match(/[\d.]+/g)?.map(Number);
  if (!n || n.length < 3) return null;
  // rgb(a) gives 0..255; color(srgb …) gives 0..1.
  const scale = c.startsWith('color(') ? 255 : 1;
  const rgb: RGB = [n[0] * scale, n[1] * scale, n[2] * scale];
  const a = n.length > 3 ? n[3] : 1;
  return under && a < 1 ? (rgb.map((x, i) => x * a + under[i] * (1 - a)) as RGB) : rgb;
}
const lum = ([r, g, b]: RGB) => {
  const f = (x: number) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
export const ratio = (a: RGB, b: RGB) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const mix = (a: RGB, b: RGB, t: number): RGB => a.map((x, i) => Math.round(x + (b[i] - x) * t)) as RGB;
const css = ([r, g, b]: RGB, a = 1) => (a < 1 ? `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a.toFixed(3)})` : `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`);

export function balance() {
  const root = document.documentElement;
  for (const k of OWN) root.style.removeProperty(k);
  const get = (k: string) => getComputedStyle(root).getPropertyValue(k).trim();
  const bg = read(get('--bg'));
  const panels = ['--bg', '--bg-2', '--surface', '--surface-2'].map((k) => read(get(k), bg ?? undefined)).filter((x): x is RGB => !!x);
  const text = read(get('--text'));
  if (!panels.length || !text) return;
  // The panel faint text has the hardest time on.
  const worst = (c: RGB) => Math.min(...panels.map((p) => ratio(c, p)));
  for (const k of ['--text-3', '--text-2'] as const) {
    const c = read(get(k), panels[0]);
    if (!c || worst(c) >= NEED[k]) continue;
    let t = 0;
    while (t < 1 && worst(mix(c, text, t)) < NEED[k]) t += 0.04;
    root.style.setProperty(k, css(mix(c, text, Math.min(t, 1))));
  }
  const panel = read(get('--surface'), bg ?? undefined) ?? panels[0];
  for (const k of ['--border', '--border-2'] as const) {
    const c = read(get(k), panel);
    if (!c || ratio(c, panel) >= LINE[k]) continue;
    // The line as the text colour at just enough strength.
    let a = 0.04;
    while (a < 0.6 && ratio(mix(panel, text, a), panel) < LINE[k]) a += 0.01;
    root.style.setProperty(k, css(text, a));
  }
}

/** Keep it right as the theme changes. */
export function keepBalanced() {
  const go = () => requestAnimationFrame(balance);
  go();
  new MutationObserver(go).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-resolved'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', go);
}
