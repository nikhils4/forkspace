import { useEffect, useState } from 'react';
import { DEFAULT_PROTECTED, EFFORT_LEVELS, type RunScript, type Board, type EffortLevel, type Isolation, type LearnLevel, type ModelChoice, type PermissionMode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { request, send, useStore } from './store.ts';
import { Segmented, Sheet, Switch } from './ui.tsx';
import { TeamMemory } from './Team.tsx';

export const MODES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'default', label: 'Ask me', hint: 'You approve each risky step' },
  { value: 'acceptEdits', label: 'Accept edits', hint: 'File edits run on their own, commands ask' },
  { value: 'auto', label: 'Auto', hint: 'Safe steps run, unsure ones ask' },
  { value: 'plan', label: 'Plan only', hint: 'Reads and plans, changes nothing' },
  { value: 'go', label: 'Go', hint: 'Does the whole job and opens the pull request. Stops only for production' },
  { value: 'bypassPermissions', label: 'Full access', hint: 'Never asks. Throwaway folders only' },
];

export function ModePicker({ value, onChange }: { value: PermissionMode; onChange: (m: PermissionMode) => void }) {
  return (
    <div className="mode-list">
      {MODES.map((m) => (
        <button key={m.value} className={`mode-row ${m.value === value ? 'on' : ''} ${m.value === 'bypassPermissions' ? 'danger' : ''}`} onClick={() => onChange(m.value)}>
          <span className="radio" />
          <span className="mode-text">
            <b>{m.label}</b>
            <span>{m.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// The models your account can use, asked once per page load.
let modelsCache: Promise<ModelChoice[]> | null = null;
export const loadModels = () => (modelsCache ??= request<ModelChoice[]>({ type: 'listModels' }).catch((e) => ((modelsCache = null), Promise.reject(e))));
const family = (m: ModelChoice) => (m.value === 'default' ? 'default' : m.name.split(' ')[0].toLowerCase());

/**
 * Pick the model a board's agents use. The newest of each family (Opus, Sonnet, Haiku, Fable,
 * Mythos…) is shown; older versions fold away under "More versions".
 */
export function ModelPicker({ value, onChange }: { value?: string; onChange: (v: string | undefined) => void }) {
  const [models, setModels] = useState<ModelChoice[] | null>(null);
  const [error, setError] = useState('');
  const current = value || 'default';
  useEffect(() => {
    loadModels().then(setModels, (e: Error) => setError(e.message));
  }, []);
  if (error) return <span className="field-hint">Couldn't load the model list: {error}</span>;
  if (!models) return <div className="mode-list model-list loading">Loading models…</div>;

  const seen = new Set<string>();
  const main: ModelChoice[] = [];
  const more: ModelChoice[] = [];
  for (const m of models) (seen.has(family(m)) ? more : (seen.add(family(m)), main)).push(m);
  // A model set earlier that isn't in the list any more (or was typed by hand) still shows, selected.
  if (!models.some((m) => m.value === current)) main.push({ value: current, name: current, description: 'Set earlier on this board' });

  const row = (m: ModelChoice) => (
    <button key={m.value} className={`mode-row ${m.value === current ? 'on' : ''}`} onClick={() => onChange(m.value === 'default' ? undefined : m.value)}>
      <span className="radio" />
      <span className="mode-text">
        <b>{m.name}</b>
        {m.description && <span>{m.description}</span>}
      </span>
      {m.resolved && m.resolved !== m.value && m.value !== 'default' && <code className="model-id">{m.resolved}</code>}
    </button>
  );
  return (
    <div className="mode-list model-list">
      {main.map(row)}
      {more.length > 0 && (
        <details className="model-more" open={more.some((m) => m.value === current)}>
          <summary>More versions ({more.length})</summary>
          {more.map(row)}
        </details>
      )}
    </div>
  );
}

const EFFORT: Record<EffortLevel | 'default', { label: string; hint: string }> = {
  default: { label: 'Default', hint: 'The model decides how much to think. A good choice for most boards.' },
  low: { label: 'Low', hint: 'Quickest and cheapest. Fine for small, clear tasks.' },
  medium: { label: 'Medium', hint: 'A little more thought, still quick.' },
  high: { label: 'High', hint: 'Thinks things through. Good for most real work.' },
  xhigh: { label: 'Extra high', hint: 'Extra thinking for tricky changes. Slower and uses more.' },
  max: { label: 'Max', hint: 'Thinks the longest. Slowest, and uses the most of your plan.' },
};

/** How hard the board's model thinks. Only the levels the chosen model accepts are offered. */
export function EffortPicker({ model, value, onChange }: { model?: string; value?: EffortLevel; onChange: (v: EffortLevel | undefined) => void }) {
  const [models, setModels] = useState<ModelChoice[] | null>(null);
  useEffect(() => {
    loadModels().then(setModels, () => setModels([]));
  }, []);
  if (!models) return null;
  const m = models.find((x) => x.value === (model || 'default'));
  // A model not in the list (typed by hand): offer every level.
  const levels = m ? (m.efforts ?? []) : EFFORT_LEVELS;
  if (!levels.length) return <span className="field-hint">{m?.name ?? 'This model'} doesn't take an effort level.</span>;
  const current = value ?? 'default';
  const offered = value && !levels.includes(value);
  return (
    <>
      <Segmented<EffortLevel | 'default'>
        value={current}
        onChange={(v) => onChange(v === 'default' ? undefined : v)}
        options={(['default', ...(offered ? [value!] : []), ...levels] as (EffortLevel | 'default')[]).map((v) => ({ value: v, label: EFFORT[v].label }))}
      />
      <span className="field-hint">{offered ? `${EFFORT[value!].label} isn't offered for ${m?.name ?? 'this model'}; it will use the nearest level it has.` : EFFORT[current].hint}</span>
    </>
  );
}

export function NewBoard({ onClose, onCreated }: { onClose: () => void; onCreated: (b: Board) => void }) {
  const { home } = useStore();
  const [name, setName] = useState('');
  const [cwd, setCwd] = useState('');
  const [isolation, setIsolation] = useState<Isolation>('worktree');
  const [mode, setMode] = useState<PermissionMode>('acceptEdits');
  const [browse, setBrowse] = useState<{ dir: string; parent: string; entries: string[] } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const open = (p: string) =>
    request<{ dir: string; parent: string; entries: string[] }>({ type: 'listDir', path: p }).then(
      (r) => {
        setBrowse(r);
        setError('');
      },
      (e) => setError(e.message),
    );

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      onCreated(await request<Board>({ type: 'createBoard', name, cwd, isolation, permissionMode: mode }));
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  return (
    <Sheet title="New board" onClose={onClose}>
      <div className="form">
        <label className="field">
          <span className="field-label">Project folder on your Mac</span>
          <div className="row">
            <input value={cwd} placeholder={`${home || '~'}/code/my-app`} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setCwd(e.target.value)} />
            <button className="btn" onClick={() => open(cwd || home || '~')}>
              <Icon name="folder" size={14} /> Browse
            </button>
          </div>
        </label>
        {browse && (
          <div className="browser">
            <div className="browser-head">
              <button className="icon-btn" onClick={() => open(browse.parent)} aria-label="Up one folder">
                <Icon name="chevronLeft" />
              </button>
              <span className="mono ellipsis">{browse.dir}</span>
              <span className="spacer" />
              <button
                className="btn primary sm"
                onClick={() => {
                  setCwd(browse.dir);
                  setBrowse(null);
                }}
              >
                Use this
              </button>
            </div>
            <div className="browser-list">
              {browse.entries.map((e) => (
                <button key={e} className="browser-item" onClick={() => open(`${browse.dir}/${e}`)}>
                  <Icon name="folder" size={15} /> <span className="ellipsis">{e}</span>
                </button>
              ))}
              {browse.entries.length === 0 && <div className="faint pad">No folders inside</div>}
            </div>
          </div>
        )}
        <label className="field">
          <span className="field-label">Name</span>
          <input value={name} placeholder={cwd.split('/').filter(Boolean).pop() || 'My project'} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span className="field-label">Branches and code</span>
          <div className="choice">
            <button className={isolation === 'worktree' ? 'on' : ''} onClick={() => setIsolation('worktree')}>
              <b>
                <Icon name="branch" size={14} /> Separate copy per branch
              </b>
              <span>Each branch works in its own git worktree with a checkpoint after every step. Recommended.</span>
            </button>
            <button className={isolation === 'none' ? 'on' : ''} onClick={() => setIsolation('none')}>
              <b>
                <Icon name="folder" size={14} /> Same folder
              </b>
              <span>Every agent edits the folder directly. Works without git, but branches share files.</span>
            </button>
          </div>
        </div>
        <div className="field">
          <span className="field-label">Permissions</span>
          <ModePicker value={mode} onChange={setMode} />
        </div>
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!cwd.trim() || busy} onClick={create}>
            {busy ? 'Creating…' : 'Create board'}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** "Name: command" per line. A line without a name is named by its command. */
const parseRuns = (text: string): RunScript[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((l) => {
      const m = /^([^:]{1,40}):\s+(.+)$/.exec(l);
      return m ? { name: m[1].trim(), cmd: m[2].trim() } : { name: l.slice(0, 40), cmd: l };
    });
const runText = (list?: RunScript[]) => (list ?? []).map((r) => (r.name === r.cmd.slice(0, 40) ? r.cmd : `${r.name}: ${r.cmd}`)).join('\n');

export function BoardSettings({ board, onClose }: { board: Board; onClose: () => void }) {
  const { learnOff } = useStore();
  const [name, setName] = useState(board.name);
  const [preview, setPreview] = useState(board.previewUrl ?? '');
  const [checks, setChecks] = useState((board.checks ?? []).join('\n'));
  const [told, setTold] = useState(board.instructions ?? '');
  const [setup, setSetup] = useState((board.setupScripts ?? []).join('\n'));
  const [runs, setRuns] = useState(runText(board.runScripts));
  // A suggestion from the lockfile, for an empty setup. Nothing runs until you save it.
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    if (board.isolation !== 'worktree' || board.setupScripts?.length) return;
    let on = true;
    request<string | null>({ type: 'setupHint', boardId: board.id }).then((h) => on && setHint(h), () => {});
    return () => void (on = false);
  }, [board.id]);
  const [guarded, setGuarded] = useState((board.protectedBranches ?? DEFAULT_PROTECTED).join(', '));
  const update = (patch: Partial<Pick<Board, 'name' | 'permissionMode' | 'protectedBranches' | 'instructions' | 'model' | 'effort' | 'learn' | 'previewUrl' | 'checks' | 'setupScripts' | 'runScripts' | 'autoFix' | 'autoMerge' | 'planFirst' | 'adversary' | 'reviewWhen'>>) => send({ type: 'updateBoard', id: board.id, patch });
  const learn = { on: board.learn?.on !== false, level: board.learn?.level ?? ('growing' as LearnLevel) };

  return (
    <Sheet title="Board settings" onClose={onClose}>
      <div className="form">
        <div className="field">
          <span className="field-label">Model</span>
          <ModelPicker value={board.model} onChange={(m) => update({ model: m })} />
          <span className="field-hint">Used by every new step on this board. Steps already running keep their model.</span>
        </div>
        <div className="field effort-field">
          <span className="field-label">Effort</span>
          <EffortPicker model={board.model} value={board.effort} onChange={(e) => update({ effort: e })} />
        </div>
        <label className="field">
          <span className="field-label">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== board.name && update({ name: name.trim() })} />
        </label>
        <label className="field">
          <span className="field-label">Your instructions for this project</span>
          <textarea
            rows={4}
            value={told}
            maxLength={8000}
            placeholder={'Like:\nRun npm run check before you say it works.\nNever touch the migrations folder.'}
            onChange={(e) => setTold(e.target.value)}
            onBlur={() => told.trim() !== (board.instructions ?? '') && update({ instructions: told })}
          />
          <span className="field-hint">Every agent in this project reads these, after the ones in Settings for all projects. Takes effect from each agent's next step.</span>
        </label>
        <div className="field">
          <span className="field-label">Folder</span>
          <div className="mono readonly">{board.cwd}</div>
          <span className="field-hint">{board.isolation === 'worktree' ? 'Each branch works in its own git worktree.' : 'All agents edit this folder directly.'}</span>
        </div>
        <div className="field">
          <span className="field-label">Permissions</span>
          <ModePicker value={board.permissionMode} onChange={(m) => update({ permissionMode: m })} />
        </div>
        {board.permissionMode === 'go' && (
          <label className="field">
            <span className="field-label">Protected branches</span>
            <input
              value={guarded}
              placeholder={DEFAULT_PROTECTED.join(', ')}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setGuarded(e.target.value)}
              onBlur={() => {
                const list = guarded.split(/[,\s]+/).map((b) => b.trim()).filter(Boolean);
                const same = list.join(',') === DEFAULT_PROTECTED.join(',');
                const next = list.length && !same ? list : undefined;
                if ((next ?? []).join(',') !== (board.protectedBranches ?? []).join(',')) update({ protectedBranches: next ?? [] });
                if (!list.length) setGuarded(DEFAULT_PROTECTED.join(', '));
              }}
            />
            <span className="field-hint">Agents pause before pushing to, merging into or deleting these. Every other branch runs freely. The repo's default branch is always protected. release/* covers every branch starting with release/.</span>
          </label>
        )}
        {board.permissionMode === 'go' && (
          <div className="field">
            <div className="setting-row">
              <div className="setting-text">
                <b>Merge pull requests when ready</b>
                <span>When an agent's pull request has every check passed, no open comments, any approval it needs, and GitHub says it can merge, Forkspace merges it. Protected branches too. It waits a couple of minutes on the same commit first, and leaves the branch in place. Anything but a plain merge stays yours: a warning in the description or a comment, a deploy request or migration that goes first, or a base that isn't main.</span>
              </div>
              <Switch on={board.autoMerge === true} onChange={(on) => update({ autoMerge: on })} />
            </div>
          </div>
        )}
        {board.permissionMode !== 'plan' && (
          <div className="field">
            <div className="setting-row">
              <div className="setting-text">
                <b>Start new agents in Plan</b>
                <span>New agents read the code and write a plan first, changing nothing. You approve it with Build it. Flip it per message with Plan by the message box, or Shift+Tab.</span>
              </div>
              <Switch on={board.planFirst === true} onChange={(on) => update({ planFirst: on })} />
            </div>
          </div>
        )}
        <div className="field">
          <div className="setting-row">
            <div className="setting-text">
              <b>Review the work</b>
              <span>An adversarial review reads the whole thread's change and hunts for what the agent missed, in every mode. What must be fixed goes back to the agent once, then it reads the fix; what's still open waits for you. Each review costs a few dollars of usage. Team mode has its own.</span>
            </div>
            <Switch on={board.adversary !== false} onChange={(on) => update({ adversary: on })} />
          </div>
          {board.adversary !== false && (
            <div className="setting-row">
              <div className="setting-text">
                <b>When it reads</b>
                <span>{board.reviewWhen === 'step' ? 'After every step that changes code. Thorough, but slower and costs more.' : 'Once at the end: when the work is pushed or a pull request opens. Press Review now on the latest step any time.'}</span>
              </div>
              <Segmented value={board.reviewWhen === 'step' ? 'step' : 'end'} options={[{ value: 'end', label: 'At the end' }, { value: 'step', label: 'Every step' }]} onChange={(v) => update({ reviewWhen: v === 'step' ? 'step' : undefined })} />
            </div>
          )}
        </div>
        <div className="field">
          <div className="setting-row">
            <div className="setting-text">
              <b>Fix pull requests on their own</b>
              <span>A new failing check or conflict on an agent's pull request starts a fix. In Go mode it pushes; otherwise it gives you the commands. After 3 fixes in a row it hands over to you. Comments always wait for you: the agent reads them, suggests what to do and shows Needs you.</span>
            </div>
            <Switch on={board.autoFix !== false} onChange={(on) => update({ autoFix: on })} />
          </div>
        </div>
        <div className="field learn-field">
          <div className="setting-row">
            <div className="setting-text">
              <b>Learn mode in this project</b>
              <span>{learnOff ? 'Learn mode is off for all of Forkspace. Turn it on in Settings, under General.' : 'Agents explain what they do and why, and draw how the code fits together, in the chat. Concepts, decisions and diagrams are kept in the Journal.'}</span>
            </div>
            {!learnOff && <Switch on={learn.on} onChange={(on) => update({ learn: { ...learn, on } })} />}
          </div>
          {!learnOff && learn.on && <div className="setting-row">
            <div className="setting-text">
              <b>Explain it for</b>
            </div>
            <Segmented<LearnLevel>
              value={learn.level}
              onChange={(level) => update({ learn: { ...learn, level } })}
              options={[
                { value: 'new', label: 'New to code' },
                { value: 'growing', label: 'New to this project' },
                { value: 'expert', label: 'Expert' },
              ]}
            />
          </div>}
          <div className="setting-row">
            <div className="setting-text">
              <b>New tabs start with Team mode</b>
              <span>The default for new tasks. Flip it per task with the Team switch in the new task box, or per tab from its header. A team writes a brief you approve, builds, runs your checks and gets a fresh review. Up to 3 rounds of fixes.</span>
            </div>
            <Switch on={!!board.team} onChange={(on) => send({ type: 'updateBoard', id: board.id, patch: { team: on } })} />
          </div>
        </div>
        {board.team && (
          <label className="field">
            <span className="field-label">Checks Forkspace runs</span>
            <textarea
              rows={3}
              value={checks}
              placeholder={'One command per line, like\nnpm run typecheck\nnpm test'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setChecks(e.target.value)}
              onBlur={() => {
                const list = checks.split('\n').map((c) => c.trim()).filter(Boolean);
                if (list.join('\n') !== (board.checks ?? []).join('\n')) update({ checks: list });
              }}
            />
            <span className="field-hint">Leave empty and Forkspace finds them: typecheck, lint and test in package.json, cargo check, go vet.</span>
          </label>
        )}
        {/* A single tab can be a Team task here: what it learned has to be somewhere you can see it. */}
        {(board.team || !!board.rules?.length) && <TeamMemory board={board} />}
        {board.isolation === 'worktree' && (
          <label className="field">
            <span className="field-label">Setup for new agents</span>
            <textarea
              rows={3}
              value={setup}
              placeholder={'One command per line, like\nnpm ci\ncp "$FORKSPACE_PROJECT/.env" .env'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setSetup(e.target.value)}
              onBlur={() => {
                const list = setup.split('\n').map((c) => c.trim()).filter(Boolean);
                if (list.join('\n') !== (board.setupScripts ?? []).join('\n')) update({ setupScripts: list });
              }}
            />
            <span className="field-hint">
              Runs in each new agent's own copy before it starts, 5 minutes per command. $FORKSPACE_PROJECT is this project's folder. If one fails, the agent is told.
              {hint && !setup.trim() && (
                <>
                  {' '}
                  <button
                    className="link-btn"
                    onClick={(e) => {
                      e.preventDefault();
                      setSetup(hint);
                      update({ setupScripts: [hint] });
                    }}
                  >
                    Use {hint}
                  </button>
                </>
              )}
            </span>
          </label>
        )}
        <label className="field">
          <span className="field-label">Run buttons</span>
          <textarea
            rows={3}
            value={runs}
            placeholder={'One per line, like\nDev: npm run dev\nTest: npm test'}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setRuns(e.target.value)}
            onBlur={() => {
              const list = parseRuns(runs);
              if (runText(list) !== runText(board.runScripts)) update({ runScripts: list });
              setRuns(runText(list));
            }}
          />
          <span className="field-hint">Shown under Run in each agent's header. They run in that agent's terminal. ⌥1 to ⌥9 run the first nine.</span>
        </label>
        <label className="field">
          <span className="field-label">Your app's address</span>
          <input
            value={preview}
            placeholder="http://localhost:3000"
            autoCapitalize="off"
            autoCorrect="off"
            inputMode="url"
            onChange={(e) => setPreview(e.target.value)}
            onBlur={() => preview.trim() !== (board.previewUrl ?? '') && update({ previewUrl: preview.trim() })}
          />
          <span className="field-hint">While your app runs, Forkspace takes a screenshot after each step that changes files, so every thread shows what it built. With Settings → Phone → Open your apps on your phone on, your phone can open it too.</span>
        </label>
        <div className="danger-zone">
          <div>
            <b>Start fresh</b>
            <span>Clears every card, note and worktree. Keeps the folder and these settings.</span>
          </div>
          <button
            className="btn"
            onClick={() => {
              if (confirm(`Clear everything on "${board.name}" and start fresh?`)) {
                send({ type: 'clearBoard', id: board.id });
                onClose();
              }
            }}
          >
            <Icon name="refresh" size={14} /> Start fresh
          </button>
        </div>
        <div className="danger-zone">
          <div>
            <b>Delete board</b>
            <span>Removes every card, note and worktree on this board.</span>
          </div>
          <button
            className="btn danger"
            onClick={() => {
              if (confirm(`Delete "${board.name}"? This removes all its cards and worktrees.`)) {
                send({ type: 'deleteBoard', id: board.id });
                onClose();
              }
            }}
          >
            <Icon name="trash" size={14} /> Delete
          </button>
        </div>
      </div>
    </Sheet>
  );
}
