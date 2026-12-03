import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './store.ts';

// Your own styles: ~/.forkspace/custom.css loads after Forkspace's own, on every screen, and
// reloads the moment you (or an agent you asked) save it.

export const CUSTOM_CSS = path.join(HOME, 'custom.css');

const TEMPLATE = `/* Your styles for Forkspace. Saved changes show at once on every open screen.
   Anyone who can open your Forkspace can read this file, so keep it to styles.

   Easiest: change the colours and fonts. Uncomment a line and save.

:root:root:root {
  --accent: #6e9bff;        links, focus rings, the selected things
  --warn: #e8912a;          "Needs you"
  --ok: #3fb67f;            working and done
  --bg: #0e0f11;            the page
  --bg-2: #0b0c0e;          sidebar and status line
  --surface: #131416;       cards and boxes
  --text: #f3f3f4;
  --font: 'Geist', system-ui, sans-serif;
  --mono: 'JetBrains Mono', ui-monospace, monospace;
}

   Write :root:root:root so your colours win over the built-in themes.
   Light theme only:  :root:root:root[data-resolved='light'] { ... }
   Dark theme only:   :root:root:root[data-resolved='dark'] { ... }
   An accent picked in Settings wins over --accent here; set it back to Blue to use yours.

   Parts you can restyle: .sb (sidebar), .sb-agent (an agent row), .tk (a tab),
   .tk-bar (the tab bar), .dock (the status line), .rd (the open agent),
   .sy-say (what the agent said), .sy-tools (commands it ran), .cp (changes),
   .composer-box (the message box), .toast (pop-up notes).
*/
`;

export function ensureCustomCss() {
  try {
    if (!fs.existsSync(CUSTOM_CSS)) fs.writeFileSync(CUSTOM_CSS, TEMPLATE);
  } catch {}
}

export function readCustomCss() {
  try {
    return fs.readFileSync(CUSTOM_CSS, 'utf8');
  } catch {
    return '';
  }
}

/** Calls back with the save time whenever the file changes. */
export function watchCustomCss(onChange: (at: number) => void) {
  fs.watchFile(CUSTOM_CSS, { interval: 600 }, (cur, prev) => {
    if (cur.mtimeMs !== prev.mtimeMs) onChange(cur.mtimeMs);
  });
}

// ---- a project's own icon, for the sidebar and tabs ----

const ICON_FILES = [
  'public/favicon.svg', 'public/icon.svg', 'public/logo.svg', 'public/apple-touch-icon.png', 'public/icon-192.png', 'public/favicon.png', 'public/logo.png', 'public/favicon.ico',
  'app/icon.svg', 'app/icon.png', 'app/apple-icon.png', 'app/favicon.ico', 'src/app/icon.svg', 'src/app/icon.png', 'src/app/favicon.ico',
  'static/favicon.svg', 'static/favicon.png', 'static/favicon.ico', 'src/assets/logo.svg', 'src/assets/logo.png', 'assets/icon.png', 'assets/logo.svg', 'assets/logo.png',
  'icon.svg', 'logo.svg', 'logo.png', 'icon.png', 'favicon.svg', 'favicon.png', 'favicon.ico', '.github/logo.svg', '.github/logo.png', 'docs/logo.svg', 'docs/logo.png',
];
const ICON_TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const iconCache = new Map<string, { file: string | null; at: number }>();

/** The first icon-looking file in a project (or one folder down, for monorepos), or null. */
export function findProjectIcon(dir: string): string | null {
  const hit = iconCache.get(dir);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.file;
  const ok = (f: string) => {
    try {
      const st = fs.statSync(f);
      return st.isFile() && st.size > 0 && st.size < 512 * 1024;
    } catch {
      return false;
    }
  };
  let file: string | null = ICON_FILES.map((f) => path.join(dir, f)).find(ok) ?? null;
  if (!file) {
    try {
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'node_modules') continue;
        file = ['public/favicon.svg', 'public/icon.svg', 'public/favicon.png', 'public/icon-192.png', 'public/favicon.ico', 'app/icon.png', 'app/icon.svg'].map((f) => path.join(dir, d.name, f)).find(ok) ?? null;
        if (file) break;
      }
    } catch {}
  }
  iconCache.set(dir, { file, at: Date.now() });
  return file;
}
export const iconType = (file: string) => ICON_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
