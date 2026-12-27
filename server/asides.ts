import { query, tool, type CanUseTool, type PermissionResult, type PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { nanoid } from 'nanoid';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Aside, Attachment, NoteNode, PendingPermission, TurnNode } from '../shared/types.ts';
import { INLINE_IMAGE_MAX, attachmentPath, imageBytes } from './attachments.ts';
import { check, hooksFor, isGo, NO_CREDIT, rulesFor, sdkMode } from './guard.ts';
import { AGENTS, FORKSPACE_NOTES, customAgents, emitLiveOut, emitNode, keepResult, modelName, plugins, refusalWhy, touch, yourNote } from './runner.ts';
import { liveFor } from './liveout.ts';
import { docsNote } from './projectdocs.ts';
import { explainCommand } from './tutor.ts';
import { ensureSessionAt, keepTranscripts } from './sessions.ts';
import { getBoard, getBranch, getTurn, save, state } from './store.ts';
import { THREAD_TOOLS, linesNote, threadTools } from './threads.ts';
import { RECALL_TOOLS, elsewhereNote, readsElsewhere } from './recall.ts';
import { ROOT } from './updater.ts';
import { asidesNote } from './context.ts';

// Quick side questions: select part of a card's answer, ask "what is this?", read the answer
// beside it, move on. The question runs on a throwaway copy of the card's conversation (so it
// knows everything the agent knew), has the same tools and permissions as the thread, and is
// never added to the thread. Tools that need your OK ask in the side window.

// Ask answers the way the chat does: the project's model and effort, your settings and
// CLAUDE.md, and the same writing guide the chat's agents follow. Set FORKSPACE_ASK_MODEL to
// pin a model for side questions only.
const MODEL = process.env.FORKSPACE_ASK_MODEL || '';
const SAVE_NOTE = 'mcp__forkspace__save_note';
/** The longest side question. Over it, it's refused and says so: a cut one could lose what you asked for. */
const QUESTION_MAX = 100_000;
const running = new Map<string, AbortController>();

// Tools waiting for your OK, by side question. Each answer resolves its promise.
interface Waiting extends PendingPermission {
  suggestions?: PermissionUpdate[];
  resolve: (r: PermissionResult) => void;
}
const waiting = new Map<string, { node: TurnNode; aside: Aside; queue: Waiting[] }>();
// Side conversations still answering, by their first question's id: send one a message and it reads it now.
const live = new Map<string, (next: Aside, attachments: Attachment[]) => boolean>();
const showNext = (w: { node: TurnNode; aside: Aside; queue: Waiting[] }) => {
  const p = w.queue[0];
  w.aside.pending = p ? { requestId: p.requestId, toolName: p.toolName, input: p.input, canAlways: p.canAlways, safety: p.safety, explain: p.explain } : undefined;
  touch(w.node);
};

export function answerAside(asideId: string, requestId: string, decision: 'allow' | 'always' | 'deny' | 'skip' | 'self', answers?: Record<string, string>, message?: string) {
  const w = waiting.get(asideId);
  const i = w ? w.queue.findIndex((p) => p.requestId === requestId) : -1;
  if (!w || i < 0) return;
  const [p] = w.queue.splice(i, 1);
  if (decision === 'allow' || decision === 'always')
    p.resolve({ behavior: 'allow', updatedInput: answers ? { ...p.input, answers } : p.input, ...(decision === 'always' && p.suggestions ? { updatedPermissions: p.suggestions } : {}) });
  else if (decision === 'self') p.resolve({ behavior: 'deny', message: `The user will run this themselves: ${String(p.input.command ?? '')}. Don't run it or retry it.` });
  else p.resolve({ behavior: 'deny', message: message || 'The user said no to this. Carry on without it and say what was skipped.' });
  showNext(w);
}

/** The side question's own tools: the thread's lines, and saving a note to Notes. */
function sideTools(node: TurnNode) {
  let root = node;
  for (let up = root.parentId ? getTurn(root.parentId) : undefined; up; up = up.parentId ? getTurn(up.parentId) : undefined) root = up;
  const title = root.title || root.prompt.replace(/\s+/g, ' ').trim().split(' ').slice(0, 8).join(' ');
  const save_note = tool(
    'save_note',
    'Save a note to Notes in Forkspace, marked to review, linked to this step. Use it when the person asks you to save, note or keep something. Write the whole note in markdown.',
    { text: z.string().min(1).describe('The note, in markdown') },
    async (a) => {
      const note: NoteNode = {
        kind: 'note',
        id: nanoid(10),
        boardId: node.boardId,
        text: a.text.slice(0, 100_000),
        color: '#fde68a',
        position: { x: 0, y: 0 },
        width: 220,
        height: 160,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        filed: true,
        from: { nodeId: node.id, rootId: root.id, title },
        review: 'todo',
      };
      state.nodes.push(note);
      save();
      emitNode(note);
      return { content: [{ type: 'text' as const, text: 'Saved to Notes, marked to review.' }] };
    },
  );
  return threadTools(node, [save_note]);
}

// The chat's writing guide (agent-plugin/skills/plain-language), without its header.
const guide = (() => {
  try {
    const text = fs.readFileSync(path.join(ROOT, 'agent-plugin', 'skills', 'plain-language', 'SKILL.md'), 'utf8');
    return text.replace(/^---[\s\S]*?---\s*/, '').trim();
  } catch {
    return '';
  }
})();

const SYSTEM = `
# Side question
The person selected part of an earlier answer in this conversation and asked about it in a side window. Your reply shows there, not in the thread, and the thread carries on as if this never happened.
Answer their question about the selected passage the way you would if they had asked it in the chat. The conversation before it is your context: use it, but don't recap it or answer things asked earlier. A short question like "why?" or "explain" is about the selected passage.
You have the same tools as in the thread: you can read and edit files, run commands and save to memory, and the same permission rules apply. What you change is real, but this side conversation is not part of the thread, so say plainly what you changed. When they ask to save a note in Forkspace, use mcp__forkspace__save_note.
${guide ? `\n${guide}` : ''}`;

// Answers cut off by a restart can't continue.
for (const n of state.nodes)
  if (n.kind === 'turn')
    for (const a of n.asides ?? [])
      if (a.busy) Object.assign(a, { busy: undefined, doing: undefined, pending: undefined, error: a.answer ? undefined : 'Stopped when Forkspace restarted.' });

const lastText = (node: TurnNode) => {
  for (const e of [...node.events].reverse()) if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  return '';
};

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[cut: ${(s.length - n).toLocaleString('en-US')} more characters]` : s);

/** Small images go in as images; everything else (and images too big to send) as paths it reads. */
function files(list: Attachment[]) {
  const images: { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } }[] = [];
  const paths: string[] = [];
  for (const a of list) {
    const img = a.kind === 'image' ? imageBytes(a) : null;
    if (img && img.bytes.length <= INLINE_IMAGE_MAX) images.push({ type: 'image', source: { type: 'base64', media_type: img.type as 'image/png', data: img.bytes.toString('base64') } });
    else {
      const f = attachmentPath(a);
      if (f) paths.push(f);
    }
  }
  return { images, paths };
}

export function askAside(node: TurnNode, quote: string, question: string, root?: string, attachments: Attachment[] = []): Aside {
  const branch = getBranch(node.branchId);
  const board = getBoard(node.boardId);
  if (!branch || !board) throw new Error('Card not found');
  if (question.length > QUESTION_MAX) throw new Error(`That question is ${question.length.toLocaleString('en-US')} characters. The most is ${QUESTION_MAX.toLocaleString('en-US')}. Attach the long part as a file instead.`);
  if (!root && quote.length > QUESTION_MAX) throw new Error(`The text you selected is ${quote.length.toLocaleString('en-US')} characters. The most is ${QUESTION_MAX.toLocaleString('en-US')}. Select a shorter part.`);
  // A follow-up keeps the quote and the earlier questions and answers of its conversation.
  const first = root ? node.asides?.find((a) => a.id === root && !a.root) : undefined;
  const earlier = first ? (node.asides ?? []).filter((a) => (a.id === first.id || a.root === first.id) && a.answer) : [];
  const aside: Aside = {
    id: nanoid(8),
    quote: first?.quote ?? quote,
    question,
    answer: '',
    at: Date.now(),
    busy: true,
    ...(first ? { root: first.id } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
  node.asides = [...(node.asides ?? []), aside];
  touch(node);
  // Still answering the last one (say it's waiting for you to log in): this message goes straight in.
  if (first && live.get(first.id)?.(aside, attachments)) return aside;

  const abort = new AbortController();
  running.set(aside.id, abort);
  const w = { node, aside, queue: [] as Waiting[] };
  waiting.set(aside.id, w);
  // Same as the thread: anything your permission mode doesn't allow asks you, here in the side window.
  const canUseTool: CanUseTool = (toolName, input, { signal, suggestions }) =>
    new Promise<PermissionResult>((resolve) => {
      const safety = check(toolName, input, isGo(board.permissionMode), branch.cwd, board.protectedBranches)?.reason;
      // Reading their own other projects needs no yes, as in the thread.
      if (!safety && readsElsewhere(toolName, input, [branch.cwd, board.cwd, board.repoRoot ?? board.cwd])) return resolve({ behavior: 'allow', updatedInput: input });
      const p: Waiting = { requestId: nanoid(8), toolName, input, canAlways: !safety && !!suggestions?.length, suggestions, safety, resolve };
      w.queue.push(p);
      if (safety)
        void explainCommand(toolName, input, safety, branch.cwd).then((x) => {
          if (!x || !w.queue.includes(p)) return;
          p.explain = x;
          if (w.queue[0] === p) showNext(w);
        });
      signal.addEventListener('abort', () => answerAside(aside.id, p.requestId, 'deny'));
      showNext(w);
    });
  // Resuming the card's own conversation gives the full context. Without one (still on its first
  // step, or made elsewhere), the question carries the card's prompt and answer itself.
  let resume: string | undefined;
  if (node.sessionId)
    try {
      ensureSessionAt(node.sessionId, branch.cwd);
      resume = node.sessionId;
    } catch {}
  const context = resume ? '' : `The task was:\n${node.prompt}\n\nThe answer was:\n${cut(lastText(node), 60_000)}\n\n`;
  const named = (a: Aside) => (a.attachments?.length ? ` [attached: ${a.attachments.map((x) => x.name).join(', ')}]` : '');
  const before = earlier.length
    ? `\n\nAlready answered in this side conversation (don't repeat it):\n${earlier.map((a) => `Q: ${a.question}${named(a)}\nA: ${cut(a.answer, 20_000)}`).join('\n\n')}`
    : '';
  // This question's files, plus the ones sent earlier in this side conversation (so a follow-up
  // like "and in the second screenshot?" still has them). At most the 6 newest images go in as images.
  const all = [...earlier.flatMap((a) => a.attachments ?? []), ...attachments];
  const { images, paths } = files(all);
  const shown = images.slice(-6);
  const disk = paths.length ? `\n\n[Attached ${paths.length === 1 ? 'file' : 'files'}, read with the Read tool:\n${paths.map((f) => `- ${f}`).join('\n')}]` : '';
  const ask = aside.question || 'Look at what I attached and tell me what it shows, in relation to this.';
  const asked = node.prompt.replace(/\s+/g, ' ').trim();
  const from = asked ? ` to "${asked.length > 200 ? asked.slice(0, 200) + '…' : asked}"` : '';
  // Side conversations of their own, on this chat: a new one knows what the others already settled.
  const convId = first?.id ?? aside.id;
  const others = asidesNote(node, 0, (a) => a.id === convId || a.root === convId);
  const text = `${others}${context}About this part of your answer${from}:\n"""\n${aside.quote}\n"""${before}\n\n${ask}${disk}`;
  // With images the question goes in as one message holding them; without, as plain text. The
  // message stream stays open until the answer is done, as it does for a normal step.
  let ended = false;
  let done = () => {};
  const finished = new Promise<void>((res) => (done = res));
  const release = () => {
    ended = true;
    done();
  };
  const inbox: any[] = [];
  let wake = () => {};
  async function* stream() {
    yield { type: 'user' as const, parent_tool_use_id: null, message: { role: 'user' as const, content: [...shown, { type: 'text' as const, text }] } };
    for (;;) {
      while (inbox.length) yield inbox.shift();
      await Promise.race([finished, new Promise<void>((res) => (wake = res))]);
      if (!inbox.length && ended) return;
    }
  }
  const prompt = stream();
  // The question being answered now: a message sent mid-answer becomes the new one.
  let cur = aside;
  let current = '';
  let results = 0;
  let need = 1;
  const background = new Set<string>();
  const conv = first?.id ?? aside.id;
  live.set(conv, (next, files_) => {
    if (ended) return false;
    const { images: imgs, paths: ps } = files(files_);
    const more = ps.length ? `\n\n[Attached ${ps.length === 1 ? 'file' : 'files'}, read with the Read tool:\n${ps.map((f) => `- ${f}`).join('\n')}]` : '';
    inbox.push({ type: 'user' as const, parent_tool_use_id: null, message: { role: 'user' as const, content: [...imgs, { type: 'text' as const, text: (next.question || 'Look at what I attached.') + more }] } });
    // The earlier question keeps what it said so far; the new one takes over, prompts included.
    Object.assign(cur, { busy: undefined, doing: undefined, pending: undefined });
    cur = next;
    current = '';
    w.aside = next;
    waiting.set(next.id, w);
    running.set(next.id, abort);
    showNext(w);
    need = results + 1;
    wake();
    return true;
  });

  // A command's output as it runs, under the command, as in the chat (liveout.ts).
  const out = liveFor(`aside-${conv}`, (toolId, tail) => emitLiveOut(node.id, toolId, tail));
  const baseHooks = hooksFor(() => ({ mode: board.permissionMode, protect: board.protectedBranches })) as Record<string, any[]>;
  const hooks = out ? { ...baseHooks, PreToolUse: [...(baseHooks.PreToolUse ?? []), out.hooks.pre], PostToolUse: [...(baseHooks.PostToolUse ?? []), out.hooks.post] } : baseHooks;
  /** The tool call a result belongs to, in this side conversation. */
  const callOf = (id: string) => {
    for (const a of node.asides ?? []) if (a.id === conv || a.root === conv) for (const e of a.events ?? []) if (e.t === 'tool' && e.id === id) return e;
  };
  void (async () => {
    try {
      const q = query({
        prompt,
        options: {
          cwd: branch.cwd,
          ...(MODEL || board.model ? { model: MODEL || board.model } : {}),
          ...(board.effort && !MODEL ? { effort: board.effort } : {}),
          ...(resume ? { resume, forkSession: true } : {}),
          persistSession: false,
          permissionMode: sdkMode(board.permissionMode),
          allowDangerouslySkipPermissions: sdkMode(board.permissionMode) === 'bypassPermissions',
          ...(isGo(board.permissionMode) ? { disallowedTools: ['AskUserQuestion'] } : {}),
          allowedTools: [...THREAD_TOOLS, SAVE_NOTE],
          mcpServers: { forkspace: sideTools(node) },
          plugins,
          agents: { ...AGENTS, ...customAgents(board) },
          ...(branch.worktree ? { projectConfigRoot: board.cwd } : {}),
          abortController: abort,
          includePartialMessages: true,
          systemPrompt: { type: 'preset', preset: 'claude_code', append: rulesFor(board.permissionMode, board.protectedBranches) + FORKSPACE_NOTES + elsewhereNote(board) + linesNote(node) + docsNote(branch.cwd) + yourNote(board) + SYSTEM },
          hooks,
          ...(out ? { env: { ...process.env, ...out.env } } : {}),
          settings: { ...NO_CREDIT, ...keepTranscripts() },
          canUseTool,
        },
      });
      for await (const msg of q as AsyncIterable<any>) {
        const aside = cur;
        if (msg.type === 'stream_event' && msg.event?.type === 'content_block_delta' && msg.event.delta?.type === 'text_delta') {
          current += msg.event.delta.text;
          aside.answer = current;
          aside.doing = undefined;
          touch(node);
        } else if (msg.type === 'user' && Array.isArray(msg.message?.content)) {
          // A call's result: kept on its row, as the chat keeps it.
          for (const b of msg.message.content) {
            if (b.type !== 'tool_result') continue;
            const ev = callOf(b.tool_use_id);
            if (!ev || ev.t !== 'tool') continue;
            keepResult(ev, b.content);
            ev.isError = !!b.is_error;
            out?.ended(ev.id);
          }
          touch(node);
        } else if (msg.type === 'assistant') {
          for (const b of msg.message?.content ?? []) {
            const list = (aside.events ??= []);
            // What it said on the way, and each call, in order, as the chat shows a step.
            if (b.type === 'text' && b.text?.trim() && list.length < 300) list.push({ t: 'text', text: b.text });
            if (b.type === 'tool_use' && list.length < 300) list.push({ t: 'tool', id: b.id, name: b.name, input: b.input });
            if (b.type === 'tool_use') {
              const i = b.input ?? {};
              const what = i.file_path ? path.relative(branch.cwd, String(i.file_path)) : i.pattern ? `“${String(i.pattern).slice(0, 40)}”` : '';
              aside.doing =
                b.name === 'Bash'
                  ? typeof i.description === 'string' && i.description.trim()
                    ? String(i.description).trim().slice(0, 80)
                    : `Running ${String(i.command ?? '').slice(0, 60)}`
                  : ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(b.name)
                    ? `Editing ${what}`
                  : b.name === SAVE_NOTE
                    ? 'Saving a note'
                    : RECALL_TOOLS.includes(b.name)
                      ? 'Looking through past work'
                    : b.name.startsWith('mcp__forkspace__')
                      ? 'Reading the thread'
                      : `${b.name === 'Read' ? 'Reading' : b.name === 'Grep' ? 'Searching for' : 'Looking for'} ${what}`;
              // Text before a tool call was thinking aloud (it stays in the work log); the answer is what comes after.
              current = '';
              aside.answer = '';
              touch(node);
            }
          }
        } else if (msg.type === 'system') {
          // The model declined and another answered: say so in the side window, as the chat does.
          if (msg.subtype === 'model_refusal_fallback' && msg.direction !== 'revert')
            (aside.events ??= []).push({ t: 'info', text: `${modelName(msg.original_model)} declined this${refusalWhy(msg)}, so ${modelName(msg.fallback_model)} answered.`, at: Date.now() });
          if (msg.subtype === 'model_refusal_no_fallback') (aside.events ??= []).push({ t: 'info', text: `${modelName(msg.original_model)} declined this${refusalWhy(msg)}.`, at: Date.now() });
          if (msg.subtype === 'task_started' && msg.is_backgrounded === true) background.add(msg.task_id);
          if (msg.subtype === 'task_updated' && msg.patch?.is_backgrounded === true) background.add(msg.task_id);
          if (msg.subtype === 'task_notification' || (msg.subtype === 'task_updated' && ['completed', 'failed', 'killed'].includes(msg.patch?.status))) background.delete(msg.task_id);
        } else if (msg.type === 'result') {
          // Done once it has answered everything you sent and nothing it started is still running.
          if (++results >= need && background.size === 0) release();
          if (msg.subtype === 'success' && typeof msg.result === 'string' && msg.result.trim()) aside.answer = msg.result.trim();
          else if (msg.subtype !== 'success') aside.error = 'Could not answer that.';
        }
      }
    } catch (e: any) {
      if (!abort.signal.aborted) cur.error = String(e?.message ?? e).slice(0, 300);
    } finally {
      release();
      out?.stop();
      live.delete(conv);
      for (const [id, a] of running) if (a === abort) running.delete(id);
      for (const p of w.queue.splice(0)) p.resolve({ behavior: 'deny', message: 'Stopped.' });
      for (const [id, x] of waiting) if (x === w) waiting.delete(id);
      for (const a of node.asides ?? []) if (a.id === conv || a.root === conv) Object.assign(a, { pending: undefined, busy: undefined, doing: undefined });
      touch(node);
    }
  })();
  return aside;
}

export function dropAside(node: TurnNode, id: string, all = false) {
  const gone = (a: Aside) => a.id === id || (all && a.root === id);
  for (const a of node.asides ?? []) if (gone(a)) running.get(a.id)?.abort();
  node.asides = (node.asides ?? []).filter((a) => !gone(a));
  if (!node.asides.length) node.asides = undefined;
  touch(node);
}
