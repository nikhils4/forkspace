import { repeatAsk } from '../shared/repeat.ts';
import { editCounts } from './ToolDiff.tsx';
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Markdown } from './Markdown.tsx';
import { linkPr } from '../shared/prlink.ts';
import type { PrInfo } from '../shared/types.ts';
import type { PendingPermission, TurnEvent, TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { RunButton, RunScope, runnable, useTaskRun } from './RunBox.tsx';
import { openTerminalFor, send, useSelect, toast } from './store.ts';

export const NOTE_COLORS = ['#fde68a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#e9d5ff', '#e5e7eb'];

// Muted on purpose: colour tells branches apart without shouting.
export const BRANCH_COLORS = ['#8f9bd9', '#c7a46e', '#72ad92', '#b78ba6', '#9d93cc', '#6ea7b3', '#c08787', '#97aa75'];

export function branchColor(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return BRANCH_COLORS[h % BRANCH_COLORS.length];
}

export const STATUS_LABEL: Record<TurnNode['status'], string> = {
  running: 'Working',
  waiting: 'Needs you',
  done: 'Done',
  error: 'Failed',
  stopped: 'Stopped',
};

export function toolSummary(name: string, input: any): string {
  if (!input || typeof input !== 'object') return '';
  const v = input.file_path ?? input.command ?? input.pattern ?? input.url ?? input.description ?? input.query ?? input.prompt ?? input.path;
  if (typeof v === 'string') return v.replace(/\s+/g, ' ');
  if (name === 'TodoWrite' && Array.isArray(input.todos)) return `${input.todos.length} todos`;
  return '';
}

export const money = (n?: number) => (n == null ? '' : n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

/**
 * Lets a scrollable area inside a card or note scroll its own content when it can, and hands the
 * wheel to the canvas otherwise (pan, and pinch or ⌘-scroll always zooms). Never blocks the canvas.
 */
export function OwnScroll({ as: Tag = 'div', className, children, ...rest }: { as?: 'div' | 'pre'; className?: string; children?: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return; // zoom: always the canvas
      const down = e.deltaY > 0;
      const can = down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : e.deltaY < 0 && el.scrollTop > 0;
      if (can) e.stopPropagation(); // this box scrolls; the canvas stays put
    };
    el.addEventListener('wheel', h, { passive: true });
    return () => el.removeEventListener('wheel', h);
  }, []);
  return (
    <Tag ref={ref as any} className={className} {...rest}>
      {children}
    </Tag>
  );
}

export function StatusDot({ status }: { status: TurnNode['status'] }) {
  return <span className={`dot ${status}`} aria-label={STATUS_LABEL[status]} />;
}

/** Tiny, safe markdown: fenced code, inline code, bold. Rendered as React nodes, never HTML. */
/** A code block with a copy button in its corner. */
export function CodeBlock({ code, className = 'code', lang = '', at }: { code: string; className?: string; lang?: string; /** Which block this is in its message. */ at?: number }) {
  const [done, setDone] = useState(false);
  const run = useTaskRun();
  const scope = useContext(RunScope);
  return (
    <div className="code-wrap">
      <pre className={className}>{code}</pre>
      {run && runnable(code, lang) && <RunButton cmd={code} id={scope && at != null ? `${scope}#${at}` : undefined} className="code-run" />}
      <button
        className={`code-copy ${done ? 'done' : ''}`}
        title={done ? 'Copied' : 'Copy'}
        aria-label="Copy code"
        onClick={(e) => {
          e.stopPropagation();
          navigator.clipboard?.writeText(code).then(
            () => {
              setDone(true);
              setTimeout(() => setDone(false), 1400);
            },
            () => toast('Could not copy', 'error'),
          );
        }}
      >
        <Icon name={done ? 'check' : 'copy'} size={13} />
      </button>
    </div>
  );
}

/** Team mode's brief and evidence blocks are for Forkspace: they show as the team card instead. */
const hideTeamBlocks = (text: string) => (text.includes('```forkspace-') ? text.replace(/```forkspace-(brief|evidence|handoff)[\s\S]*?(```|$)/g, '').trimEnd() : text);

/** The pull request of the agent being read: "#128" in its words links there. */
export const PrLink = createContext<PrInfo | undefined>(undefined);

export const Md = memo(function Md({ text, partial }: { text: string; partial?: boolean }) {
  const pr = useContext(PrLink);
  return (
    <div className={`md ${partial ? 'partial' : ''}`}>
      <Markdown text={linkPr(hideTeamBlocks(text), pr)} code={(code, lang, key) => <CodeBlock key={key} at={key} code={code} lang={lang} />} />
    </div>
  );
});

export function ToolLine({ e, cwd }: { e: Extract<TurnEvent, { t: 'tool' }>; cwd?: string }) {
  const state = e.result == null ? 'pending' : e.isError ? 'err' : 'ok';
  const arg = toolSummary(e.name, e.input);
  const counts = useMemo(() => editCounts(e), [e.name, e.input]);
  return (
    <div className={`tool-line ${state}`}>
      <span className="tool-mark">{state === 'pending' ? <span className="spinner" /> : <Icon name={state === 'err' ? 'x' : 'check'} size={12} />}</span>
      <span className="tool-name">{e.name}</span>
      <span className="tool-arg" title={arg}>
        {cwd ? arg.split(cwd + '/').join('').split(cwd).join('.') : arg}
      </span>
      {counts && (
        <span className="tool-counts">
          <span className="add-text">+{counts.add}</span> <span className="del-text">−{counts.del}</span>
        </span>
      )}
    </div>
  );
}

// Answers picked for an agent's question, kept per request so every copy of the card agrees.
type Pick = { labels: string[]; other: string };
const picks = new Map<string, Record<number, Pick>>();
const pickListeners = new Set<() => void>();
let pickVersion = 0;
const picksFor = (requestId: string) => {
  let q = picks.get(requestId);
  if (!q) picks.set(requestId, (q = {}));
  return q;
};
const picksChanged = () => {
  pickVersion++;
  pickListeners.forEach((l) => l());
};

/** onReply: answer somewhere else (a side question's prompt) instead of the step's. */
export function Permission({ node, p, onReply }: { node: TurnNode; p: PendingPermission; onReply?: (decision: 'allow' | 'always' | 'deny' | 'skip' | 'self', extra?: object) => void }) {
  useSyncExternalStore(
    (l) => (pickListeners.add(l), () => pickListeners.delete(l)),
    () => pickVersion,
  );
  const cwd = useSelect((s) => s.branches[node.branchId]?.cwd);
  const short = (s: string) => (cwd ? s.split(cwd + '/').join('').split(cwd).join('.') : s);
  const reply = (decision: 'allow' | 'always' | 'deny' | 'skip' | 'self', extra?: object) =>
    onReply ? onReply(decision, extra) : send({ type: 'permission', nodeId: node.id, requestId: p.requestId, decision, ...extra });
  const command = p.toolName === 'Bash' ? String((p.input as any).command ?? '') : '';
  // You run it: the command waits typed in a terminal in this card's folder (not run), and the agent carries on.
  const runMyself = () => {
    openTerminalFor(node.branchId, command);
    navigator.clipboard?.writeText(command).catch(() => {});
    reply('self');
    toast('Typed into a terminal in this card’s folder. Press Enter there to run it.');
  };

  const questions = p.toolName === 'AskUserQuestion' && Array.isArray((p.input as any).questions) ? ((p.input as any).questions as any[]) : null;
  if (questions) {
    // Picks live outside the component (keyed by request), so zooming, switching views or the
    // card re-drawing never throws them away, and the card and details panel stay in step.
    const qa = picksFor(p.requestId);
    const blank: Pick = { labels: [], other: '' };
    const setPick = (i: number, patch: Partial<Pick>) => {
      qa[i] = { ...(qa[i] ?? blank), ...patch };
      picksChanged();
    };
    const answerOf = (i: number) => {
      const a = qa[i];
      return a ? [...a.labels, ...(a.other.trim() ? [a.other.trim()] : [])].join(', ') : '';
    };
    const left = questions.filter((_, i) => !answerOf(i)).length;
    const sendAnswer = () => reply('allow', { answers: Object.fromEntries(questions.map((q, i) => [q.question, answerOf(i)])) });
    return (
      <div className="perm nodrag">
        <div className="perm-label">
          <Icon name="chat" size={13} /> The agent has a question
        </div>
        {questions.map((q, i) => {
          const a = qa[i] ?? blank;
          return (
            <div key={i} className="perm-q">
              <div className="perm-title">
                {q.question}
                {q.multiSelect && <span className="perm-multi"> · pick any</span>}
              </div>
              <div className="perm-opts">
                {(q.options ?? []).map((o: any, j: number) => {
                  const picked = a.labels.includes(o.label);
                  return (
                    <button
                      key={j}
                      type="button"
                      className={`btn subtle perm-opt ${picked ? 'on' : ''}`}
                      title={o.description}
                      aria-pressed={picked}
                      onClick={(e) => {
                        e.stopPropagation();
                        const labels = q.multiSelect ? (picked ? a.labels.filter((l) => l !== o.label) : [...a.labels, o.label]) : picked ? [] : [o.label];
                        // One choice: picking an option clears anything typed in Other.
                        setPick(i, q.multiSelect ? { labels } : { labels, other: '' });
                      }}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
              <input
                className="perm-other"
                placeholder={q.options?.length ? 'Other: type your own answer' : 'Type your answer'}
                value={a.other}
                onChange={(e) => setPick(i, q.multiSelect || !e.target.value.trim() ? { other: e.target.value } : { other: e.target.value, labels: [] })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' && !left) sendAnswer();
                }}
              />
            </div>
          );
        })}
        <div className="perm-actions">
          <button className="btn primary" disabled={left > 0} onClick={sendAnswer}>
            Send answer
          </button>
          <button className="btn subtle" onClick={() => reply('deny', { message: 'The user skipped the question.' })}>
            Skip
          </button>
          {left > 0 && questions.length > 1 && (
            <span className="perm-left">
              {left} of {questions.length} still to answer
            </span>
          )}
        </div>
      </div>
    );
  }

  const why = p.safety?.replace(/^Safety rule:\s*/, '').replace(/\s*(Allow( it| reading it)? this time\?|Allow\?|Allow this commit\?)$/, '');
  const said = typeof (p.input as any).description === 'string' ? ((p.input as any).description as string) : '';
  return (
    <div className={`perm nodrag ${p.safety ? 'perm-safety' : ''}`}>
      <div className="perm-label">
        <Icon name="shield" size={13} />
        {p.safety ? (
          <span>
            <b>Paused by a safety rule.</b> {why && `${why[0].toUpperCase()}${why.slice(1).replace(/\.$/, '')}.`}
          </span>
        ) : (
          <span>
            Allow <b>{repeatAsk(p.toolName, p.input)?.name ?? p.toolName}</b>?
          </span>
        )}
      </div>
      <OwnScroll as="pre" className="perm-input">
        {short(repeatAsk(p.toolName, p.input)?.what || toolSummary(p.toolName, p.input) || JSON.stringify(p.input, null, 2))}
      </OwnScroll>
      {p.safety && (
        <div className="perm-explain">
          {p.explain ? (
            <>
              <div>
                <span className="pe-k">What it does</span>
                {p.explain.does}
              </div>
              <div>
                <span className="pe-k">Risk</span>
                {p.explain.risk}
              </div>
            </>
          ) : (
            <>
              {said && (
                <div>
                  <span className="pe-k">The agent says</span>
                  {said}
                </div>
              )}
              <div className="pe-wait">
                <span className="spinner" /> Working out what this does…
              </div>
            </>
          )}
        </div>
      )}
      <div className="perm-actions">
        <button className="btn primary" onClick={() => reply('allow')} title="Let the agent run it this once">
          {p.safety ? 'Allow once' : 'Allow'} <kbd className="perm-key">Y</kbd>
        </button>
        {p.canAlways && (
          <button className="btn subtle" onClick={() => reply('always')} title="Allow this kind of call for the rest of the session">
            Always <kbd className="perm-key">A</kbd>
          </button>
        )}
        {command && (
          <button className="btn subtle" onClick={runMyself} title="Type it into a terminal in this card’s folder for you to check and run. The agent carries on without it">
            <Icon name="terminal" size={13} /> Run it myself
          </button>
        )}
        <span className="spacer" />
        <button className="btn danger-ghost" onClick={() => reply('skip')} title="Don’t run it. The agent keeps going with the rest and lists what it skipped at the end">
          Skip, keep going <kbd className="perm-key">N</kbd>
        </button>
      </div>
      <div className="perm-foot">Skipping doesn’t stop the work. To stop the whole step, use Stop.</div>
    </div>
  );
}

export function DiffStat({ s }: { s?: TurnNode['diffStat'] }) {
  if (!s || !s.files) return null;
  return (
    <span className="diffstat">
      <Icon name="file" size={12} />
      {s.files} <span className="add">+{s.insertions}</span> <span className="del">−{s.deletions}</span>
    </span>
  );
}

/** Renders a note: checklists you can tick, bullets, headings and **bold**. */
export function NoteText({ text, onToggle }: { text: string; onToggle: (line: number) => void }) {
  const bold = (t: string) => t.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p));
  return (
    <div className="note-text">
      {text.split('\n').map((line, i) => {
        const task = line.match(/^\s*[-*] \[( |x|X)\] ?(.*)$/);
        if (task)
          return (
            <label key={i} className={`note-task ${task[1] !== ' ' ? 'done' : ''}`} onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" className="nodrag" checked={task[1] !== ' '} onChange={() => onToggle(i)} />
              <span>{bold(task[2])}</span>
            </label>
          );
        const bullet = line.match(/^\s*[-*] (.*)$/);
        if (bullet)
          return (
            <div key={i} className="note-bullet">
              {bold(bullet[1])}
            </div>
          );
        const head = line.match(/^#{1,3} (.*)$/);
        if (head)
          return (
            <div key={i} className="note-head">
              {bold(head[1])}
            </div>
          );
        return line.trim() ? (
          <div key={i} className="note-line">
            {bold(line)}
          </div>
        ) : (
          <div key={i} className="note-gap" />
        );
      })}
    </div>
  );
}
