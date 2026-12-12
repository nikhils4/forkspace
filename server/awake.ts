import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME } from './store.ts';

// Keep this Mac awake for your phone, lid closed or not. macOS only allows that through
// `pmset disablesleep`, which needs an admin. One time, with your password, Forkspace adds a
// sudo rule that lets it run exactly two commands (pmset disablesleep 1 and 0), and nothing else.
// It turns it on only while the phone link is on and a phone is paired, and turns it back off when
// the link goes off, Forkspace quits, or the battery runs low.

const RULE = '/etc/sudoers.d/forkspace-awake';
const PMSET = '/usr/bin/pmset';
/** Unplugged and below this, let the Mac sleep again so it isn't drained flat in a bag. */
const LOW_BATTERY = 20;

const isMac = process.platform === 'darwin';
/** Left while we hold sleep off, so a crash is undone on the next start (and we never undo a setting you made yourself). */
const MARK = path.join(HOME, 'awake-on');
let applied: boolean | null = null;
let reason = '';

export const awakeReady = () => isMac && fs.existsSync(RULE);

function battery(): { plugged: boolean; percent: number } {
  try {
    const out = execFileSync(PMSET, ['-g', 'batt'], { encoding: 'utf8', timeout: 3000 });
    const pct = out.match(/(\d+)%/);
    return { plugged: /AC Power/.test(out), percent: pct ? Number(pct[1]) : 100 };
  } catch {
    return { plugged: true, percent: 100 };
  }
}

/** Is sleep switched off right now (by us or anyone)? */
function sleepDisabled(): boolean {
  try {
    return /SleepDisabled\s+1/.test(execFileSync(PMSET, ['-g'], { encoding: 'utf8', timeout: 3000 }));
  } catch {
    return false;
  }
}

function set(on: boolean): boolean {
  try {
    execFileSync('/usr/bin/sudo', ['-n', PMSET, '-a', 'disablesleep', on ? '1' : '0'], { timeout: 5000, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Work out whether the Mac should stay awake, and switch it if that changed. */
export function applyAwake(want: boolean) {
  if (!isMac || !awakeReady()) {
    applied = null;
    reason = isMac ? 'Needs a one-time setup.' : 'Only on a Mac.';
    return;
  }
  const b = battery();
  const low = !b.plugged && b.percent < LOW_BATTERY;
  const on = want && !low;
  reason = want && low ? `Battery under ${LOW_BATTERY}%, so it can sleep. Plug in to stay awake.` : '';
  const ours = fs.existsSync(MARK);
  if (on) {
    if (applied === true && sleepDisabled()) return;
    if (set(true)) {
      applied = true;
      fs.writeFileSync(MARK, String(Date.now()));
    } else reason = 'Could not change the sleep setting. Run the setup again.';
  } else if (ours || applied) {
    if (set(false)) fs.rmSync(MARK, { force: true });
    applied = false;
  }
}

export function awakeStatus() {
  return { supported: isMac, ready: awakeReady(), active: isMac && awakeReady() && sleepDisabled(), note: reason };
}

/** Ask for your password once (the macOS prompt) and add the narrow sudo rule. */
export function setupAwake(): Promise<void> {
  if (!isMac) return Promise.reject(new Error('Only on a Mac.'));
  const user = os.userInfo().username;
  if (!/^[a-zA-Z0-9._-]+$/.test(user)) return Promise.reject(new Error('Unusual user name; set it up by hand (see ios/README.md).'));
  const tmp = path.join(os.tmpdir(), `forkspace-awake-${process.pid}`);
  fs.writeFileSync(tmp, `# Forkspace: keep this Mac awake for your phone. Remove this file to undo.\n${user} ALL=(root) NOPASSWD: ${PMSET} -a disablesleep 1, ${PMSET} -a disablesleep 0\n`, { mode: 0o600 });
  // visudo checks the rule before it's put in place, so a bad file can never lock sudo.
  const script = `/usr/sbin/visudo -cf '${tmp}' && /usr/bin/install -m 440 -o root -g wheel '${tmp}' '${RULE}'`;
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-e', `do shell script "${script}" with administrator privileges with prompt "Forkspace wants to keep this Mac awake for your phone, even with the lid closed."`], (err) => {
      fs.rmSync(tmp, { force: true });
      if (err) reject(new Error(/User canceled|-128/.test(String(err.message)) ? 'Cancelled.' : 'Setup failed.'));
      else resolve();
    });
  });
}

/** Undo: sleep back on, and the rule removed (asks for your password again). */
export function removeAwake(): Promise<void> {
  if (applied) set(false);
  applied = null;
  fs.rmSync(MARK, { force: true });
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-e', `do shell script "${PMSET} -a disablesleep 0; /bin/rm -f '${RULE}'" with administrator privileges`], (err) => (err ? reject(new Error('Cancelled.')) : resolve()));
  });
}

// Whatever happens, a Forkspace that stops lets the Mac sleep again.
process.on('exit', () => {
  if (applied && set(false)) fs.rmSync(MARK, { force: true });
});
