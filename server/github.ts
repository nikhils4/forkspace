import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Branch, PrInfo, PrItem, ServerMsg, TurnNode } from '../shared/types.ts';
import { cleanMarkup } from '../shared/pr.ts';
import { prsOf } from '../shared/stage.ts';
import * as g from './git.ts';
import { prOwner } from './prline.ts';
import { getBoard, getBranch, getTurn, save, state } from './store.ts';

// Each branch can carry the GitHub pull request its work went into. Forkspace finds it on its own
// (a PR link the agent printed, or an open PR for the worktree's git branch), or you paste one.
// Then it keeps reading it with your `gh` login: failing checks, open review threads from bug bots
// and from people, merge conflicts. With nothing left, the branch shows as ready to merge.

const run = promisify(execFile);
const PR_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/;
const POLL_MS = Number(process.env.FORKSPACE_PR_POLL_MS) || 2 * 60_000;
const FIND_MS = 5 * 60_000;
const QUIET_DAYS = 14;

let emit: (m: ServerMsg) => void = () => {};
export const setPrEmit = (fn: (m: ServerMsg) => void) => (emit = fn);
let afterRead: (b: Branch) => void = () => {};
/** Called after each good read of a branch's pull request (Team mode fixes new failures on its own). */
export const setPrHook = (fn: (b: Branch) => void) => (afterRead = fn);
const push = (b: Branch) => emit({ type: 'branch', branch: b });

let ghOk: boolean | null = null;
let ghAskedAt = 0;
async function gh(cwd: string, ...args: string[]) {
  const { stdout } = await run('gh', args, { cwd, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}
/** Is the GitHub CLI installed and signed in? A yes is kept; a no is asked again a minute later
 * (offline at start, a login fixed since). `gh auth token` only looks at the account in use, where
 * `gh auth status` fails when any other saved account has an expired login. */
async function haveGh() {
  if (ghOk || (ghOk === false && Date.now() - ghAskedAt < 60_000)) return ghOk;
  ghAskedAt = Date.now();
  ghOk = await run('gh', ['auth', 'token'], { timeout: 10_000 }).then(
    () => true,
    () => false,
  );
  return ghOk;
}

export const parsePrUrl = (s: string) => {
  const m = s.match(PR_URL);
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]), url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}` } : null;
};

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR']);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
/** A comment without badges, hidden markers and footers. Code in it stays as written. A bot's folded extras go too. */
const tidy = (s: string, bot = false) => cleanMarkup(s, '', bot).replace(/\n{3,}/g, '\n\n').trim();

/** First real line of a comment, as a one-line title. */
const firstLine = (body: string, fallback: string) =>
  clip((body.split('\n').find((l) => l.trim() && !/^\s*(```|~~~)/.test(l)) ?? fallback).replace(/^[#>*\-\s]+/, '').replace(/\*\*/g, '').trim() || fallback, 140);

const CHECKS = `nodes{
    __typename ... on CheckRun{name status conclusion detailsUrl startedAt completedAt checkSuite{workflowRun{workflow{name}}}}
    ... on StatusContext{context state targetUrl createdAt}} pageInfo{hasNextPage endCursor}`;
// Threads come newest last, so they're read from the end: past the limit, the oldest are the ones left out.
const THREADS = `nodes{id isResolved isOutdated path line comments(first:1){nodes{author{__typename login} body url createdAt}} latest:comments(last:30){nodes{author{__typename login} body url createdAt}}} pageInfo{hasPreviousPage startCursor}`;
const QUERY = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){
  number url title body state mergedAt isDraft mergeable mergeStateStatus baseRefName reviewDecision headRefName headRefOid isCrossRepository headRepository{nameWithOwner} author{login}
  commits(last:1){nodes{commit{oid committedDate statusCheckRollup{state contexts(first:100){${CHECKS}}}}}}
  reviewThreads(last:100){${THREADS}}
  comments(last:100){nodes{author{__typename login} body url createdAt}}
  reviews(last:100){nodes{author{__typename login} body url state submittedAt}}
}}}`;
const MORE_CHECKS = `query($o:String!,$r:String!,$c:GitObjectID!,$at:String!){repository(owner:$o,name:$r){object(oid:$c){... on Commit{statusCheckRollup{contexts(first:100,after:$at){${CHECKS}}}}}}}`;
const MORE_THREADS = `query($o:String!,$r:String!,$n:Int!,$at:String!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(last:100,before:$at){${THREADS}}}}}`;
/** Pages of 100 read at most, of checks and of review threads. Past that the pull request says it wasn't read in full. */
const CHECK_PAGES = 5;
const THREAD_PAGES = 3;

const isBot = (a: any) => a?.__typename === 'Bot' || /\bbot\b|\[bot\]$/i.test(a?.login ?? '');

/** The longest one comment, one conversation and the description are kept. */
const COMMENT = 4000;
const THREAD = 6000;
const ABOUT = 3000;
/** The most open items kept on a pull request. */
const ITEMS = 60;

/** A whole conversation, oldest first. Too long: the start and the newest stay, what's between is cut. */
function talk(all: any[]) {
  const said = all.map((c) => `${c.author?.login ?? 'someone'}: ${clip(tidy(c.body ?? '', isBot(c.author)), 2000)}`);
  const [first, ...rest] = said;
  const kept: string[] = [];
  let room = THREAD - first.length;
  for (const s of rest.reverse()) {
    if (kept.length && s.length > room) break;
    kept.unshift(s);
    room -= s.length;
  }
  const cut = rest.length - kept.length;
  return [first, ...(cut ? [`(${cut} more in between, on GitHub)`] : []), ...kept].join('\n\n');
}

/** An approval that only says so ("LGTM"), not something to decide on. */
const onlyYes = (r: any, body: string) => r.state === 'APPROVED' && body.length < 60 && !body.includes('?');

/** What makes an item the same one next time. A conflict or a failing check belongs to the commit it
 * was seen on, so the same trouble on a newer commit is new trouble. */
export const prKey = (it: PrItem, sha?: string) => `${it.kind}|${it.url ?? ''}|${it.title}${sha && (it.kind === 'conflict' || it.kind === 'check') ? `@${sha}` : ''}`;
export const isComment = (i: PrItem) => i.kind === 'comment' || i.kind === 'bug';
/** Is it in this list of keys? A comment is the same one by its link, however its first line reads now. */
export const hasKey = (keys: string[] | undefined, it: PrItem, sha?: string) =>
  !!keys && (isComment(it) && it.url ? keys.some((k) => k.startsWith(`${it.kind}|${it.url}|`)) : keys.includes(prKey(it, sha)));
/** Keys with these items added. Checks and conflicts of older commits go: they can't come up again. */
export const addKeys = (keys: string[], items: PrItem[], sha?: string) =>
  [...new Set([...keys.filter((k) => !sha || !/^(conflict|check)\|/.test(k) || k.endsWith(`@${sha}`)), ...items.map((i) => prKey(i, sha))])].slice(-1000);

/** Read a pull request from GitHub and boil it down to what still needs doing. prev: the last read,
 * so a conflict GitHub is still working out and comments nobody has handled yet aren't dropped.
 * autoFix: false where fixing on its own is off for the project. */
export async function readPr(url: string, cwd: string, prev?: PrInfo, autoFix = true): Promise<PrInfo> {
  const ref = parsePrUrl(url);
  if (!ref) throw new Error('That is not a GitHub pull request link.');
  const ask = async (query: string, ...vars: string[]) => JSON.parse(await gh(cwd, 'api', 'graphql', '-f', `query=${query}`, '-f', `o=${ref.owner}`, '-f', `r=${ref.repo}`, ...vars))?.data?.repository;
  const pr = (await ask(QUERY, '-F', `n=${ref.number}`))?.pullRequest;
  if (!pr) throw new Error('GitHub did not return that pull request.');

  // A page that can't be read leaves hasNextPage standing, and the pull request then says so.
  const commit = pr.commits?.nodes?.[0]?.commit;
  const checks = commit?.statusCheckRollup?.contexts;
  for (let i = 1; i < CHECK_PAGES && pr.state === 'OPEN' && checks?.pageInfo?.hasNextPage; i++) {
    const next = (await ask(MORE_CHECKS, '-f', `c=${commit.oid}`, '-f', `at=${checks.pageInfo.endCursor}`).catch(() => null))?.object?.statusCheckRollup?.contexts;
    if (!next) break;
    checks.nodes.push(...next.nodes);
    checks.pageInfo = next.pageInfo;
  }
  const threads = pr.reviewThreads;
  for (let i = 1; i < THREAD_PAGES && pr.state === 'OPEN' && threads?.pageInfo?.hasPreviousPage; i++) {
    const next = (await ask(MORE_THREADS, '-F', `n=${ref.number}`, '-f', `at=${threads.pageInfo.startCursor}`).catch(() => null))?.pullRequest?.reviewThreads;
    if (!next) break;
    threads.nodes.unshift(...next.nodes);
    threads.pageInfo = next.pageInfo;
  }
  return boilPr(pr, prev, autoFix);
}

/** GitHub's answer, boiled down. Apart from readPr so it can be checked without GitHub. */
export function boilPr(pr: any, prev?: PrInfo, autoFix = true): PrInfo {
  let items: PrItem[] = [];
  const last = pr.commits?.nodes?.[0]?.commit;
  const rollup = last?.statusCheckRollup;
  // A check that was re-run stays in the list next to its new run, so the old failure would still
  // count. Keep only the latest run of each check, the way GitHub's own page (and gh pr checks) do.
  const latest = new Map<string, any>();
  const when = (c: any) => Date.parse(c.startedAt ?? c.completedAt ?? c.createdAt ?? '') || 0;
  const isBad = (c: any) => FAILED.has(c.conclusion ?? c.state ?? '');
  for (const c of (rollup?.contexts?.nodes ?? []) as any[]) {
    const key = c.__typename === 'CheckRun' ? `${c.checkSuite?.workflowRun?.workflow?.name ?? ''}/${c.name}` : `status/${c.context}`;
    const had = latest.get(key);
    if (!had || when(c) >= when(had)) latest.set(key, c);
  }
  // GitHub's own verdict for the commit wins when it says everything passed.
  const allGreen = rollup?.state === 'SUCCESS';
  const checks = { failing: 0, pending: 0, passing: 0 };
  for (const c of latest.values()) {
    const name = c.name ?? c.context ?? 'check';
    const done = c.__typename === 'CheckRun' ? c.status === 'COMPLETED' : c.state !== 'PENDING' && c.state !== 'EXPECTED';
    const bad = !allGreen && isBad(c);
    if (!done) checks.pending++;
    else if (bad) {
      checks.failing++;
      items.push({ kind: 'check', title: name, url: c.detailsUrl ?? c.targetUrl });
    } else checks.passing++;
  }
  // GitHub says something failed and it isn't among what was read: never call that ready.
  const hiddenFailure = (rollup?.state === 'FAILURE' || rollup?.state === 'ERROR') && !((rollup.contexts?.nodes ?? []) as any[]).some(isBad);
  const unread = (!allGreen && rollup?.contexts?.pageInfo?.hasNextPage) || hiddenFailure ? 'checks' : pr.reviewThreads?.pageInfo?.hasPreviousPage ? 'comments' : undefined;

  let bugs = 0;
  let comments = 0;
  const since = last?.committedDate ? Date.parse(last.committedDate) : 0;
  const c0 = prev?.chase;
  // A comment older than the newest commit is dealt with, unless it's still waiting for your answer, or
  // it came in while being chased and was never handled. A commit landing settles nothing by itself.
  const stays = (it: PrItem, at: number, from: number | undefined) => hasKey(c0?.waits, it) || (!!from && at > from && !hasKey(c0?.handled, it));
  // Every thread still open on GitHub, handled or not: a repo can refuse to merge until they're resolved.
  let unresolved = 0;
  for (const t of pr.reviewThreads?.nodes ?? []) {
    if (t.isResolved) continue;
    unresolved++;
    const first = t.comments?.nodes?.[0];
    if (!first) continue;
    const all = (t.latest?.nodes ?? []) as any[];
    // Someone answered in the thread ("still not right"): that reply is the newest thing to deal with.
    const reply = all.filter((x) => x.url !== first.url && x.author?.login !== pr.author?.login && !isBot(x.author)).pop();
    const c = reply ?? first;
    const bot = isBot(c.author);
    const body = tidy(c.body ?? '', bot);
    const full = reply ? `${clip(body, COMMENT - 600)}\n(In reply to ${first.author?.login ?? 'a reviewer'}: ${clip(tidy(first.body ?? '', isBot(first.author)), 500)})` : body;
    const later = all.filter((x) => x.url !== first.url);
    const item: PrItem = { kind: bot ? 'bug' : 'comment', title: firstLine(body, 'Review comment'), body: clip(full, COMMENT), path: t.path, line: t.line ?? undefined, url: c.url, who: c.author?.login, thread: later.length ? talk([first, ...later]) : undefined, moved: t.isOutdated || undefined, threadId: t.id || undefined };
    if (t.isOutdated) {
      // The lines changed since. That alone doesn't answer it, but the author writing back after it does.
      const at = Date.parse(c.createdAt);
      const answered = later.at(-1)?.author?.login === pr.author?.login && later.at(-1)?.url !== c.url;
      if (answered || !(at > since || stays(item, at, c0?.kept))) continue;
    }
    bot ? bugs++ : comments++;
    items.push(item);
  }
  // Comments on the PR itself (not on a line) from people, since the last push. Bots' status posts
  // (deploy previews and the like) are left out; your own comments too.
  // What a reviewer wrote in the summary of their review counts the same: often it's the only place that says why.
  const reviews = ((pr.reviews?.nodes ?? []) as any[])
    .filter((r) => ['CHANGES_REQUESTED', 'COMMENTED', 'APPROVED'].includes(r.state) && r.submittedAt)
    .map((r) => ({ ...r, createdAt: r.submittedAt, review: r.state === 'CHANGES_REQUESTED' ? 'changes' : 'comment' }));
  for (const c of [...(pr.comments?.nodes ?? []), ...reviews]) {
    if (c.author?.__typename === 'Bot' || c.author?.login === pr.author?.login) continue;
    const body = tidy(c.body ?? '');
    if (c.review && (!body || onlyYes(c, body))) continue;
    const item: PrItem = { kind: 'comment', title: firstLine(body, 'Comment'), body: clip(body, COMMENT), url: c.url, who: c.author?.login, review: c.review };
    const at = Date.parse(c.createdAt);
    if (at <= since && !stays(item, at, autoFix ? c0?.from : c0?.kept)) continue;
    comments++;
    items.push(item);
  }
  // Right after a push GitHub says UNKNOWN while it works it out: on the same commit, what it last said stands.
  const conflicts = pr.mergeable === 'CONFLICTING' || (pr.mergeable === 'UNKNOWN' && pr.state === 'OPEN' && !!prev?.conflicts && prev.sha === pr.headRefOid);
  const changesRequested = pr.reviewDecision === 'CHANGES_REQUESTED';
  // GitHub's own "can it merge?" says blocked. Repos that use rulesets leave reviewDecision empty
  // instead of REVIEW_REQUIRED, so with no open thread to explain it, it's an approval it's missing.
  // Right after a push GitHub says UNKNOWN while it works it out: what it last said stands.
  const unsure = pr.state === 'OPEN' && pr.mergeStateStatus === 'UNKNOWN';
  // Only while the review decision is the same: an approval that just came in clears it.
  const same = (pr.reviewDecision === 'APPROVED') === !!prev?.approved;
  const blocked = (pr.state === 'OPEN' && pr.mergeStateStatus === 'BLOCKED') || (unsure && same && !!(prev?.needsApproval || (prev?.toResolve && unresolved) || prev?.blocked));
  // Running or failing checks block it too: only once they're through is a block an approval it's missing.
  const needsApproval = pr.reviewDecision === 'REVIEW_REQUIRED' || (blocked && !pr.reviewDecision && !unresolved && !checks.pending && !checks.failing);
  if (conflicts) items.unshift({ kind: 'conflict', title: 'Merge conflicts with the base branch' });
  if (changesRequested) items.unshift({ kind: 'changes', title: 'A reviewer asked for changes' });
  // Too many to keep: what nobody has dealt with goes first, so the rest gets its turn on a later read.
  const found = items.length;
  if (found > ITEMS) {
    const old = (i: PrItem) => Number(hasKey(c0?.handled, i, pr.headRefOid) && !hasKey(c0?.waits, i));
    const order = (i: PrItem) => (i.kind === 'conflict' || i.kind === 'changes' ? 0 : 1 + old(i) * 4 + (hasKey(c0?.waits, i) ? 0 : i.kind === 'comment' ? 1 : i.kind === 'check' ? 2 : 3));
    items = [...items].sort((a, b) => order(a) - order(b)).slice(0, ITEMS);
  }

  return {
    url: pr.url,
    number: pr.number,
    title: pr.title,
    state: pr.state,
    mergedAt: pr.mergedAt ? Date.parse(pr.mergedAt) || undefined : undefined,
    draft: pr.isDraft,
    checks,
    bugs,
    comments,
    conflicts,
    changesRequested,
    needsApproval: needsApproval || undefined,
    approved: pr.reviewDecision === 'APPROVED' || undefined,
    toResolve: (blocked && unresolved) || undefined,
    // Approved and still blocked for something Forkspace doesn't read (a rule on the latest push, a check that never reported).
    blocked: (blocked && !needsApproval && !unresolved && !checks.pending && !checks.failing) || undefined,
    unread,
    items,
    moreItems: found - items.length || undefined,
    checkedAt: Date.now(),
    head: pr.headRefName || undefined,
    base: pr.baseRefName || undefined,
    clean: (pr.mergeable === 'MERGEABLE' && /^(CLEAN|HAS_HOOKS)$/.test(pr.mergeStateStatus ?? '')) || undefined,
    headRepo: pr.isCrossRepository ? (pr.headRepository?.nameWithOwner ?? 'unknown') : undefined,
    sha: pr.headRefOid || undefined,
    about: clip(tidy(pr.body ?? ''), ABOUT) || undefined,
    author: pr.author?.login || undefined,
  };
}

// ---- is it this thread's work? ----
// An agent reads other people's pull requests all the time (a library's fix, an upstream issue).
// Printing one doesn't make it the thread's. Found ones are kept only when they're in this
// project's own GitHub repo and are your work: you opened them, or their branch is in your repo.

let viewer: string | null | undefined;
let viewerAt = 0;
/** The GitHub login gh is signed in as (null when it can't tell). */
export async function me() {
  if (viewer !== undefined && Date.now() - viewerAt < 3_600_000) return viewer;
  viewerAt = Date.now();
  viewer = await run('gh', ['api', 'user', '--jq', '.login'], { timeout: 15_000 }).then(
    (r) => r.stdout.trim().toLowerCase() || null,
    () => null,
  );
  return viewer;
}

/** owner/repo of every GitHub remote of the folder (origin, upstream, a fork…), lower case. */
async function repos(cwd: string) {
  const out = await g.git(cwd, 'remote', '-v').catch(() => '');
  const set = new Set<string>();
  for (const m of out.matchAll(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\s/g)) set.add(`${m[1]}/${m[2]}`.toLowerCase());
  return set;
}

/** yes / no, or null when it can't tell (offline, gh signed out): then nothing is dropped. */
async function ours(b: Branch, p: PrInfo): Promise<boolean | null> {
  const ref = parsePrUrl(p.url);
  if (!ref) return false;
  const mine = await repos(b.cwd);
  if (!mine.has(`${ref.owner}/${ref.repo}`.toLowerCase())) return false;
  if (p.head && (await g.git(b.cwd, 'rev-parse', '--verify', '--quiet', `refs/heads/${p.head}`).then(() => true, () => false))) return true;
  const who = await me();
  if (!who || !p.author) return null;
  return p.author.toLowerCase() === who;
}

const open = (p: PrInfo) => p.state !== 'MERGED' && p.state !== 'CLOSED';

/** How much a pull request needs you: lower first. Ties go to the newest. */
function rank(p: PrInfo) {
  if (!open(p)) return 9;
  if (p.chase?.need) return 0;
  if ((p.checks?.failing ?? 0) > 0 || p.conflicts) return 1;
  if ((p.bugs ?? 0) + (p.comments ?? 0) > 0 || p.changesRequested) return 2;
  if ((p.checks?.pending ?? 0) > 0) return 3;
  return 4;
}

/** Point the branch's one pull request (b.pr) at the one in its list that needs you most. */
export function refocus(b: Branch) {
  const list = prsOf(b);
  let best: PrInfo | undefined;
  for (const p of list) if (!best || rank(p) <= rank(best)) best = p;
  b.prs = list.length ? list : undefined;
  b.pr = best;
}

/** Swap in a fresh read of one pull request, keeping its chase. */
function put(b: Branch, url: string, next: PrInfo) {
  const list = prsOf(b);
  const i = list.findIndex((p) => p.url === url);
  const merged = { ...next, chase: list[i]?.chase ?? next.chase, byYou: list[i]?.byYou ?? next.byYou, autoMerge: next.autoMerge ?? list[i]?.autoMerge };
  if (i < 0) list.push(merged);
  else list[i] = merged;
  b.prs = list;
  refocus(b);
}

const busy = new Set<string>();
/** Read the branch's pull requests again now: just `url`, or every open one. */
export async function refreshPr(id: string, url?: string) {
  const b = prOwner(getBranch(id));
  const branchId = b?.id ?? id;
  if (!b || !prsOf(b).length) return b?.pr;
  // Open ones, plus any found before ownership was checked (no author yet), read once to check it.
  const which = prsOf(b).filter((p) => (url ? p.url === url : open(p) || (!p.byYou && !p.author)));
  if (!(await haveGh())) {
    // Say so instead of quietly showing what was read last time.
    for (const p of which) put(b, p.url, { ...p, error: 'The GitHub CLI is not signed in here. Run "gh auth login", then Check now.' });
    push(b);
    return b.pr;
  }
  let good = false;
  for (const p of which) {
    const key = `${branchId} ${p.url}`;
    if (busy.has(key)) continue;
    busy.add(key);
    try {
      const next = await readPr(p.url, b.cwd, p, getBoard(b.boardId)?.autoFix !== false);
      // Found on its own and not this project's or your work (a library's PR the agent read): drop it.
      if (!p.byYou && (await ours(b, next)) === false) {
        b.prs = prsOf(b).filter((x) => x.url !== p.url);
        refocus(b);
        continue;
      }
      put(b, p.url, { ...next, byYou: p.byYou });
      good = true;
    } catch (e: any) {
      // Keep when it was last read right, so the panel doesn't claim a fresh read.
      put(b, p.url, { ...p, error: clip(String(e?.stderr || e?.message || e).trim(), 200) });
    } finally {
      busy.delete(key);
    }
  }
  save();
  push(b);
  // A done agent's pull request is only watched: fixes and auto-merge wait until it comes back.
  if (good && !done(b)) afterRead(b);
  return b.pr;
}

/** Add a pull request to a branch, then read it. null unlinks `drop`, or every one. */
/** byYou: you pasted it, so it stays whatever it is. Found ones must be this project's and your work. */
export async function linkPr(branchId: string, url: string | null, drop?: string, byYou = false) {
  const b = prOwner(getBranch(branchId));
  if (!b) throw new Error('Branch not found');
  if (!url) {
    b.prs = drop ? prsOf(b).filter((p) => p.url !== drop) : [];
    refocus(b);
    save();
    push(b);
    return b.pr;
  }
  const ref = parsePrUrl(url);
  if (!ref) throw new Error('Paste a link like https://github.com/owner/repo/pull/12');
  if (!(await haveGh())) throw new Error('Install the GitHub CLI (gh) and run "gh auth login" so Forkspace can read pull requests.');
  // A new one joins the list (a planned series opens one by one) with its own chase.
  const had = prsOf(b).find((p) => p.url === ref.url);
  if (had) {
    if (byYou && !had.byYou) had.byYou = true;
  } else {
    // Found on its own: check it's this thread's before showing it at all.
    if (!byYou) {
      if (!(await repos(b.cwd)).has(`${ref.owner}/${ref.repo}`.toLowerCase())) return b.pr;
      const first = await readPr(ref.url, b.cwd).catch(() => null);
      if (!first || (await ours(b, first)) !== true) return b.pr;
    }
    put(b, ref.url, { url: ref.url, number: ref.number, byYou: byYou || undefined, chase: { handled: [], fixes: 0, from: Date.now(), kept: Date.now() } });
  }
  push(b);
  return refreshPr(branchId, ref.url);
}

/** After a step: link every pull request the agent opened or viewed, and read the open ones. */
export function prAfterStep(node: TurnNode) {
  // Work on a pull request's own line counts for the branch that opened it.
  const b = prOwner(getBranch(node.branchId));
  if (!b) return;
  const found: string[] = [];
  // Only from the agent opening or viewing a PR itself: a link it merely read (a changelog, an
  // issue) must not get attached to this branch.
  for (const e of node.events) {
    if (e.t !== 'tool' || e.name !== 'Bash' || e.isError) continue;
    if (!OPENED.test(String((e.input as any)?.command ?? ''))) continue;
    for (const m of (typeof e.result === 'string' ? e.result : '').matchAll(new RegExp(PR_URL, 'g'))) {
      const url = parsePrUrl(m[0])?.url;
      if (url && !found.includes(url)) found.push(url);
    }
  }
  const fresh = found.filter((u) => !prsOf(b).some((p) => p.url === u));
  if (fresh.length) void (async () => {
    for (const u of fresh) await linkPr(b.id, u).catch(() => {});
  })();
  else if (prsOf(b).some(open)) void refreshPr(b.id);
  // It pushed: there may be a pull request for the branch it pushed that isn't linked yet.
  if (!node.forPr && node.events.some((e) => e.t === 'tool' && e.name === 'Bash' && !e.isError && PUSHED.test(String((e.input as any)?.command ?? ''))))
    void find(b, true).catch(() => {});
}

const PUSHED = /\bgit\s+push\b/;
const OPENED = /\bgh\s+pr\s+(create|view|ready|edit)\b/;

/**
 * A Forkspace terminal tied to a thread printed something. When you run the agent's commands
 * yourself there: a PR that `gh pr create` (or view) printed is linked to the thread, and after
 * a `git push` Forkspace looks for the PR of the branch you pushed.
 */
const termSeen = new Map<string, number>();
export function prFromTerminal(branchId: string, tail: string) {
  const b = prOwner(getBranch(branchId));
  if (!b) return;
  const lines = tail.split(/\r?\n/).slice(-40).join('\n');
  if (OPENED.test(lines)) {
    const urls = [...lines.matchAll(new RegExp(PR_URL, 'g'))];
    const url = urls.length ? parsePrUrl(urls[urls.length - 1][0])?.url : undefined;
    if (url && !prsOf(b).some((p) => p.url === url)) return void linkPr(b.id, url).catch(() => {});
  }
  // A finished push prints "To <remote>". Once a minute at most.
  if (PUSHED.test(lines) && /^To\s+\S+/m.test(lines) && Date.now() - (termSeen.get(b.id) ?? 0) > 60_000) {
    termSeen.set(b.id, Date.now());
    setTimeout(() => {
      void find(b, true).catch(() => {});
      // The ones already linked just changed too: read them now, not at the next round.
      if (prsOf(b).some(open)) void refreshPr(b.id).catch(() => {});
    }, 3_000).unref();
  }
}

const lastFind = new Map<string, number>();
const DEFAULTS = new Set(['main', 'master', 'trunk', 'develop']);
const recent = (branchId: string) => {
  const cut = Date.now() - QUIET_DAYS * 86_400_000;
  return state.nodes.some((n) => n.kind === 'turn' && n.branchId === branchId && (n.finishedAt ?? n.createdAt) > cut);
};

/** A worktree branch with no PR yet: is there an open one for its git branch? */
/** pushed: this thread just pushed, so its folder's branch is its own even without a worktree. */
async function find(b: Branch, pushed = false) {
  if (!pushed && (!b.worktree || Date.now() - (lastFind.get(b.id) ?? 0) < FIND_MS)) return;
  lastFind.set(b.id, Date.now());
  if (!(await haveGh())) return;
  const head = (await g.git(b.cwd, 'rev-parse', '--abbrev-ref', 'HEAD').catch(() => '')).trim();
  if (!head || head === 'HEAD' || DEFAULTS.has(head)) return;
  const out = await gh(b.cwd, 'pr', 'list', '--head', head, '--author', '@me', '--state', 'open', '--limit', '1', '--json', 'url').catch(() => '[]');
  const url = JSON.parse(out || '[]')?.[0]?.url;
  if (url && !prsOf(b).some((p) => p.url === url)) await linkPr(b.id, url).catch(() => {});
}

/** The thread was marked done: stop chasing its pull request. */
function done(b: Branch) {
  let n = b.headNodeId ? getTurn(b.headNodeId) : undefined;
  while (n?.parentId) n = getTurn(n.parentId);
  return !!n?.completed;
}

/** Open, yours, and not let go: read even after its agent is done. */
export const tracked = (p: PrInfo) => open(p) && !p.untracked && !!(p.byYou || p.author);
/** It wants something from you: a question, red checks, conflicts, comments or changes asked for. */
const wantsYou = (p: PrInfo) => rank(p) <= 2;
const talkCount = (p: PrInfo) => (p.comments ?? 0) + (p.bugs ?? 0) + (p.changesRequested ? 1 : 0);

/** A done agent whose pull request needs you again: back in the sidebar, where you'll see it. */
function wake(b: Branch, before: PrInfo[]) {
  let root = b.headNodeId ? getTurn(b.headNodeId) : undefined;
  while (root?.parentId) root = getTurn(root.parentId);
  if (!root?.completed) return;
  const woke = prsOf(b).some((p) => {
    const was = before.find((x) => x.url === p.url);
    if (!tracked(p)) return false;
    // Approved while you waited: that's news too.
    if (was?.needsApproval && !was.approved && p.approved) return true;
    return wantsYou(p) && (!was || !wantsYou(was) || talkCount(p) > talkCount(was) || (!!p.chase?.need && p.chase.need !== was.chase?.need));
  });
  if (!woke) return;
  root.completed = false;
  root.discarded = undefined;
  save();
  emit({ type: 'node', node: root });
  afterRead(b);
}

/** Stop or start tracking one pull request. */
export function trackPr(branchId: string, url: string, on: boolean) {
  const b = prOwner(getBranch(branchId));
  if (!b) throw new Error('That agent is gone.');
  const list = prsOf(b);
  const i = list.findIndex((p) => p.url === url);
  if (i < 0) throw new Error('That pull request is no longer linked.');
  list[i] = { ...list[i], untracked: on ? undefined : Date.now() };
  b.prs = list;
  refocus(b);
  save();
  push(b);
}

let polling = false;
async function poll() {
  if (polling || !(await haveGh())) return;
  polling = true;
  try {
    for (const b of [...state.branches]) {
      const unchecked = prsOf(b).filter((p) => !p.byYou && !p.author);
      // A closed or finished thread isn't chased, but a link found before ownership was checked is
      // still read once, so a wrong one drops off.
      if (b.closed || done(b)) {
        for (const p of unchecked) await refreshPr(b.id, p.url);
        // Done isn't the end of its pull request: one waiting on a review is still read, and when it
        // needs you again (a comment, red checks), its agent comes back.
        if (done(b) && !b.closed) {
          const before = prsOf(b).map((p) => ({ ...p }));
          for (const p of before.filter(tracked)) await refreshPr(b.id, p.url);
          wake(b, before);
        }
        continue;
      }
      if (b.prLine || (!recent(b.id) && !prsOf(b).length)) continue;
      if (!prsOf(b).length) await find(b).catch(() => {});
      else if (unchecked.length || prsOf(b).some(open)) await refreshPr(b.id);
    }
  } finally {
    polling = false;
  }
}

export function startPrWatch() {
  setTimeout(() => void poll(), 5_000).unref();
  setInterval(() => void poll(), POLL_MS).unref();
}
