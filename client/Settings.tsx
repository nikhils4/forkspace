import { useEffect, useState } from 'react';
import { Icon } from './icons.tsx';
import { getToken, request, send, toast } from './store.ts';
import { Switch } from './ui.tsx';
import { ToolsSection, UpdateSection } from './Updates.tsx';
import { StartCommand } from './Gate.tsx';
import { ThemeStudioBody } from './ThemeStudio.tsx';
import { ACCENTS, FONTS, SIZES, resetLook, setLook, useLook, type Density, type FontChoice, type SceneChoice } from './look.ts';
import { TONES, playTone, setSoundPrefs, useSoundPrefs, type SoundKind, type Tone } from './sound.ts';
import { useStore } from './store.ts';
import { ConnectionsSection } from './Connections.tsx';
import { PhoneSection } from './Phone.tsx';
import { CloudSection } from './Cloud.tsx';
import { ApiKeySection } from './ApiKey.tsx';
import { TaskInboxSection } from './TaskInbox.tsx';
import { bugReportUrl, ideaUrl, questionUrl } from './feedback.ts';
import { Segmented } from './ui.tsx';
import { MoveSection } from './Transfer.tsx';
import { inMacApp } from './native.ts';
import { setCopyOnSelect, useCopyOnSelect } from './termCopy.ts';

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
    if (/Mac/.test(navigator.platform)) request<MacAppStatus>({ type: 'macAppStatus' }).then(setSt, () => {});
  }, []);
  if (!st?.supported) return null;
  return (
    <div className="setting-row">
      <div className="setting-text">
        <b>{st.installed ? 'Installed' : 'Get the Mac app'}</b>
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

interface ServiceStatus {
  supported: boolean;
  installed: boolean;
  running: boolean;
  reason?: string;
}

function Appearance() {
  return (
    <section className="card-section">
      <h3>
        <Icon name="spark" size={16} /> Appearance
      </h3>
      <ThemeStudioBody />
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
          <b>Follow the sky</b>
          <span>The accent turns with the time of day: dawn, day, dusk and night. Add your city on Today and it follows the weather too.</span>
        </div>
        <Switch on={look.sky} onChange={(sky) => setLook({ sky })} />
      </div>
      <div className="setting-row">
        <div className="setting-text">
          <b>Sidebar scene</b>
          <span>Big pixels behind the sidebar. Weather: rain runs down it and snow piles up along the bottom, from your city on Today. Meadow: hills that turn with the sun. Space: a planet lit from where the sun is now.</span>
        </div>
        <Segmented<SceneChoice>
          value={look.scene}
          onChange={(scene) => setLook({ scene })}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'weather', label: 'Weather' },
            { value: 'meadow', label: 'Meadow' },
            { value: 'space', label: 'Space' },
          ]}
        />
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
/** Learn mode: the chat teaches you the work as it happens, or stays plain. */
function LearnSection() {
  const { learnOff } = useStore();
  return (
    <section className="card-section">
      <h3>
        <Icon name="cap" size={16} /> Learn mode
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>Teach me while agents work</b>
          <span>Agents explain what they do and why, and draw how the code fits together, right in the chat. Turn it off for a plain chat. Notes and diagrams already there are hidden, and come back when you turn it on.</span>
        </div>
        <Switch on={!learnOff} onChange={(on) => send({ type: 'learnMode', on })} />
      </div>
    </section>
  );
}

/** Your own standing instructions, added to every agent's system prompt. Each project can add its own. */
function InstructionsSection() {
  const { instructions } = useStore();
  const [text, setText] = useState(instructions);
  useEffect(() => setText(instructions), [instructions]);
  return (
    <section className="card-section">
      <h3>
        <Icon name="chat" size={16} /> Your instructions
      </h3>
      <div className="setting-text">
        <span>Every agent you chat with reads these, in every project, as if you said them at the start of each chat. Each project can add its own in its settings. Forkspace's safety rules still come first. Saved when you click away.</span>
      </div>
      <div className="field instructions-field">
        <textarea
          rows={5}
          value={text}
          maxLength={8000}
          placeholder={'Like:\nKeep pull requests small.\nExplain each command before you run it.'}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text.trim() !== instructions && send({ type: 'instructions', text })}
          aria-label="Your instructions for every agent"
        />
      </div>
    </section>
  );
}

/** A restart or a crash: agents that were working carry on, or wait for you. */
function CarrySection() {
  const { carryOff } = useStore();
  return (
    <section className="card-section">
      <h3>
        <Icon name="refresh" size={16} /> After a restart
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>Agents carry on by themselves</b>
          <span>If Forkspace stops while an agent is working (a crash, a reboot, you quit it), the agent picks up where it was when Forkspace starts again. It checks its last action before repeating it. Off: the chat shows Carry on, and waits for you.</span>
        </div>
        <Switch on={!carryOff} onChange={(on) => send({ type: 'carryMode', on })} />
      </div>
    </section>
  );
}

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

function TerminalSection() {
  const on = useCopyOnSelect();
  return (
    <section className="card-section">
      <h3>
        <Icon name="terminal" size={16} /> Terminal
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>Copy when you select</b>
          <span>Select text in the terminal and it's copied. A note shows in the corner.</span>
        </div>
        <Switch on={on} onChange={setCopyOnSelect} />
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
              : 'Starts when you log in and restarts itself if it ever stops. No terminal needed.'}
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

type Tab = 'general' | 'connections' | 'phone' | 'cloud' | 'look' | 'updates' | 'help';
const TABS: { value: Tab; label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'connections', label: 'Connections' },
  { value: 'phone', label: 'Phone' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'look', label: 'Appearance' },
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
  const [tab, setTab] = useState<Tab>(current);
  const pick = (t: Tab) => {
    current = t;
    setTab(t);
    try {
      localStorage.setItem('forkspace:settings-tab', t);
    } catch {}
  };

  return (
    <div className="settings">
      <div className="settings-tabs">
        <Segmented<Tab> value={tab} onChange={pick} options={TABS} glide="settings-tab" />
      </div>

      {/* The window keeps one size; only this part scrolls, and it starts at the top on every tab. */}
      <div className="settings-pane" key={tab}>
      {tab === 'connections' && <ConnectionsSection />}
      {tab === 'phone' && <PhoneSection />}
      {tab === 'cloud' && <CloudSection />}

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
          <ApiKeySection />
          <TaskInboxSection />
          <InstructionsSection />
          <LearnSection />
          <CarrySection />
          <section className="card-section">
            <h3>
              <Icon name="bell" size={16} /> Mac app
            </h3>
            {inMacApp ? (
              <div className="setting-row">
                <div className="setting-text">
                  <b>You're in the Mac app</b>
                  <span>It chimes and shows a banner when an agent finishes or needs you, even with the window closed. Banners: System Settings → Notifications → Forkspace.</span>
                </div>
                <Icon name="check" size={18} className="accent-text" />
              </div>
            ) : (
              <MacApp />
            )}
          </section>
          <TerminalSection />
          <AlwaysOn />
          <Dictation />
        </>
      )}

      {tab === 'updates' && (
        <>
          <UpdateSection />
          <ToolsSection />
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
        </>
      )}
      </div>
    </div>
  );
}
