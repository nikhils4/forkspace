#!/usr/bin/env node
// Build the downloadable Mac app (Apple silicon): Forkspace.app with its own Node and everything
// Forkspace needs inside, a .zip for in-app updates and a .dmg for the website.
//
//   node scripts/mac-app.mjs                       ad-hoc signed, for trying it on this Mac
//   node scripts/mac-app.mjs --sign "Developer ID Application: Name (TEAMID)" --notary <profile>
//                                                  signed and notarized, ready to hand out
//   ... --upload                                   also attach both files to the GitHub release
//                                                  for this version (needs --sign and --notary)
//
// <profile> is a notarytool keychain profile, made once with:
//   xcrun notarytool store-credentials <profile> --apple-id <you> --team-id <TEAMID>
//
// Output goes to dist-mac/. Needs Xcode's command line tools. Builds from what's in this folder,
// so run `npm install` first if dependencies changed.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NODE = '24.12.0';
const MIN_MACOS = '13.5'; // Node 24's own minimum
const ID = 'dev.forkspace.mac';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const identity = opt('--sign') ?? '-';
const notary = opt('--notary');
const upload = args.includes('--upload');
const adhoc = identity === '-';

const die = (m) => {
  console.error(`\n  ${m}\n`);
  process.exit(1);
};
const sh = (cmd, a, o = {}) => execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024, ...o })?.trim() ?? '';
const step = (m) => console.log(`  ${m}`);

if (process.platform !== 'darwin') die('Build the Mac app on a Mac.');
if (upload && (adhoc || !notary)) die('--upload needs --sign with a Developer ID and --notary: only notarized apps go out.');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
process.chdir(ROOT);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const OUT = path.join(ROOT, 'dist-mac');
const APP = path.join(OUT, 'Forkspace.app');
const RES = path.join(APP, 'Contents', 'Resources');
const CACHE = path.join(os.homedir(), '.cache', 'forkspace-mac');

console.log(`\n  Forkspace ${pkg.version} for Mac (Apple silicon), ${adhoc ? 'signed for this Mac only' : `signed by ${identity}`}\n`);

// 1. Forkspace itself
step('Building Forkspace…');
sh('npm', ['run', 'build'], { stdio: ['ignore', 'ignore', 'inherit'] });
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(APP, 'Contents', 'MacOS'), { recursive: true });
fs.mkdirSync(path.join(RES, 'app'), { recursive: true });
const copy = (from, to = from) => fs.cpSync(path.join(ROOT, from), path.join(RES, 'app', to), { recursive: true, verbatimSymlinks: true });
for (const f of ['package.json', 'CHANGELOG.md', 'LICENSE', 'README.md', 'build', 'dist', 'agent-plugin', 'bin']) if (fs.existsSync(f)) copy(f);
// Cloud mode sends this to your server over SSH.
copy('cloud/setup.sh');
fs.mkdirSync(path.join(RES, 'app', 'mac'));
copy('mac/AppIcon.icns');

// 2. Only the packages Forkspace runs with (no build tools), and only this Mac's binaries
step('Copying what it runs with…');
const prod = sh('npm', ['ls', '--omit=dev', '--all', '--parseable'])
  .split('\n')
  .map((p) => path.relative(ROOT, p))
  .filter((p) => /^node_modules\/(@[^/]+\/)?[^/]+$/.test(p));
if (!prod.includes('node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64')) die('Claude for Apple silicon is missing from node_modules. Run npm install on an Apple silicon Mac.');
for (const p of prod) copy(p);
const pty = path.join(RES, 'app', 'node_modules', 'node-pty');
if (fs.existsSync(path.join(pty, 'prebuilds')))
  for (const d of fs.readdirSync(path.join(pty, 'prebuilds'))) if (d !== 'darwin-arm64') fs.rmSync(path.join(pty, 'prebuilds', d), { recursive: true });
for (const d of ['build', 'src', 'deps', 'third_party', 'scripts']) fs.rmSync(path.join(pty, d), { recursive: true, force: true });
// node-pty ships this without the execute bit; set it here so nothing changes inside the signed app later.
const helper = path.join(pty, 'prebuilds', 'darwin-arm64', 'spawn-helper');
if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);

// 3. Node, from nodejs.org, checked against its published checksum
step(`Adding Node ${NODE}…`);
fs.mkdirSync(CACHE, { recursive: true });
const tarName = `node-v${NODE}-darwin-arm64.tar.gz`;
const tar = path.join(CACHE, tarName);
if (!fs.existsSync(tar)) {
  const r = await fetch(`https://nodejs.org/dist/v${NODE}/${tarName}`);
  if (!r.ok) die(`Couldn't download Node (${r.status}).`);
  fs.writeFileSync(`${tar}.part`, Buffer.from(await r.arrayBuffer()));
  fs.renameSync(`${tar}.part`, tar);
}
const sums = await (await fetch(`https://nodejs.org/dist/v${NODE}/SHASUMS256.txt`)).text();
const want = sums.split('\n').find((l) => l.endsWith(`  ${tarName}`))?.split(' ')[0];
const got = crypto.createHash('sha256').update(fs.readFileSync(tar)).digest('hex');
if (!want || want !== got) {
  fs.rmSync(tar);
  die('The Node download did not match its checksum. Removed it; run again.');
}
sh('tar', ['-xzf', tar, '-C', CACHE, `node-v${NODE}-darwin-arm64/bin/node`]);
fs.copyFileSync(path.join(CACHE, `node-v${NODE}-darwin-arm64`, 'bin', 'node'), path.join(RES, 'node'));
fs.chmodSync(path.join(RES, 'node'), 0o755);

// 4. The window
step('Building the window…');
const exe = path.join(APP, 'Contents', 'MacOS', 'Forkspace');
sh('xcrun', ['swiftc', '-O', '-swift-version', '5', '-target', `arm64-apple-macos${MIN_MACOS}`, '-o', exe, 'mac/Forkspace.swift']);
fs.copyFileSync('mac/AppIcon.icns', path.join(RES, 'AppIcon.icns'));
const plist = {
  CFBundleName: 'Forkspace',
  CFBundleDisplayName: 'Forkspace',
  CFBundleIdentifier: ID,
  CFBundleExecutable: 'Forkspace',
  CFBundleIconFile: 'AppIcon',
  CFBundlePackageType: 'APPL',
  CFBundleShortVersionString: pkg.version,
  CFBundleVersion: pkg.version,
  LSMinimumSystemVersion: MIN_MACOS,
  LSApplicationCategoryType: 'public.app-category.developer-tools',
  NSMicrophoneUsageDescription: 'Forkspace uses the microphone when you dictate a message.',
  NSSpeechRecognitionUsageDescription: 'Forkspace turns your dictation into text.',
  NSHumanReadableCopyright: 'MIT License',
};
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
fs.writeFileSync(
  path.join(APP, 'Contents', 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries(plist).map(([k, v]) => `  <key>${k}</key><string>${esc(v)}</string>`).join('\n')}
  <key>NSHighResolutionCapable</key><true/>
  <key>LSArchitecturePriority</key><array><string>arm64</string></array>
</dict>
</plist>
`,
);
fs.writeFileSync(path.join(APP, 'Contents', 'PkgInfo'), 'APPL????');

// 5. Sign every program inside, innermost first, then the app
step('Signing…');
const ENT = path.join(OUT, 'entitlements.plist');
// Node and Claude compile JavaScript as they run, and Node loads node-pty's library.
fs.writeFileSync(
  ENT,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
  <key>com.apple.security.device.audio-input</key><true/>
</dict>
</plist>
`,
);
const isMachO = (f) => {
  const fd = fs.openSync(f, 'r');
  const b = Buffer.alloc(4);
  fs.readSync(fd, b, 0, 4, 0);
  fs.closeSync(fd);
  const m = b.readUInt32BE(0);
  return [0xcffaedfe, 0xcefaedfe, 0xfeedfacf, 0xfeedface, 0xcafebabe].includes(m);
};
const machO = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) walk(f);
    else if (e.isFile() && fs.statSync(f).size > 4 && isMachO(f)) machO.push(f);
  }
};
walk(RES);
const signArgs = adhoc ? ['--force', '--sign', '-'] : ['--force', '--sign', identity, '--timestamp', '--options', 'runtime'];
for (const f of machO) sh('codesign', [...signArgs, '--entitlements', ENT, f]);
sh('codesign', [...signArgs, '--entitlements', ENT, '--identifier', ID, APP]);
sh('codesign', ['--verify', '--deep', '--strict', APP]);
step(`Signed ${machO.length + 1} programs.`);

// 6. Notarize: Apple checks it, and the ticket is stapled on so it opens offline too
const ZIP = path.join(OUT, 'Forkspace-arm64.zip');
const DMG = path.join(OUT, 'Forkspace-arm64.dmg');
const zipApp = () => {
  fs.rmSync(ZIP, { force: true });
  sh('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', APP, ZIP]);
};
const notarize = (file) => {
  step(`Sending ${path.basename(file)} to Apple…`);
  const out = sh('xcrun', ['notarytool', 'submit', file, '--keychain-profile', notary, '--wait', '--output-format', 'json']);
  const r = JSON.parse(out);
  if (r.status !== 'Accepted') die(`Apple said ${r.status}. See: xcrun notarytool log ${r.id} --keychain-profile ${notary}`);
};
zipApp();
if (notary) {
  notarize(ZIP);
  sh('xcrun', ['stapler', 'staple', APP]);
  zipApp();
}

// 7. The disk image: the app and a shortcut to Applications to drag it onto
step('Making the disk image…');
const stage = path.join(OUT, 'dmg');
fs.mkdirSync(stage);
sh('ditto', [APP, path.join(stage, 'Forkspace.app')]);
fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
sh('hdiutil', ['create', '-volname', 'Forkspace', '-srcfolder', stage, '-fs', 'APFS', '-format', 'ULMO', '-ov', DMG], { stdio: ['ignore', 'ignore', 'inherit'] });
fs.rmSync(stage, { recursive: true });
if (!adhoc) sh('codesign', ['--force', '--sign', identity, '--timestamp', DMG]);
if (notary) {
  notarize(DMG);
  sh('xcrun', ['stapler', 'staple', DMG]);
}

const mb = (f) => `${Math.round(fs.statSync(f).size / 1e6)} MB`;
console.log(`\n  ${path.relative(ROOT, DMG)} (${mb(DMG)})\n  ${path.relative(ROOT, ZIP)} (${mb(ZIP)})`);

// 8. Attach to this version's GitHub release: the website's link and in-app updates read them there
if (upload) {
  step(`Attaching to v${pkg.version}…`);
  sh('gh', ['release', 'upload', `v${pkg.version}`, DMG, ZIP, '--clobber']);
}
console.log(adhoc ? '\n  Signed for this Mac only: other Macs will refuse to open it.\n' : notary ? '\n  Notarized. Ready to hand out.\n' : '\n  Signed, not notarized: other Macs will warn before opening it.\n');
