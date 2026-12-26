// A command's output while it runs (server/liveout.ts), without a model: the env file Claude Code
// sources before each command is run here by bash and by zsh. Run: npm run check:liveout
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.FORKSPACE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-live-'));
const { liveFor } = await import('../server/liveout.ts');
let bad = 0;
const ok = (name: string, v: boolean, extra?: unknown) => (console.log(`${v ? 'ok  ' : 'FAIL'} ${name}${v || extra === undefined ? '' : ` ${JSON.stringify(extra)}`}`), v || bad++);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (sh: string) => { try { execFileSync('which', [sh], { stdio: 'ignore' }); return true; } catch { return false; } };

const sent: [string, string | null][] = [];
const live = liveFor('node-1', (id, tail) => sent.push([id, tail]))!;
ok('turned on, with an env file and its own folder', !!live && fs.existsSync(live.env.CLAUDE_ENV_FILE) && fs.existsSync(live.env.FORKSPACE_LIVE_DIR));

async function runAs(sh: string, id: string, cmd: string) {
  await (live.hooks.pre.hooks[0] as any)({ tool_use_id: id });
  const p = spawn(sh, ['-c', `. "$CLAUDE_ENV_FILE"\n${cmd}`], { env: { ...process.env, ...live.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (err += d));
  const code = await new Promise<number>((r) => p.on('close', (c) => r(c ?? -1)));
  return { out, err, code };
}

for (const sh of ['bash', 'zsh'].filter(has)) {
  sent.length = 0;
  const id = `toolu_${sh}`;
  const run = runAs(sh, id, 'for i in 1 2 3; do echo "line $i"; echo "err $i" >&2; sleep 0.4; done; exit 3');
  await sleep(900);
  const midway = sent.filter(([t, tail]) => t === id && tail).at(-1)?.[1] ?? '';
  ok(`${sh}: output reaches the chat while it runs`, midway.includes('line 1') && !midway.includes('line 3'), midway);
  const r = await run;
  ok(`${sh}: the exit code is the command's own`, r.code === 3, r.code);
  ok(`${sh}: stdout and stderr stay apart for Claude Code`, r.out.includes('line 3') && !r.out.includes('err') && r.err.includes('err 3'), r);
  await sleep(500);
  const all = sent.filter(([t, tail]) => t === id && tail).at(-1)?.[1] ?? '';
  // Two copies write it (stdout and stderr), so a line of one can land just before the other's.
  ok(`${sh}: the log has both`, ['line 1', 'err 1', 'line 3', 'err 3'].every((l) => all.includes(l)), all);
  live.ended(id);
  ok(`${sh}: when it ends, its log goes and the chat is told`, !fs.existsSync(path.join(live.env.FORKSPACE_LIVE_DIR, `${id}.log`)) && sent.at(-1)?.[0] === id && sent.at(-1)?.[1] === null);
}

// An id that isn't a plain id is never used as a file name.
fs.writeFileSync(path.join(live.env.FORKSPACE_LIVE_DIR, 'next'), '../../evil');
const r = await runAs('bash', '../../evil', 'echo hi');
ok('a strange id is ignored, and the command still runs', r.code === 0 && r.out === 'hi\n' && !fs.readdirSync(live.env.FORKSPACE_LIVE_DIR).some((f) => f.endsWith('.log')));

live.stop();
ok('stop() removes the step\'s folder', !fs.existsSync(live.env.FORKSPACE_LIVE_DIR));

process.env.FORKSPACE_LIVE_OUTPUT = 'off';
fs.rmSync(process.env.FORKSPACE_HOME!, { recursive: true, force: true });
console.log(bad ? `\n${bad} failed` : '\nAll passed');
process.exit(bad ? 1 : 0);
