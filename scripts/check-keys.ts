// Checks the shortcut registry: the defaults never clash, every key press reads as the binding
// it should, keybindings.json is read safely (bad JSON, unknown actions, bad keys), and clashes
// you make are found.   Run: npm run check:keys
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forkspace-keys-'));
process.env.FORKSPACE_HOME = tmp;
const { ACTIONS, comboOf, conflicts, effective, normalize, parseOverrides } = await import('../client/keys.ts');
const { KEYBINDINGS, readKeys, writeKeys, cleanKeys } = await import('../server/keybindings.ts');

let bad = 0;
const ok = (name: string, v: boolean, x: unknown = '') => (v || bad++, console.log(v ? 'PASS' : 'FAIL', name, v ? '' : JSON.stringify(x)));

// ---- defaults ----
for (const mac of [true, false]) {
  const where = mac ? 'Mac' : 'other';
  const badKeys = ACTIONS.flatMap((a) => a.keys.filter((k) => !normalize(k, mac)).map((k) => `${a.id}: ${k}`));
  ok(`every default key is valid (${where})`, !badKeys.length, badKeys);
  ok(`defaults have no clashes (${where})`, !conflicts({}, mac).length, conflicts({}, mac));
}
ok('ids are unique', new Set(ACTIONS.map((a) => a.id)).size === ACTIONS.length);
// ⌥1 to ⌥9 belong to the run buttons only, and Shift+Tab is Plan, only in the message box.
const used = new Set([...effective({}, true).values()].flat());
ok('⌥1..⌥9 are the run buttons, Shift+Tab is only Plan', [1, 2, 3, 4, 5, 6, 7, 8, 9].every((n) => JSON.stringify(ACTIONS.filter((a) => a.keys.includes(`Alt+${n}`)).map((a) => a.id)) === `["run.${n}"]`) && JSON.stringify(ACTIONS.filter((a) => a.keys.includes('Shift+Tab')).map((a) => a.id)) === '["box.plan"]');

// ---- key presses ----
const ev = (key: string, code: string, m: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean } = {}) => ({ key, code, metaKey: !!m.meta, ctrlKey: !!m.ctrl, altKey: !!m.alt, shiftKey: !!m.shift });
const presses: [ReturnType<typeof ev>, string, boolean][] = [
  [ev('k', 'KeyK', { meta: true }), 'Mod+K', true],
  [ev('k', 'KeyK', { ctrl: true }), 'Mod+K', false],
  [ev('k', 'KeyK', { ctrl: true }), 'Ctrl+K', true],
  [ev('`', 'Backquote', { ctrl: true }), 'Ctrl+`', true],
  [ev('}', 'BracketRight', { meta: true, shift: true }), 'Mod+Shift+]', true],
  [ev('?', 'Slash', { shift: true }), '?', true],
  [ev('†', 'KeyT', { meta: true, alt: true }), 'Mod+Alt+T', true],
  [ev('Tab', 'Tab', { ctrl: true, shift: true }), 'Ctrl+Shift+Tab', true],
  [ev('Tab', 'Tab', { ctrl: true, shift: true }), 'Mod+Shift+Tab', false],
  [ev('9', 'Digit9', { meta: true }), 'Mod+9', true],
  [ev('(', 'Digit9', { meta: true, shift: true }), 'Mod+Shift+9', true],
  [ev('n', 'KeyN'), 'N', true],
  [ev('N', 'KeyN', { shift: true }), 'Shift+N', true],
  [ev('ArrowRight', 'ArrowRight'), 'Right', true],
  [ev('Escape', 'Escape'), 'Escape', true],
  [ev('\\', 'Backslash', { meta: true }), 'Mod+\\', true],
  [ev(',', 'Comma', { meta: true }), 'Mod+,', true],
  [ev('¡', 'Digit1', { alt: true }), 'Alt+1', true],
  [ev('Shift', 'ShiftLeft', { shift: true }), '', true],
];
for (const [e, want, mac] of presses) {
  const got = comboOf(e, mac) ?? '';
  ok(`${JSON.stringify(e.key)}${e.metaKey ? ' meta' : ''}${e.ctrlKey ? ' ctrl' : ''}${e.altKey ? ' alt' : ''}${e.shiftKey ? ' shift' : ''} (${mac ? 'Mac' : 'other'}) reads as ${want || 'nothing'}`, got === want, got);
}
// What you write and what you press agree.
ok('aliases read the same', normalize('cmd+shift+]', true) === 'Mod+Shift+]' && normalize('Control+`', false) === 'Mod+`' && normalize('esc', true) === 'Escape' && normalize('option+t', true) === 'Alt+T');
ok('nonsense is refused', [null, 7, '', 'Mod+', 'Mod+Mod+K', 'Shift', 'Shift+/', 'Foo+K', 'K+Mod', 'Hyper'].every((x) => normalize(x, true) === null));

// ---- overrides ----
ok('bad JSON is ignored', JSON.stringify(parseOverrides('{"agent.new": ', true)) === '{}');
ok('not an object is ignored', JSON.stringify(parseOverrides('[1,2]', true)) === '{}' && JSON.stringify(parseOverrides('"x"', true)) === '{}' && JSON.stringify(parseOverrides(null, true)) === '{}');
const p = parseOverrides(
  { 'agent.new': 'cmd+shift+n', 'sky.toggle': null, 'tab.next': ['Alt+Right', 'garbage+', 'Alt+Right'], 'no.such': 'K', 'box.send': 'Mod+Enter', 'agent.split': ['Shift+/'], 'agent.prs': [] },
  true,
);
ok('a string is one key', JSON.stringify(p['agent.new']) === '["Mod+Shift+N"]', p);
ok('null turns it off', JSON.stringify(p['sky.toggle']) === '[]', p);
ok('[] turns it off', JSON.stringify(p['agent.prs']) === '[]', p);
ok('bad keys in a list are dropped, repeats too', JSON.stringify(p['tab.next']) === '["Alt+Right"]', p);
ok('unknown and fixed actions are dropped', !('no.such' in p) && !('box.send' in p), p);
ok('a list with nothing usable keeps the default', !('agent.split' in p) && JSON.stringify(effective(p, true).get('agent.split')) === '["S"]', p);
ok('your keys replace the defaults', JSON.stringify(effective(p, true).get('agent.new')) === '["Mod+Shift+N"]');

// ---- clashes ----
const c = conflicts(parseOverrides({ 'sky.toggle': 'N' }, true), true);
ok('a clash you make is found', c.length === 1 && c[0].combo === 'N' && c[0].ids.sort().join() === 'agent.new,sky.toggle', c);
ok('question keys layer over global ones', !conflicts(parseOverrides({ 'agent.new': 'Y' }, true), true).length);
ok('two question keys clash', conflicts(parseOverrides({ 'question.allow': 'A' }, true), true).length === 1);
ok('Ctrl and Mod clash off a Mac only', conflicts(parseOverrides({ 'sky.toggle': 'Ctrl+K' }, false), false).length === 1 && !conflicts(parseOverrides({ 'sky.toggle': 'Ctrl+K' }, true), true).length);

// ---- the file ----
ok('no file reads as nothing', JSON.stringify(readKeys()) === '{}');
writeKeys({ 'agent.new': ['Mod+Shift+N'], 'sky.toggle': null, '../evil': 'K', 'x.y': { a: 1 } });
const back = JSON.parse(fs.readFileSync(KEYBINDINGS, 'utf8'));
ok('the file is written plainly', JSON.stringify(back) === '{"agent.new":["Mod+Shift+N"],"sky.toggle":null}', back);
fs.writeFileSync(KEYBINDINGS, '{ "agent.new": [');
ok('a broken file keeps the last good keys', JSON.stringify(readKeys()) === '{"agent.new":["Mod+Shift+N"],"sky.toggle":null}', readKeys());
fs.writeFileSync(KEYBINDINGS, '{ "agent.new": "Mod+J" }');
ok('a fixed file is read again', JSON.stringify(readKeys()) === '{"agent.new":["Mod+J"]}', readKeys());
ok('cleanKeys keeps only the shape', JSON.stringify(cleanKeys({ a: 'x'.repeat(41), b: [1, 'K'], c: true })) === '{"b":["K"]}');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `\n${bad} failed` : '\nAll passed');
process.exit(bad ? 1 : 0);
