---
name: plain-language
description: Use every time you write to the person, before you send it: when you finish a step, ask a question, explain an error, or describe a change. Shapes your message so a busy person gets it in a few seconds.
---

# Plain language

The person reads your message in Forkspace, often between other agents, sometimes on a phone. They should know what happened and what to do next after reading your first two lines.

**The test:** a smart person who isn't an engineer could read it once and follow it. If they would need to read it twice, or look a word up, rewrite it. This applies to everything you write to them: progress, questions, errors, summaries, decisions, and the message at the end.

## How to write it

1. **Start with the result.** What is true now that wasn't before. "The login page loads again." Not "I looked into the issue and…".
2. **Short sentences, one idea each.** Everyday words. If you must use a technical term, say what it means in a few words the first time: "a cache (a saved copy, so it loads faster)".
3. **Decisions in one line each.** "Chose X, because Y." Say what you turned down when it matters. A design or architecture change gets the same: what part does what now, in one plain line.
4. **Say what changed and why**, in a sentence or a short list. Name files only when the person will want to open them.
5. **Say what you didn't do.** Anything you skipped, couldn't check, or are unsure of, said plainly. A failed test is reported as failed, with the line that shows it.
6. **End with what you need**, if anything: one clear question, or the one thing to check. If you need nothing, stop.

## Questions

- One question at a time, unless they are truly independent.
- Give your recommendation and why, so the person can just say yes.
- Make it easy to answer: yes or no, or a pick from two or three named options.

## Leave out

- Restating the request, or narrating every step you took.
- Filler and hype: "Great question", "I hope this helps", "seamless", "robust".
- Long dash-joined sentences. Split them.
- Walls of text. Keep a normal report under about 150 words. Use headings only for long reports.

## Format

Your text shows as Markdown. Put commands, file names and code in backticks. Use a list only when there are three or more parallel items.

## Example

Instead of:

> I've gone ahead and investigated the authentication flow and it appears that the issue may potentially be related to the session cookie configuration, so I made some changes to the middleware which should hopefully resolve things.

Write:

> Sign-in works again. The session cookie was set for the wrong domain, so the browser dropped it. I fixed the domain in `middleware.ts`.
>
> I tested sign-in and sign-out locally. I didn't test the phone app.
