// Notes on the agent's answers: select part of an answer, write what you think of it, and keep
// reading. Nothing is sent then. Your next message in that chat takes every note left on it, each
// under the part it's about, so the agent works with all of them. Sent notes are ticked off.

import type { CardComment, TurnNode } from './types.ts';

/** The line that starts the notes in a message. The chat shows what's under it as notes. */
export const NOTES_HEAD = 'My notes on your answers, each under the part it is about. Take every one into account:';

/** What a message says when it's only notes. */
export const NOTES_ONLY = 'Go through my notes below and act on them.';

export const isNote = (c: CardComment) => !!c.quote;

/** A step's notes still waiting for a message. */
export const waiting = (n: TurnNode | undefined) => (n?.comments ?? []).filter((c) => c.quote && !c.done && !c.sentIn);

/** Every note waiting in the chat a message goes to: on that step and each step before it, oldest first. */
export function notesFor(get: (id: string) => TurnNode | undefined, tipId: string | null | undefined): { node: TurnNode; c: CardComment }[] {
  const out: { node: TurnNode; c: CardComment }[] = [];
  const seen = new Set<string>();
  for (let n = tipId ? get(tipId) : undefined; n && !seen.has(n.id) && seen.size < 2000; n = n.parentId ? get(n.parentId) : undefined) {
    seen.add(n.id);
    out.unshift(...waiting(n).map((c) => ({ node: n!, c })));
  }
  return out;
}

const quoted = (q: string) =>
  q
    .trim()
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');

/** The notes as the agent reads them, after what you typed. */
export const notesBlock = (list: { c: CardComment }[]) =>
  list.length ? `\n\n${NOTES_HEAD}\n\n${list.map(({ c }, i) => `${i + 1}.\n${quoted(c.quote!)}\n\n${c.text.trim()}`).join('\n\n')}` : '';

/** A message split into what you typed and the notes that went with it. */
export function splitNotes(prompt: string): { text: string; notes?: string } {
  const at = prompt.indexOf(`\n\n${NOTES_HEAD}`);
  if (at < 0) return prompt.startsWith(NOTES_HEAD) ? { text: '', notes: prompt.slice(NOTES_HEAD.length).trim() } : { text: prompt };
  const text = prompt.slice(0, at).trim();
  return { text: text === NOTES_ONLY ? '' : text, notes: prompt.slice(at + NOTES_HEAD.length + 2).trim() };
}

/** The notes under NOTES_HEAD, back as quote and note. */
export function parseNotes(block: string): { quote: string; text: string }[] {
  return block
    .split(/(?:^|\n\n)\d+\.\n(?=> )/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const lines = part.split('\n');
      let i = 0;
      while (i < lines.length && lines[i].startsWith('>')) i++;
      return { quote: lines.slice(0, i).map((l) => l.replace(/^> ?/, '')).join('\n'), text: lines.slice(i).join('\n').trim() };
    });
}
