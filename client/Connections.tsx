import { useEffect, useMemo, useState } from 'react';
import { Icon } from './icons.tsx';
import { request, toast, useStore } from './store.ts';
import { ask } from './ui.tsx';

// What your agents can reach, and the buttons to fix it: the Claude account they run on, GitHub
// through gh, Chrome, and every claude.ai connector and MCP server, per project. Add, remove, sign
// in, reconnect, or turn one off for a project. Changes go through Claude Code itself, so they
// apply wherever you use Claude Code.

type Tool = { name: string; description?: string };
type Conn = { name: string; status: string; source: string; error?: string; where?: string; kind?: string; tools?: Tool[] };
type Account = { email?: string; plan?: string; provider?: string; apiKeySource?: string; tokenSource?: string };
type Result = { at: number; cwd: string; list: Conn[]; github: { ok: boolean; account?: string; error?: string }; account?: Account; chrome: { bridge: boolean }; error?: string };
type Scope = 'user' | 'local' | 'project';

const CLAUDEAI_CONNECTORS = 'https://claude.ai/settings/connectors';
/** Hosted servers that sign you in through the browser. Checked to answer at these addresses. */
const PRESETS = [
  { name: 'linear', label: 'Linear', url: 'https://mcp.linear.app/mcp' },
  { name: 'notion', label: 'Notion', url: 'https://mcp.notion.com/mcp' },
  { name: 'sentry', label: 'Sentry', url: 'https://mcp.sentry.dev/mcp' },
  { name: 'atlassian', label: 'Jira and Confluence', url: 'https://mcp.atlassian.com/v1/mcp' },
  { name: 'vercel', label: 'Vercel', url: 'https://mcp.vercel.com' },
  { name: 'supabase', label: 'Supabase', url: 'https://mcp.supabase.com/mcp' },
  { name: 'stripe', label: 'Stripe', url: 'https://mcp.stripe.com' },
];

const label = (c: Conn) => c.name.replace(/^claude\.ai\s+/i, '').replace(/^plugin:[^:]+:/, '');
const STATUS: Record<string, [string, string]> = {
  connected: ['Connected', 'ok'],
  'needs-auth': ['Needs sign-in', 'warn'],
  failed: ['Failed', 'err'],
  pending: ['Connecting', 'muted'],
  disabled: ['Off here', 'muted'],
};
const ORDER: Record<string, number> = { 'needs-auth': 0, failed: 1, connected: 2, pending: 3, disabled: 4 };
const FROM: Record<string, string> = {
  claudeai: 'claude.ai connector',
  user: 'Claude Code, every project',
  local: 'Claude Code, this project only',
  project: "This project's .mcp.json, shared with anyone who clones it",
  plugin: 'A Claude Code plugin',
  dynamic: 'Added by Claude Code while it runs',
  sdk: 'Added by Forkspace',
  managed: 'Set by your organisation',
  enterprise: 'Set by your organisation',
};
const tag = (s: string) => (s === 'claudeai' ? 'claude.ai' : s === 'plugin' || s === 'dynamic' ? 'plugin' : s === 'local' || s === 'project' ? 'this project' : 'Claude Code');
const removable = (c: Conn) => c.source === 'user' || c.source === 'local' || c.source === 'project';
const isClaudeAi = (c: Conn) => c.source === 'claudeai';
const web = (c: Conn) => c.kind === 'http' || c.kind === 'sse';

function accountText(a?: Account, error?: string): [string, string, string?] {
  if (error) return ['Could not check', 'err', `Claude Code did not answer, so this is not known. Press Check again. It said: ${error}`];
  const out = !a || (a.provider === 'firstParty' || !a.provider) && !a.email && !a.plan && !a.apiKeySource && (!a.tokenSource || a.tokenSource === 'none');
  if (out) return ['Not signed in', 'warn', 'Agents need a Claude login or an API key. Run claude in a terminal and sign in, or set ANTHROPIC_API_KEY before starting Forkspace.'];
  if (a.provider && a.provider !== 'firstParty') return [`Through ${a.provider === 'bedrock' ? 'Amazon Bedrock' : a.provider === 'vertex' ? 'Google Vertex' : a.provider}`, 'ok'];
  if (a.apiKeySource) return [`API key (${a.apiKeySource})`, 'ok'];
  return [[a.plan, a.email].filter(Boolean).join(' · ') || 'Signed in', 'ok'];
}

export function ConnectionsSection() {
  const { boards } = useStore();
  const projects = useMemo(() => [...boards].sort((a, b) => Number(!!b.home) - Number(!!a.home)), [boards]);
  const [boardId, setBoardId] = useState<string>(() => boards.find((b) => !b.home)?.id ?? boards[0]?.id ?? '');
  const board = boards.find((b) => b.id === boardId);
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [signing, setSigning] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = (fresh = false) => {
    setBusy(true);
    request<Result>({ type: 'connections', fresh, boardId: boardId || undefined })
      .then(setRes, (e: Error) => toast(e.message, 'error'))
      .finally(() => setBusy(false));
  };
  useEffect(() => load(), [boardId]);

  const act = async (c: Conn, action: 'reconnect' | 'on' | 'off' | 'signOut' | 'remove') => {
    if (action === 'remove') {
      const yes = await ask({
        title: `Remove ${label(c)}?`,
        body: c.source === 'project' ? "It comes out of this project's .mcp.json, for everyone who uses the project." : 'Agents lose its tools. You can add it again later.',
        ok: 'Remove',
        danger: true,
      });
      if (!yes) return;
    }
    setActing(c.name);
    try {
      const r = await request<Result>({ type: 'connection', action, name: c.name, scope: c.source, boardId: boardId || undefined });
      setRes(r);
      const after = r.list.find((x) => x.name === c.name);
      if (action === 'reconnect' && after?.status === 'connected') toast(`${label(c)} is connected.`);
      if (action === 'remove') toast(`Removed ${label(c)}.`);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setActing(null);
    }
  };

  const signIn = async (name: string) => {
    setSigning(name);
    try {
      const r = await request<{ url?: string; done?: boolean }>({ type: 'connection', action: 'signIn', name, boardId: boardId || undefined });
      if (r.url) {
        window.open(r.url, '_blank', 'noopener');
        toast('Finish on claude.ai, then press Check again.');
      } else toast('Signed in.');
      load(true);
    } catch (e: any) {
      if (!/stopped/i.test(e.message)) toast(e.message, 'error');
    } finally {
      setSigning(null);
    }
  };
  const cancelSignIn = () => void request({ type: 'connection', action: 'cancelSignIn' }).catch(() => {});

  const list = [...(res?.list ?? [])].sort((a, b) => (ORDER[a.status] ?? 5) - (ORDER[b.status] ?? 5) || label(a).localeCompare(label(b)));
  const have = (p: (typeof PRESETS)[number]) => list.some((c) => c.name.toLowerCase() === p.name || label(c).toLowerCase() === p.label.toLowerCase() || (p.name === 'atlassian' && /atlassian|jira/i.test(c.name)));
  const [acc, accTone, accHint] = accountText(res?.account, res?.error);

  return (
    <section className="card-section">
      <h3>
        <Icon name="plug" size={16} /> Connections
        <span className="spacer" />
        <button className="btn sm ghost" onClick={() => load(true)} disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="refresh" size={12} />} Check again
        </button>
      </h3>
      <p className="faint">What your agents can use, and the buttons to fix it. Agents wait for these to connect before they start.</p>
      {projects.length > 1 && (
        <label className="cn-project">
          <span>As agents see it in</span>
          <select value={boardId} onChange={(e) => setBoardId(e.target.value)}>
            {projects.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!res && <div className="faint pad">{busy ? 'Checking…' : 'Could not check.'}</div>}
      {res && (
        <div className="cn-list">
          <div className="cn-row">
            <span className="cn-name">
              <Icon name="spark" size={13} /> Claude <em>the account agents run on</em>
            </span>
            <span className={`cn-pill ${accTone}`}>{acc}</span>
          </div>
          {accHint && <div className="cn-hint">{accHint}</div>}
          <div className="cn-row">
            <span className="cn-name">
              <Icon name="branch" size={13} /> GitHub <em>gh command line</em>
            </span>
            {res.github.ok ? <span className="cn-pill ok">Signed in{res.github.account ? ` as ${res.github.account}` : ''}</span> : <span className="cn-pill err">Not ready</span>}
          </div>
          {!res.github.ok && <div className="cn-hint">{res.github.error} Agents read pull requests and their comments with gh, and Forkspace watches your pull requests with it.</div>}
          <div className="cn-row">
            <span className="cn-name">
              <Icon name="globe" size={13} /> Chrome <em>your own browser, when you ask for it</em>
            </span>
            {res.chrome.bridge ? <span className="cn-pill ok">Set up</span> : <span className="cn-pill muted">Not set up</span>}
          </div>
          <div className="cn-hint">
            {res.chrome.bridge
              ? 'Say "use Chrome" in a message and the agent works in your Chrome. The Claude extension is checked the first time it does.'
              : 'Install the Claude extension in Chrome and sign in with the same Claude account, then run claude --chrome once in a terminal.'}
          </div>

          {list.map((c) => {
            const [text, tone] = STATUS[c.status] ?? [c.status, 'muted'];
            const isOpen = open === c.name;
            const busyHere = acting === c.name || signing === c.name;
            return (
              <div key={c.name} className={`cn-item ${isOpen ? 'open' : ''}`}>
                <button className="cn-row cn-head" onClick={() => setOpen(isOpen ? null : c.name)} aria-expanded={isOpen}>
                  <span className="cn-name">
                    <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} /> {label(c)} <em>{tag(c.source)}</em>
                    {c.tools?.length ? <em>· {c.tools.length} tools</em> : null}
                  </span>
                  {busyHere ? <span className="spinner" /> : <span className={`cn-pill ${tone}`}>{text}</span>}
                </button>
                {isOpen && (
                  <div className="cn-body">
                    <div className="cn-meta">
                      <span>{FROM[c.source] ?? c.source}</span>
                      {c.where && <code>{c.where}</code>}
                    </div>
                    {c.error && <div className="cn-error">{c.error}</div>}
                    {c.status === 'needs-auth' && <div className="cn-hint">It needs you to sign in before agents can use it.</div>}
                    {c.status === 'disabled' && <div className="cn-hint">Turned off for agents in {board?.name ?? 'this project'}. Other projects still have it.</div>}
                    {!!c.tools?.length && (
                      <div className="cn-tools">
                        {c.tools.map((t) => (
                          <span key={t.name} title={t.description}>
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {signing === c.name && !isClaudeAi(c) ? (
                      <div className="cn-actions">
                        <span className="faint">Finish signing in in the browser window that opened.</span>
                        <button className="btn sm ghost" onClick={cancelSignIn}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="cn-actions">
                        {(c.status === 'needs-auth' || (c.status === 'failed' && (web(c) || isClaudeAi(c)))) && (
                          <button className="btn sm primary" disabled={busyHere} onClick={() => signIn(c.name)}>
                            <Icon name="lock" size={12} /> Sign in
                          </button>
                        )}
                        {(c.status === 'connected' || c.status === 'failed') && (
                          <button className="btn sm" disabled={busyHere} onClick={() => act(c, 'reconnect')}>
                            <Icon name="refresh" size={12} /> Reconnect
                          </button>
                        )}
                        {c.status === 'disabled' ? (
                          <button className="btn sm" disabled={busyHere} onClick={() => act(c, 'on')}>
                            Turn on here
                          </button>
                        ) : (
                          <button className="btn sm ghost" disabled={busyHere} onClick={() => act(c, 'off')}>
                            Turn off in {board?.name ?? 'this project'}
                          </button>
                        )}
                        {web(c) && !isClaudeAi(c) && c.status === 'connected' && (
                          <button className="btn sm ghost" disabled={busyHere} onClick={() => act(c, 'signOut')}>
                            Sign out
                          </button>
                        )}
                        {isClaudeAi(c) && (
                          <a className="btn sm ghost" href={CLAUDEAI_CONNECTORS} target="_blank" rel="noreferrer">
                            <Icon name="external" size={12} /> Manage on claude.ai
                          </a>
                        )}
                        {removable(c) && (
                          <button className="btn sm ghost danger" disabled={busyHere} onClick={() => act(c, 'remove')}>
                            <Icon name="trash" size={12} /> Remove
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {!list.length && !res.error && <div className="cn-hint">No connectors or MCP servers yet. Add one below, or connect apps on claude.ai.</div>}

          <AddConnection
            boardName={board?.name ?? 'this project'}
            presets={PRESETS.filter((p) => !have(p))}
            open={adding}
            setOpen={setAdding}
            onAdd={async (spec, thenSignIn) => {
              const r = await request<Result>({ type: 'connection', action: 'add', add: spec, boardId: boardId || undefined });
              setRes(r);
              setOpen(spec.name);
              const added = r.list.find((c) => c.name === spec.name);
              if (thenSignIn && added?.status === 'needs-auth') void signIn(spec.name);
              else toast(`Added ${spec.name}.`);
            }}
          />
        </div>
      )}
    </section>
  );
}

type Spec = { name: string; scope: Scope; url?: string; command?: string; env?: string[]; headers?: string[] };

function AddConnection({
  boardName,
  presets,
  open,
  setOpen,
  onAdd,
}: {
  boardName: string;
  presets: typeof PRESETS;
  open: boolean;
  setOpen: (v: boolean) => void;
  onAdd: (s: Spec, thenSignIn: boolean) => Promise<void>;
}) {
  const [kind, setKind] = useState<'web' | 'command'>('web');
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [extra, setExtra] = useState('');
  const [scope, setScope] = useState<Scope>('user');
  const [busy, setBusy] = useState<string | null>(null);

  const add = async (spec: Spec, signIn: boolean, key: string) => {
    setBusy(key);
    try {
      await onAdd(spec, signIn);
      if (key === 'form') {
        setName('');
        setTarget('');
        setExtra('');
        setOpen(false);
      }
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(null);
    }
  };
  const lines = extra.split('\n').map((l) => l.trim()).filter(Boolean);

  return (
    <div className="cn-add">
      <div className="cn-add-head">
        <b>Add a connection</b>
        <span className="spacer" />
        {!open && (
          <button className="btn sm ghost" onClick={() => setOpen(true)}>
            <Icon name="plus" size={12} /> Your own
          </button>
        )}
      </div>
      {presets.length > 0 && (
        <div className="cn-presets">
          {presets.map((p) => (
            <button key={p.name} className="btn sm" disabled={!!busy} onClick={() => add({ name: p.name, scope: 'user', url: p.url }, true, p.name)} title={`Adds ${p.url} for every project, then opens its sign-in`}>
              {busy === p.name ? <span className="spinner" /> : <Icon name="plus" size={12} />} {p.label}
            </button>
          ))}
        </div>
      )}
      <span className="faint">
        One click adds it for every project and opens its sign-in. Apps connected on claude.ai (Gmail, Calendar, Drive…) show up here on their own:{' '}
        <a href={CLAUDEAI_CONNECTORS} target="_blank" rel="noreferrer">
          connect them on claude.ai
        </a>
        .
      </span>
      {open && (
        <div className="cn-form">
          <div className="choice cn-kind">
            <button className={kind === 'web' ? 'on' : ''} onClick={() => setKind('web')}>
              <b>Web address</b>
              <span>A hosted MCP server, like https://mcp.example.com/mcp</span>
            </button>
            <button className={kind === 'command' ? 'on' : ''} onClick={() => setKind('command')}>
              <b>Command on this Mac</b>
              <span>A program that runs here, like npx -y some-mcp-server</span>
            </button>
          </div>
          <label className="field">
            <span className="field-label">Name</span>
            <input value={name} placeholder="my-server" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setName(e.target.value.replace(/\s+/g, '-'))} />
          </label>
          <label className="field">
            <span className="field-label">{kind === 'web' ? 'Web address' : 'Command'}</span>
            <input
              className="mono"
              value={target}
              placeholder={kind === 'web' ? 'https://mcp.example.com/mcp' : 'npx -y @example/mcp-server --flag'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">{kind === 'web' ? 'Headers (optional, one per line)' : 'Settings (optional, one NAME=value per line)'}</span>
            <textarea className="mono" rows={2} value={extra} placeholder={kind === 'web' ? 'Authorization: Bearer …' : 'API_KEY=…'} spellCheck={false} onChange={(e) => setExtra(e.target.value)} />
            <span className="field-hint">Saved in Claude Code's own settings on this Mac, like claude mcp add does.{kind === 'web' ? ' Most web servers need none: they ask you to sign in.' : ''}</span>
          </label>
          <label className="field">
            <span className="field-label">Where</span>
            <select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
              <option value="user">Every project</option>
              <option value="local">Only {boardName}, just for me</option>
              <option value="project">Only {boardName}, shared in its .mcp.json</option>
            </select>
          </label>
          <div className="cn-actions">
            <button
              className="btn primary sm"
              disabled={!name.trim() || !target.trim() || !!busy}
              onClick={() =>
                add(
                  kind === 'web' ? { name: name.trim(), scope, url: target.trim(), headers: lines } : { name: name.trim(), scope, command: target.trim(), env: lines },
                  kind === 'web',
                  'form',
                )
              }
            >
              {busy === 'form' ? <span className="spinner" /> : <Icon name="plus" size={12} />} Add
            </button>
            <button className="btn sm ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
