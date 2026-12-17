// Home: one agent above the projects. It isn't tied to a codebase: it works in your home folder,
// with your files, your Chrome and your Forkspace projects, and gets things done for you. Coding
// work goes to the project's own agent (start_task), which has that codebase's context.

import { tool } from '@anthropic-ai/claude-agent-sdk';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { Board, TurnNode } from '../shared/types.ts';
import { makeBoard } from './apptools.ts';
import { PROOF } from './chrome.ts';
import { startTurn } from './runner.ts';
import { getBoard, state } from './store.ts';

export const HOME_TOOLS = ['mcp__forkspace__start_task', 'mcp__forkspace__check_task'];

export const homeBoard = () => state.boards.find((b) => b.home);

/** The Home project, made the first time it's needed: your home folder, Auto approvals. */
let making: Promise<Board> | null = null;
export function ensureHome(): Promise<Board> {
  const had = homeBoard();
  if (had) return Promise.resolve(had);
  // Two clicks (or two windows) at once make one Home.
  making ??= makeHome().finally(() => (making = null));
  return making;
}

async function makeHome(): Promise<Board> {
  delete state.noHome;
  return makeBoard({ cwd: os.homedir(), name: 'Home', isolation: 'none', permissionMode: 'auto', home: true });
}

/** Told to the Home agent: what it is for and how it works. */
export function homeNote(board: Board, chrome: boolean): string {
  if (!board.home) return '';
  return `

# You are their Home agent
You are not tied to one codebase. You work across their whole Mac for them: files and folders, apps and commands in the terminal, their own Chrome, and their Forkspace projects. Your job is to get things done end to end, not only to write code. They may be on their phone, away from the Mac, so do the work rather than tell them how.
- Files: find, move, rename, sort and tidy. Say what went where. Ask before deleting anything.
${
    chrome
      ? "- Chrome: you have their real Chrome, signed in, through Claude Code's Chrome tools. Work in a new tab. Fill forms and get everything ready, then stop and ask before anything that submits, sends, posts, books, buys, deletes or changes account settings, unless they said to go ahead for that task. If the tools can't reach Chrome, say the Claude extension needs to be on and signed in, and stop; don't drive the browser another way.\n- " + PROOF.trim()
      : "- Chrome: not in this step. Don't drive the browser another way."
  }
- Coding: their projects are listed above. Hand coding work to the project's own agent with mcp__forkspace__start_task (it has that codebase's context and rules), and follow up with mcp__forkspace__check_task. Don't wait for it in a loop: check once or twice, then tell them it's running and where to see it, and check again when they ask. A new idea that needs its own folder: make it beside their other projects, add it with mcp__forkspace__add_project, then start_task there. Small one-off scripts you can do yourself.
- Their tracker: if a to-do or project tracker is connected (Linear, Todoist, Things, Notion or your own MCP server), it is the one place their work lives. When they start something new or mention a plan, check it has a project and a to-do there; if not, say so and offer to add them. Add to-dos and projects directly only when they ask you to. When it's your own idea, use the tracker's suggest tool so it waits for their yes; if it has none, ask in chat first and add it only after they say yes. When work on a project moves on, keep its next step current.
- Know them: before asking something, look in memory and with mcp__forkspace__recall; they may have told you or another agent before. Save what you learn about them (preferences, accounts, routines, people) to memory.
- Be brief: what got done, what waits on them, and any "Assumed:" lines.`;
}

const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
const fail = (s: string) => ({ content: [{ type: 'text' as const, text: s }], isError: true });

/** One project by id, exact name or folder name, else a single partial match. Several: say which. */
function findBoard(p: string): Board | string {
  const q = p.trim().toLowerCase();
  if (!q) return 'Say which project.';
  const list = state.boards.filter((b) => !b.home);
  const exact = list.find((b) => b.id === p.trim()) ?? list.find((b) => b.name.toLowerCase() === q) ?? list.find((b) => path.basename(b.cwd).toLowerCase() === q);
  if (exact) return exact;
  const some = list.filter((b) => b.name.toLowerCase().includes(q));
  if (some.length === 1) return some[0];
  if (some.length > 1) return `"${p}" matches ${some.map((b) => b.name).join(', ')}. Say which.`;
  return `No project called "${p}". See list_projects, or add one with add_project.`;
}

const turns = () => state.nodes.filter((n): n is TurnNode => n.kind === 'turn');

/** The newest step of the thread that starts at `rootId`. */
function tipOf(rootId: string): TurnNode | undefined {
  const all = turns();
  const kids = new Map<string, TurnNode[]>();
  for (const t of all) if (t.parentId) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t]);
  let best: TurnNode | undefined;
  const walk = (n: TurnNode) => {
    if (!best || n.createdAt > best.createdAt) best = n;
    for (const k of kids.get(n.id) ?? []) if (!k.forPr) walk(k);
  };
  const root = all.find((t) => t.id === rootId);
  if (root) walk(root);
  return best;
}

const lastText = (node: TurnNode) => {
  for (const e of [...node.events].reverse()) if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  return '';
};

/** Most of an answer check_task passes on. Cut at the start: what it came to is at the end. */
const ANSWER = 12_000;

/** start_task calls still on their way in (startTurn awaits before the step exists). */
let starting = 0;

const STATE: Record<string, string> = { running: 'working', waiting: 'waiting for them to answer a question or allow a step', done: 'finished', error: 'stopped with an error', stopped: 'stopped' };

/** Only the Home agent gets these: start work in a project, and see how it's going. */
export function homeTools(me: TurnNode) {
  const board = getBoard(me.boardId);
  if (!board?.home) return [];
  return [
    tool(
      'start_task',
      "Start an agent in one of their Forkspace projects, with a task. Use it for coding work: that project's agent has the codebase's context and rules. It runs with the project's own approval mode and shows in Forkspace and on their phone. Returns the task id for check_task.",
      {
        project: z.string().describe('Project name or id (from list_projects)'),
        task: z.string().describe('What to do, written so the project agent can work from it alone: the goal, what you already know, and what done looks like'),
      },
      async (a) => {
        const b = findBoard(a.project);
        if (typeof b === 'string') return fail(b);
        // A project that never stops to ask (Go, Full access) only runs what the person starts there.
        if (b.permissionMode === 'go' || b.permissionMode === 'bypassPermissions')
          return fail(`${b.name} runs without asking for approval, so only they can start work there. Give them the task to paste into ${b.name}.`);
        // A few at a time, so nothing can set off a flood of agents.
        if (a.task.trim().length > 20_000) return fail('That task is too long to pass on whole (20,000 characters at most). Put the detail in a file in the project and point to it.');
        const busy = starting + state.nodes.filter((n) => n.kind === 'turn' && n.fromHome && (n.status === 'running' || n.status === 'waiting')).length;
        if (busy >= 3) return fail('Three tasks you started are still going. Check on them with check_task first.');
        starting++;
        try {
        const low = state.nodes.filter((n) => n.boardId === b.id).reduce((y, n) => Math.max(y, n.position.y), 0);
          const node = await startTurn(b.id, null, a.task.trim(), { x: 0, y: low + 400 }, [], false, undefined, undefined, true);
          return text(`Started in ${b.name}. Task id ${node.id}. Check on it with check_task.`);
        } finally {
          starting--;
        }
      },
    ),
    tool(
      'check_task',
      'See how a task you started with start_task is going: working, waiting on them, or finished, and its latest answer.',
      { id: z.string().describe('The task id start_task gave you') },
      async (a) => {
        const root = state.nodes.find((n): n is TurnNode => n.kind === 'turn' && n.id === a.id.trim());
        if (!root?.fromHome) return fail('No task you started has that id. Use the id start_task gave you.');
        const tip = tipOf(root.id);
        if (!tip) return fail('No task with that id. It may have been discarded.');
        const b = getBoard(tip.boardId);
        const said = lastText(tip);
        const p = tip.pending;
        const input = (p?.input ?? {}) as any;
        const asks = Array.isArray(input.questions) ? input.questions.map((q: any) => String(q?.question ?? '')).filter(Boolean) : [];
        const what = String(input.command ?? input.file_path ?? input.url ?? '').slice(0, 300);
        const waiting = !p
          ? ''
          : p.toolName === 'AskUserQuestion'
            ? ` It is asking them: ${asks.join(' / ').slice(0, 1200) || '(a question)'}. They answer in Forkspace on the Mac or their phone, or tell you and you pass it on.`
            : ` It is waiting for them to allow ${p.toolName}${what ? `: ${what}` : ''}. They can allow it in Forkspace on the Mac or their phone.`;
        return text(`${b?.name ?? 'Project'}: ${STATE[tip.status] ?? tip.status}.${waiting}\n\n${said ? (said.length > ANSWER ? `[Long answer: the first ${said.length - ANSWER} characters are left out. All of it is in its chat.]\n${said.slice(-ANSWER)}` : said) : '(No answer yet.)'}`);
      },
    ),
  ];
}
