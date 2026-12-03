import { useEffect, useState } from 'react';
import { Icon } from './icons.tsx';
import { request, toast } from './store.ts';

// What your agents can reach: claude.ai connectors (Linear, Gmail…), MCP servers, and GitHub
// through the gh command line. Missing ones say how to add them.

type Conn = { name: string; status: string; source: string };
type Result = { at: number; list: Conn[]; github: { ok: boolean; account?: string; error?: string } };

const LINEAR_ADD = 'claude mcp add --transport http --scope user linear https://mcp.linear.app/mcp';

const label = (c: Conn) => c.name.replace(/^claude\.ai\s+/i, '').replace(/^plugin:[^:]+:/, '');
const STATUS: Record<string, [string, string]> = {
  connected: ['Connected', 'ok'],
  'needs-auth': ['Needs sign-in', 'warn'],
  failed: ['Failed', 'err'],
  pending: ['Connecting', 'muted'],
  disabled: ['Off', 'muted'],
};
const source = (s: string) => (s === 'claudeai' ? 'claude.ai' : s === 'dynamic' || s === 'plugin' ? 'plugin' : 'Claude Code');

export function ConnectionsSection() {
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const load = (fresh = false) => {
    setBusy(true);
    request<Result>({ type: 'connections', fresh })
      .then(setRes, (e: Error) => toast(e.message, 'error'))
      .finally(() => setBusy(false));
  };
  useEffect(() => load(), []);
  const has = (re: RegExp) => !!res?.list.some((c) => re.test(c.name) && c.status === 'connected');
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast('Copied. Paste it in a terminal.'));
  return (
    <section className="card-section">
      <h3>
        <Icon name="plug" size={16} /> Connections
        <span className="spacer" />
        <button className="btn sm ghost" onClick={() => load(true)} disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="refresh" size={12} />} Check again
        </button>
      </h3>
      <p className="faint">What your agents can use. Agents wait for these to connect before they start.</p>
      {!res && <div className="faint pad">{busy ? 'Checking…' : 'Could not check.'}</div>}
      {res && (
        <div className="cn-list">
          <div className="cn-row">
            <span className="cn-name">
              <Icon name="branch" size={13} /> GitHub <em>gh command line</em>
            </span>
            {res.github.ok ? <span className="cn-pill ok">Signed in{res.github.account ? ` as ${res.github.account}` : ''}</span> : <span className="cn-pill err">Not ready</span>}
          </div>
          {!res.github.ok && <div className="cn-hint">{res.github.error} Agents read pull requests and their comments with gh.</div>}
          {res.list.map((c) => {
            const [text, tone] = STATUS[c.status] ?? [c.status, 'muted'];
            return (
              <div key={c.name} className="cn-row">
                <span className="cn-name">
                  <Icon name="plug" size={13} /> {label(c)} <em>{source(c.source)}</em>
                </span>
                <span className={`cn-pill ${tone}`}>{text}</span>
              </div>
            );
          })}
          {res.list.some((c) => c.status === 'needs-auth' && c.source === 'claudeai') && (
            <div className="cn-hint">
              Connectors that need sign-in: open claude.ai, Settings, Connectors, and connect them there. They work here straight after.
            </div>
          )}
          {!has(/linear/i) && (
            <div className="cn-add">
              <div>
                <b>Linear isn't connected.</b> Connect it on claude.ai (Settings, Connectors, Linear), or add it to Claude Code with this, then sign in when your browser opens:
              </div>
              <div className="cn-cmd">
                <code>{LINEAR_ADD}</code>
                <button className="btn sm" onClick={() => copy(LINEAR_ADD)}>
                  <Icon name="copy" size={12} /> Copy
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
