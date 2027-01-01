import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ToolRow, ToolsInfo, ToolsRun } from '../shared/types.ts';
import { checkTools, inCloud, olderThan } from './toolcheck.ts';
import { save, state } from './store.ts';

// Keeps git and gh, the two tools agents lean on, up to date through Homebrew: a button in Settings →
// Updates, and once a day by itself while no agent is working. Only the copy agents really run (the
// first on Forkspace's PATH) counts, and only when it is Homebrew's: Apple's git, or a gh from another
// installer, is left alone, with the command that would put it in Homebrew's hands.

export const TOOLS = ['git', 'gh'] as const;
type Name = (typeof TOOLS)[number];
export const DAY = 86_400_000;
/** Where Homebrew lives when the Mac app starts Forkspace without it on PATH. */
const BREWS = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew', '/home/linuxbrew/.linuxbrew/bin/brew'];

type Ran = { ok: boolean; out: string; err: string };
const ran = (cmd: string, args: string[], timeout: number, env: NodeJS.ProcessEnv = process.env) =>
  new Promise<Ran | null>((res) =>
    execFile(cmd, args, { timeout, maxBuffer: 8 << 20, env }, (e: any, stdout, stderr) =>
      res(e?.code === 'ENOENT' ? null : { ok: !e, out: String(stdout ?? ''), err: String(stderr ?? '') }),
    ),
  );

/** The first `name` on this PATH that can run, as agents would find it. */
export function onPath(name: string, PATH = process.env.PATH ?? ''): string | undefined {
  for (const dir of PATH.split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, name);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      if (fs.statSync(p).isFile()) return p;
    } catch {}
  }
}

const findBrew = () => onPath('brew') ?? BREWS.find((p) => fs.existsSync(p));

/** What `brew info --json=v2` says about one formula. */
export interface BrewFormula {
  name: string;
  versions?: { stable?: string };
  installed?: { version: string }[];
}

/** "2.52.0_1" → "2.52.0": the _1 is Homebrew's own rebuild number, not the tool's version. */
const bare = (v?: string) => v?.replace(/_\d+$/, '');

/** One tool's row: what agents run (its real path and version), against what Homebrew has. */
export function toolRow(name: Name, found: { path?: string; version?: string }, f: BrewFormula | undefined, prefix: string | undefined): ToolRow {
  const kept = bare(f?.installed?.[0]?.version);
  const newest = f?.versions?.stable;
  const brew = !!prefix && !!found.path && found.path.startsWith(`${prefix}/Cellar/`);
  if (brew) return { name, version: found.version ?? kept, brew, ...(kept && newest && olderThan(kept, newest) ? { latest: newest } : {}) };
  const row: ToolRow = { name, version: found.version, brew: false };
  if (!prefix) return { ...row, why: found.path ? 'Homebrew isn’t on this Mac, so Forkspace can’t update it.' : 'Not installed, and Homebrew isn’t on this Mac.', command: '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"' };
  if (!found.path) return { ...row, why: 'Not installed.', command: `brew install ${name}` };
  if (kept) return { ...row, why: `Homebrew has it, but Forkspace finds ${found.path} first on its PATH. Put ${prefix}/bin before it.` };
  return { ...row, why: `This is ${found.path.startsWith('/usr/bin/') ? 'Apple’s copy' : found.path}, not Homebrew’s, so Forkspace leaves it alone.`, command: `brew install ${name}` };
}

/** git and gh as agents here would find them, with what Homebrew has. fresh: `brew update` first. */
async function look(fresh: boolean): Promise<{ rows: ToolRow[]; brew?: string }> {
  const brew = findBrew();
  const env = brewEnv(brew);
  if (brew && fresh) await ran(brew, ['update', '--quiet'], 180_000, env);
  const [info, ...found] = await Promise.all([
    brew ? ran(brew, ['info', '--json=v2', '--formula', ...TOOLS], 60_000, { ...env, HOMEBREW_NO_AUTO_UPDATE: '1' }) : null,
    ...TOOLS.map(async (name) => {
      const p = onPath(name);
      if (!p) return {};
      const v = await ran(p, ['--version'], 8000);
      let real = p;
      try {
        real = fs.realpathSync(p);
      } catch {}
      return { path: real, version: v?.out.match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] };
    }),
  ]);
  let formulae: BrewFormula[] = [];
  try {
    if (info?.ok) formulae = JSON.parse(info.out).formulae ?? [];
  } catch {}
  const prefix = brew && path.dirname(path.dirname(brew));
  return { brew, rows: TOOLS.map((name, i) => toolRow(name, found[i], formulae.find((f) => f.name === name), prefix)) };
}

/** Homebrew's own bin on PATH (it calls its tools by name), and no hints in its output. */
const brewEnv = (brew?: string): NodeJS.ProcessEnv => ({
  ...process.env,
  PATH: brew ? `${path.dirname(brew)}${path.delimiter}${process.env.PATH ?? ''}` : process.env.PATH,
  HOMEBREW_NO_ENV_HINTS: '1',
});

const info = (rows: ToolRow[], brew: boolean): ToolsInfo => ({ supported: true, brew, tools: rows, auto: !state.toolsAutoOff, last: state.toolsLast });

/** git and gh here. On a cloud server they come with the server and are updated with it. */
export async function toolsInfo(fresh = false): Promise<ToolsInfo> {
  if (inCloud()) return { supported: false, brew: false, tools: [], auto: false };
  const { rows, brew } = await look(fresh);
  return info(rows, !!brew);
}

/** What Homebrew said when it failed, in one line. */
export const brewError = (r: Ran | null) =>
  !r ? 'Homebrew could not be started.' : (`${r.err}\n${r.out}`.split('\n').find((l) => /^Error:/.test(l.trim()))?.trim().replace(/^Error:\s*/, '') ?? 'Homebrew stopped with an error.').slice(0, 300);

/** "Updated gh 2.83.2 → 2.108.0 and git 2.52.0 → 2.98.0" */
export const updatedNote = (due: ToolRow[]) => `Updated ${due.map((t) => `${t.name} ${t.version ? `${t.version} → ` : 'to '}${t.latest}`).join(' and ')}`;

let going: Promise<ToolsInfo> | undefined;
/** While Homebrew swaps git and gh: a chat starting now waits for it (runner.ts). */
let swapping: Promise<unknown> | undefined;
export const toolsSwapping = () => swapping;
/** Whether an agent is working, told by index.ts. */
let agentsBusy = () => false;
export const BUSY_NOTE = 'Agents are working. Forkspace updates git and gh once they stop.';

/** Update the Homebrew git and gh that are behind. One at a time: a second press waits for the first.
 *  Never while an agent works: it would swap git under a running command. */
export function updateTools(auto = false): Promise<ToolsInfo> {
  return (going ??= (async () => {
    if (inCloud()) return toolsInfo();
    const { rows, brew } = await look(true);
    const due = rows.filter((t) => t.brew && t.latest);
    let last: ToolsRun;
    if (!brew) last = { at: Date.now(), ok: false, note: 'Homebrew isn’t on this Mac.', auto };
    else if (!due.length) last = { at: Date.now(), ok: true, note: rows.some((t) => t.brew) ? 'Already up to date.' : 'Nothing here that Forkspace can update.', auto };
    // Checked again here, after `brew update`, just before anything changes. Not saved: the daily one tries again next hour.
    else if (agentsBusy()) return { ...info(rows, true), last: { at: Date.now(), ok: false, note: BUSY_NOTE, auto } };
    else {
      // Only git and gh: not other programs that share their libraries, and no clean-up of old versions.
      const up = ran(brew, ['upgrade', '--formula', ...due.map((t) => t.name)], 15 * 60_000, {
        ...brewEnv(brew),
        HOMEBREW_NO_AUTO_UPDATE: '1',
        HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK: '1',
        HOMEBREW_NO_INSTALL_CLEANUP: '1',
      });
      swapping = up;
      const r = await up.finally(() => (swapping = undefined));
      last = { at: Date.now(), ok: !!r?.ok, note: r?.ok ? updatedNote(due) : brewError(r), auto };
    }
    console.log(`  Tools: ${last.note}${auto ? ' (daily update)' : ''}`);
    state.toolsLast = last;
    save();
    // What agents are told about gh (its version) is checked again, so a new chat's warning goes away.
    await checkTools(true);
    return due.length && last.ok ? toolsInfo() : info(rows, !!brew);
  })().finally(() => (going = undefined)));
}

/** The daily update is on and a day has gone by since the last one. */
export const autoDue = (s: { toolsAutoOff?: boolean; toolsLast?: ToolsRun }, now: number) => !s.toolsAutoOff && (!s.toolsLast || now - s.toolsLast.at >= DAY);

/** Once an hour, see if the daily update is due, and run it when no agent is working (it would swap
 *  git under a running command). FORKSPACE_TOOL_UPDATE=off: never by itself; the button still works. */
export function startToolUpdates(busy: () => boolean) {
  agentsBusy = busy;
  if (inCloud() || process.env.FORKSPACE_TOOL_UPDATE === 'off') return;
  const tick = () => {
    if (!going && autoDue(state, Date.now()) && !agentsBusy()) updateTools(true).catch((e) => console.warn(`  Tools: the daily update failed: ${e?.message ?? e}`));
  };
  setTimeout(tick, 5 * 60_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
