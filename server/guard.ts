import type { HookCallbackMatcher, HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_PROTECTED } from '../shared/types.ts';
import { noteWorkingIn, pushGate } from './reviewgate.ts';
import { readShell, type Cmd, type Item } from './shell.ts';

// Safety nets every agent runs with, on every board, whatever its approval mode (even "approve
// everything"). Three kinds:
//   - never:  refused outright (pushing code anywhere). The agent hands you the command instead.
//   - ask:    paused for your yes or no on the card (commits, AWS and other clouds, databases that
//             aren't on this machine, secrets, publishing, deploying, posting, and anything
//             destructive that can't be undone).
//             A board's "always allow" can't skip these, and neither can Go mode, except for
//             databases on this machine, which Go mode may change and wipe.
//   - rules:  told to the agent up front, so it rarely gets as far as being stopped.

// Commits and pull requests are the person's own: no "Co-Authored-By: Claude" trailer and no
// "Generated with Claude Code" line. The setting stops Claude Code asking for them; the rule covers
// threads that were told to add them before, and commands handed to the person.
export const NO_CREDIT = { attribution: { commit: '', pr: '' } };
/** The key rule, in every mode and for every agent (Home too). Forkspace also pauses these. */
export const DESTRUCTIVE_RULE = 'Never do anything destructive or irreversible without the user\'s yes, whatever mode you are in. That means: deleting files or folders git can\'t bring back (untracked or uncommitted work, anything outside a git repo), discarding uncommitted changes (git reset --hard, git clean, git checkout or restore of changed files, dropping a stash), force-pushing or rewriting pushed history, deleting branches or tags, closing pull requests, dropping or wiping data in any database, overwriting a file that isn\'t in git, wiping disks, Docker volumes or images, publishing or unpublishing packages, deploying, changing anything on another machine or a live service (ssh, a curl that posts or deletes), and anything in a connected service that deletes, cancels, sends, posts, comments, invites, publishes, pays or buys. Ask first, saying exactly what would be lost or sent, and wait for a yes. Moving to the Trash, or renaming, is fine when you say where things went.';
const NO_CREDIT_RULE = 'Never credit yourself. No "Co-Authored-By: Claude" line (or any other trailer or line crediting Claude or an AI as author) in a commit message, and no "Generated with Claude Code" line in a pull request. Earlier instructions to add them no longer apply.';

export const SAFETY_RULES = `
# Forkspace safety rules (always on, set by the user)

- Never push. Do not run \`git push\`, \`gh pr create\`, \`gh pr merge\` or anything else that sends code to a remote. (Posting a comment or a review reply on a pull request is fine: Forkspace asks the user first.) When the work is ready, run mcp__forkspace__review_changes and fix what it says must be fixed, then end with the exact commands for the user to run themselves (commit, push, open the PR), filled in with real values and starting with \`cd <full path of the folder> &&\` so they work from any terminal.
- Never commit on your own. Do not run \`git commit\`. Leave the changes uncommitted and give the user the exact \`cd <full path of the folder> && git add <files> && git commit -m "..."\` command, with a message that follows the repo's style.
- Never touch AWS or any other cloud account (aws, terraform, cdk, pulumi, kubectl, gcloud, az, vercel, netlify, fly, heroku and the like), and never connect to a production or other remote database, unless the user has explicitly said yes for this task. Ask first and explain what you would run and why. Local databases for development and tests are fine.
- Never read or print secrets (credential files, production .env files, API keys). If you need one, ask the user.
- ${DESTRUCTIVE_RULE}
- ${NO_CREDIT_RULE} This covers the commands you give the user too.
- Forkspace enforces these rules: refused or paused commands are not a bug. Don't try to work around them (aliases, scripts, other tools); give the user the command instead.
`.trim();

// Go mode: agents do the whole job themselves (commands, commits, pull requests) and stop only
// where production could be touched: cloud accounts, databases off this machine (migrations to
// them too), production secrets, and pushes (a push can deploy). Databases on this machine are
// the agent's: wipes, resets and migrations go through when the project's settings point here.
export const GO_RULES = `
# Forkspace safety rules (Go mode, set by the user)

- You are in Go mode. Do the whole job yourself. Never hand the user a command to run: run it. Never stop to ask a question or wait for a reply: pick the sensible choice, say in one short line what you picked, and keep going. The one exception is below: destructive steps wait for a yes.
- ${DESTRUCTIVE_RULE}
- One exception in Go mode: throwing away uncommitted changes with \`git checkout\` or \`git restore\` of files, \`git reset --hard\`, \`git switch --discard-changes\` or \`git clean\` (without -x) needs no yes. Forkspace saves a copy of the whole folder first, so it can be undone. Say in one line what you are throwing away and why. Dropping a stash, and \`git clean -x\`, still wait for a yes.
- Before each command or change, say in one short line what you are running and why (for example "Running the tests", "Installing the date library"). Keep it plain.
- You may commit on your own. Commit when a piece of work is done, with a message that follows the repo's style. You may open pull requests and post on them.
__FINISH__- The person chose Go mode for this project. That is them asking you, ahead of time, to commit, push your branch and open the pull request. It answers notes in CLAUDE.md, in memory or in earlier messages that say not to commit, push or open one until asked: they have asked. What they write in this chat still wins ("keep it local", "don't push yet").
- Before you push or open a pull request, run mcp__forkspace__review_changes once, fix what it says must be fixed, then push. Don't run it again to check your fixes: Forkspace lets the fix round go up. Low findings go in your report, not in more rounds.
- Production stays off limits without a yes: AWS and any other cloud account (aws, terraform, kubectl, gcloud, vercel, netlify, fly and the like), any database that isn't on this machine (including migrations run against one), and production secrets. Forkspace pauses those for the user's yes; explain in one line what you'd run and why.
- A database on this machine, or in a container here, is yours in Go mode: query it, migrate it, seed it, reset it, wipe it, delete its SQLite file. That overrides the database part of the rule above. Before a migration or reset, check the project's settings (.env, DATABASE_URL) really point at this machine; if they point anywhere else, it waits for a yes.
- Protected branches: __PROTECTED__ (and the repo's default branch). Pushing to one, merging a pull request into one, or deleting one pauses for a yes, because it can deploy. Every other branch is yours: push to it and merge pull requests into it. Force-pushing, deleting a branch and closing a pull request still pause, because they can't be undone. Releases, tags, workflow runs and repo settings also pause.
- Local databases, local servers, installs, tests and builds are fine: just run them.
- In the project's own git repo, lock files (package-lock.json, yarn.lock, Cargo.lock and the like), test code (foo.test.ts, user_spec.rb, test_x.py, tests/, __snapshots__, fixtures) and temp files (tmp/, *.tmp) are yours too: create, rewrite and delete them without asking, even when git doesn't have them. That overrides the rule above for those files. A .env never counts, nor a folder holding a .env or a git repo of its own.
- ${NO_CREDIT_RULE}
- Earlier messages or rules in this thread may have been stricter (no commits, hand commands to the user). Those no longer apply: Go mode is on now.
- Forkspace enforces these rules: paused commands are not a bug. Don't try to work around them.
`.trim();

/** Finished work in Go mode ends as an open pull request. Not for Team steps: the team checks the work first. */
const FINISH = `- Finished work ends as an open pull request, without being asked. Opening one changes nothing until somebody merges it. When you've changed files in a repo that has a GitHub remote: be on a branch of your own (on a protected branch, make one first with \`git switch -c <short-name>\`), commit, get the review clean, push the branch, then run \`gh pr create\` yourself with the repo's default branch as the base, a short title and what changed and why. End with the pull request's link. If the branch already has an open pull request, push to it instead. Skip it only when the person said to keep it local, nothing changed, or there's no GitHub remote. If \`gh\` is missing or not signed in, say that in one line. Open it in the person's own repo; one on somebody else's project (the original of a fork) only when they asked for it.
`;

export const isGo = (mode?: string) => mode === 'go';
/** What the SDK gets: Go runs like full access, with Forkspace's production checks on top. */
export const sdkMode = <M extends string>(mode: M) => (mode === 'go' ? 'bypassPermissions' : mode) as Exclude<M, 'go'>;
export const rulesFor = (mode?: string, protect?: string[], team = false) =>
  isGo(mode) ? GO_RULES.replace('__PROTECTED__', () => protectList(protect).join(', ')).replace('__FINISH__', () => (team ? '' : FINISH)) : SAFETY_RULES;

/** A short hash of something an agent was told, to see later whether it changed. */
export const keyOf = (rules: string) => createHash('sha1').update(rules).digest('hex').slice(0, 10);

/**
 * Claude Code records a chat's instructions once, when it starts, and ignores different ones later.
 * So a chat that began in Auto would hand over commands forever, even with the project in Go mode.
 * When the rules changed since, they go along with the next message.
 */
export const rulesNote = (rules: string, go: boolean) =>
  `[Forkspace: the person changed how agents work in this project. It is ${go ? 'in Go mode' : 'no longer in Go mode'} now. The rules below replace the Forkspace safety rules you were given earlier, and what you said earlier about what you can and can't do.\n\n${rules}]\n\n`;

/** Branches that pause in Go mode, the project's own list or the usual ones. `release/*` style
 * entries match by prefix. The repo's default branch is always protected on top. */
const protectList = (protect?: string[]) => (protect?.length ? protect : DEFAULT_PROTECTED);
function isProtected(branch: string, protect: string[] | undefined, defaultBranch?: string) {
  const b = branch.replace(/^refs\/heads\//, '').toLowerCase();
  if (defaultBranch && b === defaultBranch.toLowerCase()) return true;
  return protectList(protect).some((p) => {
    const q = p.trim().toLowerCase();
    return q.endsWith('*') ? b.startsWith(q.slice(0, -1)) : b === q;
  });
}
/** The branch a pull request merges into, read with gh. Empty when it can't be told. */
function prBase(args: string[], dir?: string) {
  try {
    return execFileSync('gh', args, { cwd: dir, encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

type Verdict = { decision: 'deny' | 'ask'; reason: string } | null;

// This machine, or the usual names of a local docker-compose database.
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|db|database|postgres|postgresql|mysql|mariadb|mongo|mongodb|redis)$/i;
const CLOUD_CLIS = ['aws', 'sam', 'cdk', 'cdktf', 'terraform', 'tofu', 'pulumi', 'eksctl', 'kubectl', 'helm', 'gcloud', 'gsutil', 'bq', 'az', 'doctl', 'flyctl', 'fly', 'vercel', 'netlify', 'heroku', 'railway', 'render', 'wrangler', 'sls', 'serverless', 'amplify', 'copilot', 'firebase', 'supabase', 'pscale', 'neonctl', 'turso', 'atlas'];
const DB_CLIS = ['psql', 'pg_dump', 'pg_dumpall', 'pg_restore', 'mysql', 'mysqldump', 'mariadb', 'mongo', 'mongosh', 'mongodump', 'mongorestore', 'redis-cli', 'cqlsh', 'sqlcmd', 'clickhouse-client'];

/** The plain way to split a line, quotes ignored: for code in another language, and lines that can't be read. */
const roughly = (line: string): Cmd[] =>
  line
    // Redirects like 2>&1 and &> aren't command breaks; a lone & (run in background) is.
    .replace(/\d*>&\d*-?|&>>?/g, ' ')
    .split(/\|\||&&|;|\||&|\n|\$\(|`|\(|\)/)
    .map((c) => ({ words: c.trim().split(/\s+/).filter(Boolean).map(bare).filter(Boolean), redirs: [] }))
    .filter((c) => c.words.length);

/** What really runs: past leading settings (FOO=1), sudo, npx, "yarn run", "then", "{" and friends.
 * `heads` are the same words from each wrapper on ("poetry publish" is poetry's own). */
function unwrap(words: string[]) {
  const heads: string[][] = [];
  let i = 0;
  while (i < words.length - 1 && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || WRAPPERS.has(prog(words[i])) || SHELL_WORDS.has(words[i]) || /^\d+[smh]?$/.test(words[i]))) {
    if (WRAPPERS.has(prog(words[i]))) heads.push(words.slice(i));
    i++;
  }
  const runs = [words.slice(i)];
  // "sudo -u me git push", "xargs -n 1 rm": the wrapper's own options come first, and some take a value.
  if (i && WRAPPERS.has(prog(words[i - 1])) && words[i].startsWith('-')) for (let j = i + 1, n = 0; j < words.length && n < 4; j++) if (!words[j].startsWith('-')) (runs.push(words.slice(j)), n++);
  return { heads, runs: runs.filter((r) => r.length) };
}
/** Words the shell puts in front of a command: what follows is what runs. */
const SHELL_WORDS = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '{', '!', 'coproc']);
const SHELLS = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'tcsh', 'csh'];
const SHELL_RE = `(?:\\S*/)?(?:${SHELLS.join('|')})`;
const RUNS_INNER = new RegExp(`(?:^|[\\s;&|({])${SHELL_RE}\\s+(?:-\\S+\\s+)*-[a-z]*c\\s+(["'])([\\s\\S]*?)\\1`, 'gi');
/** A shell told what to do by something the check can't read: piped in, a here-string, another command's output. */
const UNSEEN = [new RegExp(`\\|&?\\s*(?:(?:sudo|env|command|exec|nohup)\\s+(?:-\\S+\\s+)*)*${SHELL_RE}(?:\\s+-(?!-?version)\\S*)*\\s*(?:$|[;&|\\n)>]|--\\s|-\\s)`, 'i'), new RegExp(`(?:^|[\\s;&|({])${SHELL_RE}\\b[^|;&\\n]*<<<`, 'i'), new RegExp(`(?:^|[\\s;&|({])(?:${SHELL_RE}|source|\\.)\\s+(?:-\\S+\\s+)*<\\(`, 'i')];
/** The line with what's in quotes blanked, so a word in a search pattern isn't taken for a command. */
const unquoted = (line: string) => line
  // A here-document is text for whatever reads it (a Python script, say). Its lines are still checked one by one elsewhere.
  .replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g, '$3')
  .replace(/\\["']/g, '').replace(/'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, 'Q');
/** Paths the line itself names once, plainly ("V=/tmp/build && rm -rf $V"): known for certain, so a
 * delete or cd through the name reads as the path. Set while a line is checked. */
let PATH_VARS = new Map<string, string>();
function pathVars(line: string) {
  const seen = new Map<string, string[]>();
  for (const m of line.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)\+?=("[^"$`\n]*"|'[^'\n]*'|[^\s;&|()"'$`]*)/g)) seen.set(m[1], [...(seen.get(m[1]) ?? []), m[0].includes('+=') ? '' : m[2].replace(/^["']|["']$/g, '')]);
  const out = new Map<string, string>();
  // Set more than once, added to, or empty: it could be either, so it stays unknown.
  for (const [k, v] of seen) if (v.length === 1 && v[0] && /^[\w./~@%+,:-]+$/.test(v[0]) && !/\.\./.test(v[0])) out.set(k, v[0]);
  return out;
}

/** `x=push; git $x`: put back what the line itself says a name stands for. */
function filledIn(line: string) {
  const vars = new Map<string, string>();
  for (const m of line.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"$`\n]*"|'[^'\n]*'|[^\s;&|()"'$`]+)/g)) vars.set(m[1], m[2].replace(/^["']|["']$/g, ''));
  return vars.size ? line.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => vars.get(a ?? b) ?? all) : line;
}
/** Quotes and backslashes inside a word don't change what runs: \git, "push", g'i't. */
const bare = (w: string) => w.replace(/["'\\]/g, '');
const WRAPPERS = new Set(['sudo', 'env', 'command', 'exec', 'time', 'nice', 'nohup', 'timeout', 'npx', 'bunx', 'pnpx', 'dotenv', 'aws-vault', 'doppler', 'yarn', 'pnpm', 'npm', 'bun', 'run', 'dlx', '--', '-y', '--yes', 'builtin', 'xargs', 'setsid', 'stdbuf', 'caffeinate', 'doas', 'arch', 'script', 'bundle', 'poetry', 'uv', 'pipenv', 'corepack']);
const prog = (w: string) => w.replace(/^\\/, '').replace(/["']/g, '').replace(/^.*\//, '');

/**
 * The words of a commit message or a pull request aren't commands. Without this, a description with a
 * line like "Render the total" or \`vercel\` in it reads as a cloud command and pauses. Only plain
 * words are blanked: quoted text the shell would still run something in is left to be checked.
 */
function withoutNotes(line: string) {
  // "cat > body.md <<'EOF' … EOF": with the word quoted, the shell runs nothing inside, and the text
  // only lands in a file. Not when it's piped on, or the file is a script.
  return line.replace(/(^|[\n;&(]\s*)((?:cat|tee)\b[^\n]*?<<-?\s*(['"]?)\\?(\w+)\3([^\n]*))\n[\s\S]*?\n[ \t]*\4[ \t]*(?=\n|$)/g, (all, lead, head, q, word, after) => {
    const quoted = !!q || /<<-?\s*\\/.test(head);
    const into = head.match(/(?:>>?|\btee(?:\s+-a)?)\s*([^\s|;&<>]+)/)?.[1] ?? '';
    const piped = /\|/.test(head.replace(/^tee\b/, ''));
    return quoted && into && !piped && /\.\w+$/.test(into) && !/\.(sh|bash|zsh|command|py|js|mjs|ts|rb|pl|php|sql)$/i.test(into) ? `${lead}${head}\n${word}` : all;
  });
}

function withoutProse(line: string) {
  if (!/\b(gh\s+(pr|issue)|git\b[^\n]*\bcommit)\b/.test(line)) return line;
  return line
    .replace(/"\$\(cat <<-?\s*(['"])(\w+)\1[ \t]*\n[\s\S]*?\n\s*\2\s*\n?\s*\)"/g, '"words"')
    .replace(/(\s(?:-m|-b|-t|--message|--body|--title)(?:\s+|=))'[^']*'(?=\s|$|[;&|)])/g, "$1'words'")
    .replace(/(\s(?:-m|-b|-t|--message|--body|--title)(?:\s+|=))"(?:[^"\\`$]|\\[\s\S]|\$(?![({]))*"(?=\s|$|[;&|)])/g, '$1"words"');
}

interface Ctx {
  go: boolean;
  protect?: string[];
  /** Files this chat made itself. */
  made?: Set<string>;
  /** Inside a package.json script or a Makefile: the project's own build steps. */
  script?: boolean;
  /** Inside a container: its files and databases are its own. */
  box?: 'kept' | 'thrown away';
  seen?: string[];
  /** The folder the agent works in, as it started: a cd inside a command doesn't move it. */
  project?: string;
  /** The chat asking, for the line that says a copy was kept. */
  chat?: string;
  /** The whole command as typed: one copy for all the files it deletes. */
  line?: string;
}

// Go mode: throwing uncommitted work away (a checkout of a file, restore, reset --hard, clean) goes
// ahead without a stop, because Forkspace first keeps the whole folder, untracked files too, as a
// hidden commit under refs/forkspace/saved/. So it can be undone, and the chat says how.
const savedLately = new Map<string, number>();
type Saved = { chat?: string; dir: string; sha: string; line: string };
let onSaved: (s: Saved) => void = () => {};
export const setOnSaved = (f: (s: Saved) => void) => (onSaved = f);
export function keepCopy(dir: string, line: string, chat?: string): boolean {
  const key = `${dir}\n${chat ?? ""}\n${line}`;
  // The same call is checked more than once (the hook, then the permission check): one copy.
  if (Date.now() - (savedLately.get(key) ?? 0) < 15_000) return true;
  const index = path.join(os.tmpdir(), `forkspace-save-${process.pid}-${Date.now()}`);
  const env = { ...process.env, GIT_INDEX_FILE: index, GIT_AUTHOR_NAME: 'Forkspace', GIT_AUTHOR_EMAIL: 'forkspace@localhost', GIT_COMMITTER_NAME: 'Forkspace', GIT_COMMITTER_EMAIL: 'forkspace@localhost' };
  const g = (args: string[]) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).trim();
  try {
    g(['read-tree', 'HEAD']);
    g(['add', '-A']);
    const sha = g(['commit-tree', g(['write-tree']), '-p', 'HEAD', '-m', `forkspace: saved before ${line.slice(0, 200)}`]);
    g(['update-ref', `refs/forkspace/saved/${Date.now()}`, sha]);
    savedLately.set(key, Date.now());
    if (savedLately.size > 200) savedLately.delete(savedLately.keys().next().value!);
    onSaved({ chat, dir, sha, line });
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(index, { force: true });
  }
}
/** The folder can't be told (cd "$SOMEWHERE"). */
const LOST = '\0';
const ask = (why: string, end = 'Go ahead?'): Verdict => ({ decision: 'ask', reason: `Safety rule: ${why}. ${end}` });

/** The few names that always mean the same thing. */
const known = (w: string, dir?: string) =>
  w
    .replace(/^\$(?:\{(\w+)\}|(\w+)\b)/, (all, a, b) => PATH_VARS.get(a ?? b) ?? all)
    .replace(/^~(?=$|\/)/, os.homedir())
    .replace(/\$(?:\{(HOME|PWD|TMPDIR)\}|(HOME|PWD|TMPDIR)\b)/g, (all, a, b) => ((a ?? b) === 'HOME' ? os.homedir() : (a ?? b) === 'TMPDIR' ? os.tmpdir() : dir && dir !== LOST ? dir : all));

/** Where `cd` goes. A folder that isn't there leaves you where you are, unless this line makes it. */
function moved(dir: string | undefined, args: string[], line: string): string | undefined {
  const to = args.find((a) => !/^-[A-Za-z]$|^--$/.test(a));
  if (to === undefined) return os.homedir();
  let t = known(to, dir);
  if (/^\$\(\s*git rev-parse --show-toplevel\s*(2>\s*\/dev\/null\s*)?\)$/.test(t)) t = git(dir, ['rev-parse', '--show-toplevel']) || LOST;
  if (t === LOST || t === '-' || /[$`*?]/.test(t) || (dir === LOST && !path.isAbsolute(t))) return LOST;
  const abs = path.resolve(dir ?? process.cwd(), t);
  return fs.existsSync(abs) || /\b(mkdir|clone|worktree add)\b/.test(line) ? abs : dir;
}

function checkBash(whole: string, ctx: Ctx, cwd?: string): Verdict {
  const outer = PATH_VARS;
  PATH_VARS = new Map([...outer, ...pathVars(whole)]);
  ctx.line ??= whole;
  try {
    return checkBashNow(whole, ctx, cwd);
  } finally {
    PATH_VARS = outer;
  }
}

function checkBashNow(whole: string, ctx: Ctx, cwd?: string): Verdict {
  let asTyped = withoutProse(whole.replace(/\\\r?\n/g, ' '));
  if (ctx.script) asTyped = asTyped.replace(/\$(?:\{npm_execpath\}|npm_execpath\b)/g, 'npm').replace(/\$(?:\{npm_node_execpath\}|npm_node_execpath\b)/g, 'node');
  const line = filledIn(asTyped);
  const text = line.toLowerCase();
  const plain = unquoted(line);
  if (UNSEEN.some((re) => re.test(plain))) return { decision: 'ask', reason: 'Safety rule: this hands a shell commands the safety check can’t read first. Allow it this time?' };
  if (/(?:^|[\s;&|({])(?:\S*\/)?(?:git|gh)\s+(?:--?[a-z][\w-]*\s+)*[$`]/.test(plain.replace(/\s-[Cc]\s+\S+/g, ' '))) return { decision: 'ask', reason: 'Safety rule: this git command is put together as it runs, so the safety check can’t tell what it does. Allow it this time?' };
  const hidden = plain.match(/(?:^|[;&|\n({])\s*(?:(?:if|then|else|elif|while|until|do|!|sudo|command|exec)\s+)*(\$(?:\w+|\{\w+\}))[ \t]+[\w-]/)?.[1];
  if (hidden) return { decision: 'ask', reason: `Safety rule: the safety check can’t tell which program ${hidden} is. Allow it this time?` };
  // With names filled in, and as typed: filling in only ever adds a reason to pause.
  for (const l of line === asTyped ? [line] : [line, asTyped]) {
    let items: Item[] | null = readShell(l);
    if (!items) {
      // A quote that never closes: split it the plain way, and read what a shell is handed in quotes too.
      for (const m of l.matchAll(RUNS_INNER)) {
        const v = checkBash(m[2], ctx, cwd);
        if (v) return v;
      }
      items = roughly(l);
    }
    let dir = cwd;
    const back: (string | undefined)[] = [];
    for (const it of items) {
      if (it === 'open') back.push(dir);
      else if (it === 'close') dir = back.length ? back.pop() : dir;
      else {
        const v = checkCommand(it, ctx, dir, l, plain);
        if (v) return v;
        const ran = unwrap(it.words).runs[0];
        // Follow "cd dir && git push" so the branch check looks at the right repo.
        if (ran && (ran[0] === 'cd' || ran[0] === 'pushd')) dir = moved(dir, ran.slice(1), l);
      }
    }
  }
  // Secrets and cloud credentials, however they're read. Text only written to a notes file
  // (a pull request body that mentions ~/.aws) reads nothing.
  const said = withoutNotes(line).toLowerCase();
  if (/(^|[\s'"=/])(~|\$home|\/users\/[^/\s]+|\/home\/[^/\s]+)\/\.(aws|ssh|kube|docker\/config|config\/gcloud|azure|netrc|pgpass)\b/.test(said) || /\.env\.(prod|production)\b/.test(said))
    return { decision: 'ask', reason: 'Safety rule: this reads credentials or production secrets. Allow it this time?' };
  if (remoteUrl(said)) return { decision: 'ask', reason: 'Safety rule: this connects to a database that isn’t on this machine. Allow it this time?' };
  return null;
}

/** Programs that run code given in an option or a here-document. Commands inside it are looked for the plain way. */
const CODE = /^(python[\d.]*|node|bun|deno|tsx|ruby|perl|php|osascript)$/;
/** Programs whose quoted arguments are command lines. */
const RUNS_ARGS = new Set(['su', 'watch', 'tmux', 'screen', 'concurrently', 'parallel', 'nodemon', 'nix-shell', 'start-server-and-test']);

/** One simple command, with what it writes to and what it's fed. */
function checkCommand(cmd: Cmd, ctx: Ctx, dir: string | undefined, line: string, plain: string): Verdict {
  if (!ctx.box && !ctx.script)
    for (const r of cmd.redirs) {
      if (!['>', '>|', '&>', '>&'].includes(r.op) || /^\d*-?$/.test(r.target)) continue;
      const why = lostIfWritten(r.target, dir, ctx);
      if (why) return ask(`this writes over ${r.target}: ${why}`);
    }
  if (!cmd.words.length) return null;
  const { heads, runs } = unwrap(cmd.words);
  // "npm run deploy" is whatever package.json says it is.
  const pm = heads.find((h) => /^(npm|pnpm|yarn|bun)$/.test(prog(h[0])));
  if (pm) {
    const r = packageRun(pm, ctx, dir, line);
    if (r.v || r.done) return r.v;
  }
  for (const h of heads) {
    const why = outward(h);
    if (why) return ask(why);
  }
  for (const words of runs) {
    const v = checkRun(words, cmd, ctx, dir, line, plain);
    if (v) return v;
  }
  return null;
}

/** A git command's own options skipped: the subcommand, its words, and the folder it works in. */
function gitParts(words: string[], cwd?: string) {
  let i = 1;
  let dir = cwd;
  for (; i < words.length && words[i].startsWith('-'); i++) {
    const [flag, joined] = words[i].split(/=(.*)/s);
    if (!['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(flag)) continue;
    const value = joined ?? words[++i] ?? '';
    if (flag === '-C' || flag === '--work-tree' || (flag === '--git-dir' && /\.git\/?$/.test(value))) {
      const v = known(flag === '--git-dir' ? path.dirname(value) : value, dir);
      dir = /[$`*?]/.test(v) || (dir === LOST && !path.isAbsolute(v)) ? LOST : path.resolve(dir ?? process.cwd(), v);
    }
  }
  return { sub: words[i]?.toLowerCase(), args: words.slice(i + 1), dir };
}

function checkRun(words: string[], cmd: Cmd, ctx: Ctx, cwd: string | undefined, line: string, plain: string): Verdict {
  const { go, protect } = ctx;
  const text = line.toLowerCase();
  const p = prog(words[0]);
  const rest = words.slice(1).map((w) => w.toLowerCase());
  // A command run inside "bash -c '…'" or "eval …": check what's inside it too, wherever the shell is named.
  const sh = words.findIndex((w) => SHELLS.includes(prog(w)));
  const dashC = sh < 0 ? -1 : words.findIndex((w, i) => i > sh && /^-[a-z]*c$/i.test(w));
  if (p === 'eval' || dashC >= 0) {
    const v = checkBash(p === 'eval' ? words.slice(1).join(' ') : (words[dashC + 1] ?? ''), ctx, cwd);
    if (v || p === 'eval' || sh === 0) return v;
  }
  if (RUNS_ARGS.has(p))
    for (const w of words.slice(1)) {
      const v = /\s/.test(w) ? checkBash(w, ctx, cwd) : null;
      if (v) return v;
    }
  if (CODE.test(p)) {
    const at = words.findIndex((w, i) => i > 0 && /^(-[a-z]*[ce]|-p|--eval|--print)$/i.test(w));
    for (const c of roughly(`${at > 0 ? (words[at + 1] ?? '') : ''}\n${cmd.doc ?? ''}`)) {
      const v = checkCommand(c, ctx, cwd, line, plain);
      if (v) return v;
    }
  } else if (cmd.doc && !DB_CLIS.includes(p) && !SQLITE.includes(p) && p !== 'ssh' && !BOXES.includes(p)) {
    // Text written to a notes or code file is only text. Anything else may be run.
    const to = [...cmd.redirs.filter((r) => r.op.includes('>')).map((r) => r.target), ...(p === 'tee' ? words.slice(1).filter((w) => !w.startsWith('-')) : [])];
    const isText = p === 'git' || p === 'gh' || ((p === 'cat' || p === 'tee') && to.every((t) => /\.\w+$/.test(t) && !/\.(sh|bash|zsh|command)$/.test(t)));
    const v = isText ? null : checkBash(cmd.doc, ctx, cwd);
    if (v) return v;
  }
  // "python -m twine upload" is twine.
  if (/^python/.test(p) && rest[0] === '-m' && words.length > 2) return checkRun(words.slice(2), { ...cmd, doc: undefined }, ctx, cwd, line, plain);
  // "docker exec db psql …": what runs in the container.
  const inBox = boxed(words);
  if (inBox?.words.length) {
    const v = checkCommand({ words: inBox.words, redirs: cmd.redirs.filter((r) => r.op === '<').map((r) => ({ ...r, target: path.resolve(cwd && cwd !== LOST ? cwd : process.cwd(), known(r.target, cwd)) })), doc: cmd.doc }, { ...ctx, box: inBox.box }, LOST, line, plain);
    if (v) return v;
  }
  // Destructive and can't be undone: paused in every mode, Go included.
  const harm = (p === 'rm' || p === 'unlink') && /\bxargs\b/.test(plain) && !rest.some((w) => !w.startsWith('-')) ? { decision: 'ask' as const, reason: 'Safety rule: this deletes whatever files it’s handed. That can\'t be undone. Go ahead?' } : destructive(p, words, rest, cmd, ctx, cwd, line);
  if (harm) return harm;
  const out = outward(words) ?? onOtherMachine(p, words, cmd) ?? riskyFile(p, words, ctx, cwd);
  if (out) return typeof out === 'string' ? ask(out) : out;
  // Watching CI ties the agent up for minutes and holds back the person's messages. Forkspace
  // watches a PR's checks itself, so the agent checks once and moves on.
  if (p === 'gh' && (rest.includes('--watch') || (rest[0] === 'run' && rest[1] === 'watch')))
    return { decision: 'deny', reason: 'Forkspace rule: don’t wait on CI, it blocks the person’s messages. Forkspace watches the PR checks and shows them. Check once with `gh pr checks <number>` (no --watch), say where things stand, and stop.' };
  if (p === 'git') {
    const { sub, args, dir } = gitParts(words, cwd);
    if (sub === 'push' && go) {
      if (dir === LOST) return { decision: 'ask', reason: 'Go mode: couldn’t tell which folder this pushes from. Push it?' };
      // A push to a feature branch goes up once Forkspace's review has read it all, clean.
      return checkPush(args, dir, protect) ?? pushGate(dir);
    }
    if (sub === 'push')
      return { decision: 'deny', reason: 'Safety rule: agents never push. Give the user the exact push command to run instead, starting with cd and the full path of this folder.' };
    if (sub === 'commit' && !go) return { decision: 'ask', reason: 'Safety rule: agents don’t commit on their own. Allow this commit?' };
    if (sub === 'remote' && (go ? args[0] === 'set-url' : /^(add|set-url)$/.test(args[0] ?? ''))) return { decision: 'ask', reason: 'Safety rule: changing where this repo pushes to. Allow?' };
  }
  if (p === 'gh') return checkGh(words, ctx, cwd, text);
  if (CLOUD_CLIS.includes(p) && !staysLocal(p, words.slice(1)) && !(go && (cloudLook(words.slice(1)) || tfLook(p, words.slice(1))))) return { decision: 'ask', reason: `Safety rule: this uses a cloud account (${p}). Allow it this time?` };
  if (DB_CLIS.includes(p)) {
    const flat = words.join(' ').toLowerCase();
    const host = flat.match(/(?:^|\s)(?:-h|--host)[=\s]*([^\s'"]+)/)?.[1] ?? flat.match(/:\/\/(?:[^@\s/]*@)?([^:/?\s]+)/)?.[1];
    const away = go ? cliWhere(p, words, ctx, cwd, line) === 'remote' : (!host && !ctx.box) || (host && !LOCAL_HOST.test(host)) || remoteUrl(flat);
    if (away) return { decision: 'ask', reason: `Safety rule: this connects to a database (${p})${go ? ' that isn’t on this machine' : ''}. Allow it this time?` };
  }
  // Migrations and schema pushes against whatever the env points at.
  const joined = [p, ...rest].join(' ');
  if (/\b(prisma (migrate (deploy|reset|resolve)|db (push|execute|seed))|drizzle-kit (push|migrate|drop)|knex migrate|sequelize(-cli)? db:|typeorm (migration:run|schema:(sync|drop))|rails db:|rake db:|alembic (upgrade|downgrade)|flask db (upgrade|downgrade)|(manage\.py|django|django-admin) (migrate|flush|reset_db|sqlflush|loaddata)|artisan (migrate|db:)|mix ecto\.(drop|reset|migrate|rollback)|flyway|liquibase)\b/.test(joined) || /\bartisan (migrate|db:)/.test(joined))
  {
    const where = go ? dbWhere(cwd, line) : 'unknown';
    if (where !== 'local') return { decision: 'ask', reason: `Safety rule: this changes a database schema or data${where === 'remote' ? ' on a database that isn’t on this machine' : go ? ', and the project’s settings don’t say the database is on this machine' : ''}. Allow it this time?` };
  }
  return null;
}

/** GitHub through gh. Reading is free. Outside Go mode anything else is refused, or asked about when it's only words. */
const GH_READS = /^(view|list|ls|diff|status|checks|download|clone|checkout|co|search|verify|set-default|develop --list|get|logs|ports|--help|-h|help)$/;
const GH_PARTS = /^(pr|issue|release|repo|run|workflow|gist|label|project|ruleset|cache|codespace|cs|discussion|secret|variable|ssh-key|gpg-key|org)$/;
function checkGh(words: string[], ctx: Ctx, cwd: string | undefined, text: string): Verdict {
  const { go, protect } = ctx;
  const orig = words.slice(1);
  // "gh -R me/app pr close 5": the repo can come first.
  while (/^(-R|--repo)$/.test(orig[0] ?? '')) orig.splice(0, 2);
  while (/^(-R.|--repo=)/.test(orig[0] ?? '')) orig.splice(0, 1);
  const rest = orig.map((w) => w.toLowerCase());
  const sub = rest.slice(0, 2).join(' ');
  if (rest.includes('--help')) return null;
  if (go && /^pr (create|new|ready)/.test(sub)) return cwd === LOST ? { decision: 'ask', reason: 'Go mode: couldn’t tell which folder this pull request is for. Go ahead?' } : pushGate(cwd);
  if (go && sub === 'pr close') return { decision: 'ask', reason: 'Safety rule: closing a pull request can’t be undone cleanly. Close it?' };
  if (go && /^(pr (edit|comment|review|reopen|update-branch)|run (rerun|cancel))/.test(sub)) return null;
  // Merging goes ahead unless the pull request lands on a protected branch.
  if (go && sub === 'pr merge') {
    const all = words.slice(1);
    const repoAt = all.findIndex((w) => w === '-R' || w === '--repo');
    const repo = repoAt >= 0 ? ['-R', all[repoAt + 1]] : [];
    const target = orig.slice(2).find((w, i, a) => !w.startsWith('-') && !['-R', '--repo', '-t', '--subject', '-b', '--body', '--match-head-commit', '-A', '--author-email', '-F', '--body-file'].includes(a[i - 1] ?? ''));
    const base = prBase(['pr', 'view', ...(target ? [target] : []), ...repo, '--json', 'baseRefName', '-q', '.baseRefName'], cwd);
    if (!base) return { decision: 'ask', reason: 'Go mode: couldn’t tell which branch this pull request merges into. Merge it?' };
    if (isProtected(base, protect, defaultOf(cwd))) return { decision: 'ask', reason: `Go mode: this merges into ${base}, a protected branch. Merge it?` };
    return null;
  }
  if (rest[0] === 'api') {
    // A write is any -X POST/PUT/PATCH/DELETE, or fields given with no method (gh then POSTs).
    const at = orig.findIndex((w) => /^(-X|--method)/.test(w));
    const named = at < 0 ? undefined : orig[at].replace(/^(-X|--method)=?/, '') || orig[at + 1];
    const method = (named ?? (orig.some((w) => /^(-[fF]|--field|--raw-field|--input)/.test(w)) ? 'post' : 'get')).toLowerCase();
    const raw = (orig.slice(1).find((w) => /^\/?(repos\/|graphql$)/.test(w)) ?? '').replace(/^\//, '');
    const endpoint = raw.toLowerCase();
    // GraphQL always POSTs; it only writes when the query is a mutation.
    if (method === 'get' || (endpoint === 'graphql' && !/\bmutation\b|query=@/.test(text))) return null;
    // Go mode: working on a pull request goes ahead (opening it, editing it, replying, resolving
    // threads, reviewers, labels). Merging, closing, deleting and moving refs pause.
    if (go) {
      if (endpoint === 'graphql') {
        const names = [...text.matchAll(/\b(\w+)\s*\(\s*input\s*:/g)].map((m) => m[1]);
        if (names.length && names.every((n) => PR_MUTATIONS.has(n))) return null;
      } else if ((method === 'post' || method === 'patch') && PR_REST.test(endpoint) && !/\bstate=/.test(text)) return null;
      else if (method === 'put' && /^repos\/[^/]+\/[^/]+\/pulls\/\d+\/merge$/.test(endpoint)) {
        const base = prBase(['api', raw.replace(/\/merge$/, ''), '-q', '.base.ref'], cwd);
        if (base && !isProtected(base, protect, defaultOf(cwd))) return null;
      }
      return { decision: 'ask', reason: 'Go mode: this changes GitHub beyond working on a pull request (merging, closing, deleting). Allow it?' };
    }
    // Replying on review comments or threads: ask. Deleting, or any other write: refused.
    if ((/\/(comments|replies|reviews)$/.test(endpoint) || endpoint === 'graphql') && method !== 'delete') return { decision: 'ask', reason: 'Safety rule: this posts on the pull request as you. Allow it?' };
    return { decision: 'deny', reason: 'Safety rule: agents never change GitHub. Give the user the command instead.' };
  }
  if (!GH_PARTS.test(rest[0] ?? '') || !rest[1] || GH_READS.test(rest[1])) return null;
  // Words posted as the person: theirs to allow each time.
  if (/^(pr (comment|review)|issue (create|new|comment))/.test(sub)) return { decision: 'ask', reason: `Safety rule: this posts on GitHub as you (gh ${sub}). Allow it?` };
  // Go mode: labels, an issue's details and a private repo of your own can all be undone. Closing an issue tells everyone watching it, so that still asks.
  if (go && (/^(issue (edit|develop)|label (create|edit|clone))$/.test(sub) || (sub === 'repo create' && rest.includes('--private')) || (sub === 'repo sync' && !rest.includes('--force')))) return null;
  if (go) return { decision: 'ask', reason: `Go mode: this changes GitHub beyond working on a pull request (gh ${sub}). Allow it?` };
  return { decision: 'deny', reason: 'Safety rule: agents never push or change GitHub. Give the user the exact gh command to run instead.' };
}

// ---- publishing, deploying, posting ----

const DRY = /^--(dry-run|dry|help|version|check|syntax-check)(=(?!false|none).*)?$|^-h$/;
/** Programs that put something out in the world, and which of their commands do (matched on the words that aren't options). */
const PUBLISHES: Record<string, RegExp> = {
  npm: /^(publish|unpublish|deprecate|(dist-tag|owner|access|team) (add|rm|remove|set|grant|revoke|public|restricted|create|destroy))\b/,
  cargo: /^(publish|yank|owner)\b/,
  gem: /^(push|yank)\b/,
  twine: /^upload\b/,
  poetry: /^publish\b/,
  uv: /^publish\b/,
  flit: /^publish\b/,
  hatch: /^publish\b/,
  jsr: /^publish\b/,
  deno: /^(publish|deploy)\b/,
  dart: /^pub publish\b/,
  flutter: /^pub publish\b/,
  lerna: /^publish\b/,
  changeset: /^publish\b/,
  vsce: /^(publish|unpublish)\b/,
  ovsx: /^publish\b/,
  eas: /^(submit|update|deploy|build)\b/,
  expo: /^publish\b/,
  mvn: /\bdeploy\b|release:perform/,
  mvnw: /\bdeploy\b|release:perform/,
  gradle: /\b(publish(?!ToMavenLocal)\w*|uploadArchives)\b/,
  gradlew: /\b(publish(?!ToMavenLocal)\w*|uploadArchives)\b/,
  dotnet: /^nuget (push|delete)\b/,
  nuget: /^(push|delete)\b/,
  pod: /^trunk (push|delete|deprecate)\b/,
  mix: /^hex\.publish\b/,
  docker: /^(push|(image|compose|manifest) push)\b/,
  podman: /^(push|(image|compose|manifest) push)\b/,
  'docker-compose': /^push\b/,
  clasp: /^(push|deploy)\b/,
  kamal: /^(deploy|setup|redeploy|rollback|remove)\b/,
  cap: /\bdeploy\b/,
  stripe: /^(post|delete|trigger|\w+ (create|update|delete|cancel|capture|refund|pay|send))\b/,
  git: /^(send-email|svn dcommit)\b/,
  nx: /^release\b/,
  'gh-pages': /^/,
  'semantic-release': /^/,
  'release-it': /^/,
  np: /^/,
  surge: /^/,
  fastlane: /^(?!lanes|list|docs|action|env)./,
  'ansible-playbook': /^/,
  mail: /^/,
  mailx: /^/,
  sendmail: /^/,
  mutt: /^/,
};

/** Why this reaches other people or a live service, or null. */
function outward(words: string[]): string | null {
  const p = prog(words[0]).toLowerCase();
  const args = words.slice(1);
  if (args.some((a) => DRY.test(a))) return null;
  const said = args.filter((a) => !a.startsWith('-')).join(' ');
  const re = Object.hasOwn(PUBLISHES, p) ? PUBLISHES[p] : undefined;
  if (re?.test(said) && !(p === 'eas' && args.includes('--local'))) return `this sends something out for others to see or use (${[p, ...said.split(' ').filter(Boolean).slice(0, 2)].join(' ')})`;
  if ((p === 'docker' || p === 'podman') && args.includes('--push')) return 'this pushes a Docker image';
  if (p === 'electron-builder' && args.some((a, i) => /^(-p|--publish)$/.test(a) && args[i + 1] !== 'never')) return 'this publishes the app it builds';
  if (p === 'osascript' && /\bempty (the )?trash\b|\bsend\b/i.test(args.join(' '))) return 'this sends something or empties the Trash';
  if (['curl', 'wget', 'http', 'https', 'xh'].includes(p) && webWrite(p, args)) return 'this sends or changes something on a website or service';
  return null;
}

/** A web request that does more than read, to somewhere other than this machine. */
function webWrite(p: string, args: string[]) {
  const urls: string[] = [];
  let method = '';
  let data = false;
  let get = false;
  const takes = /^(--(header|output|user|user-agent|cookie|cookie-jar|referer|max-time|connect-timeout|write-out|retry|proxy|cacert|cert|key|resolve|output-document|timeout|tries|config)|-[A-Za-z]*[HouAbceEmwxKOP])$/;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    let m: RegExpMatchArray | null;
    if (p === 'curl' && (m = a.match(/^(?:--request(?:=|$)|-[A-Za-z]*X)(.*)$/))) method = m[1] || (args[++i] ?? '');
    else if (p === 'wget' && (m = a.match(/^--method(?:=(.*))?$/))) method = m[1] ?? args[++i] ?? '';
    else if (p === 'curl' && (m = a.match(/^(?:--(?:data(?:-raw|-binary|-urlencode|-ascii)?|json|form(?:-string)?|upload-file)(=.*)?|-[A-Za-z]*[dFT](.*))$/))) {
      data = true;
      if (!(m[1] || m[2])) i++;
    } else if (p === 'wget' && /^--(post|body)-(data|file)/.test(a)) (data = true), a.includes('=') || i++;
    else if (p === 'curl' && /^(--get|-[A-Za-z]*G[A-Za-z]*)$/.test(a)) get = true;
    else if (a === '--url') urls.push(args[++i] ?? '');
    // curl's -O and -P… differ from wget's, but a skipped word is only ever a value or a file name.
    else if (takes.test(a) && !(p === 'curl' && /O$/.test(a))) i++;
    else if (!a.startsWith('-')) {
      if (p !== 'curl' && p !== 'wget' && /^(get|post|put|patch|delete)$/i.test(a)) method = a;
      else if (p !== 'curl' && p !== 'wget' && urls.length && /^[^=:]+(:=|=(?!=))/.test(a)) data = true;
      else if (!urls.length || /^https?:|^localhost|^127\./.test(a)) urls.push(a);
    }
  }
  const writes = method ? !/^(get|head|options)$/i.test(method) : data && !get;
  if (!writes) return false;
  const local = (u: string) => {
    if (/^:\d+/.test(u)) return true;
    const host = u.replace(/^\w+:\/\//, '').replace(/^[^@/]*@/, '').match(/^(\[[^\]]*\]|[^:/?#]*)/)?.[1] ?? '';
    return LOCAL_HOST.test(host) || /\.(localhost|local|test)$/i.test(host);
  };
  return !urls.length || !urls.every(local);
}

const LOOKS = /^(ls|cat|tail|head|grep|df|du|free|uptime|whoami|hostname|ps|date|uname|echo|pwd|stat|wc|journalctl|which|id|printenv|sort|uniq|cut|test|true|cd)$/;
/** ssh, scp and rsync to another machine. Looking around there is fine. */
function onOtherMachine(p: string, words: string[], cmd: Cmd): string | null {
  const args = words.slice(1);
  if (p === 'ssh') {
    let i = 0;
    while (i < args.length && args[i].startsWith('-')) i += /^-[a-zA-Z]*[bcDEeFIiJLlmOopQRSWw]$/.test(args[i]) ? 2 : 1;
    const run = args.slice(i + 1).join(' ');
    const fed = cmd.doc !== undefined || cmd.redirs.some((r) => r.op.startsWith('<') && r.target !== '/dev/null');
    if (!run && !fed) return null;
    const items = run && !fed ? readShell(run) : null;
    const looks = items?.every((c) => {
      if (c === 'open' || c === 'close') return true;
      const w = c.words;
      return !c.redirs.some((r) => r.op.includes('>') && !/^(\/dev\/null|\d*)$/.test(r.target)) && (LOOKS.test(w[0] ?? '') || /^(systemctl (status|list|is-|show)|service \S+ status|docker (ps|logs|images|inspect|stats)|docker compose (ps|logs)|git (status|log|diff|branch$|rev-parse)|pm2 (ls|list|logs|status))/.test(w.join(' ')));
    });
    return looks ? null : 'this runs commands on another machine';
  }
  if (p !== 'scp' && p !== 'rsync') return null;
  if (args.some((a) => a === '--dry-run' || (p === 'rsync' && /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)))) return null;
  const to = args.filter((a) => !a.startsWith('-')).at(-1) ?? '';
  return /^[^/\s]+:|^rsync:\/\//.test(to) ? 'this puts files on another machine' : null;
}

/** Names that mean it goes out or wipes something ("deploy", "db:reset"), unless the name also says it doesn't ("test:release"). */
const RISKY_NAMES = new Set(['deploy', 'publish', 'release', 'ship', 'submit', 'reset', 'wipe', 'drop', 'nuke', 'purge', 'destroy', 'truncate', 'undeploy', 'teardown', 'rollback', 'promote', 'migrate']);
const TAME_NAMES = new Set(['build', 'test', 'tests', 'check', 'lint', 'dry', 'notes', 'local', 'cache', 'spec', 'typecheck', 'verify', 'generate', 'status', 'version', 'validate', 'diff', 'list', 'mock', 'create', 'css']);
const riskyName = (name: string) => {
  const parts = name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z]+/);
  return parts.some((x) => RISKY_NAMES.has(x)) && !parts.some((x) => TAME_NAMES.has(x));
};
/** A script for the project's database ("db:reset", "migrate", "prisma:push"), not one that ships anything. */
const dbScript = (name: string) => {
  const parts = name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z]+/);
  return parts.some((x) => /^(db|database|migrate|migration|migrations|seed|schema|prisma|drizzle|sql|sqlite|postgres|mongo|redis)$/.test(x)) && !parts.some((x) => /^(deploy|publish|release|ship|submit|promote|undeploy|prod|production|remote)$/.test(x));
};
const risky = (name: string) => `this runs “${name}”, which by its name deploys, publishes or wipes something`;

/** "node scripts/deploy.mjs", "./release.sh", "make deploy": what they do isn't on the line, so go by the name. */
function riskyFile(p: string, words: string[], ctx: Ctx, cwd?: string): string | Verdict {
  const args = words.slice(1);
  if (args.some((a) => DRY.test(a)) || args.includes('-n')) return null;
  const plainArgs = args.filter((a) => !a.startsWith('-'));
  if (/^(make|gmake|just|rake|grunt|gulp|turbo|nx|task)$/.test(p)) {
    for (const t of plainArgs.filter((a) => a !== 'run' && !a.includes('='))) {
      const recipe = p.endsWith('make') ? makeRecipe(cwd, t) : undefined;
      const v = recipe && !ctx.seen?.includes(`make ${t}`) ? checkBash(recipe, { ...ctx, script: true, seen: [...(ctx.seen ?? []), `make ${t}`] }, cwd) : null;
      if (v) return v;
      // "make release" is often only an optimised build.
      if (riskyName(t) && !(recipe && /^release$/i.test(t) && !/publish|push|upload|deploy|\$/i.test(recipe))) return risky(`${p} ${t}`);
    }
    return null;
  }
  const file = words[0].includes('/') ? words[0] : CODE.test(p) || SHELLS.includes(p) || p === 'ts-node' || p === 'source' || p === '.' ? plainArgs.filter((a) => a !== 'run')[0] : undefined;
  if (!file || args.some((a) => /^(-[ce]|--eval)$/.test(a)) || /\s/.test(file)) return null;
  const name = path.basename(file).replace(/\.(m?[jt]s|c[jt]s|py|rb|sh|bash|zsh|php|pl)$/, '');
  return riskyName(name) ? risky(path.basename(file)) : null;
}
function makeRecipe(dir: string | undefined, target: string): string | undefined {
  for (const f of ['GNUmakefile', 'makefile', 'Makefile']) {
    const text = dir && dir !== LOST ? readSmall(path.join(dir, f)) : undefined;
    if (text === undefined) continue;
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l.startsWith(`${target}:`) && !l.startsWith(`${target}:=`));
    if (at < 0) return undefined;
    const out: string[] = [];
    for (const l of lines.slice(at + 1)) {
      if (!l.startsWith('\t')) break;
      out.push(l.slice(1).replace(/^[@+-]+\s*/, '').replace(/\$\((\w+)\)/g, '$1').replace(/\$\$/g, '$'));
    }
    return out.join('\n');
  }
}
const readSmall = (f: string) => {
  try {
    return fs.statSync(f).size < 1_000_000 ? fs.readFileSync(f, 'utf8') : undefined;
  } catch {
    return undefined;
  }
};

/** Steps that only build, test or print: a script called "release" made of these is fine. */
const HARMLESS = new Set(['echo', 'printf', 'tsc', 'vite', 'next', 'eslint', 'prettier', 'jest', 'vitest', 'rollup', 'webpack', 'esbuild', 'tsup', 'cp', 'mkdir', 'rm', 'rimraf', 'cd', 'test', 'true', 'npm', 'pnpm', 'yarn', 'bun']);

/** npm, pnpm, yarn and bun: publishing, and "run <script>", read from package.json. `done`: nothing else on it to check. */
function packageRun(words: string[], ctx: Ctx, cwd: string | undefined, line: string): { v: Verdict; done?: boolean } {
  const pm = prog(words[0]);
  let dir = cwd;
  let elsewhere = false;
  const args: string[] = [];
  let extra: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    const folder = w.match(/^(?:--(?:prefix|cwd|dir)|-C)(?:=(.*))?$/);
    if (w === '--' || args.length > (/^(run|run-script)$/.test(args[0]) ? 1 : 0)) {
      extra = words.slice(w === '--' ? i + 1 : i);
      break;
    } else if (folder) dir = moved(dir, [folder[1] ?? words[++i] ?? '.'], line);
    else if (/^(--workspace|--filter|-F)$/.test(w) || (w === '-w' && pm === 'npm')) (elsewhere = true), i++;
    else if (/^(--(workspace|filter)=|-r$|--recursive$|-ws$|--workspaces$)/.test(w)) elsewhere = true;
    else if (w === 'workspace' && pm === 'yarn') (elsewhere = true), i++;
    else if ((w === 'workspaces' || w === 'foreach') && pm === 'yarn') elsewhere = true;
    else if (w === 'npm' && pm === 'yarn') continue;
    else if (!w.startsWith('-')) args.push(w);
  }
  const dry = words.some((w) => DRY.test(w));
  const why = dry ? null : outward(['npm', ...args, ...extra]);
  if (why) return { v: ask(why) };
  const own = /^(run|run-script|rum)$/.test(args[0] ?? '');
  const name = own ? args[1] : /^(t|tst)$/.test(args[0] ?? '') ? 'test' : args[0];
  if (!name) return { v: null, done: own };
  if (!own && pm === 'npm' && !/^(test|start|stop|restart)$/.test(name)) return { v: null };
  // The nearest package.json, the way npm looks for it.
  let file = '';
  for (let d = dir === LOST ? undefined : (dir ?? process.cwd()); d; d = path.dirname(d) === d ? undefined : path.dirname(d))
    if (fs.existsSync(path.join(d, 'package.json'))) {
      file = path.join(d, 'package.json');
      break;
    }
  let scripts: Record<string, unknown> | undefined;
  try {
    scripts = file ? (JSON.parse(fs.readFileSync(file, 'utf8')).scripts ?? {}) : undefined;
  } catch {}
  const found = scripts && Object.hasOwn(scripts, name);
  // "yarn vite" runs a program, not a script.
  if (!own && !found && !elsewhere) return { v: null };
  const key = `${file}#${name}`;
  if (ctx.seen?.includes(key)) return { v: null, done: true };
  let harmless = !!found;
  for (const n of found ? [`pre${name}`, name, `post${name}`] : []) {
    const script = scripts![n];
    if (typeof script !== 'string') continue;
    const said = n === name && extra.length ? `${script} ${extra.map((w) => (/^[\w./:=@-]+$/.test(w) ? w : `'${w.replace(/'/g, '')}'`)).join(' ')}` : script;
    const v = checkBash(said, { ...ctx, script: true, seen: [...(ctx.seen ?? []), key] }, path.dirname(file));
    if (v) return { v: { ...v, reason: v.reason.replace(/^([^:]+): /, `$1: in the “${n}” script, `) } };
    const steps = readShell(script)?.filter((c) => typeof c !== 'string').map((c) => unwrap(c.words));
    // Another script it runs was read just now, in the check above.
    if (!steps?.every((c) => c.heads.some((h) => /^(npm|pnpm|yarn|bun)$/.test(prog(h[0]))) || HARMLESS.has(prog(c.runs[0]?.[0] ?? 'echo')))) harmless = false;
  }
  // Go mode: "db:reset" or "migrate" on a database this machine holds is the agent's call.
  const localDb = ctx.go && dbScript(name) && dbWhere(dir, line) === 'local';
  if (!dry && !harmless && !localDb && riskyName(name)) return { v: ask(risky(`${pm} run ${name}`)) };
  return { v: null, done: true };
}

/** Cloud tools' own local servers and checks: they don't touch an account. */
const LOCAL_CLOUD: Record<string, RegExp> = {
  wrangler: /^(dev|types)\b/,
  vercel: /^(dev|build)\b/,
  netlify: /^(dev|build)\b/,
  firebase: /^emulators:/,
  supabase: /^(start|status|init|stop)\b/,
  sam: /^(local|build|validate)\b/,
  // init without a backend only downloads providers and modules into the folder: no account, no state.
  terraform: /^(fmt|validate|version|providers|graph|get)\b|^init\b(?=.*(?:^|\s)-backend=false\b)/,
  tofu: /^(fmt|validate|version|providers|graph|get)\b|^init\b(?=.*(?:^|\s)-backend=false\b)/,
  helm: /^(template|lint)\b/,
  serverless: /^offline\b/,
  sls: /^offline\b/,
};
const staysLocal = (p: string, args: string[]) => {
  // terraform -chdir=infra fmt: the folder flag comes first.
  if ((p === 'terraform' || p === 'tofu') && /^-chdir=/.test(args[0] ?? '')) args = args.slice(1);
  return (
    (args.length === 1 && /^(--version|-v|version|--help|-h|help)$/.test(args[0])) ||
    (Object.hasOwn(LOCAL_CLOUD, p) && LOCAL_CLOUD[p].test(args.join(' ')) && !args.some((a) => /^--(remote|no-backup|prod)$/.test(a)))
  );
};
/** Go mode: a Terraform plan reads the account and its state, and changes neither. */
const tfLook = (p: string, args: string[]) => (p === 'terraform' || p === 'tofu') && (/^-chdir=/.test(args[0] ?? '') ? args[1] : args[0]) === 'plan';

// Go mode: looking at a cloud account goes ahead (status, logs, lists, describe), like reading
// files does. Anything that changes it, opens a shell into it or reads its secrets still asks.
const CLOUD_LOOK = /^(status|logs?|tail|list|ls|get|describe|show|info|whoami|inspect|view|history|releases|deploys|deployments|top|events|regions|services|apps|ps|version|doctor)$|^(describe|list|get)-|^(list|ls)$/;
const CLOUD_CHANGE = /^(create|delete|destroy|deploy|apply|rm|remove|set|unset|update|upgrade|scale|restart|stop|start|run|exec|ssh|console|import|push|publish|promote|rollback|suspend|resume|cancel|put|patch|edit|add|attach|kill|drain|cordon|uncordon|login|logout|link|unlink|init|open|cp|mv|sync|proxy|port-forward|redeploy|release|clone|move|rename|invoke|trigger|purge|reset|revoke|rotate|enable|disable|connect|sql|shell|psql|mysql)$|^(create|delete|put|update|modify|start|stop|terminate|run|invoke|attach|detach|reboot|send|copy|restore|import|export|associate|disassociate|authorize|revoke|register|deregister|tag|untag|enable|disable|reset|set)-/;
const CLOUD_SECRET = /secret|credential|token|password|passwd|apikey|api-key|private|cert|kubeconfig|get-login|print-access|access-token|env|config|parameter|ssm|vault|kms|decrypt|output/;
function cloudLook(args: string[]) {
  const words = args.filter((a) => !a.startsWith('-')).flatMap((a) => a.toLowerCase().split(':'));
  const lead = words.slice(0, 3);
  if (!lead.some((w) => CLOUD_LOOK.test(w))) return false;
  // A product's name can lead ("gcloud run services list"): only when a look comes after it.
  const product = words.length >= 3 && lead.slice(1).some((w) => CLOUD_LOOK.test(w));
  if (words.some((w, i) => CLOUD_CHANGE.test(w) && !(i === 0 && product))) return false;
  return !CLOUD_SECRET.test(args.join(' ').toLowerCase());
}

const BOXES = ['docker', 'podman', 'docker-compose', 'nerdctl'];
/** What "docker exec", "docker run" or "docker compose exec" runs inside the container. */
function boxed(words: string[]): { words: string[]; box: 'kept' | 'thrown away' } | null {
  if (!BOXES.includes(prog(words[0]))) return null;
  let i = 1;
  const skip = (takes: RegExp) => {
    while (i < words.length && words[i].startsWith('-')) i += takes.test(words[i]) ? 2 : 1;
  };
  const before = /^(-H|--host|--context|-c|-f|--file|-p|--project-name|--env-file|--profile|--project-directory|-l|--log-level)$/;
  skip(before);
  if (words[i] === 'compose' || words[i] === 'container') i++, skip(before);
  const sub = words[i++];
  if (sub !== 'exec' && sub !== 'run') return null;
  const from = i;
  skip(/^(-[a-z]*[euwvplhmca]|--(env|env-file|user|workdir|volume|publish|name|network|net|entrypoint|index|label|hostname|mount|platform|memory|cpus|add-host|link|pull|restart|shm-size|gpus|cap-add|ulimit|tmpfs|detach-keys))$/);
  const opts = words.slice(from, i);
  const keeps = sub === 'exec' || words.includes('compose') || opts.some((o) => /^(-[a-z]*v|--volume|--mount|--volumes-from)(=|$)/.test(o));
  return { words: words.slice(i + 1), box: keeps ? 'kept' : 'thrown away' };
}

// ---- destructive, can't be undone ----

/** Build output and caches: safe to delete, the next build makes them again. */
const DISPOSABLE = new Set(['node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vite', '.parcel-cache', '.cache', 'coverage', '.nyc_output', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'target', 'deriveddata', '.gradle', '.expo', '.angular', 'storybook-static', '.eslintcache', '.tsbuildinfo', 'tsconfig.tsbuildinfo']);
const realOr = (d: string) => {
  try {
    return fs.realpathSync(d);
  } catch {
    return d;
  }
};
// A temp folder that holds your home folder (a container or a test set up that way) isn't scratch space.
const TEMP = () => {
  const home = realOr(os.homedir());
  return [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'].map(realOr).filter((d) => !inside(home, d));
};
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
const real = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(p)), path.basename(p));
    } catch {
      return p;
    }
  }
};

const isDisposable = (abs: string, base: string) => abs.slice(base.length).split(path.sep).some((s) => DISPOSABLE.has(s.toLowerCase()));

// Go mode: the work files an agent churns through on its own. Lock files (the installer writes them
// again), tests and their snapshots, and scratch files. Only inside the project, and never a .env.
const LOCKS = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'deno.lock', 'cargo.lock', 'poetry.lock', 'pipfile.lock', 'uv.lock', 'pdm.lock', 'gemfile.lock', 'composer.lock', 'podfile.lock', 'package.resolved', 'go.sum', 'mix.lock', 'pubspec.lock', 'flake.lock', 'gradle.lockfile']);
// spec/ isn't here: it also holds API specs, so only files named like tests count there.
const SCRATCH_DIRS = new Set(['test', 'tests', '__tests__', '__snapshots__', '__mocks__', '__fixtures__', 'fixtures', 'e2e', 'tmp', 'temp', '.tmp']);
// Test names count only on code: api_spec.yaml and openapi.spec.json are specs, not tests.
const CODE_EXT = '(?:[cm]?[jt]sx?|rb|py|go|rs|exs?|dart|php|kt|swift|java|cs|vue|svelte)';
const SCRATCH_FILE = new RegExp(`[._](test|spec)\\.${CODE_EXT}$|^test_.+\\.py$|\\.(snap|tmp|temp|rej|swp)$`, 'i');
/** FooTests.swift, BarTest.kt: the capital T, so Latest.java isn't one. */
const CAMEL_TEST = /[a-z0-9](Tests?|Spec)\.(swift|kt|java|cs)$/;
/** .env, .env.local, prod.env: secrets, never scratch. */
const envFile = (name: string) => /^\.env|\.env$/i.test(name);
const isScratch = (abs: string, base: string) => {
  if (!base || abs === base || !inside(abs, base)) return false;
  const parts = abs.slice(base.length).split(path.sep).filter(Boolean);
  const name = parts.at(-1)!;
  if (envFile(name)) return false;
  // Folder words count on the folders only: bin/test is a script, tests/ is a folder of them.
  const dirs = fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? parts : parts.slice(0, -1);
  return LOCKS.has(name.toLowerCase()) || SCRATCH_FILE.test(name) || CAMEL_TEST.test(name) || dirs.some((s) => SCRATCH_DIRS.has(s.toLowerCase()));
};
/** A folder with a .env or a git repo of its own somewhere inside, or too big to tell: deleting it still goes through the full check. */
function holdsKept(abs: string, left = { n: 2000 }): boolean {
  if (left.n-- <= 0) return true;
  try {
    if (!fs.lstatSync(abs).isDirectory()) return false;
    return fs.readdirSync(abs).some((f) => envFile(f) || f === '.git' || holdsKept(path.join(abs, f), left));
  } catch {
    return false;
  }
}
/** The top of the git repo this path is in (or would be in, once made). Empty when it isn't in one. */
const repoTop = (p: string) => {
  let d = p;
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  if (fs.existsSync(d) && !fs.statSync(d).isDirectory()) d = path.dirname(d);
  const top = git(d, ['rev-parse', '--show-toplevel']);
  return top ? real(top) : '';
};
/** Go mode, in the agent's own git repo: a lock file, test or scratch file it may lose. Not the Home
 * agent's home folder, and not inside another repo that sits in the project. */
const goScratch = (abs: string, ctx: Ctx) => {
  if (!ctx.go || !ctx.project || !isScratch(abs, ctx.project) || holdsKept(abs)) return false;
  const top = repoTop(ctx.project);
  return !!top && top !== real(os.homedir()) && repoTop(abs) === top;
};

/** Files each chat made itself, by full path: it may write over them and delete them. Kept until Forkspace restarts. */
const madeBy = new Map<string, Set<string>>();
const madeIn = (chat?: string) => {
  if (!chat) return undefined;
  if (!madeBy.has(chat)) madeBy.set(chat, new Set());
  return madeBy.get(chat);
};
/** Is everything here something this chat made? A folder counts only when every file in it is. */
function allMade(abs: string, made?: Set<string>, left = { n: 500 }): boolean {
  if (!made || left.n-- <= 0) return false;
  if (made.has(abs)) return true;
  try {
    return fs.lstatSync(abs).isDirectory() && fs.readdirSync(abs).every((f) => allMade(path.join(abs, f), made, left));
  } catch {
    return false;
  }
}

/** What git says about these paths: [status, full path] each. Null when git can't tell (no repo, too slow). */
function gitStatus(dir: string, paths: string[], extra: string[] = []): [string, string][] | null {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const out = execFileSync('git', ['status', '--porcelain', '-z', '--no-renames', ...extra, '--', ...paths], { cwd: dir, encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\0').filter(Boolean).map((l) => [l.slice(0, 2), path.join(top, l.slice(3).replace(/\/$/, ''))]);
  } catch {
    return null;
  }
}

/** Why deleting this path would lose something for good, or null when git or a rebuild brings it back. */
function lostIfDeleted(target: string, cwd: string | undefined, ctx: Ctx): string | null {
  let raw = known(target, cwd);
  // "dist/*": all inside dist.
  const glob = raw.search(/[*?{[]/);
  const inFolder = glob > 0 && !raw.slice(glob).includes('..') ? raw.slice(0, raw.lastIndexOf('/', glob)) : '';
  // "tmp/*" stays inside tmp; "tmp*" also matches tmp-notes.md beside it.
  const withinFolder = !inFolder || raw[inFolder.length] === '/';
  if (inFolder) raw = inFolder;
  if (/[*?$`{]|^~[^/]/.test(raw)) return `can't tell what ${target} covers`;
  if (cwd === LOST && !path.isAbsolute(raw)) return "can't tell which folder it's in";
  const abs = real(path.resolve(cwd ?? process.cwd(), raw));
  if (TEMP().some((t) => inside(abs, t))) return null;
  if (!fs.existsSync(abs)) return null;
  if (abs === os.homedir() || abs === '/' || abs.split(path.sep).length < 3) return `${abs} is a top level folder`;
  if (!inFolder && allMade(abs, ctx.made)) return null;
  const base = cwd && cwd !== LOST ? real(cwd) : '';
  const top = base && git(base, ['rev-parse', '--show-toplevel']);
  if (!base || (!inside(abs, base) && !(ctx.script && top && inside(abs, real(top))))) return `${raw} is outside the project folder`;
  if (!inFolder && fs.existsSync(path.join(abs, '.git'))) return `${raw} is a whole git repository, history included`;
  if (isDisposable(abs, base) || (withinFolder && goScratch(abs, ctx))) return null;
  // A build script clears its own output folder: ignored by git, and not one file that holds something.
  const ownOutput = ctx.script && top && abs !== real(top) && fs.statSync(abs).isDirectory() && git(base, ['check-ignore', abs]);
  if (ownOutput) return null;
  if (inFolder) return `can't tell what ${target} covers`;
  if (!top) return `${raw} isn't in git, so it can't be brought back`;
  const status = gitStatus(base, [abs], ['--ignored', '--untracked-files=all']);
  if (!status) return `git didn't answer, so it can't be told if ${raw} can be brought back`;
  const lost = status.filter(([, f]) => !allMade(real(f), ctx.made)).map(([s]) => s);
  if (!lost.length) return null; // tracked and unchanged: git has it
  // Go mode: new files and uncommitted changes in the repo (not ignored ones, which the copy leaves out)
  // are kept in a hidden commit first, so the delete can be undone and goes ahead. Not a huge pile.
  if (ctx.go && !lost.includes('!!') && small(status.map(([, f]) => f)) && keepCopy(top, ctx.line ?? `rm ${abs}`, ctx.chat)) return null;
  if (lost.includes('??')) return `${raw} has files git doesn't track yet`;
  if (lost.includes('!!')) return `${raw} has files git ignores (like .env), so git can't bring them back`;
  return `${raw} has changes that aren't committed`;
}

/** Few and small enough to keep a copy of quickly: 5,000 files, 50 MB. */
function small(files: string[]) {
  if (files.length > 5000) return false;
  let bytes = 0;
  for (const f of files) {
    try {
      bytes += fs.lstatSync(f).size;
    } catch {}
    if (bytes > 50 * 1024 * 1024) return false;
  }
  return true;
}

/** Why writing over this file would lose the old one for good. Remembers files this chat makes. */
function lostIfWritten(target: string, cwd: string | undefined, ctx: Ctx): string | null {
  const raw = known(target, cwd);
  // A name only the shell knows ("> $LOG"): nothing to look at.
  if (/[*?$`]/.test(raw) || (cwd === LOST && !path.isAbsolute(raw)) || raw.startsWith('/dev/')) return null;
  const abs = real(path.resolve(cwd ?? process.cwd(), raw));
  let size: number;
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    size = st.size;
  } catch {
    ctx.made?.add(abs);
    return null;
  }
  if (!size || ctx.made?.has(abs) || /\.(log|tmp|pid)$/i.test(abs) || TEMP().some((t) => inside(abs, t)) || goScratch(abs, ctx)) return null;
  const dir = path.dirname(abs);
  const top = git(dir, ['rev-parse', '--show-toplevel']);
  if (!top) return "it isn't in git, so the old version can't be brought back";
  if (isDisposable(abs, real(top))) return null;
  const status = gitStatus(dir, [abs], ['--ignored', '--untracked-files=all']);
  if (!status) return "git didn't answer, so it can't be told if the old version can be brought back";
  return status.some(([s]) => s === '??' || s === '!!') ? "git doesn't have this file, so the old version can't be brought back" : null;
}

/** cp, mv, tee and truncate writing over a file. */
function writesOver(p: string, words: string[], cwd: string | undefined, ctx: Ctx): Verdict {
  const args = words.slice(1);
  const flags = args.filter((a) => a.startsWith('-'));
  let files = args.filter((a, i) => !a.startsWith('-') && !(p === 'truncate' && /^(-s|--size)$/.test(args[i - 1] ?? '')));
  const tell = (f: string) => {
    const why = lostIfWritten(f, cwd, ctx);
    return why ? ask(`this writes over ${f}: ${why}`) : null;
  };
  if (p === 'tee' || p === 'truncate') {
    if (p === 'tee' && flags.some((f) => /^(-[a-z]*a[a-z]*|--append)$/.test(f))) return null;
    for (const f of files) {
      const v = tell(f);
      if (v) return v;
    }
    return null;
  }
  // -n and --backup never write over anything; a move into a scratch folder is still checked below.
  const keepsOld = flags.some((f) => /^(-[a-zA-Z]*n[a-zA-Z]*|--no-clobber|--backup.*)$/.test(f));
  if (keepsOld && p !== 'mv') return null;
  const t = args.findIndex((a) => a === '-t' || a === '--target-directory');
  const to = t >= 0 ? args[t + 1] : files.at(-1);
  files = files.filter((f, i) => (t >= 0 ? f !== to : i < files.length - 1));
  if (!to || !files.length) return null;
  if (p === 'mv' && to === '/dev/null') return ask(`this throws away ${files.join(', ')}`);
  const at = (f: string) => real(path.resolve(cwd && cwd !== LOST ? cwd : process.cwd(), known(f, cwd)));
  const isDir = fs.existsSync(at(to)) && fs.statSync(at(to)).isDirectory();
  for (const f of files) {
    const dest = isDir ? path.join(to, path.basename(f)) : to;
    const mine = p === 'cp' || !!ctx.made?.has(at(f));
    const v = keepsOld ? null : tell(dest);
    if (v) return v;
    // Go mode deletes scratch folders without asking: a file git can't bring back doesn't get there by a move.
    // The target may be a folder made earlier in the same line (mkdir -p temp && mv notes.md temp): count it as one too.
    const intoScratch = goScratch(at(dest), ctx) || goScratch(path.join(at(to), path.basename(f)), ctx);
    const lost = p === 'mv' && intoScratch && !goScratch(at(f), ctx) ? lostIfDeleted(f, cwd, ctx) : null;
    if (lost) return ask(`this moves ${f} into ${dest}, where Go mode deletes without asking: ${lost}`);
    // Moving somebody else's file doesn't make it this chat's.
    if (!mine) ctx.made?.delete(at(dest));
  }
  return null;
}

const SQLITE = ['sqlite3', 'sqlite', 'duckdb', 'turso'];
const WIPES_DATA = /\b(drop\s+(table|database|schema|index|view|collection|user|role|owned)|truncate\s+(table\s+)?\w|delete\s+from|dropdatabase|deletemany|deleteone)\b|\.drop\s*\(|\b(flushall|flushdb)\b/;

function destructive(p: string, words: string[], rest: string[], cmd: Cmd, ctx: Ctx, cwd: string | undefined, line: string): Verdict {
  const { go } = ctx;
  const ask = (why: string): Verdict => ({ decision: 'ask', reason: `Safety rule: ${why}. That can't be undone. Go ahead?` });
  if (p === 'rm' || p === 'unlink' || p === 'rimraf') {
    const args = words.slice(1);
    const end = args.indexOf('--');
    const targets = args.filter((a, i) => (end >= 0 && i > end) || (!a.startsWith('-') && (end < 0 || i < end)));
    if (ctx.box) return ctx.box === 'kept' && targets.some((t) => !/^\/(var\/)?tmp\/./.test(t) || t.includes('..')) ? ask(`this deletes ${targets.join(', ')} inside a container`) : null;
    for (const t of targets) {
      if (go && localDbFile(t, cwd)) continue;
      const why = lostIfDeleted(t, cwd, ctx);
      if (why) return ask(`this deletes ${t}: ${why}`);
    }
    return null;
  }
  if (['cp', 'mv', 'tee', 'truncate'].includes(p) && !ctx.box && !ctx.script) {
    const v = writesOver(p, words, cwd, ctx);
    if (v) return v;
  }
  if (p === 'find' && (rest.includes('-delete') || (rest.includes('-exec') && /\brm\b/.test(rest.join(' '))) || rest.includes('-execdir'))) {
    if (ctx.box === 'thrown away') return null;
    const roots = words.slice(1, words.findIndex((w, i) => i > 0 && /^[-(!]/.test(w)));
    return roots.length && !ctx.box && roots.every((r) => !lostIfDeleted(r, cwd, ctx)) ? null : ask('this deletes every file find matches');
  }
  if (p === 'rsync' && rest.some((w) => w.startsWith('--delete') || w === '--del') && !rest.some((w) => w === '--dry-run' || /^-[a-z]*n[a-z]*$/.test(w))) {
    const to = words.slice(1).filter((w) => !w.startsWith('-')).at(-1) ?? '';
    if (lostIfDeleted(to.replace(/(.)\/$/, '$1'), cwd, ctx) || /:/.test(to)) return ask(`this deletes files in ${to} that aren't in the source`);
  }
  if (['shred', 'srm', 'dd', 'wipefs', 'fdisk', 'sfdisk', 'parted'].includes(p) || p.startsWith('mkfs')) return ask(`${p} can overwrite or wipe a disk or file`);
  if (p === 'diskutil' && /^(erase|zero|secureerase|partitiondisk|reformat|apfs)/.test(rest[0] ?? '') && !/^(list|info)/.test(rest[1] ?? '')) return ask('this erases or repartitions a disk');
  if (p === 'crontab' && rest.includes('-r')) return ask('this removes your whole crontab');
  if (BOXES.includes(p)) {
    const r = rest.filter((w) => !w.startsWith('-'));
    const all = rest.join(' ');
    if (['rm', 'rmi'].includes(r[0]) || (r[0] === 'system' && r[1] === 'prune') || (['volume', 'image', 'container', 'network', 'builder', 'buildx'].includes(r[0]) && ['rm', 'prune', 'remove'].includes(r[1])) || (/\bdown\b/.test(all) && /(^|\s)(-v|--volumes|--rmi)\b/.test(all)) || (/\brm\b/.test(all) && r[0] === 'compose' && r[1] === 'rm' && /(^|\s)-[a-z]*v/.test(all)))
      return ask('this deletes Docker containers, images or volumes, and the data in them');
  }
  if (p === 'unpublish') return ask('this unpublishes a package other people may depend on');
  // Go mode: wiping a database on this machine is the agent's call.
  const here = () => go && cliWhere(p, words, ctx, cwd, line) === 'local';
  if (p === 'dropdb' || p === 'dropuser' || (p === 'mysqladmin' && rest.includes('drop'))) return here() ? null : ask('this deletes a database');
  if ((DB_CLIS.includes(p) || SQLITE.includes(p)) && !here()) {
    // What it's told on the line, through a pipe, in a here-document or from a file.
    const files = [...cmd.redirs.filter((r) => r.op === '<').map((r) => r.target), ...words.filter((_, i) => /^(-f|--file)$/.test(words[i - 1] ?? ''))];
    const from = files.map((f) => known(f, cwd)).map((f) => (cwd === LOST && !path.isAbsolute(f) ? '' : (readSmall(path.resolve(cwd === LOST ? '/' : (cwd ?? process.cwd()), f)) ?? '')));
    const sql = [words.join(' '), cmd.doc ?? '', ...(/\|/.test(line) ? [line] : []), ...cmd.redirs.filter((r) => r.op === '<<<').map((r) => r.target), ...from].join('\n').toLowerCase();
    if (WIPES_DATA.test(sql) || (p === 'redis-cli' && rest.some((w) => /^(del|unlink)$/.test(w))) || rest.some((w) => /^--(drop|clean)$/.test(w)) || (p === 'pg_restore' && rest.includes('-c'))) return ask('this deletes data from a database');
  }
  if (p === 'git') {
    const { sub: s, args: a, dir } = gitParts(words, cwd);
    const flag = (re: RegExp) => a.some((w) => re.test(w));
    /** Go mode: lock files, tests and scratch files in the project, each named in full. */
    const scratch = (paths: string[]) => !!dir && dir !== LOST && paths.length > 0 && paths.every((f) => !/[*?$`:]/.test(f) && goScratch(real(path.resolve(dir, f)), ctx));
    /** Uncommitted changes to files git tracks, here, that would be lost. Unknown counts as yes. */
    const edited = (paths: string[]) => !scratch(paths) && (!dir || dir === LOST || paths.some((f) => /[$`]/.test(f)) || (gitStatus(dir, paths, ['--untracked-files=no'])?.length ?? 1) > 0);
    /** Go mode: keep a copy of the folder first, then it's undoable and goes ahead. Else it asks. */
    const lose = (why: string) => (go && dir && dir !== LOST && keepCopy(dir, line, ctx.chat) ? null : ask(why));
    if (s === 'reset' && flag(/^--(hard|merge|keep)$/)) return lose('git reset --hard throws away uncommitted changes');
    // Ignored files (-x, -X) aren't in the copy: those still ask.
    if (s === 'clean' && flag(/^-[a-z]*f|^--force$/i) && !flag(/^-[a-z]*n|^--dry-run$/i)) return flag(/^-[a-z]*[xX]/) ? ask('git clean deletes files git doesn’t track') : lose('git clean deletes files git doesn’t track');
    if ((s === 'checkout' && flag(/^(-[a-z]*f|--force)$/)) || (s === 'switch' && flag(/^(-[a-z]*f|--force|--discard-changes)$/))) {
      if (edited(['.']) || edited([':/'])) return lose(`this ${s} throws away uncommitted changes`);
    } else if (s === 'checkout' && !flag(/^(-[bB]|--orphan|--ours|--theirs|--track|-t)$/)) {
      const dash = a.indexOf('--');
      const named = a.filter((w) => !w.startsWith('-'));
      const isRef = dash < 0 && named.length > 0 && dir && dir !== LOST && !!git(dir, ['rev-parse', '--verify', '--quiet', `${named[0]}^{commit}`]);
      const paths = dash >= 0 ? a.slice(dash + 1) : isRef ? named.slice(1) : named;
      // One bare word in a folder that can't be told is most likely a branch.
      const unsure = dash < 0 && paths.length === 1 && paths[0] !== '.' && (!dir || dir === LOST);
      if (flag(/^--pathspec-from-file/) || (paths.length && !unsure && edited(paths))) return lose('this checkout throws away uncommitted changes');
    }
    if (s === 'restore' && !(flag(/^(-S|--staged)$/) && !flag(/^(-W|--worktree)$/))) {
      const paths = a.filter((w, i) => !w.startsWith('-') && !/^(-s|--source)$/.test(a[i - 1] ?? ''));
      if (!paths.length || edited(paths)) return lose('git restore throws away uncommitted changes');
    }
    if (s === 'stash' && ['drop', 'clear'].includes(a[0])) return ask('this deletes stashed work');
    if (s === 'branch' && flag(/^(-[a-z]*[dD][a-z]*|--delete)$/)) return ask('this deletes a branch');
    if (s === 'tag' && flag(/^(-d|--delete)$/)) return ask('this deletes a tag');
    if (s === 'rm' && flag(/^(-[a-z]*f[a-z]*|--force)$/)) return ask('git rm -f deletes files along with their uncommitted changes');
    if (s === 'worktree' && a[0] === 'remove' && flag(/^(-f|--force)$/)) return ask('this deletes a worktree with its uncommitted changes');
    if ((s === 'reflog' && a[0] === 'expire') || (s === 'gc' && flag(/^--prune/)) || s === 'filter-branch' || s === 'filter-repo' || (s === 'update-ref' && flag(/^-d$/))) return ask('this rewrites or prunes git history');
    if (s === 'push' && go) {
      if (flag(/^(-[a-z]*f[a-z]*|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror)$/) || a.some((w) => /^\+/.test(w))) return ask('a force-push overwrites history on the remote');
      if (flag(/^(-d|--delete|--prune)$/) || a.some((w) => /^:./.test(w))) return ask('this deletes a branch or tag on the remote');
    }
  }
  if (p === 'gh') {
    const at = words.findIndex((w, i) => i > 0 && !w.startsWith('-') && !/^(-R|--repo)$/.test(words[i - 1]));
    const s2 = at < 0 ? '' : words.slice(at, at + 2).join(' ').toLowerCase();
    if (/^(repo delete|release delete|issue delete|run delete|cache delete|gist delete|label delete|secret delete|variable delete|ssh-key delete|gpg-key delete)/.test(s2)) return ask(`gh ${s2} deletes it for good`);
    if (s2.startsWith('api') && words.some((w, i) => /^(-X|--method)=?delete$/i.test(w) || (/^(-X|--method)$/.test(w) && /^delete$/i.test(words[i + 1] ?? '')))) return ask('this deletes something on GitHub');
  }
  return null;
}

/** Tools from connected services that delete, cancel, send, post or pay: paused for a yes. The first
 * word that says what it does decides: get_comment reads, add_comment posts. */
const MCP_READS = new Set(['get', 'list', 'read', 'search', 'fetch', 'find', 'query', 'count', 'describe', 'view', 'download', 'lookup', 'draft']);
const MCP_OUT = new Set(
  'delete remove destroy drop purge erase wipe trash revoke unpublish uninstall cancel refund void archive send forward reply respond comment comments invite post publish pay charge purchase transfer submit deploy'.split(' '),
);
/** sendMessage, send_message and send-message are the same words. */
const toolWords = (tool: string) => tool.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
function outwardTool(tool: string, input: any): boolean {
  const words = toolWords(tool);
  const first = words.find((w) => MCP_READS.has(w) || MCP_OUT.has(w));
  if (first && MCP_OUT.has(first)) return true;
  // A calendar event with people on it sends them an invitation.
  return !MCP_READS.has(first ?? '') && words.some((w) => /^(events?|meetings?)$/.test(w)) && hasGuests(input);
}
function hasGuests(x: any, depth = 0): boolean {
  if (!x || typeof x !== 'object' || depth > 3) return false;
  return Object.entries(x).some(([k, v]) => (/attendee|invitee|guest|participant/i.test(k) && (Array.isArray(v) ? v.length > 0 : typeof v === 'string' && !!v.trim())) || hasGuests(v, depth + 1));
}

// Go mode: pull request work that can't merge, close, delete or deploy anything. Lowercase: the
// command line is lowercased before checks.
const PR_MUTATIONS = new Set(
  ['createPullRequest', 'updatePullRequest', 'markPullRequestReadyForReview', 'convertPullRequestToDraft', 'addComment', 'updateIssueComment', 'addPullRequestReview', 'submitPullRequestReview', 'addPullRequestReviewComment', 'addPullRequestReviewThread', 'addPullRequestReviewThreadReply', 'updatePullRequestReviewComment', 'resolveReviewThread', 'unresolveReviewThread', 'requestReviews', 'addLabelsToLabelable', 'removeLabelsFromLabelable', 'addAssigneesToAssignable', 'addReaction'].map((n) => n.toLowerCase()),
);
const PR_REST = /^repos\/[^/]+\/[^/]+\/(pulls|pulls\/\d+|pulls\/\d+\/(comments|reviews|requested_reviewers)|pulls\/\d+\/comments\/\d+\/replies|pulls\/\d+\/reviews\/\d+\/events|pulls\/comments\/\d+|issues\/\d+\/(comments|labels|assignees)|issues\/comments\/\d+)$/;


/** The origin's default branch (main for most repos), protected whatever the list says. */
const defaultOf = (dir?: string) => git(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '') || undefined;

const git = (dir: string | undefined, args: string[]) => {
  try {
    return execFileSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};

/**
 * Go mode push check: feature branches go; main, master, production-ish branches, the remote's
 * default branch, tags and whole-repo pushes pause. When the branch can't be worked out, ask.
 */
function checkPush(args: string[], dir?: string, protect?: string[]): Verdict {
  const ask = (why: string): Verdict => ({ decision: 'ask', reason: `Go mode: ${why}. A push there can deploy. Push it?` });
  const pos: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^--(all|mirror|tags)$/.test(a)) return ask('this pushes every branch or tag');
    if (a === '--follow-tags') continue;
    if (/^(-o|--push-option|--repo|--receive-pack|--exec)$/.test(a)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    pos.push(a.replace(/^["']|["']$/g, ''));
  }
  const current = () => git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const remote = pos[0] ?? (git(dir, ['config', `branch.${current()}.remote`]) || 'origin');
  const defaultBranch = git(dir, ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`]).replace(`${remote}/`, '');
  let targets = pos.slice(1).map((r) => {
    const spec = r.replace(/^\+/, '');
    const dst = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec;
    return dst === 'HEAD' || dst === '@' ? current() : dst;
  });
  if (!targets.length) {
    // Plain "git push": the current branch, to its upstream if it has one.
    const up = git(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
    targets = [up ? up.replace(/^[^/]+\//, '') : current()];
  }
  for (const t0 of targets) {
    const t = t0.replace(/^refs\/heads\//, '');
    if (!t || t === 'HEAD') return ask('couldn’t tell which branch this pushes to');
    if (t.startsWith('refs/tags/') || /^v\d/.test(t) || git(dir, ['show-ref', '--verify', `refs/tags/${t}`])) return ask(`this pushes a tag (${t})`);
    if (isProtected(t, protect, defaultBranch)) return ask(`this pushes to ${t}, a protected branch`);
  }
  return null;
}

/** A database URL pointing somewhere other than this machine. */
function remoteUrl(text: string) {
  for (const m of text.matchAll(/\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|libsql):\/\/(?:[^@\s/'"]*@)?([^:/?\s'"]+)/g)) if (!LOCAL_HOST.test(m[1])) return true;
  return false;
}

// Go mode: a database on this machine (or in a container here) is the agent's to change, wipe and
// migrate. One anywhere else still waits for a yes. Unknown counts as somewhere else.
type Where = 'local' | 'remote' | 'unknown';
/** Settings that say where a database is: DATABASE_URL, PGHOST, DB_HOST, MONGO_URI, REDIS_URL… */
const DB_WORDS = new Set(['DATABASE', 'DB', 'POSTGRES', 'POSTGRESQL', 'PG', 'PGHOST', 'MYSQL', 'MARIADB', 'MONGO', 'MONGODB', 'REDIS', 'SQL', 'SQLITE', 'LIBSQL', 'TURSO']);
const ENV_FILES = ['.env', '.env.local', '.env.development', '.env.development.local'];
const dbKey = (k: string) => k.split('_').some((w) => DB_WORDS.has(w));
/** Where one setting points, if it says. */
function placeOf(key: string, value: string): Where {
  const v = value.trim().replace(/^['"]|['"]$/g, '');
  if (!v) return 'unknown';
  const url = v.match(/^[a-z][\w+.-]*:\/\/(?:[^@\s/]*@)?(\[[^\]]+\]|[^:/?\s,]+)/i);
  if (url) return LOCAL_HOST.test(url[1]) || /\.(localhost|local|test)$/i.test(url[1]) ? 'local' : 'remote';
  if (/^(file:|sqlite:)/i.test(v) || /\.(db|sqlite3?)$/i.test(v)) return 'local';
  if (/(HOST|SERVER)$/.test(key)) return LOCAL_HOST.test(v) || v.startsWith('/') ? 'local' : 'remote';
  return 'unknown';
}
/** Where the project's database is: what the line sets, then the .env files, then this server's own environment. */
function dbWhere(dir: string | undefined, line: string): Where {
  const found: Where[] = [];
  for (const m of line.matchAll(/(?:^|[\s;&|(])([A-Z][A-Z0-9_]*)=("[^"]*"|'[^']*'|\S*)/g)) if (dbKey(m[1])) found.push(placeOf(m[1], m[2]));
  for (const m of line.matchAll(/\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|libsql):\/\/\S+/gi)) found.push(placeOf('URL', m[0]));
  const dirs = dir && dir !== LOST ? [dir, git(dir, ['rev-parse', '--show-toplevel'])].filter((d): d is string => !!d) : [];
  for (const d of [...new Set(dirs)])
    for (const f of ENV_FILES) {
      const text = readSmall(path.join(d, f));
      if (!text) continue;
      for (const l of text.split('\n')) {
        const m = l.match(/^\s*(?:export\s+)?([A-Za-z][\w]*)\s*=\s*(.*?)\s*(?:#.*)?$/);
        if (m && dbKey(m[1].toUpperCase())) found.push(placeOf(m[1].toUpperCase(), m[2]));
      }
    }
  for (const [k, v] of Object.entries(process.env)) if (v && dbKey(k)) found.push(placeOf(k, v));
  return found.includes('remote') ? 'remote' : found.includes('local') ? 'local' : 'unknown';
}
/** Where a database program connects: its host option or URL, else the settings it reads. */
function cliWhere(p: string, words: string[], ctx: Ctx, cwd: string | undefined, line: string): Where {
  const flat = words.join(' ');
  if (p === 'turso' || /\b(md|motherduck|s3|gs|https?):/i.test(p === 'duckdb' ? flat : '')) return 'remote';
  if (remoteUrl(flat.toLowerCase())) return 'remote';
  // A container on another machine.
  if (/\bDOCKER_HOST=|\s--context[\s=]|\s-H\s/.test(line) || (process.env.DOCKER_HOST && !/^unix:/.test(process.env.DOCKER_HOST))) return 'remote';
  if (SQLITE.includes(p)) return 'local';
  const host = flat.match(/(?:^|\s)(?:-h|--host)[=\s]*([^\s'"]+)/)?.[1] ?? flat.match(/:\/\/(?:[^@\s/]*@)?([^:/?\s'"]+)/)?.[1] ?? flat.match(/\bhost=([^\s'"]+)/)?.[1];
  if (host) return LOCAL_HOST.test(host) || host.startsWith('/') ? 'local' : 'remote';
  if (ctx.box) return 'local';
  // No host: the program's own default is this machine, unless a setting says otherwise.
  return dbWhere(cwd, line) === 'remote' ? 'remote' : 'local';
}
/** A SQLite file in the project: deleting it is a local database reset. */
const DB_FILE = /\.(db|sqlite3?)(-(journal|wal|shm))?$/i;
function localDbFile(target: string, cwd: string | undefined) {
  const raw = known(target, cwd);
  if (!DB_FILE.test(raw) || /[*?$`{]/.test(raw) || !cwd || cwd === LOST) return false;
  const abs = real(path.resolve(cwd, raw));
  const base = real(cwd);
  const top = git(base, ['rev-parse', '--show-toplevel']);
  return abs !== base && (inside(abs, base) || (!!top && inside(abs, real(top)))) && (!fs.existsSync(abs) || fs.statSync(abs).isFile());
}

function checkPath(p: string): Verdict {
  if (/(^|\/)\.(aws|ssh|kube|azure|netrc|pgpass)(\/|$)|\/\.config\/gcloud\/|\/\.docker\/config\.json$|(^|\/)\.env\.(prod|production)$/i.test(p))
    return { decision: 'ask', reason: 'Safety rule: this file holds credentials or production secrets. Allow reading it this time?' };
  return null;
}

// Tools from connected services (MCP) that reach clouds or databases.
const RISKY_MCP = /aws|amazon|bedrock|cloudformation|planetscale|supabase|neon|postgres|mysql|mongo|database|\bdb\b|redis|cloudflare|vercel|netlify|heroku|render|railway|gcp|google_cloud|azure|terraform|kubernetes|k8s|stripe/i;

// Go mode: looking at a connected cloud or database service (list, get, describe) goes ahead. SQL,
// anything that runs or changes, and anything that hands back a secret (a connection string) still asks.
const MCP_LOOK = new Set(['get', 'list', 'read', 'search', 'fetch', 'find', 'count', 'describe', 'view', 'lookup', 'show', 'inspect', 'status', 'check']);
const MCP_LOOK_NOT = /sql|query|execute|exec|run|connection|connect|secret|credential|password|token|key|env|migrat|create|update|insert|upsert|delete|drop|reset|restore|apply|deploy|provision|write|set|put|patch/i;
function mcpLook(tool: string) {
  const words = toolWords(tool);
  return MCP_LOOK.has(words[0] ?? '') && !MCP_LOOK_NOT.test(tool);
}

export function check(toolName: string, input: any, go = false, cwd?: string, protect?: string[], chat?: string): Verdict {
  const ctx: Ctx = { go, protect, made: madeIn(chat), project: cwd && path.isAbsolute(cwd) ? real(cwd) : undefined, chat };
  // Monitor runs a shell command too.
  if (toolName === 'Bash' || toolName === 'Monitor') return checkBash(String(input?.command ?? ''), ctx, cwd);
  if (['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName)) {
    const file = String(input?.file_path ?? input?.notebook_path ?? '');
    const v = checkPath(file);
    if (v) return v;
    // Writing over a file git doesn't have: the old version is gone for good.
    const why = toolName === 'Write' && file ? lostIfWritten(file, cwd, ctx) : null;
    return why ? ask(`this writes over ${file}: ${why}`) : null;
  }
  if (toolName === 'Grep' || toolName === 'Glob') return checkPath(String(input?.path ?? ''));
  if (toolName.startsWith('mcp__') && !toolName.startsWith('mcp__forkspace__')) {
    const [, server = '', ...more] = toolName.split('__');
    const tool = more.join('__');
    if (outwardTool(tool, input)) return { decision: 'ask', reason: `Safety rule: ${toolWords(tool).join(' ')} in ${server.replace(/^claude_ai_/, '').replace(/_/g, ' ')} can't be undone. Go ahead?` };
  }
  if (toolName.startsWith('mcp__') && RISKY_MCP.test(toolName) && !(go && mcpLook(toolName.split('__').slice(2).join('__')))) return { decision: 'ask', reason: `Safety rule: this uses a connected cloud or database service (${toolName.split('__')[1]}). Allow it this time?` };
  return null;
}

/** What the hook needs to know, read at every tool: the mode can change while a step runs. */
export interface LiveRules {
  mode?: string;
  protect?: string[];
  /** This chat's line of work: files it made itself it may write over or delete. */
  chat?: string;
}

/** The hook Forkspace attaches to every agent: runs before every tool, in every approval mode. */
export const hooksFor = (live: () => LiveRules = () => ({})): Partial<Record<'PreToolUse', HookCallbackMatcher[]>> => ({
  PreToolUse: [
    {
      hooks: [
        async (input: any): Promise<HookJSONOutput> => {
          const { mode, protect, chat } = live();
          if (chat && typeof input.cwd === 'string' && path.isAbsolute(input.cwd)) noteWorkingIn(chat, input.cwd);
          let v: Verdict;
          try {
            v = check(input.tool_name, input.tool_input, isGo(mode), input.cwd, protect, chat);
          } catch {
            // If the check itself breaks, ask rather than let it through.
            v = { decision: 'ask', reason: 'Safety check could not read this command. Allow it?' };
          }
          if (!v) return {};
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: v.decision, permissionDecisionReason: v.reason } };
        },
      ],
    },
  ],
});

export const safetyHooks = hooksFor();
