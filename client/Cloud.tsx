import { useEffect, useState, type ReactNode } from 'react';
import { ApiKeySection } from './ApiKey.tsx';
import { Icon } from './icons.tsx';
import { macVersion, toMac } from './native.ts';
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

/** Which walkthrough steps you've done, kept in this browser. */
const SAVED = 'forkspace:cloud-walk';
const recall = (k: string) => {
  try {
    return (JSON.parse(localStorage.getItem(SAVED) ?? '[]') as string[]).includes(k);
  } catch {
    return false;
  }
};
const remember = (k: string) => {
  try {
    const all = new Set(JSON.parse(localStorage.getItem(SAVED) ?? '[]') as string[]);
    localStorage.setItem(SAVED, JSON.stringify([...all.add(k)]));
  } catch {}
};
const forgetSteps = () => {
  try {
    localStorage.setItem(SAVED, JSON.stringify(recall('key') ? ['key'] : []));
  } catch {}
};

/** Inside the Mac app the window itself switches to the cloud; in a browser it opens in a new tab. */
const switchesHere = macVersion >= 3;

/** Open the tunnel and show the cloud Forkspace. */
export async function openCloud() {
  const { url } = await ask<{ url: string }>('open');
  if (switchesHere) toMac({ type: 'cloud', url });
  else window.open(url, '_blank', 'noopener');
}

/** From the cloud Forkspace in the Mac app, back to this Mac's. */
export const backToMac = () => toMac({ type: 'local' });

/** Whether there's a cloud Forkspace to show: this Mac's server once it's set up, or this is the cloud one. */
export function useCloud() {
  const [st, setSt] = useState<Pick<CloudState, 'inCloud' | 'host' | 'ready'> | null>(null);
  useEffect(() => {
    const load = () => void ask<CloudState>('status').then(setSt, () => {});
    load();
    // Set up or forgotten in Settings meanwhile.
    addEventListener('forkspace:cloud', load);
    return () => removeEventListener('forkspace:cloud', load);
  }, []);
  return st;
}

/** The sidebar's line: your cloud server, one click away. */
export function CloudChip() {
  const st = useCloud();
  const [opening, setOpening] = useState(false);
  if (st?.inCloud)
    return switchesHere ? (
      <button className="sb-cloud" onClick={backToMac} title="This window shows your cloud Forkspace. Click to go back to this Mac's">
        <Icon name="globe" size={13} />
        <span className="ellipsis">Cloud</span>
        <span className="sb-cloud-go">Back to this Mac</span>
      </button>
    ) : null;
  if (!st?.ready || !st.host) return null;
  const go = async () => {
    setOpening(true);
    try {
      await openCloud();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setOpening(false);
    }
  };
  return (
    <button className="sb-cloud" onClick={() => void go()} disabled={opening} title={`Your cloud Forkspace on ${st.host}. ${switchesHere ? 'Opens in this window' : 'Opens in a new tab'}, through SSH`}>
      {opening ? <span className="spinner" /> : <Icon name="globe" size={13} />}
      <span className="ellipsis">Cloud · {st.host.replace(/^[^@]*@/, '')}</span>
      <span className="sb-cloud-go">Open</span>
    </button>
  );
}

export function CloudSection() {
  const [st, setSt] = useState<CloudState | null>(null);
  const [host, setHost] = useState('');
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [opening, setOpening] = useState(false);
  const [peek, setPeek] = useState<number | null>(null);
  const [keyCopied, setKeyCopied] = useState(() => recall('key'));
  const [made, setMade] = useState(() => recall('made'));
  const [opened, setOpened] = useState(() => recall('opened'));
  const load = () => ask<CloudState>('status').then((s) => (setSt(s), s.host && setHost((h) => h || s.host!)), () => {});
  useEffect(() => {
    void load();
    void ask<{ key?: string }>('key').then((k) => setKey(k.key ?? null), () => setKey(null));
  }, []);
  // Ready or not: the sidebar's line follows.
  useEffect(() => void dispatchEvent(new Event('forkspace:cloud')), [st?.ready, st?.host]);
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
          {switchesHere && (
            <button className="btn sm" onClick={backToMac}>
              <Icon name="chevronLeft" size={12} /> Back to this Mac
            </button>
          )}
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
    setKeyCopied(true);
    remember('key');
  };
  const setup = () => ask<CloudState>('setup', host).then(setSt, (e) => toast(e.message));
  const open = async () => {
    setOpening(true);
    try {
      await openCloud();
      setOpened(true);
      remember('opened');
      void load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setOpening(false);
    }
  };
  const forget = () => ask<CloudState>('forget').then((s) => (setSt(s), setHost(''), setMade(false), setOpened(false), forgetSteps(), toMac({ type: 'cloudGone' }), dispatchEvent(new Event('forkspace:cloud'))));
  const version = st.mine;
  const old = st.ready && version && st.version !== version;

  // Where you are in the walkthrough. Each step is done when Forkspace can see it is.
  const hasServer = made || !!host.trim() || !!st.host;
  const done = [keyCopied || !!st.host, hasServer, !!st.ready, !!st.ready && opened];
  const at = st.busy || st.error ? 2 : done.findIndex((d) => !d) === -1 ? 4 : done.findIndex((d) => !d);
  const step = (n: number, title: string, children: ReactNode) => {
    const state = n === at ? 'now' : n < 4 && done[n] ? 'done' : n < at ? 'done' : 'later';
    return (
      <li key={n} className={`cw-step ${state}`}>
        <span className="cw-num">{state === 'done' ? <Icon name="check" size={12} /> : n + 1}</span>
        <div className="cw-body">
          <button className="cw-title" onClick={() => setPeek(peek === n ? null : n)} aria-expanded={state === 'now' || peek === n}>
            {title}
          </button>
          {(state === 'now' || peek === n) && <div className="cw-more">{children}</div>}
        </div>
      </li>
    );
  };

  return (
    <section className="card-section cloud">
      <h3>
        <Icon name="globe" size={16} /> Cloud
      </h3>
      <p className="faint">
        Run Forkspace on your own small Linux server, so agents keep going when this Mac is closed. Nothing on the server is open to the internet: this Mac gets in over SSH, with your own key. About 15 minutes, most of it waiting.{' '}
        <a href="https://github.com/nikhils4/forkspace/blob/master/cloud/README.md" target="_blank" rel="noreferrer">
          Full guide and costs
        </a>
      </p>

      <ol className="cw">
        {step(0, "Copy this Mac's SSH key", <>
          <p>The server lets in only this key, never a password. Only the public half is copied. {key === null && 'This Mac has none yet, so it makes one.'}</p>
          <button className="btn sm primary" onClick={() => void copyKey()}>
            <Icon name="copy" size={12} /> {key === null ? 'Make and copy my SSH key' : 'Copy my SSH key'}
          </button>
        </>)}
        {step(1, "Create a server", <>
          <p>Pick one. Any Ubuntu 24.04 server with 8 GB of memory works.</p>
          <div className="cw-pick">
            <a className="cw-card" href="https://console.hetzner.cloud/" target="_blank" rel="noreferrer">
              <b>Hetzner CAX21</b>
              <span>4 ARM cores, 8 GB. About €10.49 a month, monthly.</span>
            </a>
            <a className="cw-card" href="https://www.hostinger.com/vps-hosting" target="_blank" rel="noreferrer">
              <b>Hostinger KVM 2</b>
              <span>2 cores, 8 GB. About $9 a month on a two-year plan.</span>
            </a>
          </div>
          <ul className="cw-list">
            <li>Choose <b>Ubuntu 24.04</b> as the system.</li>
            <li>Where it asks for an SSH key, paste the key you copied. <button className="link" onClick={() => void copyKey()}>Copy it again</button></li>
            <li>Create it, then copy the server's IP address.</li>
          </ul>
          <button className="btn sm" onClick={() => (setMade(true), remember('made'))}>
            <Icon name="check" size={12} /> I have the IP address
          </button>
        </>)}
        {step(2, "Set it up", <>
          <p>Type root@ and the IP address. Set up installs Docker and Forkspace, closes every port but SSH, turns off password logins and turns on security updates. A few minutes the first time.</p>
          {!st.ready && (
            <div className="phone-relay">
              <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="root@203.0.113.7" spellCheck={false} aria-label="Server address" disabled={st.busy} onKeyDown={(e) => e.key === 'Enter' && host.trim() && !st.busy && setup()} />
              <button className="btn sm primary" disabled={!host.trim() || st.busy} onClick={setup}>
                {st.busy ? 'Setting up…' : st.error ? 'Try again' : 'Set up'}
              </button>
            </div>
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
        </>)}
        {step(3, "Open it and sign in to Claude", <>
          <p>
            It opens {switchesHere ? 'in this window' : 'in a new tab'}, through SSH. There, go to Settings → General → <b>Claude sign-in</b> and add an Anthropic API key from{' '}
            <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
              console.anthropic.com
            </a>
            . Or log in to Claude when the first agent asks.
          </p>
          <button className="btn sm primary" onClick={open} disabled={opening || st.busy || !st.ready}>
            {opening ? <span className="spinner" /> : <Icon name="external" size={12} />} Open cloud Forkspace
          </button>
        </>)}
        {step(4, "Pair your phone (optional)", <>
          <p>In the cloud Forkspace, open Settings → Phone and scan the code, like on a Mac. Then start an agent and close this Mac: it keeps going.</p>
        </>)}
      </ol>

      {st.ready && (
        <>
          <div className="setting-row">
            <div className="setting-text">
              <b>{st.host}</b>
              <span>Forkspace {st.version} runs there. {st.port ? 'Connected through SSH.' : 'Open it to connect.'}</span>
            </div>
            <button className="btn sm" onClick={open} disabled={opening || st.busy}>
              {opening ? <span className="spinner" /> : <Icon name="external" size={12} />} Open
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
