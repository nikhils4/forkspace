---
name: forkspace-look
description: Use when the person asks to change how Forkspace itself looks or feels, such as colours, fonts, sizes, spacing, or how its sidebar, tabs, status line or panels appear. Not for the project you're working on.
---

# Change how Forkspace looks

Forkspace (the app showing this conversation) loads one stylesheet of the person's own after everything else: `custom.css` in Forkspace's folder. The exact path is in your instructions (look for "Forkspace's own styles"). Saving it updates every open screen at once, with no reload.

Edit that file only. Never edit Forkspace's source code or anything in its install folder.

## Steps

1. Read the file first. Keep what's already there; the person may have changed it before.
2. Make the change. Prefer setting the variables below over styling single elements.
3. Add a one-line comment above each rule saying what it's for, in the person's words ("warmer colours, asked Dec 3").
4. Keep it valid CSS: one bad brace hides everything after it.
5. Tell the person what changed and that it's already showing. Mention they can undo it by deleting those lines.

## Variables

```css
:root:root:root {
  --accent: #6e9bff;   /* links, focus, what's selected */
  --warn: #e8912a;     /* "Needs you" */
  --ok: #3fb67f;       /* working and done */
  --err: #e5484d;      /* failed */
  --bg: #0e0f11;       /* the page */
  --bg-2: #0b0c0e;     /* sidebar and status line */
  --surface: #131416;  /* cards and boxes */
  --surface-2: #17181b;
  --surface-3: #1f2125;
  --border: #1c1e22;
  --border-2: #2a2d32;
  --text: #f3f3f4;
  --text-2: #8a8e96;   /* secondary text */
  --text-3: #5d6168;   /* faint text */
  --font: 'Geist', system-ui, sans-serif;
  --mono: 'JetBrains Mono', ui-monospace, monospace;
}
```

Write the selector as `:root:root:root` exactly: the repeats make it win over the built-in themes. For one theme only, use `:root:root:root[data-resolved='dark']` or `:root:root:root[data-resolved='light']`. An accent picked in Settings wins over `--accent` here.

## Parts you can style

| Selector | What it is |
| --- | --- |
| `.sb` | the left sidebar (width, background) |
| `.sb-board` | a project row |
| `.sb-agent` | an agent row; `.st-needs`, `.st-ready`, `.st-working`, `.st-failed`, `.st-idle` by state |
| `.tk-bar`, `.tk`, `.tk.on` | the tab bar, a tab, the open tab |
| `.dock` | the status line at the bottom |
| `.rd`, `.rd-head` | the open agent and its header |
| `.sy-say` | what an agent said |
| `.sy-tools` | the commands it ran |
| `.cp` | the changes panel on the right |
| `.composer-box` | the message box |
| `.toast` | pop-up notes, with `.ready` and `.needs` |

Example: a wider sidebar and warmer colours.

```css
/* Wider sidebar */
.sb { width: 300px; }
/* Warmer dark colours */
:root:root:root[data-resolved='dark'] { --bg: #14110f; --bg-2: #100d0b; --surface: #1b1714; --accent: #e8912a; }
```

## What this file can't change

Sounds, accent, font, size and spacing also have switches in Settings → Look and sound. Those are saved per browser, so you can't set them from here; point the person to them when that's simpler. `custom.css` can't change what Forkspace does, only how it looks.
