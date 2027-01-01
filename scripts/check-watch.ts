// Checks Watch mode's plain logic: the reason an agent gave before each action, one line for each
// action, its files by part of the project, how fast the replay goes when it falls behind, and
// rebuilding a file as it was before an edit so the edit can be typed out.   Run: npm run check:watch
import type { TurnEvent, TurnNode } from '../shared/types.ts';
const { actsOf, areaOf, areasOf, before, changedLines, chatOf, glideAt, glideTime, importsOf, linksOf, matchFiles, noteFor, paceAt, paceFor, quoteFor, RATES, rateLabel, holdsAgent, reasonBefore, resolveImport, say, tipFor, typeTime, cmdTypeTime, readTime } = await import('../client/watch.ts');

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

// ---- your speed ----
ok('1× is the replay as it was', paceAt(0, 1) === paceFor(0) && paceAt(3, 1) === paceFor(3));
ok('½× plays at half the pace, and still catches up when behind', paceAt(0, 0.5) === 0.5 && paceAt(3, 0.5) > paceAt(0, 0.5));
ok('far behind or reduced motion: no animation at any speed', paceAt(6, 0.25) === 0 && paceAt(0, 2, true) === 0);
ok('only below 1× does the agent wait', holdsAgent(0.25) && holdsAgent(0.5) && !holdsAgent(1) && !holdsAgent(2));
ok('speeds read as people say them', RATES.map(rateLabel).join(' ') === '¼× ½× 1× 2×', RATES.map(rateLabel));

// ---- the box with the pointer ----
const tip = (e: TurnEvent, why = '') => tipFor({ key: 'k', turnId: 't', e: e as any, why }, cwd);
const tb = tip(tool('c', 'Bash', { command: 'npm   test', description: 'Run the tests' }), 'Checking the fix works.');
ok("a command shows itself, and its own description says what it does", tb.mono === true && tb.head === 'npm test' && tb.body === 'Run the tests', tb);
ok('a command with no description says why it ran', tip(tool('c', 'Bash', { command: 'ls' }), 'Looking around.').body === 'Looking around.');
const te = tip(tool('d', 'Edit', { file_path: '/repo/server/files.ts', old_string: 'a\nb', new_string: 'a\nc\nd' }), 'Now the fix.');
ok('an edit names the file, its lines in and out, and why', te.head === 'Changing server/files.ts' && te.count === '+2 −1' && te.body === 'Now the fix.', te);
ok('a write says writing, new file or not', tip(tool('w', 'Write', { file_path: '/repo/a.ts', content: 'x' })).head === 'Writing a.ts');
const tr = tip(tool('r', 'Read', { file_path: '/repo/client/App.tsx', offset: 40, limit: 31 }));
ok('a read names the file and the lines it reads', tr.head === 'Reading client/App.tsx' && tr.count === 'lines 40–70', tr);
ok('a whole-file read has no line range', tip(tool('r', 'Read', { file_path: '/repo/a.ts' })).count === undefined);
ok('a search shows what it looks for', tip(tool('g', 'Grep', { pattern: 'paceFor' })).count === '"paceFor"');
ok('a command types slower than code, a letter you can see at a time', cmdTypeTime(20) > typeTime(20) * 2 && cmdTypeTime(20) / 20 >= 40 && cmdTypeTime(10000) <= 5000);
ok('a short box stays at least 1.4s, a long one longer, never past 5s', readTime({ head: 'ls', body: '' }) === 1400 && readTime(te) > 1400 && readTime({ head: 'x', body: 'word '.repeat(200) }) === 5000, readTime(te));
ok('a long reason is cut to fit the box',tip(tool('r', 'Read', { file_path: '/repo/a.ts' }), 'x'.repeat(400)).body.length <= 160);

// ---- the pointer ----
ok('a short hop is quick, across the screen under a second', glideTime(20, 1) < 300 && glideTime(3000, 1) <= 950 && glideTime(600, 1) > glideTime(100, 1));
ok('behind: the pointer goes faster but still travels', glideTime(600, 3) < glideTime(600, 1) && glideTime(600, 3) > 100);
ok('no animation: no travel', glideTime(600, 0) === 0);
const A = { x: 0, y: 0 };
const B = { x: 400, y: 0 };
const mid = glideAt(A, B, 0.5);
ok('it starts where it is and ends on the target', JSON.stringify(glideAt(A, B, 0)) === JSON.stringify(A) && Math.abs(glideAt(A, B, 1).x - 400) < 1e-9 && Math.abs(glideAt(A, B, 1).y) < 1e-9, glideAt(A, B, 1));
ok('halfway is halfway along, bowed off the straight line', Math.abs(mid.x - 200) < 1e-9 && Math.abs(mid.y) > 10, mid);
ok('it eases in: the first tenth of the time covers little ground', glideAt(A, B, 0.1).x < 10, glideAt(A, B, 0.1));
ok('a target where it already is: it stays', JSON.stringify(glideAt(B, B, 0.4)) === JSON.stringify(B));

// ---- the file before an edit ----
const after = 'const a = 1;\nconst b = 3;\nexport { a, b };\n';
ok('an edit already made is undone', before(after, [{ before: 'const b = 2;', after: 'const b = 3;' }]) === 'const a = 1;\nconst b = 2;\nexport { a, b };\n');
ok('an edit not made yet leaves the file as it is', before(after, [{ before: 'const c = 1;', after: 'const c = 9;' }]) === after);
ok('several edits are undone newest first', before('x2 y2', [{ before: 'x', after: 'x1' }, { before: 'x1', after: 'x2' }]) === 'x y2');
ok('an edit that only deletes is left alone', before(after, [{ before: 'gone', after: '' }]) === after);

// ---- driving it yourself ----
const all = ['client/App.tsx', 'client/Watch.tsx', 'client/watch.ts', 'server/watcher.ts', 'README.md'];
ok('a file name that starts with what you typed comes first', matchFiles(all, 'watch')[0] === 'client/watch.ts' || matchFiles(all, 'watch')[0] === 'client/Watch.tsx', matchFiles(all, 'watch'));
ok('a folder match still counts, after name matches', matchFiles(all, 'client').length === 3 && matchFiles(all, 'app')[0] === 'client/App.tsx');
ok('nothing typed: nothing found', matchFiles(all, '  ').length === 0);
ok('changed lines are the new ones, numbered in the file as it is', JSON.stringify(changedLines('a\nb\nc', 'a\nB\nc\nd')) === '[2,4]', changedLines('a\nb\nc', 'a\nB\nc\nd'));
ok('no base, or the same: nothing changed', changedLines(undefined, 'x').length === 0 && changedLines('x', 'x').length === 0);
const qt = quoteFor({ path: 'src/a.ts', from: 3, to: 5, text: 'one\ntwo\nthree\n' });
ok('picked lines are quoted with their file and lines', qt.startsWith('About `src/a.ts` lines 3-5:') && qt.includes('```\none\ntwo\nthree\n```'), qt);
ok('one line says line, not lines', quoteFor({ path: 'a.ts', from: 2, to: 2, text: 'x' }).includes('line 2:'));

// ---- architecture ----
const src = `import { a } from './a';\nimport b from "../shared/b.ts";\nimport React from 'react';\nexport { c } from './deep/c';\nconst d = require('./d');\nconst e = await import('../../e');\n@import './style.css';`;
const imp = importsOf('client/x.tsx', src);
ok('relative imports are found and resolved', ['client/a', 'shared/b.ts', 'client/deep/c', 'client/d', 'client/style.css'].every((p) => imp.includes(p)), imp);
ok('packages and paths out of the project are left out', imp.length === 5, imp);
const set = new Set(['client/a.ts', 'client/deep/c/index.tsx', 'shared/b.ts', 'client/x.tsx', 'server/y.ts', 'lib/z.ts']);
ok('an import finds its file with the extension it left off', resolveImport('client/a', set) === 'client/a.ts');
ok('or the folder index it points at', resolveImport('client/deep/c', set) === 'client/deep/c/index.tsx');
ok('or the .ts behind a .js it wrote', resolveImport('lib/z.js', set) === 'lib/z.ts');
ok('a file not in the project is none', resolveImport('client/gone', set) === null);
const { uses, usedBy } = linksOf(new Map([['client/x.tsx', ['client/a', 'shared/b.ts', 'client/x']], ['server/y.ts', ['shared/b.ts']]]), set);
ok('what a file uses, without itself', JSON.stringify(uses.get('client/x.tsx')) === '["client/a.ts","shared/b.ts"]', uses.get('client/x.tsx'));
ok('and what uses a file', JSON.stringify(usedBy.get('shared/b.ts')) === '["client/x.tsx","server/y.ts"]', usedBy.get('shared/b.ts'));
const map = {
  summary: '',
  layers: [{ id: 'l', name: 'Logic', kind: 'logic', summary: '' }],
  items: [
    { id: 'app', layer: 'l', name: 'App', kind: 'component', path: 'client/App.tsx', summary: 'The whole window.' },
    { id: 'srv', layer: 'l', name: 'Server', kind: 'folder', path: 'server/', summary: 'Runs the agents.' },
  ],
  links: [],
  zoom: { app: { files: [{ path: 'shared/types.ts', summary: 'Shapes both sides share.' }], parts: [], at: 0 } },
  builtAt: 0,
} as any;
ok("a file's note is its piece's", noteFor(map, 'client/App.tsx') === 'App: The whole window.');
ok("a folder's note is its piece's, however its path ends", noteFor(map, 'server') === 'Server: Runs the agents.');
ok('else the note from where it was opened up', noteFor(map, 'shared/types.ts') === 'Shapes both sides share.');
ok('no map, or nothing said: no note', noteFor(null, 'client/App.tsx') === '' && noteFor(map, 'README.md') === '');

// ---- the chat ----
const chatTurns = [
  {
    id: 's1',
    prompt: 'Add a divide function',
    events: [
      { t: 'text', text: 'Reading ', partial: true },
      { t: 'text', text: 'math.ts first.' },
      tool('r', 'Read', { file_path: '/repo/src/math.ts' }),
      { t: 'thinking', text: 'hmm' },
      { t: 'you', text: 'also add tests', at: 1 },
      { t: 'text', text: 'Done.' },
    ],
    queued: [{ id: 'q1', prompt: 'then run them', position: { x: 0, y: 0 }, at: 2 }],
  },
] as unknown as TurnNode[];
const chat = chatOf(chatTurns);
ok('the chat is what you asked, what it said, what it did, in order', chat.map((c) => c.k).join() === 'you,says,act,you,says,you', chat.map((c) => c.k));
ok('its words still arriving are one message', chat[1].k === 'says' && chat[1].text === 'Reading math.ts first.', chat[1]);
const blocks = chatOf([{ id: 's2', prompt: '', events: [{ t: 'text', text: 'Ran the tests.' }, { t: 'thinking', text: 'ok' }, { t: 'text', text: '## Result' }] }] as unknown as TurnNode[]);
ok('two finished blocks of its words stay apart, so a heading still reads as one', blocks.length === 2 && blocks[1].k === 'says' && blocks[1].text === '## Result', blocks);
ok('its thinking is left out', !chat.some((c) => c.k === 'says' && c.text.includes('hmm')));
ok('a message waiting for the step to end says so', chat[5].k === 'you' && !!chat[5].waiting && chat[5].text === 'then run them', chat[5]);
ok("an action keeps the key the replay uses", chat[2].k === 'act' && chat[2].act.key === 's1:r');

// ---- the agent held at a slow speed (server/pace.ts) ----
const { dropHolds, setHold, waitHold } = await import('../server/pace.ts');
const wsA = {} as any;
const wsB = {} as any;
const took = async (id: string, signal?: AbortSignal) => {
  const t = Date.now();
  await waitHold(id, signal);
  return Date.now() - t;
};
ok('not held: a call goes at once', (await took('n1')) < 20);
setHold('n1', true, wsA);
setTimeout(() => setHold('n1', false, wsA), 300);
const held = await took('n1');
ok('held: a call waits until the hold is lifted', held >= 280 && held < 700, held);
setHold('n2', true, wsA);
setHold('n2', false, wsB);
setTimeout(() => dropHolds(wsA), 200);
const dropped = await took('n2');
ok("another screen can't lift your hold; your screen closing does", dropped >= 180 && dropped < 600, dropped);
setHold('n3', true, wsA);
const stop = new AbortController();
setTimeout(() => stop.abort(), 150);
const aborted = await took('n3', stop.signal);
ok('a stopped call stops waiting', aborted >= 130 && aborted < 500, aborted);
setHold('n3', false, wsA);

console.log(bad ? `\n${bad} failed` : '\nall passed');
process.exit(bad ? 1 : 0);
