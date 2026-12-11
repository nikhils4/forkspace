import { useState } from 'react';
import type { Board, CustomSubagent } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { send, toast } from './store.ts';
import { Sheet, Switch } from './ui.tsx';

// Your own sub-agents for a project: a name, when to use it, its instructions, and whether it may
// change files. Every agent in the project can hand work to them, on its own when the job fits,
// or when you ask ("have the reviewer sub-agent look at this").

const blank = (): CustomSubagent => ({ name: '', description: '', prompt: '', canEdit: false });
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);

const IDEAS: CustomSubagent[] = [
  {
    name: 'test-writer',
    description: 'Writes focused tests for code that just changed. Use after a change that has no tests.',
    prompt: 'Write tests for the code you are pointed at. Follow the project’s existing test style and framework. Cover the normal case, the edge cases and one failure case. Run them and report what passed.',
    canEdit: true,
  },
  {
    name: 'explainer',
    description: 'Explains how a part of the codebase works, in plain words, with file links. Use when asked how something works.',
    prompt: 'Read the code you are pointed at and explain how it works in plain words: what it does, the flow through the files (with path:line), and what calls it. Do not change anything.',
    canEdit: false,
  },
];

export function SubagentsSheet({ board, onClose }: { board: Board; onClose: () => void }) {
  const [list, setList] = useState<CustomSubagent[]>(() => (board.subagents ?? []).map((a) => ({ ...a })));
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState<CustomSubagent>(blank());
  const save = (next: CustomSubagent[]) => {
    setList(next);
    send({ type: 'updateBoard', id: board.id, patch: { subagents: next } });
  };
  const add = (a: CustomSubagent) => {
    const name = slug(a.name);
    if (!name) return toast('Give it a name', 'error');
    if (name === 'adversary' || list.some((x) => x.name === name)) return toast('That name is taken', 'error');
    if (!a.description.trim() || !a.prompt.trim()) return toast('Say when to use it and what it should do', 'error');
    save([...list, { ...a, name }]);
    setDraft(blank());
    setOpen(null);
    toast(`Added ${name}. Agents in ${board.name} can use it from their next message.`);
  };
  const field = (a: CustomSubagent, set: (a: CustomSubagent) => void) => (
    <div className="sa-form">
      <label className="field">
        <span className="field-label">Name</span>
        <input value={a.name} placeholder="reviewer" onChange={(e) => set({ ...a, name: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">When to use it</span>
        <input value={a.description} placeholder="Reviews a change for bugs before it's reported done" onChange={(e) => set({ ...a, description: e.target.value })} />
        <span className="field-hint">Agents read this to decide when to hand it work.</span>
      </label>
      <label className="field">
        <span className="field-label">What it should do</span>
        <textarea rows={5} value={a.prompt} placeholder="Its instructions, in plain words." onChange={(e) => set({ ...a, prompt: e.target.value })} />
      </label>
      <div className="setting-row">
        <div className="setting-text">
          <b>Can change files</b>
          <span>Off: it can only read and run commands. On: it can also edit and write files.</span>
        </div>
        <Switch on={a.canEdit} onChange={(canEdit) => set({ ...a, canEdit })} />
      </div>
    </div>
  );
  return (
    <Sheet title={`Helper agents · ${board.name}`} onClose={onClose} wide>
      <div className="sa-explain">
        <b>What they are</b>
        <p>Specialists your agents can call in for one job, like a reviewer or a test writer. Each gets its own instructions and a fresh view, so it isn't biased by the work so far.</p>
        <b>How they're used</b>
        <p>Your agent calls one when the job fits. Or ask in your message: “have the reviewer check this”. You see it work inside the agent's pane.</p>
      </div>
      <div className="sa-list">
        <div className="sa-row builtin">
          <span className="sa-row-ico adv">
            <Icon name="swords" size={13} />
          </span>
          <span className="sa-row-text">
            <b>adversary</b>
            <span>Built in. Tries to break the work and reports what it finds. The Adversarial review button uses it. Read only.</span>
          </span>
        </div>
        {list.map((a, i) => (
          <div key={a.name} className="sa-row">
            <button className="sa-row-main" onClick={() => setOpen(open === i ? null : i)}>
              <span className="sa-row-ico">
                <Icon name="agents" size={13} />
              </span>
              <span className="sa-row-text">
                <b>{a.name}</b>
                <span>
                  {a.description} {a.canEdit ? '· can change files' : '· read only'}
                </span>
              </span>
              <Icon name={open === i ? 'chevronUp' : 'chevronDown'} size={13} />
            </button>
            {open === i && (
              <>
                {field(a, (next) => setList(list.map((x, j) => (j === i ? next : x))))}
                <div className="sa-row-acts">
                  <button className="btn sm primary" onClick={() => (save(list.map((x, j) => (j === i ? { ...x, name: slug(x.name) || a.name } : x))), setOpen(null), toast('Saved'))}>
                    Save
                  </button>
                  <button className="btn sm danger-ghost" onClick={() => (save(list.filter((_, j) => j !== i)), setOpen(null))}>
                    Remove
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      {open === -1 ? (
        <div className="sa-new">
          {field(draft, setDraft)}
          <div className="sa-row-acts">
            <button className="btn sm primary" onClick={() => add(draft)}>
              Add helper
            </button>
            <button className="btn sm ghost" onClick={() => setOpen(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="sa-add">
          <button className="btn sm" onClick={() => (setDraft(blank()), setOpen(-1))}>
            <Icon name="plus" size={12} /> New helper
          </button>
          {IDEAS.filter((x) => !list.some((a) => a.name === x.name)).map((x) => (
            <button key={x.name} className="btn sm ghost" onClick={() => (setDraft({ ...x }), setOpen(-1))} title={x.description}>
              Start from {x.name}
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
