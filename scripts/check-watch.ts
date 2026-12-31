// Checks Watch mode's plain logic: the reason an agent gave before each action, one line for each
// action, its files by part of the project, how fast the replay goes when it falls behind, and
// rebuilding a file as it was before an edit so the edit can be typed out.   Run: npm run check:watch
import type { TurnEvent, TurnNode } from '../shared/types.ts';
const { actsOf, areaOf, areasOf, before, paceFor, reasonBefore, say, typeTime } = await import('../client/watch.ts');

let bad = 0;
const ok = (name: string, v: boolean, x: unknown = '') => (v || bad++, console.log(v ? 'PASS' : 'FAIL', name, v ? '' : JSON.stringify(x)));

const cwd = '/repo';
const tool = (id: string, name: string, input: object, more: object = {}): TurnEvent => ({ t: 'tool', id, name, input, result: 'ok', ...more });
const turn = (id: string, events: TurnEvent[]) => ({ id, events }) as unknown as TurnNode;

// ---- reasons ----
const ev: TurnEvent[] = [
  { t: 'text', text: 'First I will read   the\napp to see how it starts.' },
  tool('a', 'Read', { file_path: '/repo/client/App.tsx' }),
  tool('b', 'Read', { file_path: '/repo/client/Pane.tsx' }),
  { t: 'thinking', text: 'hmm' },
  tool('c', 'Bash', { command: 'npm test', description: 'Run the tests' }),
  { t: 'text', text: 'Now the fix.' },
  { t: 'text', text: '' },
  tool('d', 'Edit', { file_path: '/repo/server/files.ts', old_string: 'a\nb', new_string: 'a\nc\nd' }),
];
ok('the words just before a call are its reason, in one line', reasonBefore(ev, 1) === 'First I will read the app to see how it starts.', reasonBefore(ev, 1));
ok('a call straight after another has no words of its own', reasonBefore(ev, 2) === '', reasonBefore(ev, 2));
ok("a command's description stands in when it said nothing", reasonBefore(ev, 4) === 'Run the tests', reasonBefore(ev, 4));
ok('empty text is skipped for the words before it', reasonBefore(ev, 7) === 'Now the fix.', reasonBefore(ev, 7));
ok('a long reason is cut short', reasonBefore([{ t: 'text', text: 'x'.repeat(500) }, tool('z', 'Read', {})], 1).length <= 240);
const acts = actsOf([turn('t1', ev)]);
ok('every call is an action, keyed by step and call', acts.map((a) => a.key).join() === 't1:a,t1:b,t1:c,t1:d', acts.map((a) => a.key));

// ---- one line each ----
ok('a read says the file', say(acts[0].e, cwd) === 'Opened client/App.tsx', say(acts[0].e, cwd));
ok('a command says what ran', say(acts[2].e, cwd) === 'Ran npm test', say(acts[2].e, cwd));
ok('a file outside the project says only its name', say(tool('o', 'Read', { file_path: '/etc/hosts' }) as any, cwd) === 'Opened hosts');
ok('/private/tmp and /tmp are the same folder', say(tool('p', 'Read', { file_path: '/private/tmp/demo/src/a.ts' }) as any, '/tmp/demo') === 'Opened src/a.ts');
ok('other tools still read as words', say(tool('m', 'mcp__linear__get_issue', {}) as any, cwd) === 'Used linear get_issue');

// ---- areas ----
ok('a file at the top is Top level', areaOf('package.json') === 'Top level');
ok('the top folder is the area', areaOf('client/App.tsx') === 'client');
ok('src/ and packages/ go one deeper', areaOf('src/api/user.ts') === 'src/api' && areaOf('packages/ui/button.tsx') === 'packages/ui');
ok('a file straight in src/ stays in src', areaOf('src/main.ts') === 'src');
const more = actsOf([
  turn('t2', [
    tool('w', 'Write', { file_path: '/repo/client/watch.ts', content: 'one\ntwo\nthree' }),
    tool('x', 'Edit', { file_path: '/repo/client/App.tsx', old_string: 'q', new_string: 'r' }),
    tool('y', 'Edit', { file_path: '/repo/shared/types.ts', old_string: 'q', new_string: 'r' }, { isError: true, result: 'not found' }),
    tool('s', 'Bash', { command: "sed -i '' s/a/b/ server/x.ts" }, { files: [{ path: '/repo/server/x.ts', before: 'a\n', after: 'b\n', isNew: false }] }),
  ]),
]);
const areas = areasOf([...acts, ...more], cwd);
const by = Object.fromEntries(areas.map((a) => [a.name, a]));
ok('areas with changes come first', areas[0].changed >= areas[areas.length - 1].changed, areas.map((a) => [a.name, a.changed]));
ok('a file read then edited is one row, edited', by.client.files.filter((f) => f.path === 'client/App.tsx').length === 1 && by.client.files.find((f) => f.path === 'client/App.tsx')!.edited);
const w = by.client.files.find((f) => f.path === 'client/watch.ts')!;
ok('a file first written is new, with its lines added', w.isNew && w.add === 3 && w.del === 0, w);
ok('a failed edit changes nothing', !by.shared, Object.keys(by));
const fx = by.server.files.find((f) => f.path === 'server/files.ts')!;
ok("an edit counts the lines it adds and takes out", fx.add === 2 && fx.del === 1, fx);
ok('a file a command changed counts as edited', !!by.server.files.find((f) => f.path === 'server/x.ts')?.edited);
ok('a file only read stays read', !by.client.files.find((f) => f.path === 'client/Pane.tsx')!.edited);

// ---- pace ----
ok('nothing waiting: normal speed', paceFor(0) === 1);
ok('a little behind: faster', paceFor(1) > 1 && paceFor(3) > paceFor(1));
ok('far behind: no animation at all', paceFor(6) === 0 && paceFor(40) === 0);
ok('reduced motion: never animates', paceFor(0, true) === 0);
ok('typing a line is quick, a big block never takes long', typeTime(10) >= 200 && typeTime(10) <= 400 && typeTime(100000) <= 3000);

// ---- the file before an edit ----
const after = 'const a = 1;\nconst b = 3;\nexport { a, b };\n';
ok('an edit already made is undone', before(after, [{ before: 'const b = 2;', after: 'const b = 3;' }]) === 'const a = 1;\nconst b = 2;\nexport { a, b };\n');
ok('an edit not made yet leaves the file as it is', before(after, [{ before: 'const c = 1;', after: 'const c = 9;' }]) === after);
ok('several edits are undone newest first', before('x2 y2', [{ before: 'x', after: 'x1' }, { before: 'x1', after: 'x2' }]) === 'x y2');
ok('an edit that only deletes is left alone', before(after, [{ before: 'gone', after: '' }]) === after);

console.log(bad ? `\n${bad} failed` : '\nall passed');
process.exit(bad ? 1 : 0);
