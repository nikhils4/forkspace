// How often Forkspace's own agent tools (diagram, note, review_changes, start_task and the rest) fail,
// and why, read from the chats already saved on this Mac. Nothing new is recorded: every tool call and
// its result is in the saved state. Failures with the same cause are grouped, so the worst problem is
// at the top, with when it last happened and one real example. Read only; Forkspace can stay open.
//   Run: npm run tool-health                 (the last 30 days)
//        npm run tool-health -- --days 7     (or any number; 0 for everything)
//        npm run tool-health -- --tool diagram
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../server/statelog.ts';

const PREFIX = 'mcp__forkspace__';
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const days = Number(arg('days') ?? 30);
const only = arg('tool');
const since = days > 0 ? Date.now() - days * 86_400_000 : 0;

const home = process.env.FORKSPACE_HOME || path.join(os.homedir(), '.forkspace');
const doc = new StateFile(home).load()?.doc;
if (!doc) {
  console.log(`Nothing saved in ${home} yet.`);
  process.exit(0);
}

type Ev = { t: string; name?: string; input?: any; result?: unknown; isError?: boolean; sub?: Ev[] };
const textOf = (r: unknown): string => (typeof r === 'string' ? r : Array.isArray(r) ? r.map((b: any) => b?.text ?? '').join(' ') : JSON.stringify(r ?? ''));

/** One cause for failures that differ only in their details (a file, a name, a number). */
function reason(ev: Ev, msg: string): string {
  if (ev.input?.__unparsedToolInput || /could not be parsed as JSON/.test(msg)) return 'the agent sent broken JSON (rejected by Claude Code before Forkspace saw it)';
  const shape = msg.match(/Input validation error[\s\S]*?"code":\s*"(\w+)"[\s\S]*?"path":\s*\[([^\]]*)\]/);
  if (shape) return `input refused by its shape: ${shape[1]} at ${shape[2].replace(/\s+/g, '').replace(/\d+/g, 'N') || 'top'}`;
  if (/interrupted before a result/.test(msg)) return 'cut off before it finished (the step was stopped or Forkspace restarted)';
  if (/doesn't want to take this action/.test(msg)) return 'you declined it';
  if (/reached your .* limit|usage limit/i.test(msg)) return 'the model ran out of usage';
  if (/authenticate|auth login/i.test(msg)) return 'Claude sign-in had expired';
  if (/not a git repository|Not a valid object name HEAD/.test(msg)) return 'not a git repo, or no commit yet';
  if (/as its full path/.test(msg)) return 'a short path from another project (drawn since this fix)';
  if (/there is no file/.test(msg)) return 'names a file that is not there';
  if (/" is not in /.test(msg)) return 'names a function that is not in its file';
  return (
    msg
      .replace(/<\/?tool_use_error>/g, '')
      .split(/\n|(?<=[.!?])\s/)[0]
      .replace(/(\/[\w.@()[\]-]+)+/g, '<path>')
      .replace(/"[^"]*"|'[^']*'/g, '"…"')
      .replace(/\d+/g, 'N')
      .trim()
      .slice(0, 110) || 'failed with no message'
  );
}

type Group = { n: number; last: number; example: string; projects: Set<string> };
const tools = new Map<string, { calls: number; failed: number; reasons: Map<string, Group> }>();
const boards = new Map<string, string>((doc.boards ?? []).map((b: any) => [b.id, b.home ? 'Home' : b.name]));

function walk(events: Ev[] | undefined, at: number, project: string) {
  for (const e of events ?? []) {
    if (e.t !== 'tool') continue;
    walk(e.sub, at, project);
    if (!e.name?.startsWith(PREFIX)) continue;
    const name = e.name.slice(PREFIX.length);
    if (only && name !== only) continue;
    const t = tools.get(name) ?? { calls: 0, failed: 0, reasons: new Map() };
    tools.set(name, t);
    t.calls++;
    if (!e.isError) continue;
    t.failed++;
    const msg = textOf(e.result).replace(/\s+/g, ' ').trim();
    const why = reason(e, msg);
    const g = t.reasons.get(why) ?? { n: 0, last: 0, example: '', projects: new Set() };
    t.reasons.set(why, g);
    g.n++;
    g.projects.add(project);
    if (at >= g.last) {
      g.last = at;
      g.example = msg.slice(0, 220);
    }
  }
}
for (const n of doc.nodes ?? []) {
  const at = n.finishedAt ?? n.createdAt ?? 0;
  if (n.kind !== 'turn' || at < since) continue;
  walk(n.events, at, boards.get(n.boardId) ?? '?');
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const pct = (a: number, b: number) => (a && b ? `${((100 * a) / b).toFixed(a * 100 < b ? 1 : 0)}%` : '0%');
const list = [...tools.entries()].sort((a, b) => b[1].failed - a[1].failed || b[1].calls - a[1].calls);
console.log(`\nForkspace tool failures, ${days > 0 ? `last ${days} days` : 'all saved chats'}\n`);
if (!list.length) console.log('  No Forkspace tool calls in that time.');
for (const [name, t] of list) {
  console.log(`${name.padEnd(18)} ${String(t.failed).padStart(4)} of ${String(t.calls).padEnd(5)} failed  ${pct(t.failed, t.calls)}`);
  for (const [why, g] of [...t.reasons.entries()].sort((a, b) => b[1].n - a[1].n)) {
    console.log(`  ${String(g.n).padStart(4)}  ${why}`);
    console.log(`        last ${day(g.last)} in ${[...g.projects].slice(0, 4).join(', ')}${g.projects.size > 4 ? '…' : ''}`);
    console.log(`        e.g. ${g.example}`);
  }
}
console.log('');
