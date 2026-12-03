import type { CanvasNode, NoteNode, TurnNode } from '../shared/types.ts';
import { NOTE_COLORS } from './nodes.tsx';
import { taskName } from './status.ts';
import { send, toast } from './store.ts';
import { pathTo } from './tree.ts';

// Saving a response for later: what an agent said (a plan, a report, an answer) becomes a note in
// Notes, marked "to review", with a link back to the agent and step it came from.

const uid = () => Math.random().toString(36).slice(2, 12);

/** The saved note for this exact text from this step, if there is one. */
export function savedNote(nodes: Record<string, CanvasNode>, nodeId: string, text: string): NoteNode | undefined {
  return Object.values(nodes).find((n): n is NoteNode => n.kind === 'note' && n.from?.nodeId === nodeId && n.text === text);
}

export function saveResponse(nodes: Record<string, CanvasNode>, step: TurnNode, text: string) {
  const existing = savedNote(nodes, step.id, text);
  if (existing) return toast('Already saved. It’s in Notes.', 'info', { label: 'Open', run: openNotes });
  const root = pathTo(nodes, step.id)[0] ?? step;
  const note: NoteNode = {
    kind: 'note',
    id: uid(),
    boardId: step.boardId,
    text,
    color: NOTE_COLORS[0],
    position: { x: 0, y: 0 },
    width: 220,
    height: 160,
    createdAt: Date.now(),
    filed: true,
    from: { nodeId: step.id, rootId: root.id, title: taskName(root) },
    review: 'todo',
  };
  send({ type: 'upsertNote', note });
  toast('Saved to review later, in Notes.', 'info', { label: 'Open', run: openNotes });
}

export const openNotes = () => dispatchEvent(new Event('forkspace:open-notes'));
/** Open one note, in Notes. */
let wanted: string | null = null;
export const takeWantedNote = () => {
  const w = wanted;
  wanted = null;
  return w;
};
export const openNote = (id: string) => {
  wanted = id;
  dispatchEvent(new Event('forkspace:open-notes'));
  dispatchEvent(new CustomEvent('forkspace:open-note', { detail: id }));
};
/** Notes saved from this agent (any of its steps). */
export const savedFrom = (nodes: Record<string, CanvasNode>, rootId: string) =>
  Object.values(nodes).filter((n): n is NoteNode => n.kind === 'note' && n.from?.rootId === rootId).sort((a, b) => b.createdAt - a.createdAt);
/** A short plain preview of markdown: no table rules, pipes, marks or code fences. */
export const preview = (md: string) =>
  md
    .split('\n')
    .filter((l) => !/^\s*\|?\s*:?-{3,}/.test(l) && !/^\s*```/.test(l))
    .join(' ')
    .replace(/\|/g, ' · ')
    .replace(/[#*`>_]/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
/** Go to the step a saved response came from. */
export const openStep = (nodeId: string) => dispatchEvent(new CustomEvent('forkspace:open-step', { detail: nodeId }));
