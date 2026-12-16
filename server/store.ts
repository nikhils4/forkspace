import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, Branch, CanvasNode, State, TurnNode } from '../shared/types.ts';
import { lineStage, worst } from '../shared/stage.ts';

export const HOME = process.env.FORKSPACE_HOME || path.join(os.homedir(), '.forkspace');
const FILE = path.join(HOME, 'state.json');

fs.mkdirSync(HOME, { recursive: true });

function load(): State {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8')) as State;
    // Anything that was mid-run when the server stopped can't be resumed mid-turn.
    for (const n of s.nodes) {
      if (n.kind === 'turn' && (n.status === 'running' || n.status === 'waiting')) {
        n.status = 'stopped';
        n.pending = undefined;
        n.events = n.events.filter((e) => !(e.t === 'text' && e.partial));
      }
    }
    if (!Array.isArray(s.boards) || !Array.isArray(s.branches) || !Array.isArray(s.nodes)) throw new Error('state file is missing data');
    for (const b of s.boards) if (!Array.isArray(b.links)) b.links = [];
    // One time: the old tech concepts are gone. Thread notes replaced them.
    if (!s.conceptsV2) {
      for (const n of s.nodes as any[]) {
        delete n.lessons;
        delete n.learning;
      }
      s.conceptsV2 = true;
    }
    if (!Array.isArray(s.concepts)) s.concepts = [];
    for (const b of s.branches) if (b.note?.busy) b.note.busy = false;
    for (const b of s.branches as any[]) {
      // 0.145 kept one pull request and its chase on the branch: now a list, each with its own chase.
      if (b.chase && b.pr && !b.pr.chase) b.pr.chase = b.chase;
      delete b.chase;
      if (b.pr && !b.prs) b.prs = [b.pr];
      // pr is one of prs, the same object, so a change to one shows in both.
      if (b.prs && b.pr) b.pr = b.prs.find((p: any) => p.url === b.pr.url) ?? b.pr;
    }
    // One to-do list for all of Forkspace. Before 0.147 each project kept its own: bring them together.
    if (!Array.isArray(s.todos)) {
      const seen = new Set<string>();
      s.todos = s.boards.flatMap((b) => b.todos ?? []).filter((t) => t && !seen.has(t.id) && seen.add(t.id));
    }
    for (const b of s.boards) b.todos = s.todos;
    // Before 0.156 an agent left the sidebar when its pull requests were merged or closed. Now only you
    // close one. Those put away over a week ago stay in History; newer ones come back.
    if (!s.agentsStay) {
      const turns = s.nodes.filter((n): n is TurnNode => n.kind === 'turn').sort((a, b) => a.createdAt - b.createdAt);
      const byId = new Map(turns.map((t) => [t.id, t]));
      const steps = new Map<TurnNode, TurnNode[]>();
      for (const t of turns) {
        let root = t;
        for (let i = 0; root.parentId && byId.has(root.parentId) && i < 10_000; i++) root = byId.get(root.parentId)!;
        steps.set(root, [...(steps.get(root) ?? []), t]);
      }
      const week = Date.now() - 7 * 86_400_000;
      for (const [root, list] of steps) {
        if (root.completed || list.some((t) => (t.finishedAt ?? t.createdAt) > week)) continue;
        const lines = [...new Set(list.map((t) => t.branchId))];
        const stage = worst(lines.map((id) => lineStage(list.filter((t) => t.branchId === id), s.branches.find((b) => b.id === id))));
        if (stage === 'merged' || stage === 'done') root.completed = true;
      }
      s.agentsStay = true;
    }
    return s;
  } catch (err: any) {
    if (err?.code !== 'ENOENT' && fs.existsSync(FILE)) {
      // Keep the broken file for recovery instead of overwriting it with an empty workspace.
      const keep = `${FILE}.broken-${Date.now()}`;
      try {
        fs.renameSync(FILE, keep);
      } catch {}
      console.error(`\n  Forkspace could not read ${FILE} (${err?.message}). It was kept as ${keep}. Starting with an empty workspace.\n`);
    }
    return { boards: [], branches: [], nodes: [], concepts: [], conceptsV2: true, agentsStay: true };
  }
}

export const state: State = load();

let timer: NodeJS.Timeout | null = null;
/** Every project shows the one to-do list (a project added since last time too). */
function shareTodos() {
  state.todos ??= [];
  for (const b of state.boards) b.todos = state.todos;
}

export function save() {
  shareTodos();
  if (timer) return;
  timer = setTimeout(flush, 300);
}

export function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, FILE);
}

export const getBoard = (id: string): Board | undefined => state.boards.find((b) => b.id === id);
export const getBranch = (id: string): Branch | undefined => state.branches.find((b) => b.id === id);
export const getNode = (id: string): CanvasNode | undefined => state.nodes.find((n) => n.id === id);
export function getTurn(id: string): TurnNode | undefined {
  const n = getNode(id);
  return n?.kind === 'turn' ? n : undefined;
}

/** The node and every descendant turn. */
export function subtree(id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) {
    for (const n of state.nodes) if (n.kind === 'turn' && n.parentId === out[i]) out.push(n.id);
  }
  return out;
}
