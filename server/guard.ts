import type { HookCallbackMatcher, HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_PROTECTED } from '../shared/types.ts';
import { pushGate } from './reviewgate.ts';

// Safety nets every agent runs with, on every board, whatever its approval mode (even "approve
// everything"). Three kinds:
//   - never:  refused outright (pushing code anywhere). The agent hands you the command instead.
//   - ask:    paused for your yes or no on the card (commits, AWS and other clouds, databases that
//             aren't on this machine, secrets, and anything destructive that can't be undone).
//             A board's "always allow" can't skip these, and neither can Go mode.
//   - rules:  told to the agent up front, so it rarely gets as far as being stopped.

// Commits and pull requests are the person's own: no "Co-Authored-By: Claude" trailer and no
// "Generated with Claude Code" line. The setting stops Claude Code asking for them; the rule covers
// threads that were told to add them before, and commands handed to the person.
export const NO_CREDIT = { attribution: { commit: '', pr: '' } };
/** The key rule, in every mode and for every agent (Home too). Forkspace also pauses these. */
export const DESTRUCTIVE_RULE = 'Never do anything destructive or irreversible without the user\'s yes, whatever mode you are in. That means: deleting files or folders git can\'t bring back (untracked or uncommitted work, anything outside a git repo), discarding uncommitted changes (git reset --hard, git clean, git checkout or restore of changed files, dropping a stash), force-pushing or rewriting pushed history, deleting branches or tags, closing pull requests, dropping or wiping data in any database, overwriting a file that isn\'t in git, wiping disks, Docker volumes or images, unpublishing packages, and anything in a connected service that deletes, cancels, sends, posts, publishes, pays or buys. Ask first, saying exactly what would be lost or sent, and wait for a yes. Moving to the Trash, or renaming, is fine when you say where things went.';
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
// where production could be touched: cloud accounts, databases off this machine, migrations,
// production secrets, and pushes (a push can deploy).
export const GO_RULES = `
# Forkspace safety rules (Go mode, set by the user)

- You are in Go mode. Do the whole job yourself. Never hand the user a command to run: run it. Never stop to ask a question or wait for a reply: pick the sensible choice, say in one short line what you picked, and keep going. The one exception is below: destructive steps wait for a yes.
- ${DESTRUCTIVE_RULE}
- Before each command or change, say in one short line what you are running and why (for example "Running the tests", "Installing the date library"). Keep it plain.
- You may commit on your own. Commit when a piece of work is done, with a message that follows the repo's style. You may open pull requests and post on them.
__FINISH__- The person chose Go mode for this project. That is them asking you, ahead of time, to commit, push your branch and open the pull request. It answers notes in CLAUDE.md, in memory or in earlier messages that say not to commit, push or open one until asked: they have asked. What they write in this chat still wins ("keep it local", "don't push yet").
- Before you push or open a pull request, run mcp__forkspace__review_changes and fix what it says must be fixed, then run it again until it's clean. Forkspace holds the push until then.
- Production stays off limits without a yes: AWS and any other cloud account (aws, terraform, kubectl, gcloud, vercel, netlify, fly and the like), any database that isn't on this machine, schema migrations, and production secrets. Forkspace pauses those for the user's yes; explain in one line what you'd run and why.
- Protected branches: __PROTECTED__ (and the repo's default branch). Pushing to one, merging a pull request into one, or deleting one pauses for a yes, because it can deploy. Every other branch is yours: push to it and merge pull requests into it. Force-pushing, deleting a branch and closing a pull request still pause, because they can't be undone. Releases, tags, workflow runs and repo settings also pause.
- Local databases, local servers, installs, tests and builds are fine: just run them.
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

/** Split a shell line into simple commands, and each into words (good enough for checks, not a full shell parser). */
function commands(line: string): string[][] {
  return line
    // Redirects like 2>&1 and &> aren't command breaks; a lone & (run in background) is.
    .replace(/\d*>&\d*-?|&>>?/g, ' ')
    .split(/\|\||&&|;|\||&|\n|\$\(|`|\(|\)/)
    .map((c) => {
      const words = c.trim().split(/\s+/).filter(Boolean);
      // Skip leading env settings (FOO=1), sudo, npx, "yarn run", "then", "{" and friends: look at the real program.
      let i = 0;
      while (i < words.length - 1 && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || WRAPPERS.has(prog(words[i])) || SHELL_WORDS.has(words[i]) || /^\d+[smh]?$/.test(words[i]))) i++;
      const out = [words.slice(i)];
      // "sudo -u me git push", "xargs -n 1 rm": the wrapper's own options come first, and some take a value.
      if (i && WRAPPERS.has(prog(words[i - 1])) && words[i].startsWith('-')) for (let j = i + 1, n = 0; j < words.length && n < 4; j++) if (!words[j].startsWith('-')) (out.push(words.slice(j)), n++);
      return out;
    })
    .flat()
    .filter((c) => c.length);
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
/** `x=push; git $x`: put back what the line itself says a name stands for. */
function filledIn(line: string) {
  const vars = new Map<string, string>();
  for (const m of line.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"$`\n]*"|'[^'\n]*'|[^\s;&|()"'$`]+)/g)) vars.set(m[1], m[2].replace(/^["']|["']$/g, ''));
  return vars.size ? line.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => vars.get(a ?? b) ?? all) : line;
}
/** Quotes and backslashes inside a word don't change what runs: \git, "push", g'i't. */
const bare = (w: string) => w.replace(/["'\\]/g, '');
const WRAPPERS = new Set(['sudo', 'env', 'command', 'exec', 'time', 'nice', 'nohup', 'timeout', 'npx', 'bunx', 'pnpx', 'dotenv', 'aws-vault', 'doppler', 'yarn', 'pnpm', 'npm', 'bun', 'run', 'dlx', '--', '-y', '--yes', 'builtin', 'xargs', 'setsid', 'stdbuf', 'caffeinate', 'doas', 'arch', 'script']);
const prog = (w: string) => w.replace(/^\\/, '').replace(/["']/g, '').replace(/^.*\//, '');

/**
 * The words of a commit message or a pull request aren't commands. Without this, a description with a
 * line like "Render the total" or \`vercel\` in it reads as a cloud command and pauses. Only plain
 * words are blanked: quoted text the shell would still run something in is left to be checked.
 */
function withoutProse(line: string) {
  if (!/\b(gh\s+(pr|issue)|git\b[^\n]*\bcommit)\b/.test(line)) return line;
  return line
    .replace(/"\$\(cat <<-?\s*(['"])(\w+)\1[ \t]*\n[\s\S]*?\n\s*\2\s*\n?\s*\)"/g, '"words"')
    .replace(/(\s(?:-m|-b|-t|--message|--body|--title)(?:\s+|=))'[^']*'(?=\s|$|[;&|)])/g, "$1'words'")
    .replace(/(\s(?:-m|-b|-t|--message|--body|--title)(?:\s+|=))"(?:[^"\\`$]|\\[\s\S]|\$(?![({]))*"(?=\s|$|[;&|)])/g, '$1"words"');
}

function checkBash(whole: string, go = false, cwd?: string, protect?: string[]): Verdict {
  const asTyped = withoutProse(whole.replace(/\\\r?\n/g, ' '));
  const line = filledIn(asTyped);
  const text = line.toLowerCase();
  // What a shell is handed in quotes runs as it stands: read it as a line of its own.
  for (const m of line.matchAll(RUNS_INNER)) {
    const v = checkBash(m[2], go, cwd, protect);
    if (v) return v;
  }
  const plain = unquoted(line);
  if (UNSEEN.some((re) => re.test(plain))) return { decision: 'ask', reason: 'Safety rule: this hands a shell commands the safety check can’t read first. Allow it this time?' };
  if (/(?:^|[\s;&|({])(?:\S*\/)?(?:git|gh)\s+(?:--?[a-z][\w-]*\s+)*[$`]/.test(plain.replace(/\s-[Cc]\s+\S+/g, ' '))) return { decision: 'ask', reason: 'Safety rule: this git command is put together as it runs, so the safety check can’t tell what it does. Allow it this time?' };
  const hidden = plain.match(/(?:^|[;&|\n({])\s*(?:(?:if|then|else|elif|while|until|do|!|sudo|command|exec)\s+)*(\$(?:\w+|\{\w+\}))[ \t]+[\w-]/)?.[1];
  if (hidden) return { decision: 'ask', reason: `Safety rule: the safety check can’t tell which program ${hidden} is. Allow it this time?` };
  // With names filled in, and as typed: filling in only ever adds a reason to pause.
  for (const words of line === asTyped ? commands(line) : [...commands(line), ...commands(asTyped)]) {
    const p = prog(words[0]);
    const rest = words.slice(1).map((w) => bare(w).toLowerCase());
    // This command alone, so one harmless command on the line can't vouch for another.
    const cmd = [p, ...rest].join(' ');
    // A command run inside "bash -c '…'" or "eval …": check what's inside it too.
    const dashC = rest.findIndex((w) => /^-[a-z]*c$/.test(w));
    if ((SHELLS.includes(p) && dashC >= 0) || p === 'eval') {
      const inner = words.slice(p === 'eval' ? 1 : dashC + 2).join(' ').replace(/^["']|["']$/g, '');
      const v = checkBash(inner, go, cwd, protect);
      if (v) return v;
      continue;
    }
    // Follow "cd dir && git push" so the branch check looks at the right repo.
    if (p === 'cd' && cwd && words[1]) cwd = path.resolve(cwd, words[1].replace(/^["']|["']$/g, '').replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
    // Destructive and can't be undone: paused in every mode, Go included.
    const harm = (p === 'rm' || p === 'unlink') && /\bxargs\b/.test(plain) && !rest.some((w) => !w.startsWith('-')) ? { decision: 'ask' as const, reason: 'Safety rule: this deletes whatever files it’s handed. That can\'t be undone. Go ahead?' } : destructive(p, words, rest, cwd, go);
    if (harm) return harm;
    // Watching CI ties the agent up for minutes and holds back the person's messages. Forkspace
    // watches a PR's checks itself, so the agent checks once and moves on.
    if (p === 'gh' && (rest.includes('--watch') || (rest[0] === 'run' && rest[1] === 'watch')))
      return { decision: 'deny', reason: 'Forkspace rule: don’t wait on CI, it blocks the person’s messages. Forkspace watches the PR checks and shows them. Check once with `gh pr checks <number>` (no --watch), say where things stand, and stop.' };
    if (p === 'git') {
      // Skip git's own options (-C dir, -c key=val, --git-dir=...) to find the subcommand.
      let i = 0;
      while (i < rest.length && rest[i].startsWith('-')) i += rest[i] === '-c' || rest[i] === '-C' ? 2 : 1;
      const sub = rest[i];
      if (sub === 'push' && go) {
        const dir = words.includes('-C') ? path.resolve(cwd ?? '.', words[words.indexOf('-C') + 1]) : cwd;
        const v = checkPush(words.slice(words.findIndex((w) => w === 'push') + 1), dir, protect);
        if (v) return v;
        // A push to a feature branch goes up once Forkspace's review has read it all, clean.
        const r = pushGate(dir);
        if (r) return r;
        continue;
      }
      if (sub === 'push')
        return { decision: 'deny', reason: 'Safety rule: agents never push. Give the user the exact push command to run instead, starting with cd and the full path of this folder.' };
      if (sub === 'commit' && !go) return { decision: 'ask', reason: 'Safety rule: agents don’t commit on their own. Allow this commit?' };
      if (sub === 'remote' && /\b(add|set-url)\b/.test(rest.join(' '))) return { decision: 'ask', reason: 'Safety rule: changing where this repo pushes to. Allow?' };
    }
    if (p === 'gh') {
      const sub = rest.slice(0, 2).join(' ');
      // Talking on a pull request (a comment, a review reply) is the user's to allow each time.
      // Changing GitHub itself (merging, closing, releases, repo settings) stays refused.
      if (go && /^pr (create|ready)/.test(sub)) {
        const r = pushGate(cwd);
        if (r) return r;
        continue;
      }
      if (go && sub === 'pr close') return { decision: 'ask', reason: 'Safety rule: closing a pull request can’t be undone cleanly. Close it?' };
      if (go && /^(pr (edit|comment|review|reopen)|run (rerun|cancel))/.test(sub)) continue;
      // Merging goes ahead unless the pull request lands on a protected branch.
      if (go && sub === 'pr merge') {
        const orig = words.slice(1);
        const repoAt = orig.findIndex((w) => w === '-R' || w === '--repo');
        const repo = repoAt >= 0 ? ['-R', orig[repoAt + 1]] : [];
        const target = orig.slice(2).find((w, i, a) => !w.startsWith('-') && !['-R', '--repo', '-t', '--subject', '-b', '--body', '--match-head-commit', '-A', '--author-email', '-F', '--body-file'].includes(a[i - 1] ?? ''));
        const base = prBase(['pr', 'view', ...(target ? [target.replace(/^["']|["']$/g, '')] : []), ...repo, '--json', 'baseRefName', '-q', '.baseRefName'], cwd);
        if (!base) return { decision: 'ask', reason: 'Go mode: couldn’t tell which branch this pull request merges into. Merge it?' };
        if (isProtected(base, protect, defaultOf(cwd))) return { decision: 'ask', reason: `Go mode: this merges into ${base}, a protected branch. Merge it?` };
        continue;
      }
      if (go && /^(release (create|upload|delete|edit)|repo (create|delete|edit|fork|sync|rename|archive)|workflow run|secret|variable)/.test(sub))
        return { decision: 'ask', reason: 'Go mode: this changes GitHub in a way that can reach production. Allow it?' };
      // gh api: a write is any -X POST/PUT/PATCH/DELETE, or fields given with no method (gh then POSTs).
      const method = cmd.match(/(?:-x|--method)[=\s]+(\w+)/)?.[1] ?? (/(^|\s)(-f|-F|--field|--raw-field|--input)(\s|=|$)/i.test([p, ...words.slice(1)].join(' ')) ? 'post' : 'get');
      const endpoint = (rest.slice(1).find((w) => !w.startsWith('-') && /^\/?(repos\/|graphql$)/.test(w)) ?? '').replace(/^\//, '');
      // GraphQL always POSTs; it only writes when the query is a mutation.
      const write = rest[0] === 'api' && method !== 'get' && (endpoint !== 'graphql' || /\bmutation\b|query=@/.test(text));
      // Go mode: working on a pull request goes ahead (opening it, editing it, replying, resolving
      // threads, reviewers, labels). Merging, closing, deleting and moving refs pause.
      if (go && write) {
        if (endpoint === 'graphql') {
          const names = [...text.matchAll(/\b(\w+)\s*\(\s*input\s*:/g)].map((m) => m[1]);
          if (names.length && names.every((n) => PR_MUTATIONS.has(n))) continue;
        } else if ((method === 'post' || method === 'patch') && PR_REST.test(endpoint) && !/\bstate=/.test(text)) continue;
        else if (method === 'put' && /^repos\/[^/]+\/[^/]+\/pulls\/\d+\/merge$/.test(endpoint)) {
          const raw = rest.slice(1).find((w) => w.replace(/^\//, '') === endpoint) ?? endpoint;
          const orig = words.find((w) => w.toLowerCase() === raw) ?? raw;
          const base = prBase(['api', orig.replace(/\/merge$/, ''), '-q', '.base.ref'], cwd);
          if (base && !isProtected(base, protect, defaultOf(cwd))) continue;
        }
        return { decision: 'ask', reason: 'Go mode: this changes GitHub beyond working on a pull request (merging, closing, deleting). Allow it?' };
      }
      if (/^pr (comment|review)/.test(sub)) return { decision: 'ask', reason: 'Safety rule: this posts on the pull request as you. Allow it?' };
      if (/^(pr (create|merge|ready|close|reopen|edit)|release (create|upload|delete|edit)|repo (create|delete|edit|fork|sync|rename|archive)|workflow run|run (rerun|cancel)|secret|variable)/.test(sub))
        return { decision: 'deny', reason: 'Safety rule: agents never push or change GitHub. Give the user the exact gh command to run instead.' };
      if (write) {
        // Replying on review comments or threads: ask. Deleting, or any other write: refused.
        if ((/\/(comments|replies|reviews)$/.test(endpoint) || endpoint === 'graphql') && method !== 'delete') return { decision: 'ask', reason: 'Safety rule: this posts on the pull request as you. Allow it?' };
        return { decision: 'deny', reason: 'Safety rule: agents never change GitHub. Give the user the command instead.' };
      }
    }
    if (CLOUD_CLIS.includes(p)) return { decision: 'ask', reason: `Safety rule: this uses a cloud account (${p}). Allow it this time?` };
    if (DB_CLIS.includes(p)) {
      const host = text.match(/(?:-h|--host)[=\s]+([^\s'"]+)/)?.[1];
      if (!host || !LOCAL_HOST.test(host) || /postgres|mysql|mongodb|redis/.test(text) && remoteUrl(text)) return { decision: 'ask', reason: `Safety rule: this connects to a database (${p}). Allow it this time?` };
    }
    // Migrations and schema pushes against whatever the env points at.
    const joined = [p, ...rest].join(' ');
    if (/\b(prisma (migrate (deploy|reset|resolve)|db (push|execute|seed))|drizzle-kit (push|migrate|drop)|knex migrate|sequelize db:|typeorm (migration:run|schema:(sync|drop))|rails db:|rake db:|alembic (upgrade|downgrade)|flyway|liquibase)\b/.test(joined))
      return { decision: 'ask', reason: 'Safety rule: this changes a database schema or data. Allow it this time?' };
  }
  // Secrets and cloud credentials, however they're read.
  if (/(^|[\s'"=/])(~|\$home|\/users\/[^/\s]+|\/home\/[^/\s]+)\/\.(aws|ssh|kube|docker\/config|config\/gcloud|azure|netrc|pgpass)\b/.test(text) || /\.env\.(prod|production)\b/.test(text))
    return { decision: 'ask', reason: 'Safety rule: this reads credentials or production secrets. Allow it this time?' };
  if (remoteUrl(text)) return { decision: 'ask', reason: 'Safety rule: this connects to a database that isn’t on this machine. Allow it this time?' };
  return null;
}

// ---- destructive, can't be undone ----

/** Build output and caches: safe to delete, the next build makes them again. */
const DISPOSABLE = new Set(['node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vite', '.parcel-cache', '.cache', 'coverage', '.nyc_output', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'target', 'deriveddata', '.gradle', '.expo', '.angular', 'storybook-static', '.eslintcache', '.tsbuildinfo', 'tsconfig.tsbuildinfo']);
const TEMP = () => [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'].map((d) => {
  try {
    return fs.realpathSync(d);
  } catch {
    return d;
  }
});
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

/** Why deleting this path would lose something for good, or null when git or a rebuild brings it back. */
function lostIfDeleted(target: string, cwd?: string): string | null {
  const raw = target.replace(/^["']|["']$/g, '');
  if (/[*?$`{]|^~[^/]/.test(raw)) return `can't tell what ${raw} covers`;
  const abs = real(path.resolve(cwd ?? process.cwd(), raw.replace(/^~(?=$|\/)/, os.homedir())));
  if (TEMP().some((t) => inside(abs, t))) return null;
  if (!fs.existsSync(abs)) return null;
  if (abs === os.homedir() || abs === '/' || abs.split(path.sep).length < 3) return `${abs} is a top level folder`;
  const base = cwd ? real(cwd) : '';
  if (!base || !inside(abs, base)) return `${raw} is outside the project folder`;
  if (fs.existsSync(path.join(abs, '.git'))) return `${raw} is a whole git repository, history included`;
  if (abs.slice(base.length).split(path.sep).some((s) => DISPOSABLE.has(s.toLowerCase()))) return null;
  const root = git(base, ['rev-parse', '--show-toplevel']);
  if (!root) return `${raw} isn't in git, so it can't be brought back`;
  const status = git(base, ['status', '--porcelain', '--ignored', '--untracked-files=all', '--', abs]);
  if (!status) return null; // tracked and unchanged: git has it
  if (/^\?\?/m.test(status)) return `${raw} has files git doesn't track yet`;
  if (/^!!/m.test(status)) return `${raw} has files git ignores (like .env), so git can't bring them back`;
  return `${raw} has changes that aren't committed`;
}

function destructive(p: string, words: string[], rest: string[], cwd: string | undefined, go: boolean): Verdict {
  const ask = (why: string): Verdict => ({ decision: 'ask', reason: `Safety rule: ${why}. That can't be undone. Go ahead?` });
  if (p === 'rm' || p === 'unlink') {
    const args = words.slice(1).map((w) => w.replace(/^["']|["']$/g, ''));
    const end = args.indexOf('--');
    const targets = args.filter((a, i) => (end >= 0 && i > end) || (!a.startsWith('-') && (end < 0 || i < end)));
    for (const t of targets) {
      const why = lostIfDeleted(t, cwd);
      if (why) return ask(`this deletes ${t}: ${why}`);
    }
    return null;
  }
  if (p === 'find' && (rest.includes('-delete') || (rest.includes('-exec') && /\brm\b/.test(rest.join(' '))) || rest.includes('-execdir'))) return ask('this deletes every file find matches');
  if (['shred', 'srm', 'dd', 'wipefs', 'fdisk', 'sfdisk', 'parted'].includes(p) || p.startsWith('mkfs')) return ask(`${p} can overwrite or wipe a disk or file`);
  if (p === 'diskutil' && /^(erase|zero|secureerase|partitiondisk|reformat|apfs)/.test(rest[0] ?? '') && !/^(list|info)/.test(rest[1] ?? '')) return ask('this erases or repartitions a disk');
  if (p === 'crontab' && rest.includes('-r')) return ask('this removes your whole crontab');
  if (['docker', 'podman', 'docker-compose'].includes(p)) {
    const r = rest.filter((w) => !w.startsWith('-'));
    const all = rest.join(' ');
    if (['rm', 'rmi'].includes(r[0]) || (r[0] === 'system' && r[1] === 'prune') || (['volume', 'image', 'container', 'network', 'builder', 'buildx'].includes(r[0]) && ['rm', 'prune', 'remove'].includes(r[1])) || (/\bdown\b/.test(all) && /(^|\s)(-v|--volumes)\b/.test(all)))
      return ask('this deletes Docker containers, images or volumes, and the data in them');
  }
  if (p === 'unpublish' || (['cargo', 'gem'].includes(p) && rest[0] === 'yank') || (p === 'npm' && rest[0] === 'unpublish')) return ask('this unpublishes a package other people may depend on');
  const sql = words.join(' ').toLowerCase();
  if ((DB_CLIS.includes(p) || ['sqlite3', 'sqlite', 'duckdb', 'turso'].includes(p)) && /\b(drop\s+(table|database|schema|index|view|collection|user)|truncate\s+(table\s+)?\w|delete\s+from|dropdatabase|\.drop\s*\(|flushall|flushdb|\bdel\b)/.test(sql))
    return ask('this deletes data from a database');
  if (p === 'git') {
    let i = 0;
    while (i < rest.length && rest[i].startsWith('-')) i += rest[i] === '-c' || rest[i] === '-C' ? 2 : 1;
    const s = rest[i];
    const a = rest.slice(i + 1);
    const flag = (re: RegExp) => a.some((w) => re.test(w));
    if (s === 'reset' && flag(/^--(hard|merge|keep)$/)) return ask('git reset --hard throws away uncommitted changes');
    if (s === 'clean' && flag(/^-[a-z]*f|^--force$/) && !flag(/^-[a-z]*n|^--dry-run$/)) return ask('git clean deletes files git doesn’t track');
    if (s === 'checkout' && (a.includes('--') || a.includes('.') || flag(/^(-f|--force)$/)) && !flag(/^-[bB]$/)) return ask('this checkout throws away uncommitted changes');
    if (s === 'restore' && !(flag(/^(-S|--staged)$/) && !flag(/^(-W|--worktree)$/))) return ask('git restore throws away uncommitted changes');
    if (s === 'stash' && ['drop', 'clear'].includes(a[0])) return ask('this deletes stashed work');
    if (s === 'branch' && flag(/^(-d|-D|--delete)$/)) return ask('this deletes a branch');
    if (s === 'tag' && flag(/^(-d|--delete)$/)) return ask('this deletes a tag');
    if (s === 'rm' && flag(/^(-f|--force)$/)) return ask('git rm -f deletes files along with their uncommitted changes');
    if (s === 'worktree' && a[0] === 'remove' && flag(/^(-f|--force)$/)) return ask('this deletes a worktree with its uncommitted changes');
    if ((s === 'reflog' && a[0] === 'expire') || (s === 'gc' && flag(/^--prune/)) || s === 'filter-branch' || s === 'filter-repo' || (s === 'update-ref' && flag(/^-d$/))) return ask('this rewrites or prunes git history');
    if (s === 'push' && go) {
      if (flag(/^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror)$/) || a.some((w) => /^\+/.test(w))) return ask('a force-push overwrites history on the remote');
      if (flag(/^(-d|--delete)$/) || a.some((w) => /^:./.test(w))) return ask('this deletes a branch or tag on the remote');
    }
  }
  if (p === 'gh') {
    const s2 = rest.slice(0, 2).join(' ');
    if (/^(repo delete|release delete|issue delete|run delete|cache delete|gist delete|label delete|secret delete|variable delete|ssh-key delete|gpg-key delete)/.test(s2)) return ask(`gh ${s2} deletes it for good`);
    if (rest[0] === 'api' && /(?:-x|--method)[=\s]+delete/i.test(rest.join(' '))) return ask('this deletes something on GitHub');
  }
  return null;
}

/** Tools from connected services that delete, cancel, send, post or pay: paused for a yes. */
const OUTWARD_MCP = /(^|[_-])(delete|remove|destroy|drop|purge|erase|wipe|trash|revoke|unpublish|uninstall|cancel|refund|void|archive|send|forward|reply|post|publish|pay|charge|purchase|transfer|submit|deploy)([_-]|$)/i;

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
  for (const m of text.matchAll(/\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss):\/\/(?:[^@\s/'"]*@)?([^:/?\s'"]+)/g)) if (!LOCAL_HOST.test(m[1])) return true;
  return false;
}

function checkPath(p: string): Verdict {
  if (/(^|\/)\.(aws|ssh|kube|azure|netrc|pgpass)(\/|$)|\/\.config\/gcloud\/|\/\.docker\/config\.json$|(^|\/)\.env\.(prod|production)$/i.test(p))
    return { decision: 'ask', reason: 'Safety rule: this file holds credentials or production secrets. Allow reading it this time?' };
  return null;
}

// Tools from connected services (MCP) that reach clouds or databases.
const RISKY_MCP = /aws|amazon|bedrock|cloudformation|planetscale|supabase|neon|postgres|mysql|mongo|database|\bdb\b|redis|cloudflare|vercel|netlify|heroku|render|railway|gcp|google_cloud|azure|terraform|kubernetes|k8s|stripe/i;

export function check(toolName: string, input: any, go = false, cwd?: string, protect?: string[]): Verdict {
  if (toolName === 'Bash') return checkBash(String(input?.command ?? ''), go, cwd, protect);
  if (['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName)) {
    const file = String(input?.file_path ?? input?.notebook_path ?? '');
    const v = checkPath(file);
    if (v) return v;
    // Writing over a file git doesn't have: the old version is gone for good.
    if (toolName === 'Write' && file && fs.existsSync(file) && fs.statSync(file).size > 0) {
      const dir = path.dirname(path.resolve(cwd ?? process.cwd(), file));
      if (!TEMP().some((t) => inside(real(dir), t)) && !git(dir, ['rev-parse', '--show-toplevel']))
        return { decision: 'ask', reason: `Safety rule: this writes over ${file}, which isn't in git, so the old version can't be brought back. Go ahead?` };
    }
    return null;
  }
  if (toolName === 'Grep' || toolName === 'Glob') return checkPath(String(input?.path ?? ''));
  if (toolName.startsWith('mcp__') && !toolName.startsWith('mcp__forkspace__')) {
    const [, server = '', tool = ''] = toolName.split('__');
    if (OUTWARD_MCP.test(tool)) return { decision: 'ask', reason: `Safety rule: ${tool.replace(/_/g, ' ')} in ${server.replace(/^claude_ai_/, '').replace(/_/g, ' ')} can't be undone. Go ahead?` };
  }
  if (toolName.startsWith('mcp__') && RISKY_MCP.test(toolName)) return { decision: 'ask', reason: `Safety rule: this uses a connected cloud or database service (${toolName.split('__')[1]}). Allow it this time?` };
  return null;
}

/** What the hook needs to know, read at every tool: the mode can change while a step runs. */
export interface LiveRules {
  mode?: string;
  protect?: string[];
}

/** The hook Forkspace attaches to every agent: runs before every tool, in every approval mode. */
export const hooksFor = (live: () => LiveRules = () => ({})): Partial<Record<'PreToolUse', HookCallbackMatcher[]>> => ({
  PreToolUse: [
    {
      hooks: [
        async (input: any): Promise<HookJSONOutput> => {
          const { mode, protect } = live();
          let v: Verdict;
          try {
            v = check(input.tool_name, input.tool_input, isGo(mode), input.cwd, protect);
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
