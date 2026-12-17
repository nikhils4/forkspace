import { useEffect, useMemo, useState } from 'react';
import { Icon } from './icons.tsx';
import { qrPath } from './qr.ts';
import { request, toast } from './store.ts';
import { Switch } from './ui.tsx';

interface PhoneDevice {
  id: string;
  name: string;
  addedAt: number;
  lastSeen?: number;
  online: boolean;
}
interface PhoneStatus {
  on: boolean;
  relay: string;
  connected: boolean;
  devices: PhoneDevice[];
  pairing: { link: string; until: number } | null;
  awake: { supported: boolean; ready: boolean; active: boolean; want: boolean; note: string };
  showCode: boolean;
  allowRun: boolean;
  allowPreview: boolean;
}

const ago = (t?: number) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 60 * 24 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

function Qr({ text }: { text: string }) {
  const { size, d } = useMemo(() => qrPath(text), [text]);
  return (
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="Pairing code">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** Keep the Mac awake, lid closed too, while the phone link is on. */
function StayAwake({ st, act }: { st: PhoneStatus; act: (a: Record<string, unknown>) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const a = st.awake;
  const run = (action: string) => (setBusy(true), act({ action }).finally(() => setBusy(false)));
  const now = !a.ready
    ? 'Asks for your Mac password once, so Forkspace can change this one setting.'
    : a.note || (a.active ? 'Awake now. Closing the lid won\u2019t put it to sleep.' : a.want && !st.devices.length ? 'Starts once a phone is paired.' : a.want ? 'Turning on\u2026' : 'Off. The Mac sleeps as usual.');
  return (
    <div className="setting-row">
      <div className="setting-text">
        <b>Stay awake for your phone</b>
        <span>Keeps this Mac awake while the link is on, even with the lid closed. It sleeps again when you turn the link off or quit Forkspace, whatever the battery. Don't pack it in a bag like this.</span>
        <span className={a.active ? 'accent-text' : undefined}>{now}</span>
        {a.ready && (
          <button className="link-btn" disabled={busy} onClick={() => run('awakeRemove')}>
            Remove the setup
          </button>
        )}
      </div>
      {a.ready ? (
        <Switch on={a.want} onChange={(on) => run(on ? 'awakeOn' : 'awakeOff')} />
      ) : (
        <button className="btn sm" disabled={busy} onClick={() => run('awakeSetup')}>
          {busy ? 'Waiting\u2026' : 'Set up'}
        </button>
      )}
    </div>
  );
}

/** Settings → Phone: the Forkspace iPhone app talks to this Mac through a relay that only sees sealed messages. */
export function PhoneSection() {
  const [st, setSt] = useState<PhoneStatus | null>(null);
  const [relay, setRelay] = useState('');
  const [, tick] = useState(0);
  const load = () => request<PhoneStatus>({ type: 'phone' }).then((s) => (setSt(s), setRelay((r) => r || s.relay)), () => {});
  useEffect(() => {
    load();
    const on = () => load();
    addEventListener('forkspace:phone', on);
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => (removeEventListener('forkspace:phone', on), clearInterval(t));
  }, []);
  const act = (a: Record<string, unknown>) =>
    request<PhoneStatus>({ type: 'phone', ...a }).then(setSt, (e) => toast(String(e?.message ?? e), 'error'));
  if (!st) return null;
  const left = st.pairing ? Math.max(0, Math.round((st.pairing.until - Date.now()) / 1000)) : 0;
  const pairingOpen = !!st.pairing && left > 0;

  return (
    <>
      <section className="card-section">
        <h3>
          <Icon name="phone" size={16} /> Phone
        </h3>
        <p className="faint">
          Run your agents from the Forkspace iPhone app. Your Mac does the work. Every message is sealed end to end, so the relay in between can't read it. You choose below whether code shows on the phone.
        </p>
        <div className="setting-row">
          <div className="setting-text">
            <b>Relay</b>
            <span>Where your Mac and phone meet. Forkspace's own works out of the box. To run your own, see the relay folder in the repo. Clear it to go back.</span>
          </div>
          <div className="phone-relay">
            <input value={relay} onChange={(e) => setRelay(e.target.value)} placeholder="wss://forkspace-relay.fly.dev" spellCheck={false} aria-label="Relay address" />
            <button className="btn sm" disabled={relay.trim() === st.relay} onClick={() => act({ action: 'relay', relay })}>
              Save
            </button>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-text">
            <b>Phone link</b>
            <span>
              {!st.on ? 'Off. Phones you paired stay paired, but can’t reach this Mac.' : st.connected ? 'On. Connected to the relay.' : 'On. Reaching the relay…'}
            </span>
          </div>
          <Switch on={st.on} onChange={(on) => act({ action: on ? 'on' : 'off' })} />
        </div>
        {st.on && st.awake.supported && <StayAwake st={st} act={act} />}
        {st.on && (
          <div className="setting-row">
            <div className="setting-text">
              <b>Show code on your phone</b>
              <span>Command output, edits and diffs. Sealed end to end either way. Off: the phone sees only what agents say.</span>
            </div>
            <Switch on={st.showCode} onChange={(on) => act({ action: on ? 'showCodeOn' : 'showCodeOff' })} />
          </div>
        )}
        {st.on && (
          <div className="setting-row">
            <div className="setting-text">
              <b>Run commands from your phone</b>
              <span>Run runs in the task's terminal here, like the Run button. The phone asks for Face ID or fingerprint, then not again for 5 minutes.</span>
            </div>
            <Switch on={st.allowRun} onChange={(on) => act({ action: on ? 'runOn' : 'runOff' })} />
          </div>
        )}
        {st.on && (
          <div className="setting-row">
            <div className="setting-text">
              <b>Open your apps on your phone</b>
              <span>Each project's app address (in its settings, like http://localhost:3000) opens on your phone, sealed through the relay. Only that address on this Mac, nothing else. The phone sees all the app serves, even with Show code off.</span>
            </div>
            <Switch on={st.allowPreview} onChange={(on) => act({ action: on ? 'previewOn' : 'previewOff' })} />
          </div>
        )}
      </section>

      {st.on && (
        <section className="card-section">
          <h3>
            <Icon name="lock" size={16} /> Paired phones
          </h3>
          {st.devices.length === 0 && !pairingOpen && <p className="faint">No phones yet.</p>}
          {st.devices.map((d) => (
            <div className="setting-row" key={d.id}>
              <div className="setting-text">
                <b>
                  <span className={`phone-dot${d.online ? ' on' : ''}`} /> {d.name}
                </b>
                <span>{d.online ? 'Open now' : `Last seen ${ago(d.lastSeen)}`} · paired {new Date(d.addedAt).toLocaleDateString()}</span>
              </div>
              <button className="btn sm ghost" onClick={() => act({ action: 'remove', id: d.id })}>
                Remove
              </button>
            </div>
          ))}
          {pairingOpen ? (
            <div className="phone-pair">
              <Qr text={st.pairing!.link} />
              <div className="phone-pair-text">
                <b>Scan with the Forkspace app</b>
                <span>Open the app on your iPhone and tap Pair with a Mac. This code works once, for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more.</span>
                <span className="faint">Only show it to your own phone: whoever scans it can run agents here.</span>
                <div className="phone-pair-actions">
                  <button className="btn sm" onClick={() => navigator.clipboard?.writeText(st.pairing!.link).then(() => toast('Link copied'))}>
                    <Icon name="copy" size={12} /> Copy link
                  </button>
                  <button className="btn sm ghost" onClick={() => act({ action: 'cancelPair' })}>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="setting-row">
              <div className="setting-text">
                <span>{st.connected ? 'Shows a code to scan with your phone.' : 'Waiting for the relay before a phone can pair.'}</span>
              </div>
              <button className="btn sm" disabled={!st.connected} onClick={() => act({ action: 'pair' })}>
                <Icon name="phone" size={12} /> Pair a phone
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
