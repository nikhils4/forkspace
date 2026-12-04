import { useState } from 'react';
import { Icon } from './icons.tsx';
import { connect } from './store.ts';

export function UnreachableScreen() {
  return (
    <div className="gate">
      <div className="gate-card">
        <div className="app-mark big muted">
          <Icon name="wifiOff" size={26} />
        </div>
        <h1>Forkspace is not running</h1>
        <p>Start it again, or open it from the Mac app.</p>
        <StartCommand />
        <button className="btn primary block" onClick={() => connect()}>
          <Icon name="refresh" size={15} /> Try again
        </button>
      </div>
    </div>
  );
}

export function Splash() {
  return (
    <div className="gate">
      <div className="app-mark big pulse">
        <Icon name="branch" size={28} strokeWidth={2} />
      </div>
    </div>
  );
}

const savedStart = () => {
  try {
    return localStorage.getItem('forkspace:start');
  } catch {
    return null;
  }
};

/** The exact command to start Forkspace again, with a Copy button. */
export function StartCommand({ compact }: { compact?: boolean }) {
  const cmd = savedStart() ?? 'cd forkspace && npm start';
  const [copied, setCopied] = useState(false);
  return (
    <div className={`start-cmd ${compact ? 'compact' : ''}`}>
      <div className="start-cmd-label">Start it again in Terminal:</div>
      <div className="start-cmd-row">
        <code>{cmd}</code>
        <button
          className="btn sm"
          onClick={() =>
            navigator.clipboard?.writeText(cmd).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              },
              () => {},
            )
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {!compact && <div className="start-cmd-hint">Tip: turn on Keep running in the background in Settings, and you will never need this again.</div>}
    </div>
  );
}
