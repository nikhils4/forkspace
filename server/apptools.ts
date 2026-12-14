// Forkspace configuring itself. Agents can list the projects, add one, and rename one or change
// its model, from inside a step, without the app's access key. Approval modes are never changed
// here: a new project gets the same mode as the one the agent works in, at most.

import { tool } from '@anthropic-ai/claude-agent-sdk';
import { nanoid } from 'nanoid';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { EFFORT_LEVELS, type Board, type EffortLevel, type Isolation, type PermissionMode, type TurnNode } from '../shared/types.ts';
import * as g from './git.ts';
import { getBoard, save, state } from './store.ts';

export const APP_TOOLS = ['mcp__forkspace__list_projects', 'mcp__forkspace__add_project', 'mcp__forkspace__update_project'];

let emitBoard: (b: Board) => void = () => {};
export const setAppEmit = (fn: (b: Board) => void) => (emitBoard = fn);

const expand = (p: string) => path.resolve(p.replace(/^~(?=$|\/)/, os.homedir()));

/** Make a project (a board) for a folder. Shared by the New project form and the agent tool. */
export async function makeBoard(opts: { cwd: string; name?: string; isolation: Isolation; permissionMode: PermissionMode; home?: boolean }): Promise<Board> {
  const cwd = expand(opts.cwd.trim());
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error(`Folder not found: ${cwd}`);
  const root = await g.repoRoot(cwd);
  if (opts.isolation === 'worktree') {
    if (!root) throw new Error('Worktree mode needs a git repo. Pick "Same folder" or run `git init` there first.');
    if (!(await g.hasCommits(root))) throw new Error('This repo has no commits yet. Make one commit first, then create the board.');
  }
  const board: Board = {
    id: nanoid(8),
    name: opts.name?.trim().slice(0, 80) || path.basename(cwd),
    cwd,
    // Home is never treated as a repo, even when the home folder is one (dotfiles): no snapshots of ~.
    ...(opts.home ? { home: true } : { repoRoot: root ?? undefined, relPath: root ? path.relative(root, cwd) : undefined }),
    isolation: opts.isolation,
    permissionMode: opts.permissionMode,
    learn: { on: true, level: 'growing' },
    createdAt: Date.now(),
    links: [],
  };
  // Home is first in every list.
  if (opts.home) state.boards.unshift(board);
  else state.boards.push(board);
  save();
  emitBoard(board);
  return board;
}

const home = (p: string) => p.replace(os.homedir(), '~');
const describe = (b: Board) => `- ${b.name}  (id ${b.id})  folder ${home(b.cwd)}  ${b.isolation === 'worktree' ? 'worktrees' : 'same folder'}${b.model ? `  model ${b.model}` : ''}`;

export function appTools(me: TurnNode) {
  const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
  const fail = (s: string) => ({ content: [{ type: 'text' as const, text: s }], isError: true });
  const find = (p: string) => state.boards.find((b) => !b.home && b.id === p) ?? state.boards.find((b) => !b.home && b.name.toLowerCase() === p.toLowerCase());
  return [
    tool('list_projects', 'List the projects set up in Forkspace: name, id, folder, and whether each runs in worktrees or the same folder.', {}, async () =>
      text(state.boards.some((b) => !b.home) ? state.boards.filter((b) => !b.home).map(describe).join('\n') : 'No projects yet.'),
    ),
    tool(
      'add_project',
      'Add a folder as a project in Forkspace, so the person can start agents in it. Use this when asked to add, set up or configure projects in Forkspace. It shows up in their left bar straight away.',
      {
        folder: z.string().describe('The folder, absolute or starting with ~'),
        name: z.string().optional().describe('Name to show (default: the folder name)'),
        isolation: z.enum(['worktree', 'none']).optional().describe('worktree: each thread works in its own git worktree (needs a git repo with a commit). none: agents work in the folder itself. Default: worktree for git repos with commits, otherwise none'),
      },
      async (a) => {
        const cwd = expand(a.folder);
        const already = state.boards.find((b) => b.cwd === cwd);
        if (already) return text(`Already a project: ${describe(already)}`);
        let isolation = a.isolation as Isolation | undefined;
        if (!isolation) {
          const root = fs.existsSync(cwd) ? await g.repoRoot(cwd) : null;
          isolation = root && (await g.hasCommits(root)) ? 'worktree' : 'none';
        }
        const mine = getBoard(me.boardId)?.permissionMode ?? 'default';
        try {
          const b = await makeBoard({ cwd, name: a.name, isolation, permissionMode: mine });
          return text(`Added: ${describe(b)}\nApproval mode: same as this project. The person can change it in the project's settings.`);
        } catch (e: any) {
          return fail(String(e?.message ?? e));
        }
      },
    ),
    tool(
      'update_project',
      "Rename a Forkspace project or change which model and effort its agents use. Approval modes can't be changed here: the person does that in the project's settings.",
      {
        project: z.string().describe('Project id or exact name (from list_projects)'),
        name: z.string().optional(),
        model: z.string().optional().describe('Model id or alias (opus, sonnet, haiku), or "default"'),
        effort: z.enum(EFFORT_LEVELS as [EffortLevel, ...EffortLevel[]]).optional(),
      },
      async (a) => {
        const b = find(a.project);
        if (!b) return fail(`No project "${a.project}". Use list_projects.`);
        if (a.name?.trim()) b.name = a.name.trim().slice(0, 80);
        if (a.model) b.model = a.model === 'default' ? undefined : a.model.trim().slice(0, 80);
        if (a.effort) b.effort = a.effort;
        save();
        emitBoard(b);
        return text(`Updated: ${describe(b)}`);
      },
    ),
  ];
}
