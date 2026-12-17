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

/** Too long: its start, and more of its end, where the answer is. `how` says how to get the rest. */
const middleOut = (s: string, n: number, how = '') => {
  if (s.length <= n) return s;
  const end = Math.floor(n * 0.75);
  return `${s.slice(0, n - end)}\n[${s.length - n} characters left out here${how}]\n${s.slice(-end)}`;
};

/** A question card: what the agent asked, and what came back. */
function asked(e: Extract<TurnEvent, { t: 'tool' }>): string {
  const qs = (e.input as any)?.questions;
  const list = Array.isArray(qs)
    ? qs.map((q: any) => {
        const opts = Array.isArray(q?.options) ? q.options.map((o: any) => o?.label).filter(Boolean) : [];
        return `- ${String(q?.question ?? '')}${opts.length ? ` (options: ${opts.join(' / ')})` : ''}`;
      })
    : [];
  return `[Asked the person]\n${list.join('\n')}\n[Their answer] ${e.result?.trim() || 'none yet'}`;
}

/** One step as text: what was asked, what it did, and everything said in it, in order. */
function stepText(t: TurnNode, n: number, cap: number): string {
  const tools = t.events.filter((e): e is Extract<TurnEvent, { t: 'tool' }> => e.t === 'tool' && e.name !== 'AskUserQuestion').map(did);
  const said = t.events
    .flatMap((e) =>
      e.t === 'text' && e.text.trim()
        ? [e.text.trim()]
        : e.t === 'you'
          ? [`[The person wrote while it worked] ${e.text.trim()}`]
          : e.t === 'tool' && e.name === 'AskUserQuestion'
            ? [asked(e)]
            : [],
    )
    .join('\n\n');
  const files = t.attachments?.length ? ` [with files: ${t.attachments.map((a) => a.name).join(', ')}]` : '';
  const out = [`\n## Step ${n} (${status(t)})`, `Asked: ${middleOut(t.prompt.trim(), cap)}${files}`];
  if (tools.length) out.push(`Did: ${tools.slice(0, 30).join(', ')}${tools.length > 30 ? `, and ${tools.length - 30} more` : ''}`);
  if (said) out.push(`Said:\n${middleOut(said, cap, `. For all of it, read this step alone: last 1, up_to_step ${n}`)}`);
  if (t.queued?.length) out.push(`Waiting to be sent to it: ${t.queued.map((q) => q.prompt.trim()).join(' / ')}`);
  if (t.error) out.push(`Error: ${t.error}`);
  return out.join('\n');
}

/** As many of the newest steps as fit, oldest first. `left`: how many didn't. */
function newest(steps: TurnNode[], depth: (t: TurnNode) => number, cap: number): { text: string[]; left: number } {
  const text: string[] = [];
  let total = 0;
  for (let i = steps.length - 1; i >= 0; i--) {
    const one = stepText(steps[i], depth(steps[i]), cap);
    if (text.length && total + one.length > TOTAL_CAP) return { text, left: i + 1 };
    total += one.length;
    text.unshift(one);
  }
  return { text, left: 0 };
}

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
  // One step on its own gets all the room there is.
  const got = newest(steps, depth, steps.length === 1 ? TOTAL_CAP : STEP_CAP);
  const out: string[] = [`# ${l.name}${l.id === me.branchId ? ' (your own line)' : ''}`];
  if (l.from) out.push(`Split off after step ${depth(l.from)} of ${lines.find((x) => x.id === l.from!.branchId)?.name ?? 'Main'}. Steps up to there are shared history; read that line for them.`);
  const earlier = skipped + got.left;
  if (earlier) {
    const first = steps[got.left];
    out.push(`${earlier} earlier step${earlier === 1 ? '' : 's'} not shown (${first && got.left ? `read on with up_to_step ${depth(first) - 1}` : 'ask for more with last, or pick a point with up_to_step'}).`);
  }
  return [...out, ...got.text].join('\n');
}

/** A chat whose own history is gone: its steps as they are saved here, for the agent that takes over. */
export function savedSteps(tip: TurnNode): string {
  const steps = pathTo(tip.id);
  const got = newest(steps, (t) => steps.indexOf(t) + 1, STEP_CAP);
  return `[Forkspace: you are picking up an earlier chat whose full history is no longer on this Mac. Below is what was saved of it: what the person asked, what the agent did and said. It is your own earlier work, but shortened and without command output or file contents, so check the code before you rely on a detail. If something you need is missing, say so instead of guessing.${got.left ? ` The first ${got.left} step${got.left === 1 ? ' is' : 's are'} not here; read them with mcp__forkspace__read_line.` : ''}
${got.text.join('\n')}

End of the earlier chat. The person's new message follows.]\n\n`;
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
        "Read one line of this thread (Main or a branch): for each step, what the person asked (also while it worked), the tools it used, its questions with their answers, and what it said. Use it to pick up what another line found or decided, or to recall your own line's earlier steps.",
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
