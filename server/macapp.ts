import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { APP_BUNDLE } from './bundle.ts';
import { ENTRY, INSTALL_DIR } from './service.ts';
import { HOME } from './store.ts';

// The Mac app: a native window around this page that chimes and notifies by itself. Put together
// on your Mac in ~/Applications/Forkspace.app and signed here, so macOS doesn't block it. With
// Xcode's command line tools it is compiled from mac/Forkspace.swift; without them it uses
// mac/Forkspace, the copy mac/build.sh built from that file. Updates refresh it on the next start.

const run = promisify(execFile);
const SRC = path.join(INSTALL_DIR, 'mac');
const BIN = path.join(SRC, 'Forkspace');
const SWIFT = path.join(SRC, 'Forkspace.swift');
// The oldest macOS the app runs on. Pinned: left out, swiftc targets its SDK's version, and an app
// built with a newer Xcode refuses to open on this Mac.
const MIN_MACOS = '13.0';
const RECIPE = '2';
const ICON = path.join(SRC, 'AppIcon.icns');
export const MAC_APP = path.join(os.homedir(), 'Applications', 'Forkspace.app');
const PLIST = path.join(MAC_APP, 'Contents', 'Info.plist');

export interface MacAppStatus {
  supported: boolean;
  installed: boolean;
  path: string;
  reason?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const version = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(INSTALL_DIR, 'package.json'), 'utf8')).version as string;
  } catch {
    return '0.0.0';
  }
};
/** What this install would put in the app: changes when the program or its settings change. */
function stamp(port: number) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(BIN));
  if (fs.existsSync(SWIFT)) h.update(fs.readFileSync(SWIFT));
  h.update(fs.readFileSync(ICON));
  h.update(JSON.stringify([RECIPE, port, process.execPath, ENTRY, HOME, process.env.PATH]));
  return h.digest('hex').slice(0, 16);
}

export function macAppStatus(): MacAppStatus {
  const base = { path: MAC_APP };
  if (process.platform !== 'darwin') return { ...base, supported: false, installed: false, reason: 'Only on a Mac.' };
  if (APP_BUNDLE) return { ...base, supported: false, installed: false, reason: 'You are using the Forkspace app.' };
  if (!fs.existsSync(BIN)) return { ...base, supported: false, installed: false, reason: 'This copy of Forkspace has no Mac app in it. Update Forkspace first.' };
  return { ...base, supported: true, installed: fs.existsSync(PLIST) };
}

function infoPlist(port: number) {
  const keys: Record<string, string> = {
    CFBundleName: 'Forkspace',
    CFBundleDisplayName: 'Forkspace',
    CFBundleIdentifier: 'dev.forkspace.mac',
    CFBundleExecutable: 'Forkspace',
    CFBundleIconFile: 'AppIcon',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: version(),
    CFBundleVersion: version(),
    LSMinimumSystemVersion: MIN_MACOS,
    LSApplicationCategoryType: 'public.app-category.developer-tools',
    NSMicrophoneUsageDescription: 'Forkspace uses the microphone when you dictate a message.',
    NSSpeechRecognitionUsageDescription: 'Forkspace turns your dictation into text.',
    ForkspaceURL: `http://localhost:${port}`,
    ForkspaceNode: process.execPath,
    ForkspaceEntry: ENTRY,
    ForkspaceHome: HOME,
    ForkspacePath: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    ForkspaceStamp: stamp(port),
  };
  const body = Object.entries(keys)
    .map(([k, v]) => `  <key>${k}</key><string>${esc(v)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
</dict>
</plist>
`;
}

/** Compile mac/Forkspace.swift for this Mac. False when there's no compiler or it fails. */
async function compile(out: string) {
  if (!fs.existsSync(SWIFT)) return false;
  // Checked first: on a Mac without the tools, swiftc would pop up an installer.
  if (!(await run('xcode-select', ['-p']).then(() => true, () => false))) return false;
  try {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    await run('xcrun', ['swiftc', '-O', '-swift-version', '5', '-target', `${arch}-apple-macos${MIN_MACOS}`, '-o', out, SWIFT], { timeout: 300_000 });
    // Belt and braces: a program this Mac can't open is worse than the checked-in one.
    const { stdout } = await run('vtool', ['-show-build', out]);
    const minos = stdout.match(/minos\s+([\d.]+)/)?.[1];
    if (minos !== MIN_MACOS) throw new Error(`built for macOS ${minos}`);
    return true;
  } catch {
    fs.rmSync(out, { force: true });
    return false;
  }
}

/** Build the app into ~/Applications (replacing an older one). Opens it when asked. */
export async function installMacApp(port: number, open = true) {
  const st = macAppStatus();
  if (!st.supported) throw new Error(st.reason);
  const tmp = `${MAC_APP}.new`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'Contents', 'Resources'), { recursive: true });
  if (!(await compile(path.join(tmp, 'Contents', 'MacOS', 'Forkspace')))) fs.copyFileSync(BIN, path.join(tmp, 'Contents', 'MacOS', 'Forkspace'));
  fs.chmodSync(path.join(tmp, 'Contents', 'MacOS', 'Forkspace'), 0o755);
  fs.copyFileSync(ICON, path.join(tmp, 'Contents', 'Resources', 'AppIcon.icns'));
  fs.writeFileSync(path.join(tmp, 'Contents', 'Info.plist'), infoPlist(port));
  fs.writeFileSync(path.join(tmp, 'Contents', 'PkgInfo'), 'APPL????');
  // Signed on this Mac (no Apple account needed), so notifications and the mic work.
  await run('codesign', ['--force', '--sign', '-', '--identifier', 'dev.forkspace.mac', tmp]);
  fs.rmSync(MAC_APP, { recursive: true, force: true });
  fs.renameSync(tmp, MAC_APP);
  // Tell Finder, the Dock and Spotlight about the new copy.
  await run('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', MAC_APP]).catch(() => {});
  if (open) await run('open', [MAC_APP]).catch(() => {});
  return macAppStatus();
}

/** The running Mac app's process, if it's open. Matched on its exact program path, nothing broader. */
const EXE = path.join(MAC_APP, 'Contents', 'MacOS', 'Forkspace');
async function appPid(): Promise<number | null> {
  const r = await run('pgrep', ['-x', '-f', EXE]).catch(() => null);
  const pid = Number(r?.stdout.trim().split('\n')[0]);
  return pid > 0 ? pid : null;
}

/** Close the open Mac app and open the copy on disk, so a rebuilt app actually runs. It's only a
 *  window onto the server, so nothing is lost: the page comes back where it was. */
export async function relaunchMacApp(port: number) {
  await refreshMacApp(port, false);
  const pid = await appPid();
  if (pid) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {}
    for (let i = 0; i < 50 && (await appPid()); i++) await new Promise((r) => setTimeout(r, 100));
  }
  await run('open', [MAC_APP]);
}

/** After an update: if the app is installed and out of date, rebuild it quietly. A rebuilt app
 *  that is open gets restarted, or it would keep running the old program until you quit it. */
export async function refreshMacApp(port: number, restart = true) {
  const st = macAppStatus();
  if (!st.supported || !st.installed) return;
  const plist = fs.readFileSync(PLIST, 'utf8');
  const have = plist.match(/<key>ForkspaceStamp<\/key>\s*<string>([^<]*)</)?.[1];
  if (have === stamp(port)) return;
  // Only the Forkspace the app belongs to (same data folder) may rebuild it. A second copy started
  // for testing or development must never point your app at itself.
  const home = plist.match(/<key>ForkspaceHome<\/key>\s*<string>([^<]*)</)?.[1];
  if (home && home.replace(/&amp;/g, '&') !== HOME) return;
  const open = await appPid();
  await installMacApp(port, false).catch((err) => console.warn(`Could not refresh the Mac app: ${err?.message ?? err}`));
  if (restart && open) await relaunchMacApp(port).catch(() => {});
}
