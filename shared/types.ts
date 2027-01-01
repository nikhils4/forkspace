// Types shared by the server and the canvas client.

export type PermissionMode = 'default' | 'acceptEdits' | 'auto' | 'plan' | 'go' | 'bypassPermissions';

export type Isolation = 'worktree' | 'none';

/** A sub-agent you made for a project. */
export interface CustomSubagent {
  /** Lowercase, with dashes: how agents call it. */
  name: string;
  /** When to use it: agents read this to decide. */
  description: string;
  /** Its instructions. */
  prompt: string;
  /** May it edit and write files (else read and run only)? */
  canEdit: boolean;
}

export interface Board {
  id: string;
  /** Sub-agents you made for this project. */
  subagents?: CustomSubagent[];
  /** Team mode for new tabs: they start with it on (you can still flip it per tab). */
  team?: boolean;
  /** Commands Forkspace runs itself after each build (blank: found from package.json, Cargo.toml, go.mod). */
  checks?: string[];
  /** Shell commands run in each new agent's own copy, before its first message (npm ci). Only from your settings. */
  setupScripts?: string[];
  /** Named commands shown as buttons for the agent you're in; they run in its terminal. */
  runScripts?: RunScript[];
  /** Team mode: rules learned from review comments and fixed findings. Every brief, build and adversary reads the active ones. */
  rules?: TeamRule[];
  /** Team mode: the weekly read of notes, plans and CLAUDE.md against the code. */
  sweep?: TeamSweep;
  /** Team mode: failing PR checks and new review comments start a fix on their own (unset: on). */
  autoFix?: boolean;
  /** The adversarial review of a thread's change (unset: on). */
  adversary?: boolean;
  /** When it reads: 'end' (unset) once the work leaves, on a push or a new pull request, or when you
   * press Review now; 'step' after every step that changes code. */
  reviewWhen?: 'end' | 'step';
  /** Go mode: an agent's pull request is merged by Forkspace once GitHub says it's ready (unset: off). */
  autoMerge?: boolean;
  /** New agents start in Plan: a plan to approve before anything changes (unset: off). */
  planFirst?: boolean;
  name: string;
  /** The Home agent's project: your home folder, above the other projects. One at most. */
  home?: boolean;
  /** Folder the agents work in. */
  cwd: string;
  /** Git repo root when cwd is inside a repo. */
  repoRoot?: string;
  /** cwd relative to repoRoot ('' when they are the same). */
  relPath?: string;
  isolation: Isolation;
  permissionMode: PermissionMode;
  /** Go mode: branches that pause before a push, merge or delete touches them (unset: the usual
   * ones, main, master, dev, develop, staging, production…). `release/*` matches by prefix. */
  protectedBranches?: string[];
  /** Your own standing instructions for this project's agents, added to their system prompt after the global ones. */
  instructions?: string;
  /** Your app's address while it runs (http://localhost:3000). Snapped after steps that change files. */
  previewUrl?: string;
  model?: string;
  /** How hard the model thinks on each step (unset = the model's own default). */
  effort?: EffortLevel;
  createdAt: number;
  links: Link[];
  /** Live notes: agents explain what they do while they work, pitched at this level. On unless turned off. */
  learn?: LearnSettings;
  /** Unused since 0.2.1: whether a session is on the board comes from its cards. Kept so old state files load. */
  imported?: string[];
  /** Groups in the left bar for this project's agents, in order. */
  groups?: AgentGroup[];
  /** Your own to-do list and notes for this project. Only you write it; agents never see it. */
  /** The to-do list. Since 0.147 it's one list for all of Forkspace: every project shows the same one (State.todos). */
  todos?: Todo[];
}

/** A run button: its name, and the command it types into the agent's terminal. */
export interface RunScript {
  name: string;
  cmd: string;
}

/** Go mode's protected branches when a project hasn't set its own. */
export const DEFAULT_PROTECTED = ['main', 'master', 'dev', 'develop', 'development', 'staging', 'production', 'prod', 'release', 'stable', 'trunk', 'live', 'gh-pages', 'release/*', 'hotfix/*'];

export interface Todo {
  id: string;
  text: string;
  /** Kept in step with status (status 'done'), for older versions that only know this. */
  done?: boolean;
  /** Missing on items made before statuses: done ? 'done' : 'todo'. */
  status?: TodoStatus;
  priority?: TodoPriority;
  at: number;
}

/** In the order the list shows them. */
export const TODO_STATUSES = ['doing', 'todo', 'backlog', 'done'] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];
/** 1 urgent, 2 high, 3 medium, 4 low; none when missing. */
export type TodoPriority = 1 | 2 | 3 | 4;

export interface AgentGroup {
  id: string;
  name: string;
  /** An optional symbol shown before the name (an emoji or one character). */
  symbol?: string;
  /** Folded shut in the left bar. */
  closed?: boolean;
}

export type LearnLevel = 'new' | 'growing' | 'expert';

export interface LearnSettings {
  on: boolean;
  level: LearnLevel;
}

/** A user-drawn connection (note to node, node to node). */
export interface Link {
  id: string;
  source: string;
  target: string;
}

/** A project an agent also works in, beside its own. */
export interface AlsoIn {
  boardId: string;
  /** Where the agent works on it. */
  cwd: string;
  /** Its own copy, when the project uses worktrees. */
  worktree?: string;
  gitBranch?: string;
}

export interface Branch {
  id: string;
  boardId: string;
  /** Folder this branch's agents run in. */
  cwd: string;
  /** Worktree root (worktree isolation only). */
  worktree?: string;
  gitBranch?: string;
  /** Other projects this agent works in too, picked when it started. Each has its own copy (a worktree on
   * the same branch name) unless the project works in its folder. Shared by every branch of the thread. */
  also?: AlsoIn[];
  /** Last turn started on this branch. A reply to it keeps the branch; a reply to anything else forks. */
  headNodeId?: string;
  /** What this thread itself has changed so far (the same count the Changes window shows). */
  changes?: { files: number; insertions: number; deletions: number };
  /** The adversarial review Forkspace runs on the thread's change: at the end, or after each step (outside Team mode). */
  review?: StepReview;
  /** Brought in from an existing Claude Code session; runs in the board's own folder. */
  imported?: boolean;
  /** The thread's living note: what it's for, what changed, how it works. */
  note?: ThreadNote;
  /** Every pull request this branch's work went into, oldest first (a planned series opens one by one). */
  prs?: PrInfo[];
  /** The one of prs that needs you most (failing, then comments, then the newest open). Kept for
   * everything that shows one pull request: Team mode, the phone, a line's stage. */
  pr?: PrInfo;
  /** What this branch is for, in a few words (shown on the thread's map). */
  purpose?: string;
  /** This branch only works on one of the thread's pull requests: which, and the branch that has it. */
  prLine?: { of: string; url: string; number: number; /** You started this chat yourself: what its first step is told in front of your words. */ note?: string; /** The description its chat was last told, so it's sent once. */ about?: string };
  /** Team mode: where this task stands in understand → build → prove → challenge → evidence. */
  team?: TeamRun;
  /** You turned Team mode on for this tab: your next message starts with a brief. */
  teamNext?: boolean;
  /** Who reviews this tab's Team work: the builder's own model (the default, most thorough) or Sonnet (cheaper). */
  reviewer?: 'sonnet' | 'builder';
  /** You closed this branch's tab. Its steps are kept; it comes back from the ⋯ menu. */
  closed?: boolean;
}

export type TeamStage = 'understanding' | 'brief' | 'building' | 'proving' | 'challenging' | 'fixing' | 'done' | 'stuck' | 'paused' | 'stopped';

/** What the agent will build, and the checks that say it's done. You approve this once. */
/** A plain-words explanation, written when you click Explain. */
export type Explained =
  | { scope: 'changes'; summary: string; parts: { title: string; what: string; files: string[] }[]; look: { file: string; note: string }[]; /** Files too long to fit: not read, or (part) only their start. */ left?: { file: string; part?: boolean }[] }
  | { scope: 'file'; summary: string; points: string[]; look: string[]; /** The change is too long: only its start was read. */ cut?: boolean }
  | { scope: 'thread'; asked: string; done: string[]; now: string; needs: string };

/** "Walk me through it": a thread's change as a guided tour of its code, in the order it runs. */
export interface Tour {
  title: string;
  intro: string;
  stops: TourStop[];
  /** Changed files with no stop, and why (tests, generated, deleted, too long). */
  skipped: { file: string; why: string }[];
  /** Files too long to read: the tour doesn't cover them, or only their start. */
  left?: { file: string; part?: boolean }[];
}

export interface TourStop {
  title: string;
  file: string;
  /** Lines in the file as the change left it, first and last. */
  from: number;
  to: number;
  /** Those lines, read from the code. */
  code: string[];
  /** Which of them the change added or edited. */
  added: number[];
  say: string;
  notice?: string;
  check?: { q: string; a: string };
}

export interface TeamBrief {
  goal: string;
  approach: string[];
  /** Numbered checks: each one has to be shown true before the work counts as done. */
  checks: { id: string; text: string; how: string }[];
  outOfScope: string[];
  /** Plans, notes or CLAUDE.md lines that disagree with the code (the code wins). */
  stale: { file: string; says: string; actual: string }[];
  /** Each one a decision only you can make, with the agent's recommended answer. */
  questions: string[];
  /** What it decided by itself that you might see differently. Approving the brief accepts these. */
  assumptions?: string[];
  /** What could break that works today, and how it will know. */
  risks?: string[];
  /** Parts that touch different files and don't depend on each other: each is built in its own copy at once. */
  parts?: TeamPart[];
}

export interface TeamPart {
  id: string;
  title: string;
  /** Ids of the brief's checks this part owns. */
  checks: string[];
  /** Files only this part changes. */
  files: string[];
  /** The thread building it, once started. */
  branchId?: string;
}

export interface TeamStaleNote {
  file: string;
  says: string;
  actual: string;
}

/** A lesson the team keeps: from a review comment, a finding it had to fix, the sweep, or you. */
export interface TeamRule {
  id: string;
  text: string;
  /** What happened that taught it. */
  why: string;
  source: 'finding' | 'review' | 'sweep' | 'you';
  /** The PR comment, or the thread it came from. */
  link?: string;
  /** Proposed rules wait for you to keep them; only active ones are used. */
  status: 'proposed' | 'active';
  addedAt: number;
  /** Rules lapse unless they keep catching things or you renew them. */
  expiresAt: number;
  /** Times an adversary caught a change breaking it. */
  hits: number;
}

export interface TeamSweep {
  at?: number;
  running?: boolean;
  items: TeamStaleNote[];
  /** Rules the code now contradicts. */
  staleRules?: string[];
  error?: string;
  costUsd?: number;
  /** The thread fixing the notes, if you started one. */
  fixBranchId?: string;
}

export interface TeamCheck {
  cmd: string;
  ok: boolean;
  /** Not run, and why (no dependencies installed, say). */
  skipped?: string;
  /** The end of its output. */
  tail: string;
  ms: number;
}

export interface TeamFinding {
  what: string;
  where?: string;
  trigger?: string;
  sure: 'certain' | 'likely' | 'possible';
  severity: 'high' | 'medium' | 'low';
  /** About this change and its brief (else set aside, so the work doesn't drift). */
  inScope: boolean;
  /** The project rule it breaks, if any. */
  rule?: string;
}

/** One build or fix, then Forkspace's own checks, then a fresh adversary. */
export interface TeamRound {
  n: number;
  nodeId: string;
  checks: TeamCheck[];
  verdict?: 'ship' | 'fix' | 'rethink';
  /** What has to be fixed. */
  findings: TeamFinding[];
  /** Raised, but outside the brief or only a guess: shown, never sent back. */
  setAside: TeamFinding[];
  /** Reviewers that couldn't finish, by what they look for. */
  unread?: string[];
  summary?: string;
  busy?: 'checks' | 'adversary';
  error?: string;
  costUsd?: number;
}

export interface TeamEvidence {
  id: string;
  status: 'pass' | 'fail' | 'unsure';
  proof: string;
}

export interface TeamRun {
  stage: TeamStage;
  brief?: TeamBrief;
  /** Where the build started: the adversary reads everything since. */
  startCommit?: string;
  rounds: TeamRound[];
  maxRounds: number;
  /** The builder's proof for each check in the brief. */
  evidence?: TeamEvidence[];
  /** Why it stopped or needs you, in a line. */
  note?: string;
  /** The builder handed you steps only you can do; the team waits for Carry on. */
  handoff?: { why: string; do: string[] };
  /** This thread builds one part of another thread's brief. */
  partOf?: { branchId: string; partId: string };
  /** Before 0.177: pull request items already sent to a fix. Moved to each pull request's own chase. */
  prHandled?: string[];
  /** Fixes started from the pull request on their own. */
  prFixes?: number;
  /** Review comments sent to the builder, to learn from once it has dealt with them. */
  prLearn?: { items: string[]; link: string; nodeId?: string };
  startedAt: number;
  updatedAt: number;
}

/** Something on a pull request that still needs doing. */
export interface PrItem {
  kind: 'check' | 'bug' | 'comment' | 'conflict' | 'changes';
  title: string;
  body?: string;
  path?: string;
  line?: number;
  url?: string;
  who?: string;
  /** The conversation it's part of, oldest first, when there's more than this one comment. */
  thread?: string;
  /** Written in a review's summary; 'changes' when that review asks for changes. */
  review?: 'changes' | 'comment';
  /** The lines it was written on changed since. It can still be unanswered. */
  moved?: boolean;
  /** GitHub's id of its review thread, so it can be resolved once fixed. */
  threadId?: string;
}

/** A linked pull request, as last read from GitHub. */
/** Forkspace's own adversarial review of a thread's change, after a step that changed code. */
export interface StepReview {
  /** checking: reading it now. clean: nothing to fix. fixing: sent back to the agent. found: problems left
   * for you (after the rounds ran out, or you moved on). settled: the agent read what it found and changed
   * nothing, its reply says why (often: already fixed), so nothing waits on you. failed: couldn't finish.
   * skipped: you skipped it. */
  stage: 'checking' | 'clean' | 'fixing' | 'found' | 'settled' | 'failed' | 'skipped';
  /** The step it read. */
  nodeId: string;
  /** Fix rounds sent back in a row. */
  rounds: number;
  /** Must-fix findings, one line each. */
  found?: string[];
  /** Minor or unsure ones, one line each. */
  minor?: string[];
  note?: string;
  at: number;
  costUsd?: number;
  /** What the review read and raised, as it went: shown live while it reads, kept after. */
  trail?: ReviewTrail;
}

/** A review in the open: the files, where it is, what its reviewers opened and ran, what they raised. */
export interface ReviewTrail {
  files: string[];
  /** Where it is now, in words. */
  stage: string;
  /** The newest things the reviewers opened, searched or ran (the last 30). */
  looks: { who: string; tool: string; what: string; at: number }[];
  /** How many in all. */
  lookCount: number;
  /** What a reviewer last said it's checking, in its words. */
  thought?: string;
  /** What the reviewers raised, before the checker tried each. */
  raised?: { what: string; where?: string; severity: string }[];
  /** How many of those the checker kept. */
  kept?: number;
}

export interface PrInfo {
  url: string;
  number: number;
  title?: string;
  state?: 'OPEN' | 'MERGED' | 'CLOSED';
  /** When it was merged (ms), as GitHub says. */
  mergedAt?: number;
  draft?: boolean;
  checks?: { failing: number; pending: number; passing: number };
  /** Open review threads from bots (bug finders like Bugbot, CodeRabbit, Copilot). */
  bugs?: number;
  /** Open review threads and new comments from people. */
  comments?: number;
  conflicts?: boolean;
  changesRequested?: boolean;
  /** The repo wants an approval before it can merge, and it has none yet. */
  needsApproval?: boolean;
  /** A reviewer approved it (GitHub's review decision). */
  approved?: boolean;
  /** GitHub blocks the merge and this many review threads are still unresolved, answered or not. */
  toResolve?: number;
  /** GitHub blocks the merge for a reason Forkspace doesn't read. */
  blocked?: boolean;
  /** Something about it could not be read in full, so it's never called ready. */
  unread?: 'checks' | 'comments';
  /** Everything still open, for "Fix these". */
  items?: PrItem[];
  /** Open items past what is kept here. */
  moreItems?: number;
  checkedAt?: number;
  error?: string;
  /** The git branch it merges from, so a fix checks out the right one. */
  head?: string;
  /** owner/repo the branch is in, when it comes from a fork. */
  headRepo?: string;
  /** The newest commit GitHub has on it. */
  sha?: string;
  /** What its description says. */
  about?: string;
  /** Who opened it (GitHub login). */
  author?: string;
  /** You linked it yourself: kept even if it isn't this repo's or yours. Otherwise Forkspace found it
   * and keeps it only while it's this project's and your work. */
  byYou?: boolean;
  /** Outside Team mode: the agent chasing this pull request until it's merged. */
  chase?: PrChase;
  /** You stopped tracking it: once its agent is done, it's no longer read or listed. */
  untracked?: number;
  /** The branch it merges into. */
  base?: string;
  /** GitHub says it can merge right now: no conflicts, nothing blocking it. */
  clean?: boolean;
  /** Go mode's auto-merge: when Forkspace merged it, or why it couldn't. */
  autoMerge?: { at: number; sha?: string; error?: string; /** Not a plain merge, so it was left for you: why. */ held?: string };
}

/** An agent chasing its pull request: new failures and comments start a fix on their own. */
export interface PrChase {
  /** Items already sent to the agent, so each is fixed once. */
  handled: string[];
  /** Fixes of checks and conflicts started on its own in a row (it stops at 3 and hands over). */
  fixes: number;
  /** Chased since: comments made after this count until they're handled, even if a later commit is dated after them. */
  from?: number;
  /** Since when a comment stays until it's handled even where the lines changed or fixing on its own is
   * off. Later than `from` on pull requests from before that was kept, so old threads don't all come back. */
  kept?: number;
  /** Comments read and put to you that you haven't answered. They stay whatever lands on the branch. */
  waits?: string[];
  /** The step whose question you last answered or put away: it and older ones don't ask again. */
  settled?: string;
  /** The last fix: its step, and the commit GitHub had when it started (or later, while the fix isn't in it).
   * pushed: GitHub has everything up to this step. */
  fix?: { nodeId: string; sha?: string; pushed?: string };
  /** The last step that read comments for you to decide on. */
  ask?: { nodeId: string; sha?: string; pushed?: string };
  /** The last fix is done here but not on GitHub yet: you push it. */
  push?: boolean;
  /** What moves it on: your answer in its chat, or sending it to the agent again. */
  how?: 'answer' | 'fix';
  /** Over to you: why it stopped chasing. Cleared when the pull request is clean again. */
  need?: string;
  /** What the agent would do about it, in a few words. */
  suggest?: string;
  /** Each comment it read: what was said, the fix, and what it will do once you say yes. */
  points?: PrPoint[];
  /** A need you answered or put away: not raised again until it's a different one. */
  hid?: string;
  /** With push: the commands it left for you to run, from its last answer. */
  commands?: string[];
  /** What git says is here and not on GitHub: commits not pushed, changed files not committed. Unset when unknown. */
  local?: { ahead: number; dirty: number };
}

/** One comment on a pull request, for you to decide on. */
export interface PrPoint {
  /** What the comment says, in plain words. */
  said: string;
  /** What solves it, or that nothing should change (with the reply to post). */
  fix?: string;
  /** What the agent will do once you say yes. */
  plan?: string;
}

/** A thread's note, rewritten by Claude after each step. */
/** The shape the chat summary is written in now. 4: big ideas only, with diagrams and the work in numbers. */
export const NOTE_SHAPE = 4;

/** A chat's work in numbers: each finished step's size, and the totals. */
export interface NoteStats {
  steps: { id: string; label: string; at: number; added: number; removed: number; files: number; failed?: boolean }[];
  /** Files touched across the whole chat, counted once each. */
  files: number;
  added: number;
  removed: number;
  /** From the first step starting to the last one finishing. */
  spanMs: number;
  /** Time agents spent working, summed over steps. */
  workMs: number;
}

export interface ThreadNote {
  title: string;
  /** Markdown, with code referenced as `path:line`. */
  markdown: string;
  updatedAt: number;
  /** Steps folded in so far. */
  steps: number;
  /** Exactly which steps (across every branch of the thread) are in the note, so it can say how far behind it is. */
  stepIds?: string[];
  /** NOTE_SHAPE: the current summary (the big picture, with diagrams and numbers). Older notes are rewritten into it when opened. */
  shape?: number;
  /** Technical pictures of the work, placed in the markdown by a line "[[diagram N]]" (1-based). */
  diagrams?: Diagram[];
  /** The work in numbers, counted from git, not written by the model. */
  stats?: NoteStats;
  /** Being rewritten right now. */
  busy?: boolean;
  error?: string;
}

/** A thread's note kept after the thread is gone (or saved by hand): what Concepts shows. */
export interface ConceptDoc {
  id: string;
  boardId: string;
  boardName: string;
  /** The branch it came from, so saving again updates it instead of adding another. */
  branchId: string;
  title: string;
  markdown: string;
  diagrams?: Diagram[];
  stats?: NoteStats;
  steps: number;
  createdAt: number;
  at: number;
}

/** What a live note is about. */
export type NoteKind = 'why' | 'concept' | 'decision' | 'look';

/** Something learned while coding: a concept or decision an agent noted, kept with its date. */
export interface JournalEntry {
  id: string;
  at: number;
  boardId: string;
  /** The step it came from. */
  nodeId?: string;
  /** lesson: brought in from the old Learn tab. diagram: a live diagram; text is its why. */
  kind: 'concept' | 'decision' | 'lesson' | 'diagram';
  title: string;
  text: string;
  files: string[];
  diagram?: Diagram;
  /** got: you said you understood it. lost: you asked for it another way. Agents are told both. */
  mark?: 'got' | 'lost';
}

/** What a live diagram draws. */
export type DiagramKind = 'flow' | 'model' | 'files' | 'request' | 'sequence' | 'states';
/** What this work did to a part: added it, changed it, removed it, or left it as it was. */
export type DiagramMark = 'new' | 'changed' | 'removed' | 'same';
export type DiagramLayer = 'screen' | 'api' | 'logic' | 'data' | 'shared' | 'config' | 'test';

/** A live diagram an agent draws in the chat while it works, so you can follow how the code fits
 * together: a call flow, a data model, the files by layer, a request on the wire, or a sequence. */
export interface Diagram {
  kind: DiagramKind;
  title: string;
  /** The one sentence to keep: how to think about it. Cards from before 0.164 have none. */
  remember?: string;
  /** Under the hood: what happens, in order, with the real names and values. */
  how?: { text: string; file?: string; symbol?: string }[];
  /** What would break it, or what to watch for when changing it. */
  breaks?: string;
  /** A question to check you followed, and its answer. */
  check?: { q: string; a: string };
  /** Why it is built this way. */
  why: string;
  /** The option it didn't take, and why not. */
  instead?: string;
  /** flow: one call after another, top to bottom. */
  steps?: { label: string; file?: string; symbol?: string; mark?: DiagramMark; note?: string; /** How this step reaches the next: "POST /api/orders", "emits 'saved'". */ via?: string; /** The way out when it doesn't go on: when, and what happens then. */ else?: { when: string; then: string } }[];
  /** model: tables or types with their fields. */
  entities?: { name: string; file?: string; symbol?: string; mark?: DiagramMark; note?: string; fields: { name: string; type?: string; mark?: DiagramMark; note?: string }[]; links?: { to: string; label?: string }[] }[];
  /** files: the files involved, by layer, and what uses what. */
  files?: { path: string; layer: DiagramLayer; mark?: DiagramMark; role?: string }[];
  links?: { from: string; to: string; label?: string }[];
  /** request: one HTTP call as it goes over the wire. */
  request?: {
    method: string;
    path: string;
    file?: string;
    symbol?: string;
    auth?: string;
    headers?: { name: string; value?: string; side: 'request' | 'response'; why?: string }[];
    body?: { name: string; type?: string; mark?: DiagramMark; note?: string }[];
    responses?: { status: number; when: string; shape?: string }[];
  };
  /** sequence: who talks to whom, in order. */
  actors?: string[];
  messages?: { from: string; to: string; label: string; note?: string }[];
  /** states: what something can be, and what moves it from one to the next. */
  states?: { name: string; mark?: DiagramMark; note?: string; file?: string; symbol?: string }[];
  moves?: { from: string; to: string; when: string; mark?: DiagramMark }[];
}

export type TurnStatus = 'running' | 'waiting' | 'done' | 'error' | 'stopped';

export type TurnEvent =
  | { t: 'text'; text: string; partial?: boolean }
  /** A message you sent while it was working. */
  | { t: 'you'; text: string; at: number; attachments?: Attachment[]; /** Its id on the way to the agent, until the agent has read it. */ unread?: string; /** Typed as the answer to the agent's question: also in that question's result. */ answer?: true }
  /** A quiet line from Forkspace: something happened to this chat that you'd want to know. */
  | { t: 'info'; text: string; at: number; /** 'tools': it's about git or gh being old, with a button that updates them. */ fix?: 'tools' }
  | { t: 'thinking'; text: string }
  | {
      t: 'tool';
      id: string;
      name: string;
      input: unknown;
      result?: string;
      /** How many lines the result had (how many had words), when it was too long to keep whole. */
      lines?: { all: number; full: number };
      /** Files a shell command changed (sed -i, a heredoc, a script), as before/after pairs like an edit's. */
      files?: { path: string; before: string; after: string; isNew: boolean }[];
      isError?: boolean;
      /** A sub-agent this call started (Task/Agent): what it said and did, in order. */
      sub?: TurnEvent[];
      /** How many of its earliest steps were dropped to keep the chat light. */
      subCut?: number;
      /** When the sub-agent started and finished, for its clock. */
      subStart?: number;
      subEnd?: number;
      /** Where the sub-agent stands (sub-agents can run in the background, after their call returned). */
      subState?: 'running' | 'completed' | 'failed' | 'stopped';
      subTask?: string;
      /** A one-line note on what it's doing now. */
      subNow?: string;
      subTools?: number;
      /** Its final report (for a background sub-agent, the call's own result is only a placeholder). */
      subReport?: string;
      /** Images the call returned (a screenshot it took, an image it read), saved as step screenshots. */
      shots?: string[];
      /** A learning card: whether you got it, and the other explanation you asked for. */
      learn?: { mark?: 'got' | 'lost'; again?: string };
    };

export interface PendingPermission {
  requestId: string;
  toolName: string;
  input: Record<string, unknown>;
  canAlways: boolean;
  /** Why it's asking, when one of Forkspace's safety rules paused it (e.g. "this uses AWS"). */
  safety?: string;
  /** For a safety pause: what the command would do and what could go wrong, in plain words. */
  explain?: { does: string; risk: string };
}

export interface Position {
  x: number;
  y: number;
}

/** A file attached to a prompt. Images are stored with screenshots. */
export interface Attachment {
  id: string;
  name: string;
  kind: 'image' | 'file';
  size: number;
}

/** Your own comment on a card. Never sent to the agent unless you put it in a prompt. */
export interface CardComment {
  id: string;
  text: string;
  at: number;
  /** Ticked off: dealt with, kept for the record. */
  done?: boolean;
  /** On a changed file (from the Changes panel): which file, which line in the new version, and that line's text. */
  path?: string;
  line?: number;
  code?: string;
  /** A note on part of the agent's answer: the text you selected. It goes with your next message. */
  quote?: string;
  /** The step it went with, once your message took it. */
  sentIn?: string;
}

/** A quick side question about part of a card's answer: answered beside it, never added to the thread. */
export interface Aside {
  id: string;
  /** The text you selected. */
  quote: string;
  /** A follow-up: the first question of its side conversation. */
  root?: string;
  question: string;
  /** Images and files you sent with the question. */
  attachments?: Attachment[];
  answer: string;
  at: number;
  /** Still being answered. */
  busy?: boolean;
  /** What it's doing right now. */
  doing?: string;
  /** What it did on the way, as the chat shows a step: its tool calls with their results, and what it said between them. */
  events?: TurnEvent[];
  /** Waiting for you to allow a tool, or to answer its question. */
  pending?: PendingPermission;
  error?: string;
}

/** A map of a project: its big parts, the pieces worth knowing, and what uses what. */
export interface CodeMap {
  summary: string;
  layers: { id: string; name: string; kind: 'screens' | 'api' | 'logic' | 'data' | 'jobs' | 'infra' | 'shared'; summary: string }[];
  items: { id: string; layer: string; name: string; kind: string; path: string; line?: number; route?: string; summary: string; fields?: MapField[] }[];
  links: { from: string; to: string; label?: string }[];
  /** The main things that happen in the app, to walk through. */
  flows?: { name: string; question: string }[];
  /** Opened-up items: their files and the functions inside. */
  zoom?: Record<string, MapZoom>;
  builtAt: number;
  /** HEAD when it was drawn, to tell when the code has moved on. */
  commit?: string;
}
/** A field of a data model or table. */
export interface MapField {
  name: string;
  type?: string;
  note?: string;
}
/** A function, component or handler inside an item. */
export interface MapPart {
  name: string;
  kind: string;
  path: string;
  line?: number;
  summary: string;
  /** Map item ids it calls or reads. */
  uses?: string[];
}
export interface MapZoom {
  files: { path: string; summary: string }[];
  parts: MapPart[];
  /** Fields found when a model is opened up. */
  fields?: MapField[];
  at: number;
}
export type TableOp = 'read' | 'create' | 'update' | 'delete';
/** One stop on a walkthrough: where it happens, what happens, and what the data looks like after. */
export interface MapTraceStep {
  /** A short plain headline, like "Hold the stock". */
  title?: string;
  /** Which part of the journey, like "Before payment". */
  stage?: string;
  /** Every decision here: each if/else, early stop, error and special case. */
  checks?: { if: string; then: string; kind: 'stop' | 'skip' | 'continue' | 'retry' | 'other' }[];
  /** What changed, in words. */
  changes?: string[];
  item?: string;
  path: string;
  line?: number;
  fn?: string;
  does: string;
  /** Sample data after this step, as JSON text. */
  data?: string;
  tables?: { name: string; op: TableOp; what?: string }[];
}
export interface MapTrace {
  title: string;
  /** The sample data it starts with, as JSON text. */
  input?: string;
  steps: MapTraceStep[];
}
export interface MapAnswer {
  question: string;
  answer: string;
  /** Map item ids the answer is about. */
  focus: string[];
  /** For questions about something that happens: the path it takes, step by step. */
  trace?: MapTrace;
  /** Kept as a named flow (never dropped from the list). */
  saved?: { name: string; at: number };
  /** The thread that checked it against the real code. */
  check?: { nodeId: string; at: number };
  /** The commit it was worked out on, to tell when the code moved on. */
  commit?: string;
  at: number;
}

export interface Shelf {
  to: 'active' | 'idle';
  at: number;
}

/** When a repeating task runs: at a time on chosen days (0 is Sunday), or with a gap between runs. */
export type RepeatWhen = { kind: 'daily'; at: string; days: number[] } | { kind: 'every'; minutes: number };

/** A task Forkspace runs by itself, again and again, with or without anything open. */
export interface Repeat {
  id: string;
  boardId: string;
  /** The chat it runs in (its first step). Made on the first run when it was set up without one. */
  rootId?: string;
  /** The line of that chat it runs on. */
  branchId?: string;
  prompt: string;
  /** Files each run gets. */
  attachments?: Attachment[];
  when: RepeatWhen;
  /** Each run starts without the chat's earlier messages. Absent: it remembers them. */
  fresh?: boolean;
  /** Tell you when a run finishes. Needing you, or failing, always tells you. */
  notify: boolean;
  on: boolean;
  createdAt: number;
  nextAt?: number;
  last?: { at: number; nodeId: string; how: 'running' | 'done' | 'failed' | 'stopped' };
  /** Failures in a row. */
  fails?: number;
  failingSince?: number;
  /** Why Forkspace turned it off by itself. */
  offWhy?: string;
}

/** What you set when making or changing one. */
export type RepeatPatch = { id?: string; boardId?: string; rootId?: string; branchId?: string; prompt?: string; attachments?: Attachment[]; when?: RepeatWhen; fresh?: boolean; notify?: boolean; on?: boolean };

export interface TurnNode {
  kind: 'turn';
  /** A step on a pull request's own line: that pull request's number. Never part of the main chat. */
  forPr?: number;
  /** Team mode: this step writes the brief, builds it, or fixes what the adversary found. */
  teamRole?: 'brief' | 'build' | 'fix' | 'join';
  /** Sent to a window without its whole history, which it asks for when the chat opens (nodeEvents):
   * how many events the step really has. Only finished steps; never on the Mac's own copy. */
  cut?: number;
  /** Started by Forkspace's review to fix what it found: which round. */
  fromReview?: number;
  /** That fix step was yours: you pressed Fix these, so it and the rounds after it belong to you, not to the repeating task it grew from. */
  fixAsked?: boolean;
  /** Your comments on this card. */
  comments?: CardComment[];
  /** Quick side questions about this card's answer. */
  asides?: Aside[];
  /** Images and files sent with the prompt. */
  attachments?: Attachment[];
  /** Screenshots attached to this step, oldest first. */
  shots?: string[];
  /** On a thread's first step: the thread's title (from Claude Code, written for you, or yours). */
  title?: string;
  /** Started by the Home agent (start_task), not typed by the person: its words don't count as theirs. */
  fromHome?: boolean;
  /** Forkspace stopped (a restart, a crash) while this step was working: when. Gone once it's carried on. */
  cutAt?: number;
  /** Picks up a step cut off by a restart: how many times in a row. */
  carried?: number;
  /** Why it's taking a while right now (the AI service is busy). Gone once it moves again. */
  slow?: string;
  /** What this step's agent has been told, by subject (a short hash of each). What differs later goes with the next message. */
  told?: Record<string, string>;
  /** A repeating task ran this step. quiet: you asked not to be told when it finishes. */
  repeat?: { id: string; quiet?: boolean; fresh?: boolean; /** Failed like the run before it: you were told then. */ again?: boolean };
  /** Reads the comments on a pull request and says what it would do. It can't change anything: you decide. */
  lookOnly?: boolean;
  /** Plan, approve, then build. 'plan': this step reads, asks and writes a plan, and changes nothing.
   * 'build': Build it on the plan step before; it gets that plan in its message. */
  plan?: 'plan' | 'build';
  /** Subject of this step's checkpoint commit. */
  commitMessage?: string;
  /** What happened in this step, in 2 to 4 words (shown on the thread's map). */
  label?: string;
  /** You marked this step finished: it and everything after it fade on the canvas. */
  completed?: boolean;
  /** When it was marked done, and what did it (the E key, the × on its tab, a swipe on the phone),
   * so an agent that went to History by surprise can be traced. */
  doneBy?: { at: number; how: string };
  /** You kept this task's work: committed on your branch, or put in your folder uncommitted. */
  kept?: {
    at: number;
    mode: 'commit' | 'folder';
    commit?: string;
    files: number;
    /** How the task's files looked then: keeping again brings over only what came after. */
    snap?: string;
    /** Where its uncommitted work starts: the last commit's snapshot, or the task's start. */
    from?: string;
  };
  /** When you discarded this task. It waits in History until you delete it for good. */
  discarded?: number;
  /** On a thread's first step: the step its tree and numbering start from. Steps above it are hidden, not deleted. */
  startAt?: string;
  /** The left-bar group it's in (on its first step): an id from its board's groups. */
  group?: string;
  /** On a thread's first step: the piece of work it's grouped under in the sidebar's Active list. Forkspace names it. */
  task?: string;
  /** On a thread's first step: one word for what it's about (checkout, auth), shown under its name in the sidebar. Forkspace names it. */
  topic?: string;
  /** The name `topic` was picked for: when the name changes, a new word is picked. */
  topicFor?: string;
  /** You moved this agent to Active or Idle yourself (on its first step), and when. */
  shelf?: Shelf;
  /** You named it yourself (Rename). Otherwise Forkspace writes the name. */
  named?: boolean;
  /** Your own sticky note on the task. Only you write it; the agent never sees it. */
  memo?: string;
  id: string;
  boardId: string;
  parentId: string | null;
  branchId: string;
  prompt: string;
  events: TurnEvent[];
  status: TurnStatus;
  sessionId?: string;
  /** HEAD when the turn started. */
  baseCommit?: string;
  /** Checked once that baseCommit counts only this step's own work (see repairStepBases). */
  baseRepaired?: boolean;
  /** Git commit checkpoint taken when the turn finished. */
  commit?: string;
  /** baseCommit and commit are hidden snapshots (nothing was committed to the branch). */
  snap?: boolean;
  diffStat?: { files: number; insertions: number; deletions: number };
  costUsd?: number;
  durationMs?: number;
  error?: string;
  pending?: PendingPermission;
  /** Messages you sent while this step was working. They run as the next step once it finishes. */
  queued?: QueuedMessage[];
  /** Imported turns: resume the session at this message to continue from exactly here. */
  resumeAt?: string;
  imported?: boolean;
  position: Position;
  createdAt: number;
  finishedAt?: number;
}

export interface QueuedMessage {
  id: string;
  prompt: string;
  attachments?: Attachment[];
  /** Where the next step's card goes (worked out when you sent it). */
  position: Position;
  at: number;
}

export interface NoteNode {
  kind: 'note';
  id: string;
  boardId: string;
  text: string;
  color: string;
  position: Position;
  width?: number;
  height?: number;
  createdAt: number;
  /** Images pasted or dropped into the note (screenshot ids). */
  images?: string[];
  /** Filed away in Notes: kept and editable, but off the canvas. */
  filed?: boolean;
  /** When it was last edited (for sorting in Notes). */
  updatedAt?: number;
  /** A response you saved from an agent: where it came from. */
  from?: { nodeId: string; rootId: string; title: string };
  /** Saved on your phone (its name): the Mac reminds you when you're back. */
  phone?: string;
  /** Saved to look at later: still to review, or reviewed. */
  review?: 'todo' | 'done';
}

export type CanvasNode = TurnNode | NoteNode;

export interface State {
  boards: Board[];
  branches: Branch[];
  nodes: CanvasNode[];
  /** Thread notes kept in Concepts. */
  concepts?: ConceptDoc[];
  /** Old-style tech concepts were cleared from this workspace (one time). */
  conceptsV2?: boolean;
  /** You removed the Home agent: don't add it back on start. Adding it again clears this. */
  noHome?: boolean;
  /** Agents stay in the sidebar until you close them. Before, a merged pull request put them away. */
  agentsStay?: boolean;
  /** Learn mode for all of Forkspace: live notes and diagrams in the chat. Absent means on. */
  learnOff?: boolean;
  /** Agents cut off by a restart wait for you instead of carrying on by themselves. Absent means they carry on. */
  carryOff?: boolean;
  /** git and gh are not updated once a day by themselves. Absent means they are. */
  toolsAutoOff?: boolean;
  /** The last time Forkspace updated git and gh (or tried), by the button or by itself. */
  toolsLast?: ToolsRun;
  /** Your own standing instructions, added to every agent's system prompt in every project. */
  instructions?: string;
  /** Your one to-do list, for all of Forkspace. Every project's todos points at it. */
  todos?: Todo[];
  /** Tasks that run by themselves. */
  repeats?: Repeat[];
  /** To-dos handed over from a task inbox, each with the thread doing it. */
  inboxJobs?: InboxJob[];
  /** Your timers and alarms. They ring from here, with every window closed. */
  clocks?: Clock[];
  /** The place the weather is for. Absent means weather is off and nothing is ever looked up. */
  weatherPlace?: WeatherPlace;
}

/** A timer or an alarm. */
export interface Clock {
  id: string;
  kind: 'timer' | 'alarm';
  label: string;
  /** When it rings. */
  at: number;
  /** A timer's whole length. */
  len?: number;
  /** A paused timer: what's left. While paused, at means nothing. */
  paused?: number;
  /** An alarm that rings every day at this time. */
  daily?: boolean;
  /** It rang at this time and waits for you to stop it. */
  rang?: number;
}

/** Where the weather is for. Only this is sent to the weather service (Open-Meteo), never anything else. */
export interface WeatherPlace {
  name: string;
  lat: number;
  lon: number;
  units: 'c' | 'f';
}

/** The weather now, as the widget and the sky tint read it. */
export interface WeatherNow {
  place: string;
  units: 'c' | 'f';
  temp: number;
  feels: number;
  high: number;
  low: number;
  /** WMO weather code. */
  code: number;
  isDay: boolean;
  sunrise: number;
  sunset: number;
  /** When it was read. */
  at: number;
}

/** A to-do from a task inbox (an outside to-do app) and the thread doing it here. */
export interface InboxJob {
  /** The inbox's id for it. */
  id: string;
  title: string;
  boardId: string;
  /** The thread's first step. */
  rootId?: string;
  /** What the inbox was last told. */
  status: 'working' | 'needs_you' | 'done' | 'failed';
  /** The inbox's answeredAt of the last reply passed on, so each reply goes once. */
  seenAnswerAt?: string;
  at: number;
}

/** Is Learn mode on for this project? The main switch first, then the project's own. */
export const learnOn = (state: Pick<State, 'learnOff'>, board: Pick<Board, 'learn'> | undefined) => !state.learnOff && board?.learn?.on !== false;

// ---- wire protocol ----

export type ClientMsg =
  | { type: 'ensureHome'; reqId: string }
  | { type: 'connections'; reqId: string; fresh?: boolean; boardId?: string }
  | {
      type: 'connection';
      reqId: string;
      boardId?: string;
      action: 'reconnect' | 'on' | 'off' | 'signIn' | 'cancelSignIn' | 'signOut' | 'remove' | 'add';
      name?: string;
      scope?: string;
      add?: { name: string; scope: 'user' | 'local' | 'project'; url?: string; transport?: 'http' | 'sse'; command?: string; env?: string[]; headers?: string[] };
    }
  | { type: 'journal'; reqId: string; boardId?: string; q?: string }
  | { type: 'deleteJournal'; id: string }
  /** A learning card in the chat: got it (or take that back), or explain it another way. */
  | { type: 'learnCard'; reqId: string; nodeId: string; eventId: string; what: 'got' | 'clear' | 'again' }
  /** Learn mode for all of Forkspace, on or off. */
  | { type: 'learnMode'; on: boolean }
  /** Whether agents cut off by a restart carry on by themselves. */
  | { type: 'carryMode'; on: boolean }
  | { type: 'instructions'; text: string }
  /** Your shortcuts, saved to ~/.forkspace/keybindings.json. */
  | { type: 'setKeybindings'; reqId: string; map: Record<string, string[] | null> }
  | { type: 'carryOn'; reqId: string; nodeId: string }
  /** Run a failed step again. With a model, the project uses that one from now on ('default' for your Claude Code setting). */
  | { type: 'tryAgain'; reqId: string; nodeId: string; model?: string }
  | { type: 'apiKey'; reqId: string; action: 'status' | 'set' | 'clear'; key?: string }
  /** The task inbox: an outside to-do app whose to-dos agents here pick up. */
  | { type: 'taskInbox'; reqId: string; action: 'status' | 'set' | 'clear'; url?: string; token?: string }
  | { type: 'cloud'; reqId: string; action: 'status' | 'setup' | 'open' | 'forget' | 'key' | 'makeKey'; host?: string }
  | { type: 'logIn'; reqId: string }
  | { type: 'loginCode'; reqId: string; code: string }
  | { type: 'cancelLogin' }
  | { type: 'createBoard'; reqId: string; name: string; cwd: string; isolation: Isolation; permissionMode: PermissionMode }
  | { type: 'updateBoard'; id: string; patch: Partial<Pick<Board, 'name' | 'permissionMode' | 'protectedBranches' | 'instructions' | 'model' | 'effort' | 'links' | 'learn' | 'previewUrl' | 'groups' | 'team' | 'checks' | 'setupScripts' | 'runScripts' | 'autoFix' | 'autoMerge' | 'planFirst' | 'adversary' | 'reviewWhen' | 'subagents' | 'todos'>> }
  /** Team mode: approve the brief, stop the team, or carry on after you stepped in. */
  | { type: 'team'; branchId: string; action: 'approve' | 'stop' | 'resume'; /** Approve: build the brief's parts at once. */ parallel?: boolean }
  | { type: 'teamRule'; boardId: string; action: 'keep' | 'drop' | 'renew' | 'add'; id?: string; text?: string }
  | { type: 'sweep'; boardId: string; action: 'run' | 'fix' | 'dismiss' }
  /** A message to a pull request's own chat. Starts that chat when there is none yet. */
  | { type: 'prSay'; reqId: string; branchId: string; url: string; prompt: string; attachments?: Attachment[] }
  | { type: 'prHide'; branchId: string; url: string }
  | { type: 'reviewAction'; reqId: string; branchId: string; action: 'skip' | 'fix' | 'again' }
  | { type: 'prFix'; reqId: string; branchId: string; /** Which pull request (default: the one that needs you most). */ url?: string }
  /** Rewrite a thread's note now. */
  | { type: 'refreshNote'; reqId: string; branchId: string; mode?: 'sync' | 'rewrite' }
  /** Keep a thread's note in Concepts (updates it if it's already there). */
  /** Fix what speech recognition misheard, using the board's file names and recent prompts. */
  | { type: 'tidyDictation'; reqId: string; boardId: string; text: string; before?: string }
  | { type: 'listSessions'; reqId: string; boardId: string }
  | { type: 'importSessions'; reqId: string; boardId: string; sessionIds: string[]; at: Position }
  | { type: 'updateInfo'; reqId: string; force?: boolean }
  /** setAside: stash local edits that would block the update (kept in `git stash list`). */
  | { type: 'applyUpdate'; reqId: string; setAside?: boolean }
  /** git and gh: how they stand (fresh: ask Homebrew for its newest list first), update them, or the daily update on or off. */
  | { type: 'toolsInfo'; reqId: string; fresh?: boolean }
  | { type: 'updateTools'; reqId: string }
  | { type: 'toolsAuto'; reqId: string; on: boolean }
  | { type: 'serviceStatus'; reqId: string }
  | { type: 'macAppStatus'; reqId: string }
  /** The phone link: its state, or a change to it (on/off, relay address, pair a phone, remove one). */
  | { type: 'phone'; reqId: string; action?: 'on' | 'off' | 'relay' | 'pair' | 'cancelPair' | 'remove' | 'awakeOn' | 'awakeOff' | 'awakeSetup' | 'awakeRemove' | 'showCodeOn' | 'showCodeOff' | 'runOn' | 'runOff' | 'previewOn' | 'previewOff'; relay?: string; id?: string }
  | { type: 'macAppInstall'; reqId: string }
  | { type: 'macAppRelaunch'; reqId: string }
  | { type: 'serviceEnable'; reqId: string }
  | { type: 'serviceDisable'; reqId: string }
  | { type: 'deleteBoard'; id: string }
  /** Start fresh: remove every step, note and worktree but keep the board and its settings. */
  | { type: 'clearBoard'; id: string }
  | { type: 'send'; reqId: string; boardId: string; parentId: string | null; prompt: string; position: Position; attachments?: Attachment[]; /** Start a new branch even from the latest step. */ fork?: boolean; /** A new thread: run it as a Team task (unset: the project's default). */ team?: boolean; /** A new thread: other projects it works in too. */ also?: string[]; /** 'plan': this step only plans. 'build': Build it on the plan step it replies to. */ plan?: 'plan' | 'build' }
  /** You're typing a new task: fetch the newest code now, so Send doesn't wait on the network. `also`: other projects it works in. */
  | { type: 'warmStart'; reqId: string; boardId: string; also?: string[] }
  | { type: 'teamTab'; branchId: string; on?: boolean; reviewer?: 'sonnet' | 'builder' }
  | { type: 'closeBranch'; branchId: string; closed: boolean }
  | { type: 'stop'; nodeId: string }
  /** Watch at a slow speed: hold this step before its next tool call (on), or let it go (off). */
  | { type: 'watchHold'; nodeId: string; on: boolean }
  /** Drop one message waiting on a working step. */
  | { type: 'unqueue'; reqId: string; nodeId: string; id: string }
  /** Run a step's waiting messages now (it stopped or failed, so they didn't go on their own). */
  | { type: 'sendQueued'; reqId: string; nodeId: string }
  | { type: 'permission'; nodeId: string; requestId: string; decision: 'allow' | 'always' | 'deny' | 'skip' | 'self'; answers?: Record<string, string>; message?: string }
  | { type: 'upsertNote'; note: NoteNode }
  | { type: 'move'; moves: { id: string; position: Position; width?: number; height?: number }[] }
  | { type: 'deleteNodes'; ids: string[] }
  | { type: 'openEditor'; reqId: string; nodeId: string }
  | { type: 'diff'; reqId: string; nodeId: string; /** Everything since the task started, not just this step. */ whole?: boolean }
  | { type: 'tour'; reqId: string; nodeId: string; fresh?: boolean }
  | { type: 'explain'; reqId: string; nodeId: string; /** The thread's changes, one changed file, or where the agent stands. */ scope: 'changes' | 'file' | 'thread'; file?: string; /** Write it again even if nothing changed. */ fresh?: boolean }
  | { type: 'listDir'; reqId: string; path: string }
  | { type: 'listModels'; reqId: string }
  | { type: 'ping'; reqId: string }
  | { type: 'captureShot'; reqId: string; nodeId: string }
  /** Is anything answering at this address, and does it allow being shown in a frame? (the Preview panel) */
  | { type: 'previewCheck'; reqId: string; url: string }
  | { type: 'removeShot'; nodeId: string; shotId: string }
  | { type: 'setTitle'; nodeId: string; title: string }
  /** Move an agent to Active or Idle in the sidebar. */
  | { type: 'setShelf'; nodeId: string; to: 'active' | 'idle' }
  /** Make a repeating task (no id) or change one. Replies with it. */
  | { type: 'saveRepeat'; reqId: string; repeat: RepeatPatch }
  | { type: 'deleteRepeat'; reqId: string; id: string }
  /** Set a timer or alarm. Replies with it. */
  | { type: 'clockAdd'; reqId: string; clock: { kind: 'timer'; len: number; label?: string } | { kind: 'alarm'; at: number; label?: string; daily?: boolean } }
  /** Stop one: cancel it, or quiet it once it rang. A daily alarm that rang waits for tomorrow; stopping it again removes it. */
  | { type: 'clockStop'; reqId: string; id: string; /** Remove it whatever it is. */ remove?: boolean }
  /** Pause a running timer, or carry on with a paused one. */
  | { type: 'clockPause'; reqId: string; id: string }
  /** Ring again in this many minutes. */
  | { type: 'clockSnooze'; reqId: string; id: string; minutes: number }
  /** Places that match a name, for picking where the weather is for. */
  | { type: 'weatherFind'; reqId: string; q: string }
  /** Where the weather is for, or null to turn weather off. */
  | { type: 'weatherSet'; reqId: string; place: WeatherPlace | null }
  /** The weather now (read again if it's old), or null when weather is off. */
  | { type: 'weatherGet'; reqId: string }
  | { type: 'nodeEvents'; reqId: string; ids: string[] }
  /** Run it now; its schedule stays as it is. */
  | { type: 'runRepeat'; reqId: string; id: string }
  /** Link a pull request to a branch (null unlinks), or read it again from GitHub now. */
  | { type: 'linkPr'; reqId: string; branchId: string; /** null unlinks: just `drop`, or all of them. */ url: string | null; drop?: string }
  | { type: 'refreshPr'; reqId: string; branchId: string; url?: string }
  /** Keep reading a pull request after its agent is done (the default), or stop. */
  | { type: 'trackPr'; branchId: string; url: string; on: boolean }
  | { type: 'mapGet'; reqId: string; boardId: string }
  | { type: 'mapBuild'; reqId: string; boardId: string }
  | { type: 'mapAsk'; reqId: string; boardId: string; question: string; replace?: number }
  | { type: 'mapSave'; reqId: string; boardId: string; at: number; name: string | null }
  | { type: 'mapCheck'; reqId: string; boardId: string; at: number; nodeId: string }
  | { type: 'mapZoom'; reqId: string; boardId: string; itemId: string }
  | { type: 'mapForget'; reqId: string; boardId: string; at: number }
  /** Practice: you knew it (or not). Spaces out when you see it next. */
  | { type: 'setComments'; nodeId: string; comments: CardComment[] }
  /** `root`: a follow-up in the side conversation that started with this question. */
  | { type: 'askAside'; reqId: string; nodeId: string; quote: string; question: string; root?: string; attachments?: Attachment[] }
  /** `all`: also remove every follow-up in its conversation. */
  | { type: 'dropAside'; nodeId: string; id: string; all?: boolean }
  | { type: 'asideAnswer'; nodeId: string; id: string; requestId: string; decision: 'allow' | 'always' | 'deny' | 'skip' | 'self'; answers?: Record<string, string>; message?: string }
  | { type: 'termOpen'; reqId: string; boardId: string; branchId?: string; cols: number; rows: number; tag?: string }
  | { type: 'termList'; reqId: string; boardId: string }
  | { type: 'scripts'; reqId: string; boardId: string; branchId?: string }
  /** A setup command the project's lockfile suggests (npm ci), or null. Never run until saved. */
  | { type: 'setupHint'; reqId: string; boardId: string }
  | { type: 'labelThread'; reqId: string; rootId: string }
  | { type: 'termAttach'; reqId: string; id: string }
  | { type: 'termInput'; id: string; data: string }
  /** Run a command in this terminal for a task's Run button: typed in and Enter, and logged as a run. */
  | { type: 'runIn'; reqId: string; id: string; cmd: string; rootId: string; ident?: string }
  | { type: 'runList'; reqId: string }
  /** Run a command in a task's own shell (the phone's Run). Opens the panel on that tab. */
  | { type: 'runTask'; reqId: string; nodeId: string; branchId: string; cmd: string }
  | { type: 'termResize'; id: string; cols: number; rows: number }
  | { type: 'termClose'; id: string }
  /** Forget what was on screen (Clear). */
  | { type: 'termClear'; id: string }
  | { type: 'termSettings'; reqId: string }
  | { type: 'setCompleted'; nodeId: string; completed: boolean; /** What marked it done, in a few words. */ how?: string }
  | { type: 'setDiscarded'; nodeId: string; discarded: boolean }
  | { type: 'setTaskMemo'; nodeId: string; memo: string }
  | { type: 'setTaskGroup'; nodeId: string; group: string | null }
  | { type: 'setStart'; rootId: string; stepId: string | null }
  | { type: 'keep'; reqId: string; nodeId: string; mode: 'commit' | 'folder'; message?: string }
  | { type: 'files'; reqId: string; branchId: string }
  | { type: 'readFile'; reqId: string; branchId: string; path: string }
  | { type: 'mentionFiles'; reqId: string; branchId: string; q?: string };

export type ServerMsg =
  /** What the map builder or a question is reading right now. */
  | { type: 'mapProgress'; boardId: string; text: string }
  /** A running command's newest output (the end of it), or null once it ended. Not saved. */
  | { type: 'liveOut'; nodeId: string; toolId: string; tail: string | null }
  | { type: 'state'; state: State; home: string; build: string; startCommand: string; /** Where your own styles live. */ customCss?: string; /** ~/.forkspace/keybindings.json. */ keybindings?: Record<string, string[] | null> }
  | { type: 'updateProgress'; stage: string; done?: boolean; error?: string }
  /** Pushed when a check finds something new, so every screen knows without asking. */
  | { type: 'updateInfo'; info: UpdateInfo }
  /** The repeating tasks changed. */
  | { type: 'repeats'; list: Repeat[] }
  /** Timers and alarms changed. */
  | { type: 'clocks'; list: Clock[] }
  /** One just rang. */
  | { type: 'ring'; clock: Clock }
  /** The weather was read again, or turned off (null). */
  | { type: 'weather'; now: WeatherNow | null; place: WeatherPlace | null }
  /** Every recent run changed (one started or ended). */
  | { type: 'runs'; list: RunEntry[] }
  /** A task needs you, or a team finished, without one of its steps saying so (a brief to approve, a pull request with a question). */
  | { type: 'notice'; id: string; kind: 'needs' | 'done' }
  /** The paired phone just did something here. */
  | { type: 'phoneDid'; text: string; rootId?: string }
  | { type: 'termData'; id: string; data: string }
  | { type: 'termExit'; id: string; code: number }
  /** Terminals on a board changed (one opened or closed). */
  | { type: 'termList'; boardId: string }
  /** Show this terminal (the phone ran a command in it). */
  | { type: 'termShow'; boardId: string; branchId?: string; id: string }
  | { type: 'board'; board: Board }
  | { type: 'boardDeleted'; id: string }
  | { type: 'branch'; branch: Branch }
  | { type: 'node'; node: CanvasNode }
  /** A working step again: its own fields, how many events it has, and the events that changed.
   * A third number: the event is a sub-agent's, and only its actions from that one on are sent. */
  | { type: 'nodePatch'; node: Omit<TurnNode, 'events'>; n: number; ev: [number, TurnNode['events'][number], number?][] }
  | { type: 'nodesDeleted'; ids: string[] }
  | { type: 'reply'; reqId: string; ok: boolean; error?: string; data?: unknown }
  | { type: 'toast'; level: 'info' | 'error'; text: string }
  /** An agent noted a concept or decision: it's in the journal now. */
  | { type: 'journal'; entry: JournalEntry }
  | { type: 'journalDeleted'; id: string }
  | { type: 'learnMode'; on: boolean }
  | { type: 'carryMode'; on: boolean }
  | { type: 'instructions'; text: string }
  /** ~/.forkspace/custom.css was saved: load it again. */
  | { type: 'customCss'; at: number }
  /** ~/.forkspace/keybindings.json changed (from the ? sheet or by hand). */
  | { type: 'keybindings'; map: Record<string, string[] | null> }
  /** The phone link changed (a phone paired or went online, the relay connected). Ask again with 'phone'. */
  | { type: 'phoneStatus' };

export interface ChangedFile {
  path: string;
  status: 'A' | 'M' | 'D' | 'R' | 'T' | 'U' | 'C';
  add: number;
  del: number;
}

export interface FilesResult {
  root: string;
  files: string[];
  /** Everything this thread changed since it started (committed checkpoints plus work in progress). */
  changed: ChangedFile[];
  truncated: boolean;
  git: boolean;
}

export interface FileResult {
  path: string;
  text: string;
  /** Content when the thread started ('' if the file is new). Absent outside git. */
  base?: string;
  exists: boolean;
  binary?: boolean;
  tooLarge?: boolean;
  size?: number;
}

export interface ImportableSession {
  sessionId: string;
  title: string;
  firstPrompt?: string;
  lastModified: number;
  gitBranch?: string;
  sizeKb?: number;
  imported: boolean;
}

export interface Release {
  version: string;
  /** "2 days ago" */
  when: string;
  notes: string[];
}

export interface UpdateInfo {
  /** 'git' when installed from a git clone; 'app' for the downloaded Mac app (updates from GitHub
   *  releases); otherwise updates go through your package manager. */
  channel: 'git' | 'app' | 'none';
  /** Version that is running right now. */
  version: string;
  commit?: string;
  /** Newer releases than the running one, newest first. */
  releases: Release[];
  /** The folder already holds newer code than what is running (pulled by hand, or an update that did not restart). */
  restartPending: boolean;
  /** Local edits that the update would overwrite. Edits to other files are fine. */
  conflicts: string[];
  dev: boolean;
  checkedAt?: number;
  error?: string;
}

/** One tool agents run (git or gh), as this Mac has it. */
export interface ToolRow {
  name: 'git' | 'gh';
  /** What's installed; missing when it isn't. */
  version?: string;
  /** A newer version Homebrew has, when this copy is Homebrew's. */
  latest?: string;
  /** Forkspace can update it: the copy agents run is Homebrew's. */
  brew: boolean;
  /** Why Forkspace leaves it alone, and the command that fixes that. */
  why?: string;
  command?: string;
}

export interface ToolsRun {
  at: number;
  ok: boolean;
  /** "Updated gh 2.83.2 → 2.108.0", "Already up to date", or what went wrong. */
  note: string;
  /** Done by the daily update, not the button. */
  auto: boolean;
}

/** git and gh here, and keeping them updated. */
export interface ToolsInfo {
  /** false on a cloud server: its image brings them, and updating the server updates them. */
  supported: boolean;
  /** Homebrew was found. */
  brew: boolean;
  tools: ToolRow[];
  auto: boolean;
  last?: ToolsRun;
}

/** What an export file holds, shown before importing it. */
export interface ImportPlan {
  id: string;
  exportedAt: number;
  /** To-dos that aren't on this Mac yet, and journal entries in the file. */
  todos: number;
  journal: number;
  /** Made by an older Forkspace, whose files hold less. */
  older: boolean;
  /** What the export could not take along, in words. */
  leftOut: string[];
  boards: {
    id: string;
    name: string;
    oldCwd: string;
    /** Best guess for the folder on this machine. */
    suggested: string;
    found: boolean;
    /** A board with this id is already here; it will be skipped. */
    already: boolean;
    steps: number;
    notes: number;
    /** Branch code is in the file. */
    code: boolean;
    repeats: number;
    /** The board ran with Full access; it is imported as Ask me. */
    fullAccess: boolean;
  }[];
}

export interface ImportResult {
  name: string;
  ok: boolean;
  note: string;
}

/** A command that ran in a Forkspace terminal: from a Run button (desktop or phone) or typed. */
export interface RunEntry {
  id: string;
  boardId: string;
  /** The task whose shell it ran in, or whose Run button sent it. */
  rootId?: string;
  /** Which desktop Run button sent it (where it sits), so same-text buttons keep their own state. */
  ident?: string;
  cmd: string;
  at: number;
  ended?: number;
  /** stopped: its terminal closed, or Forkspace restarted, before it finished. */
  state: 'running' | 'done' | 'failed' | 'stopped';
  code?: number;
  term?: string;
  /** You typed it yourself rather than pressing Run. */
  typed?: boolean;
}

export interface TerminalInfo {
  id: string;
  boardId: string;
  branchId?: string;
  cwd: string;
  title: string;
  createdAt: number;
  /** Exit code once the shell has ended. */
  exited?: number;
  /** A command has been run here (Enter pressed). Unused terminals get reused for the next card. */
  used?: boolean;
  /** What's running in it right now (e.g. "yarn", "node"), when it's not just the shell waiting. */
  running?: string;
  /** Who opened it for what, e.g. "run:<task id>" for a task's Run shell. */
  tag?: string;
  /** From the shell's own marks (when shell integration is on): a command is running now. */
  busy?: boolean;
  /** How many commands have finished here, and the exit code of the last one. */
  finished?: number;
  lastExit?: number;
  /** The command running now, or the last one that ran. */
  cmd?: string;
}

/** A model you can pick for a board (from your Claude account's list). */
export interface ModelChoice {
  /** What to ask for: an alias ("opus") or a full id ("claude-mythos-5-2"). "default" = your Claude Code setting. */
  value: string;
  name: string;
  description: string;
  /** The exact model an alias stands for right now. */
  resolved?: string;
  /** Effort levels this model accepts (none = it doesn't take one). */
  efforts?: EffortLevel[];
}

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORT_LEVELS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];
