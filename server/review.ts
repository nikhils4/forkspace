import { query, tool, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { PLAIN_WORDS, askedText } from './tutor.ts';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Board, Branch, TeamBrief, TeamCheck, TeamEvidence, TeamFinding, TurnNode } from '../shared/types.ts';
import { planText } from '../shared/plan.ts';
import { SAFETY_RULES, check, safetyHooks } from './guard.ts';
import * as g from './git.ts';
import { emitLive } from './runner.ts';
import { HOME, getBoard, getBranch, getTurn, state } from './store.ts';
import { defaultBaseSync, lastReview, markReviewed, MAX_REVIEWS, workingFolder } from './reviewgate.ts';
import { rulesNote } from './teamlearn.ts';
import { docsForReview } from './projectdocs.ts';
import { LENSES, type Lens } from './reviewlens.ts';
import { keepTranscripts } from './sessions.ts';

// The review: what a pull request gets before it goes up. Pull request bots (Cursor Bugbot and the
// like) read the whole branch against its base, with the repo's own review rules, and they find what
// one general "try to break it" pass misses: two views of the same data that disagree, UI state that
// outlives what it was for, a value the caller controls trusted for access, a status or error kind
// left out. So the review does what they do, and a little more:
//   - reads the whole branch against the branch a pull request merges into, not one step
//   - reads the repo's review rules (BUGBOT.md, .cursor/rules, AGENTS.md, CLAUDE.md…) and what
//     reviewers on this repo caught lately
//   - several reviewers at once, each hunting one kind of problem, so none is skimmed
//   - then one checker that tries to prove each finding, merges repeats and drops the wrong ones.
// Used by the review tool every agent has, the Go mode push gate, and team mode's adversary.

const run = promisify(execFile);

export type Finding = TeamFinding & { fix?: string; lens?: string };

export interface ReviewResult {
  verdict: 'ship' | 'fix' | 'rethink';
  summary: string;
  /** Proven or likely, about this change, worth fixing before it goes up. */
  mustFix: Finding[];
  /** Real but minor, a guess, or not about this change. */
  setAside: Finding[];
  /** Team mode: each check in the brief, tried. */
  evidence: TeamEvidence[];
  costUsd: number;
  base: string;
  files: string[];
  /** Reviewers that couldn't finish, by what they look for: that was not checked. */
  unread: string[];
  /** Changed files the review doesn't read: lockfiles, images, build output. */
  skipped: string[];
}

export interface ReviewOpts {
  board: Board;
  cwd: string;
  /** A repo outside every Forkspace project: the board's own settings and learned rules don't apply there. */
  foreign?: boolean;
  /** Where the change starts when the repo has no base branch to compare with (no remote, no main). */
  fallbackBase?: string;
  brief?: TeamBrief;
  /** Forkspace's own checks, already run. */
  checks?: TeamCheck[];
  /** Earlier findings that were sent back to be fixed: check each really is. */
  earlier?: string[];
  /** Findings the builder thinks are wrong, with its evidence. */
  disputes?: { finding: string; why: string }[];
  /** What the person or the builder wants looked at hardest. */
  focus?: string;
  /** What the person asked for, in their words: a finding against what they asked (tests they said to skip) is no finding. */
  asked?: string[];
  /** The agent's answer to the last round of findings: which it left, and why. */
  replied?: string;
  /** Overrides the model (team mode's cheaper reviewer). */
  model?: string;
  signal?: AbortSignal;
  progress?: (line: string) => void;
  /** The files under review, once known. */
  files?: (files: string[]) => void;
  /** A reviewer opened, searched or ran something. */
  look?: (who: string, tool: string, what: string) => void;
  /** A reviewer said what it's checking. */
  think?: (who: string, text: string) => void;
  /** What the reviewers raised, before the checker. */
  raised?: (list: Finding[]) => void;
}

/** Fix before it goes up: about this change, shown or likely, and not trivial (a proven small one counts). */
// Must-fix is a real bug: high or medium, and not a guess. Low ones (a missing test, a tidy-up, a narrow
// timing gap) are set aside for the person: holding a push for them looped agents for an hour.
export const mustFix = (f: TeamFinding) => f.inScope && f.sure !== 'possible' && f.severity !== 'low';

const COMMON = `
# You are a pull request reviewer
Another agent changed this codebase and believes it is ready for a pull request. You did not write it and you owe it nothing. Your reviewers' reputation is on finding the problems the repo's bots and senior reviewers would find, before they do.
- Read the diff, then the code around every change and everything that calls it. Follow the data to where it is read again.
- Report only problems you can point at: file:line, the input or steps that trigger it, and what goes wrong. "sure": certain = you showed it (ran it, or the code plainly does it); likely = the code reads that way but you couldn't run it; possible = a guess.
- inScope: true when the problem is in this change or caused by it. A problem that was already there and this change doesn't touch is out of scope.
- fix: the smallest change that fixes it, in one sentence.
- Don't report naming, formatting or taste. Don't pad: if you find nothing real, return no findings.
- Never edit, write, move or delete files, never commit, never push.`;

// ---------- the repo's own review rules, and what its reviewers caught lately ----------

const RULE_FILES = ['BUGBOT.md', '.cursor/BUGBOT.md', 'REVIEW.md', '.github/REVIEW.md', 'AGENTS.md', 'CLAUDE.md', '.github/copilot-instructions.md', '.coderabbit.yaml', '.greptile/rules.md', 'CONTRIBUTING.md'];

function readCapped(file: string, max: number) {
  try {
    const s = fs.readFileSync(file, 'utf8');
    return s.length > max ? `${s.slice(0, max)}\n…(cut)` : s;
  } catch {
    return '';
  }
}

/** Review rules from the repo: at its root, next to the changed files (nested BUGBOT.md and the like), and Cursor's rules. */
export function repoRules(root: string, files: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  let budget = 30_000;
  const add = (rel: string) => {
    const abs = path.join(root, rel);
    if (seen.has(abs) || budget <= 0) return;
    seen.add(abs);
    const s = readCapped(abs, Math.min(8000, budget)).trim();
    if (!s) return;
    budget -= s.length;
    out.push(`## ${rel}\n${s}`);
  };
  for (const f of RULE_FILES) add(f);
  // Rules that sit nearer the change: apps/web/BUGBOT.md, packages/db/AGENTS.md…
  const dirs = new Set<string>();
  for (const f of files) for (let d = path.dirname(f); d && d !== '.'; d = path.dirname(d)) dirs.add(d);
  for (const d of [...dirs].sort((a, b) => a.length - b.length).slice(0, 60)) for (const n of ['BUGBOT.md', 'AGENTS.md', 'CLAUDE.md', '.cursor/BUGBOT.md']) add(path.join(d, n));
  // Cursor's rule files (.mdc): review guidelines and the like.
  try {
    const dir = path.join(root, '.cursor', 'rules');
    const names = fs.readdirSync(dir, { recursive: true }).map(String).filter((n) => /\.(mdc|md)$/.test(n));
    const reviewFirst = names.sort((a, b) => Number(/review|guideline|bugbot/i.test(b)) - Number(/review|guideline|bugbot/i.test(a)));
    for (const n of reviewFirst.slice(0, 12)) add(path.join('.cursor', 'rules', n));
  } catch {}
  return out.join('\n\n');
}

const HISTORY_TTL = 12 * 60 * 60 * 1000;

/** What reviewers (bots and people) flagged on this repo's recent pull requests, one line each. Cached for 12 hours. */
export async function reviewHistory(root: string): Promise<string[]> {
  const gh = async (...args: string[]) => (await run('gh', args, { cwd: root, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 })).stdout;
  let repo = '';
  try {
    repo = (await gh('repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner')).trim();
  } catch {
    return [];
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return [];
  const cache = path.join(HOME, 'review-history', `${repo.replace('/', '__')}.json`);
  try {
    const c = JSON.parse(fs.readFileSync(cache, 'utf8'));
    if (Date.now() - c.at < HISTORY_TTL && Array.isArray(c.items)) return c.items;
  } catch {}
  const items: string[] = [];
  try {
    const me = (await gh('api', 'user', '-q', '.login').catch(() => '')).trim();
    const prs = JSON.parse(await gh('api', `repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=12`)) as { number: number }[];
    for (const pr of prs.slice(0, 12)) {
      const cs = JSON.parse(await gh('api', `repos/${repo}/pulls/${pr.number}/comments?per_page=100`).catch(() => '[]')) as { user?: { login?: string }; body?: string }[];
      for (const c of cs) {
        const who = c.user?.login ?? '';
        const body = String(c.body ?? '');
        if (!body || who === me) continue;
        // Bots: their heading. People: their first sentence or two.
        const head = body.match(/^#{2,4}\s+(.+)$/m)?.[1];
        const sev = body.match(/\*\*(High|Medium|Low) Severity\*\*/)?.[1];
        const plain = body
          .replace(/<[^>]+>/g, ' ')
          .replace(/```[\s\S]*?```/g, ' ')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/[#*_`>]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        const desc = head ? plain.slice(plain.indexOf(head) + head.length).trim() : plain;
        const line = `${head ? `${head}${sev ? ` (${sev})` : ''}: ` : ''}${desc.slice(0, 220)}`;
        if (line.length > 25) items.push(line);
      }
      if (items.length >= 60) break;
    }
  } catch {}
  try {
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.writeFileSync(cache, JSON.stringify({ at: Date.now(), items }));
  } catch {}
  return items;
}

// ---------- the diff ----------

const NOISE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|go\.sum|Gemfile\.lock|composer\.lock)$|(^|\/)(\.next|coverage|node_modules)\/|\.(min\.js|map|snap|png|jpe?g|gif|webp|ico|pdf|woff2?)$/i;
/** Often build output, sometimes real code (src/build/): only left out when the repo says it's generated. */
const BUILD = /(^|\/)(dist|build)\//;

/** Of these files, the ones the repo ignores or marks as generated. */
async function generated(root: string, files: string[]) {
  const out = new Set<string>();
  for (let i = 0; i < files.length; i += 400) {
    const some = files.slice(i, i + 400);
    // check-ignore exits 1 when none is ignored.
    for (const f of (await g.git(root, '-c', 'core.quotepath=off', 'check-ignore', '--no-index', '--', ...some).catch(() => '')).split('\n')) if (f) out.add(f);
    for (const l of (await g.git(root, '-c', 'core.quotepath=off', 'check-attr', 'linguist-generated', '--', ...some).catch(() => '')).split('\n')) {
      const m = l.match(/^(.*): linguist-generated: (.*)$/);
      if (m && !/^(unspecified|unset|false)$/.test(m[2])) out.add(m[1]);
    }
  }
  return out;
}
const DIFF_BUDGET = 150_000;
/** Past this much diff, one reviewer per checklist. */
const SPLIT_AT = 80_000;

async function baseOf(root: string, fallback?: string) {
  const ref = defaultBaseSync(root);
  const at = ref ? await g.git(root, 'merge-base', ref, 'HEAD').catch(() => '') : '';
  if (at) return { ref, at };
  return fallback ? { ref: fallback, at: fallback } : { ref: 'HEAD', at: 'HEAD' };
}

// ---------- running one reviewer ----------

export const WRITES = /(^|[\s;&|])(rm|mv|cp|chmod|chown|truncate|dd|tee|sed\s+-i|git\s+(commit|push|reset|checkout|switch|clean|stash|add|restore|rebase|merge|rm|mv|tag))(\s|$)/;
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

/** A search through a whole disk, the home folder or the temp folders: one once ran for 30 minutes and held a review up. */
const WIDE = /(^|[\s;&|(])(grep|rg|ag|ack|find|fd|ls)\b[^;&|\n]*\s(\/|\/tmp|\/private\/tmp|\/var|\/private\/var|\/users|\/home|~|\$home|\/opt|\/usr)\/?(\s|$|['"])/i;

const readOnly: CanUseTool = async (name, input) => {
  if (EDIT_TOOLS.includes(name)) return { behavior: 'deny', message: 'Reviewers never edit files.' };
  if (name === 'Bash' && WIDE.test(String((input as any)?.command ?? ''))) return { behavior: 'deny', message: 'Search inside the repo only. A search through the whole disk, home or temp folders takes too long.' };
  if (check(name, input)) return { behavior: 'deny', message: 'Not allowed by Forkspace safety rules. Carry on without it.' };
  if (name === 'Bash' && WRITES.test(String((input as any)?.command ?? ''))) return { behavior: 'deny', message: 'Reviewers only read and run. Carry on without changing anything.' };
  return { behavior: 'allow', updatedInput: input };
};

const FINDING = {
  type: 'object',
  properties: {
    what: { type: 'string', description: 'What goes wrong, in one sentence.' },
    where: { type: 'string', description: 'file:line' },
    trigger: { type: 'string', description: 'The input or steps that make it go wrong.' },
    fix: { type: 'string', description: 'The smallest fix, in one sentence.' },
    sure: { type: 'string', enum: ['certain', 'likely', 'possible'] },
    severity: { type: 'string', enum: ['high', 'medium', 'low'] },
    inScope: { type: 'boolean' },
    rule: { type: 'string', description: 'The id of the Forkspace project rule it breaks (R1, R2…), if any.' },
  },
  required: ['what', 'where', 'sure', 'severity', 'inScope'],
};

const EVIDENCE = {
  type: 'array',
  description: 'One entry per check in the brief, in order, after trying it yourself.',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      status: { type: 'string', enum: ['pass', 'fail', 'unsure'] },
      proof: { type: 'string', description: 'What you ran or read, and what it showed.' },
    },
    required: ['id', 'status', 'proof'],
  },
};

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function toFinding(f: any, lens?: string): Finding {
  return {
    what: str(f?.what, 600) || 'Unnamed problem',
    where: str(f?.where, 200) || undefined,
    trigger: str(f?.trigger, 600) || undefined,
    fix: str(f?.fix, 400) || undefined,
    sure: ['certain', 'likely', 'possible'].includes(f?.sure) ? f.sure : 'possible',
    severity: ['high', 'medium', 'low'].includes(f?.severity) ? f.severity : 'medium',
    inScope: f?.inScope !== false,
    ...(/^R\d+$/.test(str(f?.rule, 8)) ? { rule: str(f?.rule, 8) } : {}),
    ...(lens ? { lens } : {}),
  };
}

/** Opus by default: the review must not miss things. FORKSPACE_REVIEW_MODEL picks another. */
const reviewModel = (o: ReviewOpts) => o.model || process.env.FORKSPACE_REVIEW_MODEL || 'opus';

/** A few names, and how many more. */
const some = (l: string[], n = 20) => `${l.slice(0, n).join(', ')}${l.length > n ? ` and ${l.length - n} more` : ''}`;

/** How long one reviewer reads before it's told to answer with what it has, and when it's stopped. */
const SOFT_MS = Number(process.env.FORKSPACE_REVIEW_MINUTES || 8) * 60_000;
const HARD_MS = SOFT_MS + 4 * 60_000;
class OutOfTime extends Error {}

/** One reviewer. One that stops on an error, or ends without an answer, gets a second go; one that ran
 * out of time doesn't, since a second go would take as long again. */
const ask: typeof askOnce = async (o, ...rest) => {
  try {
    return await askOnce(o, ...rest);
  } catch (e) {
    if (o.signal?.aborted || e instanceof OutOfTime) throw e;
    o.progress?.(`${rest[1]}: starting again`);
    return askOnce(o, ...rest);
  }
};

async function askOnce(o: ReviewOpts, root: string, label: string, system: string, prompt: string, schema: Record<string, unknown>, maxTurns: number) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  o.signal?.addEventListener('abort', stop, { once: true });
  // Told to answer now when its time or its turns run short, so what it found isn't lost to a cap:
  // from then on every tool it reaches for is refused with that, and it answers with what it has.
  let hurry = '';
  const nudge = (why: string) => (hurry ||= why);
  const timeUp = {
    hooks: [
      async (input: any) =>
        hurry && input?.tool_name !== 'StructuredOutput'
          ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: `${hurry} Stop reading now. Give your answer from what you have found so far, in the required format. Leave out what you couldn't check.` } }
          : {},
    ],
  };
  const soft = setTimeout(() => nudge(`You have used your ${Math.round(SOFT_MS / 60_000)} minutes for this review.`), SOFT_MS);
  let late = false;
  const hard = setTimeout(() => ((late = true), ctl.abort()), HARD_MS);
  try {
    const q = query({
      prompt,
      options: {
        cwd: o.cwd,
        // A reviewer's command gets a minute (two at most), so one slow command can't hold the review up.
        env: { ...process.env, BASH_DEFAULT_TIMEOUT_MS: '60000', BASH_MAX_TIMEOUT_MS: '120000' },
        // A review is never resumed, and its transcript would only clutter past-work search.
        persistSession: false, settings: keepTranscripts(),
        abortController: ctl,
        permissionMode: 'default',
        canUseTool: readOnly,
        allowedTools: ['Read', 'Grep', 'Glob'],
        disallowedTools: EDIT_TOOLS,
        systemPrompt: { type: 'preset', preset: 'claude_code', append: `${SAFETY_RULES}${system}${o.foreign ? '' : rulesNote(o.board, 'adversary')}${PLAIN_WORDS}` },
        hooks: { ...safetyHooks, PreToolUse: [timeUp, ...(safetyHooks.PreToolUse ?? [])] },
        outputFormat: { type: 'json_schema', schema },
        maxTurns,
        model: reviewModel(o),
        ...(o.board.effort ? { effort: o.board.effort } : {}),
        // Reviewing a worktree: the project's own settings and plugins still apply.
        ...(!o.foreign && path.isAbsolute(o.board.cwd ?? '') && root !== o.board.cwd ? { projectConfigRoot: o.board.cwd } : {}),
      },
    });
    let out: any = null;
    let cost = 0;
    let turns = 0;
    for await (const msg of q as AsyncIterable<any>) {
      if (msg.type === 'assistant' && !msg.parent_tool_use_id && ++turns >= maxTurns - 6) nudge(`You are near your limit of ${maxTurns} turns.`);
      if (msg.type === 'assistant' && !msg.parent_tool_use_id) {
        const blocks = msg.message?.content ?? [];
        const said = blocks.filter((b: any) => b.type === 'text' && b.text?.trim()).at(-1)?.text;
        if (said) o.think?.(label, String(said).replace(/\s+/g, ' ').trim().slice(0, 240));
        // What it opened, searched or ran: not its own answer (StructuredOutput) or other plumbing.
        for (const tool of blocks.filter((b: any) => b.type === 'tool_use' && ['Read', 'Grep', 'Glob', 'Bash', 'WebFetch', 'WebSearch'].includes(b.name))) {
          const arg = tool.input?.file_path ?? tool.input?.pattern ?? tool.input?.command ?? '';
          const what = String(arg).split(root + '/').join('').replace(/\s+/g, ' ').slice(0, 160);
          o.look?.(label, tool.name, what);
          o.progress?.(`${label}: ${tool.name} ${what}`.slice(0, 160));
        }
      }
      if (msg.type === 'result') {
        cost = msg.total_cost_usd ?? 0;
        if (msg.subtype !== 'success') throw new Error(`${label}: ${msg.errors?.join(' ') || msg.subtype}`);
        out = msg.structured_output ?? null;
      }
    }
    if (!out) throw new Error(`${label}: ended without an answer`);
    return { out, cost };
  } catch (e) {
    if (late) throw new OutOfTime(`${label}: ran out of time (${Math.round(HARD_MS / 60_000)} minutes)`);
    throw e;
  } finally {
    clearTimeout(soft);
    clearTimeout(hard);
    o.signal?.removeEventListener('abort', stop);
  }
}

// ---------- the review ----------

export async function review(o: ReviewOpts): Promise<ReviewResult> {
  const root = (await g.repoRoot(o.cwd)) ?? o.cwd;
  const base = await baseOf(root, o.fallbackBase);
  const snap = await g.snapshot(root);
  const all = await g.changedFiles(root, base.at, snap);
  const made = await generated(root, all.filter((f) => BUILD.test(f)));
  const skipped = all.filter((f) => NOISE.test(f) || made.has(f));
  // Anything in a build folder goes last, so a long diff is cut there and not in the source.
  const read = all.filter((f) => !NOISE.test(f) && !made.has(f));
  const [src, built] = [read.filter((f) => !BUILD.test(f)), read.filter((f) => BUILD.test(f))];
  const files = [...src, ...built];
  if (!files.length) {
    markReviewed(root, { base: base.at, snap, open: [] });
    return { verdict: 'ship', summary: skipped.length ? `Only files the review doesn't read have changed since ${base.ref}.` : `Nothing has changed since ${base.ref}.`, mustFix: [], setAside: [], evidence: [], costUsd: 0, base: base.ref, files: [], unread: [], skipped };
  }

  o.files?.(files);
  let diff = [await g.diffOf(root, base.at, snap, src), await g.diffOf(root, base.at, snap, built)].filter(Boolean).join('\n');
  const cut = diff.length > DIFF_BUDGET;
  if (cut) diff = diff.slice(0, DIFF_BUDGET);
  o.progress?.('Reading the repo’s review rules and what its reviewers caught lately');
  const [rules, history] = [repoRules(root, files), await reviewHistory(root).catch(() => [] as string[])];
  // Another repo's docs are its own business; this project's are read as they were at the base.
  const docs = o.foreign ? '' : await docsForReview((f) => g.git(root, 'show', `${base.at}:${path.relative(root, path.join(o.cwd, f))}`).catch(() => ''), all.map((f) => path.relative(o.cwd, path.join(root, f))));

  const context = [
    `The change: everything on this branch since ${base.ref === base.at ? base.at.slice(0, 10) : `${base.ref} (merge base ${base.at.slice(0, 10)})`}, including work not committed yet. ${files.length} files: ${files.slice(0, 80).join(', ')}${files.length > 80 ? '…' : ''}.${skipped.length ? ` Also changed, not in the diff below (lockfiles, images, generated files): ${some(skipped)}.` : ''}`,
    o.focus ? `Look hardest at: ${o.focus}` : '',
    o.asked?.length ? `What the person asked for, in their own words, oldest first, with their answers to the agent's questions. Later messages and answers can add to the task or change it: work they chose there is asked for. Judge the change against all of this. Anything they said not to do or not needed (tests, docs, a part left out) is not a finding:\n${o.asked.map((a) => `- ${a.replace(/\s+/g, ' ').slice(0, 1500)}`).join('\n')}` : '',
    o.brief ? `The brief the person approved:\n\n${briefText(o.brief)}` : '',
    o.checks?.length ? `Forkspace ran the project's checks itself:\n${o.checks.map((c) => `- \`${c.cmd}\`: ${c.skipped ? `not run (${c.skipped})` : c.ok ? 'passed' : `FAILED\n\`\`\`\n${c.tail.slice(-1200)}\n\`\`\``}`).join('\n')}` : '',
    o.earlier?.length ? `Earlier reviews sent these back to be fixed. Check each one really is:\n${o.earlier.map((e) => `- ${e}`).join('\n')}` : '',
    o.replied ? `What the agent answered to those findings (it may have left some, saying why). Judge its reasons on the evidence, the person's words above included. Don't raise a finding again it answered with evidence you can't refute:\n\n${o.replied.slice(0, 3000)}` : '',
    rules ? `# This repo's own review rules\n\n${rules}` : '',
    docs,
    history.length ? `# What reviewers on this repo flagged on recent pull requests\nThe same kinds of problems are likely here. Look for them.\n${history.slice(0, 50).map((h) => `- ${h}`).join('\n')}` : '',
    `The diff${cut ? ' (cut at 150,000 characters: read the files for the rest)' : ''}:\n\`\`\`diff\n${diff}\n\`\`\``,
  ]
    .filter(Boolean)
    .join('\n\n');

  // One reviewer with every checklist does as well as several on a normal branch, for a quarter of
  // the cost (measured on Forkspace's own 21-file change). A big branch gets one reviewer per
  // checklist, so none of them is skimmed for lack of room.
  const fit = LENSES.filter((l) => !l.when || l.when(files));
  const big = diff.length > SPLIT_AT || files.length > 40;
  const lenses: Lens[] = big ? fit : [{ id: 'all', title: 'Reviewer', hunt: fit.map((l) => `## ${l.title}\n${l.hunt}`).join('\n\n') }];
  o.progress?.(big ? `${lenses.length} reviewers reading ${files.length} files` : `Reading ${files.length} changed files`);
  const results = await Promise.allSettled(
    lenses.map((l) => {
      const briefLens = o.brief && (l.id === 'rules' || l.id === 'all');
      const schema = {
        type: 'object',
        properties: { findings: { type: 'array', maxItems: big ? 12 : 20, items: FINDING }, ...(briefLens ? { checks: EVIDENCE } : {}) },
        required: briefLens ? ['findings', 'checks'] : ['findings'],
      };
      const extra = briefLens ? '\n- Also try every check in the brief yourself and report each as pass, fail or unsure with what you ran or read. Don\'t take the builder\'s word. Did it change things the brief didn\'t ask for?' : '';
      return ask(o, root, l.title, `${COMMON}\n\n# ${big ? `Your part: ${l.title}` : 'What to hunt for'}\n${l.hunt}${extra}`, context, schema, big ? 30 : 40);
    }),
  );
  if (o.signal?.aborted) throw new Error('stopped');
  let cost = 0;
  const raw: Finding[] = [];
  let evidence: TeamEvidence[] = [];
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'rejected') return void failed.push(lenses[i].title);
    cost += r.value.cost;
    const out = r.value.out;
    for (const f of Array.isArray(out?.findings) ? out.findings : []) raw.push(toFinding(f, lenses[i].id));
    if (Array.isArray(out?.checks) && o.brief) {
      const ids = new Set(o.brief.checks.map((c) => c.id));
      evidence = out.checks
        .map((e: any) => ({ id: str(e?.id, 12), status: (['pass', 'fail', 'unsure'].includes(e?.status) ? e.status : 'unsure') as TeamEvidence['status'], proof: str(e?.proof, 1500) }))
        .filter((e: TeamEvidence) => ids.has(e.id));
    }
  });
  if (failed.length === lenses.length) throw new Error(`no reviewer finished (${String((results[0] as PromiseRejectedResult).reason?.message ?? '').slice(0, 200)})`);

  // The checker: one fresh look at every finding, trying to prove it, before anything goes back.
  let verdict: ReviewResult['verdict'] = 'ship';
  let summary = '';
  let checked: Finding[] = [];
  if (raw.length || o.disputes?.length) {
    o.raised?.(raw);
    o.progress?.(`Checking ${raw.length} ${raw.length === 1 ? 'finding' : 'findings'}`);
    const list = raw.map((f, i) => `F${i + 1} [${f.lens}, ${f.severity}, ${f.sure}${f.inScope ? '' : ', out of scope'}] ${f.what}${f.where ? ` (${f.where})` : ''}${f.trigger ? `\n   Trigger: ${f.trigger}` : ''}${f.fix ? `\n   Fix: ${f.fix}` : ''}`).join('\n');
    const disputes = o.disputes?.length ? `\n\nThe builder disputes these earlier findings. Judge each on the evidence. A dispute that holds drops it; one that doesn't stays, say why:\n${o.disputes.map((d) => `- "${d.finding}": ${d.why}`).join('\n')}` : '';
    const verifySchema = {
      type: 'object',
      properties: {
        verdict: { type: 'string', enum: ['ship', 'fix', 'rethink'] },
        summary: { type: 'string', description: 'One or two plain sentences: how the change stands.' },
        findings: {
          type: 'array',
          description: 'The findings that hold, after merging repeats. Leave out any you showed are wrong.',
          maxItems: 20,
          items: { ...FINDING, properties: { ...FINDING.properties, from: { type: 'string', description: 'Which F numbers this covers, like "F2, F7".' } } },
        },
      },
      required: ['verdict', 'summary', 'findings'],
    };
    const system = `${COMMON}

# Your part: the checker
Several reviewers each looked for one kind of problem. Reviewers paid to find problems also report some that aren't real. Before anything goes back to the builder, you check every finding:
- Open the code at each one and follow it. Where you can, show it: run the test, run the code with the trigger. Then rate sure again: certain only if you showed it.
- Drop findings you show are wrong (the case is handled elsewhere, the input can't happen, the code doesn't read that way). Keep the ones that hold, even if you'd have missed them yourself.
- Merge findings that are the same problem into one, and say which F numbers it covers.
- Rate severity for what it does to users or data: high = wrong data, a security hole, a crash or a broken build; medium = a real bug in a narrower case; low = minor.
- verdict: ship (nothing real left to fix), fix (real problems the builder can fix), rethink (the approach itself is wrong).`;
    const { out, cost: c } = await ask(o, root, 'Checker', system, `${context}\n\n# The findings to check\n${list || '(none: only the disputes below)'}${disputes}`, verifySchema, 30);
    cost += c;
    verdict = ['ship', 'fix', 'rethink'].includes(out?.verdict) ? out.verdict : 'fix';
    summary = str(out?.summary, 600);
    checked = (Array.isArray(out?.findings) ? out.findings : []).map((f: any) => {
      const from = str(f?.from, 60).match(/F(\d+)/)?.[1];
      return toFinding(f, from ? raw[Number(from) - 1]?.lens : undefined);
    });
  }
  // A check nobody tried says so, instead of standing there without a word.
  if (o.brief) {
    const tried = new Map(evidence.map((e) => [e.id, e]));
    evidence = o.brief.checks.map((c) => tried.get(c.id) ?? { id: c.id, status: 'unsure', proof: 'No reviewer tried this one.' });
  }
  // A check in the brief that doesn't hold is always a must-fix.
  for (const e of evidence)
    if (e.status === 'fail' && !checked.some((f) => f.what.includes(e.id)))
      checked.push({ what: `${e.id} doesn't hold: ${e.proof || 'the reviewer could not show it'}`, sure: 'certain', severity: 'high', inScope: true, lens: 'rules' });

  const rank = (f: Finding) => ({ high: 0, medium: 1, low: 2 })[f.severity] * 3 + ({ certain: 0, likely: 1, possible: 2 })[f.sure];
  checked.sort((a, b) => rank(a) - rank(b));
  const must = checked.filter(mustFix);
  const aside = checked.filter((f) => !mustFix(f));
  if (!must.length && verdict === 'fix') verdict = 'ship';
  if ((must.length || failed.length) && verdict === 'ship') verdict = 'fix';
  if (!summary) summary = must.length ? `${must.length} to fix before this goes up.` : failed.length ? 'Nothing to fix in what was reviewed.' : 'Nothing to fix found.';
  if (failed.length) summary += ` Not reviewed, because the reviewer couldn't finish: ${failed.join(', ')}.`;
  markReviewed(root, { base: base.at, snap, open: verdict === 'rethink' && !must.length ? [summary] : [...must.map((f) => `${f.what}${f.where ? ` (${f.where})` : ''}`), ...failed.map((f) => `Not reviewed yet: ${f}. Its reviewer couldn't finish, so run the review again`)] });
  return { verdict, summary, mustFix: must, setAside: aside, evidence, costUsd: cost, base: base.ref, files, unread: failed, skipped };
}

export function briefText(b: TeamBrief) {
  return [
    `Goal: ${b.goal}`,
    b.approach.length ? `Approach:\n${b.approach.map((a) => `- ${a}`).join('\n')}` : '',
    `Checks that prove it's done:\n${b.checks.map((c) => `${c.id}. ${c.text}${c.how ? ` (show it: ${c.how})` : ''}`).join('\n')}`,
    b.outOfScope.length ? `Out of scope, leave alone:\n${b.outOfScope.map((a) => `- ${a}`).join('\n')}` : '',
    b.assumptions?.length ? `Assumed, and accepted by the person with the brief:\n${b.assumptions.map((a) => `- ${a}`).join('\n')}` : '',
    b.risks?.length ? `What must not break:\n${b.risks.map((a) => `- ${a}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The review as the agent reads it: what to fix, with where, how it breaks and the fix. */
export function reviewText(r: ReviewResult) {
  const one = (f: Finding, i: number) =>
    `${i + 1}. [${f.severity}, ${f.sure}] ${f.what}${f.where ? `\n   Where: ${f.where}` : ''}${f.trigger ? `\n   How it breaks: ${f.trigger}` : ''}${f.fix ? `\n   Fix: ${f.fix}` : ''}${f.rule ? `\n   Breaks project rule ${f.rule}` : ''}`;
  const parts = [`Review of ${r.files.length} changed ${r.files.length === 1 ? 'file' : 'files'} against ${r.base}. Verdict: ${r.verdict}. ${r.summary}`];
  if (r.mustFix.length) parts.push(`Fix before this goes up:\n${r.mustFix.map(one).join('\n')}`);
  if (r.setAside.length) parts.push(`Set aside (minor, a guess, or not about this change). Mention them to the person in your report. Don't fix them now and don't review again for them:\n${r.setAside.map(one).join('\n')}`);
  if (r.skipped.length) parts.push(`Changed but not read (lockfiles, images, generated files): ${some(r.skipped)}.`);
  if (r.unread.length) parts.push(`Not reviewed: ${r.unread.join(', ')}. The reviewer couldn't finish, twice. This is not a clean review: run review_changes again before you push, and if it still can't finish, tell the person what wasn't checked.`);
  if (r.verdict === 'rethink') parts.push('The reviewers think the approach itself is wrong. Stop and tell the person before building more.');
  else if (r.mustFix.length)
    parts.push("Fix each one, then push or open the pull request. Don't run review_changes again to check your fixes: Forkspace lets the fix round go up. If you think one is wrong, say why in your report instead of fixing it.");
  else if (!r.unread.length) parts.push('Clean. You can push or open the pull request.');
  return parts.join('\n\n');
}

const inside = (dir: string, parent: string) => dir === parent || dir.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/** The folders a chat works in: its own, then the other projects of its task. */
export function taskFolders(board: Board, branch: Branch | undefined): { cwd: string; board: Board }[] {
  const out = [{ cwd: branch?.cwd ?? board.cwd, board }];
  for (const a of branch?.also ?? []) {
    const b = getBoard(a.boardId);
    if (b) out.push({ cwd: a.cwd, board: b });
  }
  return out;
}

export type ReviewTarget = { cwd: string; board: Board; foreign?: boolean } | { error: string };

/** What review_changes reads: the folder it was given, else the one the agent is working in now, else
 *  the chat's own. Each repo goes with its own project, so its rules and settings apply. */
export async function reviewTarget(board: Board, branch: Branch | undefined, folder?: string): Promise<ReviewTarget> {
  const places = taskFolders(board, branch);
  const own = places[0];
  const given = folder?.trim().replace(/^~(?=$|\/)/, () => os.homedir());
  // A relative folder ('.') is from where the agent is now, as in its own shell.
  const now = branch ? workingFolder(branch.id) : undefined;
  const asked = given ? path.resolve(now ?? own.cwd, given) : now;
  if (!asked) return own;
  if (!fs.existsSync(asked)) return given ? { error: `There's no folder ${asked}.` } : own;
  const root = await g.repoRoot(asked);
  if (!root) return given ? { error: `${asked} isn't in a git repo, so it has no change to review.` } : own;
  // The deepest of this task's folders that holds it; else the task folder that is this repo (a
  // monorepo project lives in a subfolder of it); else any project of yours.
  const deepest = (list: { cwd: string; board: Board }[]) => list.filter((p) => inside(asked, p.cwd)).sort((a, b) => b.cwd.length - a.cwd.length)[0];
  // A folder path inside a project can still be a repo of its own (a clone in vendor/): that repo is reviewed.
  const mine = deepest(places);
  if (mine && (await g.repoRoot(mine.cwd)) === root) return mine;
  for (const p of places) if ((await g.repoRoot(p.cwd)) === root) return p;
  const other = deepest(state.boards.filter((b) => !b.home && path.isAbsolute(b.cwd)).map((b) => ({ cwd: b.cwd, board: b })));
  if (other && (await g.repoRoot(other.cwd)) === root) return other;
  return { cwd: root, board, foreign: true };
}

/** Changed files on a repo's branch against what a pull request would merge into, uncommitted work included. */
async function changedIn(dir: string): Promise<number> {
  const root = await g.repoRoot(dir);
  if (!root) return 0;
  const base = await baseOf(root);
  return (await g.changedFiles(root, base.at, await g.snapshot(root))).length;
}

/** What the person asked for in this thread, oldest first: their own messages (with the ones sent while
 * it worked), and their answers to the agent's questions, since a request is often settled there ("build
 * the docs one"). Not the messages Forkspace sent itself. The first message always stays: it's the task. */
export function askedFor(node: TurnNode) {
  const steps: TurnNode[] = [];
  for (let n: TurnNode | undefined = node; n; n = n.parentId ? getTurn(n.parentId) : undefined) steps.unshift(n);
  const out: string[] = [];
  let task = -1;
  for (const n of steps) {
    // A step Forkspace started (the review's findings, a PR fix, a team round): its prompt isn't theirs,
    // but what they typed while it worked is.
    if (!n.fromReview && !n.forPr && !n.teamRole && n.prompt.trim()) {
      if (task < 0) task = out.length;
      out.push(n.prompt);
    }
    // Build it: the plan they approved is what they asked for.
    const parent = n.plan === 'build' && n.parentId ? getTurn(n.parentId) : undefined;
    const plan = parent ? planText(parent) : '';
    if (plan) out.push(`The plan the person approved:\n${plan}`);
    // In the order it happened, each on its own so a long first message can't push them past the cut.
    for (const e of n.events) {
      // An answer typed in the chat is also in the question's result: said once, there. (Chats from before
      // answers were tagged may say one twice; guessing from the words would drop real follow-ups.)
      if (e.t === 'you' && !e.answer && e.text.trim()) out.push(e.text);
      // The answer first: each item is cut at 1500 characters, and the options matter least.
      if (e.t === 'tool' && e.name === 'AskUserQuestion' && e.result && !e.isError) out.push(`The person answered the agent's question: ${String(e.result).trim()}\n${askedText(e.input)}`);
    }
  }
  // Too many: the task (the first thing they asked) and the newest.
  if (out.length <= 8) return out;
  const keep = task >= 0 && task < out.length - 7 ? [out[task]] : [];
  return [...keep, ...out.slice(-(8 - keep.length))];
}

/** This step is the person's own, and their message asks for a review. */
function personAsked(node: TurnNode) {
  if (node.fromReview || node.forPr || node.teamRole) return false;
  const typed = [node.prompt, ...node.events.filter((e) => e.t === 'you').map((e) => (e as any).text ?? '')].join('\n');
  return /\breview/i.test(typed);
}

/** The tool every agent has: review the whole branch the way the pull request's reviewers will. */
export function reviewTool(me: TurnNode) {
  return tool(
    'review_changes',
    'Review everything on this branch against the branch a pull request would merge into, before it goes up: several reviewers at once (logic and data, security and access, screens and state, running it for real, the repo\'s review rules and tests), each finding then checked. Takes a few minutes. Run it once before you push or open a pull request. After it, fix what it says must be fixed and push. Do not run it again to check your fixes. It never edits files. It reviews one git repo: the folder you give, else the one you are working in now. In a task across several repos, review each one you changed, and push each only after its own review is clean.',
    {
      folder: z.string().optional().describe('The repo to review, as a path (any folder inside it). Leave out to review the folder you are working in now.'),
      focus: z.string().optional().describe('What to look at hardest, if anything (a risky part, what the person is worried about)'),
      disputes: z
        .array(z.object({ finding: z.string().describe('The finding, as the last review worded it'), why: z.string().describe('Your evidence it is wrong: what you ran or read') }))
        .optional()
        .describe('Findings from the last review you think are wrong. The checker judges each on your evidence.'),
    },
    async (a, extra: any) => {
      const board = getBoard(me.boardId);
      const branch = me.branchId ? getBranch(me.branchId) : undefined;
      if (!board) return { content: [{ type: 'text' as const, text: 'This project is gone.' }], isError: true };
      const at = await reviewTarget(board, branch, a.folder);
      if ('error' in at) return { content: [{ type: 'text' as const, text: at.error }], isError: true };
      // Enough reviews on this branch: another one mostly finds problems in the last fixes. Unless the
      // person asked for a review in this step.
      const root = (await g.repoRoot(at.cwd).catch(() => undefined)) ?? at.cwd;
      const mark = lastReview(root);
      if (mark && mark.reviews >= MAX_REVIEWS && mark.base === (await baseOf(root).catch(() => undefined))?.at && !personAsked(me))
        return { content: [{ type: 'text' as const, text: `Not run: this branch has had ${mark.reviews} reviews already, and more rounds mostly find problems in their own fixes. Push or open the pull request now. In your report, list anything from the last review you didn't fix so the person can decide.` }] };
      // Its progress shows under the call in the chat while it reads, like a command's output.
      const call = [...(getTurn(me.id)?.events ?? [])].reverse().find((e) => e.t === 'tool' && /review_changes$/.test(e.name) && e.result == null);
      const said: string[] = [];
      let shown = 0;
      let later: NodeJS.Timeout | undefined;
      const say = (line: string) => {
        said.push(line);
        if (said.length > 40) said.shift();
        if (!call || call.t !== 'tool') return;
        clearTimeout(later);
        const wait = 400 - (Date.now() - shown);
        if (wait > 0) return void (later = setTimeout(() => say(said.pop()!), wait));
        shown = Date.now();
        emitLive(me.id, call.id, said.join('\n'));
      };
      const files = (f: string[]) => say(`Reviewing ${f.length} ${f.length === 1 ? 'file' : 'files'}: ${f.slice(0, 12).join(', ')}${f.length > 12 ? ` and ${f.length - 12} more` : ''}`);
      const raised = (l: Finding[]) => say(`Raised ${l.length}. The checker is trying each:\n${l.map((f) => `  ${f.severity}: ${f.what}`).join('\n')}`);
      try {
        const r = await review({ board: at.board, cwd: at.cwd, foreign: at.foreign, focus: a.focus, disputes: a.disputes, asked: askedFor(me), signal: extra?.signal, progress: say, files, raised }).finally(() => {
          clearTimeout(later);
          if (call && call.t === 'tool') emitLive(me.id, call.id, null);
        });
        let text = `Reviewed ${at.cwd}.\n\n${reviewText(r)}`;
        // Nothing here, but the task changed other repos: say which, so the agent reviews those.
        if (!r.files.length) {
          const others = [];
          for (const p of taskFolders(board, branch)) {
            if (p.cwd === at.cwd) continue;
            const n = await changedIn(p.cwd).catch(() => 0);
            if (n) others.push(`${p.board.name} (${p.cwd}): ${n} changed ${n === 1 ? 'file' : 'files'}`);
          }
          if (others.length) text += `\n\nThis task's other repos have changes. Review each with the folder set to it:\n${others.map((o) => `- ${o}`).join('\n')}`;
        }
        return { content: [{ type: 'text' as const, text }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: `The review couldn't finish: ${String(e?.message ?? e).slice(0, 400)}` }], isError: true };
      }
    },
  );
}
