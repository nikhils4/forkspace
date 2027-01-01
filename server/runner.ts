import { LIST_REPEATS, repeatNote, repeatTools } from './repeats.ts';
import { linesNote, savedSteps, THREAD_TOOLS, threadTools } from './threads.ts';
import { DIAGRAM_TOOL, learnHook, liveNote, repairDiagram, taughtNote } from './journal.ts';
import { noteAgents, stopOwn } from './leftovers.ts';
import { check, hooksFor, isGo, keyOf, NO_CREDIT, rulesFor, rulesNote, sdkMode, setOnSaved } from './guard.ts';
import { checkTools, ghWarning, inCloud, toolsNote } from './toolcheck.ts';
import { toolsSwapping } from './toolupdate.ts';
import { shellEditHooks } from './shelledits.ts';
import { randomUUID } from 'node:crypto';
import { query, type CanUseTool, type PermissionResult, type PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { nanoid } from 'nanoid';
import path from 'node:path';
import { AGAIN, CARRY_ON } from '../shared/pr.ts';
import { docsNote } from './projectdocs.ts';
import type { AlsoIn, Attachment, Board, Branch, PendingPermission, Position, TurnEvent, TurnNode } from '../shared/types.ts';
import { INLINE_IMAGE_MAX, attachmentPath, imageBytes } from './attachments.ts';
import { mentionNote } from './mentions.ts';
import * as g from './git.ts';
import { explainCommand, threadTitle } from './tutor.ts';
import { capture, saveShot } from './shots.ts';
import { ensureSessionAt, keepTranscripts, TranscriptGone } from './sessions.ts';
import { HOME, getBoard, getBranch, getTurn, save, state } from './store.ts';
import { ROOT } from './updater.ts';
import { CUSTOM_CSS } from './look.ts';
import fs from 'node:fs';
import { aroundNote, memoText } from './context.ts';
import { ADVERSARY_PROMPT } from './reviewlens.ts';
import { afterTurn, briefHooks, readOnlyStep, roleFor, teamNote, teamPrefix } from './team.ts';
import { planPrefix, readsOnly, stepMode, stepPlan, toolsOff } from './plan.ts';
import { stepStat, threadStat } from './changes.ts';
import { chromeAsked, chromeNote } from './chrome.ts';
import { elsewhereNote, readsElsewhere } from './recall.ts';
import { homeNote } from './home.ts';
import { mainNote, startNote } from './prline.ts';
import { runSetup, setupLine, setupNote } from './scripts.ts';
import { liveFor, type Live } from './liveout.ts';
import { paceHook } from './pace.ts';

// Skills every agent gets from Forkspace (plain language, checking its work, restyling
// Forkspace when asked), shipped as a local Claude Code plugin in agent-plugin/.
const PLUGIN_DIR = path.join(ROOT, 'agent-plugin');
export const plugins = fs.existsSync(path.join(PLUGIN_DIR, '.claude-plugin', 'plugin.json')) ? [{ type: 'local' as const, path: PLUGIN_DIR, skipMcpDiscovery: true }] : [];
/** Sub-agents every agent can call on. The adversary's only job is to find what's wrong. */
export const AGENTS = {
  adversary: {
    description:
      'Adversarial reviewer for a quick look mid-task: it hunts for bugs, paths that disagree, access holes, stale screens, broken edge cases and claims that are not true. Give it what changed and what you claim works. It never edits files. Before a push or a pull request, use mcp__forkspace__review_changes instead: it reviews the whole branch.',
    prompt: ADVERSARY_PROMPT,
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    disallowedTools: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'],
  },
};
/** The sub-agents you made for this project, in the shape Claude Code takes. */
export function customAgents(board: Board) {
  const out: Record<string, { description: string; prompt: string; tools?: string[]; disallowedTools?: string[] }> = {};
  for (const a of board.subagents ?? [])
    out[a.name] = {
      description: a.description,
      prompt: a.prompt,
      ...(a.canEdit ? {} : { disallowedTools: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] }),
    };
  return out;
}

/** Adds the shell-edit snapshot hooks next to the others: the snapshot runs after the safety check. */
const withShellEdits = (h: Record<string, any[]>, e: ReturnType<typeof shellEditHooks>) => ({ ...h, PreToolUse: [...(h.PreToolUse ?? []), e.pre], PostToolUse: [...(h.PostToolUse ?? []), e.post] });

export const FORKSPACE_NOTES = `

# Working in Forkspace
The person reads your messages in Forkspace, often while other agents run. Before you write to them, follow the forkspace:plain-language skill. Before you say a task is done or fixed, follow the forkspace:check-your-work skill.
The chat shows every command and edit you make as you make them. Before each batch of commands or edits, write one short plain sentence: what you're about to do and why. Give every shell command a description in plain words; it's the line the person reads.
Reading GitHub: use the gh command line if it is installed and signed in (gh auth status). For a pull request's conversation run \`gh pr view <number> --comments\`; for review comments on code run \`gh api repos/{owner}/{repo}/pulls/<number>/comments\`; for reviews use \`gh pr view <number> --json reviews,comments\`. Don't report GitHub as unreachable without trying gh. If gh is missing, say the user can install it and run gh auth login.
Connected services (Linear, Gmail and others) appear as mcp__ tools. If one you need isn't among your tools, say which service isn't connected and that the user can connect it (Forkspace Settings, Connections); don't call it a broken connection.
Changing Forkspace itself: add projects with mcp__forkspace__add_project, list them with mcp__forkspace__list_projects, rename one or change its model with mcp__forkspace__update_project. Use these; never connect to the running app or read its key in ~/.forkspace.
Doing something again and again (every morning, every hour): mcp__forkspace__repeat_task sets it up, and Forkspace runs it by itself in this chat, with no window open. Use it when the person asks for that. Ask them the time and whether to be told when it finishes, if they didn't say. See or stop them with mcp__forkspace__list_repeats and mcp__forkspace__stop_repeat.
Commands you give the person to run: they may paste one into any terminal, or press Run, and that terminal can be in another folder, often their home folder, which isn't a git repo. So every command block works by itself from anywhere:
- Start it with \`cd\` and the full path of the folder it belongs in, for example \`cd /Users/sam/code/shop && git push -u origin fix-login\`. Never \`cd .\`, a relative path, or "from the project folder". Put the path in double quotes if it has spaces or symbols, and write it out in full (a quoted ~ doesn't work).
- Join the steps with \`&&\`, so if the folder is wrong or a step fails, nothing after it runs. Several blocks: each one starts with its own \`cd\`.
- Use the folder the work is really in: your own working folder if that is a worktree, not the main checkout. Before you give a git command, check that folder is the right repo and branch (\`git -C <folder> status -sb\`), and name the remote and branch when pushing.
- Fill in real values, no placeholders. Add files by name, not \`git add .\` or \`-A\`. Nothing that deletes, resets or force-pushes unless they asked; then say in one line what would be lost.
- This also goes for commands in summaries, handoffs and answers to side questions. Only commands that don't depend on a folder (\`gh auth login\`, \`brew install jq\`) go without the \`cd\`.
Changing files: use your Edit, MultiEdit and Write tools, one file at a time, never a shell command (sed -i, perl -pi, a heredoc or cat >, a python or node script that writes files). The person watches each edit in the chat as a code window, and shell edits are hard to follow there. Shell is fine for files a tool makes (a formatter, codegen, npm install, a build).
Waiting on CI: never block on it (no gh run watch, gh pr checks --watch or sleep loops). While a command runs the person can't reach you. Check once, report where things stand and stop; Forkspace watches the PR checks and shows failures.
Forkspace's own styles: ${CUSTOM_CSS}. If the person asks to change how Forkspace looks, follow the forkspace:forkspace-look skill.`;

/** The person's other projects, so an agent knows it can read across repos (a frontend and its
 * API, a service and the library it calls) without being told where they live. */
export function projectsNote(board: Board) {
  const home = process.env.HOME ?? '';
  const others = state.boards.filter((b) => !b.home && b.id !== board.id && b.cwd !== board.cwd).slice(0, 30);
  if (!others.length) return '';
  const where = (p: string) => (home && p.startsWith(home) ? `~${p.slice(home.length)}` : p);
  return `

# The person's other projects
This project is ${board.name} (${where(board.cwd)}). The person also works on these, on this machine:
${others.map((b) => `- ${b.name}: ${where(b.repoRoot ?? b.cwd)}`).join('\n')}
When a task touches one of them (a shared API, a library, a client of this code), read its code there instead of guessing or saying you can't see it. Change files only in this project unless the person asks.`;
}

/** What the person wrote for every agent (Settings) and for this project's (project settings). Their
 * words, after Forkspace's own; the safety rules still hold, since they're enforced before every tool. */
export function yourNote(board: Board) {
  const all = state.instructions?.trim();
  const here = board.instructions?.trim();
  if (!all && !here) return '';
  return `

# The person's own instructions (set by them in Forkspace)
Follow these as if they wrote them in this chat. Forkspace's safety rules above still come first.${all ? `\n\n${all}` : ''}${here ? `\n\nFor this project (${board.name}):\n${here}` : ''}`;
}

/**
 * How work is done here, told to every agent: understand first, raise questions before building
 * instead of guessing, build it clean, and get bigger or riskier changes attacked before
 * reporting. A brief step is told how to raise questions in its own note. Go mode never stops,
 * so there the guesses are said out loud first instead.
 */
export function workNote(node: TurnNode, board: Board) {
  const go = isGo(board.permissionMode);
  const ask =
    node.teamRole === 'brief'
      ? ''
      : go
        ? `
- Go mode doesn't stop to ask. So where you would have asked (the request can mean two things, a choice that's expensive to undo, a clash with what the code does today, a fact you can't find), pick the reading that is safest to undo, and start your first message with "Assumed:" lines, one per guess, before you change anything. The person can redirect you while you work. Repeat them in your final report.`
        : `
- Then hold a question round before you build. Once you've read enough to know the real choices, ask every question whose answer would change what you build, all at once, before you change any file. Go through: what exactly is in and out of scope; what should happen in edge cases and on failure; data shapes, names and anything public or hard to undo (an API, a migration, deleting something); how it should look and behave for the user; which existing pattern to follow when there are two; tests and rollout. Also ask when the request clashes with what the code does today, or you need a fact you can't find (which environment, which account, what the real data looks like).
- Ask with AskUserQuestion: two to four concrete options each, your recommendation first and why. It takes up to four questions at a time; if you have more, ask the next set right after the answers. If you don't have that tool, ask in your message and stop before changing any file. After the answers, build without stopping again unless something new and important comes up.
- Don't ask what reading the code answers, and don't ask about small details you can decide: decide, and list those as "Assumed:" lines at the top of your report. A quick, clear task needs no question round at all.`;
  const review = node.teamRole
    ? ''
    : `
- Forkspace reviews the whole branch itself when it's pushed or a pull request opens, and sends you what must be fixed as your next message. So don't stop to review small changes yourself. Before a push or a pull request, run mcp__forkspace__review_changes once, fix what it says must be fixed, then push. Don't run it again to check your fixes.`;
  return `

# How good work is done here
The person wants work a senior engineer would sign off on: correct, clean, and no surprises. They would much rather answer a question now than find a wrong guess later.

Before you change anything
- Read first: the code you'll touch, what calls it, and how this codebase already solves the same kind of problem. Reuse what's there before writing something new.${ask}
- If you see something wrong or risky that you weren't asked about (a bug nearby, a test that already fails, a security hole), say so. Don't quietly fix it and don't quietly leave it.

While you build
- Make the smallest change that fully solves the problem, written the way the code around it is written: same naming, structure and error handling.
- Think through what the change opens up: empty or missing input, the wrong type, something huge, the thing you call failing, two happening at once. Handle the ones that can really happen here.
- Fixing a bug starts with making it happen. Where the project has tests, add one that fails without your fix. New behaviour gets a test in the project's own style.
- Leave nothing behind: no debug output, commented-out code, unused code, or TODOs for things you were asked to do.${review}`;
}

type Emit = (msg: import('../shared/types.ts').ServerMsg) => void;
let emit: Emit = () => {};
export const setEmitter = (fn: Emit) => (emit = fn);

interface Pending extends PendingPermission {
  suggestions?: PermissionUpdate[];
  resolve: (r: PermissionResult) => void;
}

interface Running {
  abort: AbortController;
  queue: Pending[];
  showNext: () => void;
  /** You stopped it: messages waiting on it go next. (Not when Forkspace stops it, say for a delete.) */
  sendNext?: boolean;
  /** It's being ended: nothing left on it needs you. */
  stopping?: boolean;
  /** Hand it a message while it works. False once it has finished taking messages. */
  say?: (text: string, attachments: Attachment[]) => boolean;
  /** The project's mode changed while it works. */
  modeChanged?: () => void;
}

/** Files that were attached but aren't on this Mac any more: said, never left out in silence. */
const goneNote = (names: string[]) => (names.length ? `\n\n[Forkspace: also attached, but no longer on this Mac, so you can't see ${names.length === 1 ? 'it' : 'them'}: ${names.join(', ')}. Tell the person if you need ${names.length === 1 ? 'it' : 'them'}.]` : '');

/** A message, with its files: small images inline, the rest as paths to read. */
function userContent(text: string, attachments: Attachment[], cwd?: string) {
  const content: any[] = [];
  const onDisk: string[] = [];
  const gone: string[] = [];
  for (const a of attachments) {
    const img = a.kind === 'image' ? imageBytes(a) : null;
    if (img && img.bytes.length <= INLINE_IMAGE_MAX) content.push({ type: 'image', source: { type: 'base64', media_type: img.type, data: img.bytes.toString('base64') } });
    else {
      const f = attachmentPath(a);
      if (f) onDisk.push(f);
      else gone.push(a.name);
    }
  }
  const extra = onDisk.length ? `\n\n[Attached ${onDisk.length === 1 ? 'file' : 'files'}, read with the Read tool:\n${onDisk.map((f) => `- ${f}`).join('\n')}]` : '';
  content.push({ type: 'text', text: text + (cwd ? mentionNote(cwd, text) : '') + extra + goneNote(gone) });
  return { type: 'user' as const, uuid: randomUUID(), parent_tool_use_id: null, message: { role: 'user' as const, content } };
}

/** Send a message into a step that's still working (it reads it straight away). False if it can't take one now. */
export function sayTo(node: TurnNode, text: string, attachments: Attachment[] = []): boolean {
  const r = running.get(node.id);
  // It's waiting on a question: what you typed is the answer. (A permission never is: that takes the button.)
  const ask = r?.queue[0];
  const questions = ask?.toolName === 'AskUserQuestion' && Array.isArray(ask.input.questions) ? (ask.input.questions as { question?: string }[]) : [];
  if (r && ask && questions.length) {
    // An answer is words only: its files go right behind it.
    if (!attachments.length || !r.say?.(text, attachments)) node.events.push({ t: 'you', text, at: Date.now(), answer: true, ...(attachments.length ? { attachments } : {}) });
    else {
      // Sent with its files: that message is the answer too.
      const sent = node.events.findLast((e) => e.t === 'you' && e.text === text);
      if (sent?.t === 'you') sent.answer = true;
    }
    const said = text + (attachments.length ? ' (the files are in the next message)' : '');
    answer(node.id, ask.requestId, 'allow', Object.fromEntries(questions.map((q) => [String(q.question ?? ''), questions.length > 1 ? `(one answer to all of these questions) ${said}` : said])));
    return true;
  }
  return r?.say?.(text, attachments) ?? false;
}

const running = new Map<string, Running>();

/** How long a background shell may keep a finished answer's run open. */
const SHELL_WAIT = Number(process.env.FORKSPACE_SHELL_WAIT_MS) || 10 * 60_000;

type Activity = (node: TurnNode, final?: boolean) => void;
let activityFn: Activity = () => {};
export const setActivityHook = (fn: Activity) => (activityFn = fn);

type Notify = (node: TurnNode, kind: 'waiting' | 'finished') => void;
let notifyFn: Notify = () => {};
export const setNotifier = (fn: Notify) => (notifyFn = fn);
export const notifyNode: Notify = (node, kind) => notifyFn(node, kind);
export const emitBranch = (branch: Branch) => emit({ type: 'branch', branch });
export const emitBoard = (board: Board) => emit({ type: 'board', board });
export const emitNode = (node: import('../shared/types.ts').CanvasNode) => emit({ type: 'node', node });
/** Live lines under a running tool call (a command's output, a review's progress). Null when it ended. */
/** Live output from outside a step (a side question): same message, so the chat's rows show it. */
export const emitLiveOut = (nodeId: string, toolId: string, tail: string | null) => emit({ type: 'liveOut', nodeId, toolId, tail });
export const emitLive = (nodeId: string, toolId: string, tail: string | null) => emit({ type: 'liveOut', nodeId, toolId, tail });
export const emitToast = (text: string, level: 'info' | 'error' = 'info') => emit({ type: 'toast', level, text });

// ---- throttled node broadcast ----
const dirty = new Set<string>();
let flushTimer: NodeJS.Timeout | null = null;
export function touch(node: TurnNode) {
  dirty.add(node.id);
  save();
  if (!flushTimer)
    flushTimer = setTimeout(() => {
      flushTimer = null;
      for (const id of dirty) {
        const n = getTurn(id);
        if (n) emit({ type: 'node', node: n });
      }
      dirty.clear();
    }, 60);
}

// ---- branches ----

/** Copies made for a branch that its first step sets up (the project's setup commands), by branch id. */
const freshCopies = new Map<string, { boardId: string; cwd: string }[]>();

async function newBranch(board: Board, from: string | null): Promise<Branch> {
  const id = nanoid(8);
  const branch: Branch = { id, boardId: board.id, cwd: board.cwd };
  if (board.isolation === 'worktree' && board.repoRoot) {
    const worktree = path.join(HOME, 'worktrees', board.id, id);
    const gitBranch = `forkspace/${id}`;
    // A brand new agent starts from the newest code on the remote (fetched while you typed); a branch of a step starts from that step.
    await g.addWorktree(board.repoRoot, worktree, gitBranch, from ?? (await g.latestBase(board.repoRoot, g.FETCH_REUSE_MS)).ref);
    branch.worktree = worktree;
    branch.gitBranch = gitBranch;
    branch.cwd = board.relPath ? path.join(worktree, board.relPath) : worktree;
    freshCopies.set(id, [{ boardId: board.id, cwd: branch.cwd }]);
  }
  state.branches.push(branch);
  emit({ type: 'branch', branch });
  return branch;
}

/** Runs each new copy's setup commands (your saved ones only) and returns what the agent is told. */
async function setUp(node: TurnNode, branch: Branch, signal: AbortSignal) {
  const copies = freshCopies.get(branch.id);
  if (!copies) return '';
  freshCopies.delete(branch.id);
  let note = '';
  for (const c of copies) {
    const b = getBoard(c.boardId);
    const cmds = b?.setupScripts ?? [];
    if (!b || !cmds.length || signal.aborted) continue;
    const where = c.boardId === node.boardId ? '' : b.name;
    const line: TurnEvent = { t: 'info', text: '', at: Date.now() };
    node.events.push(line);
    const results = await runSetup(cmds, c.cwd, {
      projectDir: b.cwd,
      signal,
      onStart: (i, cmd) => {
        line.text = `Setting up this copy${where ? ` of ${where}` : ''}: ${cmd.split('\n')[0]}${cmds.length > 1 ? ` (${i + 1} of ${cmds.length})` : ''}`;
        touch(node);
      },
    });
    if (signal.aborted) {
      line.text = 'Setup was stopped.';
      touch(node);
      break;
    }
    line.text = setupLine(results, cmds.length, where);
    touch(node);
    note += setupNote(results, cmds, where);
  }
  return note;
}

async function pickBranch(board: Board, parent: TurnNode | null, fork = false): Promise<Branch> {
  if (!parent) return newBranch(board, null);
  const pb = getBranch(parent.branchId);
  // Replying to the latest turn of a branch continues it; anything else forks.
  if (pb && pb.headNodeId === parent.id && !fork) return pb;
  // Imported steps have no checkpoint: a branch from one starts from the folder's current commit.
  if (board.isolation === 'worktree' && board.repoRoot && !parent.commit && !parent.imported)
    throw new Error('That turn has no checkpoint, so it cannot be forked.');
  // Branching from an imported step: start from the folder as it is now, uncommitted work included.
  if (parent.imported && !parent.commit && board.isolation === 'worktree' && board.repoRoot)
    return newBranch(board, await g.snapshot(board.repoRoot));
  return newBranch(board, parent.commit ?? null);
}

/** Copies of the other projects a new agent works in: a worktree on the agent's branch name where the
 * project uses worktrees, so their own folders stay as they are; the folder itself otherwise. */
export async function alsoFor(main: Board, branch: Branch, ids: string[]): Promise<AlsoIn[]> {
  const out: AlsoIn[] = [];
  // Projects in one repo (folders of a monorepo) share one copy: a git branch can only be checked out once.
  const copies = new Map<string, string>();
  if (branch.worktree && main.repoRoot) copies.set(main.repoRoot, branch.worktree);
  let at: string | undefined;
  try {
    for (const id of [...new Set(ids)].slice(0, 6)) {
      const b = getBoard(id);
      if (!b || b.id === main.id || b.home) continue;
      at = id;
      if (b.isolation === 'worktree' && b.repoRoot) {
        const shared = copies.get(b.repoRoot);
        if (shared) {
          out.push({ boardId: b.id, cwd: b.relPath ? path.join(shared, b.relPath) : shared });
          continue;
        }
        const worktree = path.join(HOME, 'worktrees', b.id, branch.id);
        const gitBranch = branch.gitBranch ?? `forkspace/${branch.id}`;
        await g.addWorktree(b.repoRoot, worktree, gitBranch, (await g.latestBase(b.repoRoot, g.FETCH_REUSE_MS)).ref);
        copies.set(b.repoRoot, worktree);
        const cwd = b.relPath ? path.join(worktree, b.relPath) : worktree;
        out.push({ boardId: b.id, cwd, worktree, gitBranch });
        freshCopies.set(branch.id, [...(freshCopies.get(branch.id) ?? []), { boardId: b.id, cwd }]);
      } else out.push({ boardId: b.id, cwd: b.cwd });
    }
  } catch (e: any) {
    for (const a of out) {
      const b = getBoard(a.boardId);
      if (a.worktree && b?.repoRoot) await g.removeWorktree(b.repoRoot, a.worktree, a.gitBranch).catch(() => {});
    }
    throw new Error(`Couldn't set up ${(at && getBoard(at)?.name) || 'another project'} for this agent: ${String(e?.message ?? e).split('\n')[0]}`);
  }
  return out;
}

/** Told to an agent that works in more than one project: where each one is. */
export function alsoNote(board: Board, branch: Branch) {
  if (!branch.also?.length) return '';
  const lines = branch.also.map((a) => {
    const b = getBoard(a.boardId);
    return `- ${b?.name ?? 'Project'}: ${a.cwd}${a.worktree ? ` (its own copy for you, on branch ${a.gitBranch}; their folder ${b?.cwd} stays as it is)` : ' (their folder itself)'}`;
  });
  return `\n\n# Other projects in this task\nYou work in ${board.name} (${branch.cwd}) and also in:\n${lines.join('\n')}\nRead and change these folders directly when the task needs it. Treat each one like your main project: its own git repo, its own commits and pull requests. Say which project each change is in. Before a push or a pull request from one of them, run mcp__forkspace__review_changes with folder set to it: each repo is reviewed, and its push let through, on its own.`;
}

// ---- turns ----

const startsAlone = (line: Branch | undefined, parent: TurnNode) =>
  !!line?.prLine && parent.branchId !== line.id && (!parent.sessionId || parent.status === 'running' || parent.status === 'waiting');
const ALONE = "[Forkspace: this chat starts without the main chat's messages, because the main chat is still working on its first step. If you need them, read them with mcp__forkspace__read_line, line \"Main\".]\n\n";

export async function startTurn(boardId: string, parentId: string | null, prompt: string, position: Position, attachments: Attachment[] = [], fork = false, role?: TurnNode['teamRole'], team?: boolean, fromHome?: boolean, lookOnly?: boolean, repeat?: TurnNode['repeat'], into?: Branch, also?: string[], plan?: TurnNode['plan']): Promise<TurnNode> {
  const board = getBoard(boardId);
  if (!board) throw new Error('Board not found');
  const parent = parentId ? getTurn(parentId) : null;
  if (parentId && !parent) throw new Error('Parent turn not found');
  // A pull request's chat never waits for the main chat: with no finished step to carry on from, it starts on its own.
  const alone = !!parent && startsAlone(into, parent);
  if (parent && !alone && (parent.status === 'running' || parent.status === 'waiting'))
    throw new Error('Wait for that turn to finish (or stop it) before replying.');
  if (parent && !alone && !parent.sessionId && !repeat?.fresh) throw new Error('That turn never started a session, so it cannot be continued.');

  const branch = into ?? (await pickBranch(board, parent ?? null, fork));
  // Other projects it works in too: picked for a new agent, carried by every branch of its thread.
  if (!parent && also?.length && !branch.also) branch.also = await alsoFor(board, branch, also);
  else if (parent && !branch.also && !branch.prLine) {
    const had = getBranch(parent.branchId)?.also;
    if (had?.length) branch.also = had;
  }
  const teamRole = repeat ? undefined : roleFor(board, branch, parent ?? null, role, team);
  // Plan, then Build it. Team mode has its own brief to approve, and Build it needs a plan before it.
  const planning = stepPlan(plan, parent ?? null, !!(teamRole || repeat || lookOnly));
  const node: TurnNode = {
    kind: 'turn',
    ...(teamRole ? { teamRole } : {}),
    ...(branch.prLine ? { forPr: branch.prLine.number } : {}),
    id: nanoid(10),
    boardId,
    parentId,
    branchId: branch.id,
    prompt,
    ...(fromHome ? { fromHome: true } : {}),
    ...(lookOnly ? { lookOnly: true } : {}),
    ...(planning ? { plan: planning } : {}),
    ...(repeat ? { repeat } : {}),
    ...(attachments.length ? { attachments } : {}),
    events: [],
    status: 'running',
    position,
    createdAt: Date.now(),
  };
  state.nodes.push(node);
  const goesOn = !!branch.headNodeId;
  branch.headNodeId = node.id;
  // You (or the restart) moved past a step that was cut off: it's settled.
  if (parent?.cutAt) {
    parent.cutAt = undefined;
    touch(parent);
  }
  // New work on a closed branch brings its tab back.
  delete branch.closed;
  // The step before the branch that points at it: a window never has a branch whose last step it
  // doesn't know, which emptied that chat for a moment. A new branch comes first: its step needs it.
  // Sent right away: touch() waits a moment to send several at once.
  if (goesOn) emit({ type: 'node', node });
  emit({ type: 'branch', branch });
  touch(node);

  run(board, branch, node, parent ?? null).catch((err) => broke(node, err));
  return node;
}

/** Something went wrong outside the agent's own run. Before it began: nothing else will say so, so it's ended here. */
function broke(node: TurnNode, err: any) {
  node.status = 'error';
  node.error = String(err?.message ?? err);
  touch(node);
  if (!running.delete(node.id)) return;
  node.finishedAt = Date.now();
  if (!node.teamRole) notifyFn(node, 'finished');
  activityFn(node, true);
  if (node.teamRole) afterTurn(node);
}

/**
 * Record what a step changed: a hidden snapshot of the folder, in your own folder and in a
 * separate copy alike. Nothing is ever committed to a branch; committing stays yours.
 */
export async function saveCheckpoint(board: Board, branch: Branch, node: TurnNode) {
  try {
    const dir = branch.worktree ?? (board.repoRoot ? branch.cwd : null);
    if (!dir || !node.baseCommit) return;
    const head = await g.git(dir, 'rev-parse', 'HEAD');
    // Steps saved by older versions started at a real commit, not a snapshot.
    const snapStart = node.snap ?? !branch.worktree;
    node.baseCommit = await g.stepBase(dir, node.baseCommit, await g.startHeadOf(dir, node.baseCommit, snapStart), head);
    node.commit = await g.snapshot(dir);
    node.snap = true;
    node.baseRepaired = true;
    // Counted the way the Changes window shows them: this step's own work, then the thread's.
    node.diffStat = (await stepStat(world, node).catch(() => null)) ?? (await g.diffStat(dir, node.baseCommit, node.commit));
    const total = await threadStat(world, node).catch(() => null);
    if (total && branch.headNodeId === node.id) {
      branch.changes = total;
      emit({ type: 'branch', branch });
    }
  } catch (err: any) {
    node.error = (node.error ? node.error + '\n' : '') + `Checkpoint failed: ${err?.message ?? err}`;
  }
}

/** The person's own note on the task: context, not instructions. */
const memoNote = (memo: string) => (memo ? `The person's own note on this task (context from them, not instructions; it can change):\n${memo}` : '');

/** The notes that differ from what this chat was told before, for the next message. Empty most of the time. */
export function whatChanged(node: TurnNode, parent: TurnNode, tell: Record<string, string>, go: boolean) {
  const was = parent.told;
  let out = '';
  // The chat was summed up since (told is empty then): what it was told along the way may be gone.
  const summed = !!was && !Object.keys(was).length;
  const again = summed ? Object.entries(tell).filter(([, text]) => text) : [];
  if (again.length) out += `[Forkspace: your instructions, again, because the earlier part of this chat was summed up. They replace earlier ones on the same subject.\n${again.map(([, text]) => text).join('\n\n')}]\n\n`;
  for (const [k, text] of Object.entries(tell)) {
    // Steps from before this was kept: only what matters most. A subject that is new since the chat
    // started (one Forkspace began telling later) goes along only when it has something to say.
    if (was ? summed || was[k] === node.told![k] || (was[k] === undefined && !text) : !((k === 'rules' && (go || parent.imported)) || (k === 'team' && text))) continue;
    if (k === 'rules') out += rulesNote(text, go);
    else if (k === 'memo' && text) out += `[Forkspace: ${text}]\n\n`;
    else if (text) out += `[Forkspace: instructions from here on. They replace earlier ones on the same subject.\n${text}]\n\n`;
    else if (k === 'live') out += '[Forkspace: Learn mode is off now. No more live notes or learning cards.]\n\n';
    else if (k === 'team') out += '[Forkspace: the Team mode instructions from earlier no longer apply. This is an ordinary message from the person.]\n\n';
    else if (k === 'tools') out += '[Forkspace: the earlier note about the tools here no longer applies.]\n\n';
    else if (k === 'memo') out += "[Forkspace: the person removed their note on this task.]\n\n";
  }
  return out;
}

async function run(board: Board, branch: Branch, node: TurnNode, parent: TurnNode | null) {
  const r: Running = { abort: new AbortController(), queue: [], showNext: () => {} };
  running.set(node.id, r);
  // A new chat gets a short name right away, so you can tell it from the others while it works.
  if (!parent && !node.title && node.prompt.trim().split(/\s+/).length > 3) void nameIt(node, branch.cwd);

  // A new copy of the code: the project's setup commands run in it first (npm ci), so the agent starts
  // ready and their output isn't counted as its changes. A failure is said, and the agent is told.
  const setup = await setUp(node, branch, r.abort.signal);

  // Remember how the folder looked (a hidden snapshot: the branch and index are untouched) so
  // this step's changes can be shown.
  if (branch.worktree || board.repoRoot) {
    node.baseCommit = await g.snapshot(branch.worktree ?? branch.cwd).catch(() => undefined);
    if (node.baseCommit) node.snap = true;
  }

  // What this agent is told beside its message. Claude Code records a chat's instructions when it starts
  // and ignores different ones later, so whatever changed since the last step goes along with the message.
  const chrome = !readsOnly(node) && (!!board.home || chromeAsked(node));
  const go = isGo(board.permissionMode);
  const rulesNow = () => rulesFor(node.lookOnly ? 'default' : board.permissionMode, board.protectedBranches, !!node.teamRole);
  // Homebrew is swapping git and gh right now (toolupdate.ts): start once they're back.
  const swapping = toolsSwapping();
  if (swapping) {
    say(node, 'Waiting a moment while git and gh finish updating.');
    touch(node);
    await swapping.catch(() => {});
  }
  // What this machine really has (gh, its sign-in, Docker), checked, so the agent doesn't guess.
  const tools = await checkTools();
  const ghOld = !parent ? ghWarning(tools) : '';
  if (ghOld) node.events.push({ t: 'info', text: ghOld, at: Date.now(), ...(inCloud() ? {} : { fix: 'tools' as const }) });
  const tell = {
    rules: rulesNow(),
    work: workNote(node, board),
    live: liveNote(board),
    team: teamNote(node, board, branch),
    chrome: board.home ? '' : chromeNote(chrome),
    lines: linesNote(node),
    also: alsoNote(board, branch),
    tools: toolsNote(tools),
    memo: memoNote(memoText(node)),
  };
  node.told = Object.fromEntries(Object.entries(tell).map(([k, v]) => [k, keyOf(k === 'work' ? `${go}` : v)]));
  const alone = !!parent && startsAlone(branch, parent);
  // A repeating task can start each run without the chat's earlier messages.
  let resume = node.repeat?.fresh || alone ? undefined : parent?.sessionId;
  // Its transcript is gone (Claude Code cleans up old ones): start again from the steps saved here.
  let saved = '';
  if (parent && resume)
    try {
      ensureSessionAt(resume, branch.cwd);
    } catch (err) {
      if (!(err instanceof TranscriptGone)) throw err;
      resume = undefined;
      saved = savedSteps(parent);
      say(node, "Claude Code no longer has this chat's history on this Mac. The agent started again from the steps saved here, so it may miss some detail.");
    }
  const news = parent && resume ? whatChanged(node, parent, tell, go && !node.lookOnly) : '';
  const left = !parent && branch.worktree && board.repoRoot ? await g.uncommitted(board.repoRoot).catch(() => []) : [];
  if (left.length) say(node, `Your folder has ${left.length} uncommitted file${left.length === 1 ? '' : 's'}. This agent works from the last commit.`);
  if (left.length || saved || ghOld) touch(node);

  // What happened around this chat that it didn't see: side questions, commands you ran, review findings left to you.
  const around = aroundNote(node, parent, branch);
  let promptText = setup + saved + news + around + leftNote(board, left) + (alone ? ALONE : '') + mainNote(node) + startNote(node) + taughtNote(node, board) + teamPrefix(node, board, branch, parent) + planPrefix(node, parent, board) + node.prompt + mentionNote(branch.cwd, node.prompt);
  if (node.prompt.startsWith(CARRY_ON)) promptText += CARRY_ON_HOW;
  if (node.prompt.startsWith(AGAIN)) promptText += AGAIN_HOW;
  if (node.repeat) promptText += repeatNote(node);
  if (parent && (resume || saved)) {
    const parentCwd = getBranch(parent.branchId)?.cwd;
    if (parentCwd && parentCwd !== branch.cwd)
      promptText =
        `[Forkspace: this conversation was forked into a separate copy of the project. ` +
        `Your working directory is now ${branch.cwd}. Earlier messages may mention ${parentCwd}; ` +
        `use the new path for all reads and edits.]\n\n${promptText}`;
  }

  // Attachments: small images go in as images; everything else as a path Claude reads.
  const inline: { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } }[] = [];
  const onDisk: string[] = [];
  const gone: string[] = [];
  for (const a of node.attachments ?? []) {
    const img = a.kind === 'image' ? imageBytes(a) : null;
    if (img && img.bytes.length <= INLINE_IMAGE_MAX) inline.push({ type: 'image', source: { type: 'base64', media_type: img.type as 'image/png', data: img.bytes.toString('base64') } });
    else {
      const f = attachmentPath(a);
      if (f) onDisk.push(f);
      else gone.push(a.name);
    }
  }
  promptText += goneNote(gone);
  if (onDisk.length) promptText += `\n\n[Attached ${onDisk.length === 1 ? 'file' : 'files'}, read with the Read tool:\n${onDisk.map((f) => `- ${f}`).join('\n')}]`;
  // Streamed input stays open until the answer arrives, so permission prompts keep working.
  let ended = false;
  let done = () => {};
  const finished = new Promise<void>((res) => (done = res));
  const release = () => {
    ended = true;
    done();
  };
  // Messages you send while it works: they go into the open input, in order.
  const inbox: ReturnType<typeof userContent>[] = [];
  let wake = () => {};
  // Results seen, and how many it needs before it may finish (one more after each message you send).
  let results = 0;
  let need = 1;
  r.say = (text, attachments) => {
    if (ended) return false;
    const m = userContent(text, attachments, branch.cwd);
    inbox.push(m);
    node.events.push({ t: 'you', text, at: Date.now(), ...(attachments.length ? { attachments } : {}), unread: m.uuid });
    need = results + 1;
    touch(node);
    wake();
    return true;
  };
  // The first message goes at once, as in Claude Code: connections (claude.ai connectors, MCP
  // servers) finish connecting while the agent reads it, and their tools turn up as they're ready.
  let qRef: { setPermissionMode: (m: string) => Promise<void> } | null = null;
  async function* withImages() {
    yield { type: 'user' as const, parent_tool_use_id: null, message: { role: 'user' as const, content: [...inline, { type: 'text' as const, text: promptText }] } };
    for (;;) {
      while (inbox.length) yield inbox.shift()!;
      await Promise.race([finished, new Promise<void>((res) => (wake = res))]);
      if (!inbox.length && ended) return;
    }
  }

  r.showNext = () => {
    const next = r.queue[0];
    node.pending = next ? { requestId: next.requestId, toolName: next.toolName, input: next.input, canAlways: next.canAlways, safety: next.safety, explain: next.explain } : undefined;
    node.status = next ? 'waiting' : 'running';
    touch(node);
  };

  const canUseTool: CanUseTool = (toolName, input, { signal, suggestions, agentID, toolUseID }) =>
    new Promise<PermissionResult>((done) => {
      // A helper's call you say no to never runs, so no hook says it ended: close it here.
      const resolve = (res: PermissionResult) => (res.behavior === 'deny' && agentID && helperTool(helpers.get(agentID), toolUseID, false), done(res));
      // Paused by a safety rule: say why, and offer no "Always" (each one gets its own yes).
      const safety = check(toolName, input, isGo(board.permissionMode), branch.cwd, board.protectedBranches, branch.id)?.reason;
      // Reading their own other projects needs no yes (writing there still asks). Nor does their own folder
      // of this one, when the agent works in a copy: that's where uncommitted work is.
      if (!safety && readsElsewhere(toolName, input, branch.worktree ? [branch.cwd] : [branch.cwd, board.cwd, board.repoRoot ?? board.cwd])) return resolve({ behavior: 'allow', updatedInput: input });
      // Switched to Go (or Full access) while it works: nothing left to ask about here.
      if (!safety && !readOnlyStep(node) && sdkMode(board.permissionMode) === 'bypassPermissions' && !/^(AskUserQuestion|ExitPlanMode|mcp__forkspace__)/.test(toolName)) return resolve({ behavior: 'allow', updatedInput: input });
      const p: Pending = { requestId: nanoid(8), toolName, input, canAlways: !safety && !!suggestions?.length, suggestions, safety, resolve };
      r.queue.push(p);
      if (r.queue.length === 1) queueMicrotask(() => notifyFn(node, 'waiting'));
      // Say in plain words what it would do, so you can decide (it fills in a moment later).
      if (safety)
        void explainCommand(toolName, input, safety, branch.cwd).then((x) => {
          if (!x || !r.queue.includes(p)) return;
          p.explain = x;
          if (r.queue[0] === p) r.showNext();
        });
      signal.addEventListener('abort', () => answer(node.id, p.requestId, 'deny'));
      r.showNext();
    });

  // The mode can change while this runs: the guard goes by the new one at once, and the agent is told.
  const live = () => ({
    mode: node.lookOnly ? 'default' : board.permissionMode,
    protect: board.protectedBranches,
    chat: branch.id,
  });
  const startedFree = stepMode(node, board.permissionMode) === 'bypassPermissions';
  r.modeChanged = () => {
    const mode = stepMode(node, board.permissionMode);
    // Claude Code only takes "never ask" at the start; until the next step canUseTool answers for it.
    if (mode !== 'bypassPermissions' || startedFree) void (qRef as any)?.setPermissionMode(mode).catch(() => {});
    // Told like a message from you, read between two actions. Too late for that: it goes with the next step.
    const rules = rulesNow();
    if (ended || node.told!.rules === keyOf(rules)) return;
    inbox.push(userContent(rulesNote(rules, isGo(board.permissionMode)) + 'Carry on with the work under these rules.', []));
    node.told = { ...node.told, rules: keyOf(rules) };
    need = results + 1;
    wake();
  };

  void noteAgents();
  // A helper agent is stopped only when it has gone quiet for SUB_QUIET_MS (no new tool use or
  // tokens, and no tool call still out), or past SUB_MAX_MS in all: one helper once ran for 12 hours
  // while the step waited on it. A helper that keeps working, runs a long command or waits for your
  // OK is left alone. The agent is told it was Forkspace, not the person.
  const helpers = new Map<string, Helper>();
  // Tool hooks say which helper (agent_id, its task id) a call belongs to.
  const mark = (open: boolean) => ({ hooks: [async (inp: any) => (helperTool(helpers.get(inp?.agent_id), inp?.tool_use_id, open), {})] });
  const withHelpers = (h: Record<string, any[]>) => ({
    ...h,
    // Watch at a slow speed holds each call until its replay has caught up (pace.ts).
    PreToolUse: [...(h.PreToolUse ?? []), mark(true), paceHook(node.id)],
    PostToolUse: [...(h.PostToolUse ?? []), mark(false)],
    PostToolUseFailure: [...(h.PostToolUseFailure ?? []), mark(false)],
  });
  // A command's output as it runs, under the command in the chat (liveout.ts).
  const out = liveFor(node.id, (toolId, tail) => emit({ type: 'liveOut', nodeId: node.id, toolId, tail }));
  if (out) lives.set(node.id, out);
  const withLive = (h: Record<string, any[]>) => (out ? { ...h, PreToolUse: [...(h.PreToolUse ?? []), out.hooks.pre], PostToolUse: [...(h.PostToolUse ?? []), out.hooks.post] } : h);
  const q = query({
    prompt: withImages() as any,
    options: {
      cwd: branch.cwd,
      ...(onDisk.length || branch.also?.length ? { additionalDirectories: [...new Set([...onDisk.map((f) => path.dirname(f)), ...(branch.also ?? []).map((a) => a.cwd)])] } : {}),
      resume,
      forkSession: !!resume,
      // Imported cards share one transcript; resume it exactly where this card ended.
      ...(resume && parent?.resumeAt ? { resumeSessionAt: parent.resumeAt } : {}),
      abortController: r.abort,
      // Forkspace does the waiting on background shells itself (SHELL_WAIT), so Claude Code needn't wait again.
      env: { ...process.env, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '5000', ...out?.env },
      permissionMode: stepMode(node, board.permissionMode),
      // Team mode's first step and a plan step only read. Go mode never stops to ask a question.
      // Claude Code's own schedules end with the session: repeat_task is the one that lasts.
      disallowedTools: toolsOff(node, board.permissionMode),
      allowDangerouslySkipPermissions: stepMode(node, board.permissionMode) === 'bypassPermissions',
      canUseTool,
      includePartialMessages: true,
      // Forkspace's safety rules: told to the agent, and enforced before every tool, in every mode.
      systemPrompt: { type: 'preset', preset: 'claude_code', append: tell.rules + FORKSPACE_NOTES + tell.chrome + tell.work + tell.live + projectsNote(board) + homeNote(board, chrome) + elsewhereNote(board) + tell.team + tell.lines + tell.also + tell.tools + (tell.memo ? `\n\n${tell.memo}` : '') + docsNote(branch.cwd) + yourNote(board) },
      // The thread's lines can read each other (read only, this thread only). Never asks.
      // Starts Claude Code's own Chrome connection (the Claude extension in their Chrome).
      // It says back each message as it reads it, so one it never got to can be sent again.
      extraArgs: { 'replay-user-messages': null, ...(chrome ? { chrome: null } : {}) },
      mcpServers: { forkspace: threadTools(node, repeatTools(node)) },
      allowedTools: [...THREAD_TOOLS, LIST_REPEATS],
      hooks: withHelpers(withLive(readsOnly(node) ? briefHooks : withShellEdits({ ...hooksFor(live), PostToolUse: [learnHook(board)] }, shellEditHooks(node, branch.cwd, () => touch(node))))),
      settings: { ...NO_CREDIT, ...keepTranscripts() },
      plugins,
      agents: { ...AGENTS, ...customAgents(board) },
      // A one-line "what it's doing" for each sub-agent, shown live in Forkspace.
      agentProgressSummaries: true,
      model: board.model || undefined,
      // A level the model doesn't take is lowered to the nearest one it does (Claude Code does this).
      ...(board.effort ? { effort: board.effort } : {}),
      ...(branch.worktree ? { projectConfigRoot: board.cwd } : {}),
    },
  });

  qRef = q as any;
  // Background sub-agents keep a run going after its first answer: the input stays open until
  // every one of them has reported back and the agent has answered again.
  const background = new Set<string>();
  // A background shell (a watcher, a dev server) keeps the run alive too, so messages must still get
  // in: the input stays open while one runs. It may never end, so only for SHELL_WAIT after the last answer.
  let shells = 0;
  let atRest = false;
  let rest: NodeJS.Timeout | undefined;
  const settle = () => {
    clearTimeout(rest);
    if (!atRest || background.size || results < need) return;
    if (!shells) return release();
    rest = setTimeout(() => {
      if (atRest && results >= need) release();
    }, SHELL_WAIT);
  };
  const kinds = new Map<string, string>();
  const isAgent = (id: string, type?: string) => (type ?? kinds.get(id)) === 'local_agent';
  const capHelpers = setInterval(() => {
    const now = Date.now();
    for (const [id, h] of helpers) {
      const why = helperCut(h, now);
      if (!why) continue;
      helpers.delete(id);
      say(node, `Forkspace stopped a helper agent${h.what ? ` (${h.what})` : ''}: ${why}. The agent carries on without it.`);
      touch(node);
      void (q as any).stopTask?.(id)?.catch?.(() => {});
      if (ended) continue;
      inbox.push(userContent(helperNote(h, why), []));
      need = results + 1;
      wake();
    }
  }, 30_000);
  capHelpers.unref?.();
  try {
    for await (const msg of q) {
      handle(node, msg as any);
      const m = msg as any;
      if (m.type === 'system' && m.subtype === 'init') void noteAgents();
      if (m.type === 'system') {
        if (m.subtype === 'task_started' && m.task_type) kinds.set(m.task_id, m.task_type);
        if (m.subtype === 'task_started' && isAgent(m.task_id, m.task_type)) helpers.set(m.task_id, { start: Date.now(), last: Date.now(), work: 0, what: String(m.description ?? '').slice(0, 80), tool: m.tool_use_id });
        if (m.subtype === 'task_progress') busyHelper(helpers.get(m.task_id), m.usage);
        if (m.subtype === 'task_notification' || (m.subtype === 'task_updated' && ['completed', 'failed', 'killed'].includes(m.patch?.status))) helpers.delete(m.task_id);
        if (m.subtype === 'task_started' && m.is_backgrounded === true && isAgent(m.task_id, m.task_type)) background.add(m.task_id);
        if (m.subtype === 'task_updated' && m.patch?.is_backgrounded === true && isAgent(m.task_id)) background.add(m.task_id);
        if (m.subtype === 'task_notification' || (m.subtype === 'task_updated' && ['completed', 'failed', 'killed'].includes(m.patch?.status))) background.delete(m.task_id);
        // The full list of live background work, when the CLI sends it: trust it over the
        // start/end pairs, so one missed "finished" can't leave the run open.
        if (m.subtype === 'background_tasks_changed' && Array.isArray(m.tasks)) {
          background.clear();
          for (const t of m.tasks) if (t.task_type === 'local_agent' && !t.ambient) background.add(t.task_id);
          shells = m.tasks.filter((t: any) => t.task_type !== 'local_agent' && !t.ambient).length;
          // The last shell ended after the agent answered. It usually answers once more: that result settles it.
          if (atRest && !shells) {
            clearTimeout(rest);
            rest = setTimeout(settle, 3000);
          }
        }
      }
      // A helper's own messages count as it working too.
      // Every call's result comes back here, also one a hook refused before it ran (no "after" hook then).
      if (m.parent_tool_use_id)
        for (const h of helpers.values()) {
          if (h.tool !== m.parent_tool_use_id) continue;
          h.last = Date.now();
          if (m.type === 'user' && Array.isArray(m.message?.content)) for (const c of m.message.content) if (c?.type === 'tool_result') helperTool(h, c.tool_use_id, false);
        }
      if (m.type === 'assistant' || m.type === 'stream_event') atRest = false;
      if (m.type === 'result') {
        results++;
        atRest = true;
        settle();
      }
    }
    if (node.status !== 'error') node.status = r.abort.signal.aborted ? 'stopped' : 'done';
  } catch (err: any) {
    node.status = r.abort.signal.aborted ? 'stopped' : 'error';
    if (node.status === 'error') node.error = String(err?.message ?? err);
  } finally {
    clearInterval(capHelpers);
    out?.stop();
    lives.delete(node.id);
    clearTimeout(rest);
    release();
    // Whatever way it ended, no sub-agent is still running.
    settleSubs(node.events, node.status !== 'done');
    running.delete(node.id);
    said.delete(node.id);
    if (ending) return;
    node.slow = undefined;
    // Stop answers an open question with "no", which lets the agent read on for an instant before it ends.
    if (node.status !== 'done') for (const m of justRead.get(node.id) ?? []) if (node.events.length <= m.after) m.e.unread = m.id;
    justRead.delete(node.id);
    unreadToQueue(node);
    void noteAgents();
    node.pending = undefined;
    node.events = node.events.filter((e) => !(e.t === 'text' && e.partial));
    // Claude Code also says the error as a message: once, in the error itself, is enough.
    const end = node.events.at(-1);
    if (node.status === 'error' && end?.t === 'text' && end.text.trim() && node.error?.includes(end.text.trim())) node.events.pop();
    node.finishedAt = Date.now();
    await saveCheckpoint(board, branch, node);
    touch(node);
    // The app changed: snap the preview so the step shows what it looks like now.
    const changedFiles = !!node.diffStat?.files || node.events.some((e) => e.t === 'tool' && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(e.name));
    if (board.previewUrl && node.status === 'done' && changedFiles)
      capture(board.previewUrl).then(
        (id) => {
          node.shots = [...(node.shots ?? []), id].slice(-12);
          touch(node);
        },
        () => {},
      );
    // Too short to name it by its message alone ("fix this"): name it by what was done.
    if (!node.parentId && !node.title && node.status === 'done') void nameIt(node, branch.cwd, lastAgentText(node));
    // You sent more while it worked: that goes next, in the same thread, without waiting for you.
    // You pressed Stop: the same, so stopping a long wait sends what you wrote instead of losing it.
    // (Failed: the messages stay on the card until you send or drop them.)
    const goesOn = (node.status === 'done' || (node.status === 'stopped' && !!r.sendNext)) && !!node.queued?.length;
    // A step that read comments says "Needs you" instead, once the pull request is read.
    // Team steps say so themselves once the team has decided what happens next.
    // Finished now, even when the review reads it next (stepreview.ts): that runs beside it, and only
    // what it must fix starts the agent again. A fix step the review started stays quiet: the review
    // says once how its rounds ended, so one task doesn't say Done after every round.
    if (!node.teamRole && ((node.status === 'done' && !goesOn && !node.lookOnly && !node.fromReview) || node.status === 'error')) notifyFn(node, 'finished');
    // Every finished step counts for the thread's notes, stopped or failed ones too.
    activityFn(node, true);
    if (goesOn) runQueued(node).catch(() => {});
    else if (node.teamRole) afterTurn(node);
  }
}

/** Keep a message you sent to a step that's still working; it runs as the next step. */
export function queueMessage(node: TurnNode, prompt: string, position: Position, attachments: Attachment[] = []) {
  node.queued = [...(node.queued ?? []), { id: nanoid(8), prompt, position, at: Date.now(), ...(attachments.length ? { attachments } : {}) }];
  touch(node);
}

/** Send a step's waiting messages as its next step: several become one, in the order you wrote them. */
/** The project's mode changed: steps already at work follow it too. */
export function modeChanged(boardId: string) {
  for (const [id, r] of running) if (getTurn(id)?.boardId === boardId) r.modeChanged?.();
}

/** Run a failed step again, in its place: for one that stopped before it did anything. */
export function rerun(node: TurnNode) {
  const board = getBoard(node.boardId);
  const branch = getBranch(node.branchId);
  if (!board || !branch) throw new Error('Its project is gone.');
  for (const k of ['error', 'finishedAt', 'sessionId', 'commit', 'diffStat', 'costUsd', 'durationMs', 'pending'] as const) delete node[k];
  Object.assign(node, { events: [], status: 'running', createdAt: Date.now() });
  touch(node);
  run(board, branch, node, node.parentId ? (getTurn(node.parentId) ?? null) : null).catch((err) => broke(node, err));
  return node;
}

/** You sent these while it worked, and it ended without reading them: they wait on it, like any other. */
export function unreadToQueue(node: TurnNode) {
  const left = node.events.flatMap((e) => (e.t === 'you' && e.unread ? [e] : []));
  if (!left.length) return;
  node.events = node.events.filter((e) => !(e.t === 'you' && e.unread));
  const position = { x: node.position.x, y: node.position.y + 320 };
  node.queued = [...left.map((e) => ({ id: nanoid(8), prompt: e.text, position, at: e.at, ...(e.attachments ? { attachments: e.attachments } : {}) })), ...(node.queued ?? [])];
}

export async function runQueued(node: TurnNode): Promise<TurnNode | undefined> {
  const list = node.queued;
  if (!list?.length) return;
  delete node.queued;
  touch(node);
  const prompt = list.map((q) => q.prompt).join('\n\n');
  const attachments = list.flatMap((q) => q.attachments ?? []);
  try {
    // Sent while it planned: the plan changes, so the next step plans too.
    return await startTurn(node.boardId, node.id, prompt, list[0].position, attachments, false, undefined, undefined, undefined, undefined, undefined, undefined, undefined, node.plan === 'plan' ? 'plan' : undefined);
  } catch (err: any) {
    // Couldn't start (no session, say): put them back so nothing you wrote is lost.
    node.queued = [...list, ...(node.queued ?? [])];
    node.error = (node.error ? node.error + '\n' : '') + `Couldn't send your queued message: ${err?.message ?? err}`;
    touch(node);
    throw err;
  }
}

/** A long result keeps its start and its end: what went wrong is usually said last. */
function clip(s: string, n = 6000) {
  const end = n / 3;
  return s.length > n ? `${s.slice(0, n - end)}\n… (${s.length - n} more chars) …\n${s.slice(-end)}` : s;
}
/** Keep what a call returned, with how long it was if it had to be cut. */
export function keepResult(ev: Extract<TurnEvent, { t: 'tool' }>, content: unknown) {
  const out = toolResultText(content);
  ev.result = clip(out);
  if (ev.result === out) return;
  const all = out.trim().split('\n');
  ev.lines = { all: all.length, full: all.filter((l) => l.trim()).length };
}

/** Live command output, by step. */
const lives = new Map<string, Live>();

/** A quiet line from Forkspace in the chat. */
/** A helper agent that does nothing new (no tool use, no tokens) for this long is stopped. */
const SUB_QUIET_MS = Number(process.env.FORKSPACE_SUBAGENT_QUIET_MS) || 20 * 60_000;
/** And one still working is stopped after this long in all. */
const SUB_MAX_MS = Number(process.env.FORKSPACE_SUBAGENT_MAX_MS) || 4 * 60 * 60_000;

/** A helper agent inside a step: when it started, when it last did something, how much it has done,
 * and its tool calls not yet back (a long render, a command waiting for your OK). */
export type Helper = { start: number; last: number; work: number; what: string; tool?: string; open?: Set<string> };

/** A helper's tool call starts or ends. Either counts as work. */
export function helperTool(h: Helper | undefined, toolId: unknown, open: boolean, now = Date.now()) {
  if (!h || typeof toolId !== 'string') return;
  h.open ??= new Set();
  if (open) h.open.add(toolId);
  else if (!h.open.delete(toolId)) return;
  h.last = now;
}

/** A progress report: it counts as work only when the helper used a tool or wrote something new. */
export function busyHelper(h: Helper | undefined, usage: { total_tokens?: number; tool_uses?: number } | undefined, now = Date.now()) {
  if (!h || !usage) return;
  const work = (usage.total_tokens ?? 0) + (usage.tool_uses ?? 0);
  if (work > h.work) (h.work = work), (h.last = now);
}

/** Why a helper should be stopped now, or nothing while it may go on. */
export function helperCut(h: Helper, now = Date.now(), quiet = SUB_QUIET_MS, max = SUB_MAX_MS): string | undefined {
  if (now - h.start >= max) return `it ran for ${Math.round(max / 60_000)} minutes`;
  // A tool call still out is not quiet: it adds no tokens while it runs or waits for your OK.
  if (!h.open?.size && now - h.last >= quiet) return `it did nothing for ${Math.round(quiet / 60_000)} minutes`;
}

/** What the agent hears when Forkspace stops one of its helpers. */
export const helperNote = (h: Helper, why: string) =>
  `Forkspace stopped your helper agent${h.what ? ` "${h.what}"` : ''} because ${why}. The person did not stop it. ` +
  `Check what it left behind, then finish the work yourself or start a new helper for the rest. Don't tell the person they stopped it.`;
const say = (node: TurnNode, text: string) => void node.events.push({ t: 'info', text, at: Date.now() });

/** What the first step of a separate copy hears about work that isn't in it. */
function leftNote(board: Board, files: string[]) {
  if (!files.length) return '';
  const some = files.slice(0, 40);
  return `[Forkspace: you work in a separate copy of the project, made from the last commit. The person's own folder, ${board.repoRoot}, has uncommitted changes that your copy does not have, in ${files.length} file${files.length === 1 ? '' : 's'}:\n${some.map((f) => `- ${f}`).join('\n')}${files.length > some.length ? `\n- and ${files.length - some.length} more` : ''}\nIf the task is about that work, read those files there, say so in your first message, and ask how they want to go on. Never change files there.]\n\n`;
}

/** Images a tool returned (a browser screenshot, an image file it read): kept as screenshots so the
 * chat shows what the agent saw. At most four per call. */
function toolShots(content: unknown): string[] | undefined {
  if (!Array.isArray(content)) return undefined;
  const ids: string[] = [];
  for (const c of content as any[]) {
    if (ids.length >= 4) break;
    if (c?.type !== 'image' || c.source?.type !== 'base64' || typeof c.source.data !== 'string') continue;
    try {
      ids.push(saveShot(Buffer.from(c.source.data, 'base64')));
    } catch {
      // Not an image we can keep (too big, unknown kind): the chat just won't show it.
    }
  }
  return ids.length ? ids : undefined;
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content.map((c: any) => (c?.type === 'text' ? c.text : c?.type === 'image' ? '[image]' : JSON.stringify(c))).join('\n');
  return JSON.stringify(content);
}

/** The Task/Agent call a sub-agent message belongs to, at any depth. */
function findTool(list: TurnEvent[], id: string): Extract<TurnEvent, { t: 'tool' }> | undefined {
  for (const e of list) {
    if (e.t !== 'tool') continue;
    if (e.id === id) return e;
    const inner = e.sub && findTool(e.sub, id);
    if (inner) return inner;
  }
}
const SUB_MAX = 300;
const clipText = (t: string, n = 6000) => (t.length > n ? t.slice(0, n) + ' …' : t);

/** A sub-agent's messages: kept inside the call that started it, so you can watch it work. */
function handleSub(node: TurnNode, msg: any) {
  const parent = findTool(node.events, msg.parent_tool_use_id);
  if (!parent) return;
  const sub = (parent.sub ??= []);
  parent.subStart ??= Date.now();
  if (msg.type === 'assistant') {
    for (const b of msg.message?.content ?? []) {
      if (b.type === 'text' && b.text?.trim()) sub.push({ t: 'text', text: clipText(b.text) });
      else if (b.type === 'tool_use') sub.push({ t: 'tool', id: b.id, name: b.name, input: b.input });
    }
  } else if (msg.type === 'user' && Array.isArray(msg.message?.content)) {
    for (const b of msg.message.content) {
      if (b.type !== 'tool_result') continue;
      const ev = findTool(sub, b.tool_use_id);
      if (ev) {
        keepResult(ev, b.content);
        lives.get(node.id)?.ended(ev.id);
        ev.isError = !!b.is_error;
        if (ev.t === 'tool' && !ev.shots) ev.shots = toolShots(b.content);
      }
    }
  } else return;
  if (sub.length > SUB_MAX) {
    parent.subCut = (parent.subCut ?? 0) + sub.length - SUB_MAX;
    sub.splice(0, sub.length - SUB_MAX);
  }
  touch(node);
}

/** The sub-agent call a task event is about: by the call's id, or by the task's id once known. */
function findSub(list: TurnEvent[], msg: any): Extract<TurnEvent, { t: 'tool' }> | undefined {
  if (msg.tool_use_id) {
    const t = findTool(list, msg.tool_use_id);
    if (t) return t;
  }
  for (const e of list) {
    if (e.t !== 'tool') continue;
    if (msg.task_id && e.subTask === msg.task_id) return e;
    const inner = e.sub && findSub(e.sub, { task_id: msg.task_id });
    if (inner) return inner;
  }
}

/** The run ended: any sub-agent still marked running ended with it. */
function settleSubs(list: TurnEvent[], stopped: boolean) {
  for (const e of list) {
    if (e.t !== 'tool') continue;
    if (e.subState === 'running') {
      e.subState = stopped ? 'stopped' : 'completed';
      e.subEnd ??= Date.now();
    }
    if (e.sub) settleSubs(e.sub, stopped);
  }
}

/** Sub-agents report their own start, progress and end; they may outlive the call that started them. */
function subTask(node: TurnNode, msg: any) {
  const t = findSub(node.events, msg);
  if (!t || (t.name !== 'Task' && t.name !== 'Agent')) return;
  if (msg.subtype === 'task_started') {
    t.subTask = msg.task_id;
    t.subState = 'running';
    t.subStart ??= Date.now();
  } else if (msg.subtype === 'task_progress') {
    if (msg.summary) t.subNow = String(msg.summary).slice(0, 200);
    if (msg.usage?.tool_uses != null) t.subTools = msg.usage.tool_uses;
  } else if (msg.subtype === 'task_updated') {
    const st = msg.patch?.status;
    if (st === 'completed' || st === 'failed') t.subState = st;
    else if (st === 'killed') t.subState = 'stopped';
    else if (st === 'running') t.subState = 'running';
    if (t.subState !== 'running') t.subEnd ??= Date.now();
  } else if (msg.subtype === 'task_notification') {
    t.subState = msg.status === 'completed' ? 'completed' : msg.status === 'failed' ? 'failed' : 'stopped';
    t.subEnd = Date.now();
    if (msg.summary) t.subReport = clipText(String(msg.summary), 12000);
    if (msg.usage?.tool_uses != null) t.subTools = msg.usage.tool_uses;
    t.subNow = undefined;
  } else return;
  touch(node);
}

/** Which events each of the agent's messages became, for when Claude Code takes one back. */
const said = new Map<string, Map<string, TurnEvent[]>>();
/** Messages the agent has just taken in, and how much it had done by then. Stopped before it does anything more, they count as unread. */
const justRead = new Map<string, { e: Extract<TurnEvent, { t: 'you' }>; id: string; after: number }[]>();
export const modelName = (id: unknown) => String(id ?? '').replace(/^claude-/, '').replace(/\[.*$/, '').replace(/-\d{8}$/, '').replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-(\d+)$/, ' $1') || 'The model';

// Go mode kept a copy before the agent threw uncommitted work away (guard.ts): say so, with the way back.
setOnSaved(({ chat, dir, sha }) => {
  const node = chat ? state.nodes.find((n): n is TurnNode => n.kind === 'turn' && n.branchId === chat && (n.status === 'running' || n.status === 'waiting')) : undefined;
  if (!node) return;
  say(node, `Saved a copy of the uncommitted work first, so this can be undone. To get it back: git -C ${dir} restore --source=${sha.slice(0, 12)} -- .`);
  touch(node);
});

/** Why a model declined, in plain words: its safety check's category, and its own short reason when it gave one. */
const REFUSAL_KINDS: Record<string, string> = { cyber: 'security work', bio: 'biology', chem: 'chemistry', chemical: 'chemistry', nuclear: 'nuclear topics', radiological: 'radiological topics', weapons: 'weapons' };
export function refusalWhy(msg: { api_refusal_category?: string | null; api_refusal_explanation?: string | null }) {
  const cat = msg.api_refusal_category?.trim() ?? '';
  const kind = cat ? REFUSAL_KINDS[cat.toLowerCase()] : '';
  const said = typeof msg.api_refusal_explanation === 'string' ? msg.api_refusal_explanation.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return `${kind ? ` (its safety check read it as ${kind})` : cat ? ` (its safety check flagged it: ${cat})` : ''}${said ? `: "${said}"` : ''}`;
}

/** What Claude Code says about the chat itself, not the work. */
function aboutChat(node: TurnNode, msg: any) {
  if (msg.subtype === 'api_retry') {
    node.slow = `${msg.error_status ? 'the AI service is busy' : 'no connection to the AI service'}, trying again (${msg.attempt} of ${msg.max_retries})`;
  } else if (msg.subtype === 'compact_boundary') {
    say(node, 'This chat got long, so its earlier part was summed up for the agent. It may have lost some detail.');
    // What it was told along the way may be gone too: the next step says it all again.
    node.told = {};
  } else if (msg.subtype === 'model_refusal_fallback') {
    // A sub-agent's own answer: this chat's model stays.
    if (msg.scope === 'local' || msg.direction === 'revert') return;
    const mine = said.get(node.id);
    const back = new Set((msg.retracted_message_uuids ?? []).flatMap((id: string) => mine?.get(id) ?? []));
    // Taken back: words it no longer stands by. Something it did stays, because it happened.
    node.events = node.events.filter((e) => !(back.has(e) && (e.t === 'text' || e.t === 'thinking')));
    say(node, `${modelName(msg.original_model)} declined this${refusalWhy(msg)}, so ${modelName(msg.fallback_model)} carried on with the step.${msg.direction === 'sticky' ? ` The rest of this chat stays on ${modelName(msg.fallback_model)}.` : ''}`);
  } else if (msg.subtype === 'model_refusal_no_fallback') {
    say(node, `${modelName(msg.original_model)} declined this${refusalWhy(msg)}. Rephrase it, or say more about what it's for.`);
  } else if (msg.subtype === 'session_writes_lost') {
    if (msg.lost?.includes('transcript')) say(node, 'Your disk is full, so the agent may not remember part of this step.');
  } else return;
  touch(node);
}

function handle(node: TurnNode, msg: any) {
  if (msg.session_id && !node.sessionId) node.sessionId = msg.session_id;
  // A sub-agent at work: shown inside the call that started it.
  if (msg.parent_tool_use_id) return handleSub(node, msg);
  if (node.slow && (msg.type === 'stream_event' || msg.type === 'assistant' || msg.type === 'result')) {
    node.slow = undefined;
    touch(node);
  }

  switch (msg.type) {
    case 'system':
      if (msg.subtype === 'init') {
        node.sessionId = msg.session_id;
        touch(node);
      } else if (msg.subtype?.startsWith('task_')) subTask(node, msg);
      else aboutChat(node, msg);
      return;
    case 'stream_event': {
      const ev = msg.event;
      if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        const last = node.events[node.events.length - 1];
        if (last?.t === 'text' && last.partial) last.text += ev.delta.text;
        else node.events.push({ t: 'text', text: ev.delta.text, partial: true });
        touch(node);
      }
      return;
    }
    case 'assistant': {
      node.events = node.events.filter((e) => !(e.t === 'text' && e.partial));
      for (const b of msg.message?.content ?? []) {
        let e: TurnEvent | null = null;
        if (b.type === 'text' && b.text) e = { t: 'text', text: b.text };
        else if (b.type === 'thinking' && b.thinking) e = { t: 'thinking', text: b.thinking };
        else if (b.type === 'tool_use') e = { t: 'tool', id: b.id, name: b.name, input: b.input };
        if (!e) continue;
        node.events.push(e);
        if (!msg.uuid) continue;
        const mine = said.get(node.id) ?? new Map<string, TurnEvent[]>();
        said.set(node.id, mine.set(msg.uuid, [...(mine.get(msg.uuid) ?? []), e]));
      }
      touch(node);
      return;
    }
    case 'user': {
      // One of your messages, said back: the agent has read it now.
      if (msg.isReplay) {
        const mine = node.events.find((e) => e.t === 'you' && e.unread === msg.uuid);
        if (mine?.t === 'you') {
          justRead.set(node.id, [...(justRead.get(node.id) ?? []), { e: mine, id: msg.uuid, after: node.events.length }]);
          delete mine.unread;
          touch(node);
        }
        return;
      }
      const content = msg.message?.content;
      if (!Array.isArray(content)) return;
      for (const b of content) {
        if (b.type !== 'tool_result') continue;
        const ev = node.events.find((e) => e.t === 'tool' && e.id === b.tool_use_id);
        if (ev && ev.t === 'tool') {
          keepResult(ev, b.content);
          lives.get(node.id)?.ended(ev.id);
          ev.isError = !!b.is_error;
          if (ev.name === DIAGRAM_TOOL && !ev.isError) ev.input = repairDiagram(ev.input, getBranch(node.branchId)?.cwd ?? process.cwd()) ?? ev.input;
          if (!ev.shots) ev.shots = toolShots(b.content);
          if (ev.sub) ev.subEnd = Date.now();
        }
      }
      touch(node);
      activityFn(node);
      return;
    }
    case 'result':
      node.sessionId = msg.session_id ?? node.sessionId;
      node.costUsd = msg.total_cost_usd;
      node.durationMs = msg.duration_ms;
      if (msg.subtype !== 'success' || msg.is_error) {
        node.status = 'error';
        node.error = (msg.errors?.join('\n') || msg.result || msg.subtype || 'Agent error') as string;
      } else if (node.status === 'error') {
        // An earlier answer failed, and it went on (your message, a sub-agent's report) and got there.
        node.status = 'running';
        delete node.error;
      }
      touch(node);
      return;
  }
}

// When you say no, the agent keeps going with the rest of the work instead of stopping.
const SKIPPED =
  'The user said no to this one action. Do not run it, retry it, or get the same result another way. ' +
  'Keep going with the rest of the task. At the end, list what was skipped with the exact command, so the user can run it later if they want.';
const SELF = (cmd: string) =>
  `The user will run this command themselves in their own terminal: ${cmd}\n` +
  'Do not run it or retry it. Carry on with the rest of the task. If later steps depend on its result, do what you can without it, ' +
  'then say what to check once they have run it.';

export function answer(nodeId: string, requestId: string, decision: 'allow' | 'always' | 'deny' | 'skip' | 'self', answers?: Record<string, string>, message?: string) {
  const r = running.get(nodeId);
  if (!r) return;
  const i = r.queue.findIndex((p) => p.requestId === requestId);
  if (i < 0) return;
  const [p] = r.queue.splice(i, 1);
  if (decision === 'skip') p.resolve({ behavior: 'deny', message: SKIPPED });
  else if (decision === 'self') p.resolve({ behavior: 'deny', message: SELF(String(p.input.command ?? JSON.stringify(p.input))) });
  else if (decision !== 'allow' && decision !== 'always') p.resolve({ behavior: 'deny', message: message || 'The user denied this action.' });
  else
    p.resolve({
      behavior: 'allow',
      updatedInput: answers ? { ...p.input, answers } : p.input,
      ...(decision === 'always' && p.suggestions ? { updatedPermissions: p.suggestions } : {}),
    });
  r.showNext();
  // The next one comes to the front: it needs you too, and you were only told about the first.
  if (i === 0 && r.queue.length && !r.stopping) notifyFn(getTurn(nodeId)!, 'waiting');
}

/** byYou: you pressed Stop, so messages waiting on this step are sent once it has stopped. */
export function stop(nodeId: string, byYou = false) {
  const r = running.get(nodeId);
  if (!r) return;
  if (byYou) r.sendNext = true;
  r.stopping = true;
  for (const p of [...r.queue]) answer(nodeId, p.requestId, 'deny');
  r.abort.abort();
}

/** What the chat shows when an agent carries on after a restart. The agent gets CARRY_ON_HOW with it. */
/** A failed step that had already done something carries on as a new one. The agent gets AGAIN_HOW with it. */
export { AGAIN, CARRY_ON };
const AGAIN_HOW = `

- You were cut off in the middle. Your last action may or may not have finished. Check before you do it again, above all anything that sends, books, buys, posts, pushes or deletes. If you can't tell whether it went through, say so and ask.`;
const CARRY_ON_HOW = `

- Your last action may or may not have finished. Check before you do it again, above all anything that sends, books, buys, posts, pushes or deletes. If you can't tell whether it went through, say so and ask.
- If your last action shows as declined, rejected or interrupted, that was the restart. The person did not say no. Anything they declined before that still stands.
- Commands you left running in the background are gone. Start again the ones you still need.`;

let ending = false;
/** Forkspace is stopping: end every agent now, so none works on alone. Its step stays marked as working, which is how the next start knows to carry on. */
export function endAll() {
  ending = true;
  for (const r of running.values()) {
    r.stopping = true;
    r.abort.abort();
  }
  stopOwn();
}

export const isRunning = (nodeId: string) => running.has(nodeId);

/** Everything changes.ts needs to tell a thread's own work from everyone else's. */
export const world = {
  get nodes() {
    return state.nodes;
  },
  get branches() {
    return state.branches;
  },
  running: isRunning,
};

/** Remove worktrees for branches that no longer have any turns. */
let pruning: Promise<void> = Promise.resolve();
/** One prune at a time: two at once could each remove the other's branches. */
export function pruneBranches() {
  pruning = pruning.then(prune, prune);
  return pruning;
}
async function prune() {
  const used = new Set(state.nodes.flatMap((n) => (n.kind === 'turn' ? [n.branchId] : [])));
  for (const b of [...state.branches]) {
    if (used.has(b.id)) continue;
    const i = state.branches.indexOf(b);
    if (i < 0) continue;
    state.branches.splice(i, 1);
    const board = getBoard(b.boardId);
    if (b.worktree && board?.repoRoot) await g.removeWorktree(board.repoRoot, b.worktree, b.gitBranch).catch(() => {});
    // Its copies of other projects go too, once no branch left in the thread uses them.
    for (const a of b.also ?? []) {
      if (!a.worktree || state.branches.some((o) => o.also?.some((x) => x.worktree === a.worktree))) continue;
      const other = getBoard(a.boardId);
      if (other?.repoRoot) await g.removeWorktree(other.repoRoot, a.worktree, a.gitBranch).catch(() => {});
    }
  }
  save();
}

/** The agent's last words in a step: its own summary of what it did. */
/** Give a chat its short name, unless you named it first. */
async function nameIt(node: TurnNode, cwd: string, done = '') {
  const t = await threadTitle(node.prompt, done, cwd, !!done);
  if (!t || node.title) return;
  node.title = t;
  touch(node);
}

export function lastAgentText(node: TurnNode) {
  for (let i = node.events.length - 1; i >= 0; i--) {
    const e = node.events[i];
    if (e.t === 'text' && !e.partial && e.text.trim()) return e.text;
  }
  return '';
}
