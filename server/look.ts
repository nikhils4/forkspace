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
