import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { RemoteInfo } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { disablePush, enablePush, isIOS, isStandalone, pushEnabled, pushSupport, useInstall } from './pwa.ts';
import { getToken, isLocalPage, request, setToken, toast } from './store.ts';
import { Switch } from './ui.tsx';
import { UpdateSection } from './Updates.tsx';
import { StartCommand } from './Gate.tsx';
import { setTheme, useTheme, type Theme } from './theme.ts';
import { ACCENTS, FONTS, SIZES, resetLook, setLook, useLook, type Density, type FontChoice } from './look.ts';
import { TONES, playTone, setSoundPrefs, useSoundPrefs, type SoundKind, type Tone } from './sound.ts';
import { useStore } from './store.ts';
import { ConnectionsSection } from './Connections.tsx';
import { bugReportUrl, ideaUrl, questionUrl } from './feedback.ts';
import { Segmented } from './ui.tsx';
import { MoveSection } from './Transfer.tsx';
import { TerminalSettings } from './TerminalSettings.tsx';
import { inMacApp } from './native.ts';

export function Step({ n, done, title, children }: { n: number; done?: boolean; title: string; children?: React.ReactNode }) {
  return (
    <div className={`step ${done ? 'done' : ''}`}>
      <div className="step-n">{done ? <Icon name="check" size={13} strokeWidth={2.5} /> : n}</div>
      <div className="step-body">
        <div className="step-title">{title}</div>
        {children}
      </div>
    </div>
  );
}

function RemoteAccess({ info, setInfo }: { info: RemoteInfo | null; setInfo: (i: RemoteInfo) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [custom, setCustom] = useState(false);
  const [url, setUrl] = useState('');

  const refresh = () => request<RemoteInfo>({ type: 'remoteInfo' }).then(setInfo, (e) => setErr(e.message));
  if (!info) return <div className="faint">Checking…</div>;
  const ts = info.tailscale;

  return (
    <div className="steps">
      <Step n={1} done={ts.installed} title="Install Tailscale on this Mac and your phone">
        {!ts.installed && (
          <>
            <p className="faint">A free private network between your own devices. Nothing is exposed to the internet.</p>
            <div className="row-wrap">
              <a className="btn" href="https://tailscale.com/download" target="_blank" rel="noreferrer">
                <Icon name="external" size={14} /> Get Tailscale
              </a>
              <button className="btn ghost" onClick={refresh}>
                <Icon name="refresh" size={14} /> Check again
              </button>
            </div>
          </>
        )}
      </Step>
      <Step n={2} done={ts.running} title="Sign in to the same account on both">
        {ts.installed && !ts.running && (
          <div className="row-wrap">
            <span className="faint">Open Tailscale on this Mac and sign in.</span>
            <button className="btn ghost" onClick={refresh}>
              <Icon name="refresh" size={14} /> Check again
            </button>
          </div>
        )}
      </Step>
      <Step n={3} done={ts.serving} title="Turn on phone access">
        {ts.running && !ts.serving && (
          <>
            <p className="faint">Serves Forkspace over HTTPS to your tailnet only.</p>
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setErr('');
                try {
                  setInfo(await request<RemoteInfo>({ type: 'enableTailscale' }));
                } catch (e: any) {
                  setErr(e.message);
                }
                setBusy(false);
              }}
            >
              {busy ? 'Turning on…' : 'Turn on'}
            </button>
          </>
        )}
        {ts.serving && ts.url && <div className="mono accent-text">{ts.url}</div>}
      </Step>
      {err && <div className="error-box">{err}</div>}

      <button className="link-btn" onClick={() => setCustom(!custom)}>
        {custom ? 'Hide' : 'Using a different tunnel? Set your own address'}
      </button>
      {custom && (
        <div className="row">
          <input placeholder="https://forkspace.example.com" value={url || info.publicUrl || ''} autoCapitalize="off" onChange={(e) => setUrl(e.target.value)} />
          <button className="btn" onClick={() => request<RemoteInfo>({ type: 'setPublicUrl', url }).then(setInfo, (e) => setErr(e.message))}>
            Save
          </button>
        </div>
      )}
    </div>
  );
}

export function PairPanel({ base }: { base?: string }) {
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [qr, setQr] = useState('');
  const [now, setNow] = useState(Date.now());

  const fresh = () => request<{ code: string; expiresAt: number }>({ type: 'pairCode' }).then(setCode, (e) => toast(e.message, 'error'));
  useEffect(() => {
    fresh();
  }, []);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (code && code.expiresAt < now) fresh();
  }, [now]);
  useEffect(() => {
    if (!code || !base) return setQr('');
    QRCode.toString(`${base}/?pair=${code.code}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0b0c10', light: '#ffffff' } }).then(setQr);
  }, [code?.code, base]);

  const left = code ? Math.max(0, Math.round((code.expiresAt - now) / 1000)) : 0;
  return (
    <div className="pair-panel">
      {qr ? <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} /> : <div className="qr placeholder"><Icon name="phone" size={28} /></div>}
      <div className="pair-info">
        <div className="field-label">{qr ? 'Scan with your phone camera, or type this code in the app' : 'Type this code on the other device'}</div>
        <div className="pair-code">{code ? `${code.code.slice(0, 3)} ${code.code.slice(3)}` : '··· ···'}</div>
        <div className="faint">
          Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
          <button className="link-btn" onClick={fresh}>
            New code
          </button>
        </div>
        {base && <div className="mono faint small">{base}</div>}
      </div>
    </div>
  );
}

export function Notifications() {
  const support = pushSupport();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    pushEnabled().then(setOn);
  }, []);
  const msg =
    support === 'insecure'
      ? 'Needs HTTPS. Open Forkspace through your Tailscale address, or on this Mac via localhost.'
      : support === 'ios-install'
        ? 'On iPhone, add Forkspace to your Home Screen first, then turn this on from the installed app.'
        : support === 'unsupported'
          ? 'This browser does not support notifications.'
          : 'Get a notification when an agent needs you or finishes, while Forkspace is closed.';
  return (
    <div className="setting-row">
      <div className="setting-text">
        <b>Notifications on this device</b>
        <span>{msg}</span>
      </div>
      <Switch
        on={on}
        disabled={support !== 'ok' || busy}
        onChange={async (v) => {
          setBusy(true);
          try {
            v ? await enablePush() : await disablePush();
            setOn(v);
            if (v) toast('Notifications on');
          } catch (e: any) {
            toast(e.message, 'error');
          }
          setBusy(false);
        }}
      />
    </div>
  );
}

interface MacAppStatus {
  supported: boolean;
  installed: boolean;
  reason?: string;
}

/** On this Mac, in a browser: build the native app into ~/Applications. */
function MacApp() {
  const [st, setSt] = useState<MacAppStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (isLocalPage() && /Mac/.test(navigator.platform)) request<MacAppStatus>({ type: 'macAppStatus' }).then(setSt, () => {});
  }, []);
  if (!st?.supported) return null;
  return (
    <div className="setting-row">
      <div className="setting-text">
        <b>Mac app</b>
        <span>
          {st.installed
            ? 'In your Applications folder. It chimes and notifies even with its window closed.'
            : 'Its own window and Dock icon. It chimes and notifies even with its window closed or behind other apps.'}
        </span>
      </div>
      <button
        className={`btn sm ${st.installed ? '' : 'primary'}`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setSt(await request<MacAppStatus>({ type: 'macAppInstall' }));
            toast(st.installed ? 'Opening the Mac app' : 'Mac app installed. It is in Applications and opening now.');
          } catch (e: any) {
            toast(e.message, 'error');
          }
          setBusy(false);
        }}
      >
        <Icon name={st.installed ? 'monitor' : 'download'} size={14} /> {busy ? 'Installing…' : st.installed ? 'Open' : 'Install'}
      </button>
    </div>
  );
}

function Install() {
  const { canPrompt, prompt } = useInstall();
  if (isStandalone())
    return (
      <div className="setting-row">
        <div className="setting-text">
          <b>Installed</b>
          <span>You are using the Forkspace app.</span>
        </div>
        <Icon name="check" size={18} className="accent-text" />
      </div>
    );
  return (
    <div className="setting-row">
      <div className="setting-text">
        <b>Install the app</b>
        <span>
          {canPrompt
            ? 'Its own window and Dock icon, no browser tabs.'
            : isIOS()
              ? 'In Safari, tap Share, then Add to Home Screen.'
              : 'Chrome or Edge: Install icon in the address bar. Safari on Mac: File, then Add to Dock.'}
        </span>
      </div>
      {canPrompt && (
        <button className="btn primary sm" onClick={prompt}>
          <Icon name="download" size={14} /> Install
        </button>
      )}
    </div>
  );
}

interface ServiceStatus {
  supported: boolean;
  installed: boolean;
  running: boolean;
  reason?: string;
}

function Appearance() {
  const t = useTheme();
  return (
    <section className="card-section">
      <h3>
        <Icon name="spark" size={16} /> Appearance
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>Theme</b>
          <span>System follows your Mac or phone. Terminal turns the whole app into a shell: mono, green on black.</span>
        </div>
        <Segmented<Theme>
          value={t}
          onChange={setTheme}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'terminal', label: 'Terminal' },
          ]}
        />
      </div>
    </section>
  );
}

/** Accent, font, size and spacing, for this screen. */
function LookSection() {
  const look = useLook();
  return (
    <section className="card-section">
      <h3>
        <Icon name="sun" size={16} /> Colour and type
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>Accent</b>
          <span>Links, focus and what's selected.</span>
        </div>
        <div className="acc-swatches" role="radiogroup" aria-label="Accent">
          {ACCENTS.map((a) => (
            <button
              key={a.label}
              role="radio"
              aria-checked={look.accent === a.value}
              className={`acc-swatch ${look.accent === a.value ? 'on' : ''}`}
              style={{ background: a.value ?? '#6e9bff' }}
              title={a.label}
              aria-label={a.label}
              onClick={() => setLook({ accent: a.value })}
            />
          ))}
          <label className="acc-swatch custom" title="Pick any colour">
            <input type="color" value={look.accent ?? '#6e9bff'} onChange={(e) => setLook({ accent: e.target.value })} aria-label="Pick any colour" />
          </label>
        </div>
      </div>
      <div className="setting-row">
        <div className="setting-text">
          <b>Font</b>
          <span>Commands and code always stay mono.</span>
        </div>
        <Segmented<FontChoice> value={look.font} onChange={(font) => setLook({ font })} options={FONTS.map((f) => ({ value: f.value, label: f.label }))} />
      </div>
      <div className="setting-row">
        <div className="setting-text">
          <b>Size</b>
          <span>Everything in Forkspace, bigger or smaller.</span>
        </div>
        <Segmented<string> value={String(look.size)} onChange={(v) => setLook({ size: Number(v) })} options={SIZES.map((z) => ({ value: String(z), label: `${Math.round(z * 100)}%` }))} />
      </div>
      <div className="setting-row">
        <div className="setting-text">
          <b>Spacing</b>
          <span>Compact fits more agents and tabs on screen.</span>
        </div>
        <Segmented<Density>
          value={look.density}
          onChange={(density) => setLook({ density })}
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'compact', label: 'Compact' },
          ]}
        />
      </div>
      <div className="setting-row">
        <div className="setting-text">
          <span>Saved in this browser, so each screen can look its own way.</span>
        </div>
        <button className="btn sm ghost" onClick={resetLook}>
          Reset
        </button>
      </div>
    </section>
  );
}

/** A chime when an agent finishes while you're away from it, and another when it needs you. */
function SoundSection() {
  const p = useSoundPrefs();
  const row = (kind: SoundKind, title: string, hint: string) => (
    <div className="setting-row">
      <div className="setting-text">
        <b>{title}</b>
        <span>{hint}</span>
      </div>
      <div className="sound-pick">
        <select value={p[kind]} onChange={(e) => (setSoundPrefs({ [kind]: e.target.value as Tone }), playTone(e.target.value as Tone, kind))} disabled={!p.enabled} aria-label={title}>
          {TONES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <button className="btn sm" onClick={() => playTone(p[kind], kind)} disabled={!p.enabled || p[kind] === 'off'} title="Play it">
          <Icon name="play" size={11} /> Play
        </button>
      </div>
    </div>
  );
  return (
    <section className="card-section">
      <h3>
        <Icon name="bell" size={16} /> Sounds
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>Play sounds</b>
          <span>Only for agents you aren't looking at. Several at once make one sound.</span>
        </div>
        <Switch on={p.enabled} onChange={(enabled) => setSoundPrefs({ enabled })} />
      </div>
      {row('done', 'When an agent is ready', 'It finished, or stopped with an error.')}
      {row('needs', 'When an agent needs you', 'It is waiting for your answer or your OK.')}
      <div className="setting-row">
        <div className="setting-text">
          <b>Volume</b>
        </div>
        <input
          className="volume"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={p.volume}
          disabled={!p.enabled}
          onChange={(e) => setSoundPrefs({ volume: Number(e.target.value) })}
          onPointerUp={() => playTone(p.done, 'done')}
          aria-label="Volume"
        />
      </div>
    </section>
  );
}

/** Your own stylesheet, and how to have an agent change the look for you. */
function CustomCssSection() {
  const { home, customCss } = useStore();
  const file = customCss ? (home ? customCss.replace(home, '~') : customCss) : '~/.forkspace/custom.css';
  const ask = `Change how Forkspace looks: edit ${file}. Make it warmer, with a bigger sidebar.`;
  const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => toast(`${what} copied`), () => toast('Could not copy', 'error'));
  return (
    <section className="card-section">
      <h3>
        <Icon name="code" size={16} /> Your own styles
      </h3>
      <p className="faint">
        Anything else lives in one file. It loads after Forkspace's own styles, on every screen, and shows the moment it's saved. Easiest: ask an agent in any project to change it for you. It knows how.
      </p>
      <div className="setting-row">
        <div className="setting-text">
          <b className="mono-path">{file}</b>
        </div>
        <button className="btn sm" onClick={() => copy(file, 'Path')}>
          <Icon name="copy" size={12} /> Copy path
        </button>
      </div>
      <div className="setting-row">
        <div className="setting-text">
          <span>Try asking an agent: “Make Forkspace warmer, with a bigger sidebar.”</span>
        </div>
        <button className="btn sm" onClick={() => copy(ask, 'Prompt')}>
          <Icon name="copy" size={12} /> Copy prompt
        </button>
      </div>
    </section>
  );
}

/** Whether dictation is transcribed by Whisper on this Mac, or only by the browser. */
function Dictation() {
  const [st, setSt] = useState<{ state: 'ready' | 'downloading' | 'missing'; progress?: number; need?: string[]; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch('/api/dictation', { headers: { authorization: `Bearer ${getToken() ?? ''}` } })
        .then((r) => r.json())
        .then((x) => {
          if (!live) return;
          setSt(x);
          if (x?.state === 'downloading' && !x.error) setTimeout(load, 2000);
        })
        .catch(() => {});
    load();
    return () => {
      live = false;
    };
  }, []);
  if (!st) return null;
  const cmd = `brew install ${(st.need ?? []).join(' ')}`;
  return (
    <section className="card-section">
      <h3>
        <Icon name="mic" size={16} /> Dictation
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>{st.state === 'ready' ? 'Accurate dictation is on' : st.state === 'downloading' ? (st.error ? 'The speech model did not download' : `Getting the speech model… ${Math.round((st.progress ?? 0) * 100)}%`) : 'Dictation uses the browser only'}</b>
          <span>
            {st.state === 'ready'
              ? 'Words appear as you speak. When you stop, Whisper on this Mac listens to the recording again and fixes them, using your project’s file names. Nothing leaves your Mac.'
              : st.state === 'downloading'
                ? st.error
                  ? `${st.error}. Press the mic again to retry.`
                  : 'About 550 MB, once. Until it’s ready, dictation works as before.'
                : 'For much better accuracy, install Whisper and ffmpeg, then restart Forkspace.'}
          </span>
        </div>
      </div>
      {st.state === 'missing' && (
        <button className="btn sm" onClick={() => navigator.clipboard?.writeText(cmd).then(() => toast('Copied'))}>
          <Icon name="copy" size={13} /> {cmd}
        </button>
      )}
    </section>
  );
}

function AlwaysOn() {
  const [st, setSt] = useState<ServiceStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => request<ServiceStatus>({ type: 'serviceStatus' }).then(setSt, () => {});
  useEffect(() => {
    load();
  }, []);
  const on = !!st?.installed;
  return (
    <section className="card-section">
      <h3>
        <Icon name="refresh" size={16} /> Run in the background
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>Keep running in the background</b>
          <span>
            {st && !st.supported
              ? st.reason
              : 'Starts when you log in and restarts itself if it ever stops. No terminal needed, and your phone can always reach it.'}
          </span>
        </div>
        <Switch
          on={on}
          disabled={!st?.supported || busy}
          onChange={async (v) => {
            setBusy(true);
            try {
              if (v) {
                await request({ type: 'serviceEnable' });
                toast('Forkspace now runs in the background. You can close the terminal.');
              } else {
                const r = await request<{ stopping?: boolean }>({ type: 'serviceDisable' });
                toast(r?.stopping ? 'Turned off. Forkspace will stop now; start it with npm start.' : 'Turned off.');
              }
            } catch (e: any) {
              // Enabling hands over to the background copy, so this connection closing is expected.
              if (!/Disconnected/.test(e.message)) toast(e.message, 'error');
            }
            setTimeout(() => {
              load();
              setBusy(false);
            }, 2500);
          }}
        />
      </div>
      {st && !st.supported && <StartCommand compact />}
    </section>
  );
}

type Tab = 'general' | 'connections' | 'look' | 'phone' | 'updates' | 'help';
const TABS: { value: Tab; label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'connections', label: 'Connections' },
  { value: 'look', label: 'Look and sound' },
  { value: 'phone', label: 'Phone' },
  { value: 'updates', label: 'Updates' },
  { value: 'help', label: 'Help' },
];

let current: Tab = (() => {
  try {
    const t = localStorage.getItem('forkspace:settings-tab') as Tab;
    return TABS.some((x) => x.value === t) ? t : 'general';
  } catch {
    return 'general';
  }
})();
/** Open Settings on a given tab (call before showing it). */
export const settingsTab = (t: Tab) => (current = t);

export function Settings() {
  const local = isLocalPage();
  const [tab, setTab] = useState<Tab>(current);
  const [info, setInfo] = useState<RemoteInfo | null>(null);
  useEffect(() => {
    request<RemoteInfo>({ type: 'remoteInfo' }).then(setInfo, () => {});
  }, []);
  const pick = (t: Tab) => {
    current = t;
    setTab(t);
    try {
      localStorage.setItem('forkspace:settings-tab', t);
    } catch {}
  };
  const base = local ? (info?.tailscale.serving ? info.tailscale.url : info?.publicUrl) : location.origin;

  return (
    <div className="settings">
      <div className="settings-tabs">
        <Segmented<Tab> value={tab} onChange={pick} options={TABS} />
      </div>

      {tab === 'connections' && <ConnectionsSection />}

      {tab === 'look' && (
        <>
          <Appearance />
          <LookSection />
          <SoundSection />
          <CustomCssSection />
        </>
      )}

      {tab === 'general' && (
        <>
          <section className="card-section">
            <h3>
              <Icon name="bell" size={16} /> This device
            </h3>
            {inMacApp ? (
              <div className="setting-row">
                <div className="setting-text">
                  <b>Mac app</b>
                  <span>It chimes and shows a banner when an agent finishes or needs you, even with the window closed. Banners: System Settings → Notifications → Forkspace.</span>
                </div>
                <Icon name="check" size={18} className="accent-text" />
              </div>
            ) : (
              <>
                <Notifications />
                <MacApp />
                <Install />
              </>
            )}
          </section>
          <AlwaysOn />
          <Dictation />
        </>
      )}

      {tab === 'phone' && (
        <section className="card-section">
          <h3>
            <Icon name="phone" size={16} /> {local ? 'Use Forkspace on your phone' : 'Add another device'}
          </h3>
          <p className="faint">Agents run on this computer. Your phone is the remote, over your own private network.</p>
          {local && <RemoteAccess info={info} setInfo={setInfo} />}
          {base ? <PairPanel base={base} /> : <p className="faint small">Finish the steps above and a code to scan appears here.</p>}
          <TerminalSettings />
        </section>
      )}


      {tab === 'updates' && (
        <>
          <UpdateSection />
          <MoveSection />
        </>
      )}

      {tab === 'help' && (
        <>
          <section className="card-section">
            <h3>
              <Icon name="chat" size={16} /> Help and feedback
            </h3>
            <p className="faint">Opens GitHub with your version and device filled in. You check it and send it from your own account.</p>
            <div className="feedback-links">
              <a className="btn sm" href={bugReportUrl()} target="_blank" rel="noreferrer">
                <Icon name="external" size={13} /> Report a bug
              </a>
              <a className="btn sm" href={ideaUrl()} target="_blank" rel="noreferrer">
                <Icon name="spark" size={13} /> Suggest an idea
              </a>
              <a className="btn sm" href={questionUrl()} target="_blank" rel="noreferrer">
                <Icon name="chat" size={13} /> Ask a question
              </a>
            </div>
          </section>
          <section className="card-section">
            <h3>
              <Icon name="shield" size={16} /> Security
            </h3>
            <div className="setting-row">
              <div className="setting-text">
                <b>Sign out all other devices</b>
                <span>Makes a new access key. Every paired phone or browser pairs again, and stops getting notifications.</span>
              </div>
              <button
                className="btn danger sm"
                onClick={async () => {
                  if (!confirm('Sign out every other device?')) return;
                  try {
                    const { token } = await request<{ token: string }>({ type: 'rotateToken' });
                    setToken(token);
                    toast('Other devices signed out');
                  } catch (e: any) {
                    toast(e.message, 'error');
                  }
                }}
              >
                Sign out others
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
