import { RepeatLine, repeatThread, setUpRepeat } from './Repeats.tsx';
import { SummaryChip } from './ThreadNotes.tsx';
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { addPlan, planItems } from './Todos.tsx';
import { TeamCard, TeamModePop, TeamTabChip } from './Team.tsx';
import type { Attachment, Branch, CanvasNode as AnyNode, RunScript, TurnEvent, TurnNode } from '../shared/types.ts';
import { composerFocus, composerInsert, wantFork } from './Composer.tsx';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { Icon } from './icons.tsx';
import { ClaudeMark, ToolMark } from './marks.tsx';
import { TaskMemo, editMemo } from './Memo.tsx';
import { Md, PrLink, Permission, branchColor, toolSummary } from './nodes.tsx';
import { KeepButton, KeepSheet, stepLabel, type KeepMode } from './Reader.tsx';
import { useReady } from './review.ts';
import { RunButton, RunScope, RunSince, TaskShell } from './RunBox.tsx';
import { Attachments } from './Shots.tsx';
import { NoteCallout, ShotRow, beatsOf, planOf, useLearn, type Tool } from './StepStory.tsx';
import { DiagramCard } from './Diagram.tsx';
import { ReviewLine } from './ReviewLine.tsx';
import { fromReview } from '../shared/review.ts';
import { MENTION_RE } from '../shared/mentions.ts';
import { byForkspace } from '../shared/pr.ts';
import { PrNeed, fromGitHub, prNeeds, type PrHere } from './PrBar.tsx';
import { PrStrip } from './PrColumn.tsx';
import { StepError } from './StepError.tsx';
import { diffTotals, prOwner, prsOf, taskName, threadsOf, turnsOfBranch } from './status.ts';
import { openNote, saveResponse, savedFrom, savedNote } from './saved.ts';
import { getSnapshot, request, runInTerminal, send, toast, useSelect, useStore, wantFull } from './store.ts';
import { editsOf } from './ToolDiff.tsx';
import { CodeWindow } from './CodeWindow.tsx';
import { childrenOf, isLive, pathTo } from './tree.ts';
import { useTick } from './ui.tsx';
import { placement } from './layout.ts';
import { BUILD_IT, awaitsBuild } from '../shared/plan.ts';
import { PaneAsk } from './SideAsk.tsx';
import { statusKind, tipFrom } from './Workspace.tsx';
import { escTaken, hintOf, typingIn, useKeys } from './keys.ts';
import { parseNotes, splitNotes } from '../shared/notes.ts';
import { useLiveOut } from './liveOut.ts';
import { togglePreview, usePreviewOpen } from './Preview.tsx';

// One agent, shown the way a terminal shows it: what you asked on a shaded line, then each
// thing it said or did as one line with its result under it, edits as code windows that say what changed, and
// how long it worked. A one-line header above, the prompt below. Panes sit side by side.

// Review only writes the instruction into the box. You edit it, add what to focus on, and send it yourself.
const CHALLENGE =
  'Review this work: run mcp__forkspace__review_changes on what changed, with what I name below as its focus. Tell me what it finds, worst first, and what you would change. Don\'t change code yet.\nFocus on: '

/** Steps drawn when a thread opens, and how many more each time you scroll up. */
const FIRST_STEPS = 6;
const EARLIER = 8;
/** But long steps count for more: stop adding once there's this much to draw, so a busy agent opens as fast as a quiet one. */
const ENOUGH = 80;
/** Less than this may not fill the pane: take the step before it too, however long it is. */
const FILLS = 20;
/** Which step to draw from, so that up to `max` steps end just before `end`. Always at least one. */
export function drawFrom(path: TurnNode[], end: number, max: number) {
  let i = end;
  let parts = 0;
  while (i > 0 && end - i < max && (parts < FILLS || parts + path[i - 1].events.length <= ENOUGH)) parts += path[--i].events.length;
  return i;
}

const took = (ms: number) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`);
const lines = (s: string) => s.replace(/\s+$/, '').split('\n');

/** The short line under a tool: what came of it. */
function outcome(e: Tool): string {
  if (e.result == null) return '';
  const out = e.result.trim();
  if (e.isError) return lines(out).find((l) => l.trim()) ?? 'Failed';
  const ed = editsOf(e);
  if (ed) {
    let add = 0;
    let del = 0;
    for (const p of ed.pairs) {
      const a = p.before ? lines(p.before) : [];
      const b = p.after ? lines(p.after) : [];
      let h = 0;
      while (h < a.length && h < b.length && a[h] === b[h]) h++;
      let t = 0;
      while (t < a.length - h && t < b.length - h && a[a.length - 1 - t] === b[b.length - 1 - t]) t++;
      add += b.length - h - t;
      del += a.length - h - t;
    }
    return ed.isNew ? `Wrote ${add} line${add === 1 ? '' : 's'}` : `Updated with ${add} addition${add === 1 ? '' : 's'} and ${del} removal${del === 1 ? '' : 's'}`;
  }
  switch (e.name) {
    case 'Read':
      return `Read ${e.lines?.all ?? lines(out).length} lines`;
    case 'Grep':
    case 'Glob': {
      const n = e.lines?.full ?? (out ? lines(out).filter((l) => l.trim()).length : 0);
      return n ? `Found ${n}` : 'Nothing found';
    }
    case 'TodoWrite':
      return 'Updated the plan';
    default: {
      const ls = lines(out).filter((l) => l.trim());
      if (!ls.length) return 'Done, no output';
      const last = ls[ls.length - 1].trim();
      return ls.length > 1 ? `${last.slice(0, 120)}  (+${(e.lines?.full ?? ls.length) - 1} lines)` : last.slice(0, 140);
    }
  }
}

/** A call that started a sub-agent (Claude Code's Task or Agent tool). */
export const isSubagent = (e: Tool) => e.name === 'Task' || e.name === 'Agent';
const subKind = (e: Tool) => String((e.input as any)?.subagent_type ?? '');
const subName = (e: Tool) => {
  const k = subKind(e);
  return k === 'adversary' ? 'Adversary' : k === 'general-purpose' || !k ? 'Sub-agent' : k.charAt(0).toUpperCase() + k.slice(1).replace(/-/g, ' ');
};
/** Is this sub-agent still working? Its own reported state wins: background ones outlive their call. */
export const subRunning = (e: Tool) => (e.subState ? e.subState === 'running' : e.result == null);
const placeholder = (r?: string) => !!r && /^Async agent launched/i.test(r.trim());
/** Every sub-agent started in a step, at any depth. */
export function subagentsIn(events: TurnEvent[]): Tool[] {
  const out: Tool[] = [];
  for (const e of events) {
    if (e.t !== 'tool') continue;
    if (isSubagent(e)) out.push(e);
    if (e.sub) out.push(...subagentsIn(e.sub));
  }
  return out;
}
/** Sub-agents still at work in a step. */
export const liveSubagents = (events: TurnEvent[]) => subagentsIn(events).filter(subRunning);

/** A sub-agent's report without the hand-back frame Claude Code wraps it in. */
function report(text: string) {
  let t = text;
  const at = t.indexOf('The report follows:');
  if (t.trimStart().startsWith('[Subagent') && at >= 0) t = t.slice(at + 'The report follows:'.length);
  // Drop trailing bookkeeping (agent ids, usage) that some versions add.
  t = t.replace(/\n\s*(agentId|<usage>|usage:)[\s\S]*$/i, '');
  const lines = t.replace(/^\s*\n/, '').split('\n');
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length));
  return lines.map((l) => l.slice(Number.isFinite(pad) ? pad : 0)).join('\n').trim();
}

/** A sub-agent, as its own small terminal inside the call that started it: live while it works, its report at the end. */
function SubagentBlock({ e, cwd, live, step }: { e: Tool; cwd?: string; live: boolean; step?: TurnNode }) {
  const running = live && subRunning(e);
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? running;
  const adversary = subKind(e) === 'adversary';
  const tools = Math.max(e.subTools ?? 0, (e.sub ?? []).filter((x) => x.t === 'tool').length);
  const desc = String((e.input as any)?.description ?? '');
  const body = useRef<HTMLDivElement>(null);
  // Follow its newest action. Only when it did something or opened: reading scrollHeight makes the
  // browser lay out the whole chat, and the chat redraws on every word the main agent writes.
  const subCount = e.sub?.length ?? 0;
  useEffect(() => {
    if (running && body.current) body.current.scrollTop = body.current.scrollHeight;
    // Past 300 actions the oldest is dropped for each new one, so the count stays: subCut moves instead.
  }, [running, shown, subCount, e.subCut]);
  const failed = e.subState === 'failed' || (!!e.isError && !placeholder(e.result));
  const stopped = e.subState === 'stopped';
  const finalText = e.subReport ?? (e.result != null && !placeholder(e.result) ? e.result : null);
  // "Show me": from the sidebar, scroll here, open up, and flash.
  const self = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const on = (ev: Event) => {
      if ((ev as CustomEvent<string>).detail !== e.id || !self.current) return;
      setOpen(true);
      requestAnimationFrame(() => self.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      setFlash(true);
      setTimeout(() => setFlash(false), 1600);
    };
    addEventListener('forkspace:show-tool', on);
    return () => removeEventListener('forkspace:show-tool', on);
  }, [e.id]);
  return (
    <div ref={self} data-tool={e.id} className={`sa ${adversary ? 'adv' : ''} ${running ? 'run' : ''} ${failed ? 'err' : ''} ${flash ? 'flash' : ''}`}>
      <button className="sa-head" onClick={() => setOpen(!shown)}>
        <span className="sa-ico">
          <Icon name={adversary ? 'swords' : 'agents'} size={13} />
        </span>
        <b>{subName(e)}</b>
        {desc && <span className="tx-arg">{desc}</span>}
        <span className="sa-meta">
          {running ? (
            <>
              <span className="tx-spin" /> {tools} tool{tools === 1 ? '' : 's'} · {e.subStart ? <Since at={e.subStart} /> : '…'}
            </>
          ) : (
            <>
              {failed ? 'failed · ' : stopped ? 'stopped · ' : ''}
              {tools} tool{tools === 1 ? '' : 's'}
              {e.subStart && e.subEnd ? ` · ${took(e.subEnd - e.subStart)}` : ''}
            </>
          )}
          <Icon name={shown ? 'chevronUp' : 'chevronDown'} size={12} />
        </span>
      </button>
      {running && e.subNow && <div className="sa-now">{e.subNow}</div>}
      {shown && (e.sub?.length ?? 0) > 0 && (
        <div className="sa-body" ref={body}>
          {!!e.subCut && <div className="tx-info">Its first {e.subCut} actions aren't kept here.</div>}
          {e.sub!.map((x, i) =>
            x.t === 'text' ? (
              <div key={i} className="tx-say">
                <span className="tx-ico tx-bullet">●</span>
                <div className="tx-md">
                  <Md text={x.text} />
                </div>
              </div>
            ) : x.t === 'tool' ? (
              <ToolRow key={x.id} e={x} cwd={cwd} live={running} />
            ) : null,
          )}
        </div>
      )}
      {finalText && (
        <div className="sa-report">
          <div className="sa-report-h">
            {adversary ? 'What it found' : 'Its report'}
            {step && <SaveButton step={step} text={report(finalText)} />}
          </div>
          <div className="tx-md">
            <Md text={report(finalText)} />
          </div>
        </div>
      )}
    </div>
  );
}

// Redrawn only when the call itself changes, not on every word its step says after it.
const ToolRow = memo(ToolRowNow, (a, b) => a.e === b.e && a.cwd === b.cwd && a.live === b.live && a.step?.id === b.step?.id);
function ToolRowNow({ e, cwd, live, step }: { e: Tool; cwd?: string; live: boolean; step?: TurnNode }) {
  const [open, setOpen] = useState(false);
  if (isSubagent(e)) return <SubagentBlock e={e} cwd={cwd} live={live} step={step} />;
  // A file it changed or wrote: a code window with what it did in words.
  if (editsOf(e)) return <CodeWindow e={e} cwd={cwd} branchId={step?.branchId} live={live} />;
  if (e.name === 'Bash') return <CmdRow e={e} cwd={cwd} live={live} step={step} />;
  if (/review_changes$/.test(e.name)) return <ReviewCallRow e={e} cwd={cwd} live={live} />;
  const arg = toolSummary(e.name, e.input);
  const shortArg = cwd ? arg.split(cwd + '/').join('').split(cwd).join('.') : arg;
  const pending = e.result == null;
  const cmd = e.name === 'Bash' ? String((e.input as any)?.command ?? '') : '';
  const state = pending ? (live ? 'run' : 'stop') : e.isError ? 'err' : 'ok';
  const res = outcome(e);
  const row = (
    <div className={`tx-tool s-${state}`}>
      <div className="tx-tool-head">
        <button className="tx-tool-line" onClick={() => setOpen(!open)} title={open ? 'Hide the output' : 'Show the output'}>
          <span className="tx-ico">{state === 'run' ? <span className="tx-spin" /> : <ToolMark e={e} size={13} />}</span>
          <b>{e.name.startsWith('mcp__') ? e.name.split('__').slice(1).join(' ') : e.name}</b>
          {shortArg && <span className="tx-arg">({shortArg})</span>}
        </button>
        {cmd.trim() && <RunButton cmd={cmd} id={e.id} className="tx-run" />}
      </div>
      {res && (
        <div className="tx-res">
          <span className="tx-elbow">⎿</span>
          <span className={e.isError ? 'err' : ''}>{res}</span>
        </div>
      )}
      {open && (
        <div className="tx-out">
          {cmd && <pre>{cmd}</pre>}
          {!cmd && <pre>{JSON.stringify(e.input, null, 2)}</pre>}
          {e.result != null && <pre className={e.isError ? 'err' : ''}>{e.result}</pre>}
        </div>
      )}
    </div>
  );
  // A shell command that changed files (sed -i, a heredoc, a script): each file as a code window, like an edit.
  if (!e.files?.length) return row;
  return (
    <>
      {row}
      {e.files.map((f, i) => (
        <CodeWindow key={i} e={asEdit(e, f, i)} cwd={cwd} branchId={step?.branchId} live={live} />
      ))}
    </>
  );
}

/** A shell command, in the open: what it's for in plain words, the command itself, and its output.
 * While it runs, its newest output streams in under it (liveOut.ts); once it ends, its last lines
 * stay, and a click shows it all. A command that failed opens by itself. */
function CmdRow({ e, cwd, live, step }: { e: Tool; cwd?: string; live: boolean; step?: TurnNode }) {
  const [open, setOpen] = useState(!!e.isError);
  const [mounted] = useState(() => Date.now());
  const out = useLiveOut(e.id);
  const i = (e.input ?? {}) as { command?: unknown; description?: unknown };
  const cmd = String(i.command ?? '');
  const what = typeof i.description === 'string' ? i.description.trim() : '';
  const shown = cwd ? cmd.split(cwd + '/').join('').split(cwd).join('.') : cmd;
  const pending = e.result == null;
  const state = pending ? (live ? 'run' : 'stop') : e.isError ? 'err' : 'ok';
  const result = (e.result ?? '').replace(/\s+$/, '');
  const all = result ? lines(result) : [];
  const last = all.slice(-3);
  const row = (
    <div className={`tx-tool tx-cmd s-${state}`}>
      <div className="tx-tool-head">
        <button className="tx-tool-line" onClick={() => setOpen(!open)} title={open ? 'Hide the output' : 'Show all the output'}>
          <span className="tx-ico">{state === 'run' ? <span className="tx-spin" /> : <ToolMark e={e} size={13} />}</span>
          <span className="tx-cmd-what">{what || 'Ran a command'}</span>
          {state === 'run' && (
            <span className="tx-cmd-time">
              <Since at={out?.since ?? mounted} />
            </span>
          )}
          {state === 'stop' && <span className="tx-cmd-time">stopped</span>}
        </button>
        {cmd.trim() && <RunButton cmd={cmd} id={e.id} className="tx-run" />}
      </div>
      <pre className="tx-cmd-line">{shown}</pre>
      {state === 'run' && out?.tail && <LiveTail text={out.tail} />}
      {!pending &&
        (open ? (
          <pre className={`tx-cmd-out all ${e.isError ? 'err' : ''}`}>{result || 'No output.'}</pre>
        ) : all.length ? (
          <button className={`tx-cmd-out ${e.isError ? 'err' : ''}`} onClick={() => setOpen(true)} title="Show all the output">
            {all.length > last.length && <span className="tx-cmd-more">{all.length - last.length} more lines above</span>}
            {last.join('\n')}
          </button>
        ) : (
          <div className="tx-cmd-none">No output</div>
        ))}
    </div>
  );
  // A shell command that changed files (sed -i, a heredoc, a script): each file as a code window, like an edit.
  if (!e.files?.length) return row;
  return (
    <>
      {row}
      {e.files.map((f, n) => (
        <CodeWindow key={n} e={asEdit(e, f, n)} cwd={cwd} branchId={step?.branchId} live={live} />
      ))}
    </>
  );
}

/** An agent's own review of its branch: what it's for, then the review's progress live, like a command. */
function ReviewCallRow({ e, cwd, live }: { e: Tool; cwd?: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  const [mounted] = useState(() => Date.now());
  const out = useLiveOut(e.id);
  const i = (e.input ?? {}) as { folder?: unknown; focus?: unknown };
  const folder = typeof i.folder === 'string' ? i.folder : '';
  const focus = typeof i.focus === 'string' ? i.focus.trim() : '';
  const where = folder && cwd && folder !== cwd ? folder.split(cwd + '/').join('') : '';
  const pending = e.result == null;
  const state = pending ? (live ? 'run' : 'stop') : e.isError ? 'err' : 'ok';
  const result = (e.result ?? '').replace(/\s+$/, '');
  const all = result ? lines(result) : [];
  const last = all.slice(-3);
  return (
    <div className={`tx-tool tx-cmd s-${state}`}>
      <div className="tx-tool-head">
        <button className="tx-tool-line" onClick={() => setOpen(!open)} title={open ? 'Hide what it found' : 'Show all of what it found'}>
          <span className="tx-ico">{state === 'run' ? <span className="tx-spin" /> : <ToolMark e={e} size={13} />}</span>
          <span className="tx-cmd-what">{state === 'run' ? 'Reviewing the branch' : 'Reviewed the branch'}{where ? ` in ${where}` : ''}</span>
          {state === 'run' && (
            <span className="tx-cmd-time">
              <Since at={out?.since ?? mounted} />
            </span>
          )}
          {state === 'stop' && <span className="tx-cmd-time">stopped</span>}
        </button>
      </div>
      {focus && <div className="tx-cmd-focus">Looking hardest at: {focus}</div>}
      {state === 'run' && out?.tail && <LiveTail text={out.tail} />}
      {!pending &&
        (open ? (
          <pre className={`tx-cmd-out all ${e.isError ? 'err' : ''}`}>{result || 'No result.'}</pre>
        ) : all.length ? (
          <button className={`tx-cmd-out ${e.isError ? 'err' : ''}`} onClick={() => setOpen(true)} title="Show all of what it found">
            {all.length > last.length && <span className="tx-cmd-more">{all.length - last.length} more lines above</span>}
            {last.join('\n')}
          </button>
        ) : null)}
    </div>
  );
}

/** The newest lines of a running command, following the end. */
function LiveTail({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const shown = lines(text.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\r(?!\n)/g, '\n')).slice(-12).join('\n');
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [shown]);
  return (
    <pre ref={ref} className="tx-cmd-live" aria-live="polite">
      {shown}
    </pre>
  );
}

/** A file a shell command changed, as the edit call that would have made the same change. */
function asEdit(e: Tool, f: NonNullable<Tool['files']>[number], i: number): Tool {
  return f.isNew
    ? { t: 'tool', id: `${e.id}:${i}`, name: 'Write', input: { file_path: f.path, content: f.after }, result: 'File created', isError: e.isError }
    : { t: 'tool', id: `${e.id}:${i}`, name: 'Edit', input: { file_path: f.path, old_string: f.before, new_string: f.after }, result: e.result, isError: e.isError };
}

/** What the newest running tool is doing, in a few plain words, for the working line. */
function doingNow(beats: { k: string; list?: Tool[] }[], cwd?: string): string {
  const running = beats.flatMap((b) => (b.k === 'tools' && b.list ? b.list : [])).filter((e) => e.result == null);
  const e = running[running.length - 1];
  if (!e) return '';
  const i = (e.input ?? {}) as any;
  const file = (p: unknown) => String(p ?? '').split('/').pop() || 'a file';
  const cut = (t: string) => (t.length > 48 ? t.slice(0, 47) + '…' : t);
  switch (e.name) {
    case 'Read':
      return `reading ${file(i.file_path)}`;
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return `editing ${file(i.file_path ?? i.notebook_path)}`;
    case 'Bash':
      return i.description ? cut(String(i.description).replace(/^./, (c) => c.toLowerCase())) : `running ${cut(cwd ? String(i.command ?? '').split(cwd + '/').join('') : String(i.command ?? ''))}`;
    case 'Grep':
    case 'Glob':
    case 'LS':
      return 'searching the code';
    case 'WebFetch':
    case 'WebSearch':
      return 'checking the web';
    case 'Task':
    case 'Agent':
      return i.description ? `a helper is on ${cut(String(i.description).replace(/^./, (c) => c.toLowerCase()))}` : 'a helper is working';
    default:
      return '';
  }
}

/** Tools that only look around. Three or more in a row fold into one line, so the work that changed something stands out. */
const LOOKS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'NotebookRead']);
const isLook = (e: Tool) => LOOKS.has(e.name) && e.result != null && !e.isError;
function foldLooks(list: Tool[]): (Tool | Tool[])[] {
  const out: (Tool | Tool[])[] = [];
  let run: Tool[] = [];
  const flush = () => {
    if (run.length >= 3) out.push(run);
    else out.push(...run);
    run = [];
  };
  for (const e of list) {
    if (isLook(e)) run.push(e);
    else {
      flush();
      out.push(e);
    }
  }
  flush();
  return out;
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "Read 4 files, searched 2 times", opening to the full rows. */
function LookFold({ list, cwd, live, step }: { list: Tool[]; cwd?: string; live: boolean; step?: TurnNode }) {
  const [open, setOpen] = useState(false);
  const reads = new Set(list.filter((e) => e.name === 'Read' || e.name === 'NotebookRead').map((e) => String((e.input as any)?.file_path ?? (e.input as any)?.notebook_path ?? e.id))).size;
  const finds = list.filter((e) => e.name === 'Grep' || e.name === 'Glob' || e.name === 'LS' || e.name === 'ToolSearch').length;
  const web = list.filter((e) => e.name === 'WebFetch' || e.name === 'WebSearch').length;
  const parts = [reads && `read ${plural(reads, 'file', 'files')}`, finds && `searched ${plural(finds, 'time', 'times')}`, web && `checked the web ${plural(web, 'time', 'times')}`].filter(Boolean) as string[];
  const text = parts.join(', ');
  return (
    <div className={`tx-fold ${open ? 'open' : ''}`}>
      <button className="tx-tool-line tx-fold-line" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Fold these up' : 'Show each one'}>
        <span className="tx-ico">
          <Icon name="search" size={12} />
        </span>
        <span>{text.charAt(0).toUpperCase() + text.slice(1)}</span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={11} />
      </button>
      {open && list.map((e) => <ToolRow key={e.id} e={e} cwd={cwd} live={live} step={step} />)}
    </div>
  );
}

/** What a side question did on the way, drawn as the chat draws a step: what it said between calls,
 * then each call with the same rows (commands with their output, live while they run, edits as code
 * windows, looks folded). Text after its last call is the answer, shown by the side window itself. */
export function WorkLog({ events, cwd, live }: { events: TurnEvent[]; cwd?: string; live: boolean }) {
  const lastTool = events.map((e) => e.t).lastIndexOf('tool');
  const out: ({ k: 'say'; text: string } | { k: 'info'; text: string } | { k: 'tools'; list: Tool[] })[] = [];
  for (const [n, e] of events.entries()) {
    if (e.t === 'info') out.push({ k: 'info', text: e.text });
    else if (n > lastTool) continue;
    else if (e.t === 'text' && e.text.trim()) out.push({ k: 'say', text: e.text });
    else if (e.t === 'tool') {
      const prev = out[out.length - 1];
      if (prev?.k === 'tools') prev.list.push(e);
      else out.push({ k: 'tools', list: [e] });
    }
  }
  return (
    <>
      {out.map((b, i) =>
        b.k === 'info' ? (
          <div key={i} className="tx-info">
            {b.text}
          </div>
        ) : b.k === 'say' ? (
          <div key={i} className="tx-say">
            <span className="tx-ico tx-bullet">●</span>
            <div className="tx-md">
              <Md text={b.text} />
            </div>
          </div>
        ) : (
          <div key={i} className="tx-tools">
            {foldLooks(b.list).map((g) => (Array.isArray(g) ? <LookFold key={g[0].id} list={g} cwd={cwd} live={live} /> : <ToolRow key={g.id} e={g} cwd={cwd} live={live} />))}
          </div>
        ),
      )}
    </>
  );
}

function Thinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="tx-think">
      <button onClick={() => setOpen(!open)}>
        <span className="tx-ico">∴</span> Thinking{open ? '' : '…'}
      </button>
      {open && <div className="tx-think-text">{text}</div>}
    </div>
  );
}

function PlanList({ node }: { node: TurnNode }) {
  const plan = planOf(node);
  if (!plan) return null;
  return (
    <div className="tx-plan">
      <div className="tx-tool-line static">
        <span className="tx-ico">
          <Icon name="list" size={13} />
        </span>
        <b>Plan</b>
        <span className="tx-arg">
          {plan.filter((t) => t.status === 'completed').length}/{plan.length} done
        </span>
      </div>
      {plan.map((t, i) => (
        <div key={i} className={`tx-todo p-${t.status}`}>
          <span>{t.status === 'completed' ? '☒' : t.status === 'in_progress' ? '◼' : '☐'}</span>
          {t.status === 'in_progress' ? t.now : t.text}
        </div>
      ))}
    </div>
  );
}

/** What you asked, with anything pasted folded into a small block you can open. */
/** @file mentions as small monospace chips. Only path-looking ones, so "@sam" stays plain. */
function chips(t: string) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of t.matchAll(MENTION_RE)) {
    const p = m[2] ?? m[3].replace(/[.,;:!?)\]]+$/, '');
    if (!/[./]/.test(p)) continue;
    const at = m.index + m[1].length;
    out.push(t.slice(last, at), <code key={at} className="tx-mention">@{p}</code>);
    last = at + 1 + (m[2] !== undefined ? m[2].length + 2 : p.length);
  }
  return last ? [...out, t.slice(last)] : t;
}

function PromptText({ text: whole }: { text: string }) {
  // Notes you left on its answers went with this message: shown under it, each with its part.
  const { text, notes } = splitNotes(whole);
  const list = notes ? parseNotes(notes) : [];
  const parts: ({ k: 'text'; t: string } | { k: 'paste'; t: string })[] = [];
  const re = /<([A-Za-z_][\w.-]*)(\s[^>]*)?>([\s\S]*?)<\/\1>/g;
  let last = 0;
  for (let m; (m = re.exec(text)); ) {
    if (m.index > last) parts.push({ k: 'text', t: text.slice(last, m.index) });
    parts.push({ k: 'paste', t: m[3].replace(/^\n+|\s+$/g, '') });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ k: 'text', t: text.slice(last) });
  return (
    <>
      {parts.map((p, i) =>
        p.k === 'text' ? (
          p.t.trim() && <span key={i}>{chips(p.t.replace(/^\n+|\n+$/g, ''))}</span>
        ) : (
          <details key={i} className="tx-paste">
            <summary>
              <Icon name="clip" size={11} /> Pasted · {p.t.split('\n').length} line{p.t.split('\n').length === 1 ? '' : 's'}
              <span className="tx-paste-gist">{p.t.split('\n').find((l) => l.trim())?.trim().slice(0, 80)}</span>
            </summary>
            <pre>{p.t}</pre>
          </details>
        ),
      )}
      {list.length > 0 && (
        <div className="tx-notes">
          <div className="tx-notes-head">
            <Icon name="pencil" size={11} /> {list.length === 1 ? 'With your note' : `With your ${list.length} notes`}
          </div>
          {list.map((n, i) => (
            <div key={i} className="tx-note">
              <div className="tx-note-quote">{n.quote}</div>
              <div className="tx-note-text">{n.text}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Save what the agent said, to review later in Notes. Filled once it's saved. */
function SaveButton({ step, text }: { step: TurnNode; text: string }) {
  const saved = useSelect((s) => savedNote(s.nodes, step.id, text));
  return (
    <button
      className={`tx-save ${saved ? 'on' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        if (saved) return openNote(saved.id);
        saveResponse(getSnapshot().nodes, step, text);
      }}
      title={saved ? 'Saved. Click to open the note' : 'Save this to review later (in Notes)'}
      aria-label={saved ? 'Saved' : 'Save to review later'}
    >
      <Icon name="bookmark" size={12} fill={saved ? 'currentColor' : 'none'} />
      <span className="tx-save-lbl">{saved ? (saved.review === 'todo' ? 'Saved' : 'Reviewed') : 'Save'}</span>
    </button>
  );
}

/** A reply with a list in it (a plan for the day, steps): add its items to the to-do list. */
function PlanButton({ step, text }: { step: TurnNode; text: string }) {
  const items = useMemo(() => planItems(text), [text]);
  if (items.length < 2) return null;
  return (
    <button
      className="tx-save"
      onClick={(e) => (e.stopPropagation(), addPlan(step.boardId, items))}
      title={`Add these ${items.length} items to your to-do list`}
      aria-label="Add to to-do"
    >
      <Icon name="listAdd" size={12} />
      <span className="tx-save-lbl">To-do</span>
    </button>
  );
}

/** Under a finished plan: build it now, or say what to change (the next step plans again). */
function PlanActs({ node }: { node: TurnNode }) {
  const [busy, setBusy] = useState(false);
  const build = async () => {
    setBusy(true);
    const nodes = getSnapshot().nodes;
    const { position, moves } = placement(nodes, node.boardId, node.id, { x: node.position.x, y: node.position.y + 320 });
    try {
      if (moves.length) send({ type: 'move', moves });
      await request({ type: 'send', boardId: node.boardId, parentId: node.id, prompt: BUILD_IT, position, plan: 'build' });
    } catch (e: any) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };
  const change = (e: React.MouseEvent) => {
    const box = e.currentTarget.closest('.px')?.querySelector<HTMLTextAreaElement>('.composer textarea') ?? composerFocus.current;
    box?.focus();
  };
  return (
    <div className="tx-approve">
      <span className="tx-approve-k">
        <Icon name="list" size={12} /> Plan ready
      </span>
      <button className="btn primary" disabled={busy} onClick={build} title="Build this plan now, in this chat. It can change files">
        Build it
      </button>
      <button className="btn subtle" onClick={change} title="Say what to change. It plans again and changes nothing">
        Change plan
      </button>
    </div>
  );
}

/** A live clock for the working line. */
function Since({ at }: { at: number }) {
  useTick();
  return <>{took(Date.now() - at)}</>;
}

/** Something you sent that it hasn't read: stopping it sends that next. */
const hasWaiting = (n: TurnNode) => !!n.queued?.length || n.events.some((e) => e.t === 'you' && !!e.unread);

/** What a step can ask its pane to do. Always the pane's latest, so a step never has to redraw for it. */
type StepActs = { branchHere: (t: TurnNode) => void; redo: (t: TurnNode) => void; go: (id: string) => void };
// Redrawn only when the step itself changes: another agent's words, or opening a menu, leave it be.
const StepBlock = memo(StepBlockNow, (a, b) => a.node === b.node && a.cwd === b.cwd && a.acts === b.acts && a.others.length === b.others.length && a.others.every((t, i) => t === b.others[i]));
/** The latest finished step of a thread that changed a fair amount of code: worth a tour. */
function tourable(b: Branch | undefined, node: TurnNode) {
  const c = b?.changes;
  return !!c && b!.headNodeId === node.id && (node.status === 'done' || node.status === 'stopped') && c.files > 0 && c.insertions + c.deletions >= 20;
}

function StepBlockNow({ node, cwd, others, acts }: { node: TurnNode; cwd?: string; others: TurnNode[]; acts: { current: StepActs } }) {
  const branches = useSelect((s) => s.branches);
  const rootIdOf = (n: TurnNode) => pathTo(getSnapshot().nodes, n.id)[0]?.id ?? n.id;
  const auto = fromGitHub(node) ?? fromReview(node);
  const [whole, setWhole] = useState(false);
  const live = isLive(node);
  const beats = beatsOf(node, useLearn(node));
  const said = [...node.events].reverse().find((e) => e.t === 'text' && e.text.trim());
  return (
    <RunSince.Provider value={node.createdAt}>
    <section className={`tx-step st-${node.status}`} data-step={node.id}>
      <div className="tx-you">
        {node.repeat ? (
          <span className="tx-caret" title="Ran by itself: a repeating task">
            <Icon name="refresh" size={11} />
          </span>
        ) : (
          <span className="tx-caret">›</span>
        )}
        <div className="tx-you-text">
          {auto ? (
            <>
              <div className="tx-gh">
                <b>{auto.title}</b>
                <button className="pn-link" aria-expanded={whole} onClick={() => setWhole(!whole)} title="Everything Forkspace told the agent">
                  {whole ? 'Hide instructions' : 'Instructions'}
                  <Icon name={whole ? 'chevronDown' : 'chevronRight'} size={10} />
                </button>
              </div>
              {whole ? <PromptText text={node.prompt} /> : auto.lines.map((l, i) => <p key={i} className="tx-gh-l">{l}</p>)}
            </>
          ) : (
            <PromptText text={node.prompt} />
          )}
          {node.plan === 'plan' && <span className="tx-plan-tag" title="This step only planned. It changed nothing">Plan</span>}
        </div>
        {!live && (
          <span className="tx-you-acts">
            {node.sessionId && (
              <button onClick={() => acts.current.branchHere(node)} title="Branch from here: try something else from this point">
                <Icon name="branch" size={12} />
              </button>
            )}
            {node.parentId && (
              <button onClick={() => acts.current.redo(node)} title="Run this again as a new branch">
                <Icon name="refresh" size={12} />
              </button>
            )}
            <button onClick={() => setUpRepeat({ rootId: rootIdOf(node), branchId: node.branchId, prompt: node.prompt, attachments: node.attachments })} title="Repeat this on a schedule">
              <Icon name="clock" size={12} />
            </button>
            {said && said.t === 'text' && (
              <button onClick={() => navigator.clipboard?.writeText(said.text).then(() => toast('Copied'), () => toast('Could not copy', 'error'))} title="Copy what it said">
                <Icon name="copy" size={12} />
              </button>
            )}
          </span>
        )}
      </div>
      <Attachments list={node.attachments} label={node.prompt} />
      <div className="tx-body">
        {beats.map((b, i) =>
          b.k === 'you' ? (
            <div key={i} className="tx-you-mid-wrap">
              <div className="tx-you tx-you-mid" title={b.unread ? 'Sent. It reads this after what it is doing now' : 'You sent this while it was working'}>
                <span className="tx-caret">›</span>
                <div className="tx-you-text">
                  <PromptText text={b.text} />
                </div>
              </div>
              <Attachments list={b.attachments} label={b.text} />
            </div>
          ) : b.k === 'info' ? (
            <div key={i} className="tx-info">
              {b.text}
            </div>
          ) : b.k === 'say' ? (
            <div key={i} className="tx-say">
              <span className="tx-ico tx-bullet">●</span>
              <div className="tx-md">
                <RunScope.Provider value={`${node.id}:${i}`}>
                  <Md text={b.text} partial={b.partial} />
                </RunScope.Provider>
              </div>
              {!b.partial && (
                <span className="tx-say-acts">
                  <PlanButton step={node} text={b.text} />
                  <SaveButton step={node} text={b.text} />
                </span>
              )}
            </div>
          ) : b.k === 'think' ? (
            <Thinking key={i} text={b.text} />
          ) : b.k === 'plan' ? (
            <PlanList key={i} node={node} />
          ) : b.k === 'note' ? (
            <NoteCallout key={i} b={b} />
          ) : b.k === 'diagram' ? (
            <DiagramCard key={i} d={b.d} src={{ branchId: node.branchId, cwd }} card={{ nodeId: node.id, e: b.e }} />
          ) : b.k === 'shots' ? (
            <ShotRow key={i} ids={b.ids} label={b.label} />
          ) : (
            <div key={i} className="tx-tools">
              {foldLooks(b.list).map((g) =>
                Array.isArray(g) ? <LookFold key={g[0].id} list={g} cwd={cwd} live={live} step={node} /> : <ToolRow key={g.id} e={g} cwd={cwd} live={live} step={node} />,
              )}
            </div>
          ),
        )}
        {awaitsBuild(node, branches[node.branchId]?.headNodeId) && <PlanActs node={node} />}
        {node.pending && (
          <div className="tx-ask">
            <Permission node={node} p={node.pending} />
          </div>
        )}
        {node.error && <StepError node={node} />}
        {live ? (
          <div className="tx-working">
            <span className="tx-star">✻</span> {node.status === 'waiting' ? 'Waiting for you' : 'Working'}{node.slow ? `: ${node.slow}` : node.status !== 'waiting' && doingNow(beats, cwd) ? `: ${doingNow(beats, cwd)}` : ''}… (<Since at={node.createdAt} />
            {node.status === 'waiting' && node.pending && node.pending.toolName !== 'AskUserQuestion' ? ' · y allow · n skip' : ''})
            {node.status !== 'waiting' && (
              <button onClick={() => send({ type: 'stop', nodeId: node.id })} title={hasWaiting(node) ? 'Stop it here and send your waiting message' : 'Stop it here. You can carry on with a new message'}>
                esc to stop
              </button>
            )}
          </div>
        ) : node.cutAt ? (
          <div className="tx-worked">
            <span className="tx-star">✻</span> {node.sessionId ? 'Cut off when Forkspace stopped' : 'Cut off before it began. Start a new agent with the same message'}
            {node.sessionId && (
              <button className="tx-carry" onClick={() => request({ type: 'carryOn', nodeId: node.id }).catch((e) => toast(String(e?.message ?? e)))} title="It picks up from where it was, and checks its last action first">
                Carry on
              </button>
            )}
          </div>
        ) : (
          (node.finishedAt || node.durationMs != null) &&
          node.status !== 'error' && (
            <div className="tx-worked">
              <span className="tx-star">✻</span> {node.status === 'stopped' ? 'Stopped after' : 'Worked for'} {took(node.finishedAt ? node.finishedAt - node.createdAt : node.durationMs!)}
              {tourable(branches[node.branchId], node) && (
                <button className="tx-tour" onClick={() => dispatchEvent(new CustomEvent('forkspace:changes', { detail: { tour: true } }))} title="A guided tour of the code it wrote, one stop at a time, in the order it runs">
                  <Icon name="cap" size={12} /> Walk me through it
                </button>
              )}
            </div>
          )
        )}
      </div>
      <ReviewLine branch={branches[node.branchId]} node={node} since={(at) => <Since at={at} />} />
      {others.length > 0 && (
        <div className="tx-forks">
          <Icon name="branch" size={12} />
          <span>Also tried from here:</span>
          {others.map((k) => (
            <button key={k.id} onClick={() => acts.current.go(k.id)} style={{ ['--branch' as any]: branchColor(k.branchId) }} title={k.prompt}>
              {branches[k.branchId]?.purpose || stepLabel(k)}
            </button>
          ))}
        </div>
      )}
    </section>
    </RunSince.Provider>
  );
}

export type Pick = { id: string; line: boolean; seq: number };

/** A double-click on a message box that should open its chat large: an empty box, or the bare frame
 * around it. Never on words you'd be selecting (typed text, a queued message) or on its buttons. */
/** An agent's chat as the chat shows it, read only, following the newest line: for Constellation's cards. */
export function ChatLog({ tipId, cwd, steps = 2 }: { tipId: string; cwd?: string; steps?: number }) {
  const nodes = useSelect((s) => s.nodes);
  const path = pathTo(nodes, tipId).filter((t) => !t.forPr).slice(-steps);
  useEffect(() => wantFull(path.map((t) => t.id)));
  const acts = useRef<StepActs>({ branchHere: () => {}, redo: () => {}, go: () => {} });
  const box = useRef<HTMLDivElement>(null);
  // Always at the newest line, like the chat while you follow it. When its text grows, not after
  // every redraw: the browser has laid it out by then, so following costs nothing extra.
  useEffect(() => {
    const el = box.current;
    const doc = el?.firstElementChild;
    if (!el || !doc) return;
    el.scrollTop = el.scrollHeight;
    const ro = new ResizeObserver(() => (el.scrollTop = el.scrollHeight));
    ro.observe(doc);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="px sky-px" ref={box} inert>
      <div className="px-doc">
        {path.map((t) => (
          <StepBlock key={t.id} node={t} cwd={cwd} others={[]} acts={acts} />
        ))}
      </div>
    </div>
  );
}

export function opensBig(e: React.MouseEvent) {
  const el = e.target as HTMLElement;
  if (el instanceof HTMLTextAreaElement) return !!el.closest('.composer-box') && !el.value.trim();
  return el.matches('.composer-box, .composer-row');
}

export function AgentPane({
  rootId,
  pinBranch,
  holdAt,
  pick,
  onUnhold,
  onSendBeside,
  onOpenBeside,
  focused,
  canClose,
  solo = false,
  onFocus,
  onClose,
  onAsk,
  onRedo,
  composer,
  card,
  prs,
  win,
  onBig,
  startTip,
}: {
  rootId: string;
  /** Hold this pane on one branch (it was split off to work in parallel). */
  pinBranch?: string;
  /** Held at this step while you read (new work happens beside). */
  holdAt?: string;
  /** What you last opened from outside the pane (the sidebar, a tab). `line`: that very branch, not just the agent. */
  pick?: Pick | null;
  onUnhold: () => void;
  /** Send a message to a step and watch it in a pane beside this one; this pane holds where it is. */
  onSendBeside: (parentId: string, prompt: string, holdAt: string) => void;
  /** Show this step's branch in a pane beside this one. */
  onOpenBeside: (stepId: string) => void;
  focused: boolean;
  canClose: boolean;
  /** The only pane: it fills the page instead of sitting in a card. */
  solo?: boolean;
  onFocus: (tipId: string) => void;
  onClose: () => void;
  /** `fork`: always start a new branch from that step. */
  onAsk: (nodeId: string, prompt: string, fork?: boolean, attachments?: Attachment[]) => void;
  onRedo: (node: TurnNode) => void;
  composer: (target: TurnNode, done: () => void, fork: boolean, beside?: { holdAt: string }) => ReactNode;
  /** This is a pull request's own chat, inside its card: the card has the name and the buttons. */
  card?: PrHere;
  /** The agent's pull requests: whether their cards are on screen, and how to open them. */
  prs?: { shown: boolean; list: PrHere[]; open: (url?: string) => void };
  /** Open this chat in a window of its own over the page (`on`: it is in that window now), and back.
   *  `toggle` and `tip` pass on the branch you picked here, so the chat opens on it in the other place. */
  win?: { on: boolean; toggle: (tipId: string | null) => void; tip?: (tipId: string | null) => void };
  /** A chat with no window toggle of its own (a pull request's): double-clicking its message box opens it large. */
  onBig?: () => void;
  /** Open on this branch (it was on screen where this chat just was), not the newest. */
  startTip?: string | null;
}) {
  const { nodes, branches, boards, home } = useStore();
  const ready = useReady();
  const root = nodes[rootId] as TurnNode | undefined;
  // Which branch this pane follows: the newest, until you pick another.
  const [tipId, setTipId] = useState<string | null>(startTip ?? null);
  const pinnedTip = pinBranch ? turnsOfBranch(nodes, pinBranch).filter((t) => pathTo(nodes, t.id)[0]?.id === rootId).slice(-1)[0] : undefined;
  const held = holdAt && nodes[holdAt] && pathTo(nodes, holdAt)[0]?.id === rootId ? (nodes[holdAt] as TurnNode) : undefined;
  const picked = tipId && nodes[tipId] && pathTo(nodes, tipId)[0]?.id === rootId ? tipId : null;
  // Something you picked (a tab, a step) follows its own line only, never into a branch off it.
  const tip = root ? (held && !tipId ? held : pinnedTip && !tipId ? pinnedTip : picked ? alongLine(nodes, picked) : tipFrom(nodes, rootId)) : null;
  // Its steps' history, if this window was sent them without it (shared/lite.ts).
  useEffect(() => {
    if (tip) wantFull(pathTo(nodes, tip.id).map((t) => t.id));
  });
  const [branchFrom, setBranchFrom] = useState<string | null>(null);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [keeping, setKeeping] = useState<KeepMode | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [runAt, setRunAt] = useState<{ x: number; y: number } | null>(null);
  const previewOn = usePreviewOpen();
  const [teamAt, setTeamAt] = useState<{ x: number; y: number } | null>(null);
  const [memoOpen, setMemoOpen] = useState(false);
  const [savedMenu, setSavedMenu] = useState<{ x: number; y: number } | null>(null);
  // Another agent in this pane starts fresh. A pane that just mounted starts on the branch it was handed.
  const mounted = useRef(false);
  useEffect(() => {
    setTipId(mounted.current ? null : (startTip ?? null));
    mounted.current = true;
    setBranchFrom(null);
    setKeeping(null);
  }, [rootId]);
  useEffect(() => {
    win?.tip?.(tipId);
  }, [tipId]);
  const lastPick = useRef(0);
  // Opened from outside: that very branch. (A pull request's chat opens in its card instead.)
  useLayoutEffect(() => {
    if (card || !pick?.line || !focused || lastPick.current === pick.seq || pathTo(nodes, pick.id)[0]?.id !== rootId) return;
    lastPick.current = pick.seq;
    setTipId(pick.id);
  }, [pick?.seq, focused, !!pick && !!nodes[pick.id]]);

  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  // Long threads open fast: only the last few steps are drawn. Earlier ones come in as you scroll
  // up (or from the button at the top), keeping your place.
  // The first step drawn is held by its id, so new steps arriving at the bottom never push the
  // one you're reading out of view.
  const [extra, setExtra] = useState(0);
  const firstShown = useRef<{ key: string; id: string } | null>(null);
  const pathNow = useRef<TurnNode[]>([]);
  const acts = useRef<StepActs>(null!);
  acts.current = {
    branchHere: (t) => {
      setBranchFrom(t.id);
      wantFork(t.id);
      setTimeout(() => (document.querySelector('.px.focused .px-input textarea') as HTMLTextAreaElement | null)?.focus(), 30);
    },
    redo: onRedo,
    go: (id) => (card ? onOpenBeside(tipFrom(nodes, id).id) : setTipId(tipFrom(nodes, id).id)),
  };
  const keepPlace = useRef<number | null>(null);
  const showEarlier = () => {
    const el = scroller.current;
    const list = pathNow.current;
    const at = list.findIndex((t) => t.id === firstShown.current?.id);
    if (at <= 0 || !firstShown.current) return;
    if (el) keepPlace.current = el.scrollHeight - el.scrollTop;
    firstShown.current = { ...firstShown.current, id: list[drawFrom(list, at, EARLIER)].id };
    setExtra((x) => x + 1);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && keepPlace.current != null) el.scrollTop = el.scrollHeight - keepPlace.current;
    keepPlace.current = null;
  }, [extra]);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    follow.current = true;
    setAway(false);
  }, [rootId, tip?.branchId]);
  useEffect(() => {
    const el = scroller.current;
    const doc = el?.querySelector(':scope > .px-doc');
    if (!el || !doc) return;
    const ro = new ResizeObserver(() => follow.current && (el.scrollTop = el.scrollHeight));
    ro.observe(doc);
    return () => ro.disconnect();
  }, [rootId]);
  // Where you're reading: the block at the top of the view, and how far down it sits.
  const anchor = useRef<{ el: Element; off: number } | null>(null);
  const markAnchor = () => {
    const sc = scroller.current;
    if (!sc) return;
    const r = sc.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + Math.min(80, r.width / 3), r.top + 12);
    const el = hit?.closest('li, p, tr, pre, h1, h2, h3, .tx-tool, .tx-you, .tx-say, .sa-head, .tx-worked, .tx-step');
    if (el && sc.contains(el)) anchor.current = { el, off: el.getBoundingClientRect().top - r.top };
  };
  // The ask you're reading the answer to, pinned at the top once its own line has scrolled past.
  // The next ask pushes it up as it arrives, then takes its place.
  const [pin, setPin] = useState<{ id: string; push: number } | null>(null);
  const pinBox = useRef<HTMLDivElement>(null);
  const measurePin = () => {
    const sc = scroller.current;
    if (!sc) return;
    const top = sc.getBoundingClientRect().top;
    const steps = [...sc.querySelectorAll<HTMLElement>(':scope > .px-doc > .tx-step')];
    const i = steps.findIndex((s) => {
      const r = s.getBoundingClientRect();
      return r.top < top && r.bottom > top;
    });
    const you = i >= 0 ? steps[i].querySelector('.tx-you') : null;
    if (!you || you.getBoundingClientRect().bottom > top + 4) return setPin((p) => (p ? null : p));
    const h = pinBox.current?.offsetHeight ?? 40;
    const next = steps[i + 1]?.getBoundingClientRect().top;
    const push = next === undefined ? 0 : Math.min(0, Math.round(next - top - h - 6));
    const id = steps[i].dataset.step!;
    setPin((p) => (p?.id === id && p.push === push ? p : { id, push }));
  };
  useEffect(() => setPin(null), [rootId, tip?.branchId]);
  // The last thing you sent, and whether it's out of view: a button at the bottom takes you back to it.
  const [youAway, setYouAway] = useState(false);
  const lastYou = () => {
    // Steps Forkspace started itself (a GitHub fix, a review's findings, a team round) aren't yours.
    const steps = [...(scroller.current?.querySelectorAll<HTMLElement>(':scope > .px-doc > .tx-step') ?? [])].filter((s) => {
      const n = nodes[s.dataset.step ?? ''] as TurnNode | undefined;
      return n && !byForkspace(n);
    });
    const yours = steps.length ? steps[steps.length - 1].querySelectorAll<HTMLElement>('.tx-you') : [];
    return yours.length ? yours[yours.length - 1] : null;
  };
  const toLastYou = () => {
    const you = lastYou();
    if (!you) return;
    follow.current = false;
    you.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  useEffect(() => setYouAway(false), [rootId, tip?.branchId]);
  // A trackpad sends several scroll events a frame. Whether you're at the end is known at once (so a
  // growing chat never pulls you back down); what needs the page measured is done once a frame.
  const scrollFrame = useRef<number | null>(null);
  useEffect(() => () => void (scrollFrame.current != null && cancelAnimationFrame(scrollFrame.current)), []);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    follow.current = atEnd;
    setAway(!atEnd);
    if (scrollFrame.current == null)
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = null;
        afterScroll();
      });
  };
  const afterScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const you = lastYou()?.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    // Only once it's above you: the button points up.
    setYouAway(!!you && you.bottom < view.top + 8);
    if (el.scrollTop < 300 && hiddenSteps > 0 && keepPlace.current == null) showEarlier();
    markAnchor();
    measurePin();
  };
  // The pane got narrower or wider (a split, the sidebar): keep that same block where it was.
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    let w = sc.clientWidth;
    const ro = new ResizeObserver(() => {
      if (sc.clientWidth === w) return;
      w = sc.clientWidth;
      const a = anchor.current;
      if (follow.current || !a || !a.el.isConnected) return;
      const now = a.el.getBoundingClientRect().top - sc.getBoundingClientRect().top;
      sc.scrollTop += now - a.off;
    });
    ro.observe(sc);
    return () => ro.disconnect();
  }, [rootId]);

  const row = useMemo(() => (root ? threadsOf(nodes, branches, boards, ready, root.boardId).find((t) => t.root.id === rootId) : undefined), [nodes, branches, boards, ready, rootId]);

  // Jump to the newest output and keep following it.
  const toBottom = () => {
    follow.current = true;
    setAway(false);
    requestAnimationFrame(() => {
      const el = scroller.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  };
  // A new step (you sent something, or it started the next one): go to it.
  // If you've scrolled up to read, a new step doesn't pull you down; "Latest" shows instead.
  useEffect(() => {
    if (!tip?.id) return;
    if (follow.current) toBottom();
    else setAway(true);
  }, [tip?.id]);
  // Opening an agent puts the cursor in its box, ready to type.
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focused) return;
    const a = document.activeElement as HTMLElement | null;
    // Typing somewhere else (still on the page)? Leave it there.
    if (a && a.isConnected && a !== document.body && a.closest('input, textarea, [contenteditable], .cm-editor, .xterm') && !box.current?.contains(a) && !a.closest('.rd-new')) return;
    const t = setTimeout(() => (box.current?.querySelector('.px-input textarea') as HTMLTextAreaElement | null)?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [rootId, focused, !!tip]);
  // Showing a sub-agent: stay there instead of following the bottom.
  useEffect(() => {
    const on = (ev: Event) => {
      if (!box.current?.querySelector(`[data-tool="${CSS.escape((ev as CustomEvent<string>).detail)}"]`)) return;
      follow.current = false;
      setAway(true);
    };
    addEventListener('forkspace:show-tool', on, true);
    return () => removeEventListener('forkspace:show-tool', on, true);
  }, []);
  // Keys for the focused pane: Esc stops a working agent (box empty), Y / A / N answer a permission.
  const keys = useRef<{ live?: TurnNode; pending?: TurnNode; scripts?: RunScript[]; run?: (s: RunScript) => void }>({});
  // In a text box they work only from this pane's own empty box. The keys are in keys.ts.
  const freeToAnswer = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (!typingIn(el)) return true;
    return !!box.current?.contains(el) && el.tagName === 'TEXTAREA' && !(el as HTMLTextAreaElement).value.trim();
  };
  const answer = (decision: 'allow' | 'always' | 'skip') => (e: KeyboardEvent) => {
    const { pending } = keys.current;
    const p = pending?.pending;
    if (!p || p.toolName === 'AskUserQuestion' || !freeToAnswer(e) || (decision === 'always' && !p.canAlways)) return false;
    send({ type: 'permission', nodeId: pending!.id, requestId: p.requestId, decision });
  };
  useKeys(
    {
      'agent.stop': (e) => {
        const { live } = keys.current;
        if (!live || live.status !== 'running' || !freeToAnswer(e) || escTaken(e)) return false;
        send({ type: 'stop', nodeId: live.id });
        toast(hasWaiting(live) ? 'Stopping. Your waiting message goes next.' : 'Stopped. Send a message to carry on.');
      },
      'question.allow': answer('allow'),
      'question.always': answer('always'),
      'question.skip': answer('skip'),
      // ⌥1 to ⌥9: the project's run buttons, in this agent's terminal. Not inside a terminal or the code editor.
      ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
          `run.${n}`,
          (e: KeyboardEvent) => {
            const s = keys.current.scripts?.[n - 1];
            if (!s || (e.target as HTMLElement)?.closest?.('.cm-editor, .xterm')) return false;
            keys.current.run?.(s);
          },
        ]),
      ),
    },
    { prio: 10, on: focused },
  );

  const diffAll = useMemo(() => diffTotals(nodes), [nodes]);
  if (!root || !tip) return <div className="px px-gone">This agent was deleted.</div>;
  const board = boards.find((b) => b.id === root.boardId);
  const full = pathTo(nodes, tip.id);
  const from = root.startAt ? full.findIndex((t) => t.id === root.startAt) : -1;
  const whole = from > 0 ? full.slice(from) : full;
  // Each line shows its own steps: a branch starts where it split off, main ends where it does.
  const mainId = root.branchId;
  const path = tip.branchId === mainId ? whole : whole.filter((t) => t.branchId === tip.branchId);
  pathNow.current = path;
  const windowKey = `${root.id}:${tip.branchId}`;
  if (firstShown.current?.key !== windowKey || !path.some((t) => t.id === firstShown.current!.id)) {
    const from = path[drawFrom(path, path.length, FIRST_STEPS)];
    firstShown.current = from ? { key: windowKey, id: from.id } : null;
  }
  const hiddenSteps = Math.max(0, path.findIndex((t) => t.id === firstShown.current?.id));
  const splitFrom = path[0]?.parentId && path[0].branchId !== mainId ? (nodes[path[0].parentId] as TurnNode | undefined) : undefined;
  const pathIds = new Set(full.map((t) => t.id));
  const cwd = branches[tip.branchId]?.cwd;
  const gitBranch = branches[tip.branchId]?.gitBranch;
  // This line's own changes, counted by the server from the same diff the Changes window shows.
  const own = branches[tip.branchId]?.changes;
  const diff = own ? (own.files ? { ins: own.insertions, del: own.deletions } : undefined) : diffAll.get(root.id);
  const folder = board ? (home ? board.cwd.replace(home, '~') : board.cwd) : '';
  const live = path.find(isLive);
  const scripts = board?.runScripts ?? [];
  const runScript = (s: RunScript) => runInTerminal(tip.branchId, `run:${root.id}`, s.cmd, `script:${s.name}`);
  keys.current = { live, pending: path.find((t) => t.pending), scripts, run: runScript };
  const kind = row ? statusKind(row) : 'ready';
  const target = (branchFrom && (nodes[branchFrom] as TurnNode | undefined)) || tip;
  const savedHere = savedFrom(nodes, rootId);
  // Pull requests have their cards; tabs are for branches you made.
  const inCards = new Set((prs?.list ?? []).map((p) => p.line?.branchId));
  const allLines = branchLines(nodes, branches, root).filter((l) => !inCards.has(l.id));
  // A closed tab stays away unless you're on it or it's working.
  const lines = allLines.filter((l) => l.main || !branches[l.id]?.closed || l.id === tip.branchId || l.state);
  const closedLines = allLines.filter((l) => !lines.includes(l));
  const branchCount = lines.length;
  // In the main chat, only while their cards are hidden: the ones that need you.
  const prCount = prs?.list.filter((p) => p.pr.state === 'OPEN').length ?? 0;
  const prBars = card ? [card] : prs && !prs.shown ? prs.list.filter(prNeeds).slice(0, 3) : [];
  const openLine = (l: Line) => {
    if (branches[l.id]?.closed) send({ type: 'closeBranch', branchId: l.id, closed: false });
    if (l.head) (setTipId(l.head), onFocus(l.head));
  };
  // Close a tab: its steps stay. If you were on it, go back to where it split off.
  const closeLine = (l: Line) => {
    send({ type: 'closeBranch', branchId: l.id, closed: true });
    if (l.id !== tip.branchId) return;
    const first = whole.find((t) => t.branchId === l.id);
    const back = first?.parentId ?? lines.find((x) => x.main)?.head;
    if (back) setTipId(back);
  };
  const lineBeside = (l: Line) => {
    if (!l.head) return;
    if (branches[l.id]?.closed) send({ type: 'closeBranch', branchId: l.id, closed: false });
    // This pane keeps the line it's on; the other opens next to it.
    setTipId(tip.id);
    onOpenBeside(l.head);
  };
  const items: MenuItem[] = [
    ...(!live && tip.sessionId ? [{ label: 'Adversarial review', icon: 'swords' as const, onClick: () => (onFocus(tip.id), composerInsert(CHALLENGE, box.current)) }] : []),
    ...(board && branches[tip.branchId] && !(branches[tip.branchId]!.team || branches[tip.branchId]!.teamNext) ? [{ label: 'Team mode…', icon: 'agents' as const, onClick: () => menu && setTeamAt({ x: menu.x - 300, y: menu.y }) }] : []),
    'sep',
    { label: root.memo || memoOpen ? 'Edit the note' : 'Add a note', icon: 'note', onClick: () => (setMemoOpen(true), setTimeout(editMemo, 30)) },
    { label: 'Repeat on a schedule…', icon: 'clock', onClick: () => repeatThread(nodes, rootId) },
    ...(board
      ? [
          'sep' as const,
          // The adversary already has its own line at the top: Adversarial review.
          ...(board.subagents ?? []).filter((a) => a.name !== 'adversary').map((a) => ({
            label: `Ask ${a.name}…`,
            icon: (a.name === 'adversary' ? 'swords' : 'agents') as 'swords' | 'agents',
            onClick: () => {
              composerInsert(`Have the ${a.name} sub-agent `, box.current);
              setTimeout(() => (box.current?.querySelector('.px-input textarea') as HTMLTextAreaElement | null)?.focus(), 30);
            },
          })),
          { label: 'Helper agents…', icon: 'agents' as const, onClick: () => dispatchEvent(new CustomEvent('forkspace:subagents', { detail: board.id })) },
          'sep' as const,
        ]
      : []),
    { label: 'Copy what you asked first', icon: 'copy', onClick: () => navigator.clipboard?.writeText(root.prompt).then(() => toast('Copied')) },
    ...(branchCount > 1
      ? [
          'sep' as const,
          ...lines.map((l) => ({
            label: l.name,
            icon: (l.id === tip.branchId ? 'check' : l.main ? 'chat' : 'branch') as 'check' | 'branch' | 'chat',
            hint: l.id === tip.branchId ? 'showing' : undefined,
            onClick: () => openLine(l),
          })),
        ]
      : []),
    ...(closedLines.length
      ? [
          'sep' as const,
          ...closedLines.map((l) => ({ label: `Reopen ${l.name}`, icon: 'branch' as const, hint: 'closed', onClick: () => openLine(l) })),
        ]
      : []),
    ...(canClose ? ['sep' as const, { label: 'Close this pane', icon: 'x' as const, onClick: onClose }] : []),
  ];

  const alsoNames = (branches[tip.branchId]?.also ?? []).map((a) => boards.find((b) => b.id === a.boardId)?.name).filter((n): n is string => !!n);
  return (
    <PrLink.Provider value={branches[tip.branchId]?.prLine ? prsOf(prOwner(branches, tip.branchId)).find((p) => p.number === tip.forPr) : branches[tip.branchId]?.pr}>
    <TaskShell rootId={root.id} branchId={tip.branchId} boardId={root.boardId}>
      <section ref={box} className={`px ${card ? 'in-card' : ''} ${solo ? 'solo' : ''} ${focused ? 'focused' : ''} k-${kind}`} onMouseDown={() => !focused && onFocus(tip.id)}>
        {!card && (
        <header className="px-head">
          {/* Alone, the tab above already says its name: this line says where it works instead. */}
          {!solo && <ClaudeMark size={14} />}
          <b className="px-title" title={taskName(root)}>
            {taskName(root)}
          </b>
          {board && !board.home && !solo && <span className="px-proj">{board.name}</span>}
          {board && solo && (
            <span className="px-crumb" title={`${folder}${cwd && cwd !== board.cwd ? `\nThis agent works in ${cwd}` : ''}`}>
              <span className="px-crumb-dir ellipsis">{folder.split('/').filter(Boolean).pop()}</span>
              {gitBranch && (
                <>
                  <Icon name="branch" size={11} />
                  <span className="px-crumb-br ellipsis">{gitBranch}</span>
                </>
              )}
              {alsoNames.length > 0 && <span className="px-crumb-also ellipsis" title={`Also works in ${alsoNames.join(', ')}`}>+ {alsoNames.join(', ')}</span>}
            </span>
          )}
          {board && branches[tip.branchId] && (branches[tip.branchId]!.team || branches[tip.branchId]!.teamNext) && <TeamTabChip board={board} branch={branches[tip.branchId]!} />}
          {board && teamAt && branches[tip.branchId] && <TeamModePop board={board} branch={branches[tip.branchId]!} at={teamAt} onClose={() => setTeamAt(null)} onSettings={() => dispatchEvent(new CustomEvent('forkspace:board-settings', { detail: board.id }))} />}
          <SummaryChip branchId={root.branchId} />
          <span className="spacer" />
          {/* What it changed: the lines, then its pull requests. One chip, two doors. */}
          {diff && (
            <span className="px-work">
              {diff && (
                <button className="px-diff" onClick={() => dispatchEvent(new CustomEvent('forkspace:changes'))} title="See what changed (])">
                  {diff.ins > 0 && <span className="add">+{diff.ins}</span>}
                  {diff.del > 0 && <span className="del">−{diff.del}</span>}
                </button>
              )}

            </span>
          )}
          {held && (
            <button className="px-held" onClick={onUnhold} title="This pane is held here while other work runs beside it. Click to follow the latest again.">
              <Icon name="pin" size={11} />
              <span className="px-lbl">Held · follow latest</span>
            </button>
          )}
          {savedHere.length > 0 && (
            <button
              className="px-saved"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setSavedMenu({ x: r.left, y: r.bottom + 4 });
              }}
              title={`${savedHere.length} saved from this agent. Click to open one`}
              aria-label={`${savedHere.length} saved`}
            >
              <Icon name="bookmark" size={12} fill="currentColor" />
              <span>{savedHere.length}</span>
              {savedHere.some((n) => n.review === 'todo') && <span className="px-saved-dot" />}
            </button>
          )}
          {row && !live && <KeepButton row={row} tip={tip} onKeep={setKeeping} />}
          {live && (
            <span className={`px-state k-${kind}`} title={live.status === 'waiting' ? 'Needs you' : 'Working'}>
              {live.status === 'waiting' ? <span className="px-needs">Needs you</span> : <span className="tx-spin" />}
            </span>
          )}
          {!win?.on && (
            <button className={`px-btn ${previewOn ? 'on' : ''}`} onClick={togglePreview} title={`${previewOn ? 'Hide the preview' : 'Preview your app'}${hintOf('preview.toggle') ? ` (${hintOf('preview.toggle')})` : ''}`} aria-label="Preview" aria-pressed={previewOn}>
              <Icon name="globe" size={13} />
            </button>
          )}
          {win && (
            <button className="px-btn" onClick={() => win.toggle(tipId)} title={win.on ? 'Back to the page. The chat goes on (Esc)' : 'Open this chat in its own window'} aria-label={win.on ? 'Close the window' : 'Open in its own window'}>
              <Icon name={win.on ? 'shrink' : 'expand'} size={12} />
            </button>
          )}
          {scripts.length > 0 && (
            <button
              className="px-btn"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setRunAt({ x: r.right, y: r.bottom + 4 });
              }}
              title="Run a project script in this agent's terminal"
              aria-label="Run a script"
            >
              <Icon name="play" size={12} />
            </button>
          )}
          <button
            className="px-btn"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.right, y: r.bottom + 4 });
            }}
            title="More"
            aria-label="More"
          >
            <Icon name="more" size={14} />
          </button>
          {canClose && (
            <button className="px-btn" onClick={onClose} title="Close this pane (the agent keeps going)" aria-label="Close pane">
              <Icon name="x" size={12} />
            </button>
          )}
        </header>
        )}
        {!card && prs && !prs.shown && <PrStrip list={prs.list} onOpen={prs.open} />}
        {!card && branchCount > 1 && (
          <nav className="px-lines" aria-label="Main thread and branches">
            {lines.map((l) => (
              <div
                key={l.id}
                className={`px-line ${l.id === tip.branchId ? 'on' : ''} ${l.main ? 'is-main' : ''}`}
                style={{ ['--branch' as any]: branchColor(l.id) }}
                onContextMenu={(e) => (e.preventDefault(), setTabMenu({ x: e.clientX, y: e.clientY, id: l.id }))}
                onAuxClick={(e) => e.button === 1 && !l.main && closeLine(l)}
              >
                <button
                  className="px-line-go"
                  onClick={(e) => ((e.metaKey || e.ctrlKey) && !l.main ? lineBeside(l) : openLine(l))}
                  title={l.main ? 'The main thread' : `Branch: ${l.name}\nSplit off ${l.fromName === 'Main' ? 'the main thread' : `“${l.fromName}”`} after step ${l.atStep}\n⌘-click to open beside`}
                  aria-current={l.id === tip.branchId ? 'page' : undefined}
                >
                  <Icon name={l.main ? 'chat' : 'branch'} size={11} />
                  <span className="ellipsis">{l.name}</span>
                  {l.state === 'working' ? <span className="tx-spin" /> : l.state === 'waiting' ? <span className="px-line-dot" title="Needs you" /> : null}
                </button>
                {!l.main && (
                  <button className="px-line-x" onClick={() => closeLine(l)} title="Close this tab. Its steps are kept" aria-label={`Close ${l.name}`}>
                    <Icon name="x" size={10} />
                  </button>
                )}
              </div>
            ))}
          </nav>
        )}
        {!card && (root.memo || memoOpen) && (
          <div className="px-memo">
            <TaskMemo key={root.id} root={root} />
          </div>
        )}
        {branches[tip.branchId]?.team && <TeamCard key={tip.branchId} branch={branches[tip.branchId]!} />}
        <div className="px-scroll" ref={scroller} onScroll={onScroll}>
          {(() => {
            const t = pin && path.find((x) => x.id === pin.id);
            if (!t) return null;
            const goTo = () => {
              const sc = scroller.current;
              const el = sc?.querySelector(`.tx-step[data-step="${t.id}"]`);
              if (!sc || !el) return;
              follow.current = false;
              sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8;
            };
            return (
              <div className="px-pin-at">
                <div ref={pinBox} className="px-pin" style={{ transform: `translateY(${pin.push}px)` }} onClick={goTo} title="Go to this ask">
                  <span className="tx-caret">›</span>
                  <span className="px-pin-text">{(fromGitHub(t)?.lines.join(' ') ?? t.prompt).replace(/<([A-Za-z_][\w.-]*)(\s[^>]*)?>[\s\S]*?<\/\1>/g, ' [pasted] ').replace(/\s+/g, ' ').trim()}</span>
                </div>
              </div>
            );
          })()}
          <div className="px-doc">
            {hiddenSteps > 0 && (
              <button className="px-earlier" onClick={showEarlier}>
                <Icon name="chevronUp" size={11} /> {hiddenSteps} earlier step{hiddenSteps === 1 ? '' : 's'}
              </button>
            )}
            {path.slice(hiddenSteps).map((t, i) => (
              <Fragment key={t.id}>
              {!card && i + hiddenSteps === 0 && splitFrom && (
                <button className="px-from" style={{ ['--branch' as any]: branchColor(tip.branchId) }} onClick={() => (inCards.has(splitFrom.branchId) ? prs!.open(branches[splitFrom.branchId]?.prLine?.url) : setTipId(splitFrom.id))} title="Open the line this branch came from">
                  <Icon name="branch" size={11} /> Branched from {lines.find((l) => l.id === splitFrom.branchId)?.name ?? branches[splitFrom.branchId]?.purpose ?? 'Main'} after “{stepLabel(splitFrom)}”
                </button>
              )}
              <StepBlock
                key={t.id}
                node={t}
                cwd={cwd}
                others={childrenOf(nodes, t.id).filter((k) => !pathIds.has(k.id) && !k.forPr)}
                acts={acts}
              />
              </Fragment>
            ))}
          </div>
          <PaneAsk scroller={scroller} steps={path} onBranch={(nodeId, p, atts) => onAsk(nodeId, p, true, atts)} />
        </div>
        <div
          className="px-input"
          onKeyDownCapture={(e) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName === 'TEXTAREA' && toBottom()}
          onDoubleClick={(e) => opensBig(e) && (win ? !win.on && win.toggle(tipId) : onBig?.())}
        >
          {(away || youAway) && (
            <div className="px-jumps">
              {youAway && (
                <button className="px-lastyou" onClick={toLastYou} title="Scroll to the last message you sent">
                  <Icon name="chevronUp" size={12} /> Your last message
                </button>
              )}
              {away && (
                <button className="px-latest" onClick={() => ((follow.current = true), scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight), setAway(false))}>
                  <Icon name="chevronDown" size={12} /> Latest
                </button>
              )}
            </div>
          )}
          {branchFrom && (
            <div className="px-branching" style={{ ['--branch' as any]: branchColor(target.branchId) }}>
              <Icon name="branch" size={11} />
              New branch from “{stepLabel(target)}”. It opens as a new tab.
              <button onClick={() => (setBranchFrom(null), wantFork(null))}>Cancel</button>
            </div>
          )}
          {prBars.map((p) => (
            <PrNeed key={p.pr.url} at={p} here={!!card} onOpen={() => prs?.open(p.pr.url)} onSay={(text) => (toBottom(), onAsk(tip.id, text))} />
          ))}
          {!card && <RepeatLine rootId={rootId} />}
          {composer(target, () => (setBranchFrom(null), wantFork(null)), !!branchFrom)}
        </div>
        {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} right />}
        {runAt && (
          <ContextMenu
            x={runAt.x}
            y={runAt.y}
            right
            onClose={() => setRunAt(null)}
            items={scripts.map((s, i) => ({ label: s.name, icon: 'play' as const, hint: i < 9 ? hintOf(`run.${i + 1}`) : undefined, onClick: () => runScript(s) }))}
          />
        )}
        {tabMenu &&
          (() => {
            const l = lines.find((x) => x.id === tabMenu.id);
            if (!l) return null;
            const its: MenuItem[] = [
              { label: 'Open', icon: l.main ? 'chat' : 'branch', onClick: () => openLine(l) },
              { label: 'Open beside', icon: 'split', hint: '⌘-click', onClick: () => lineBeside(l) },
              ...(!l.main ? ['sep' as const, { label: 'Close tab', icon: 'x' as const, hint: 'steps kept', onClick: () => closeLine(l) }] : []),
            ];
            return <ContextMenu x={tabMenu.x} y={tabMenu.y} items={its} onClose={() => setTabMenu(null)} />;
          })()}
        {savedMenu && (
          <ContextMenu
            x={savedMenu.x}
            y={savedMenu.y}
            items={savedHere.map((n) => ({
              label: (n.text.split('\n').find((l) => l.trim()) ?? 'Saved').replace(/^#+\s*/, '').slice(0, 60),
              icon: n.review === 'todo' ? ('bookmark' as const) : ('check' as const),
              hint: n.review === 'todo' ? 'to review' : 'reviewed',
              onClick: () => openNote(n.id),
            }))}
            onClose={() => setSavedMenu(null)}
          />
        )}
        {keeping && <KeepSheet root={root} tip={tip} start={keeping} onClose={() => setKeeping(null)} onAsk={(p) => onAsk(tip.id, p)} />}
      </section>
    </TaskShell>
    </PrLink.Provider>
  );
}

/** A thread's main line and its branches, in the order they were made: name, where each split off, and how it's doing. */
type Line = { id: string; main: boolean; name: string; head?: string; fromName?: string; atStep?: number; state?: 'working' | 'waiting' };
function branchLines(nodes: Record<string, AnyNode>, branches: Record<string, Branch | undefined>, root: TurnNode | undefined): Line[] {
  if (!root) return [];
  const first = new Map<string, TurnNode>();
  const all: TurnNode[] = [];
  for (const n of Object.values(nodes)) {
    if (n.kind !== 'turn' || pathTo(nodes, n.id)[0]?.id !== root.id) continue;
    all.push(n);
    const f = first.get(n.branchId);
    if (!f || n.createdAt < f.createdAt) first.set(n.branchId, n);
  }
  const ids = [...first.keys()].sort((a, b) => (a === root.branchId ? -1 : b === root.branchId ? 1 : first.get(a)!.createdAt - first.get(b)!.createdAt));
  const name = (id: string) => (id === root.branchId ? 'Main' : branches[id]?.purpose || stepLabel(first.get(id)!));
  return ids.map((id) => {
    const f = first.get(id)!;
    const parent = f.parentId ? (nodes[f.parentId] as TurnNode | undefined) : undefined;
    const mine = all.filter((t) => t.branchId === id);
    const live = mine.find(isLive);
    return {
      id,
      main: id === root.branchId,
      name: name(id),
      head: branches[id]?.headNodeId ?? mine.sort((a, b) => b.createdAt - a.createdAt)[0]?.id,
      fromName: parent ? name(parent.branchId) : undefined,
      atStep: parent ? pathTo(nodes, parent.id).length : undefined,
      state: live ? (live.status === 'waiting' ? 'waiting' : 'working') : undefined,
    };
  });
}

/** The latest step on this step's own line: follows replies on the same branch, never into a branch off it. */
function alongLine(nodes: Record<string, AnyNode>, id: string): TurnNode {
  let cur = nodes[id] as TurnNode;
  for (;;) {
    const next = childrenOf(nodes, cur.id).find((k) => k.branchId === cur.branchId);
    if (!next) return cur;
    cur = next;
  }
}
