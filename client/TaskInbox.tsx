import { useEffect, useState } from 'react';
import { Icon } from './icons.tsx';
import { request, toast } from './store.ts';

// Settings: a task inbox, an outside to-do app whose to-dos agents here pick up and do.

interface InboxState {
  on: boolean;
  url?: string;
  end?: string;
  lastAt?: number;
  lastError?: string;
  working: number;
}

export function TaskInboxSection() {
  const [st, setSt] = useState<InboxState | null>(null);
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void request<InboxState>({ type: 'taskInbox', action: 'status' }).then(setSt, () => {});
  }, []);
  if (!st) return null;
  const save = () => {
    setBusy(true);
    request<InboxState>({ type: 'taskInbox', action: 'set', url, token })
      .then((s) => (setSt(s), setEditing(false), setToken(''), toast('Task inbox connected. Agents pick up its to-dos from now on.')))
      .catch((e) => toast(String(e?.message ?? e), 'error'))
      .finally(() => setBusy(false));
  };
  const clear = () =>
    request<InboxState>({ type: 'taskInbox', action: 'clear' }).then(
      (s) => (setSt(s), toast('Task inbox removed. Nothing new is picked up.')),
      (e) => toast(String(e?.message ?? e), 'error'),
    );
  return (
    <section className="card-section">
      <h3>
        <Icon name="inbox" size={16} /> Task inbox
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>{st.on ? `Connected · ${hostOf(st.url)}` : 'Off'}</b>
          <span>
            {st.on
              ? st.lastError
                ? `Last check failed: ${st.lastError}.`
                : `Checked every 30 seconds. ${st.working ? `${st.working} working now.` : 'Nothing to do right now.'} Agents draft and research only; anything that leaves the Mac waits for your yes in the to-do app.`
              : 'Let a to-do app hand you to-dos to do (Orbit is one). Agents pick them up here, draft and research, and ask in the app before anything leaves the Mac.'}
          </span>
        </div>
        {!editing && (
          <span className="apikey-acts">
            <button className="btn" onClick={() => (setUrl(st.url ?? ''), setEditing(true))}>
              {st.on ? 'Change' : 'Connect'}
            </button>
            {st.on && (
              <button className="btn ghost" onClick={clear}>
                Remove
              </button>
            )}
          </span>
        )}
      </div>
      {editing && (
        <div className="tx-err-go apikey-form inbox-form">
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/api/hub/jobs" aria-label="Inbox address" autoComplete="off" spellCheck={false} />
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && url.trim() && !busy && save()}
            placeholder={st.on ? `Token (keep the one ending ${st.end})` : 'Token'}
            aria-label="Inbox token"
            autoComplete="off"
            spellCheck={false}
          />
          <button onClick={save} disabled={!url.trim() || (!token.trim() && !st.on) || busy}>
            {busy ? 'Checking…' : 'Save'}
          </button>
          <button className="ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

const hostOf = (u?: string) => {
  try {
    return new URL(u ?? '').host;
  } catch {
    return u ?? '';
  }
};
