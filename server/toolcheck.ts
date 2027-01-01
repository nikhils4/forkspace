import { execFile } from 'node:child_process';

// What an agent's machine really has, checked rather than guessed: gh (its version and sign-in),
// Docker, and root. Agents that aren't told assume, and on a cloud server they used to assume wrong
// ("once Docker is set up here"). Checked when a chat starts and kept a few minutes.

/** The oldest gh Forkspace's pull request work fully supports: 2.99 added `gh pr edit --attach`,
 *  which puts screenshots of a UI change on its pull request. */
export const MIN_GH_VERSION = '2.99.0';

export interface Tools {
  /** Missing when gh isn't installed. */
  gh?: { version: string; signedIn: boolean; account?: string; /** GitHub didn't accept the saved login when checked. */ refused?: boolean };
  /** cli: the docker command is there. daemon: it reaches a Docker engine. */
  docker: { cli: boolean; daemon: boolean };
  root: boolean;
}

export const inCloud = () => process.env.FORKSPACE_IN_CONTAINER === '1';

export type Ran = { ok: boolean; out: string } | null;
/** null: the command isn't installed. */
const ran = (cmd: string, args: string[]) =>
  new Promise<Ran>((res) =>
    execFile(cmd, args, { timeout: 8000, maxBuffer: 1 << 20 }, (e: any, stdout, stderr) =>
      res(e?.code === 'ENOENT' ? null : { ok: !e, out: `${stdout ?? ''}\n${stderr ?? ''}` }),
    ),
  );

export const ghVersionOf = (out: string) => out.match(/gh version (\d+\.\d+\.\d+)/)?.[1];

/** Is version a older than b? Both like 2.46.0. */
export function olderThan(a: string, b: string) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}

/** gh as its commands answered: version, sign-in and account. A command that gave no answer (it
 *  timed out, GitHub couldn't be reached) keeps what the last check said, so the agent isn't told it changed. */
export function readGh(ver: Ran, token: Ran, status: Ran, last?: Tools['gh']): Tools['gh'] {
  const version = ver?.ok ? ghVersionOf(ver.out) : ver ? last?.version : undefined;
  if (!version) return undefined;
  // A saved login for github.com. `gh auth token` reads it without going to GitHub, so being offline
  // doesn't count as signed out; when it said nothing at all, the last answer stands.
  const signedIn = token?.ok || (!!token && !token.out.trim() && !!last?.signedIn);
  const account = signedIn ? (status?.out.match(/(?:Logged|Failed to log) in to github\.com account (\S+)/)?.[1] ?? last?.account) : undefined;
  // GitHub turned the saved login down: it expired or was revoked, or GitHub couldn't be reached
  // (gh says the same for both).
  const refused = signedIn && !!status && !status.ok && /Failed to log in to github\.com/.test(status.out);
  return { version, signedIn, account, ...(refused ? { refused } : {}) };
}

let lastGh: Tools['gh'];
async function look(): Promise<Tools> {
  const [ver, token, status, docker] = await Promise.all([
    ran('gh', ['--version']),
    ran('gh', ['auth', 'token', '--hostname', 'github.com']),
    ran('gh', ['auth', 'status', '--active', '--hostname', 'github.com']),
    ran('docker', ['version', '--format', '{{.Server.Version}}']),
  ]);
  lastGh = readGh(ver, token, status, lastGh);
  return { gh: lastGh, docker: { cli: !!docker, daemon: !!docker?.ok }, root: process.getuid?.() === 0 };
}

const KEEP = 5 * 60_000;
/** Checks kept a few minutes. Only the first call waits: after that the last answer comes back at
 *  once and a stale one is checked again behind it, except a gh too old, which may have just been
 *  updated, so that wait is for the fresh answer. now: check again and wait for it (after updating them). */
export function keptCheck(check: () => Promise<Tools>, keep = KEEP) {
  let last: Tools | undefined;
  let checking: Promise<Tools> | undefined;
  let at = 0;
  return (now = false): Promise<Tools> => {
    if (now || (!checking && (!last || Date.now() - at > keep))) {
      at = Date.now();
      const c: Promise<Tools> = check()
        .then((t) => (last = t), () => last ?? { docker: { cli: false, daemon: false }, root: false })
        .finally(() => checking === c && (checking = undefined));
      checking = c;
      if (now) return c;
    }
    const tooOld = !!last?.gh && olderThan(last.gh.version, MIN_GH_VERSION);
    return last && !(checking && tooOld) ? Promise.resolve(last) : checking!;
  };
}

/** The tools here (gh, its sign-in, Docker, root). */
export const checkTools = keptCheck(look);

/** Shown in a new chat when gh is too old for what agents do with it. */
export function ghWarning(t: Tools, cloud = inCloud()): string {
  if (!t.gh || !olderThan(t.gh.version, MIN_GH_VERSION)) return '';
  const fix = cloud ? 'Update the server from Settings → Cloud on your Mac, which installs the current gh.' : 'Update it here, or in Settings → Updates.';
  return `gh ${t.gh.version} is older than ${MIN_GH_VERSION}, so agents can't attach screenshots to pull requests (gh pr edit --attach). ${fix}`;
}

/** Told to the agent: on a cloud server, what it has there; anywhere, a gh too old for screenshots. */
export function toolsNote(t: Tools, cloud = inCloud()): string {
  const gh = !t.gh
    ? 'gh: not installed.'
    : `gh ${t.gh.version}: ${
        !t.gh.signedIn
          ? 'not signed in. Ask the person to sign in (gh auth login) instead of working around it'
          : t.gh.refused
            ? `signed in to GitHub${t.gh.account ? ` as ${t.gh.account}` : ''}, but GitHub didn't accept that login when checked: it may have expired, or GitHub couldn't be reached. If gh says it isn't authorized, ask the person to sign in again (gh auth login)`
            : `signed in to GitHub${t.gh.account ? ` as ${t.gh.account}` : ''}. Use it for pull requests, issues and the API`
      }.${
        olderThan(t.gh.version, MIN_GH_VERSION) ? ` It is older than ${MIN_GH_VERSION}, so gh pr edit --attach (screenshots on a pull request) isn't there: put screenshots in the chat and tell the person.` : ''
      }`;
  if (!cloud) return t.gh && olderThan(t.gh.version, MIN_GH_VERSION) ? `\n\n# Tools here\n- ${gh}` : '';
  const docker = t.docker.daemon
    ? 'Docker: works here.'
    : `Docker: ${t.docker.cli ? 'the docker command is here but reaches no Docker engine' : 'not here'}, and it will not be: agents run inside Forkspace's locked-down container, which has no Docker by design. Don't wait for it or plan around it arriving. When a step needs Docker (docker compose, a database in a container), say so, and give the person the command to run where Docker is.`;
  const root = t.root ? 'You are root.' : 'No root and no sudo, by design. Install what you need for yourself: npm or npx, a Python venv (python3 -m venv), or programs in ~/.local/bin, which is on PATH.';
  return `\n\n# Tools on this server
You run on the person's cloud server, inside Forkspace's container. Forkspace checked these when this chat started, so go by this list rather than guessing:
- ${gh}
- ${docker}
- ${root}
- Also here: git, Node and npm, Python 3, make and a C compiler, Chromium (for screenshots), curl.
For anything else, check with command -v before you say it's missing.`;
}
