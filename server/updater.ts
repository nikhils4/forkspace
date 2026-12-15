import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Release, UpdateInfo } from '../shared/types.ts';
import { APP_BUNDLE, bundledEntry, bundledNode } from './bundle.ts';
import { HOME } from './store.ts';

// Versioned updates for git installs. A release is an annotated tag vX.Y.Z whose message holds
// its notes (see scripts/release.mjs). Updating moves the folder to the newest release
// (fast-forward only), reinstalls if the dependencies changed, rebuilds and restarts in place.

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Package root: the folder with Forkspace's package.json (server/ in dev, build/server/ when built). */
export const ROOT = (() => {
  let dir = HERE;
  for (let i = 0; i < 4; i++) {
    const pkg = path.join(dir, 'package.json');
    if (fs.existsSync(pkg)) {
      try {
        if (JSON.parse(fs.readFileSync(pkg, 'utf8')).name === 'forkspace') return dir;
      } catch {}
    }
    dir = path.dirname(dir);
  }
  return path.resolve(HERE, '..');
})();

/** Running the TypeScript source directly (npm run dev): the dev watchers reload by themselves. */
const DEV = !HERE.split(path.sep).includes('build');

const readVersion = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string;
  } catch {
    return '0.0.0';
  }
};

const git = async (...args: string[]) => (await run('git', args, { cwd: ROOT, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

/** What this process started with. The folder can move on without us (git pull by hand). */
const RUNNING_VERSION = readVersion();
const RUNNING_COMMIT = await git('rev-parse', 'HEAD').catch(() => '');

/** -1, 0 or 1. Plain X.Y.Z; anything after a dash sorts before the release. */
export function compareVersions(a: string, b: string) {
  const parse = (v: string) => {
    const [core, pre] = v.replace(/^v/, '').split('-');
    return { n: core.split('.').map((x) => Number(x) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) > (y.n[i] ?? 0) ? 1 : -1;
  if (x.pre === y.pre) return 0;
  return x.pre ? -1 : 1;
}

let cached: UpdateInfo | null = null;
let busy = false;

export async function currentBuild() {
  return RUNNING_COMMIT.slice(0, 7) || RUNNING_VERSION;
}

/** Release tags from origin, newest first, with their notes. */
async function releases(): Promise<(Release & { tag: string })[]> {
  const out = await git('for-each-ref', 'refs/tags/v*', '--sort=-v:refname', '--format=%(refname:short)%00%(creatordate:relative)%00%(contents)%01');
  return out
    .split('\x01')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [tag, when, body = ''] = r.split('\0');
      const notes = body
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^[-*] /.test(l))
        .map((l) => l.slice(2).trim());
      return { tag, version: tag.slice(1), when, notes };
    })
    .filter((r) => /^\d+\.\d+\.\d+/.test(r.version));
}

const LOCK = 'package-lock.json';

/** Tracked files with local edits, staged or not. */
const edited = async () => (await git('diff', '--name-only', 'HEAD')).split('\n').filter(Boolean);

const isAncestor = (a: string, b: string) =>
  git('merge-base', '--is-ancestor', a, b).then(
    () => true,
    () => false,
  );

// ---- the downloaded Mac app: updates are signed apps attached to GitHub releases ----

const REPO = 'nikhils4/forkspace';
/** The update each release carries for the Mac app. The website links the matching .dmg. */
const ASSET = 'Forkspace-arm64.zip';

interface AppRelease extends Release {
  zip?: string;
}

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  const [n, unit] = s < 3600 ? [Math.round(s / 60), 'minute'] : s < 86400 ? [Math.round(s / 3600), 'hour'] : s < 86400 * 30 ? [Math.round(s / 86400), 'day'] : [Math.round(s / (86400 * 30)), 'month'];
  return n <= 0 ? 'just now' : `${n} ${unit}${n === 1 ? '' : 's'} ago`;
};

async function appReleases(): Promise<AppRelease[]> {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Forkspace' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const list = (await r.json()) as { tag_name: string; body: string | null; published_at: string; draft: boolean; prerelease: boolean; assets: { name: string; browser_download_url: string }[] }[];
  return list
    .filter((x) => !x.draft && !x.prerelease && /^v\d+\.\d+\.\d+$/.test(x.tag_name))
    .map((x) => ({
      version: x.tag_name.slice(1),
      when: ago(x.published_at),
      notes: (x.body ?? '').split('\n').map((l) => l.trim()).filter((l) => /^[-*] /.test(l)).map((l) => l.slice(2).trim()),
      zip: x.assets.find((a) => a.name === ASSET)?.browser_download_url,
    }))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** The newest release with an app in it, and every newer release up to it (for their notes). */
async function appTarget() {
  const all = (await appReleases()).filter((r) => compareVersions(r.version, RUNNING_VERSION) > 0);
  const target = all.find((r) => r.zip);
  return { target, releases: target ? all.filter((r) => compareVersions(r.version, target.version) <= 0) : [] };
}

/** Who signed an app: Apple's team id, or null when it isn't signed by a developer. */
async function teamOf(app: string) {
  const { stderr } = await run('codesign', ['-dv', '--verbose=2', app]).catch((e) => ({ stderr: String(e?.stderr ?? '') }));
  const id = stderr.match(/^TeamIdentifier=(\S+)/m)?.[1];
  return id && id !== 'not' ? id : null;
}

/** Only an app that Apple has checked, signed by the same developer as this one, replaces it. */
async function checkApp(fresh: string, current: string) {
  const want = await teamOf(current);
  if (!want) throw new Error("This copy of Forkspace isn't signed by its developer, so it can't update itself. Download the new version from the Forkspace website.");
  await run('codesign', ['--verify', '--deep', '--strict', fresh]).catch(() => {
    throw new Error('The download failed its signature check. Nothing was changed.');
  });
  if ((await teamOf(fresh)) !== want) throw new Error('The download is signed by someone else. Nothing was changed.');
  await run('spctl', ['--assess', '--type', 'execute', fresh]).catch(() => {
    throw new Error("macOS didn't accept the download. Nothing was changed.");
  });
}

async function applyAppUpdate(progress: Progress, beforeRestart: () => void) {
  const app = APP_BUNDLE!;
  const { target } = await appTarget();
  if (!target?.zip) throw new Error('You already have the latest version.');
  busy = true;
  const dir = path.join(HOME, 'updates');
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    progress(`Downloading ${target.version}…`);
    const res = await fetch(target.zip, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60_000) });
    if (!res.ok || !res.body) throw new Error(`The download failed (${res.status}).`);
    const zip = path.join(dir, ASSET);
    await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(zip));
    progress('Checking the download…');
    await run('ditto', ['-x', '-k', zip, dir]);
    const fresh = path.join(dir, 'Forkspace.app');
    if (!fs.existsSync(fresh)) throw new Error('The download had no Forkspace app in it.');
    await checkApp(fresh, app);
    progress('Installing…');
    // The running copy moves aside (its open files keep working) and the new one takes its place.
    // The old copy is cleared away on the next start.
    const old = `${app}.old`;
    fs.rmSync(old, { recursive: true, force: true });
    fs.renameSync(app, old);
    try {
      try {
        fs.renameSync(fresh, app);
      } catch {
        await run('ditto', [fresh, app]);
      }
    } catch (err) {
      fs.rmSync(app, { recursive: true, force: true });
      fs.renameSync(old, app);
      throw err;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    cached = null;
    progress('Restarting…');
    restart(beforeRestart, app);
    return { restarted: true };
  } catch (err) {
    busy = false;
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

/** The copy an app update moved aside. Safe to clear once the new one is running. */
export function clearOldApp() {
  if (APP_BUNDLE) fs.rmSync(`${APP_BUNDLE}.old`, { recursive: true, force: true });
}

export async function checkForUpdate(force = false): Promise<UpdateInfo> {
  if (cached && !force && Date.now() - (cached.checkedAt ?? 0) < 10 * 60_000) return cached;
  const info: UpdateInfo = { channel: 'none', version: RUNNING_VERSION, releases: [], restartPending: false, conflicts: [], dev: DEV, checkedAt: Date.now() };
  if (APP_BUNDLE) {
    info.channel = 'app';
    try {
      info.releases = (await appTarget()).releases.map(({ zip: _z, ...r }) => r);
    } catch (err: any) {
      info.error = `Could not check for updates: ${String(err?.message ?? err)}`;
    }
    cached = info;
    return info;
  }
  try {
    if (!fs.existsSync(path.join(ROOT, '.git'))) throw new Error('not a checkout');
    info.channel = 'git';
    info.commit = RUNNING_COMMIT.slice(0, 7);
    const head = await git('rev-parse', 'HEAD');
    // Newer code already in the folder than what this process runs.
    info.restartPending = !DEV && !!RUNNING_COMMIT && head !== RUNNING_COMMIT && (await isAncestor(RUNNING_COMMIT, head));

    await git('fetch', '--quiet', '--tags', '--force', 'origin');
    const all = await releases();
    info.releases = all.filter((r) => compareVersions(r.version, RUNNING_VERSION) > 0).map(({ tag: _t, ...r }) => r);
    const target = all[0];
    if (target && compareVersions(target.version, RUNNING_VERSION) > 0 && !(await isAncestor(target.tag, 'HEAD'))) {
      // Local edits only block the files this update changes.
      const dirty = await edited();
      if (dirty.length) {
        const touched = new Set((await git('diff', '--name-only', 'HEAD', target.tag)).split('\n'));
        // package-lock.json changes come from npm install; the update reinstalls anyway.
        info.conflicts = dirty.filter((f) => touched.has(f) && f !== LOCK);
      }
      if (!(await isAncestor('HEAD', target.tag))) info.error = 'Your Forkspace folder has commits of its own. Update it by hand with git.';
    }
  } catch (err: any) {
    if (info.channel === 'git') info.error = `Could not check for updates: ${String(err?.stderr || err?.message || err).trim().split('\n')[0]}`;
  }
  cached = info;
  return info;
}

type Progress = (stage: string, extra?: { done?: boolean; error?: string }) => void;

function sh(cmd: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    // Output is read as it comes: an unread pipe fills up and the step would wait forever.
    const p = spawn(cmd, args, { cwd: ROOT, shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stdout.resume();
    p.stderr.on('data', (d) => (err = (err + d).slice(-8000)));
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} failed: ${err.trim().split('\n').slice(-3).join(' ')}`))));
  });
}

/** Move to the newest release (or just finish a pending one), install, build, restart. */
export async function applyUpdate(setAside: boolean, progress: Progress, beforeRestart: () => void) {
  if (busy) throw new Error('An update is already running.');
  if (APP_BUNDLE) return applyAppUpdate(progress, beforeRestart);
  const info = await checkForUpdate(true);
  if (info.channel !== 'git') throw new Error('This copy was not installed from git. Update it with your package manager.');
  if (info.error) throw new Error(info.error);
  if (info.conflicts.length && !setAside) throw new Error(`You changed ${info.conflicts.join(', ')}, which this update also changes.`);
  const target = (await releases())[0];
  const needsPull = !!target && compareVersions(target.version, RUNNING_VERSION) > 0 && !(await isAncestor(target.tag, 'HEAD'));
  if (!needsPull && !info.restartPending) throw new Error('You already have the latest version.');
  busy = true;
  try {
    const from = RUNNING_COMMIT || (await git('rev-parse', 'HEAD'));
    if (needsPull) {
      const dirty = await edited();
      if (dirty.includes(LOCK)) await git('checkout', '--', LOCK);
      if (info.conflicts.length) {
        progress('Setting your changes aside…');
        await git('stash', 'push', '-m', `Set aside by the Forkspace ${target.version} update`, '--', ...info.conflicts);
      }
      progress(`Downloading ${target.version}…`);
      await git('merge', '--ff-only', '--quiet', target.tag);
    }
    const changed = await git('diff', '--name-only', from, 'HEAD');
    if (/(^|\n)package(-lock)?\.json$/m.test(changed)) {
      progress('Installing new dependencies…');
      await sh('npm', ['install', '--no-audit', '--no-fund']);
    }
    cached = null;
    if (DEV) {
      busy = false;
      progress('Updated. Your dev server reloads on its own.', { done: true });
      return { restarted: false };
    }
    progress('Building…');
    await sh('npm', ['run', 'build']);
    progress('Restarting…');
    restart(beforeRestart);
    return { restarted: true };
  } catch (err: any) {
    busy = false;
    throw err;
  }
}

function restart(beforeRestart: () => void, app?: string) {
  // Running as the background service: launchd starts us again by itself (KeepAlive).
  // Starting our own copy too would leave two servers fighting over the port.
  if (process.env.XPC_SERVICE_NAME?.includes('dev.forkspace')) {
    console.log('\n  Forkspace updated. The background service restarts it.\n');
    beforeRestart();
    setTimeout(() => process.exit(0), 400);
    return;
  }
  const log = fs.openSync(path.join(HOME, 'server.log'), 'a');
  // An updated app: start the new copy's Node and server, at the same place.
  const child = spawn(app ? bundledNode(app) : process.execPath, app ? [bundledEntry(app)] : process.argv.slice(1), {
    cwd: app ? path.join(app, 'Contents', 'Resources', 'app') : process.cwd(),
    env: process.env, // FORKSPACE_PORT keeps the port
    detached: true,
    stdio: ['ignore', log, log],
  });
  child.unref();
  console.log(`\n  Forkspace updated. Restarted in the background (pid ${child.pid}). Logs: ${path.join(HOME, 'server.log')}\n`);
  beforeRestart();
  setTimeout(() => process.exit(0), 400);
}
