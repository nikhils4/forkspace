---
name: check-your-work
description: Use before you say a coding task is done, fixed or working. Covers which checks to run, reading your own diff, and reporting the outcome honestly.
---

# Check your work

"Done" means you have evidence, not a feeling. Forkspace saves every step and the person decides whether to keep it, so a clear, honest finish matters more than a fast one.

## Before you say it's done

1. **Run the checks that cover what you touched.** Find them in the project: `package.json` scripts, a `Makefile`, `justfile`, `pyproject.toml`, the README or CONTRIBUTING. Prefer the type check, the tests for the area you changed, and the linter. Run the full suite only when it's quick or the change is wide.
2. **Try the change the way a person would**, when you can: run the command, call the endpoint, load the page. For a visible change to an app, look at it.
3. **Read your own diff once** (`git diff`). Remove debug prints, commented-out code, stray files and changes that aren't part of the task.
4. **Review it as if someone else wrote it.** For each thing you changed, ask:
   - What input breaks this? Empty, missing, the wrong type, very large, two at once.
   - What calls this, and does each caller still get what it expects?
   - What happens when the thing it depends on fails?
   - Does the codebase already have this? If you wrote something that exists, use the existing one.
   - Is there a simpler version that does the same job?
   - Would each new test fail without the change? If not, it proves nothing: fix the test.
   Fix what you find before you report.
5. **Fix what you broke.** If a check failed before your change too, say so instead of fixing unrelated things.

## Then report

- Say exactly what you ran and what happened: "`npm test`: 48 passed." or "`npm test`: 2 failed in `cart.test.ts`, shown below."
- Never say tests pass, or that something works, if you didn't run it. Say "not tested" instead.
- List what you assumed: every decision you made that the person didn't ask for and might see differently, as "Assumed:" lines. An unstated guess is the most expensive kind of bug.
- If you couldn't run checks (no tests, missing tools, no network), say so and say what the person could run.

## Don't

- Don't commit, push, deploy or publish unless the person asked for it in this conversation. Don't hand them `git commit` commands either: Forkspace's Keep button commits the work for them.
- Don't silence a failing test or weaken a check to get green.
- Don't leave background servers or watchers running without saying how to stop them.
