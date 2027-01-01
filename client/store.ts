import { useSyncExternalStore } from 'react';
import { heardRing, setClocks, setWeather } from './clocks.ts';
import { setLiveOut } from './liveOut.ts';
import { loadCustomCss } from './look.ts';
import { setOverrides } from './keys.ts';
import { applyPatch } from '../shared/nodepatch.ts';
import type { Board, Branch, CanvasNode, ClientMsg, JournalEntry, Repeat, RunEntry, ServerMsg, TurnEvent, UpdateInfo, WeatherNow } from '../shared/types.ts';

export type AuthState = 'checking' | 'ok' | 'unreachable';

export interface Snapshot {
  auth: AuthState;
  connected: boolean;
  /** True once the first state snapshot arrived. */
  loaded: boolean;
  home: string;
  customCss: string;
  /** Learn mode is off for all of Forkspace. */
  learnOff: boolean;
  carryOff: boolean;
  /** Your own instructions for every agent. */
  instructions: string;
  /** Tasks that run by themselves. */
  repeats: Repeat[];
  boards: Board[];
  branches: Record<string, Branch>;
  nodes: Record<string, CanvasNode>;
  toasts: { id: number; level: 'info' | 'error' | 'ready' | 'needs'; text: string; action?: { label: string; run: () => void } }[];
  /** The journal, newest first (loaded when you open it; new entries arrive by themselves). */
  journal: JournalEntry[] | null;
  /** Live progress of an update started from this or another window. */
  update?: { stage: string; done?: boolean; error?: string };
}

let snap: Snapshot = { auth: 'checking', connected: false, loaded: false, home: '', customCss: '', learnOff: false, carryOff: false, instructions: '', repeats: [], boards: [], branches: {}, nodes: {}, toasts: [], journal: null };
const listeners = new Set<() => void>();
let later: number | undefined;
const tell = () => {
  if (later !== undefined) (cancelAnimationFrame(later), clearTimeout(later), (later = undefined));
  listeners.forEach((l) => l());
};
const set = (patch: Partial<Snapshot>) => {
  snap = { ...snap, ...patch };
  tell();
};
/** For streamed words: the state is new at once, the page redraws once per frame however many agents talk. */
const setSoon = (patch: Partial<Snapshot>) => {
  snap = { ...snap, ...patch };
  // A hidden window gets no frames, but still has to notice an agent finishing.
  later ??= document.visibilityState === 'visible' ? requestAnimationFrame(tell) : window.setTimeout(tell, 100);
};

export const useStore = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => snap,
  );
export const getSnapshot = () => snap;
/**
 * Just one piece of the state: the component re-renders only when that piece changes, not on
 * every streamed word from every agent. The selector must return something stable (an object
 * from the state, a string, a number), never a fresh array or object.
 */
export const useSelect = <T,>(sel: (s: Snapshot) => T): T =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => sel(snap),
  );

// ---- access key ----
const KEY = 'forkspace:token';
const store = {
  get: () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY);
    } catch {}
  },
};
let token: string | null = store.get();
export const getToken = () => token;


// ---- toasts ----
let toastId = 0;
export function toast(text: string, level: 'info' | 'error' | 'ready' | 'needs' = 'info', action?: { label: string; run: () => void }) {
  const id = ++toastId;
  // At most four at once: the oldest goes.
  set({ toasts: [...snap.toasts.slice(-3), { id, level, text, action }] });
  setTimeout(() => set({ toasts: snap.toasts.filter((t) => t.id !== id) }), level === 'error' || action ? 7000 : 3000);
}
/** The whole journal, fetched when the page opens. */
export const putJournal = (list: JournalEntry[]) => set({ journal: list });
/** The nodes right now (for code that runs after a render, like a delayed check). */
export const snapshotNodes = () => snap.nodes;
/** The projects right now. */
export const snapshotBoards = () => snap.boards;
export const dismissToast = (id: number) => set({ toasts: snap.toasts.filter((t) => t.id !== id) });

// ---- socket ----
let ws: WebSocket | null = null;
let build: string | null = null;
const updateListeners = new Set<(i: UpdateInfo) => void>();
const runListeners = new Set<(l: RunEntry[]) => void>();
/** Every run the Mac knows, each time one starts or ends. */
export function onRuns(f: (l: RunEntry[]) => void) {
  runListeners.add(f);
  return () => void runListeners.delete(f);
}
const noticeListeners = new Set<(id: string, kind: 'needs' | 'done') => void>();
/** A task needs you, or a team finished, without one of its steps saying so. */
export function onNotice(f: (id: string, kind: 'needs' | 'done') => void) {
  noticeListeners.add(f);
  return () => void noticeListeners.delete(f);
}
type TermMsg = Extract<ServerMsg, { type: 'termData' | 'termExit' | 'termList' }>;
const termListeners = new Set<(m: TermMsg) => void>();
/** Terminal output and changes, as they stream in. */
export function onTerminal(f: (m: TermMsg) => void) {
  termListeners.add(f);
  return () => void termListeners.delete(f);
}
/** Hear about new releases the moment the server finds them. */
export function onUpdateInfo(f: (i: UpdateInfo) => void) {
  updateListeners.add(f);
  return () => void updateListeners.delete(f);
}
const mapListeners = new Set<(m: { boardId: string; text: string }) => void>();
/** What the map builder (or a question about the map) is reading right now. */
export function onMapProgress(f: (m: { boardId: string; text: string }) => void) {
  mapListeners.add(f);
  return () => void mapListeners.delete(f);
}
const waiting = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let retry: number | undefined;
let backoff = 500;

function onMessage(msg: ServerMsg) {
  switch (msg.type) {
    case 'learnMode':
      return set({ learnOff: !msg.on });
    case 'carryMode':
      return set({ carryOff: !msg.on });
    case 'instructions':
      return set({ instructions: msg.text });
    case 'repeats':
      return set({ repeats: msg.list });
    case 'clocks':
      return setClocks(msg.list);
    case 'ring':
      heardRing();
      return;
    case 'weather':
      return setWeather(msg.now, msg.place);
    case 'customCss':
      loadCustomCss(msg.at);
      return;
    case 'keybindings':
      setOverrides(msg.map);
      return;
    case 'state':
      // A different build after reconnecting means Forkspace was updated: load the new app.
      if (build && msg.build && build !== msg.build) {
        location.reload();
        return;
      }
      build = msg.build;
      setOverrides(msg.keybindings ?? {});
      // Remember how to start Forkspace, for the screen shown when it is not running.
      try {
        localStorage.setItem('forkspace:start', msg.startCommand);
      } catch {}
      set({
        loaded: true,
        home: msg.home,
        customCss: msg.customCss ?? '',
        learnOff: !!msg.state.learnOff,
        carryOff: !!msg.state.carryOff,
        instructions: msg.state.instructions ?? '',
        repeats: msg.state.repeats ?? [],
        boards: msg.state.boards,
        branches: Object.fromEntries(msg.state.branches.map((b) => [b.id, b])),
        nodes: Object.fromEntries(msg.state.nodes.map((n) => [n.id, n])),
      });
      setClocks(msg.state.clocks ?? []);
      setWeather(null, msg.state.weatherPlace ?? null);
      if (msg.state.weatherPlace)
        void request<WeatherNow | null>({ type: 'weatherGet' })
          .then((w) => setWeather(w, msg.state.weatherPlace ?? null))
          .catch(() => {});
      // What ran from Run buttons, here or on the phone: kept on the Mac.
      void request<RunEntry[]>({ type: 'runList' })
        .then((l) => runListeners.forEach((f) => f(l)))
        .catch(() => {});
      break;
      break;
    case 'journal':
      if (snap.journal) set({ journal: snap.journal.some((e) => e.id === msg.entry.id) ? snap.journal.map((e) => (e.id === msg.entry.id ? msg.entry : e)) : [msg.entry, ...snap.journal] });
      break;
    case 'journalDeleted':
      if (snap.journal) set({ journal: snap.journal.filter((e) => e.id !== msg.id) });
      break;
    case 'board': {
      const i = snap.boards.findIndex((b) => b.id === msg.board.id);
      set({ boards: i < 0 ? [...snap.boards, msg.board] : snap.boards.map((b) => (b.id === msg.board.id ? msg.board : b)) });
      break;
    }
    case 'boardDeleted':
      set({
        boards: snap.boards.filter((b) => b.id !== msg.id),
        nodes: Object.fromEntries(Object.entries(snap.nodes).filter(([, n]) => n.boardId !== msg.id)),
      });
      break;
    case 'branch':
      set({ branches: { ...snap.branches, [msg.branch.id]: msg.branch } });
      break;
    case 'node':
      set({ nodes: { ...snap.nodes, [msg.node.id]: msg.node } });
      break;
    case 'nodePatch': {
      const had = snap.nodes[msg.node.id];
      if (!had) break; // deleted here a moment ago
      // Sent without its history: get the whole step, the patch can't lay over a part.
      if (had.kind === 'turn' && had.cut) {
        set({ nodes: { ...snap.nodes, [had.id]: { ...msg.node, events: had.events, cut: had.cut } as CanvasNode } });
        wantFull([had.id], true);
        break;
      }
      const node = applyPatch(had, msg);
      // Something was missed: start over from the whole state.
      if (!node) return void ws?.close();
      // Only its words moved on: next frame. It ended or needs you: now.
      (had.kind === 'turn' && had.status === node.status ? setSoon : set)({ nodes: { ...snap.nodes, [node.id]: node } });
      break;
    }
    case 'nodesDeleted': {
      const nodes = { ...snap.nodes };
      msg.ids.forEach((id) => delete nodes[id]);
      set({ nodes });
      break;
    }
    case 'reply': {
      const w = waiting.get(msg.reqId);
      waiting.delete(msg.reqId);
      if (msg.ok) w?.resolve(msg.data);
      else w?.reject(new Error(msg.error));
      break;
    }
    case 'toast':
      toast(msg.text, msg.level);
      break;
    case 'liveOut':
      setLiveOut(msg.toolId, msg.tail);
      break;
    case 'phoneDid':
      // The paired phone changed something here: say so, so working on both at once isn't confusing.
      toast(
        msg.text,
        'info',
        msg.text.startsWith('Your phone saved')
          ? { label: 'Notes', run: () => dispatchEvent(new Event('forkspace:open-notes')) }
          : msg.rootId
            ? { label: 'Open', run: () => dispatchEvent(new CustomEvent('forkspace:open-step', { detail: msg.rootId })) }
            : undefined,
      );
      break;
    case 'termData':
    case 'termExit':
    case 'termList':
      termListeners.forEach((f) => f(msg));
      break;
    case 'termShow':
      // The phone ran a command here: open the panel on that tab, like the Run button does.
      dispatchEvent(new CustomEvent('forkspace:term-show', { detail: msg }));
      break;
    case 'updateInfo':
      updateListeners.forEach((f) => f(msg.info));
      break;
    case 'runs':
      runListeners.forEach((f) => f(msg.list));
      break;
    case 'notice':
      noticeListeners.forEach((f) => f(msg.id, msg.kind));
      break;
    case 'mapProgress':
      mapListeners.forEach((f) => f(msg));
      break;
    case 'phoneStatus':
      dispatchEvent(new Event('forkspace:phone'));
      break;
    case 'updateProgress':
      set({ update: { stage: msg.stage, done: msg.done, error: msg.error } });
      if (msg.done) toast(msg.stage);
      break;
  }
}

/** The access key: pages on this Mac read it from Forkspace itself. */
async function obtainToken(): Promise<'ok' | 'unreachable'> {
  if (token) {
    try {
      const r = await fetch('/api/check', { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (r.ok) return 'ok';
      if (r.status === 401) {
        token = null;
        store.set(null);
      }
    } catch {
      return 'unreachable';
    }
  }
  if (!token) {
    try {
      const r = await fetch('/api/local-token', { cache: 'no-store' });
      if (!r.ok) return 'unreachable';
      token = (await r.json()).token;
      store.set(token);
    } catch {
      return 'unreachable';
    }
  }
  return 'ok';
}

export async function connect() {
  clearTimeout(retry);
  const result = await obtainToken();
  if (result !== 'ok') {
    set({ auth: result, connected: false });
    if (result === 'unreachable') scheduleRetry();
    return;
  }
  set({ auth: 'ok' });
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws?.close();
  const sock = new WebSocket(`${proto}://${location.host}/ws?t=${encodeURIComponent(token!)}`);
  ws = sock;
  sock.onopen = () => {
    backoff = 500;
    set({ connected: true });
  };
  sock.onmessage = (e) => onMessage(JSON.parse(e.data));
  sock.onclose = (e) => {
    if (ws !== sock) return;
    // 1012 = the server is restarting on purpose (an update, or moving to the background).
    if (e.code === 1012 && !(snap.update && !snap.update.done)) set({ update: { stage: e.reason || 'Restarting…' } });
    set({ connected: false });
    for (const w of waiting.values()) w.reject(new Error('Disconnected'));
    waiting.clear();
    if (e.code === 4001) {
      token = null;
      store.set(null);
    }
    scheduleRetry();
  };
}

function scheduleRetry() {
  clearTimeout(retry);
  retry = window.setTimeout(connect, backoff);
  backoff = Math.min(backoff * 1.6, 8000);
}

/** Reconnect right away (e.g. the Mac woke up). */
export function reconnectNow() {
  if (snap.connected) return;
  backoff = 500;
  connect();
}

/**
 * Coming back to the app (Mac woke up, tab shown): a socket can look open but be dead after
 * sleep or a network change. Ask the server something small; no answer in 3 s means reconnect.
 */
async function checkAlive() {
  if (!snap.connected) return reconnectNow();
  const ok = await Promise.race([request({ type: 'ping' }).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]);
  if (!ok) {
    const dead = ws;
    ws = null;
    dead?.close();
    set({ connected: false });
    for (const w of waiting.values()) w.reject(new Error('Disconnected'));
    waiting.clear();
    backoff = 500;
    connect();
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkAlive();
});
window.addEventListener('pageshow', (e) => e.persisted && checkAlive());
window.addEventListener('online', reconnectNow);

/** Fire-and-forget message. */
export function send(msg: ClientMsg) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  else toast('Not connected to your Mac yet', 'error');
}

/** Fire-and-forget, and nothing said when there's no connection: for messages that don't matter then. */
export function sendQuiet(msg: ClientMsg) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

type WithReq = Extract<ClientMsg, { reqId: string }>;
type DistributiveOmit<T, K extends keyof any> = T extends any ? Omit<T, K> : never;

/** Message that expects a reply. */
/** Steps a window was sent without their history (finished ones, see shared/lite.ts): fetch it, once,
 * when a chat that shows them opens. Cheap to call on every render. */
const fetching = new Set<string>();
export function wantFull(ids: string[], always = false) {
  const need = ids.filter((id) => {
    const n = snap.nodes[id];
    return n?.kind === 'turn' && (n.cut || always) && !fetching.has(id);
  });
  if (!need.length) return;
  need.forEach((id) => fetching.add(id));
  request<Record<string, TurnEvent[]>>({ type: 'nodeEvents', ids: need })
    .then((got) => {
      const nodes = { ...snap.nodes };
      for (const [id, events] of Object.entries(got)) {
        const n = nodes[id];
        if (n?.kind !== 'turn' || !n.cut) continue;
        const { cut: _, ...rest } = n;
        nodes[id] = { ...rest, events };
      }
      set({ nodes });
    })
    .catch(() => {})
    .finally(() => need.forEach((id) => fetching.delete(id)));
}

export function request<T = unknown>(msg: DistributiveOmit<WithReq, 'reqId'>): Promise<T> {
  const reqId = Math.random().toString(36).slice(2);
  return new Promise<T>((resolve, reject) => {
    if (ws?.readyState !== WebSocket.OPEN) return reject(new Error('Not connected to your Mac'));
    waiting.set(reqId, { resolve, reject });
    ws.send(JSON.stringify({ ...msg, reqId }));
  });
}

/** Open a terminal in a card's own folder (its menu's "Terminal here"). The app shows the panel and opens it. */
/** Open (or show) a terminal in a card's folder; with `type`, that text waits typed at the prompt, not run. */
export const openTerminalFor = (branchId: string, type?: string) => dispatchEvent(new CustomEvent('forkspace:term-for', { detail: { branchId, type } }));
/** Run a command in the terminal panel, in the shell tagged `tag` (one per task), opening it if needed. */
export const runInTerminal = (branchId: string, tag: string, run: string, runId?: string) => dispatchEvent(new CustomEvent('forkspace:term-for', { detail: { branchId, tag, run, runId } }));
