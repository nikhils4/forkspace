import { checkTools } from './toolcheck.ts';
import { startToolUpdates, toolsInfo, updateTools } from './toolupdate.ts';
import { checkPreview } from './framecheck.ts';
import { mergeTodos, type TodoEdits } from './todomerge.ts';
import { forgetSent, slim } from '../shared/nodepatch.ts';
import { listModels } from './models.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { EFFORT_LEVELS, TODO_STATUSES, type Board, type EffortLevel, type Branch, type ClientMsg, type ServerMsg, type TurnNode, type TurnEvent, type FilesResult } from '../shared/types.ts';
import { openFolder } from './editor.ts';
import { listFiles, readFile } from './files.ts';
import { type MentionList, mentionList } from './mentions.ts';
import { importSessions, listImportable } from './importer.ts';
import { applyImport, checkFolder, exportWorkspace, lastLeftOut, readImport } from './transfer.ts';
import { applyUpdate, checkForUpdate, clearOldApp, currentBuild } from './updater.ts';
import { disableService, enableService, serviceStatus, startCommand } from './service.ts';
import { phoneAction, phoneHear, phoneNotify, phoneStatus, setPhoneHandler, setPhoneStatusHook, startPhoneLink } from './remote.ts';
import { installMacApp, macAppStatus, refreshMacApp, relaunchMacApp } from './macapp.ts';
import * as g from './git.ts';
import { checkToken, getToken, isLocalRequest } from './auth.ts';
import { capture, deleteShot, imageType, readShot, saveShot } from './shots.ts';
import { cleanRunScripts, cleanSetup, suggestSetup } from './scripts.ts';
import { attachTerminal, clearTerminal, closeBoardTerminals, closeTerminal, listTerminals, openTerminal, resizeTerminal, runInTerminal, runTagged, setTerminalEmitter, setTerminalPrHook, terminalSupported, writeTerminal } from './terminal.ts';
import { runList, setRunsEmit } from './runs.ts';
import { checkAttachments, deleteAttachment, saveAttachment } from './attachments.ts';
import { saveCheckpoint, world } from './runner.ts';
import { stepDiff, threadFiles, threadView } from './changes.ts';
import { explain, learnCard } from './explain.ts';
import { tour } from './tour.ts';
import { makeBoard, setAppEmit } from './apptools.ts';
import { askMap, buildMap, forgetAnswer, linkCheck, loadAnswers, loadMap, mapIsStale, saveFlow, zoomItem } from './codemap.ts';
import { fixPr, onPrRead, prSettled, relookNow, sayPr, recoverTeams, teamAction, teamTab } from './team.ts';
import { recoverSweeps, ruleAction, startSweeps, sweepAction } from './teamlearn.ts';
import { answer, endAll, isRunning, modeChanged, pruneBranches, queueMessage, runQueued, sayTo, setActivityHook, setEmitter, setNotifier, startTurn, stop, touch } from './runner.ts';
import { NOTES_ONLY, notesBlock, notesFor } from '../shared/notes.ts';
import { askAside, answerAside, dropAside } from './asides.ts';
import { ensureModel, speechStatus, transcribe } from './speech.ts';
import { readImageText, threadLabels, threadTitle, tidyDictation } from './tutor.ts';
import { noteAfterStep, noteWhenDone, refreshNote, setNotesEmit } from './threadnotes.ts';
import { addServer, cancelSignIn, connections, forget, removeServer, sessionAction, signIn, signOut } from './connections.ts';

/** The folder a Connections check runs in: the picked project, else the first project, else Home. */
const connectionsCwd = (boardId?: string) => (boardId && state.boards.find((b) => b.id === boardId)?.cwd) || (state.boards.find((b) => !b.home)?.cwd ?? state.boards[0]?.cwd);
import { deleteEntry, journalOf, setJournalEmit } from './journal.ts';
import { autoMerge } from './automerge.ts';
import { reviewAction, reviewStep } from './stepreview.ts';
import { linkPr, prAfterStep, prFromTerminal, refreshPr, setPrEmit, setPrHook, startPrWatch, trackPr } from './github.ts';
import { readKeys, watchKeys, writeKeys } from './keybindings.ts';
import { dropHolds, setHold } from './pace.ts';
import { CUSTOM_CSS, ensureCustomCss, findProjectIcon, iconType, readCustomCss, watchCustomCss } from './look.ts';
import { lastSave, getBoard, getBranch, getNode, getTurn, save, saveNow, state, subtree } from './store.ts';
import { ensureHome } from './home.ts';
import { carryOn, carryOnAll, tryAgain } from './carryon.ts';
import { lite } from '../shared/lite.ts';
import { cancelLogin, logIn, loginCode } from './login.ts';
import { apiKeyState, clearApiKey, loadApiKey, setApiKey } from './apikey.ts';
import { clearInbox, inboxState, inboxStep, setInbox, startInbox } from './inbox.ts';

// A saved API key is in place before any agent starts.
loadApiKey();
import { cloudForget, cloudKey, cloudOpen, cloudSetup, cloudState } from './cloud.ts';
import { addClock, pauseClock, setClocksEmit, snoozeClock, startClocks, stopClock } from './clocks.ts';
import { findPlaces, getWeather, setPlace, setWeatherEmit } from './weather.ts';
import { deleteRepeat, repeatEnded, runRepeat, saveRepeat, setRepeatsEmit, startRepeats, surface, takeBack } from './repeats.ts';
import { isQuiet } from '../shared/repeat.ts';
import { noteAgents, stopLeftovers } from './leftovers.ts';
import { startTopics } from './topics.ts';

const PORT = Number(process.env.PORT || process.env.FORKSPACE_PORT || 4747);
// Terminals and agents inherit this environment. Left as PORT, a dev server started there (Express
// and most others read PORT) would take Forkspace's port on IPv6, and localhost would open that app.
process.env.FORKSPACE_PORT = String(PORT);
delete process.env.PORT;
// Forkspace only opens on this Mac: it listens on loopback and turns away anything else.
const HOST = '127.0.0.1';
// dist/ sits at the package root; this file runs from server/ (dev) or build/server/ (published).
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = [path.resolve(HERE, '../dist'), path.resolve(HERE, '../../dist')].find((d) => fs.existsSync(d)) ?? path.resolve(HERE, '../dist');

// ---- static client ----
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

const macListeners = new Set<http.ServerResponse>();

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  // Only this Mac, talking to us directly. Not a tunnel, a proxy or another device.
  if (!isLocalRequest(req)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forkspace only opens on the Mac it runs on.');
    return;
  }
  if (url.pathname === '/api/local-token') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ token: getToken() }));
    return;
  }
  if (url.pathname === '/api/mac-events') {
    // The Mac app listens here to chime and notify.
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(': hi\n\n');
    macListeners.add(res);
    req.on('close', () => macListeners.delete(res));
    return;
  }
  if (url.pathname === '/custom.css') {
    res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' });
    res.end(readCustomCss());
    return;
  }
  if (url.pathname === '/api/check') {
    const ok = checkToken((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok }));
    return;
  }
  if (url.pathname.startsWith('/api/workspace/')) return workspaceApi(req, res, url);
  if (url.pathname.startsWith('/api/shots')) return shotsApi(req, res, url);
  if (url.pathname === '/api/board-icon') {
    // A project's own favicon or logo, found in its folder.
    if (!checkToken((req.headers.authorization ?? '').replace(/^Bearer /, ''))) return void (res.writeHead(401), res.end());
    const board = getBoard(url.searchParams.get('id') ?? '');
    const file = board ? findProjectIcon(board.cwd) ?? (board.repoRoot && board.repoRoot !== board.cwd ? findProjectIcon(board.repoRoot) : null) : null;
    if (!file) return void (res.writeHead(404, { 'cache-control': 'no-store' }), res.end());
    res.writeHead(200, { 'content-type': iconType(file), 'cache-control': 'private, max-age=600', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
    fs.createReadStream(file).pipe(res);
    return;
  }
  if (url.pathname === '/api/attachments') return attachApi(req, res, url);
  if (url.pathname === '/api/dictation') return dictationApi(req, res, url);
  let file = path.join(DIST, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (url.pathname.startsWith('/assets/')) {
      res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end('Not found');
      return;
    }
    file = path.join(DIST, 'index.html');
  }
  if (!fs.existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('Forkspace server is running. Build the client with `npm run build`, or use `npm run dev` and open http://localhost:5173');
    return;
  }
  const ext = path.extname(file);
  const hashed = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'content-type': TYPES[ext] || 'application/octet-stream',
    // Hashed bundles never change; everything else (index.html, sw.js, manifest) must revalidate.
    'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
});

// ---- moving a workspace between machines (files are too big for the socket) ----
function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('That file is too big.'));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

async function workspaceApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const json = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!checkToken((req.headers.authorization ?? '').replace(/^Bearer /, ''))) return json(401, { error: 'Sign in first.' });
  try {
    const route = url.pathname.slice('/api/workspace/'.length);
    if (route === 'export' && req.method === 'GET') {
      const { file: buf } = await exportWorkspace();
      const day = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="forkspace-${day}.forkspace"`,
        'content-length': buf.length,
        'cache-control': 'no-store',
      });
      return res.end(buf);
    }
    if (route === 'left-out' && req.method === 'GET') return json(200, lastLeftOut);
    if (route === 'import' && req.method === 'POST') return json(200, readImport(await readBody(req, 1024 * 1024 * 1024)));
    if (route === 'folder' && req.method === 'GET') {
      const p = (url.searchParams.get('path') ?? '').replace(/^~(?=$|\/)/, os.homedir());
      return json(200, { exists: checkFolder(p) });
    }
    if (route === 'apply' && req.method === 'POST') {
      const { id, folders, extras } = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8'));
      const r = await applyImport(String(id), folders ?? {}, extras !== false);
      for (const board of r.boards) broadcast({ type: 'board', board });
      for (const branch of r.branches) broadcast({ type: 'branch', branch });
      for (const node of r.nodes) broadcast({ type: 'node', node });
      if (r.repeats) broadcast({ type: 'repeats', list: state.repeats ?? [] });
      // The one to-do list shows in every project.
      if (r.todos) for (const board of state.boards) broadcast({ type: 'board', board });
      return json(200, r.results);
    }
    json(404, { error: 'Not found' });
  } catch (err: any) {
    json(400, { error: String(err?.message ?? err) });
  }
}

// ---- files attached to a prompt (uploaded before sending) ----
async function attachApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const json = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!checkToken((req.headers.authorization ?? '').replace(/^Bearer /, ''))) return json(401, { error: 'Sign in first.' });
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });
  try {
    json(200, saveAttachment(await readBody(req, 31 * 1024 * 1024), url.searchParams.get('name') ?? 'file'));
  } catch (err: any) {
    json(400, { error: String(err?.message ?? err) });
  }
}

// ---- dictation: what the project calls things, so misheard names get fixed ----
async function dictationContext(board: Board) {
  const files = await g.git(board.cwd, '-c', 'core.quotepath=off', 'ls-files').catch(() => '');
  const names = new Set<string>();
  for (const f of files.split('\n').slice(0, 3000)) {
    if (!f) continue;
    const parts = f.split('/');
    names.add(parts[parts.length - 1].replace(/\.[^.]+$/, ''));
    if (parts.length > 1) names.add(parts[parts.length - 2]);
  }
  const recent = state.nodes
    .filter((n): n is TurnNode => n.kind === 'turn' && n.boardId === board.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 6)
    .map((n) => n.prompt);
  return { names: [...names].slice(0, 300), recent };
}

// The recording, transcribed on this Mac by Whisper.
async function dictationApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const json = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!checkToken((req.headers.authorization ?? '').replace(/^Bearer /, ''))) return json(401, { error: 'Sign in first.' });
  // Asked when you first press the mic: that's when the model starts downloading.
  if (req.method === 'GET') {
    if (speechStatus().state === 'downloading') ensureModel();
    return json(200, speechStatus());
  }
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });
  try {
    const audio = await readBody(req, 40 * 1024 * 1024);
    const board = getBoard(url.searchParams.get('board') ?? '');
    const ctx = board ? await dictationContext(board) : { names: [], recent: [] };
    // Whisper reads the hint as earlier speech: the words it should expect, in plain sentences.
    const hint = [board ? `Project ${board.name}.` : '', ctx.recent.slice(0, 2).join(' ').slice(0, 300), ctx.names.slice(0, 60).join(', ')].filter(Boolean).join(' ');
    const heard = await transcribe(audio, { lang: url.searchParams.get('lang') ?? undefined, hint });
    if (heard === null) return json(200, { text: null, status: speechStatus() });
    // As Whisper wrote it: it punctuates, and the hint gives it the names. An AI pass on top took
    // 2 to 6 seconds for little change, so only the browser's own text gets one.
    return json(200, { text: heard });
  } catch (err: any) {
    json(400, { error: String(err?.message ?? err) });
  }
}

// ---- screenshots on steps (images are too big for the socket) ----
async function shotsApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const json = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!checkToken((req.headers.authorization ?? '').replace(/^Bearer /, ''))) return json(401, { error: 'Sign in first.' });
  try {
    // Notes: "Turn into text" reads an image without keeping it.
    if (req.method === 'POST' && url.pathname === '/api/shots/read') {
      const bytes = await readBody(req, 13 * 1024 * 1024);
      return json(200, { text: await readImageText(bytes, imageType(bytes), os.homedir()) });
    }
    // Notes: "Add image" keeps it in the note.
    if (req.method === 'POST' && url.pathname === '/api/shots' && url.searchParams.get('note')) {
      const note = getNode(url.searchParams.get('note')!);
      if (!note || note.kind !== 'note') return json(404, { error: 'Note not found' });
      const id = saveShot(await readBody(req, 13 * 1024 * 1024));
      note.images = [...(note.images ?? []), id].slice(-12);
      save();
      broadcast({ type: 'node', node: note });
      return json(200, { id });
    }
    if (req.method === 'POST' && url.pathname === '/api/shots') {
      const node = getTurn(url.searchParams.get('node') ?? '');
      if (!node) return json(404, { error: 'Step not found' });
      const id = saveShot(await readBody(req, 13 * 1024 * 1024));
      node.shots = [...(node.shots ?? []), id].slice(-12);
      save();
      broadcast({ type: 'node', node });
      return json(200, { id });
    }
    const id = url.pathname.split('/')[3] ?? '';
    const shot = req.method === 'GET' ? readShot(id) : null;
    if (!shot) return json(404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': shot.type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
    res.end(shot.bytes);
  } catch (err: any) {
    json(400, { error: String(err?.message ?? err) });
  }
}

/** Forget the screenshots of steps that are going away. */
const dropShots = (ids: Iterable<string>) => {
  for (const id of ids) {
    const n = getNode(id);
    for (const s of (n?.kind === 'turn' ? n.shots : n?.images) ?? []) deleteShot(s);
    if (n?.kind === 'turn') for (const a of n.attachments ?? []) a.kind === 'image' ? deleteShot(a.id) : deleteAttachment(a);
    // Screenshots the agent took while working, in its own calls and its sub-agents' calls.
    const inEvents = (list: TurnEvent[] = []): void => {
      for (const e of list) if (e.t === 'tool') (e.shots?.forEach(deleteShot), inEvents(e.sub));
    };
    if (n?.kind === 'turn') inEvents(n.events);
  }
};

// ---- websocket ----
// Agents can run commands on this machine, so every connection must come from it and carry the key
// (another web page open in your browser can't read the key).
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 8 * 1024 * 1024,
  verifyClient: ({ req }: { req: http.IncomingMessage }) => isLocalRequest(req) && checkToken(new URL(req.url || '/', 'http://x').searchParams.get('t')),
});
const clients = new Set<WebSocket>();

/** A branch's files, or the board's own folder ("main:<boardId>") when there's no thread yet. */
function filesOf(id: string): { board: Board; branch: Branch } {
  if (String(id).startsWith('main:')) {
    const board = getBoard(id.slice(5));
    if (!board) throw new Error('Board not found');
    return { board, branch: { id, boardId: board.id, cwd: board.cwd } };
  }
  const branch = getBranch(id);
  const board = branch && getBoard(branch.boardId);
  if (!branch || !board) throw new Error('Branch not found');
  return { board, branch };
}

// The http server's errors (like the port being busy) are re-emitted here; without a listener Node would crash.
wss.on('error', () => {});

// Heartbeat: drop sockets that stopped answering (a window that went to sleep), so they can't
// hold "someone is looking" and swallow notifications.
const alive = new Map<WebSocket, number>();
setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (now - (alive.get(c) ?? now) > 60_000) {
      c.terminate();
      continue;
    }
    try {
      c.ping();
    } catch {}
  }
}, 25_000).unref();

setInterval(() => {
  for (const r of macListeners) r.write(': ping\n\n');
}, 25_000).unref();

function broadcast(msg: ServerMsg) {
  if (clients.size) {
    const data = JSON.stringify(slim(msg));
    for (const c of clients) if (c.readyState === c.OPEN) c.send(data);
  } else forgetSent();
  phoneHear(msg, broadcast);
}
setEmitter(broadcast);
setPhoneStatusHook(() => broadcast({ type: 'phoneStatus' }));
startPhoneLink(broadcast);
// The phone's desktop actions run through the same handler as the desktop's (remote.ts picks which).
setPhoneHandler((msg) => handle(msg, null as unknown as WebSocket));
setRunsEmit((list) => broadcast({ type: 'runs', list }));
setRepeatsEmit((list) => broadcast({ type: 'repeats', list }));
// A timer or alarm rang: every open window shows it, and the Mac app chimes and shows a banner.
setClocksEmit(
  (list) => broadcast({ type: 'clocks', list }),
  (clock, note) => {
    broadcast({ type: 'ring', clock });
    const ev = `data: ${JSON.stringify({ ...note, id: `clock-${clock.id}-${clock.rang}`, kind: 'needs', url: '/' })}\n\n`;
    for (const r of macListeners) r.write(ev);
  },
);
setWeatherEmit((now, place) => broadcast({ type: 'weather', now, place }));
startClocks();
setAppEmit((board) => broadcast({ type: 'board', board }));
// The Home agent is there from the start, unless you removed it.
if (!state.noHome)
  void ensureHome()
    .then((board) => broadcast({ type: 'board', board }))
    .catch((e) => console.error('Could not add the Home agent:', e?.message ?? e));
ensureCustomCss();
watchCustomCss((at) => broadcast({ type: 'customCss', at }));
watchKeys((map) => broadcast({ type: 'keybindings', map }));
setNotesEmit(broadcast);
setJournalEmit(broadcast);
setPrEmit(broadcast);
setPrHook((b) => {
  void onPrRead(b)
    .catch(() => {})
    .then(() => autoMerge(b))
    .catch(() => {});
});
startPrWatch();
recoverTeams();
recoverSweeps();
startSweeps();
setActivityHook((node, final) => {
  if (!final) return;
  repeatEnded(node);
  inboxStep(node, 'finished');
  prAfterStep(node);
  // A done chat's summary stays in sync; the rest are written when opened.
  noteAfterStep(node);
  void reviewStep(node).catch(() => {});
});

const send = (ws: WebSocket, msg: ServerMsg) => ws.send(JSON.stringify(msg));

setTerminalEmitter(broadcast);
setTerminalPrHook(prFromTerminal);

// The Mac app hears every finish: it chimes, and shows a banner unless you're in its window.
// Browsers see a step finish or ask by themselves; what they can't see there is sent as a notice.
setNotifier((node, kind) => {
  if (kind === 'waiting') inboxStep(node, 'waiting');
  if (node.repeat) {
    if (kind === 'finished') repeatEnded(node);
    if (kind === 'finished' && isQuiet(node)) return;
    surface(node);
  }
  const board = getBoard(node.boardId);
  const short = node.prompt.replace(/\s+/g, ' ').slice(0, 90);
  const url = `/?board=${node.boardId}&node=${node.id}`;
  const note =
    kind === 'waiting'
      ? { title: `Needs you · ${board?.name ?? 'Forkspace'}`, body: node.pending ? `Allow ${node.pending.toolName}? ${short}` : short, tag: node.id, url }
      : { title: `${node.status === 'error' ? 'Failed' : 'Done'} · ${board?.name ?? 'Forkspace'}`, body: short, tag: node.id, url };
  const ev = `data: ${JSON.stringify({ ...note, id: node.id, kind: kind === 'waiting' ? 'needs' : node.status === 'error' ? 'failed' : 'done' })}\n\n`;
  for (const r of macListeners) r.write(ev);
  phoneNotify(node, kind);
  if (kind === 'waiting' ? node.status !== 'waiting' : (node.teamRole || node.fromReview) && node.status !== 'error') broadcast({ type: 'notice', id: node.id, kind: kind === 'waiting' ? 'needs' : 'done' });
});

wss.on('connection', (ws) => {
  clients.add(ws);
  alive.set(ws, Date.now());
  ws.on('pong', () => alive.set(ws, Date.now()));
  ws.on('error', () => ws.terminate());
  ws.on('close', () => alive.delete(ws));
  send(ws, { type: 'state', state: { ...state, nodes: state.nodes.map(lite) }, home: os.homedir(), build: BUILD, startCommand: startCommand(), customCss: CUSTOM_CSS, keybindings: readKeys() });
  ws.on('close', () => (clients.delete(ws), dropHolds(ws)));
  ws.on('message', async (raw) => {
    alive.set(ws, Date.now());
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof (msg as any).type !== 'string') return;
    const reqId = 'reqId' in msg ? msg.reqId : undefined;
    try {
      const data = await handle(msg, ws);
      if (reqId) send(ws, { type: 'reply', reqId, ok: true, data });
    } catch (err: any) {
      const error = String(err?.message ?? err);
      if (reqId) send(ws, { type: 'reply', reqId, ok: false, error });
      else send(ws, { type: 'toast', level: 'error', text: error });
    }
  });
});

const MODES = new Set(['default', 'acceptEdits', 'auto', 'plan', 'go', 'bypassPermissions']);
/** The longest set of your own instructions kept, for all agents or one project's. */
const INSTRUCTIONS = 8000;

/** Positions come from clients; never let a bad one into the saved state. */
const goodPos = (p: any): p is { x: number; y: number } => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

const expand = (p: string) => path.resolve(p.replace(/^~(?=$|\/)/, os.homedir()));

async function handle(msg: ClientMsg, currentWs: WebSocket): Promise<unknown> {
  switch (msg.type) {
    case 'ensureHome': {
      const board = await ensureHome();
      broadcast({ type: 'board', board });
      return board;
    }
    case 'createBoard':
      return makeBoard({ cwd: msg.cwd, name: msg.name, isolation: msg.isolation, permissionMode: MODES.has(msg.permissionMode) ? msg.permissionMode : 'default' });
    case 'updateBoard': {
      const board = getBoard(msg.id);
      if (!board) throw new Error('Board not found');
      const p = (msg.patch ?? {}) as Record<string, unknown>;
      if (typeof p.name === 'string' && p.name.trim()) board.name = p.name.trim().slice(0, 80);
      if (typeof p.permissionMode === 'string' && MODES.has(p.permissionMode) && p.permissionMode !== board.permissionMode) {
        board.permissionMode = p.permissionMode as Board['permissionMode'];
        modeChanged(board.id);
      }
      if ('protectedBranches' in p) {
        const list = Array.isArray(p.protectedBranches) ? (p.protectedBranches as unknown[]).map((b) => (typeof b === 'string' ? b.trim().slice(0, 100) : '')).filter(Boolean).slice(0, 40) : [];
        board.protectedBranches = list.length ? [...new Set(list)] : undefined;
      }
      if ('instructions' in p) board.instructions = typeof p.instructions === 'string' && p.instructions.trim() ? p.instructions.trim().slice(0, INSTRUCTIONS) : undefined;
      if ('model' in p) board.model = typeof p.model === 'string' && p.model.trim() ? p.model.trim().slice(0, 80) : undefined;
      if ('effort' in p) board.effort = EFFORT_LEVELS.includes(p.effort as EffortLevel) ? (p.effort as EffortLevel) : undefined;
      if ('team' in p) board.team = p.team === true || undefined;
      if ('autoFix' in p) board.autoFix = p.autoFix === false ? false : undefined;
      if ('autoMerge' in p) board.autoMerge = p.autoMerge === true || undefined;
      if ('planFirst' in p) board.planFirst = p.planFirst === true || undefined;
      if ('adversary' in p) board.adversary = p.adversary === false ? false : undefined;
      if ('reviewWhen' in p) board.reviewWhen = p.reviewWhen === 'step' ? 'step' : undefined;
      if ('checks' in p)
        board.checks = Array.isArray(p.checks)
          ? (p.checks as unknown[]).map((c) => (typeof c === 'string' ? c.trim().slice(0, 300) : '')).filter(Boolean).slice(0, 8)
          : undefined;
      if (board.checks && !board.checks.length) board.checks = undefined;
      // Setup runs by itself in every new agent's copy, so only ever from here (your own settings).
      if ('setupScripts' in p) board.setupScripts = cleanSetup(p.setupScripts);
      if ('runScripts' in p) board.runScripts = cleanRunScripts(p.runScripts);
      if (Array.isArray(p.subagents))
        board.subagents = (p.subagents as any[])
          .filter((a) => a && typeof a.name === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(a.name) && a.name !== 'adversary')
          .slice(0, 12)
          .map((a) => ({ name: a.name, description: String(a.description ?? '').slice(0, 400), prompt: String(a.prompt ?? '').slice(0, 6000), canEdit: a.canEdit === true }));
      if (p.learn && typeof p.learn === 'object') board.learn = { on: (p.learn as any).on !== false, level: (p.learn as any).level ?? 'growing' };
      if ('previewUrl' in p) {
        const u = typeof p.previewUrl === 'string' ? p.previewUrl.trim() : '';
        if (u && !/^https?:\/\/[^\s]+$/i.test(u)) throw new Error('Use a full address, like http://localhost:3000');
        board.previewUrl = u || undefined;
      }
      if (Array.isArray(p.groups)) {
        const seen = new Set<string>();
        board.groups = p.groups
          .filter((g: any) => g && typeof g.id === 'string' && typeof g.name === 'string' && g.name.trim() && !seen.has(g.id) && seen.add(g.id))
          .slice(0, 40)
          .map((g: any) => ({
            id: g.id.slice(0, 24),
            name: g.name.trim().slice(0, 40),
            ...(typeof g.symbol === 'string' && g.symbol.trim() ? { symbol: [...g.symbol.trim()].slice(0, 2).join('') } : {}),
            ...(g.closed === true ? { closed: true } : {}),
          }));
        if (!board.groups.length) board.groups = undefined;
        // Agents in a group that's gone go back to the project's list.
        const ids = new Set((board.groups ?? []).map((g) => g.id));
        for (const n of state.nodes)
          if (n.kind === 'turn' && n.boardId === board.id && n.group && !ids.has(n.group)) {
            n.group = undefined;
            broadcast({ type: 'node', node: n });
          }
      }
      // From a phone: what it changed, put into the list as it is now.
      if (p.todoEdits && typeof p.todoEdits === 'object') p.todos = mergeTodos(state.todos ?? [], p.todoEdits as TodoEdits);
      if (Array.isArray(p.todos)) {
        const seen = new Set<string>();
        // One list for all of Forkspace: a change from any project is everyone's list.
        state.todos = p.todos
          .filter((t: any) => t && typeof t.id === 'string' && typeof t.text === 'string' && t.text.trim() && !seen.has(t.id) && seen.add(t.id))
          .slice(0, 500)
          .map((t: any) => {
            const status = TODO_STATUSES.includes(t.status) ? t.status : t.done === true ? 'done' : undefined;
            const priority = [1, 2, 3, 4].includes(t.priority) ? t.priority : undefined;
            return { id: t.id.slice(0, 24), text: t.text.slice(0, 4000), done: status ? status === 'done' || undefined : t.done === true || undefined, status, priority, at: Number(t.at) || Date.now() };
          });
        save();
        for (const b of state.boards) if (b.id !== board.id) broadcast({ type: 'board', board: b });
      }
      if (Array.isArray(p.links))
        board.links = p.links
          .filter((l: any) => l && typeof l.id === 'string' && typeof l.source === 'string' && typeof l.target === 'string')
          .map((l: any) => ({ id: l.id, source: l.source, target: l.target }));
      save();
      broadcast({ type: 'board', board });
      return;
    }
    case 'deleteBoard': {
      closeBoardTerminals(msg.id);
      const ids = state.nodes.filter((n) => n.boardId === msg.id).map((n) => n.id);
      dropShots(ids);
      ids.forEach((id) => stop(id));
      state.nodes = state.nodes.filter((n) => n.boardId !== msg.id);
      await pruneBranches();
      if (getBoard(msg.id)?.home) state.noHome = true;
      state.boards = state.boards.filter((b) => b.id !== msg.id);
      if (state.repeats?.some((r) => r.boardId === msg.id)) {
        state.repeats = state.repeats.filter((r) => r.boardId !== msg.id);
        broadcast({ type: 'repeats', list: state.repeats });
      }
      save();
      broadcast({ type: 'boardDeleted', id: msg.id });
      return;
    }
    case 'clearBoard': {
      const board = getBoard(msg.id);
      if (!board) throw new Error('Board not found');
      const ids = state.nodes.filter((n) => n.boardId === msg.id).map((n) => n.id);
      ids.forEach((id) => stop(id));
      dropShots(ids);
      state.nodes = state.nodes.filter((n) => n.boardId !== msg.id);
      board.links = [];
      await pruneBranches();
      broadcast({ type: 'board', board });
      broadcast({ type: 'nodesDeleted', ids });
      return;
    }
    case 'send': {
      const attachments = checkAttachments(msg.attachments);
      // Notes you left on answers in this chat go with it, each under the part it's about.
      const notes = msg.parentId ? notesFor(getTurn, msg.parentId) : [];
      const typed = msg.prompt.trim() || (attachments.length ? `Take a look at the attached ${attachments.length === 1 ? 'file' : 'files'}.` : notes.length ? NOTES_ONLY : '');
      if (!typed) throw new Error('Empty prompt');
      const prompt = typed + notesBlock(notes);
      const sent = (id: string) => {
        for (const { node, c } of notes) Object.assign(c, { done: true, sentIn: id }), touch(node);
      };
      // Saved straight after the reply goes out: a save can take a few hundred ms in a big workspace, and you're waiting on the reply.
      const saveSoon = () => void setImmediate(saveNow);
      // Replying to a step that's still working: wait on it, then run as the next step.
      const parent = msg.parentId ? getTurn(msg.parentId) : undefined;
      if (parent && (parent.status === 'running' || parent.status === 'waiting')) {
        if (msg.fork) throw new Error('Wait for that step to finish before branching from it.');
        takeBack(parent);
        // It reads it straight away, so a step waiting on you ("tell me when you've logged in") can go on.
        if (sayTo(parent, prompt, attachments)) {
          sent(parent.id);
          prSettled(parent.branchId, undefined, true);
          saveSoon();
          return { id: parent.id, sent: true };
        }
        prSettled(parent.branchId, undefined, true);
        queueMessage(parent, prompt, goodPos(msg.position) ? msg.position : { x: parent.position.x, y: parent.position.y + 300 }, attachments);
        sent(parent.id);
        saveSoon();
        return { id: parent.id, queued: true };
      }
      const node = await startTurn(msg.boardId, msg.parentId, prompt, goodPos(msg.position) ? msg.position : { x: 0, y: 0 }, attachments, !!msg.fork, undefined, typeof msg.team === 'boolean' ? msg.team : undefined, undefined, undefined, undefined, undefined, !msg.parentId && Array.isArray(msg.also) ? msg.also.filter((x): x is string => typeof x === 'string') : undefined, msg.plan === 'plan' || msg.plan === 'build' ? msg.plan : undefined);
      if (parent) takeBack(node);
      sent(node.id);
      prSettled(node.branchId, undefined, true);
      saveSoon();
      return { id: node.id };
    }
    case 'warmStart': {
      const ids = [msg.boardId, ...(Array.isArray(msg.also) ? msg.also.filter((x): x is string => typeof x === 'string').slice(0, 6) : [])];
      for (const b of ids.map(getBoard)) if (b && !b.home && b.isolation === 'worktree' && b.repoRoot) void g.latestBase(b.repoRoot, g.FETCH_REUSE_MS).catch(() => {});
      return;
    }
    case 'stop':
      stop(msg.nodeId, true);
      return;
    case 'watchHold':
      if (typeof msg.nodeId === 'string') setHold(msg.nodeId, msg.on === true, currentWs);
      return;
    case 'team':
      await teamAction(msg.branchId, msg.action, msg.parallel === true);
      return;
    case 'teamRule':
      ruleAction(msg.boardId, msg.action, msg.id, msg.text);
      return;
    case 'sweep':
      await sweepAction(msg.boardId, msg.action);
      return;
    case 'teamTab':
      await teamTab(msg.branchId, msg.on, msg.reviewer);
      return;
    case 'closeBranch': {
      const br = getBranch(msg.branchId);
      if (!br) return;
      if (msg.closed) br.closed = true;
      else delete br.closed;
      broadcast({ type: 'branch', branch: br });
      save();
      return;
    }
    case 'prHide':
      prSettled(msg.branchId, String(msg.url));
      return;
    case 'reviewAction':
      if (!['skip', 'fix', 'again'].includes(msg.action)) throw new Error('Unknown review action');
      await reviewAction(String(msg.branchId), msg.action);
      return;
    case 'prFix':
      await fixPr(msg.branchId, undefined, typeof msg.url === 'string' ? msg.url : undefined);
      return;
    case 'prSay': {
      const attachments = checkAttachments(msg.attachments);
      const prompt = msg.prompt.trim() || (attachments.length ? `Take a look at the attached ${attachments.length === 1 ? 'file' : 'files'}.` : '');
      if (!prompt) throw new Error('Empty prompt');
      const r = await sayPr(msg.branchId, msg.url, prompt, attachments);
      if ('started' in r) {
        takeBack(r.started);
        prSettled(r.started.branchId, undefined, true);
        saveNow();
        return { id: r.started.id };
      }
      const to = r.to;
      return handle({ type: 'send', reqId: msg.reqId, boardId: to.boardId, parentId: to.id, prompt, position: { x: to.position.x, y: to.position.y + 300 }, attachments }, currentWs);
    }
    case 'unqueue': {
      const n = getTurn(msg.nodeId);
      if (n?.queued) {
        n.queued = n.queued.filter((q) => q.id !== msg.id);
        if (!n.queued.length) delete n.queued;
        touch(n);
      }
      return;
    }
    case 'sendQueued': {
      const n = getTurn(msg.nodeId);
      if (!n) throw new Error('Step not found');
      const node = await runQueued(n);
      return { id: node?.id };
    }
    case 'permission':
      answer(msg.nodeId, msg.requestId, msg.decision, msg.answers, msg.message);
      return;
    case 'upsertNote': {
      const n = msg.note as any;
      if (!n || typeof n.id !== 'string' || !goodPos(n.position)) throw new Error('That note has no valid position.');
      if (!getBoard(n.boardId)) throw new Error('Board not found');
      const i = state.nodes.findIndex((x) => x.id === n.id);
      if (i >= 0 && state.nodes[i].kind !== 'note') throw new Error('Only notes can be edited that way.');
      const num = (v: unknown, d: number) => (Number.isFinite(v) ? Math.max(40, Math.min(4000, v as number)) : d);
      const note = {
        kind: 'note' as const,
        id: n.id.slice(0, 40),
        boardId: n.boardId,
        text: typeof n.text === 'string' ? n.text.slice(0, 100_000) : '',
        color: typeof n.color === 'string' ? n.color.slice(0, 32) : '#fde68a',
        position: { x: n.position.x, y: n.position.y },
        width: num(n.width, 220),
        height: num(n.height, 160),
        createdAt: Number.isFinite(n.createdAt) ? n.createdAt : Date.now(),
        filed: n.filed === true ? true : undefined,
        updatedAt: Date.now(),
        from:
          n.from && typeof n.from.nodeId === 'string' && typeof n.from.rootId === 'string'
            ? { nodeId: n.from.nodeId.slice(0, 40), rootId: n.from.rootId.slice(0, 40), title: String(n.from.title ?? '').slice(0, 200) }
            : undefined,
        review: n.review === 'todo' || n.review === 'done' ? n.review : undefined,
        phone: typeof n.phone === 'string' && n.phone ? n.phone.slice(0, 60) : i >= 0 ? (state.nodes[i] as any).phone : undefined,
        // Only images this note already has: a client can remove one, never point at someone else's.
        images: Array.isArray(n.images) ? n.images.filter((x: unknown) => typeof x === 'string' && (i >= 0 ? ((state.nodes[i] as any).images ?? []).includes(x) : false)) : (i >= 0 ? (state.nodes[i] as any).images : undefined),
      };
      // Images taken out of the note are deleted.
      if (i >= 0) for (const old of (state.nodes[i] as any).images ?? []) if (!note.images?.includes(old)) deleteShot(old);
      if (i >= 0) state.nodes[i] = note;
      else state.nodes.push(note);
      save();
      broadcast({ type: 'node', node: note });
      return;
    }
    case 'move':
      for (const m of msg.moves) {
        const n = getNode(m.id);
        if (!n || !goodPos(m.position)) continue;
        n.position = m.position;
        if (n.kind === 'note' && m.width) {
          n.width = m.width;
          n.height = m.height;
        }
        broadcast({ type: 'node', node: n });
      }
      save();
      return;
    case 'deleteNodes': {
      const ids = new Set(msg.ids.flatMap(subtree));
      for (const id of ids) if (isRunning(id)) stop(id);
      dropShots(ids);
      state.nodes = state.nodes.filter((n) => !ids.has(n.id));
      for (const b of state.boards) {
        const before = b.links.length;
        b.links = b.links.filter((l) => !ids.has(l.source) && !ids.has(l.target));
        if (b.links.length !== before) broadcast({ type: 'board', board: b });
      }
      // A branch whose head was deleted goes back to its newest remaining turn.
      for (const br of state.branches) {
        if (br.headNodeId && ids.has(br.headNodeId)) {
          const left = state.nodes.filter((n) => n.kind === 'turn' && n.branchId === br.id).sort((a, b) => b.createdAt - a.createdAt);
          // The worktree still holds the deleted step's files. Leave it, so the next reply
          // starts a fresh copy from the remaining step's checkpoint instead.
          br.headNodeId = br.worktree ? undefined : left[0]?.id;
          broadcast({ type: 'branch', branch: br });
        }
      }
      await pruneBranches();
      broadcast({ type: 'nodesDeleted', ids: [...ids] });
      return;
    }
    case 'openEditor': {
      const turn = getTurn(msg.nodeId);
      const dir = turn ? getBranch(turn.branchId)?.cwd : undefined;
      if (!dir) throw new Error('No folder for that turn');
      return openFolder(dir);
    }
    case 'diff': {
      const turn = getTurn(msg.nodeId);
      const board = turn && getBoard(turn.boardId);
      const branch = turn && getBranch(turn.branchId);
      if (!turn?.baseCommit || !board?.repoRoot || !branch) return '';
      const dir = branch.worktree ?? branch.cwd;
      // Only what this thread did itself: not another agent in the same folder, not commits that
      // came in from main, not the thread it was forked from (see changes.ts).
      if (!msg.whole) return stepDiff(world, turn);
      const view = await threadView(world, turn);
      // The count on the agent's header is this same diff's, so the two always agree.
      const c = branch.changes;
      if (view.stat && branch.headNodeId === turn.id && (c?.files !== view.stat.files || c?.insertions !== view.stat.insertions || c?.deletions !== view.stat.deletions)) {
        branch.changes = view.stat;
        save();
        broadcast({ type: 'branch', branch });
      }
      return view.diff;
    }
    case 'explain': {
      if (!['changes', 'file', 'thread'].includes(msg.scope)) throw new Error('Unknown kind of explanation');
      return explain(String(msg.nodeId), msg.scope, typeof msg.file === 'string' ? msg.file : undefined, msg.fresh === true);
    }
    case 'tour':
      return tour(String(msg.nodeId), msg.fresh === true);
    case 'learnCard':
      if (!['got', 'clear', 'again'].includes(msg.what)) throw new Error('Unknown action');
      return learnCard(String(msg.nodeId), String(msg.eventId), msg.what);
    case 'listSessions': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      return listImportable(board);
    }
    case 'importSessions': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      const created = await importSessions(board, msg.sessionIds, msg.at);
      for (const c of created) {
        broadcast({ type: 'branch', branch: c.branch });
        for (const n of c.nodes) broadcast({ type: 'node', node: n });
      }
      broadcast({ type: 'board', board });
      return created.map((c) => ({ branchId: c.branch.id, head: c.branch.headNodeId, turns: c.nodes.length, left: c.left }));
    }
    case 'serviceStatus':
      return serviceStatus();
    case 'phone':
      return msg.action ? phoneAction({ action: msg.action, relay: msg.relay, id: msg.id }) : phoneStatus();
    case 'macAppStatus':
      return macAppStatus();
    case 'macAppInstall':
      return installMacApp(PORT);
    case 'macAppRelaunch':
      // Answer first: the app asking is the one about to close.
      setTimeout(() => relaunchMacApp(PORT).catch((err) => console.warn(`Could not restart the Mac app: ${err?.message ?? err}`)), 200);
      return true;
    case 'serviceEnable':
      return enableService(PORT, () => {
        lastSave();
        endAll();
        for (const c of clients) c.close(1012, 'Moving to the background');
        server.close();
      });
    case 'serviceDisable':
      return disableService();
    case 'updateInfo':
      return checkForUpdate(!!msg.force);
    case 'toolsInfo':
      return toolsInfo(!!msg.fresh);
    case 'updateTools':
      return updateTools();
    case 'toolsAuto':
      state.toolsAutoOff = msg.on ? undefined : true;
      save();
      return toolsInfo();
    case 'applyUpdate': {
      const busy = state.nodes.filter((n): n is TurnNode => n.kind === 'turn' && (n.status === 'running' || n.status === 'waiting'));
      if (busy.length) {
        const root = (n: TurnNode) => {
          for (let i = 0; i < 500 && n.parentId; i++) n = (getNode(n.parentId) as TurnNode | undefined) ?? n;
          return n;
        };
        const names = [...new Set(busy.map((n) => { const r = root(n); return r.title || r.prompt.slice(0, 40); }))];
        throw new Error(`${names.length === 1 ? 'An agent is' : `${names.length} agents are`} still working: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}. Stop ${names.length === 1 ? 'it' : 'them'} in Settings, then update.`);
      }
      // Every step and any failure goes to the log too, so a stuck update is never a mystery.
      console.log(`  Update: started from ${msg.setAside ? 'Settings (setting edits aside)' : 'Settings'}`);
      return applyUpdate(
        !!msg.setAside,
        (stage, extra) => (console.log(`  Update: ${stage}${extra?.error ? ` (${extra.error})` : ''}`), broadcast({ type: 'updateProgress', stage, ...extra })),
        () => {
          lastSave();
          for (const c of clients) c.close(1012, 'Restarting after update');
          server.close();
        },
      ).catch((e: any) => {
        console.log(`  Update failed: ${e?.message ?? e}`);
        throw e;
      });
    }
    case 'tidyDictation': {
      const text = String(msg.text ?? '').slice(0, 6000);
      const board = getBoard(msg.boardId);
      if (!text.trim() || !board || text.trim().split(/\s+/).length < 3) return { text };
      try {
        return { text: await tidyDictation(text, { before: String(msg.before ?? ''), board: board.name, ...(await dictationContext(board)) }, board.cwd) };
      } catch {
        return { text };
      }
    }
    case 'refreshNote': {
      if (!getBranch(msg.branchId)) throw new Error('Thread not found');
      void refreshNote(msg.branchId, msg.mode === 'sync' ? 'sync' : 'rewrite');
      return { ok: true };
    }
    case 'connections':
      return connections(connectionsCwd(msg.boardId), !!msg.fresh);
    case 'connection': {
      const cwd = connectionsCwd(msg.boardId);
      const name = String(msg.name ?? '');
      switch (msg.action) {
        case 'reconnect':
        case 'on':
        case 'off':
          return sessionAction(cwd, name, msg.action);
        case 'signIn': {
          const r = await signIn(cwd, name);
          forget(cwd);
          return r;
        }
        case 'cancelSignIn':
          cancelSignIn();
          return { ok: true };
        case 'signOut':
          await signOut(cwd, name);
          return connections(cwd, true);
        case 'remove':
          await removeServer(cwd, name, String(msg.scope ?? ''));
          return connections(cwd, true);
        case 'add':
          if (!msg.add) throw new Error('Nothing to add.');
          await addServer(cwd, msg.add);
          return connections(cwd, true);
      }
      throw new Error('Unknown action.');
    }
    case 'journal':
      return journalOf(typeof msg.boardId === 'string' ? msg.boardId : undefined, typeof msg.q === 'string' ? msg.q : undefined);
    case 'learnMode':
      state.learnOff = msg.on ? undefined : true;
      save();
      broadcast({ type: 'learnMode', on: !state.learnOff });
      return { ok: true };
    case 'carryMode':
      state.carryOff = msg.on ? undefined : true;
      save();
      broadcast({ type: 'carryMode', on: !state.carryOff });
      return { ok: true };
    case 'instructions':
      state.instructions = typeof msg.text === 'string' && msg.text.trim() ? msg.text.trim().slice(0, INSTRUCTIONS) : undefined;
      save();
      broadcast({ type: 'instructions', text: state.instructions ?? '' });
      return { ok: true };
    case 'setKeybindings': {
      const map = writeKeys(msg.map);
      broadcast({ type: 'keybindings', map });
      return { ok: true };
    }
    case 'carryOn':
      return { id: (await carryOn(msg.nodeId)).id };
    case 'cloud': {
      // Only this computer's own Forkspace sets up a server: never the cloud one itself.
      if (process.env.FORKSPACE_IN_CONTAINER === '1') return { inCloud: true };
      if (msg.action === 'setup') return cloudSetup(String(msg.host ?? ''));
      if (msg.action === 'open') return cloudOpen();
      if (msg.action === 'key' || msg.action === 'makeKey') return cloudKey(msg.action === 'makeKey');
      if (msg.action === 'forget') return cloudForget(), cloudState();
      return cloudState();
    }
    case 'apiKey':
      return msg.action === 'set' ? setApiKey(String(msg.key ?? '')) : msg.action === 'clear' ? clearApiKey() : apiKeyState();
    case 'taskInbox':
      return msg.action === 'set' ? setInbox(String(msg.url ?? ''), String(msg.token ?? '')) : msg.action === 'clear' ? clearInbox() : inboxState();
    case 'logIn':
      return logIn();
    case 'loginCode':
      return loginCode(String(msg.code ?? '')), {};
    case 'cancelLogin':
      return cancelLogin(), {};
    case 'tryAgain':
      if (msg.model && getTurn(msg.nodeId)) await handle({ type: 'updateBoard', id: getTurn(msg.nodeId)!.boardId, patch: { model: msg.model === 'default' ? undefined : msg.model } } as ClientMsg, currentWs);
      return { id: (await tryAgain(msg.nodeId)).id };
    case 'deleteJournal':
      deleteEntry(String(msg.id));
      return { ok: true };
    case 'files': {
      const { board, branch } = filesOf(msg.branchId);
      // Home is your whole home folder: there's no codebase to list.
      if (board.home) return { root: board.cwd, files: [], changed: [], truncated: false, git: false } satisfies FilesResult;
      return listFiles(board, branch);
    }
    case 'mentionFiles': {
      const { board, branch } = filesOf(msg.branchId);
      // Home is your whole home folder: too big to list.
      if (board.home) return { paths: [], truncated: false } satisfies MentionList;
      return mentionList(branch.cwd, typeof msg.q === 'string' ? msg.q : undefined);
    }
    case 'readFile': {
      const { board, branch } = filesOf(msg.branchId);
      // A card can name a file in another of your projects (the Home agent works across them): read it from there.
      const other = path.isAbsolute(msg.path) && state.boards.filter((b) => !b.home && msg.path.startsWith(b.cwd + path.sep)).sort((a, b) => b.cwd.length - a.cwd.length)[0];
      if (other) return readFile(other, { id: '', boardId: other.id, cwd: other.cwd }, path.relative(other.cwd, msg.path));
      return readFile(board, branch, msg.path);
    }
    case 'ping':
      return 'pong';
    case 'termSettings':
      return { supported: terminalSupported() };
    case 'scripts': {
      // The project's run scripts (package.json), for one-tap buttons over the terminal.
      const board = getBoard(msg.boardId);
      const dir = (msg.branchId && getBranch(msg.branchId)?.cwd) || board?.cwd;
      if (!dir) return [];
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        const lock = (f: string) => fs.existsSync(path.join(board?.repoRoot ?? dir, f)) || fs.existsSync(path.join(dir, f));
        const pm = lock('pnpm-lock.yaml') ? 'pnpm' : lock('yarn.lock') ? 'yarn' : lock('bun.lockb') || lock('bun.lock') ? 'bun' : 'npm';
        return Object.keys(pkg.scripts ?? {}).map((name) => ({ name, cmd: pm === 'npm' && !['start', 'test'].includes(name) ? `npm run ${name}` : `${pm} ${name}` }));
      } catch {
        return [];
      }
    }
    case 'setupHint': {
      const board = getBoard(msg.boardId);
      return board ? suggestSetup(board.cwd, ...(board.repoRoot ? [board.repoRoot] : [])) : null;
    }
    case 'labelThread': {
      // Labels for the thread's map, once per step and branch, in one small call per thread.
      const root = getTurn(msg.rootId);
      if (!root || labelling.has(root.id)) return null;
      const all: TurnNode[] = [];
      const walk = (t: TurnNode) => {
        all.push(t);
        for (const n of state.nodes) if (n.kind === 'turn' && n.parentId === t.id) walk(n);
      };
      walk(root);
      const steps = all.filter((t) => !t.label && t.status !== 'running' && t.status !== 'waiting');
      const firsts = new Map<string, TurnNode>();
      for (const t of [...all].sort((a, b) => a.createdAt - b.createdAt)) if (!firsts.has(t.branchId)) firsts.set(t.branchId, t);
      const branches = [...firsts.entries()].filter(([id]) => !getBranch(id)?.purpose).map(([id, t]) => ({ id, first: t.prompt }));
      if (!steps.length && !branches.length) return null;
      labelling.add(root.id);
      const cwd = getBranch(root.branchId)?.cwd ?? getBoard(root.boardId)?.cwd ?? os.homedir();
      void threadLabels(
        steps.slice(0, 40).map((t) => ({ id: t.id, branch: t.branchId, prompt: t.prompt, did: lastSaid(t) })),
        branches,
        cwd,
      )
        .then((r) => {
          for (const t of steps) if (r.steps[t.id]) (t.label = r.steps[t.id]), broadcast({ type: 'node', node: t });
          for (const b of branches) {
            const br = getBranch(b.id);
            if (br && r.branches[b.id]) (br.purpose = r.branches[b.id]), broadcast({ type: 'branch', branch: br });
          }
          save();
        })
        .finally(() => labelling.delete(root.id));
      return null;
    }
    case 'runTask': {
      const root = getTurn(msg.nodeId);
      const board = root && getBoard(root.boardId);
      if (!root || !board) throw new Error('That task is gone.');
      const branch = getBranch(msg.branchId);
      const t = runTagged(board.id, branch?.boardId === board.id ? branch.cwd : board.cwd, branch?.boardId === board.id ? branch.id : undefined, `run:${root.id}`, msg.cmd);
      broadcast({ type: 'termShow', boardId: board.id, branchId: t.branchId, id: t.id });
      return t;
    }
    case 'runIn': {
      const root = getTurn(msg.rootId);
      if (!root) throw new Error('That task is gone.');
      return runInTerminal(msg.id, String(msg.cmd ?? ''), root.id, typeof msg.ident === 'string' ? msg.ident : undefined);
    }
    case 'runList':
      return runList();
    case 'termClear':
      clearTerminal(msg.id);
      return;
    case 'termOpen':
    case 'termList':
    case 'termAttach':
    case 'termInput':
    case 'termResize':
    case 'termClose': {
      if (msg.type === 'termOpen') {
        const board = getBoard(msg.boardId);
        if (!board) throw new Error('Board not found');
        const branch = msg.branchId ? getBranch(msg.branchId) : undefined;
        return openTerminal(board.id, branch?.boardId === board.id ? branch.cwd : board.cwd, branch?.id, msg.cols, msg.rows, msg.tag);
      }
      if (msg.type === 'termList') return listTerminals(msg.boardId);
      if (msg.type === 'termAttach') return attachTerminal(msg.id);
      if (msg.type === 'termInput') return writeTerminal(msg.id, msg.data);
      if (msg.type === 'termResize') return resizeTerminal(msg.id, msg.cols, msg.rows);
      return closeTerminal(msg.id);
    }
    case 'previewCheck':
      // The cloud Forkspace can't see the apps on your own computer: say nothing rather than "not running".
      if (process.env.FORKSPACE_IN_CONTAINER === '1') return { up: true };
      return checkPreview(String(msg.url ?? '').slice(0, 2000));
    case 'captureShot': {
      const t = getTurn(msg.nodeId);
      const board = t && getBoard(t.boardId);
      if (!t || !board) throw new Error('Step not found');
      if (!board.previewUrl) throw new Error('Set your app\'s address in board settings first.');
      const id = await capture(board.previewUrl);
      t.shots = [...(t.shots ?? []), id].slice(-12);
      save();
      broadcast({ type: 'node', node: t });
      return { id };
    }
    case 'removeShot': {
      const t = getTurn(msg.nodeId);
      if (!t || !t.shots?.includes(msg.shotId)) return;
      t.shots = t.shots.filter((s) => s !== msg.shotId);
      deleteShot(msg.shotId);
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'linkPr':
      return (await linkPr(msg.branchId, msg.url, typeof msg.drop === 'string' ? msg.drop : undefined, true)) ?? null;
    case 'trackPr':
      trackPr(String(msg.branchId), String(msg.url), !!msg.on);
      return;
    case 'refreshPr':
      relookNow(typeof msg.url === 'string' ? msg.url : undefined);
      return (await refreshPr(msg.branchId, typeof msg.url === 'string' ? msg.url : undefined)) ?? null;
    case 'setTitle': {
      const t = getTurn(msg.nodeId);
      if (!t) throw new Error('Step not found');
      t.title = String(msg.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || undefined;
      t.named = !!t.title || undefined;
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'setShelf': {
      const t = getTurn(msg.nodeId);
      if (!t || t.parentId) throw new Error('That agent is gone.');
      if (msg.to !== 'active' && msg.to !== 'idle') throw new Error('Active or Idle only.');
      t.shelf = { to: msg.to, at: Date.now() };
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'saveRepeat':
      return saveRepeat(msg.repeat);
    case 'deleteRepeat':
      deleteRepeat(String(msg.id));
      return;
    case 'clockAdd':
      return addClock(msg.clock);
    case 'clockStop':
      return void stopClock(String(msg.id), !!msg.remove);
    case 'clockPause':
      return pauseClock(String(msg.id));
    case 'clockSnooze':
      return snoozeClock(String(msg.id), Number(msg.minutes));
    case 'weatherFind':
      return findPlaces(String(msg.q ?? ''));
    case 'weatherSet':
      return void setPlace(msg.place && typeof msg.place === 'object' ? msg.place : null);
    case 'weatherGet':
      return getWeather();
    case 'nodeEvents': {
      // A chat opened: the history its window was sent without.
      const out: Record<string, TurnNode['events']> = {};
      for (const id of Array.isArray(msg.ids) ? msg.ids.slice(0, 500) : []) {
        const n = getTurn(String(id));
        if (n) out[n.id] = n.events;
      }
      return out;
    }
    case 'runRepeat':
      return { id: (await runRepeat(String(msg.id))).id };
    case 'setComments': {
      const t = getTurn(msg.nodeId);
      if (!t) throw new Error('Step not found');
      const list = Array.isArray(msg.comments) ? msg.comments.slice(0, 100) : [];
      const clean = list
        .filter((c) => c && typeof c.text === 'string' && c.text.trim())
        .map((c) => ({ id: String(c.id ?? '').replace(/[^\w-]/g, '').slice(0, 24) || Math.random().toString(36).slice(2, 10), text: c.text.trim().slice(0, 4000), at: Number(c.at) || Date.now(), ...(c.done ? { done: true } : {}),
          ...(typeof c.path === 'string' && c.path ? { path: c.path.slice(0, 400) } : {}),
          ...(Number.isInteger(c.line) && c.line! > 0 ? { line: c.line } : {}),
          ...(typeof c.code === 'string' && c.code ? { code: c.code.slice(0, 300) } : {}),
          ...(typeof c.quote === 'string' && c.quote.trim() ? { quote: c.quote.trim().slice(0, 2000) } : {}),
          ...(typeof c.sentIn === 'string' && c.sentIn ? { sentIn: c.sentIn.slice(0, 24) } : {}),
        }));
      t.comments = clean.length ? clean : undefined;
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'askAside': {
      const t = getTurn(msg.nodeId);
      if (!t) throw new Error('Step not found');
      const question = String(msg.question ?? '').trim();
      const files = checkAttachments(msg.attachments);
      if (!question && !files.length) throw new Error('Ask a question.');
      return askAside(t, String(msg.quote ?? '').trim(), question, msg.root ? String(msg.root) : undefined, files);
    }
    case 'dropAside': {
      const t = getTurn(msg.nodeId);
      if (t) dropAside(t, String(msg.id), !!msg.all);
      return;
    }
    case 'asideAnswer':
      answerAside(String(msg.id), String(msg.requestId), msg.decision, msg.answers, msg.message);
      return;
    case 'mapGet': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      const map = loadMap(board.id);
      const head = board.repoRoot ? await g.git(board.cwd, 'rev-parse', 'HEAD').catch(() => undefined) : undefined;
      return { map, stale: map ? await mapIsStale(board, map) : false, answers: loadAnswers(board.id), head };
    }
    case 'mapZoom': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      return zoomItem(board, String(msg.itemId ?? ''), (text) => broadcast({ type: 'mapProgress', boardId: board.id, text }));
    }
    case 'mapForget': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      forgetAnswer(board.id, Number(msg.at));
      return { ok: true };
    }
    case 'mapBuild': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      if (board.home) throw new Error("Home isn't a codebase, so it has no map.");
      const map = await buildMap(board, (text) => broadcast({ type: 'mapProgress', boardId: board.id, text }));
      return { map, stale: false };
    }
    case 'mapAsk': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      const map = loadMap(board.id);
      if (!map) throw new Error('Draw the map first.');
      const q = String(msg.question ?? '').trim();
      if (!q) throw new Error('Ask a question.');
      return askMap(board, map, q, (text) => broadcast({ type: 'mapProgress', boardId: board.id, text }), Number(msg.replace) || undefined);
    }
    case 'mapSave': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      const name = typeof msg.name === 'string' ? msg.name.trim() : '';
      return saveFlow(board.id, Number(msg.at), name || null);
    }
    case 'mapCheck': {
      const board = getBoard(msg.boardId);
      if (!board) throw new Error('Board not found');
      if (!getTurn(String(msg.nodeId))) throw new Error('Step not found');
      return linkCheck(board.id, Number(msg.at), String(msg.nodeId));
    }
    case 'keep': {
      // Lands a task's work in your own folder: everything from where the task started to how its
      // copy looks now. Committed only when you ask, as you, with your message.
      const tip = getTurn(msg.nodeId);
      const board = tip && getBoard(tip.boardId);
      const branch = tip && getBranch(tip.branchId);
      if (!tip || !board || !branch) throw new Error('Task not found');
      if (!board.repoRoot) throw new Error('Keep works for projects in git.');
      let root: TurnNode = tip;
      for (let p: TurnNode | undefined = tip; p; p = p.parentId ? getTurn(p.parentId) : undefined) {
        if (isRunning(p.id)) throw new Error('It is still working. Wait for it to finish, or stop it first.');
        root = p;
      }
      const base = root.baseCommit;
      if (!base) throw new Error('This task has no recorded starting point, so there is nothing to keep.');
      const dir = branch.worktree ?? board.repoRoot;
      const snap = await g.snapshot(dir);
      // Kept before: what's in your folder already isn't brought over twice, and what's committed isn't committed twice.
      const there = async (ref?: string) => (ref && (await g.git(dir, 'cat-file', '-e', `${ref}^{commit}`).then(() => true, () => false)) ? ref : undefined);
      const landed = (await there(root.kept?.snap)) ?? base;
      const from = (await there(root.kept?.from)) ?? base;
      let files = (await g.git(dir, '-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', from, snap)).split('\n').filter(Boolean);
      // A folder shared with other agents: keep only the files this task changed itself, never
      // what someone else changed there meanwhile.
      if (!branch.worktree) {
        const own = new Set<string>();
        let seen = '';
        for (let p: TurnNode | undefined = tip; p; p = p.parentId ? getTurn(p.parentId) : undefined) {
          if (p.branchId === seen) continue;
          seen = p.branchId;
          for (const f of await threadFiles(world, p)) own.add(f);
        }
        files = files.filter((f) => own.has(f));
      }
      if (!files.length) throw new Error(root.kept?.commit ? `Nothing new since ${root.kept.commit}.` : 'There are no changes to keep.');
      if (branch.worktree) {
        try {
          await g.layPatch(board.repoRoot, dir, landed, snap);
        } catch (e: any) {
          const why = String(e?.stderr || e?.message || '').split('\n').find((l: string) => l.trim()) ?? '';
          throw new Error(`These changes don't fit your folder as it is now${why ? ` (${why.replace(/^error:\s*/, '')})` : ''}. Commit or stash your own edits there, then try again.`);
        }
      }
      let commit: string | undefined;
      if (msg.mode === 'commit') {
        const message = msg.message?.trim() || (root.title || root.prompt).split('\n')[0].slice(0, 72);
        await g.git(board.repoRoot, 'add', '-A', '--', ...files);
        await g.git(board.repoRoot, 'commit', '-q', '-m', message, '--', ...files);
        commit = await g.git(board.repoRoot, 'rev-parse', '--short', 'HEAD');
      }
      root.kept = { at: Date.now(), mode: msg.mode, commit, files: files.length, snap, from: commit ? snap : from };
      // The agent stays open: only you close it. Leaving the work in the folder it's already in is the
      // one choice here that says "Close task".
      if (msg.mode === 'folder' && !branch.worktree) {
        root.completed = true;
        root.doneBy = { at: Date.now(), how: 'Keep, leave in folder' };
        noteWhenDone(root);
      }
      save();
      broadcast({ type: 'node', node: root });
      return root.kept;
    }
    case 'setTaskGroup': {
      const t = getTurn(msg.nodeId);
      if (!t) throw new Error('Task not found');
      const g = typeof msg.group === 'string' ? msg.group : '';
      if (g && !getBoard(t.boardId)?.groups?.some((x) => x.id === g)) throw new Error('That group is gone.');
      t.group = g || undefined;
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'setTaskMemo': {
      const t = getTurn(msg.nodeId);
      if (!t) throw new Error('Task not found');
      const memo = typeof msg.memo === 'string' ? msg.memo.replace(/\s+$/, '').slice(0, 4000) : '';
      t.memo = memo.trim() ? memo : undefined;
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'setStart': {
      // Where a thread's tree starts. Only hides the steps above; Keep still covers all of them.
      const root = getTurn(msg.rootId);
      if (!root) throw new Error('Task not found');
      root.startAt = msg.stepId && msg.stepId !== root.id ? msg.stepId : undefined;
      save();
      broadcast({ type: 'node', node: root });
      return;
    }
    case 'setDiscarded': {
      // Discarding only puts a task away: it stays in History, code and all, until deleted for good.
      const t = getTurn(msg.nodeId);
      if (!t) throw new Error('Task not found');
      t.discarded = msg.discarded ? Date.now() : undefined;
      t.completed = msg.discarded;
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'setCompleted': {
      const t = getTurn(msg.nodeId);
      if (!t) throw new Error('Step not found');
      t.completed = !!msg.completed;
      // Reopened: it's a live task again, not a discarded one.
      if (!t.completed) t.discarded = t.doneBy = undefined;
      else {
        const how = typeof msg.how === 'string' && msg.how.trim() ? msg.how.trim().slice(0, 60) : 'not said';
        t.doneBy = { at: Date.now(), how };
        console.log(`[done] "${(t.title || t.prompt).split('\n')[0].slice(0, 60)}" was marked done: ${how}`);
        noteWhenDone(t);
      }
      save();
      broadcast({ type: 'node', node: t });
      return;
    }
    case 'listModels':
      return listModels();
    case 'listDir': {
      const dir = expand(msg.path || '~');
      const entries = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
      return { dir, parent: path.dirname(dir), entries };
    }
  }
}

const BUILD = await currentBuild();

// After an update the new process can start before the old one has let go of the port.
let listenTries = 0;
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE' && listenTries++ < 40) return setTimeout(() => server.listen(PORT, HOST), 250);
  console.error(err);
  process.exit(1);
});
const labelling = new Set<string>();
const lastSaid = (t: TurnNode) => {
  for (let i = t.events.length - 1; i >= 0; i--) {
    const e = t.events[i];
    if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  }
  return '';
};

// A step cut off by a restart (an update, a crash) never got its checkpoint: save it now, so
// its changes show up and the next step starts from them.
async function recoverCheckpoints() {
  for (const n of state.nodes) {
    if (n.kind !== 'turn' || n.status !== 'stopped' || n.commit || !n.baseCommit) continue;
    const branch = getBranch(n.branchId);
    const board = getBoard(n.boardId);
    if (!branch?.worktree || !board || branch.headNodeId !== n.id || !fs.existsSync(branch.worktree)) continue;
    await saveCheckpoint(board, branch, n);
    broadcast({ type: 'node', node: n });
  }
  save();
}
// Only once the port is ours: a second Forkspace started by mistake must not touch the first one's agents.
server.once('listening', () => {
  const stop = () => {
    const n = stopLeftovers();
    if (n) console.log(`  Stopped ${n} agent${n === 1 ? '' : 's'} left running by the last Forkspace.`);
  };
  stop();
  // Save what was cut off, then carry on. The last Forkspace may have needed a moment to go, so look once more.
  setTimeout(async () => {
    stop();
    await recoverCheckpoints().catch(() => {});
    await carryOnAll().catch((err) => console.error('[forkspace] carry on', err));
    startRepeats();
    startInbox();
    // Task groups (taskgroups.ts) are off since 0.190: the sidebar groups by state, so naming them would only spend.
    void noteAgents();
    // Topic words (topics.ts) are off since 0.205: the sidebar is a triage inbox and doesn't show them.
    void startTopics;
  }, 3000);
});

// Steps saved before the fix above may count other people's work: if the folder moved to newer
// code during the step, measure again from where this step's own work starts. Runs once per step.
async function repairStepBases() {
  let changed = false;
  for (const n of state.nodes) {
    if (n.kind !== 'turn' || !n.commit || !n.baseCommit || n.baseRepaired) continue;
    const branch = getBranch(n.branchId);
    const dir = branch && (branch.worktree ?? branch.cwd);
    if (!branch || !dir || !fs.existsSync(dir)) continue;
    try {
      // Separate copy: the step ended at its checkpoint commit (or where the folder was, if nothing
      // was left to save). Your own folder: both ends are hidden snapshots; their parents are
      // where the folder was at the start and at the end.
      const snap = n.snap ?? !branch.worktree;
      const start = await g.startHeadOf(dir, n.baseCommit, snap);
      const head = snap ? await g.git(dir, 'rev-parse', `${n.commit}^`).catch(() => start) : n.commit;
      const base = n.commit === n.baseCommit ? n.baseCommit : await g.stepBase(dir, n.baseCommit, start, head);
      if (base !== n.baseCommit) {
        n.baseCommit = base;
        n.diffStat = await g.diffStat(dir, base, n.commit);
        broadcast({ type: 'node', node: n });
      }
      n.baseRepaired = true;
      changed = true;
    } catch {}
  }
  if (changed) save();
}
setTimeout(() => void repairStepBases().catch(() => {}), 5000);

// localhost can mean ::1 as well as 127.0.0.1, and browsers try ::1 first. Hold it too, so a
// window opened fresh (a notification, a restart) always reaches Forkspace and never another app
// that took the same port on IPv6. If one has it, say so and keep trying until it lets go.
{
  const v6 = http.createServer((req, res) => server.emit('request', req, res));
  v6.on('upgrade', (req, socket, head) => server.emit('upgrade', req, socket, head));
  let tries = 0;
  v6.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EADDRINUSE') return; // no IPv6 here: nothing to guard
    // The first few seconds may just be the old Forkspace letting go after an update.
    if (++tries === 6) console.warn(`\n  Another app is using port ${PORT} on IPv6, so http://localhost:${PORT} may open it instead of Forkspace. Stop that app, or use http://127.0.0.1:${PORT}.\n`);
    setTimeout(() => v6.listen(PORT, '::1'), tries < 6 ? 1000 : 30_000).unref();
  });
  v6.listen(PORT, '::1');
}

server.listen(PORT, HOST, () => {
  console.log(`\n  Forkspace → http://localhost:${PORT}\n`);
  // Ready before the first chat starts: what gh and Docker are here (toolcheck.ts).
  void checkTools();
  // git and gh kept up to date once a day, between agents' work (toolupdate.ts).
  startToolUpdates(() => state.nodes.some((n) => n.kind === 'turn' && (n.status === 'running' || n.status === 'waiting')));
  // An update may have brought a new Mac app: rebuild the installed one to match.
  refreshMacApp(PORT).catch(() => {});
  clearOldApp();
  // Check for updates in the background now and every few hours.
  // Look for new releases every 15 minutes and tell every open screen when something changes.
  let seen = '';
  const poll = () =>
    checkForUpdate(true)
      .then((info) => {
        const sig = `${info.releases[0]?.version ?? ''}|${info.restartPending}`;
        if (sig !== seen) {
          seen = sig;
          broadcast({ type: 'updateInfo', info });
        }
      })
      .catch(() => {});
  // FORKSPACE_UPDATE_CHECK=off: no fetch from GitHub on its own; Settings can still check.
  if (process.env.FORKSPACE_UPDATE_CHECK !== 'off') {
    poll();
    setInterval(poll, Number(process.env.FORKSPACE_UPDATE_POLL_MS) || 15 * 60_000).unref();
  }
  // Threads from before titles existed get one, quietly, one at a time.
  setTimeout(async () => {
    for (const n of state.nodes) {
      if (n.kind !== 'turn' || n.parentId || n.title || n.status !== 'done') continue;
      const b = getBranch(n.branchId);
      const text = [...n.events].reverse().find((e) => e.t === 'text' && !e.partial);
      n.title = await threadTitle(n.prompt, text && text.t === 'text' ? text.text : '', b?.cwd ?? os.homedir());
      touch(n);
    }
  }, 5000);
});

// Last line of defence: a stray rejection must never take every running agent down with it.
process.on('unhandledRejection', (err) => console.error('[forkspace] unhandled', err));

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    // Saved first, while their steps still say they're working: the next start carries them on.
    lastSave();
    endAll();
    setTimeout(() => process.exit(0), 150);
  });
