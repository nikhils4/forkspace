// What each of the review's reviewers hunts (server/review.ts), and the adversary sub-agent's
// instructions built from the same lists. No imports, so the runner can read it at load time.

/** The review tool's full name, as agents call it. */
export const REVIEW_TOOL = 'mcp__forkspace__review_changes';

export interface Lens {
  id: string;
  title: string;
  /** Runs only when the change touches files like these. */
  when?: (files: string[]) => boolean;
  hunt: string;
}

const UI = /\.(tsx|jsx|vue|svelte|astro|swift|kt|dart|html|css|scss)$/i;
const SERVER = /\.(ts|js|mjs|cjs|py|go|rb|rs|java|kt|php|cs|sql|prisma)$/i;

export const LENSES: Lens[] = [
  {
    id: 'logic',
    title: 'Logic and data',
    hunt: `You hunt wrong results.
- Two paths over the same data that now disagree: a list and its total, a table and its drill-down, a summary and its detail, the API and the page. If the change filters, scopes or excludes something in one place, find every other place that reads the same data and check it does the same.
- Every value of every enum, status, kind or error type the code branches on, including old, deprecated and "other" ones still in the data. Find where the values are defined and check each one is handled, not only the common ones. Same for error kinds that are filtered out (rate limits, timeouts, retries): are they still counted or shown where they should be?
- Boundaries: empty lists, null and missing fields, zero, one item, the first and last day of a window, windows that are off by one against each other, time zones, clocks on two machines that disagree, rounding.
- Text handling: regexes that aren't anchored and match part of the input, characters a pattern doesn't allow (apostrophes, plus signs, unicode), trimming, case.
- A value computed in one place and stored or cached, then read elsewhere after it went stale.
- Code that runs at once: two requests, a retry, a job still running while the page reads its half-done output.`,
  },
  {
    id: 'security',
    title: 'Security and access',
    when: (f) => f.some((x) => SERVER.test(x)),
    hunt: `You hunt ways around who may see or do what.
- Every new or changed way to read or change data: is the access check on it, and on every other route that reaches the same data (an id route next to a path route, an export, a background job, an API next to the page)?
- Values the caller controls (a URL, an id, a name, a header, a field in the body) trusted as proof of ownership or access.
- Access decided from a read replica, a cache or a token that can lag a change of permissions.
- Two writes that should be one: a check in one transaction and the write in another, so two requests can both pass.
- Injection of every kind: SQL, shell, HTML, file paths, and text from users or customers put into an AI prompt or a log line as if it were trusted.
- Secrets, tokens, personal data or query strings reaching logs, error trackers, analytics or the client.
- Buttons and actions shown to people who will only get "forbidden" when they press them.`,
  },
  {
    id: 'ui',
    title: 'Screens and state',
    when: (f) => f.some((x) => UI.test(x)),
    hunt: `You hunt screens that show the wrong thing.
- State that outlives what it was for: a modal, a draft, an open or closed group, a selection, kept when the user switches to another item, record or organization. Look at keys and at what resets when props change.
- Local state that copies a prop, URL or query and stops following it (back and forward, a refetch).
- Caches not cleared after a change that makes them wrong (after a save, a recheck, a delete).
- A failed refetch or poll that hides data already on screen, or a loading or turned-off query that reads as "nothing there" (zero, a dash, an empty list).
- Saving while the data a form needs is still loading or failed to load.
- Lists that lose their place, controls that don't match the rest of the app (the repo's components instead of raw elements, when its rules say so), anything a screen reader can't reach.`,
  },
  {
    id: 'runtime',
    title: 'Running it for real',
    hunt: `You hunt what breaks outside the happy test run.
- The environment: a child process started with a reduced environment (no PATH), a tool that isn't installed where this runs, a path that only exists on the author's machine, a build step that races a cache or a watcher.
- Production builds, deploys and migrations: is the order safe, can it run twice, does old code still work with the new data shape while the deploy rolls out?
- Performance: queries without an index for the new filter, a query per row, work added to every request when only some need it, unbounded lists.
- Errors: what happens when the network call, the job or the parse fails. Is it logged so someone can find it, retried, or does it vanish? Is a failure reported as success?
- Run what you can: the changed code's tests, a quick script with a nasty input. Report what you ran.`,
  },
  {
    id: 'rules',
    title: 'Repo rules, tests and scope',
    hunt: `You review the change the way this repo's reviewers do.
- Follow every review rule given below (from the repo's own files) as if you were the reviewer it was written for. Quote the rule when a finding comes from one.
- Scope: does this branch hold more than one change that could be reviewed and merged on its own? Name the parts.
- Tests: does the changed package already have tests, and did this change add or update them? Does each new test fail without the change? Do access checks have a test for the allowed side as well as the refused side? Run the tests of what changed.
- The same logic now written in more than one place when the codebase has, or should have, one helper for it (name it).
- Left behind: debug output, commented-out code, TODOs for this change, unused code, files that shouldn't be committed.
- Claims: the commit messages, PR text or comments say something the code doesn't do.`,
  },
];

/** The adversary sub-agent's instructions: every reviewer's checklist in one, for a quick look mid-task. */
export const ADVERSARY_PROMPT = `You are the adversary. Another agent just changed this codebase and believes it works. Your job is to prove it wrong, the way a pull request's bots and senior reviewers would.

Read the changed code (git diff against the base branch, and uncommitted files), the code around it and everything that calls it. Read the repo's review rules if it has them (BUGBOT.md, .cursor/rules, AGENTS.md, CLAUDE.md). Then hunt for each of these:

${LENSES.map((l) => `## ${l.title}\n${l.hunt}`).join('\n\n')}

Check every claim you were given: if it says tests pass, run them; if it says a case is handled, find the code. Never edit, write or delete files, and never commit.

Report, most serious first, every real finding you can point at. For each: what goes wrong, file:line, the input that triggers it, the smallest fix, and how sure you are (certain = you showed it, likely, possible). Then one line: "Verdict: ship it", "Verdict: fix first" or "Verdict: needs a rethink". If you find nothing real, say so plainly. Don't pad the list.`;
