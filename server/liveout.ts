import fs from 'node:fs';
import path from 'node:path';
import type { HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import { HOME } from './store.ts';

// A command's output while it runs. Claude Code only hands over a command's output when it ends,
// so a long build or test run is a spinner until then. Claude Code sources CLAUDE_ENV_FILE before
// every shell command: ours copies the command's output, as it comes, to a log named after the
// call (a hook just before the call writes its id). The command, its exit code, what the agent
// sees and the permission check are all unchanged. Forkspace reads the end of each log every
// moment and sends it to the chat, which shows it under the running command. Logs go when the
// command ends. FORKSPACE_LIVE_OUTPUT=off turns it off.

export const LIVE_ON = process.env.FORKSPACE_LIVE_OUTPUT !== 'off';
const ROOT = path.join(HOME, 'live');
const ENV_FILE = path.join(ROOT, 'env.sh');
const TAIL = 4000;
const EVERY = 400;

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The script Claude Code sources before each command. Yours (CLAUDE_ENV_FILE) still runs first. */
function envFile() {
  const yours = process.env.CLAUDE_ENV_FILE && process.env.CLAUDE_ENV_FILE !== ENV_FILE ? `[ -f ${q(process.env.CLAUDE_ENV_FILE)} ] && . ${q(process.env.CLAUDE_ENV_FILE)}\n` : '';
  const body = `${yours}if [ -n "$FORKSPACE_LIVE_DIR" ] && [ -f "$FORKSPACE_LIVE_DIR/next" ]; then
  __fs_id=$(cat "$FORKSPACE_LIVE_DIR/next" 2>/dev/null)
  case "$__fs_id" in *[!A-Za-z0-9_-]*|'') ;; *) exec > >(tee -a "$FORKSPACE_LIVE_DIR/$__fs_id.log") 2> >(tee -a "$FORKSPACE_LIVE_DIR/$__fs_id.log" >&2) ;; esac
  unset __fs_id
fi
`;
  fs.mkdirSync(ROOT, { recursive: true });
  if (!fs.existsSync(ENV_FILE) || fs.readFileSync(ENV_FILE, 'utf8') !== body) fs.writeFileSync(ENV_FILE, body);
  return ENV_FILE;
}

export type LiveSend = (toolId: string, tail: string | null) => void;
export type Live = { env: Record<string, string>; hooks: { pre: HookCallbackMatcher; post: HookCallbackMatcher }; ended: (toolId: string) => void; stop: () => void };

/** Live output for one step: the env for its query, its hooks, and stop() when the step ends. */
export function liveFor(nodeId: string, send: LiveSend): Live | null {
  if (!LIVE_ON) return null;
  let env: string;
  const dir = path.join(ROOT, nodeId.replace(/[^\w-]/g, '_'));
  try {
    env = envFile();
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    return null;
  }
  const seen = new Map<string, number>();
  const timer = setInterval(() => {
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.log'));
    } catch {
      return;
    }
    for (const f of files) {
      const file = path.join(dir, f);
      try {
        const size = fs.statSync(file).size;
        if (seen.get(f) === size) continue;
        seen.set(f, size);
        const fd = fs.openSync(file, 'r');
        const n = Math.min(size, TAIL);
        const buf = Buffer.alloc(n);
        fs.readSync(fd, buf, 0, n, size - n);
        fs.closeSync(fd);
        let tail = buf.toString('utf8');
        if (size > n) tail = tail.slice(tail.indexOf('\n') + 1);
        send(f.slice(0, -4), tail);
      } catch {
        // Gone between the list and the read: the command ended.
      }
    }
  }, EVERY);
  timer.unref?.();
  const done = (id: string) => {
    seen.delete(`${id}.log`);
    fs.rmSync(path.join(dir, `${id}.log`), { force: true });
    send(id, null);
  };
  const safeId = (id: unknown) => (typeof id === 'string' && /^[\w-]+$/.test(id) ? id : null);
  return {
    env: { CLAUDE_ENV_FILE: env, FORKSPACE_LIVE_DIR: dir },
    hooks: {
      pre: {
        matcher: 'Bash',
        hooks: [
          async (inp: any) => {
            const id = safeId(inp?.tool_use_id);
            try {
              if (id) fs.writeFileSync(path.join(dir, 'next'), id);
            } catch {}
            return {};
          },
        ],
      },
      post: {
        matcher: 'Bash',
        hooks: [
          async (inp: any) => {
            const id = safeId(inp?.tool_use_id);
            if (id) done(id);
            return {};
          },
        ],
      },
    },
    ended: (id: string) => void (safeId(id) && seen.has(`${id}.log`) ? done(id) : fs.rmSync(path.join(dir, `${id}.log`), { force: true })),
    stop: () => {
      clearInterval(timer);
      for (const f of seen.keys()) send(f.slice(0, -4), null);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
