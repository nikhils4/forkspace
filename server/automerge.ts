import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Board, Branch, PrInfo } from '../shared/types.ts';
import { prStage, prsOf } from '../shared/stage.ts';
import { me, refreshPr } from './github.ts';
import { isGo } from './guard.ts';
import { prLine, prOwner } from './prline.ts';
import { emitBranch, emitToast, isRunning } from './runner.ts';
import { getBoard, getTurn, save } from './store.ts';

// Go mode, with "Merge pull requests when ready" on in the project's settings (off unless you turn
// it on): once an agent's pull request is ready (every check passed, no comments or requested
// changes, no approval missing, and GitHub itself says it can merge), Forkspace merges it.
// It waits for the same commit to stay ready across two reads, so a push whose checks haven't
// started yet is never mistaken for a green one. It merges exactly the commit it read, never with
// admin rights past the repo's own rules, and leaves the branch in place.
// Only a plain merge: right before merging it reads the description, labels, every comment and
// review, and each open review thread again. A warning or caution anywhere, a "don't merge", an
// order to keep (a deploy request or migration that goes first, "merge after #12"), or a base that
// isn't the repo's main branch, and it leaves the merge to you and says why.

const run = promisify(execFile);
/** How long a commit must stay ready before it's merged. */
const WAIT_MS = Number(process.env.FORKSPACE_AUTOMERGE_WAIT_MS) || 90_000;

/** The pull request is ready by everything Forkspace read. Undefined when it is; otherwise why not. */
export function notReady(pr: PrInfo): string | undefined {
  if (pr.state !== 'OPEN') return 'not open';
  if (pr.error) return 'last read failed';
  if (!pr.sha) return 'no commit read';
  if (pr.headRepo) return 'from a fork';
  if (pr.chase?.need) return 'waiting on you';
  if (prStage(pr) !== 'ready') return 'not ready';
  if (!pr.clean) return 'GitHub says it can’t merge yet';
  return undefined;
}

/** Whether this project merges its agents' pull requests on its own. */
export const mergesOnItsOwn = (board?: Board) => !!board && isGo(board.permissionMode) && board.autoMerge === true;

/** Words that mean this isn't a plain merge. Each comes with what you're told. */
const HOLDS: [RegExp, string][] = [
  [/\[!(warning|caution|important)\]|⚠|🚨|⛔|🛑/iu, 'a warning'],
  [/\b(warning|caution|careful|danger(ous)?|heads\s+up)\b/i, 'a warning'],
  [/\b(do\s*n[o'’]?t|never|not\s+safe\s+to)\s+(yet\s+)?merge\b|\b(must|should|shall|can|could)(\s*n[o'’]?t|\s+not)\s+be\s+merged\b|\bnot\s+to\s+be\s+merged\b|\bdnm\b|\bnot\s+ready\b|\bwip\b|\bwork\s+in\s+progress\b|\bon\s+hold\b|\bhold\s+off\b|\bhold\s+(the\s+)?merge\b/i, 'a “don’t merge yet”'],
  [/\bdeploy\s+requests?\b|\bdeploy(ed)?\s+(first|before)\b|\b(go(es)?|ship|land|deploy)\s+(out\s+)?first\b|\bmerge\s+(it\s+)?(after|before|first|once)\b|\b(before|after|once)\s+(merging|this\s+(is\s+)?merged|it(’|')?s\s+merged)\b|\bdepends\s+on\b|\bblocked\s+(by|on)\b|\bwait(s|ing)?\s+(for|on|until)\b|\b(requires|needs|after|until)\s+(pr\s+|pull\s+request\s+)?#\d+|\bmerge\s+only\b|\blands?\s+first\b|\bstacked\s+on\b/i, 'an order to keep'],
  [/\bmigrat(e|es|ion|ions)\b|\bbackfill\b|\bschema\s+change\b|\bbreaking\s+change\b|\bdowntime\b|\bmanual(ly)?\s+(step|steps|run)\b|\bfeature\s+flag\b|\brollout\b|\broll\s+out\b|\bcoordinat(e|ed|ion)\b|\bproduction\b|\bprod\b/i, 'a step outside the merge'],
];
const LABEL_HOLD = /hold|block|wip|do.?not.?merge|dnm|don.?t.?merge|deploy|migrat|breaking|wait|depend/i;

export interface PrText {
  title?: string;
  body?: string;
  labels?: string[];
  /** Every comment, review and open review thread comment, with who said it. */
  said?: { who?: string; body?: string }[];
  base?: string;
  /** The repo's main branch. */
  main?: string;
  /** GitHub left out older comments (more than it sends at once): what they say is unknown. */
  cut?: boolean;
}

/** Why this isn't a plain merge, or undefined when nothing in it says otherwise. Hidden notes in the
 * description (<!-- -->, usually the repo's template) are left out. */
export function holdReason(t: PrText): string | undefined {
  // Markdown marks and dashes out, so "Don't **merge**" and "do-not-merge" read as words.
  const clean = (s?: string) => (s ?? '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/[*_`~]+/g, '').replace(/(?<=\w)-(?=\w)/g, ' ');
  // Not knowing where it goes is a reason to leave it, not to merge.
  if (!t.main || !t.base) return 'GitHub didn’t say which branch it merges into';
  if (t.base !== t.main) return `it merges into ${t.base}, not ${t.main}`;
  if (t.cut) return 'it has more comments than Forkspace can read at once';
  const label = t.labels?.find((l) => LABEL_HOLD.test(l));
  if (label) return `it has the label “${label}”`;
  const look = (text: string, where: string) => {
    for (const [re, what] of HOLDS) {
      const m = text.match(re);
      if (m) return `${where} has ${what} (“${m[0].trim()}”)`;
    }
  };
  const said = look(`${clean(t.title)}\n${clean(t.body)}`, 'the description');
  if (said) return said;
  for (const c of t.said ?? []) {
    const r = look(clean(c.body), `a comment${c.who ? ` from ${c.who}` : ''}`);
    if (r) return r;
  }
  return undefined;
}

const TEXT = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){defaultBranchRef{name} pullRequest(number:$n){
  title body baseRefName labels(first:50){nodes{name}}
  comments(last:100){pageInfo{hasPreviousPage} nodes{author{login} body}}
  reviews(last:100){pageInfo{hasPreviousPage} nodes{author{login} body}}
  reviewThreads(last:100){pageInfo{hasPreviousPage} nodes{isResolved comments(last:50){pageInfo{hasPreviousPage} nodes{author{login} body}}}}
}}}`;

/** Read the pull request's words fresh from GitHub, right before merging. */
async function readText(url: string, cwd: string): Promise<PrText> {
  const m = url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!m) throw new Error('not a GitHub pull request link');
  const out = await run('gh', ['api', 'graphql', '-f', `query=${TEXT}`, '-f', `o=${m[1]}`, '-f', `r=${m[2]}`, '-F', `n=${m[3]}`], { cwd, timeout: 60_000, maxBuffer: 32 * 1024 * 1024 });
  const repo = JSON.parse(out.stdout)?.data?.repository;
  const pr = repo?.pullRequest;
  if (!pr) throw new Error('GitHub did not return it');
  const said = (nodes: any[] = []) => nodes.map((c) => ({ who: c.author?.login, body: c.body }));
  return {
    title: pr.title,
    body: pr.body,
    labels: (pr.labels?.nodes ?? []).map((l: any) => l.name),
    base: pr.baseRefName,
    main: repo.defaultBranchRef?.name,
    cut:
      !!pr.comments?.pageInfo?.hasPreviousPage ||
      !!pr.reviews?.pageInfo?.hasPreviousPage ||
      !!pr.reviewThreads?.pageInfo?.hasPreviousPage ||
      (pr.reviewThreads?.nodes ?? []).some((t: any) => t.comments?.pageInfo?.hasPreviousPage),
    said: [
      ...said(pr.comments?.nodes),
      ...said(pr.reviews?.nodes),
      // Resolved threads were dealt with; open ones still count, bots' included.
      ...(pr.reviewThreads?.nodes ?? []).filter((t: any) => !t.isResolved).flatMap((t: any) => said(t.comments?.nodes)),
    ],
  };
}

const firstReady = new Map<string, { sha: string; at: number }>();
const tried = new Set<string>();
const busy = new Set<string>();

/** An agent is still at work on it: its own chat, or the pull request's line. */
function working(owner: Branch, pr: PrInfo) {
  const live = (id?: string) => !!id && (isRunning(id) || ['running', 'waiting'].includes(getTurn(id)?.status ?? ''));
  return live(owner.headNodeId) || live(prLine(owner, pr.url)?.headNodeId);
}

const methods = new Map<string, { how: string; at: number }>();
/** The repo's own merge setting: squash when it allows it, else a merge commit, else rebase. */
async function methodFor(url: string, cwd: string) {
  const repo = url.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1] ?? '';
  const had = methods.get(repo);
  if (had && Date.now() - had.at < 3_600_000) return had.how;
  const out = await run('gh', ['repo', 'view', repo, '--json', 'squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed'], { cwd, timeout: 30_000 }).then((r) => JSON.parse(r.stdout));
  const how = out.squashMergeAllowed ? '--squash' : out.mergeCommitAllowed ? '--merge' : '--rebase';
  methods.set(repo, { how, at: Date.now() });
  return how;
}

/** After each read of a branch's pull requests: merge the ones that have been ready long enough. */
export async function autoMerge(b: Branch) {
  const owner = prOwner(b) ?? b;
  const board = getBoard(owner.boardId);
  if (!mergesOnItsOwn(board) || owner.closed) {
    for (const pr of prsOf(owner)) firstReady.delete(pr.url);
    return;
  }
  for (const pr of prsOf(owner)) {
    if (notReady(pr) || working(owner, pr)) {
      firstReady.delete(pr.url);
      continue;
    }
    const sha = pr.sha!;
    const seen = firstReady.get(pr.url);
    if (!seen || seen.sha !== sha) {
      firstReady.set(pr.url, { sha, at: Date.now() });
      continue;
    }
    const key = `${pr.url}@${sha}`;
    if (Date.now() - seen.at < WAIT_MS || tried.has(key) || busy.has(pr.url)) continue;
    // Only your own work: a pull request you opened (the agents open them with your gh login).
    const who = await me();
    if (!who || pr.author?.toLowerCase() !== who) continue;
    // Another run may have started on it while that was read.
    if (tried.has(key) || busy.has(pr.url)) continue;
    tried.add(key);
    busy.add(pr.url);
    try {
      // Read every word on it again: anything but a plain merge is yours to do.
      const held = await readText(pr.url, owner.cwd).then(holdReason, (e) => `its comments couldn’t be read (${String(e?.message ?? e).split('\n')[0].slice(0, 120)})`);
      if (held) {
        pr.autoMerge = { at: Date.now(), sha, held };
        emitToast(`Left #${pr.number} for you to merge: ${held}.`);
      } else {
        const how = await methodFor(pr.url, owner.cwd);
        await run('gh', ['pr', 'merge', pr.url, how, '--match-head-commit', sha], { cwd: owner.cwd, timeout: 120_000 });
        pr.autoMerge = { at: Date.now(), sha };
        emitToast(`Merged #${pr.number}${pr.title ? `: ${pr.title}` : ''}${pr.base ? ` into ${pr.base}` : ''}`);
      }
    } catch (e: any) {
      const why = String(e?.stderr || e?.message || e).trim().split('\n').filter(Boolean).pop()?.slice(0, 240) ?? 'gh said no';
      pr.autoMerge = { at: Date.now(), sha, error: why };
      emitToast(`Couldn’t merge #${pr.number}: ${why}`, 'error');
    } finally {
      busy.delete(pr.url);
    }
    firstReady.delete(pr.url);
    save();
    emitBranch(owner);
    await refreshPr(owner.id, pr.url).catch(() => {});
  }
}
