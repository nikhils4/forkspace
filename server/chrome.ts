import type { TurnNode } from '../shared/types.ts';
import { getTurn } from './store.ts';

// The person's own Chrome (Claude in Chrome: their open tabs and their sign-ins). An agent gets
// those tools only in a thread where the person asked for Chrome in their own words. Nothing in
// a project, a setting or another agent's text can turn it on.

// "Chrome" as a word (not the "Chrome/120" of a pasted user-agent line), or "my browser".
const ASKED = /\bchrome\b(?!\/\d)|\bmy (own |real )?browser\b/i;

export const asksForChrome = (text: string) => ASKED.test(text);

/** Did the person ask for Chrome in this step or an earlier one of its thread? */
export function chromeAsked(node: TurnNode): boolean {
  const seen = new Set<string>();
  for (let n: TurnNode | undefined = node; n && !seen.has(n.id); n = n.parentId ? getTurn(n.parentId) : undefined) {
    seen.add(n.id);
    // A task the Home agent wrote isn't the person asking.
    if (!n.fromHome && asksForChrome(n.prompt ?? '')) return true;
    // Messages sent while a step was working count too.
    if (n.events?.some((e) => e.t === 'you' && asksForChrome(e.text))) return true;
  }
  return false;
}

/** Told to every agent with their Chrome: end with a picture of what actually happened. */
export const PROOF = `
Show what happened: when you did something they can't see in the code (booked, filled in, sent, posted, ordered or changed something on a website or in an app), take a screenshot at the moments that matter: the filled-in page right before you ask for their go-ahead, and the page that confirms it at the very end (the booking, the sent message, the saved setting). It shows in the chat and stays on their Mac with Forkspace. Make the last screenshot the real end state, taken after it loaded, scrolled to the part that proves it, then say in one or two lines what it shows: what is done, the date, time or reference number, and what is still open. If the page shows no confirmation, say so; never call it done. Leave passwords, card numbers and one-time codes out of the picture. Don't save it to a file (no save_to_disk: Forkspace already keeps it), upload it or send it anywhere unless they ask.`;

export const chromeNote = (on: boolean) =>
  on
    ? `
The person's Chrome: they asked for it in this thread, so you have mcp__claude-in-chrome__ tools. That is their real Chrome, with their open tabs and their sign-ins. Use it only for what they asked you to do there. Work in a new tab and leave their other tabs alone. Stop and ask before anything that sends, posts, buys, deletes or changes account settings. If the tools can't reach Chrome, say that Chrome needs the Claude extension, signed in to the same Claude account, and stop there.
${PROOF}`
    : `
The person's Chrome: you can use their real Chrome (their tabs and sign-ins) only when they ask for Chrome by name. You have no Chrome tools in this step. If the task needs them, say they can ask you to "use Chrome" in their next message. Don't drive their browser another way.`;
