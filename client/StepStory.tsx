import { StepError } from './StepError.tsx';
import { useState } from 'react';
import { learnOn, type Attachment, type Diagram, type NoteKind, type TurnEvent, type TurnNode } from '../shared/types.ts';
import { DiagramCard, asDiagram } from './Diagram.tsx';
import { Icon } from './icons.tsx';
import { Md, ToolLine } from './nodes.tsx';
import { RunButton, RunScope, RunSince } from './RunBox.tsx';
import { ToolDiff, editsOf } from './ToolDiff.tsx';
import { ShotThumb, openShots } from './Shots.tsx';
import { useSelect } from './store.ts';
import { isLive } from './tree.ts';

// A step told as a story: where it landed, where it's heading (its plan), and how it thought its
// way there. The tools it used shrink to one quiet line between thoughts; open it for the detail.

export type Tool = Extract<TurnEvent, { t: 'tool' }>;
export type Beat = { k: 'you'; text: string; attachments?: Attachment[]; unread?: boolean } | { k: 'info'; text: string; fix?: 'tools' } | { k: 'say'; text: string; partial?: boolean } | { k: 'think'; text: string } | { k: 'tools'; list: Tool[] } | { k: 'plan' } | { k: 'note'; kind: NoteKind; text: string; concept?: string; files: string[] } | { k: 'diagram'; d: Diagram; e: Tool } | { k: 'shots'; ids: string[]; label: string };

/** The latest plan it wrote (TodoWrite), if any. */
export function planOf(node: TurnNode) {
  const last = [...node.events].reverse().find((e): e is Tool => e.t === 'tool' && e.name === 'TodoWrite');
  const todos = (last?.input as any)?.todos;
  if (!Array.isArray(todos) || !todos.length) return null;
  return todos.map((t: any) => ({ text: String(t.content ?? t.activeForm ?? ''), status: String(t.status ?? 'pending'), now: String(t.activeForm ?? t.content ?? '') }));
}

/** Is Learn mode on for this step's project? */
export function useLearn(node: TurnNode) {
  return useSelect((s) => learnOn(s, s.boards.find((b) => b.id === node.boardId)));
}

/** The step, part by part. Without `learn`, live notes and diagrams are left out: the plain chat. */
export function beatsOf(node: TurnNode, learn = true) {
  const out: Beat[] = [];
  const lastPlan = node.events.findLastIndex((e) => e.t === 'tool' && e.name === 'TodoWrite');
  node.events.forEach((e, i) => {
    if (e.t === 'text') {
      if (e.text.trim()) out.push({ k: 'say', text: e.text, partial: e.partial });
    } else if (e.t === 'thinking') {
      if (e.text.trim()) out.push({ k: 'think', text: e.text });
    } else if (e.t === 'you') {
      out.push({ k: 'you', text: e.text, attachments: e.attachments, unread: !!e.unread });
    } else if (e.t === 'info') {
      out.push({ k: 'info', text: e.text, fix: e.fix });
    } else if (e.name === 'TodoWrite') {
      if (i === lastPlan) out.push({ k: 'plan' });
    } else if (e.name === 'mcp__forkspace__track_tasks') {
      // Shown on the tab's task card, not in the chat.
    } else if (!learn && (e.name === 'mcp__forkspace__note' || e.name === 'mcp__forkspace__diagram')) {
      // Learn mode is off.
    } else if (e.name === 'mcp__forkspace__note') {
      // A live note from the agent: its own coloured callout.
      const a = (e.input ?? {}) as { kind?: string; text?: string; concept?: string; files?: unknown };
      const kind = (['why', 'concept', 'decision', 'look'] as const).find((k) => k === a.kind) ?? 'why';
      if (typeof a.text === 'string' && a.text.trim())
        out.push({ k: 'note', kind, text: a.text, concept: typeof a.concept === 'string' ? a.concept : undefined, files: Array.isArray(a.files) ? a.files.filter((f): f is string => typeof f === 'string') : [] });
    } else if (e.name === 'mcp__forkspace__diagram' && e.result != null && !e.isError && asDiagram(e.input)) {
      // A live diagram: drawn in place, once the tool has checked its input.
      out.push({ k: 'diagram', d: asDiagram(e.input)!, e });
    } else {
      const prev = out.at(-1);
      if (prev?.k === 'tools') prev.list.push(e);
      else out.push({ k: 'tools', list: [e] });
      // A screenshot it took or an image it read: shown right there, not hidden in the tool line.
      if (e.shots?.length) out.push({ k: 'shots', ids: e.shots, label: shotLabel(e) });
    }
  });
  return out;
}

function shotLabel(e: Tool) {
  const i = (e.input ?? {}) as Record<string, unknown>;
  const where = typeof i.file_path === 'string' ? i.file_path.split('/').pop() : typeof i.url === 'string' ? i.url : '';
  return where ? `Screenshot: ${where}` : 'Screenshot the agent took';
}

/** Screenshots in the chat, where the agent took them. Click to open big. */
export function ShotRow({ ids, label }: { ids: string[]; label: string }) {
  return (
    <div className="dg-shots">
      {ids.map((id, i) => (
        <ShotThumb key={id} id={id} className="dg-shot" onOpen={() => openShots(ids.map((x) => ({ id: x, label })), i)} />
      ))}
    </div>
  );
}

const KIND: Record<string, [string, string]> = {
  Read: ['Read', 'file'],
  Grep: ['Searched', 'time'],
  Glob: ['Searched', 'time'],
  Bash: ['Ran', 'command'],
  Edit: ['Edited', 'file'],
  MultiEdit: ['Edited', 'file'],
  Write: ['Wrote', 'file'],
  NotebookEdit: ['Edited', 'file'],
  WebFetch: ['Read', 'page'],
  WebSearch: ['Searched the web', 'time'],
  mcp__forkspace__repeat_task: ['Set up', 'repeating task'],
  mcp__forkspace__recall: ['Looked through past work', 'time'],
  mcp__forkspace__read_chat: ['Looked through past work', 'time'],
};
function toolSummary(list: Tool[]) {
  const counts = new Map<string, { verb: string; noun: string; n: number }>();
  for (const e of list) {
    const [verb, noun] = KIND[e.name] ?? ['Used', 'tool'];
    const key = `${verb}|${noun}`;
    const c = counts.get(key) ?? { verb, noun, n: 0 };
    c.n++;
    counts.set(key, c);
  }
  return [...counts.values()].map((c) => (c.noun === 'time' ? (c.n === 1 ? c.verb : `${c.verb} ${c.n} times`) : `${c.verb} ${c.n} ${c.noun}${c.n === 1 ? '' : 's'}`)).join(' · ');
}

function Tools({ list, cwd, live }: { list: Tool[]; cwd?: string; live: boolean }) {
  const failed = list.filter((e) => e.isError).length;
  const going = live && list.some((e) => e.result == null);
  return (
    <details className={`sy-tools ${failed ? 'fail' : ''}`}>
      <summary>
        <span className="sy-tools-mark">{going ? <span className="spinner" /> : failed ? <Icon name="x" size={10} /> : <Icon name="check" size={10} />}</span>
        <span className="sy-tools-sum">{toolSummary(list)}</span>
        {failed > 0 && <span className="sy-tools-fail">{failed} failed</span>}
        <Icon name="chevronRight" size={11} className="fr-caret" />
      </summary>
      <div className="sy-tools-list">
        {list.map((e) => {
          const cmd = e.name === 'Bash' ? String((e.input as any)?.command ?? '') : '';
          return (
            <details key={e.id} className="sy-tool" open={!!e.isError}>
              <summary>
                <ToolLine e={e} cwd={cwd} />
                {cmd.trim() && <RunButton cmd={cmd} id={e.id} className="sv-run" />}
              </summary>
              {editsOf(e) ? <ToolDiff e={e} cwd={cwd} /> : cmd ? null : <pre className="pre">{JSON.stringify(e.input, null, 2)}</pre>}
              {cmd && <pre className="pre">{cmd}</pre>}
              {e.result != null && <pre className={`pre ${e.isError ? 'err' : ''}`}>{e.result.slice(-4000)}</pre>}
            </details>
          );
        })}
      </div>
    </details>
  );
}

function Thought({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 420;
  return (
    <div className={`sy-think ${long && !open ? 'clamp' : ''}`}>
      <div className="sy-think-text">{text}</div>
      {long && (
        <button className="sy-more" onClick={() => setOpen(!open)}>
          {open ? 'Less' : 'More'}
        </button>
      )}
    </div>
  );
}

export function Plan({ node }: { node: TurnNode }) {
  const plan = planOf(node);
  if (!plan) return null;
  const done = plan.filter((t) => t.status === 'completed').length;
  return (
    <section className="sy-sec">
      <h3>
        Plan <span>{done} of {plan.length} done</span>
      </h3>
      <ol className="sy-plan">
        {plan.map((t, i) => (
          <li key={i} className={`p-${t.status}`}>
            <span className="sy-plan-mark">{t.status === 'completed' ? <Icon name="check" size={10} /> : t.status === 'in_progress' ? <span className="sy-plan-now" /> : null}</span>
            <span>{t.status === 'in_progress' ? t.now : t.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The step as Claude sent it, in order: its messages and thinking in full, its plan where it wrote
 * it, and the tools it used as one quiet line between them. */
export function StepStory({ node, cwd }: { node: TurnNode; cwd?: string }) {
  const live = isLive(node);
  const beats = beatsOf(node, useLearn(node));
  return (
    <RunSince.Provider value={node.createdAt}>
      <div className="sy-flow">
      {beats.map((b, i) =>
        b.k === 'you' ? (
          <div key={i} className="tx-you tx-you-mid">
            <span className="tx-caret">›</span>
            <div className="tx-you-text">{b.text}</div>
          </div>
        ) : b.k === 'info' ? (
          <div key={i} className="tx-info">
            {b.text}
          </div>
        ) : b.k === 'say' ? (
          <div key={i} className="sy-say">
            <RunScope.Provider value={`${node.id}:${i}`}>
              <Md text={b.text} partial={b.partial} />
            </RunScope.Provider>
          </div>
        ) : b.k === 'think' ? (
          <Thought key={i} text={b.text} />
        ) : b.k === 'plan' ? (
          <Plan key={i} node={node} />
        ) : b.k === 'note' ? (
          <NoteCallout key={i} b={b} />
        ) : b.k === 'diagram' ? (
          <DiagramCard key={i} d={b.d} src={{ branchId: node.branchId, cwd }} card={{ nodeId: node.id, e: b.e }} />
        ) : b.k === 'shots' ? (
          <ShotRow key={i} ids={b.ids} label={b.label} />
        ) : (
          <Tools key={i} list={b.list} cwd={cwd} live={live} />
        ),
      )}
      {!beats.length && <div className="ss-quiet">{live ? 'Getting started…' : 'Finished without a message.'}</div>}
      {node.error && <StepError node={node} />}
      </div>
    </RunSince.Provider>
  );
}

const NOTE_LABEL: Record<NoteKind, string> = { why: 'Why', concept: 'Concept', decision: 'Decision', look: 'How it looks' };

/** A live note the agent wrote while working: what and why, a concept, a decision, or how it looks. */
export function NoteCallout({ b }: { b: Extract<Beat, { k: 'note' }> }) {
  return (
    <div className={`lv-note k-${b.kind}`}>
      <div className="lv-head">
        <span className="lv-kind">{NOTE_LABEL[b.kind]}</span>
        {b.concept && <b className="lv-concept">{b.concept}</b>}
      </div>
      <div className="lv-text">
        <Md text={b.text} />
      </div>
      {b.files.length > 0 && (
        <div className="lv-files">
          {b.files.map((f) => (
            <code key={f}>{f}</code>
          ))}
        </div>
      )}
    </div>
  );
}
