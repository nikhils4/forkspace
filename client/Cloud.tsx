import { useEffect, useState } from 'react';
import { ApiKeySection } from './ApiKey.tsx';
import { Icon } from './icons.tsx';
import { request, toast } from './store.ts';

// Settings → Cloud: your own Forkspace on a small Linux server, set up from here over SSH.

interface CloudState {
  inCloud?: boolean;
  host?: string;
  ready?: boolean;
  version?: string;
  steps?: string[];
  busy?: boolean;
  error?: string;
  port?: number;
  mine?: string;
}

const ask = <T,>(action: 'status' | 'setup' | 'open' | 'forget' | 'key' | 'makeKey', host?: string) => request<T>({ type: 'cloud', action, host });

export function CloudSection() {
  const [st, setSt] = useState<CloudState | null>(null);
  const [host, setHost] = useState('');
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [opening, setOpening] = useState(false);
  const load = () => ask<CloudState>('status').then((s) => (setSt(s), s.host && setHost((h) => h || s.host!)), () => {});
  useEffect(() => {
    void load();
    void ask<{ key?: string }>('key').then((k) => setKey(k.key ?? null), () => setKey(null));
  }, []);
  // While it sets up, follow along.
  useEffect(() => {
    if (!st?.busy) return;
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
  }, [st?.busy]);

  if (!st) return null;
  if (st.inCloud)
    return (
      <>
        <section className="card-section">
          <h3>
            <Icon name="globe" size={16} /> Cloud
          </h3>
          <p className="faint">This is your cloud Forkspace. Set up and update it from Settings → Cloud on your Mac.</p>
        </section>
        <ApiKeySection />
      </>
    );

  const copyKey = async () => {
    const k = key ?? (await ask<{ key?: string }>('makeKey')).key;
    if (!k) return;
    setKey(k);
    await navigator.clipboard?.writeText(k);
    toast('Copied. Paste it as the SSH key when you create the server.');
  };
  const setup = () => ask<CloudState>('setup', host).then(setSt, (e) => toast(e.message));
  const open = async () => {
    setOpening(true);
    try {
      const { url } = await ask<{ url: string }>('open');
      window.open(url, '_blank', 'noopener');
      void load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setOpening(false);
    }
  };
  const forget = () => ask<CloudState>('forget').then((s) => (setSt(s), setHost('')));
  const version = st.mine;
  const old = st.ready && version && st.version !== version;

  return (
    <section className="card-section cloud">
      <h3>
        <Icon name="globe" size={16} /> Cloud
      </h3>
      <p className="faint">
        Run Forkspace on your own small Linux server, so agents keep going when this Mac is closed. Your phone reaches it like a Mac. Nothing on the server is open to the internet: this Mac gets in over SSH, with your own key.{' '}
        <a href="https://github.com/nikhils4/forkspace/blob/master/cloud/README.md" target="_blank" rel="noreferrer">
          The full walkthrough and costs
        </a>
      </p>

      {!st.ready && (
        <>
          <div className="setting-row">
            <div className="setting-text">
              <b>1. Create a server</b>
              <span>
                Any Ubuntu 24.04 server you can SSH into, with 8 GB of memory. For example a Hetzner CAX21 or a Hostinger KVM 2. When you create it, paste this Mac's SSH key.
              </span>
            </div>
            <button className="btn sm" onClick={copyKey}>
              <Icon name="copy" size={12} /> {key === null ? 'Make and copy my SSH key' : 'Copy my SSH key'}
            </button>
          </div>
          <div className="setting-row">
            <div className="setting-text">
              <b>2. Set it up</b>
              <span>Installs Docker and Forkspace, closes every port but SSH, turns off password logins and turns on security updates.</span>
            </div>
            <div className="phone-relay">
              <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="root@203.0.113.7" spellCheck={false} aria-label="Server address" disabled={st.busy} onKeyDown={(e) => e.key === 'Enter' && host.trim() && !st.busy && setup()} />
              <button className="btn sm primary" disabled={!host.trim() || st.busy} onClick={setup}>
                {st.busy ? 'Setting up…' : 'Set up'}
              </button>
            </div>
          </div>
        </>
      )}

      {(st.busy || st.error || (st.steps?.length ?? 0) > 0) && (
        <ol className="cloud-steps">
          {(st.steps ?? []).map((s, i, all) => (
            <li key={i} className={i === all.length - 1 && st.busy ? 'now' : 'done'}>
              {i === all.length - 1 && st.busy ? <span className="spinner" /> : <Icon name="check" size={12} />}
              {s}
            </li>
          ))}
          {st.error && (
            <li className="err">
              <Icon name="x" size={12} />
              {st.error}
            </li>
          )}
        </ol>
      )}

      {st.ready && (
        <>
          <div className="setting-row">
            <div className="setting-text">
              <b>{st.host}</b>
              <span>
                Forkspace {st.version} runs there. {st.port ? 'Connected through SSH.' : 'Open it to connect.'} Log in to Claude and pair your phone from its own Settings.
              </span>
            </div>
            <button className="btn sm primary" onClick={open} disabled={opening || st.busy}>
              {opening ? <span className="spinner" /> : <Icon name="external" size={12} />} Open cloud Forkspace
            </button>
          </div>
          <div className="setting-row">
            <div className="setting-text">
              <b>{old ? `Update to ${version}` : 'Update'}</b>
              <span>{old ? 'This Mac runs a newer Forkspace. Your agents and chats there are kept.' : 'It runs the same version as this Mac.'}</span>
            </div>
            <button className="btn sm" onClick={setup} disabled={st.busy || !old}>
              {st.busy ? 'Updating…' : 'Update'}
            </button>
          </div>
          <div className="setting-row">
            <div className="setting-text">
              <b>Forget this server</b>
              <span>This Mac stops connecting to it. The server keeps running: delete it at your provider.</span>
            </div>
            <button className="btn sm" onClick={forget} disabled={st.busy}>
              Forget
            </button>
          </div>
        </>
      )}
    </section>
  );
}
