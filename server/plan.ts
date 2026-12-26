import type { Board, PermissionMode, TurnNode } from '../shared/types.ts';
import { planText } from '../shared/plan.ts';
import { isGo, sdkMode } from './guard.ts';
import { readOnlyStep } from './team.ts';

// Plan, approve, then build. A plan step only reads (edits are off and the safety hook turns away
// commands that write, as in Team mode's brief), asks its questions, and ends with the plan as its
// message. Build it is the next step in the same chat, in the project's own mode, with that plan
// in its message.

/** What a new step is, given what was asked. Team tasks, repeats and look-only steps never plan, and Build it needs a plan before it. */
export function stepPlan(asked: TurnNode['plan'], parent: TurnNode | null, never: boolean): TurnNode['plan'] {
  if (never) return undefined;
  if (asked === 'plan') return 'plan';
  if (asked === 'build' && parent && planText(parent)) return 'build';
  return undefined;
}

/** What a plan step is told, in front of the person's message. */
export function planNote(node: TurnNode, parent: TurnNode | null, board: Board) {
  const again = parent?.plan === 'plan' && !!planText(parent);
  const ask = isGo(board.permissionMode)
    ? '- Go mode doesn\'t stop to ask. Where you would ask, pick the reading that is safest to undo and put it in the plan as an "Assumed:" line.'
    : '- Hold your question round first, as usual, before you write the plan. Then put the answers in the plan, so the build needs no more questions.';
  return `[Forkspace: this step is Plan. Read the code and write a plan. Change nothing: no edits and no commands that write. Forkspace turns those away in this step.
${
    again
      ? '- The person wants changes to your plan. Write the whole plan again with their changes. Ask only about something new.'
      : ask
  }
- The plan, short and in plain words: what you'll change and where, as numbered steps with the files; how you'll check it works; what you won't touch.
- Your last message is the plan, and only the plan. Forkspace shows it to the person with Build it and Change plan. Then stop.]

[The person's message]
`;
}

/** What a Build it step is told, in front of the person's message: the plan they approved. */
export function buildNote(parent: TurnNode | null) {
  const plan = parent ? planText(parent) : '';
  if (!plan) return '';
  return `[Forkspace: the person approved your plan. Build it now: you can change files. Follow the plan. Its questions are settled, so don't ask them again. If the code means a step must change, change it and say what and why in your report.

The approved plan:
${plan}]

[The person's message]
`;
}

/** In front of a step's message, for Plan and Build it. Empty for every other step. */
export function planPrefix(node: TurnNode, parent: TurnNode | null, board: Board) {
  if (node.plan === 'plan') return planNote(node, parent, board);
  if (node.plan === 'build') return buildNote(parent);
  return '';
}

/** The SDK's mode for a step. A plan step runs in the project's own mode (Go still never stops),
 * with edits off. Claude Code's own plan mode isn't used: it saves its plan to a file under
 * ~/.claude, which a step that can't write never could. */
export function stepMode(node: TurnNode, mode: PermissionMode) {
  const m = sdkMode(mode);
  return node.plan === 'plan' && m === 'plan' ? 'default' : m;
}

const EDITS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

/** Tools a step goes without. Team mode's brief and plan steps only read; Go mode never stops to ask. */
export function toolsOff(node: TurnNode, mode: PermissionMode) {
  const go = isGo(mode);
  const base = ['CronCreate', 'CronDelete', 'CronList'];
  if (node.plan === 'plan') return [...base, ...EDITS, 'EnterPlanMode', 'ExitPlanMode', ...(go ? ['AskUserQuestion'] : [])];
  if (readOnlyStep(node)) return [...base, ...EDITS, ...(node.lookOnly ? ['AskUserQuestion'] : [])];
  return [...base, ...(go ? ['AskUserQuestion'] : [])];
}

/** A step that changes nothing: what it may run is checked, and it gets no browser. */
export const readsOnly = (node: TurnNode) => readOnlyStep(node) || node.plan === 'plan';
