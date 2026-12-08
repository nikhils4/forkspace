import { query } from '@anthropic-ai/claude-agent-sdk';
import { nanoid } from 'nanoid';
import path from 'node:path';
import type { Aside, Attachment, TurnNode } from '../shared/types.ts';
import { INLINE_IMAGE_MAX, attachmentPath, imageBytes } from './attachments.ts';
import { check, safetyHooks } from './guard.ts';
import { touch } from './runner.ts';
import { ensureSessionAt } from './sessions.ts';
import { getBoard, getBranch, state } from './store.ts';

// Quick side questions: select part of a card's answer, ask "what is this?", read the answer
// beside it, move on. The question runs on a throwaway copy of the card's conversation (so it
// knows everything the agent knew), may read the code, never changes anything, and is never
// added to the thread.

const MODEL = process.env.FORKSPACE_ASK_MODEL || 'sonnet';
const READ_ONLY = ['Read', 'Grep', 'Glob'];
const running = new Map<string, AbortController>();

const SYSTEM = `You answer one side question about a passage the developer selected in an earlier answer, while they read it.
Scope: answer only their latest question, about the selected passage. Everything before it in the conversation is background, there so you get the details right. Never summarise that conversation, list what was asked before, or answer other questions from it. A vague question ("explain", "why?", "what is this") means: explain the selected passage.
Shape: the first sentence answers the question directly. No preamble, no recap, no headings. Short by default: two to five sentences, or up to five short bullets. Go longer only when they ask for depth.
Words: say what it is and why it matters in everyday language, with real names and \`path:line\` where that helps. Explain a technical term in a few words the first time it appears.
You may read the code (Read, Grep, Glob) to be accurate. Never change anything.`;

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
  const from = asked ? ` (from your answer to: "${asked.length > 200 ? asked.slice(0, 200) + '…' : asked}")` : '';
  const text = `${context}SIDE QUESTION. Answer only this one, about the passage below. Don't go back over the rest of the conversation.\n\nSelected passage${from}:\n"""\n${aside.quote}\n"""${before}\n\nQuestion: ${ask}${disk}`;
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
          model: MODEL,
          cwd: branch.cwd,
          ...(resume ? { resume, forkSession: true } : {}),
          persistSession: false,
          tools: READ_ONLY,
          allowedTools: READ_ONLY,
          maxTurns: 12,
          abortController: abort,
          includePartialMessages: true,
          systemPrompt: { type: 'preset', preset: 'claude_code', append: SYSTEM },
          settingSources: [],
          hooks: safetyHooks,
          canUseTool: async (name, input) =>
            READ_ONLY.includes(name) && !check(name, input) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Side questions only read the code.' },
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
              aside.doing = `${b.name === 'Read' ? 'Reading' : b.name === 'Grep' ? 'Searching for' : 'Looking for'} ${what}`;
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
