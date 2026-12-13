import type { HookCallbackMatcher, HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { DEFAULT_PROTECTED } from '../shared/types.ts';
import { pushGate } from './reviewgate.ts';

// Safety nets every agent runs with, on every board, whatever its approval mode (even "approve
// everything"). Three kinds:
//   - never:  refused outright (pushing code anywhere). The agent hands you the command instead.
//   - ask:    paused for your yes or no on the card (commits, AWS and other clouds, databases that
//             aren't on this machine, secrets). A board's "always allow" can't skip these.
//   - rules:  told to the agent up front, so it rarely gets as far as being stopped.

// Commits and pull requests are the person's own: no "Co-Authored-By: Claude" trailer and no
// "Generated with Claude Code" line. The setting stops Claude Code asking for them; the rule covers
// threads that were told to add them before, and commands handed to the person.
export const NO_CREDIT = { attribution: { commit: '', pr: '' } };
const NO_CREDIT_RULE = 'Never credit yourself. No "Co-Authored-By: Claude" line (or any other trailer or line crediting Claude or an AI as author) in a commit message, and no "Generated with Claude Code" line in a pull request. Earlier instructions to add them no longer apply.';

export const SAFETY_RULES = `
# Forkspace safety rules (always on, set by the user)

- Never push. Do not run \`git push\`, \`gh pr create\`, \`gh pr merge\` or anything else that sends code to a remote. (Posting a comment or a review reply on a pull request is fine: Forkspace asks the user first.) When the work is ready, run mcp__forkspace__review_changes and fix what it says must be fixed, then end with the exact commands for the user to run themselves (commit, push, open the PR), filled in with real values.
- Never commit on your own. Do not run \`git commit\`. Leave the changes uncommitted and give the user the exact \`git add\` / \`git commit -m "..."\` commands, with a message that follows the repo's style.
- Never touch AWS or any other cloud account (aws, terraform, cdk, pulumi, kubectl, gcloud, az, vercel, netlify, fly, heroku and the like), and never connect to a production or other remote database, unless the user has explicitly said yes for this task. Ask first and explain what you would run and why. Local databases for development and tests are fine.
- Never read or print secrets (credential files, production .env files, API keys). If you need one, ask the user.
- ${NO_CREDIT_RULE} This covers the commands you give the user too.
- Forkspace enforces these rules: refused or paused commands are not a bug. Don't try to work around them (aliases, scripts, other tools); give the user the command instead.
`.trim();

// Go mode: agents do the whole job themselves (commands, commits, pull requests) and stop only
// where production could be touched: cloud accounts, databases off this machine, migrations,
// production secrets, and pushes (a push can deploy).
export const GO_RULES = `
# Forkspace safety rules (Go mode, set by the user)

- You are in Go mode. Do the whole job yourself. Never hand the user a command to run: run it. Never stop to ask a question or wait for a reply: pick the sensible choice, say in one short line what you picked, and keep going.
- Before each command or change, say in one short line what you are running and why (for example "Running the tests", "Installing the date library"). Keep it plain.
- You may commit on your own. Commit when a piece of work is done, with a message that follows the repo's style. You may open pull requests and post on them.
- Before you push or open a pull request, run mcp__forkspace__review_changes and fix what it says must be fixed, then run it again until it's clean. Forkspace holds the push until then.
- Production stays off limits without a yes: AWS and any other cloud account (aws, terraform, kubectl, gcloud, vercel, netlify, fly and the like), any database that isn't on this machine, schema migrations, and production secrets. Forkspace pauses those for the user's yes; explain in one line what you'd run and why.
- Protected branches: __PROTECTED__ (and the repo's default branch). Pushing to one, merging a pull request into one, or deleting one pauses for a yes, because it can deploy. Every other branch is yours: push, force-push, merge pull requests into it, close pull requests and delete branches freely. Releases, tags, workflow runs and repo settings also pause.
- Local databases, local servers, installs, tests and builds are fine: just run them.
- ${NO_CREDIT_RULE}
- Earlier messages in this thread may have followed stricter rules (no commits, hand commands to the user). Those no longer apply: Go mode is on now.
- Forkspace enforces these rules: paused commands are not a bug. Don't try to work around them.
`.trim();

export const isGo = (mode?: string) => mode === 'go';
/** What the SDK gets: Go runs like full access, with Forkspace's production checks on top. */
export const sdkMode = <M extends string>(mode: M) => (mode === 'go' ? 'bypassPermissions' : mode) as Exclude<M, 'go'>;
export const rulesFor = (mode?: string, protect?: string[]) => (isGo(mode) ? GO_RULES.replace('__PROTECTED__', protectList(protect).join(', ')) : SAFETY_RULES);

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
      // Skip leading env settings (FOO=1), sudo, npx, "yarn run" and friends: look at the real program.
      let i = 0;
      while (i < words.length - 1 && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || WRAPPERS.has(words[i]) || /^\d+[smh]?$/.test(words[i]))) i++;
      return words.slice(i);
    })
    .filter((c) => c.length);
}
const WRAPPERS = new Set(['sudo', 'env', 'command', 'exec', 'time', 'nice', 'nohup', 'timeout', 'npx', 'bunx', 'pnpx', 'dotenv', 'aws-vault', 'doppler', 'yarn', 'pnpm', 'npm', 'bun', 'run', 'dlx', '--', '-y', '--yes']);
const prog = (w: string) => w.replace(/^.*\//, '').replace(/^["']|["']$/g, '');

function checkBash(line: string, go = false, cwd?: string, protect?: string[]): Verdict {
  const text = line.toLowerCase();
  for (const words of commands(line)) {
    const p = prog(words[0]);
    const rest = words.slice(1).map((w) => w.toLowerCase());
    // This command alone, so one harmless command on the line can't vouch for another.
    const cmd = [p, ...rest].join(' ');
    // A command run inside "bash -c '…'" or "eval …": check what's inside it too.
    const dashC = rest.indexOf('-c');
    if ((['sh', 'bash', 'zsh', 'dash'].includes(p) && dashC >= 0) || p === 'eval') {
      const inner = words.slice(p === 'eval' ? 1 : dashC + 2).join(' ').replace(/^["']|["']$/g, '');
      const v = checkBash(inner, go, cwd, protect);
      if (v) return v;
      continue;
    }
    // Follow "cd dir && git push" so the branch check looks at the right repo.
    if (p === 'cd' && cwd && words[1]) cwd = path.resolve(cwd, words[1].replace(/^["']|["']$/g, '').replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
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
        return { decision: 'deny', reason: 'Safety rule: agents never push. Give the user the exact push command to run instead.' };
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
      if (go && /^(pr (edit|comment|review|reopen|close)|run (rerun|cancel))/.test(sub)) continue;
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
        } else if (method === 'delete' && /^repos\/[^/]+\/[^/]+\/git\/refs\/heads\/.+$/.test(endpoint)) {
          const branch = endpoint.replace(/^repos\/[^/]+\/[^/]+\/git\/refs\/heads\//, '');
          if (!isProtected(branch, protect, defaultOf(cwd))) continue;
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
  if (['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName)) return checkPath(String(input?.file_path ?? input?.notebook_path ?? ''));
  if (toolName === 'Grep' || toolName === 'Glob') return checkPath(String(input?.path ?? ''));
  if (toolName.startsWith('mcp__') && RISKY_MCP.test(toolName)) return { decision: 'ask', reason: `Safety rule: this uses a connected cloud or database service (${toolName.split('__')[1]}). Allow it this time?` };
  return null;
}

/** The hook Forkspace attaches to every agent: runs before every tool, in every approval mode. */
export const hooksFor = (mode?: string, protect?: string[]): Partial<Record<'PreToolUse', HookCallbackMatcher[]>> => ({
  PreToolUse: [
    {
      hooks: [
        async (input: any): Promise<HookJSONOutput> => {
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
