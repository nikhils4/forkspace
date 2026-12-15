// Lines of one thread reading each other. A thread is a main line plus branches that split off it,
// each its own Claude session, so none of them sees what the others did. These two tools let an
// agent on any line list the thread's lines and read one: what was asked, what it did, what it said.
// Read only, and only within the agent's own thread.

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { learnOn, type TurnEvent, type TurnNode } from '../shared/types.ts';
import { getBoard, getBranch, state } from './store.ts';
import { APP_TOOLS, appTools } from './apptools.ts';
import { reviewTool } from './review.ts';
import { REVIEW_TOOL } from './reviewlens.ts';
import { RECALL_TOOLS, recallTools } from './recall.ts';
import { HOME_TOOLS, homeTools } from './home.ts';
import { DIAGRAM_TOOL, NOTE_TOOL, diagramTool, noteTool } from './journal.ts';

export const THREAD_TOOLS = ['mcp__forkspace__thread_lines', 'mcp__forkspace__read_line', REVIEW_TOOL, ...RECALL_TOOLS, ...APP_TOOLS, ...HOME_TOOLS, NOTE_TOOL, DIAGRAM_TOOL];

const turns = () => state.nodes.filter((n): n is TurnNode => n.kind === 'turn');

function pathTo(id: string): TurnNode[] {
  const byId = new Map(turns().map((t) => [t.id, t]));
  const out: TurnNode[] = [];
  for (let cur = byId.get(id); cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) out.unshift(cur);
  return out;
}

const words = (s: string, n: number) => {
  const w = s.replace(/\s+/g, ' ').trim().split(' ');
  return w.slice(0, n).join(' ') + (w.length > n ? '…' : '');
};
const stepName = (t: TurnNode) => t.label || words(t.prompt, 8);

interface Line {
  id: string;
  main: boolean;
  name: string;
  steps: TurnNode[];
  /** The step it split off after (branches only). */
  from?: TurnNode;
}

/** The thread's lines, main first, then branches in the order they were made. */
export function linesOf(rootId: string): Line[] {
  const root = turns().find((t) => t.id === rootId);
  if (!root) return [];
  const mine = turns().filter((t) => pathTo(t.id)[0]?.id === rootId);
  const by = new Map<string, TurnNode[]>();
  for (const t of mine) by.set(t.branchId, [...(by.get(t.branchId) ?? []), t]);
  const ids = [...by.keys()].sort((a, b) => (a === root.branchId ? -1 : b === root.branchId ? 1 : by.get(a)![0].createdAt - by.get(b)![0].createdAt));
  return ids.map((id) => {
    const steps = by.get(id)!.sort((a, b) => a.createdAt - b.createdAt);
    const first = steps[0];
    const main = id === root.branchId;
    const from = !main && first.parentId ? turns().find((t) => t.id === first.parentId) : undefined;
    return { id, main, name: main ? 'Main' : getBranch(id)?.purpose || stepName(first), steps, from };
  });
}

const status = (t: TurnNode) => (t.status === 'running' ? 'working' : t.status === 'waiting' ? 'waiting for the person' : t.status);

function listText(rootId: string, me: TurnNode): string {
  const lines = linesOf(rootId);
  const root = pathTo(me.id)[0];
  const nameOf = (branchId: string) => lines.find((l) => l.id === branchId)?.name ?? 'Main';
  const out = [`Thread: "${root.title || words(root.prompt, 12)}". You are on ${me.branchId === root.branchId ? 'Main' : `the branch "${nameOf(me.branchId)}"`}.`, ''];
  for (const l of lines) {
    const last = l.steps.at(-1)!;
    const depth = (t: TurnNode) => pathTo(t.id).length;
    const where = l.from ? `split off ${nameOf(l.from.branchId)} after step ${depth(l.from)} ("${stepName(l.from)}"), ` : '';
    out.push(`- ${l.name}${l.id === me.branchId ? ' (you)' : ''} [line: ${l.id}]: ${where}${l.steps.length} step${l.steps.length === 1 ? '' : 's'}, latest ${status(last)}. Latest ask: "${words(last.prompt, 20)}"`);
  }
  if (lines.length < 2) out.push('', 'This thread has no branches yet.');
  return out.join('\n');
}

/** What a tool call did, in a few words. */
function did(e: Extract<TurnEvent, { t: 'tool' }>): string {
  const i = (e.input ?? {}) as Record<string, any>;
  const arg = i.file_path || i.path || i.command || i.pattern || i.url || i.description || i.query || '';
  return `${e.name}${arg ? `(${words(String(arg), 12)})` : ''}${e.isError ? ' failed' : ''}`;
}

const STEP_CAP = 6000;
const TOTAL_CAP = 40000;

function readText(rootId: string, me: TurnNode, which: string, last: number, upTo?: number): string {
  const lines = linesOf(rootId);
  const q = which.trim().toLowerCase();
  const l = lines.find((x) => x.id === which || x.name.toLowerCase() === q || (q === 'main' && x.main)) ?? lines.find((x) => x.name.toLowerCase().includes(q));
  if (!l) return `No line "${which}" in this thread. Lines: ${lines.map((x) => `${x.name} [${x.id}]`).join(', ')}.`;
  const depth = (t: TurnNode) => pathTo(t.id).length;
  let steps = l.steps;
  if (upTo) steps = steps.filter((t) => depth(t) <= upTo);
  const skipped = Math.max(0, steps.length - last);
  steps = steps.slice(-last);
  const out: string[] = [`# ${l.name}${l.id === me.branchId ? ' (your own line)' : ''}`];
  if (l.from) out.push(`Split off after step ${depth(l.from)} of ${lines.find((x) => x.id === l.from!.branchId)?.name ?? 'Main'}. Steps up to there are shared history; read that line for them.`);
  if (skipped) out.push(`${skipped} earlier step${skipped === 1 ? '' : 's'} not shown (ask for more with last, or pick a point with up_to_step).`);
  let total = 0;
  for (const t of steps) {
    const said = t.events.filter((e): e is Extract<TurnEvent, { t: 'text' }> => e.t === 'text' && !!e.text.trim()).map((e) => e.text.trim()).join('\n\n');
    const tools = t.events.filter((e): e is Extract<TurnEvent, { t: 'tool' }> => e.t === 'tool').map(did);
    let block = [`\n## Step ${depth(t)} (${status(t)})`, `Asked: ${t.prompt.trim()}`];
    if (tools.length) block.push(`Did: ${tools.slice(0, 30).join(', ')}${tools.length > 30 ? `, and ${tools.length - 30} more` : ''}`);
    if (said) block.push(`Said:\n${said.length > STEP_CAP ? said.slice(0, STEP_CAP) + '\n[cut here]' : said}`);
    if (t.error) block.push(`Error: ${t.error}`);
    let text = block.join('\n');
    if (total + text.length > TOTAL_CAP) {
      out.push('\n[More steps exist; ask for fewer with last, or an earlier point with up_to_step.]');
      break;
    }
    total += text.length;
    out.push(text);
  }
  return out.join('\n');
}

/** The tools for an agent working on step `me`. */
/** extra: more tools on the same server (the tab's task card). */
export function threadTools(me: TurnNode, extra: any[] = []) {
  const rootId = () => pathTo(me.id)[0]?.id ?? me.id;
  const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
  return createSdkMcpServer({
    name: 'forkspace',
    version: '1.0.0',
    tools: [
      tool(
        'thread_lines',
        "List this thread's lines: Main and every branch that split off it, where each split, how far it got and what it was last asked. Each branch is a separate session, so use this to find what the others are doing.",
        {},
        async () => text(listText(rootId(), me)),
      ),
      tool(
        'read_line',
        "Read one line of this thread (Main or a branch): for each step, what the person asked, the tools it used and what it answered. Use it to pick up what another line found or decided, or to recall your own line's earlier steps.",
        {
          line: z.string().describe('The line: "Main", a branch name, or a line id from thread_lines'),
          last: z.number().int().min(1).max(50).optional().describe('How many of its most recent steps (default 8)'),
          up_to_step: z.number().int().min(1).optional().describe('Only steps up to this step number'),
        },
        async (a) => text(readText(rootId(), me, a.line, a.last ?? 8, a.up_to_step)),
      ),
      reviewTool(me),
      // Other folders' notes and chats. This thread's own sessions are left out: read_line covers them.
      ...recallTools(() => new Set([me.sessionId, ...pathTo(me.id).map((t) => t.sessionId)].filter((x): x is string => !!x))),
      ...appTools(me),
      ...homeTools(me),
      // Learn mode off: the agent doesn't have these at all, so the chat stays plain.
      ...(learnOn(state, getBoard(me.boardId)) ? [noteTool(me), diagramTool(me)] : []),
      ...extra,
    ],
  });
}

/** Told to an agent whose thread has branches: they exist, and how to read them. */
export function linesNote(me: TurnNode): string {
  const root = pathTo(me.id)[0];
  if (!root) return '';
  const lines = linesOf(root.id);
  if (lines.length < 2) return '';
  const mine = lines.find((l) => l.id === me.branchId)?.name ?? 'Main';
  return `

# Other lines of this thread
This thread has ${lines.length} lines: ${lines.map((l) => `"${l.name}"`).join(', ')}. You are on "${mine}". Each is a separate session, so you don't see what the others did. When the person refers to another line, or its work would help, read it with mcp__forkspace__read_line (mcp__forkspace__thread_lines lists them). Say which line you read.`;
}
