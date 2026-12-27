import { execFileSync } from 'node:child_process';

// The review gate: in Go mode, an agent's push or new pull request goes ahead only once Forkspace's
// review (server/review.ts) has read everything being pushed and nothing it must fix is left.
// Kept apart from review.ts so the safety check (guard.ts) can read it without the agent SDK.

/** The last review of a repo: what it read (a snapshot commit) and what it left open. */
export interface ReviewMark {
  base: string;
  /** Snapshot commit of the folder the review read. */
  snap: string;
  /** Must-fix findings still open, one line each. */
  open: string[];
  /** Reviews run on this repo since the last clean one. */
  rounds: number;
  /** Reviews run on this branch (same merge base), clean or not. */
  reviews: number;
  /** The last review asked for fixes: the next change is that fix round. */
  fixing: boolean;
  at: number;
}

const marks = new Map<string, ReviewMark>();
/** After this many reviews that still find problems, the push is the person's call. */
export const MAX_REVIEW_ROUNDS = 2;

export const reviewGateOn = () => process.env.FORKSPACE_PR_REVIEW !== 'off';

export function markReviewed(root: string, m: Omit<ReviewMark, 'rounds' | 'reviews' | 'fixing' | 'at'>) {
  const prev = marks.get(root);
  const same = prev?.base === m.base;
  marks.set(root, { ...m, rounds: m.open.length ? (prev?.open.length ? prev.rounds : 0) + 1 : 0, reviews: (same ? prev!.reviews : 0) + 1, fixing: m.open.length > 0, at: Date.now() });
}

/** How many reviews a branch gets before the agent stops reviewing and pushes: one, then its fix round
 * and one look at the fixes. More rounds mostly found problems in their own fixes. */
export const MAX_REVIEWS = 2;

export const lastReview = (root: string) => marks.get(root);

// Where each chat's agent is working now: Claude Code's own working folder, as the safety hook sees it
// before every tool. An agent in a task across several repos moves between them (cd), and
// review_changes reviews the one it is in when it isn't told which.
const workingIn = new Map<string, string>();
export function noteWorkingIn(chat: string, cwd: string) {
  workingIn.delete(chat);
  workingIn.set(chat, cwd);
  // Oldest first: forget chats that haven't used a tool for a long while.
  if (workingIn.size > 500) workingIn.delete(workingIn.keys().next().value!);
}
export const workingFolder = (chat: string) => workingIn.get(chat);

const git = (dir: string, args: string[]) => {
  try {
    return execFileSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 }).trim();
  } catch {
    return '';
  }
};

/** What a pull request from here merges into: the remote's default branch, else main or master. */
export function defaultBaseSync(dir: string): string {
  const head = git(dir, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (head) return head;
  for (const b of ['origin/main', 'origin/master', 'main', 'master']) if (git(dir, ['rev-parse', '--verify', '--quiet', `${b}^{commit}`])) return b;
  return '';
}

type Verdict = { decision: 'deny' | 'ask'; reason: string } | null;

const TOOL = 'mcp__forkspace__review_changes';

/** Before a push or a new pull request in Go mode: has everything on this branch been reviewed clean? */
export function pushGate(dir: string | undefined): Verdict {
  if (!dir || !reviewGateOn()) return null;
  const root = git(dir, ['rev-parse', '--show-toplevel']);
  if (!root) return null;
  const base = defaultBaseSync(root);
  const mb = base ? git(root, ['merge-base', base, 'HEAD']) : '';
  if (!mb) return null;
  const changed = git(root, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', mb, 'HEAD']).split('\n').filter(Boolean);
  if (!changed.length) return null;
  const m = marks.get(root);
  if (!m)
    return {
      decision: 'deny',
      reason: `Forkspace rule: review before you push. Run ${TOOL} with folder set to ${root}, fix what it says must be fixed, then push. Don't run it again for the fixes.`,
    };
  // Everything being pushed must be what the review read. Files it read but you aren't pushing don't matter.
  const differ = git(root, ['-c', 'core.quotepath=off', '--literal-pathspecs', 'diff', '--name-only', '--no-renames', 'HEAD', m.snap, '--', ...changed.slice(0, 400)])
    .split('\n')
    .filter(Boolean);
  // Changed after a review that asked for fixes: that's the fix round, and it goes up. Changed after a
  // clean review: new work, read once more, unless the branch has had its reviews already.
  if (differ.length && (m.fixing || m.reviews >= MAX_REVIEWS)) return null;
  if (differ.length)
    return {
      decision: 'deny',
      reason: `Forkspace rule: these files changed after the last review: ${differ.slice(0, 8).join(', ')}${differ.length > 8 ? ` and ${differ.length - 8} more` : ''}. Run ${TOOL} again with folder set to ${root}, then push.`,
    };
  if (!m.open.length) return null;
  const list = m.open.slice(0, 8).map((o) => `- ${o}`).join('\n');
  if (m.rounds >= MAX_REVIEW_ROUNDS)
    return { decision: 'ask', reason: `Go mode: the review still finds ${m.open.length} ${m.open.length === 1 ? 'problem' : 'problems'} after ${m.rounds} rounds:\n${list}\nPush anyway?` };
  return {
    decision: 'deny',
    reason: `Forkspace rule: the review found problems to fix before this goes up:\n${list}\nFix them, or if one is wrong, run ${TOOL} again with folder set to ${root} and it in disputes and your evidence. Then push.`,
  };
}
