import { query, tool, type HookCallbackMatcher, type HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import { nanoid } from 'nanoid';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Aside, Attachment, NoteNode, TurnNode } from '../shared/types.ts';
import { INLINE_IMAGE_MAX, attachmentPath, imageBytes } from './attachments.ts';
import { check, safetyHooks } from './guard.ts';
import { looksOnly } from './lookonly.ts';
import { emitNode, touch } from './runner.ts';
import { ensureSessionAt } from './sessions.ts';
import { getBoard, getBranch, getTurn, save, state } from './store.ts';
import { THREAD_TOOLS, threadTools } from './threads.ts';
import { ROOT } from './updater.ts';

// Quick side questions: select part of a card's answer, ask "what is this?", read the answer
// beside it, move on. The question runs on a throwaway copy of the card's conversation (so it
// knows everything the agent knew), may read the code, run commands that only look and save a
// note, never changes the code, and is never added to the thread.

// Ask answers the way the chat does: the project's model and effort, your settings and
// CLAUDE.md, and the same writing guide the chat's agents follow. Set FORKSPACE_ASK_MODEL to
// pin a model for side questions only.
const MODEL = process.env.FORKSPACE_ASK_MODEL || '';
// Looking things up only: the code, the web, and commands that only look (checked by looksOnly).
const READ_ONLY = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'];
const SAVE_NOTE = 'mcp__forkspace__save_note';
const ALLOWED = [...READ_ONLY, ...THREAD_TOOLS, SAVE_NOTE];
const REFUSED = 'Side questions can only run commands that look, like git status, ls or npm ls. Ask in the thread for anything that changes things.';

/** Turns away any command that could change something, even ones your settings allow. */
const lookOnlyHook: HookCallbackMatcher = {
  matcher: 'Bash',
  hooks: [
    async (input: any): Promise<HookJSONOutput> =>
      looksOnly(String(input?.tool_input?.command ?? '')) ? {} : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REFUSED } },
  ],
};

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
const running = new Map<string, AbortController>();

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
You can read the code, search the web and run commands that only look (git status, git log, ls, npm ls, gh pr view). When they ask you to save or note something, save it with mcp__forkspace__save_note. You can't edit files or run commands that change anything. If that would answer it, say what you'd do, and that they can ask for it in the thread.
${guide ? `\n${guide}` : ''}`;

// Answers cut off by a restart can't continue.
for (const n of state.nodes)
  if (n.kind === 'turn')
    for (const a of n.asides ?? [])
      if (a.busy) Object.assign(a, { busy: undefined, doing: undefined, error: a.answer ? undefined : 'Stopped when Forkspace restarted.' });

const lastText = (node: TurnNode) => {
  for (const e of [...node.events].reverse()) if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  return '';
};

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
  // A follow-up keeps the quote and the earlier questions and answers of its conversation.
  const first = root ? node.asides?.find((a) => a.id === root && !a.root) : undefined;
  const earlier = first ? (node.asides ?? []).filter((a) => (a.id === first.id || a.root === first.id) && a.answer) : [];
  const aside: Aside = {
    id: nanoid(8),
    quote: (first?.quote ?? quote).slice(0, 4000),
    question: question.slice(0, 2000),
    answer: '',
    at: Date.now(),
    busy: true,
    ...(first ? { root: first.id } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
  node.asides = [...(node.asides ?? []), aside].slice(-80);
  touch(node);

  const abort = new AbortController();
  running.set(aside.id, abort);
  // Resuming the card's own conversation gives the full context. Without one (still on its first
  // step, or made elsewhere), the question carries the card's prompt and answer itself.
  let resume: string | undefined;
  if (node.sessionId)
    try {
      ensureSessionAt(node.sessionId, branch.cwd);
      resume = node.sessionId;
    } catch {}
  const context = resume ? '' : `The task was:\n${node.prompt}\n\nThe answer was:\n${lastText(node).slice(0, 12000)}\n\n`;
  const named = (a: Aside) => (a.attachments?.length ? ` [attached: ${a.attachments.map((x) => x.name).join(', ')}]` : '');
  const before = earlier.length
    ? `\n\nAlready answered in this side conversation (don't repeat it):\n${earlier.map((a) => `Q: ${a.question}${named(a)}\nA: ${a.answer.slice(0, 3000)}`).join('\n\n')}`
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
  const text = `${context}About this part of your answer${from}:\n"""\n${aside.quote}\n"""${before}\n\n${ask}${disk}`;
  // With images the question goes in as one message holding them; without, as plain text. The
  // message stream stays open until the answer is done, as it does for a normal step.
  let release = () => {};
  const finished = new Promise<void>((res) => (release = res));
  async function* withImages() {
    yield { type: 'user' as const, parent_tool_use_id: null, message: { role: 'user' as const, content: [...shown, { type: 'text' as const, text }] } };
    await finished;
  }
  const prompt = shown.length ? withImages() : text;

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
          tools: [...READ_ONLY, 'Bash'],
          allowedTools: ALLOWED,
          mcpServers: { forkspace: sideTools(node) },
          maxTurns: 20,
          abortController: abort,
          includePartialMessages: true,
          systemPrompt: { type: 'preset', preset: 'claude_code', append: SYSTEM },
          hooks: { PreToolUse: [lookOnlyHook, ...(safetyHooks.PreToolUse ?? [])] },
          canUseTool: async (name, input) =>
            name === 'Bash' && !looksOnly(String(input?.command ?? ''))
              ? { behavior: 'deny', message: REFUSED }
              : (ALLOWED.includes(name) || name === 'Bash') && !check(name, input)
                ? { behavior: 'allow', updatedInput: input }
                : { behavior: 'deny', message: REFUSED },
        },
      });
      let current = '';
      for await (const msg of q as AsyncIterable<any>) {
        if (msg.type === 'stream_event' && msg.event?.type === 'content_block_delta' && msg.event.delta?.type === 'text_delta') {
          current += msg.event.delta.text;
          aside.answer = current;
          aside.doing = undefined;
          touch(node);
        } else if (msg.type === 'assistant') {
          for (const b of msg.message?.content ?? []) {
            if (b.type === 'tool_use') {
              const i = b.input ?? {};
              const what = i.file_path ? path.relative(branch.cwd, String(i.file_path)) : i.pattern ? `“${String(i.pattern).slice(0, 40)}”` : '';
              aside.doing =
                b.name === 'Bash'
                  ? `Running ${String(i.command ?? '').slice(0, 60)}`
                  : b.name === SAVE_NOTE
                    ? 'Saving a note'
                    : b.name.startsWith('mcp__forkspace__')
                      ? 'Reading the thread'
                      : `${b.name === 'Read' ? 'Reading' : b.name === 'Grep' ? 'Searching for' : 'Looking for'} ${what}`;
              // Text before a tool call was thinking aloud; the answer is what comes after.
              current = '';
              touch(node);
            }
          }
        } else if (msg.type === 'result') {
          release();
          if (msg.subtype === 'success' && typeof msg.result === 'string' && msg.result.trim()) aside.answer = msg.result.trim();
          else if (msg.subtype !== 'success') aside.error = msg.subtype === 'error_max_turns' ? 'It took too long. Try a narrower question.' : 'Could not answer that.';
        }
      }
    } catch (e: any) {
      if (!abort.signal.aborted) aside.error = String(e?.message ?? e).slice(0, 300);
    } finally {
      release();
      running.delete(aside.id);
      aside.busy = undefined;
      aside.doing = undefined;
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
