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
/** Go to the step a saved response came from. */
export const openStep = (nodeId: string) => dispatchEvent(new CustomEvent('forkspace:open-step', { detail: nodeId }));
