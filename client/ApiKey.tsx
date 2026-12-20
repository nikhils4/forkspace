import { useEffect, useState } from 'react';
import { Icon } from './icons.tsx';
import { request, toast } from './store.ts';

// Sign agents in with an Anthropic API key instead of a Claude.ai login.

interface KeyState {
  saved: boolean;
  fromStart: boolean;
  end?: string;
}

/** The box to paste a key into. Checks it with Anthropic before saving. */
export function ApiKeyForm({ onDone, onCancel }: { onDone?: (s: KeyState) => void; onCancel?: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    request<KeyState>({ type: 'apiKey', action: 'set', key })
      .then((s) => (setKey(''), onDone?.(s)))
      .catch((e) => toast(String(e?.message ?? e), 'error'))
      .finally(() => setBusy(false));
  };
  return (
    <div className="tx-err-go apikey-form">
      <input type="password" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && !busy && save()} placeholder="sk-ant-…" aria-label="Anthropic API key" autoComplete="off" spellCheck={false} />
      <button onClick={save} disabled={!key.trim() || busy}>
        {busy ? 'Checking…' : 'Save'}
      </button>
      {onCancel && (
        <button className="ghost" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}

/** Settings: how agents sign in to Claude, with a way to add or remove a key. */
export function ApiKeySection() {
  const [st, setSt] = useState<KeyState | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    void request<KeyState>({ type: 'apiKey', action: 'status' }).then(setSt, () => {});
  }, []);
  if (!st) return null;
  const has = st.saved || st.fromStart;
  const clear = () => request<KeyState>({ type: 'apiKey', action: 'clear' }).then((s) => (setSt(s), toast('Key removed. Agents use your Claude login again.')), (e) => toast(String(e?.message ?? e), 'error'));
  return (
    <section className="card-section">
      <h3>
        <Icon name="lock" size={16} /> Claude sign-in
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>{has ? `API key ending ${st.end}` : 'Your Claude login'}</b>
          <span>
            {st.fromStart
              ? 'Set where Forkspace was started. Change it there.'
              : has
                ? 'Agents use this key and bill your Anthropic account.'
                : 'Agents use the login from Claude Code. Or add an Anthropic API key, billed by use from console.anthropic.com.'}
          </span>
        </div>
        {!st.fromStart && !editing && (
          <span className="apikey-acts">
            <button className="btn" onClick={() => setEditing(true)}>
              {has ? 'Replace' : 'Add a key'}
            </button>
            {st.saved && (
              <button className="btn ghost" onClick={clear}>
                Remove
              </button>
            )}
          </span>
        )}
      </div>
      {editing && <ApiKeyForm onDone={(s) => (setSt(s), setEditing(false))} onCancel={() => setEditing(false)} />}
    </section>
  );
}
