import { useEffect, useMemo, useState } from 'react';
import type { CanvasNode, ToolsInfo, TurnNode, UpdateInfo } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { Switch, timeAgo, useTick } from './ui.tsx';
import { openStep } from './saved.ts';
import { onUpdateInfo, request, send, snapshotNodes, toast, useStore } from './store.ts';
import { isTurn } from './tree.ts';

let shared: UpdateInfo | null = null;
/** Latest update info, for code outside React (bug reports). */
export const currentUpdate = () => shared;
const subs = new Set<(i: UpdateInfo) => void>();
const publish = (i: UpdateInfo) => {
  shared = i;
  subs.forEach((s) => s(i));
};

// Pushed by the server whenever its regular check finds something new.
onUpdateInfo((i) => publish(i));
let lastForced = 0;
// Coming back to the app: ask for a fresh check (at most once every 2 minutes).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || Date.now() - lastForced < 120_000) return;
  lastForced = Date.now();
  request<UpdateInfo>({ type: 'updateInfo', force: true }).then(publish, () => {});
});

/** Update status: checked on load, pushed by the server when a release appears, re-checked on return. */
export function useUpdate() {
  const { connected } = useStore();
  const [info, setInfo] = useState<UpdateInfo | null>(shared);
  useEffect(() => {
    subs.add(setInfo);
    return () => void subs.delete(setInfo);
  }, []);
  useEffect(() => {
    if (!connected) return;
    const check = () => request<UpdateInfo>({ type: 'updateInfo' }).then(publish, () => {});
    check();
    const id = setInterval(check, 10 * 60_000);
    return () => clearInterval(id);
  }, [connected]);
  return info;
}

const isBusy = (n: CanvasNode | undefined): n is TurnNode => isTurn(n) && (n.status === 'running' || n.status === 'waiting');

/** Agents still working, one line each (by their first step), with the steps to stop. */
function useWorking() {
  const { nodes, boards } = useStore();
  return useMemo(() => {
    const out = new Map<string, { root: string; title: string; project: string; steps: string[] }>();
    for (const n of Object.values(nodes)) {
      if (!isBusy(n)) continue;
      let r: TurnNode = n;
      for (let i = 0; i < 500 && r.parentId && isTurn(nodes[r.parentId]); i++) r = nodes[r.parentId] as TurnNode;
      const b = boards.find((x) => x.id === r.boardId);
      const row: { root: string; title: string; project: string; steps: string[] } = out.get(r.id) ?? { root: r.id, title: r.title || r.prompt.slice(0, 60) || 'An agent', project: b?.home ? 'Home' : (b?.name ?? ''), steps: [] };
      row.steps.push(n.id);
      out.set(r.id, row);
    }
    return [...out.values()];
  }, [nodes, boards]);
}

/** Stop these steps, then wait (up to 20 s) until they have. One started since is left to the update's own check. */
async function stopAll(steps: string[]) {
  for (const id of steps) send({ type: 'stop', nodeId: id });
  for (let i = 0; i < 40; i++) {
    const all = snapshotNodes() as Record<string, CanvasNode>;
    if (!steps.some((id) => all[id] && isBusy(all[id]))) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Some agents haven’t stopped yet. Try again in a moment.');
}

export function UpdateSection() {
  const info = useUpdate();
  const { update } = useStore();
  const working = useWorking();
  const [checking, setChecking] = useState(false);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState('');
  const [slow, setSlow] = useState(false);
  // No word from the server for a while: say so, with a way out, instead of a silent gray button.
  useEffect(() => {
    if (!running) return setSlow(false);
    const id = setTimeout(() => setSlow(true), 90_000);
    return () => clearTimeout(id);
  }, [running, update?.stage]);
  // Opening Settings always asks GitHub fresh.
  useEffect(() => {
    request<UpdateInfo>({ type: 'updateInfo', force: true }).then(publish, () => {});
  }, []);

  const check = async () => {
    setChecking(true);
    try {
      publish(await request<UpdateInfo>({ type: 'updateInfo', force: true }));
    } catch (e: any) {
      toast(e.message, 'error');
    }
    setChecking(false);
  };

  const apply = async (setAside = false, stopFirst = false) => {
    setRunning(true);
    setFailed('');
    try {
      if (stopFirst) await stopAll(working.flatMap((w) => w.steps));
      const r = await request<{ restarted: boolean }>({ type: 'applyUpdate', setAside });
      if (!r.restarted) {
        setRunning(false);
        check();
      }
      // When it restarts, the page reloads by itself once the new version is up.
    } catch (e: any) {
      // The server restarts before it can answer: that's the update working, not an error.
      if (/Disconnected/.test(e.message)) return;
      toast(e.message, 'error');
      setFailed(e.message);
      setRunning(false);
    }
  };

  const latest = info?.releases[0];
  const blocked = !!info?.conflicts.length;
  const ready = !!info && info.channel !== 'none' && !info.error && (!!latest || info.restartPending);
  const label = latest ? `Update to ${latest.version}` : 'Restart to finish';

  return (
    <section className="card-section">
      <h3>
        <Icon name="refresh" size={16} /> Updates
      </h3>
      <div className="setting-row">
        <div className="setting-text">
          <b>
            Version {info?.version ?? '…'}
            {info?.commit && <span className="faint mono small"> · {info.commit}</span>}
          </b>
          <span>
            {!info
              ? 'Checking for updates…'
              : info.channel === 'none'
                ? 'Installed without git. Update with your package manager.'
                : info.error
                  ? info.error
                  : latest
                    ? `Version ${latest.version} is available.`
                    : info.restartPending
                      ? 'A newer version is downloaded. Restart to use it.'
                      : 'You have the latest version.'}
          </span>
        </div>
        {info && info.channel !== 'none' && !ready && (
          <button className="btn sm" onClick={check} disabled={checking}>
            {checking ? <span className="spinner" /> : <Icon name="refresh" size={13} />} Check
          </button>
        )}
      </div>

      {info && info.releases.length > 0 && (
        <div className="releases">
          {info.releases.slice(0, 4).map((r) => (
            <div className="release" key={r.version}>
              <div className="release-head">
                <b>{r.version}</b>
                <span className="faint small">{r.when}</span>
              </div>
              {r.notes.length > 0 && (
                <ul>
                  {r.notes.map((n, i) => (
                    <li key={i}>{inline(n)}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}

      {ready && (
        <>
          {blocked && (
            <div className="error-box">
              You edited {info!.conflicts.join(', ')} in the Forkspace folder, and this update changes {info!.conflicts.length === 1 ? 'it' : 'them'} too.
              Set your edits aside to update. They stay safe in <code>git stash</code>.
            </div>
          )}
          {working.length > 0 && !running && (
            <div className="update-busy">
              <span>
                {working.length === 1 ? 'An agent is' : `${working.length} agents are`} still working. Forkspace updates once {working.length === 1 ? 'it stops' : 'they stop'}.
              </span>
              <ul>
                {working.map((w) => (
                  <li key={w.root}>
                    <button className="linkish" onClick={() => openStep(w.root)} title="Open its tab">
                      <span className="tx-spin" /> <b className="ellipsis">{w.title}</b>
                      {w.project && <span className="faint"> · {w.project}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button className="btn primary update-btn" onClick={() => apply(blocked, working.length > 0)} disabled={running}>
            {running ? (
              <>
                <span className="spinner light" /> {update?.stage ?? 'Starting the update…'}
              </>
            ) : working.length ? (
              `Stop ${working.length === 1 ? 'it' : `all ${working.length}`} and ${blocked ? 'set aside my edits and ' : ''}${label.toLowerCase()}`
            ) : blocked ? (
              `Set aside my edits and ${label.toLowerCase()}`
            ) : (
              label
            )}
          </button>
          {failed && <div className="error-box">The update stopped: {failed}</div>}
          {slow && running && (
            <div className="error-box">
              No progress for over a minute{update?.stage ? ` (last step: ${update.stage})` : ''}. The steps are in <code>~/.forkspace/server.log</code>.{' '}
              <button className="linkish" onClick={() => (setRunning(false), check())}>
                Stop waiting
              </button>
            </div>
          )}
          <span className="faint small">Takes about a minute. Your boards, branches and concepts stay as they are.</span>
        </>
      )}
    </section>
  );
}

/** Update git and gh through Homebrew. The answer says what happened, as a toast too. */
async function runToolUpdate(): Promise<ToolsInfo | undefined> {
  try {
    const t = await request<ToolsInfo>({ type: 'updateTools' });
    const bad = t.tools.find((x) => !x.brew && x.why);
    if (t.last) toast(t.last.ok && bad ? `${t.last.note} ${bad.name}: ${bad.why}` : t.last.note, t.last.ok ? 'info' : 'error');
    return t;
  } catch (e: any) {
    toast(e.message, 'error');
  }
}

/** git and gh, the tools agents use: what's here, a button to update them, and the daily update. */
export function ToolsSection() {
  const [t, setT] = useState<ToolsInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [running, setRunning] = useState(false);
  useTick();
  useEffect(() => {
    request<ToolsInfo>({ type: 'toolsInfo' }).then(setT, () => {});
  }, []);
  const check = async () => {
    setChecking(true);
    await request<ToolsInfo>({ type: 'toolsInfo', fresh: true }).then(setT, (e: any) => toast(e.message, 'error'));
    setChecking(false);
  };
  const update = async () => {
    setRunning(true);
    const r = await runToolUpdate();
    if (r) setT(r);
    setRunning(false);
  };
  if (!t) return null;
  const due = t.tools.filter((x) => x.latest);

  return (
    <section className="card-section">
      <h3>
        <Icon name="terminal" size={16} /> Developer tools
      </h3>
      {!t.supported ? (
        <div className="setting-row">
          <div className="setting-text">
            <span>This is your cloud server. It gets the newest git and gh each time you update it from Settings → Cloud on your Mac.</span>
          </div>
        </div>
      ) : (
        <>
          {t.tools.map((x) => (
            <div className="setting-row" key={x.name}>
              <div className="setting-text">
                <b>
                  {x.name} {x.version ?? ''}
                </b>
                <span>
                  {x.latest ? `Version ${x.latest} is available.` : x.brew ? 'Up to date.' : x.why}
                  {!x.brew && x.command && (
                    <>
                      {' '}
                      Run <code>{x.command}</code>
                    </>
                  )}
                </span>
              </div>
            </div>
          ))}
          <div className="setting-row">
            <div className="setting-text">
              <b>Update them by themselves</b>
              <span>
                Once a day, through Homebrew, while no agent is working.
                {t.last && ` Last: ${t.last.note} (${timeAgo(t.last.at)}${t.last.auto ? ', by itself' : ''}).`}
              </span>
            </div>
            <Switch on={t.auto} disabled={!t.brew} onChange={(on) => request<ToolsInfo>({ type: 'toolsAuto', on }).then(setT, (e: any) => toast(e.message, 'error'))} />
          </div>
          {due.length > 0 ? (
            <button className="btn primary update-btn" onClick={update} disabled={running}>
              {running ? (
                <>
                  <span className="spinner light" /> Updating through Homebrew…
                </>
              ) : (
                `Update ${due.map((x) => x.name).join(' and ')}`
              )}
            </button>
          ) : (
            t.brew && (
              <button className="btn sm" onClick={check} disabled={checking}>
                {checking ? <span className="spinner" /> : <Icon name="refresh" size={13} />} Check
              </button>
            )
          )}
        </>
      )}
    </section>
  );
}

/** Beside a chat's "gh is too old" line: update git and gh right there. */
export function ToolsFix() {
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  return (
    <button
      className="linkish tools-fix"
      disabled={state !== 'idle'}
      onClick={async () => {
        setState('running');
        const t = await runToolUpdate();
        setState(t?.last?.ok ? 'done' : 'idle');
      }}
    >
      {state === 'running' ? 'Updating…' : state === 'done' ? 'Done' : 'Update now'}
    </button>
  );
}

/** Sidebar nudge when an update is waiting. */
export function UpdatePill({ onOpen }: { onOpen: () => void }) {
  const info = useUpdate();
  if (!info || info.channel === 'none' || (!info.releases.length && !info.restartPending)) return null;
  return (
    <button className="side-link update-pill" onClick={onOpen}>
      <span className="update-dot" /> {info.releases.length ? `Update to ${info.releases[0].version}` : 'Restart to update'}
    </button>
  );
}

/** Release notes are one line each: show **bold** and `code` as such, not as raw markers. */
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <b key={i}>{part.slice(2, -2)}</b>
    ) : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : (
      part
    ),
  );
}
