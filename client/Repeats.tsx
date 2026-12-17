import { useState } from 'react';
import { dayTime, nextRun, standing, whenText } from '../shared/repeat.ts';
import type { Attachment, CanvasNode, Repeat, RepeatPatch, RepeatWhen, TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { fileSize } from './Shots.tsx';
import { taskName } from './status.ts';
import { request, toast, useStore } from './store.ts';
import { ask, Segmented, Sheet, Switch, useTick } from './ui.tsx';
import { tipFrom } from './Workspace.tsx';
import './repeats.css';

// Repeating tasks: set one up from a chat (or from the list), see them all, and the quiet line in a
// chat that has one. The server runs them; nothing here has to be open.

/** Open the setup sheet: for a chat, for an existing one (id), or empty. */
export type RepeatAsk = { id?: string; rootId?: string; branchId?: string; boardId?: string; prompt?: string; attachments?: Attachment[] };
export const setUpRepeat = (ask: RepeatAsk) => dispatchEvent(new CustomEvent('forkspace:repeat', { detail: ask }));
export const openRepeats = () => dispatchEvent(new Event('forkspace:repeats'));

/** Repeat a chat's work: starts from the last thing you asked there. */
export function repeatThread(nodes: Record<string, CanvasNode>, rootId: string) {
  let t: TurnNode | undefined = tipFrom(nodes, rootId);
  const tip = t;
  while (t?.repeat && t.parentId) t = nodes[t.parentId] as TurnNode | undefined;
  setUpRepeat({ rootId, branchId: tip?.branchId, prompt: (t ?? tip)?.prompt, attachments: (t ?? tip)?.attachments });
}

const fail = (e: any) => toast(String(e?.message ?? e), 'error');
const change = (repeat: RepeatPatch) => request<Repeat>({ type: 'saveRepeat', repeat }).catch(fail);
const runNow = (r: Repeat) => request({ type: 'runRepeat', id: r.id }).then(() => toast('Running'), fail);
const remove = async (r: Repeat) => {
  if (await ask({ title: 'Delete this repeating task?', body: 'It stops running. Its chat stays.', ok: 'Delete', danger: true })) await request({ type: 'deleteRepeat', id: r.id }).then(() => toast('Deleted'), fail);
};

const GAPS = [15, 30, 60, 120, 180, 240, 360, 480, 720, 1440];
const DAYS = [1, 2, 3, 4, 5, 6, 0];
const LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ASKS = new Set(['default', 'acceptEdits', 'auto', 'plan']);

export function RepeatSheet({ ask: a, onClose }: { ask: RepeatAsk; onClose: () => void }) {
  const { repeats, boards, nodes } = useStore();
  const old = a.id ? repeats.find((r) => r.id === a.id) : undefined;
  const rootId = old?.rootId ?? a.rootId;
  const root = rootId ? (nodes[rootId] as TurnNode | undefined) : undefined;
  const [boardId, setBoardId] = useState(old?.boardId ?? root?.boardId ?? a.boardId ?? boards.find((b) => !b.home)?.id ?? boards[0]?.id ?? '');
  const board = boards.find((b) => b.id === boardId);
  const [prompt, setPrompt] = useState(old?.prompt ?? a.prompt ?? '');
  const [files, setFiles] = useState<Attachment[]>(old?.attachments ?? a.attachments ?? []);
  const [kind, setKind] = useState<RepeatWhen['kind']>(old?.when.kind ?? 'daily');
  const [at, setAt] = useState(old?.when.kind === 'daily' ? old.when.at : '09:00');
  const [days, setDays] = useState<number[]>(old?.when.kind === 'daily' ? old.when.days : [0, 1, 2, 3, 4, 5, 6]);
  const [minutes, setMinutes] = useState(old?.when.kind === 'every' ? old.when.minutes : 60);
  // Asked every time: nothing is picked for you.
  const [notify, setNotify] = useState<'yes' | 'no' | ''>(old ? (old.notify ? 'yes' : 'no') : '');
  const [remember, setRemember] = useState(!old?.fresh);
  const [busy, setBusy] = useState(false);
  const when: RepeatWhen = kind === 'daily' ? { kind, at, days: [...days].sort() } : { kind, minutes };
  const timed = kind === 'every' || (/^\d\d:\d\d$/.test(at) && days.length > 0);
  const missing = !prompt.trim() ? 'Say what it should do' : !timed ? 'Pick a time and a day' : !notify ? 'Pick whether it tells you' : '';
  const save = async () => {
    if (missing || busy) return;
    setBusy(true);
    try {
      const r = await request<Repeat>({
        type: 'saveRepeat',
        repeat: { ...(old ? { id: old.id } : rootId ? { rootId, branchId: a.branchId } : { boardId }), prompt, attachments: files, when, notify: notify === 'yes', fresh: !remember },
      });
      toast(r.on ? `${whenText(r.when)}. ${standing(r)}.` : 'Saved. It is off.');
      onClose();
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  return (
    <Sheet title={old ? 'Repeating task' : 'Repeat on a schedule'} onClose={onClose} className="rep-sheet">
      <div className="form">
        <label className="field">
          <span className="field-label">What to do each time</span>
          <textarea className="rep-text" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Check the error log and tell me what's new" autoFocus={!prompt} />
        </label>
        {files.length > 0 && (
          <div className="composer-atts">
            {files.map((f) => (
              <span key={f.id} className="catt" title={`${f.name}. Each run gets this file`}>
                <Icon name="file" size={14} />
                <span className="catt-text">
                  <span className="ellipsis">{f.name}</span>
                  <em>{fileSize(f.size)}</em>
                </span>
                <button type="button" onClick={() => setFiles(files.filter((x) => x.id !== f.id))} aria-label={`Remove ${f.name}`} title="Remove">
                  <Icon name="x" size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        {root ? (
          <div className="rep-where ellipsis">
            Runs in the chat <b>{taskName(root)}</b>
          </div>
        ) : (
          !old && (
            <label className="field">
              <span className="field-label">Project</span>
              <select value={boardId} onChange={(e) => setBoardId(e.target.value)}>
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <span className="field-hint">The first run starts a chat there. Later runs go on in it.</span>
            </label>
          )
        )}
        <div className="field">
          <span className="field-label">When</span>
          <div className="rep-when">
            <Segmented value={kind} options={[{ value: 'daily', label: 'At a time' }, { value: 'every', label: 'Every so often' }]} onChange={setKind} />
            {kind === 'daily' ? (
              <input type="time" className="rep-time" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Time" />
            ) : (
              <select className="rep-gap" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Gap">
                {[...new Set([...GAPS, minutes])].sort((x, y) => x - y).map((m) => (
                  <option key={m} value={m}>
                    {whenText({ kind: 'every', minutes: m })}
                  </option>
                ))}
              </select>
            )}
          </div>
          {kind === 'daily' && (
            <div className="rep-days" role="group" aria-label="Days">
              {DAYS.map((d) => (
                <button key={d} type="button" className={days.includes(d) ? 'on' : ''} aria-pressed={days.includes(d)} aria-label={NAME[d]} title={NAME[d]} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>
                  {LETTER[d]}
                </button>
              ))}
            </div>
          )}
          {timed && <span className="field-hint">First run {dayTime(old?.on && old.nextAt && JSON.stringify(old.when) === JSON.stringify(when) ? old.nextAt : nextRun(when))}</span>}
        </div>
        <div className="field">
          <span className="field-label">When a run finishes</span>
          <div>
            <Segmented<string> value={notify} options={[{ value: 'yes', label: 'Notify me' }, { value: 'no', label: "Don't notify me" }]} onChange={(v) => setNotify(v as 'yes' | 'no')} />
          </div>
          <span className="field-hint">You always hear about it when a run needs you or fails.</span>
        </div>
        <div className="rep-row">
          <div>
            <div className="field-label">Remember this chat</div>
            <div className="field-hint">Off: each run starts clean, which costs less when runs are frequent.</div>
          </div>
          <Switch on={remember} onChange={setRemember} />
        </div>
        <p className="rep-note">
          It runs with every window closed, as long as Forkspace is running and this Mac is awake. If a time is missed, it runs once when it's back.
          {board && ASKS.has(board.permissionMode) && ` ${board.name} can ask before some actions: a run that needs a yes waits for you.`}
        </p>
        <div className="ask-actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!!missing || busy} title={missing || undefined} onClick={save}>
            Save
          </button>
        </div>
      </div>
    </Sheet>
  );
}

export function RepeatList({ onClose, onOpen }: { onClose: () => void; onOpen: (n: TurnNode) => void }) {
  useTick(10_000);
  const { repeats, boards, nodes } = useStore();
  return (
    <Sheet title="Repeats" onClose={onClose} wide className="rep-sheet">
      {repeats.length === 0 && <p className="rep-empty">Something you want done every morning, or every hour? Set it up once and Forkspace does it by itself, with no window open.</p>}
      <div className="rep-list">
        {repeats.map((r) => {
          const root = r.rootId ? (nodes[r.rootId] as TurnNode | undefined) : undefined;
          return (
            <div key={r.id} className={`rep-item ${r.on ? '' : 'off'}`}>
              <div className="rep-main">
                <button className="rep-name ellipsis" onClick={() => setUpRepeat({ id: r.id })} title={r.prompt}>
                  {r.prompt}
                </button>
                <div className="rep-sub">
                  {whenText(r.when)} · <span className={r.offWhy ? 'bad' : ''}>{standing(r)}</span>
                  {r.on && r.last?.how === 'failed' && <span className="bad"> · Last run failed</span>}
                </div>
                <div className="rep-sub">
                  {boards.find((b) => b.id === r.boardId)?.name} · {r.notify ? 'Notifies you' : 'Quiet'}
                </div>
                <div className="rep-acts">
                  {root && <button onClick={() => (onClose(), onOpen(root))}>Open chat</button>}
                  <button onClick={() => runNow(r)}>Run now</button>
                  <button onClick={() => setUpRepeat({ id: r.id })}>Edit</button>
                  <button onClick={() => remove(r)}>Delete</button>
                </div>
              </div>
              <Switch on={r.on} onChange={(on) => change({ id: r.id, on })} />
            </div>
          );
        })}
      </div>
      <button className="btn" onClick={() => setUpRepeat({})}>
        <Icon name="plus" size={14} /> New repeating task
      </button>
    </Sheet>
  );
}

/** In a chat that has one: when it runs next, above the message box. */
export function RepeatLine({ rootId }: { rootId: string }) {
  useTick(10_000);
  const mine = useStore().repeats.filter((r) => r.rootId === rootId && (r.on || r.offWhy));
  if (!mine.length) return null;
  const r = mine[0];
  return (
    <div className="rep-line">
      <Icon name="clock" size={12} />
      <span className="ellipsis" title={r.prompt}>
        {whenText(r.when)} · {standing(r)}
      </span>
      {r.on && r.last?.how !== 'running' && <button onClick={() => runNow(r)}>Run now</button>}
      <button onClick={() => setUpRepeat({ id: r.id })}>Edit</button>
      {mine.length > 1 && <button onClick={openRepeats}>{mine.length - 1} more</button>}
    </div>
  );
}
