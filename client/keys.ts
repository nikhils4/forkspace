import { useEffect, useRef, useSyncExternalStore } from 'react';

// Every keyboard shortcut in one place. Each action has an id, its default keys, a label and a
// group. The ? sheet lists them all, and you can change any of them there; your changes live in
// ~/.forkspace/keybindings.json (edit it by hand if you like, saves apply at once).
//
// A binding is a string like "Mod+K", "Ctrl+`", "Shift+N", "?" or "Left". Mod is ⌘ on a Mac and
// Ctrl elsewhere. Keys without Mod or Ctrl never fire while you type in a box.

/** Where an action works. Keys only clash within one scope: "question" keys win over global ones
 * while an agent is asking, and fall through when it isn't. */
export type KeyScope = 'global' | 'agent' | 'question' | 'box';

export type KeyAction = {
  id: string;
  label: string;
  group: string;
  keys: string[];
  scope?: KeyScope;
  /** Listed, but built into its place and not changeable here. */
  fixed?: boolean;
  /** Its handler decides about text boxes itself (Esc in an empty box stops an agent). */
  inFields?: boolean;
};

const tabN = (n: number): KeyAction => ({ id: `tab.${n}`, label: `Tab ${n}`, group: 'Tabs', keys: [`Mod+${n}`] });

export const ACTIONS: KeyAction[] = [
  { id: 'agent.new', label: 'New agent', group: 'Agents', keys: ['N'] },
  { id: 'composer.focus', label: 'Write to the agent', group: 'Agents', keys: ['/'] },
  { id: 'composer.reply', label: 'Reply in this chat, not a branch', group: 'Agents', keys: ['R'] },
  { id: 'agent.branch', label: 'Branch from the step you have open', group: 'Agents', keys: ['B'] },
  { id: 'agent.done', label: 'Mark the agent done', group: 'Agents', keys: ['E'] },
  { id: 'changes.toggle', label: 'See what changed', group: 'Agents', keys: [']', '['] },
  { id: 'agent.prs', label: 'Pull requests of this agent', group: 'Agents', keys: ['P'] },
  { id: 'agent.split', label: 'Open another agent beside', group: 'Agents', keys: ['S'] },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): KeyAction => ({ id: `run.${n}`, label: `Run button ${n}`, group: 'Agents', keys: [`Alt+${n}`], scope: 'agent', inFields: true })),
  { id: 'agent.stop', label: 'Stop the agent', group: 'Agents', keys: ['Escape'], scope: 'agent', inFields: true },
  { id: 'question.allow', label: 'Allow', group: 'When it asks', keys: ['Y'], scope: 'question', inFields: true },
  { id: 'question.skip', label: 'Skip', group: 'When it asks', keys: ['N'], scope: 'question', inFields: true },
  { id: 'question.always', label: 'Always allow', group: 'When it asks', keys: ['A'], scope: 'question', inFields: true },
  { id: 'tab.next', label: 'Next tab', group: 'Tabs', keys: ['Ctrl+Tab', 'Mod+Shift+]'] },
  { id: 'tab.prev', label: 'Previous tab', group: 'Tabs', keys: ['Ctrl+Shift+Tab', 'Mod+Shift+['] },
  { id: 'tab.right', label: 'Tab to the right', group: 'Tabs', keys: ['Right'] },
  { id: 'tab.left', label: 'Tab to the left', group: 'Tabs', keys: ['Left'] },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(tabN),
  { id: 'tab.last', label: 'Last tab', group: 'Tabs', keys: ['Mod+9'] },
  { id: 'sidebar.down', label: 'Next agent in the left bar', group: 'Left bar', keys: ['J'] },
  { id: 'sidebar.up', label: 'Previous agent in the left bar', group: 'Left bar', keys: ['K'] },
  { id: 'sidebar.open', label: 'Open the agent you picked', group: 'Left bar', keys: ['Enter'] },
  { id: 'view.agents', label: 'Agents', group: 'Views', keys: ['1'] },
  { id: 'view.code', label: 'Code', group: 'Views', keys: ['2'] },
  { id: 'view.map', label: 'Map', group: 'Views', keys: ['3'] },
  { id: 'sky.toggle', label: 'Constellation: every agent at once', group: 'Views', keys: ['O'] },
  { id: 'palette.toggle', label: 'Search and commands', group: 'Views', keys: ['Mod+K'] },
  { id: 'project.open', label: 'Open a project', group: 'Views', keys: ['Mod+P'] },
  { id: 'sidebar.toggle', label: 'Show or hide the left bar', group: 'Views', keys: ['Mod+\\'] },
  { id: 'terminal.toggle', label: 'Terminal', group: 'Views', keys: ['Ctrl+`'] },
  { id: 'preview.toggle', label: 'Preview your app', group: 'Views', keys: ['W'] },
  { id: 'todos.toggle', label: 'To-do list', group: 'Views', keys: ['T'] },
  { id: 'settings.open', label: 'Settings', group: 'Views', keys: ['Mod+,'] },
  { id: 'theme.terminal', label: 'Terminal theme on or off', group: 'Views', keys: ['Mod+Alt+T'] },
  { id: 'keys.sheet', label: 'This list', group: 'Views', keys: ['?'] },
  { id: 'box.send', label: 'Send', group: 'Message box', keys: ['Enter'], scope: 'box', fixed: true },
  { id: 'box.line', label: 'New line', group: 'Message box', keys: ['Shift+Enter'], scope: 'box', fixed: true },
  { id: 'box.plan', label: 'Plan on or off', group: 'Message box', keys: ['Shift+Tab'], scope: 'box', fixed: true },
  { id: 'box.last', label: 'Bring back your last message (empty box)', group: 'Message box', keys: ['Up'], scope: 'box', fixed: true },
  { id: 'esc.back', label: 'Let go, close, or go back', group: 'Message box', keys: ['Escape'], fixed: true },
];

export const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));
export const GROUP_ORDER = [...new Set(ACTIONS.map((a) => a.group))];

// ---- binding strings ----

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

const MOD_ALIASES: Record<string, 'Mod' | 'Ctrl' | 'Alt' | 'Shift'> = {
  mod: 'Mod', cmd: 'Mod', command: 'Mod', meta: 'Mod', super: 'Mod', '⌘': 'Mod',
  ctrl: 'Ctrl', control: 'Ctrl', '⌃': 'Ctrl',
  alt: 'Alt', option: 'Alt', opt: 'Alt', '⌥': 'Alt',
  shift: 'Shift', '⇧': 'Shift',
};
const NAMED: Record<string, string> = {
  esc: 'Escape', escape: 'Escape', enter: 'Enter', return: 'Enter', tab: 'Tab', space: 'Space', backspace: 'Backspace', delete: 'Delete', del: 'Delete',
  left: 'Left', right: 'Right', up: 'Up', down: 'Down', arrowleft: 'Left', arrowright: 'Right', arrowup: 'Up', arrowdown: 'Down',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
};
const isLetter = (k: string) => /^[A-Z]$/.test(k);
const isPrintable = (k: string) => k.length === 1;
const MODS = ['Mod', 'Ctrl', 'Alt', 'Shift'] as const;

/** A binding in its one written form ("Mod+Shift+]"), or null when it isn't one. On anything but
 * a Mac, Ctrl and Mod are the same key, so both read as Mod. */
export function normalize(raw: unknown, mac = IS_MAC): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 40) return null;
  // "Mod++" or "+": the key itself is +.
  const parts = s === '+' ? ['+'] : s.endsWith('++') ? [...s.slice(0, -2).split('+'), '+'] : s.split('+');
  const mods = new Set<string>();
  let key = '';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    if (!p) return null;
    const m = MOD_ALIASES[p.toLowerCase()];
    if (m && i < parts.length - 1) {
      const mm = m === 'Ctrl' && !mac ? 'Mod' : m;
      if (mods.has(mm)) return null;
      mods.add(mm);
      continue;
    }
    if (i !== parts.length - 1) return null;
    if (m) return null; // a modifier alone
    key = isPrintable(p) ? p.toUpperCase() : NAMED[p.toLowerCase()] ?? (/^F([1-9]|1[0-9])$/i.test(p) ? p.toUpperCase() : '');
  }
  if (!key) return null;
  // Shift with a symbol and nothing else: write the symbol itself ("?", not "Shift+/").
  if (mods.size === 1 && mods.has('Shift') && isPrintable(key) && !isLetter(key) && !/^[0-9]$/.test(key)) return null;
  return [...MODS.filter((m) => mods.has(m)), key].join('+');
}

const CODE_KEYS: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Minus: '-', Equal: '=', Space: 'Space',
};

/** The binding a key press makes, or null for a modifier on its own. */
export function comboOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = IS_MAC): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn', 'OS', 'Dead', 'Unidentified', 'Process'].includes(e.key)) return null;
  const mod = mac ? e.metaKey : e.ctrlKey;
  const ctrl = mac && e.ctrlKey;
  const strong = mod || ctrl;
  let key = '';
  // With ⌥, or Shift beside ⌘/Ctrl, the character changes (⌥T is †, ⇧] is }): read the key's place instead.
  if (e.altKey || (e.shiftKey && strong) || (strong && /^Digit\d$/.test(e.code))) {
    if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
    else if (CODE_KEYS[e.code]) key = CODE_KEYS[e.code];
  }
  let shift = e.shiftKey;
  if (!key) {
    const k = e.key;
    if (k === ' ') key = 'Space';
    else if (isPrintable(k)) {
      key = k.toUpperCase();
      // "?" already says Shift.
      if (!isLetter(key) && !strong && !e.altKey) shift = false;
    } else key = NAMED[k.toLowerCase()] ?? k;
  }
  if (!key) return null;
  const parts = [mod && 'Mod', ctrl && 'Ctrl', e.altKey && 'Alt', shift && 'Shift', key].filter(Boolean);
  return parts.join('+');
}

/** Keys with Mod or Ctrl work from inside a text box too; plain keys are for typing there. */
export const worksWhileTyping = (combo: string) => /^(Mod|Ctrl)\+/.test(combo);

const SYM_MAC: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
const SYM_KEY: Record<string, string> = { Escape: 'Esc', Left: '←', Right: '→', Up: '↑', Down: '↓', Enter: 'Enter', Backspace: '⌫', Space: 'Space' };
/** How a binding is shown: "⌘⇧]" on a Mac, "Ctrl+Shift+]" elsewhere. */
export function display(combo: string, mac = IS_MAC): string {
  const parts = combo === '+' ? ['+'] : combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+');
  const key = parts.pop()!;
  const k = SYM_KEY[key] ?? key;
  if (mac) return parts.map((m) => SYM_MAC[m] ?? m).join('') + k;
  return [...parts.map((m) => (m === 'Mod' ? 'Ctrl' : m)), k].join('+');
}

// ---- your changes ----

export type Overrides = Record<string, string[]>;

/** Reads keybindings.json's content: unknown actions, fixed ones and bad keys are dropped.
 * A list with nothing usable left keeps the default; an empty list (or null) turns the action off. */
export function parseOverrides(raw: unknown, mac = IS_MAC): Overrides {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Overrides = {};
  for (const [id, val] of Object.entries(v as Record<string, unknown>)) {
    const a = BY_ID.get(id);
    if (!a || a.fixed) continue;
    if (val === null || (Array.isArray(val) && !val.length)) {
      out[id] = [];
      continue;
    }
    const list = (Array.isArray(val) ? val : [val]).map((x) => normalize(x, mac)).filter((x): x is string => !!x);
    if (list.length) out[id] = [...new Set(list)].slice(0, 4);
  }
  return out;
}

/** The keys every action answers to, with your changes on top of the defaults. */
export function effective(over: Overrides, mac = IS_MAC): Map<string, string[]> {
  return new Map(ACTIONS.map((a) => [a.id, over[a.id] ?? a.keys.map((k) => normalize(k, mac)!).filter(Boolean)]));
}

export type Clash = { combo: string; scope: KeyScope; ids: string[] };
/** Two actions on the same keys in the same place. */
export function conflicts(over: Overrides, mac = IS_MAC): Clash[] {
  const eff = effective(over, mac);
  const at = new Map<string, string[]>();
  for (const a of ACTIONS)
    for (const c of eff.get(a.id) ?? []) {
      const k = `${a.scope ?? 'global'}|${c}`;
      at.set(k, [...(at.get(k) ?? []), a.id]);
    }
  return [...at].filter(([, ids]) => ids.length > 1).map(([k, ids]) => ({ scope: k.split('|')[0] as KeyScope, combo: k.slice(k.indexOf('|') + 1), ids }));
}

// ---- live state ----

let overrides: Overrides = {};
let table = effective(overrides);
let byCombo = indexOf(table);
const subs = new Set<() => void>();
function indexOf(t: Map<string, string[]>) {
  const m = new Map<string, string[]>();
  for (const [id, list] of t) for (const c of list) m.set(c, [...(m.get(c) ?? []), id]);
  return m;
}
/** From the server: keybindings.json as it is now. */
export function setOverrides(raw: unknown) {
  overrides = parseOverrides(raw);
  table = effective(overrides);
  byCombo = indexOf(table);
  subs.forEach((f) => f());
}
export const getOverrides = () => overrides;
export const keysOf = (id: string) => table.get(id) ?? [];
export const useKeyTable = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => overrides,
  );

// ---- running actions ----

/** Returns false when it has nothing to do right now, so the key goes on to whatever else wants it. */
export type KeyHandler = (e: KeyboardEvent) => boolean | void;
const handlers = new Map<string, { fn: KeyHandler; prio: number }[]>();

/** Run `fn` when the keys for `id` are pressed. Higher `prio` goes first. */
export function onKey(id: string, fn: KeyHandler, prio = 0) {
  const entry = { fn, prio };
  handlers.set(id, [...(handlers.get(id) ?? []), entry].sort((a, b) => b.prio - a.prio));
  return () => void handlers.set(id, (handlers.get(id) ?? []).filter((x) => x !== entry));
}

/** onKey for a component: always calls the newest `fn`. Several at once: `useKeys({ 'tab.next': fn })`. */
export function useKeys(map: Record<string, KeyHandler>, opts: { prio?: number; on?: boolean } = {}) {
  const ref = useRef(map);
  ref.current = map;
  const ids = Object.keys(map).join();
  const on = opts.on ?? true;
  useEffect(() => {
    if (!on) return;
    const offs = ids.split(',').filter(Boolean).map((id) => onKey(id, (e) => ref.current[id]?.(e), opts.prio));
    return () => offs.forEach((f) => f());
  }, [ids, on, opts.prio]);
}

/** Anything open over the app that Esc closes. While one is open, Esc only closes it. */
export const OVER_TOP = '[role=dialog], [aria-modal=true], .sheet-bg, .note-sheet-bg, .note-editor-bg, .shot-viewer, .ctx, .prw-back, .chm-back, .ks-veil, .mode-pop, .dk-pop, .td-pop, .aside-pop, .sa-side, .tk-peek, .tmp, .hp, .dg-code';
/** Esc belongs to something else: it was handled already, or a popup is open to take it. */
export const escTaken = (e: KeyboardEvent) => e.defaultPrevented || !!document.querySelector(OVER_TOP);

export const typingIn = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable], .cm-editor, .xterm');

/** Set while the ? sheet waits for new keys: nothing else runs. */
let recording = false;
export const setRecording = (v: boolean) => void (recording = v);

function dispatch(e: KeyboardEvent) {
  if (recording || e.isComposing) return;
  let combo = comboOf(e);
  if (!combo) return;
  let ids = byCombo.get(combo);
  // On a Mac, Ctrl stands in for ⌘ when nothing uses the Ctrl keys themselves (⌃K opens search, as before).
  if (!ids && IS_MAC && e.ctrlKey && !e.metaKey) {
    combo = combo.replace(/^Ctrl\+/, 'Mod+');
    ids = byCombo.get(combo);
  }
  if (!ids) return;
  const typing = typingIn(e.target);
  const run = ids
    .map((id) => ({ a: BY_ID.get(id)!, hs: handlers.get(id) ?? [] }))
    .filter(({ a }) => !a.fixed && (!typing || a.inFields || worksWhileTyping(combo!)))
    .flatMap(({ a, hs }) => hs.map((h) => ({ ...h, a })))
    .sort((x, y) => y.prio - x.prio);
  for (const h of run) {
    if (h.fn(e) !== false) {
      e.preventDefault();
      return;
    }
  }
}

let installed = false;
/** One listener for every shortcut. */
export function installKeys() {
  if (installed) return () => {};
  installed = true;
  addEventListener('keydown', dispatch);
  return () => ((installed = false), removeEventListener('keydown', dispatch));
}

/** The first key for an action, as shown ("⌘K"), for hints beside buttons and in search. */
export const hintOf = (id: string) => (keysOf(id)[0] ? display(keysOf(id)[0]) : undefined);
