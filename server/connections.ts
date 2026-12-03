import { query } from '@anthropic-ai/claude-agent-sdk';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';

// What an agent here can reach: its MCP servers and claude.ai connectors (Linear, Gmail…), and
// whether the gh command line is signed in for GitHub. Checked by starting an agent and asking
// for its connections without sending it anything, so no model call is made.

const run = promisify(execFile);

export type Connection = { name: string; status: string; source: string };
export type Connections = { at: number; list: Connection[]; github: { ok: boolean; account?: string; error?: string } };

let cache: Connections | null = null;

async function github(): Promise<Connections['github']> {
  try {
    const { stdout, stderr } = await run('gh', ['auth', 'status'], { timeout: 8000 });
    const out = `${stdout}\n${stderr}`;
    const account = out.match(/account (\S+)/)?.[1];
    return { ok: true, account };
  } catch (e: any) {
    const out = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`;
    if (/not logged|no oauth token|gh auth login/i.test(out)) return { ok: false, error: 'gh is not signed in. Run gh auth login in a terminal.' };
    if (e?.code === 'ENOENT') return { ok: false, error: 'The gh command line is not installed.' };
    return { ok: false, error: out.trim().split('\n')[0] || 'gh could not be checked.' };
  }
}

async function mcp(cwd: string): Promise<Connection[]> {
  const abort = new AbortController();
  let hold = () => {};
  const held = new Promise<void>((r) => (hold = r));
  async function* nothing() {
    await held;
  }
  const q = query({ prompt: nothing() as any, options: { cwd, abortController: abort, persistSession: false } });
  // Drain messages in the background (none arrive without a prompt, but the stream must be read).
  void (async () => {
    try {
      for await (const _ of q) {
      }
    } catch {}
  })();
  let list: any[] = [];
  const start = Date.now();
  try {
    while (Date.now() - start < 9000) {
      await new Promise((r) => setTimeout(r, 400));
      list = (await (q as any).mcpServerStatus().catch(() => null)) ?? list;
      const pending = list.some((x) => x.status === 'pending');
      if (!pending && list.some((x) => x.scope === 'claudeai') && Date.now() - start > 1500) break;
    }
  } finally {
    hold();
    abort.abort();
  }
  return list.map((x) => ({ name: String(x.name), status: String(x.status), source: String(x.scope ?? 'local') }));
}

export async function connections(cwd = os.homedir(), fresh = false): Promise<Connections> {
  if (cache && !fresh && Date.now() - cache.at < 60_000) return cache;
  const [list, gh] = await Promise.all([mcp(cwd).catch(() => []), github()]);
  cache = { at: Date.now(), list, github: gh };
  return cache;
}
