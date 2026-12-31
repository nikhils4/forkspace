import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { HOME } from './store.ts';

const run = promisify(execFile);

// Commits are yours: git uses your own user.name and user.email, exactly like a commit you make
// by hand (hosts like Vercel reject commits from unknown authors). Only when git has no identity
// at all does a checkpoint fall back to a Forkspace one, so it never fails.
const GIT_ENV = { ...process.env };
const FALLBACK_IDENTITY = {
  GIT_AUTHOR_NAME: 'Forkspace',
  GIT_AUTHOR_EMAIL: 'forkspace@localhost',
  GIT_COMMITTER_NAME: 'Forkspace',
  GIT_COMMITTER_EMAIL: 'forkspace@localhost',
};

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim();
}

/** Like git(), with text on its input. */
export async function gitIn(cwd: string, input: string, ...args: string[]): Promise<string> {
  const p = run('git', args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 });
  p.child.stdin?.on('error', () => {});
  p.child.stdin?.end(input);
  return (await p).stdout.trim();
}

export async function repoRoot(dir: string): Promise<string | null> {
  try {
    return await git(dir, 'rev-parse', '--show-toplevel');
  } catch {
    return null;
  }
}

export async function hasCommits(root: string): Promise<boolean> {
  try {
    await git(root, 'rev-parse', '--verify', 'HEAD');
    return true;
  } catch {
    return false;
  }
}

/** Files with changes that aren't in any commit, new ones included. */
export async function uncommitted(dir: string): Promise<string[]> {
  const out = await git(dir, '-c', 'core.quotepath=off', 'status', '--porcelain', '--untracked-files=all');
  // The first line may have lost its leading space.
  return out.split('\n').flatMap((l) => l.match(/^\s*\S{1,2}\s+(?:.* -> )?(.+)$/)?.[1] ?? []);
}

export const SNAP_SUBJECT = 'forkspace: snapshot of the folder';

/** True for a hidden snapshot made by snapshot(), not a real commit on any branch. */
export async function isSnapshot(dir: string, ref: string) {
  return (await git(dir, 'log', '-1', '--format=%s', ref).catch(() => '')) === SNAP_SUBJECT;
}

/**
 * New worktree on a new branch starting at `from`. When `from` is a hidden snapshot, the branch
 * starts at the commit under it and the snapshot's changes are laid on top, uncommitted, so the
 * branch never gets a commit you didn't make.
 */
export async function addWorktree(root: string, dir: string, branch: string, from: string) {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  if (!(await isSnapshot(root, from))) return void (await git(root, 'worktree', 'add', '-q', '-b', branch, dir, from));
  await git(root, 'worktree', 'add', '-q', '-b', branch, dir, `${from}^`);
  // Switch the files (and the index) to the snapshot's tree, then unstage: the work is there, uncommitted.
  await git(dir, 'read-tree', '-m', '-u', 'HEAD', from);
  await git(dir, 'reset', '-q');
}

/** How long a fetch may take before a new agent starts from the folder as it is. */
const FETCH_MS = 10_000;
/** One fetch per repo at a time: agents started together share it. */
const fetching = new Map<string, Promise<boolean>>();
/** When each repo's last fetch went through, by repo and remote. */
const fetchedAt = new Map<string, number>();
/** A new agent reuses a fetch this recent: the box fetched while you typed, so Send doesn't wait on the network. */
export const FETCH_REUSE_MS = 60_000;

/** Fetch from the remote quietly: never asks for a password, gives up after FETCH_MS. False if it couldn't. */
function fetchQuietly(root: string, remote: string, reuseMs = 0): Promise<boolean> {
  const was = fetching.get(root);
  if (was) return was;
  const key = `${root}\0${remote}`;
  if (reuseMs && Date.now() - (fetchedAt.get(key) ?? 0) < reuseMs) return Promise.resolve(true);
  const p = run('git', ['fetch', '--quiet', '--no-tags', remote], { cwd: root, env: { ...GIT_ENV, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' }, timeout: FETCH_MS })
    .then(
      () => (fetchedAt.set(key, Date.now()), true),
      () => false,
    )
    .finally(() => fetching.delete(root));
  fetching.set(root, p);
  return p;
}

/**
 * Where a new agent starts: the newest copy of the code, not whatever the folder last pulled.
 * Fetches the branch the folder is on (its upstream, or the remote's default branch when it has
 * none) and starts from the remote's tip when the folder is behind it. When the folder has commits
 * the remote doesn't (unpushed work, or the two went different ways), or there's no remote, or the
 * fetch fails (offline, signed out), it starts from the folder's own commit, as before.
 * `reuseMs`: a fetch that went through this recently counts, instead of fetching again.
 */
export async function latestBase(root: string, reuseMs = 0): Promise<{ ref: string; behind: number }> {
  const head = await git(root, 'rev-parse', 'HEAD').catch(() => '');
  if (!head) return { ref: 'HEAD', behind: 0 };
  // The folder's branch's upstream, else the remote's default branch.
  let upstream = await git(root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}').catch(() => '');
  if (!upstream) {
    const remotes = (await git(root, 'remote').catch(() => '')).split('\n').filter(Boolean);
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    if (!remote) return { ref: head, behind: 0 };
    const def = await git(root, 'symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`).catch(() => '');
    upstream = def || `${remote}/main`;
  }
  const remote = upstream.split('/')[0];
  if (!(await fetchQuietly(root, remote, reuseMs))) return { ref: head, behind: 0 };
  const tip = await git(root, 'rev-parse', '--verify', '--quiet', `${upstream}^{commit}`).catch(() => '');
  if (!tip || tip === head) return { ref: head, behind: 0 };
  // Only move forward: the folder's commit must be part of the remote's history.
  const behindOnly = await git(root, 'merge-base', '--is-ancestor', head, tip).then(
    () => true,
    () => false,
  );
  if (!behindOnly) return { ref: head, behind: 0 };
  const behind = Number(await git(root, 'rev-list', '--count', `${head}..${tip}`).catch(() => '0')) || 0;
  return { ref: tip, behind };
}

export async function removeWorktree(root: string, dir: string, branch?: string) {
  // Never delete anything outside Forkspace's own worktrees folder, whatever a branch record says.
  const rel = path.relative(path.join(HOME, 'worktrees'), path.resolve(dir));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
  try {
    await git(root, 'worktree', 'remove', '--force', dir);
  } catch {
    fs.rmSync(dir, { recursive: true, force: true });
    await git(root, 'worktree', 'prune').catch(() => {});
  }
  if (branch) await git(root, 'branch', '-D', branch).catch(() => {});
}

async function hasIdentity(dir: string) {
  const get = (k: string) => git(dir, 'config', '--get', k).catch(() => '');
  return !!((await get('user.name')) && (await get('user.email')));
}

/**
 * Where a step's own changes really begin. `startHead` is the commit the folder was on when the
 * step started; `head` is the commit its changes sit on now. If those differ, something moved the
 * folder during the step (the agent ran `git checkout origin/main`, a pull, a rebase): comparing
 * with the old start would count everyone else's work on main as this step's. So start from the
 * first commit the step made itself (one no remote has), or, if it made none, from where it
 * moved to. Your own pushed copy of this branch doesn't count as "someone else's": pushing a
 * step for a PR mustn't make its work disappear from the list.
 */
export async function stepBase(dir: string, base: string, startHead: string, head: string): Promise<string> {
  if (!head || head === startHead) return base;
  try {
    const branch = await git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').catch(() => 'HEAD');
    // Patterns match remote names without "refs/remotes/", e.g. "origin/my-branch".
    const mine = [`--exclude=*/${branch}`, '--exclude=*/HEAD'];
    const own = (await git(dir, 'rev-list', '--reverse', '--topo-order', head, '--not', startHead, ...mine, '--remotes')).split('\n').filter(Boolean);
    if (!own.length) return head;
    return await git(dir, 'rev-parse', `${own[0]}^`).catch(() => head);
  } catch {
    return base;
  }
}

/** The commit the folder was on when a step started: the start itself, or a snapshot's parent. */
export async function startHeadOf(dir: string, base: string, snapshotMode: boolean) {
  return snapshotMode ? git(dir, 'rev-parse', `${base}^`).catch(() => base) : base;
}

export async function diffStat(dir: string, from: string, to: string) {
  const out = await git(dir, 'diff', '--shortstat', from, to);
  const num = (re: RegExp) => Number(out.match(re)?.[1] ?? 0);
  return { files: num(/(\d+) files? changed/), insertions: num(/(\d+) insertions?/), deletions: num(/(\d+) deletions?/) };
}

/** A patch between two commits to lay somewhere else: every byte as git wrote it. (git() trims its
 * output, which breaks a patch that ends in an empty line or a binary file.) */
async function patchBetween(dir: string, from: string, to: string): Promise<Buffer> {
  const args = ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', '--binary', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', from, to];
  return (await run('git', args, { cwd: dir, env: GIT_ENV, encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 })).stdout;
}

/**
 * Lay what changed between two commits (of `src`) on the files in `dir`. 'clash': it's in, and where it
 * touched lines that had changed there, git left conflict markers (only with `mark`, and only in a copy
 * of Forkspace's own: the index is reset after). Throws when it doesn't go in; nothing is changed then.
 */
export async function layPatch(dir: string, src: string, from: string, to: string, mark = false): Promise<'ok' | 'clash'> {
  const patch = await patchBetween(src, from, to);
  if (!patch.length) return 'ok';
  const os = await import('node:os');
  const file = path.join(os.tmpdir(), `forkspace-patch-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.patch`);
  fs.writeFileSync(file, patch);
  try {
    try {
      await git(dir, 'apply', '--whitespace=nowarn', file);
      return 'ok';
    } catch (e) {
      if (!mark) throw e;
    }
    // git marks clashes only in files whose index matches the folder, so what's there goes in it first.
    await git(dir, 'add', '-A');
    try {
      const why = await git(dir, 'apply', '--3way', '--whitespace=nowarn', file).then(() => null, (e) => e);
      if (!why) return 'ok';
      if (await git(dir, 'diff', '--name-only', '--diff-filter=U')) return 'clash';
      throw why;
    } finally {
      await git(dir, 'reset', '-q').catch(() => {});
    }
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export async function diff(dir: string, from: string, to: string) {
  return git(dir, 'diff', '--no-color', from, to);
}

/** The files that differ between two commits. */
export async function changedFiles(dir: string, from: string, to: string): Promise<string[]> {
  return (await git(dir, '-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', from, to).catch(() => '')).split('\n').filter(Boolean);
}

/** A diff between two commits, only for these files (paths taken literally, in batches so any number fits). */
export async function diffOf(dir: string, from: string, to: string, files: string[]): Promise<string> {
  const out: string[] = [];
  for (let i = 0; i < files.length; i += 400) out.push(await git(dir, '--literal-pathspecs', 'diff', '--no-color', from, to, '--', ...files.slice(i, i + 400)));
  return out.filter(Boolean).join('\n');
}

/**
 * Changes in a folder since `base`, as it is right now: edited, deleted and brand-new files
 * (new files git doesn't know yet included). Nothing is staged or committed.
 */
export async function liveDiff(dir: string, base: string): Promise<string> {
  const tracked = await git(dir, 'diff', '--no-color', base).catch(() => '');
  const untracked = (await git(dir, '-c', 'core.quotepath=off', 'ls-files', '-o', '--exclude-standard').catch(() => '')).split('\n').filter(Boolean).slice(0, 60);
  const parts = [tracked];
  for (const f of untracked) {
    try {
      if (fs.statSync(path.join(dir, f)).size > 400_000) {
        parts.push(`diff --git a/${f} b/${f}\nnew file mode 100644\n--- /dev/null\n+++ b/${f}\n@@ new file, too big to show @@`);
        continue;
      }
      await run('git', ['diff', '--no-color', '--no-index', '--', '/dev/null', f], { cwd: dir, env: GIT_ENV, maxBuffer: 8 * 1024 * 1024 });
    } catch (e: any) {
      // git diff --no-index exits 1 when the files differ, which is always here.
      if (e?.stdout) parts.push(String(e.stdout).trim());
    }
  }
  return parts.filter(Boolean).join('\n');
}

/** Counts for liveDiff: files, lines added and removed. */
export async function liveStat(dir: string, base: string) {
  const out = await git(dir, 'diff', '--shortstat', base).catch(() => '');
  const num = (re: RegExp) => Number(out.match(re)?.[1] ?? 0);
  const stat = { files: num(/(\d+) files? changed/), insertions: num(/(\d+) insertions?/), deletions: num(/(\d+) deletions?/) };
  const untracked = (await git(dir, '-c', 'core.quotepath=off', 'ls-files', '-o', '--exclude-standard').catch(() => '')).split('\n').filter(Boolean);
  for (const f of untracked.slice(0, 200)) {
    stat.files++;
    try {
      const st = fs.statSync(path.join(dir, f));
      if (st.size < 400_000) stat.insertions += fs.readFileSync(path.join(dir, f), 'utf8').split('\n').length;
    } catch {}
  }
  return stat;
}

/** File contents at a commit, as raw bytes (null when the file did not exist there). */
export async function showFile(cwd: string, ref: string, repoPath: string, maxBuffer: number): Promise<Buffer | null> {
  try {
    const { stdout } = await run('git', ['show', `${ref}:${repoPath}`], { cwd, env: GIT_ENV, encoding: 'buffer', maxBuffer });
    return stdout;
  } catch {
    return null;
  }
}

/**
 * A commit of the folder exactly as it is right now (uncommitted and new files included,
 * ignored files skipped) without touching the user's index, branch or working tree.
 */
export async function snapshot(root: string): Promise<string> {
  const os = await import('node:os');
  const tmpIndex = path.join(os.tmpdir(), `forkspace-index-${process.pid}-${Date.now()}`);
  const env = { ...GIT_ENV, GIT_INDEX_FILE: tmpIndex, ...((await hasIdentity(root)) ? {} : FALLBACK_IDENTITY) };
  const g = async (...args: string[]) => (await run('git', args, { cwd: root, env, maxBuffer: 64 * 1024 * 1024 })).stdout.trim();
  try {
    await g('read-tree', 'HEAD');
    await g('add', '-A');
    const tree = await g('write-tree');
    return await g('commit-tree', tree, '-p', 'HEAD', '-m', SNAP_SUBJECT);
  } finally {
    fs.rmSync(tmpIndex, { force: true });
  }
}

/** A hidden snapshot of this tree, on the commit the folder is on (or another one). */
export async function snapshotOf(root: string, tree: string, on = 'HEAD'): Promise<string> {
  const env = { ...GIT_ENV, ...((await hasIdentity(root)) ? {} : FALLBACK_IDENTITY) };
  return (await run('git', ['commit-tree', tree, '-p', on, '-m', SNAP_SUBJECT], { cwd: root, env })).stdout.trim();
}

/** The tree a commit (or tree) holds. */
export const treeOf = (dir: string, ref: string) => git(dir, 'rev-parse', `${ref}^{tree}`);

/** A loose commit holding a tree, on no branch: lets trees be merged by gits that only merge commits. */
async function asCommit(dir: string, ref: string): Promise<string> {
  if ((await git(dir, 'cat-file', '-t', ref)) === 'commit') return ref;
  const { stdout } = await run('git', ['commit-tree', ref, '-m', 'forkspace: compare'], { cwd: dir, env: { ...GIT_ENV, ...FALLBACK_IDENTITY } });
  return stdout.trim();
}

/**
 * `ours` with the changes from `base` to `theirs` laid on top, as a tree. Nothing in the folder,
 * index or branches is touched. Where both changed the same lines, `theirs` wins. Null when this
 * git can't do it (older than 2.40).
 */
export async function mergeTrees(dir: string, base: string, ours: string, theirs: string): Promise<string | null> {
  const [b, o, t] = await Promise.all([asCommit(dir, base), asCommit(dir, ours), asCommit(dir, theirs)]);
  const first = (s: unknown) => String(s ?? '').split('\n')[0].trim();
  try {
    const { stdout } = await run('git', ['merge-tree', '--write-tree', '-X', 'theirs', `--merge-base=${b}`, o, t], { cwd: dir, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 });
    return first(stdout);
  } catch (e: any) {
    // Exit 1 is a clash it couldn't settle by itself (one side deleted a file): the tree is still written.
    const tree = first(e?.stdout);
    return e?.code === 1 && /^[0-9a-f]{40,64}$/.test(tree) ? tree : null;
  }
}

/** `to`'s tree, with these files put back to how they are in `from`. */
export async function treeWithout(dir: string, from: string, to: string, files: string[]): Promise<string> {
  if (!files.length) return treeOf(dir, to);
  const os = await import('node:os');
  const tmpIndex = path.join(os.tmpdir(), `forkspace-index-${process.pid}-${Date.now()}-w`);
  const env = { ...GIT_ENV, GIT_INDEX_FILE: tmpIndex };
  const g = async (...args: string[]) => (await run('git', args, { cwd: dir, env, maxBuffer: 64 * 1024 * 1024 })).stdout;
  try {
    await g('read-tree', to);
    for (const f of files) {
      const was = (await g('--literal-pathspecs', 'ls-tree', '--full-tree', from, '--', f)).match(/^(\d+) \w+ ([0-9a-f]+)\t/);
      if (was) await g('update-index', '--add', '--cacheinfo', `${was[1]},${was[2]},${f}`);
      else await g('update-index', '--force-remove', '--', f);
    }
    return (await g('write-tree')).trim();
  } finally {
    fs.rmSync(tmpIndex, { force: true });
  }
}
