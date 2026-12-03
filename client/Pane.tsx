import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TurnNode } from '../shared/types.ts';
import { wantFork } from './Composer.tsx';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { Icon } from './icons.tsx';
import { ClaudeMark, ToolMark } from './marks.tsx';
import { TaskMemo, editMemo } from './Memo.tsx';
import { Md, Permission, branchColor, toolSummary } from './nodes.tsx';
import { KeepButton, KeepSheet, stepLabel, type KeepMode } from './Reader.tsx';
import { useReady } from './review.ts';
import { RunButton, TaskShell } from './RunBox.tsx';
import { Attachments } from './Shots.tsx';
import { beatsOf, planOf, type Tool } from './StepStory.tsx';
import { taskName, threadsOf } from './status.ts';
import { send, toast, useStore } from './store.ts';
import { TagPicker } from './Tags.tsx';
import { editsOf } from './ToolDiff.tsx';
import { childrenOf, isLive, pathTo } from './tree.ts';
import { useTick } from './ui.tsx';
import { StatusIcon, statusKind, tipFrom } from './Workspace.tsx';

// One agent, shown the way a terminal shows it: what you asked on a shaded line, then each
// thing it said or did as one line with its result under it, edits as red and green lines, and
// how long it worked. A one-line header above, the prompt below. Panes sit side by side.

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
      return `Read ${lines(out).length} lines`;
    case 'Grep':
    case 'Glob': {
      const n = out ? lines(out).filter((l) => l.trim()).length : 0;
      return n ? `Found ${n}` : 'Nothing found';
    }
    case 'TodoWrite':
      return 'Updated the plan';
    default: {
      const ls = lines(out).filter((l) => l.trim());
      if (!ls.length) return 'Done, no output';
      const last = ls[ls.length - 1].trim();
      return ls.length > 1 ? `${last.slice(0, 120)}  (+${ls.length - 1} lines)` : last.slice(0, 140);
    }
  }
}

/** Edits as a terminal shows them: removed lines red, added lines green. Long ones fold. */
function InlineDiff({ e }: { e: Tool }) {
  const [all, setAll] = useState(false);
  const ed = editsOf(e);
  if (!ed) return null;
  // Lines both sides share at the start and end are context, not changes; keep two of each.
  const rows: { k: '-' | '+' | ' '; t: string }[] = [];
  for (const p of ed.pairs) {
    const a = p.before ? lines(p.before) : [];
    const b = p.after ? lines(p.after) : [];
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    for (const l of a.slice(Math.max(0, head - 2), head)) rows.push({ k: ' ', t: l });
    for (const l of a.slice(head, a.length - tail)) rows.push({ k: '-', t: l });
    for (const l of b.slice(head, b.length - tail)) rows.push({ k: '+', t: l });
    for (const l of a.slice(a.length - tail, a.length - tail + 2)) rows.push({ k: ' ', t: l });
  }
  const MAX = 14;
  const shown = all ? rows : rows.slice(0, MAX);
  return (
    <div className="tx-diff">
      {shown.map((r, i) => (
        <div key={i} className={`tx-dl ${r.k === '-' ? 'del' : r.k === '+' ? 'add' : 'same'}`}>
          <span className="tx-dk">{r.k}</span>
          <span>{r.t || ' '}</span>
        </div>
      ))}
      {rows.length > MAX && (
        <button className="tx-more" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `… ${rows.length - MAX} more lines`}
        </button>
      )}
    </div>
  );
}

function ToolRow({ e, cwd, live }: { e: Tool; cwd?: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  const arg = toolSummary(e.name, e.input);
  const shortArg = cwd ? arg.split(cwd + '/').join('').split(cwd).join('.') : arg;
  const pending = e.result == null;
  const cmd = e.name === 'Bash' ? String((e.input as any)?.command ?? '') : '';
  const state = pending ? (live ? 'run' : 'stop') : e.isError ? 'err' : 'ok';
  const res = outcome(e);
  return (
    <div className={`tx-tool s-${state}`}>
      <button className="tx-tool-line" onClick={() => setOpen(!open)} title={open ? 'Hide the output' : 'Show the output'}>
        <span className="tx-ico">{state === 'run' ? <span className="tx-spin" /> : <ToolMark e={e} size={13} />}</span>
        <b>{e.name.startsWith('mcp__') ? e.name.split('__').slice(1).join(' ') : e.name}</b>
        {shortArg && <span className="tx-arg">({shortArg})</span>}
        {cmd.trim() && <RunButton cmd={cmd} className="tx-run" />}
      </button>
      {res && (
        <div className="tx-res">
          <span className="tx-elbow">⎿</span>
          <span className={e.isError ? 'err' : ''}>{res}</span>
        </div>
      )}
      {!open && editsOf(e) && <InlineDiff e={e} />}
      {open && (
        <div className="tx-out">
          {editsOf(e) ? <InlineDiff e={e} /> : null}
          {cmd && <pre>{cmd}</pre>}
          {!editsOf(e) && !cmd && <pre>{JSON.stringify(e.input, null, 2)}</pre>}
          {e.result != null && !editsOf(e) && <pre className={e.isError ? 'err' : ''}>{e.result.slice(-6000)}</pre>}
        </div>
      )}
    </div>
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

/** A live clock for the working line. */
function Since({ at }: { at: number }) {
  useTick();
  return <>{took(Date.now() - at)}</>;
}

function StepBlock({
  node,
  cwd,
  others,
  onBranchHere,
  onRedo,
  onGo,
}: {
  node: TurnNode;
  cwd?: string;
  others: TurnNode[];
  onBranchHere: () => void;
  onRedo: () => void;
  onGo: (id: string) => void;
}) {
  const { branches } = useStore();
  const live = isLive(node);
  const beats = beatsOf(node);
  const said = [...node.events].reverse().find((e) => e.t === 'text' && e.text.trim());
  return (
    <section className={`tx-step st-${node.status}`} data-step={node.id}>
      <div className="tx-you">
        <span className="tx-caret">›</span>
        <div className="tx-you-text">{node.prompt}</div>
        {!live && (
          <span className="tx-you-acts">
            {node.sessionId && (
              <button onClick={onBranchHere} title="Branch from here: try something else from this point">
                <Icon name="branch" size={12} />
              </button>
            )}
            {node.parentId && (
              <button onClick={onRedo} title="Run this again as a new branch">
                <Icon name="refresh" size={12} />
              </button>
            )}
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
          b.k === 'say' ? (
            <div key={i} className="tx-say">
              <span className="tx-ico tx-bullet">●</span>
              <div className="tx-md">
                <Md text={b.text} partial={b.partial} />
              </div>
            </div>
          ) : b.k === 'think' ? (
            <Thinking key={i} text={b.text} />
          ) : b.k === 'plan' ? (
            <PlanList key={i} node={node} />
          ) : (
            b.list.map((e) => <ToolRow key={e.id} e={e} cwd={cwd} live={live} />)
          ),
        )}
        {node.pending && (
          <div className="tx-ask">
            <Permission node={node} p={node.pending} />
          </div>
        )}
        {node.error && (
          <div className="tx-err">
            <span className="tx-ico">✗</span>
            {node.error}
          </div>
        )}
        {live ? (
          <div className="tx-working">
            <span className="tx-star">✻</span> {node.status === 'waiting' ? 'Waiting for you' : 'Working'}… (<Since at={node.createdAt} />)
            {node.status !== 'waiting' && (
              <button onClick={() => send({ type: 'stop', nodeId: node.id })} title="Stop it here. You can carry on with a new message">
                stop
              </button>
            )}
          </div>
        ) : (
          node.durationMs != null &&
          node.status !== 'error' && (
            <div className="tx-worked">
              <span className="tx-star">✻</span> {node.status === 'stopped' ? 'Stopped after' : 'Worked for'} {took(node.durationMs)}
            </div>
          )
        )}
      </div>
      {others.length > 0 && (
        <div className="tx-forks">
          <Icon name="branch" size={12} />
          <span>Also tried from here:</span>
          {others.map((k) => (
            <button key={k.id} onClick={() => onGo(k.id)} style={{ ['--branch' as any]: branchColor(k.branchId) }} title={k.prompt}>
              {branches[k.branchId]?.purpose || stepLabel(k)}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function AgentPane({
  rootId,
  focused,
  canClose,
  onFocus,
  onClose,
  onAsk,
  onRedo,
  composer,
}: {
  rootId: string;
  focused: boolean;
  canClose: boolean;
  onFocus: (tipId: string) => void;
  onClose: () => void;
  onAsk: (nodeId: string, prompt: string) => void;
  onRedo: (node: TurnNode) => void;
  composer: (target: TurnNode, done: () => void, fork: boolean) => ReactNode;
}) {
  const { nodes, branches, boards, home } = useStore();
  const ready = useReady();
  const root = nodes[rootId] as TurnNode | undefined;
  // Which branch this pane follows: the newest, until you pick another.
  const [tipId, setTipId] = useState<string | null>(null);
  const tip = root ? tipFrom(nodes, tipId && nodes[tipId] && pathTo(nodes, tipId)[0]?.id === rootId ? tipId : rootId) : null;
  const [branchFrom, setBranchFrom] = useState<string | null>(null);
  const [keeping, setKeeping] = useState<KeepMode | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [tagging, setTagging] = useState<{ x: number; y: number } | null>(null);
  const [memoOpen, setMemoOpen] = useState(false);
  useEffect(() => (setTipId(null), setBranchFrom(null), setKeeping(null)), [rootId]);

  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    follow.current = true;
    setAway(false);
  }, [rootId, tip?.branchId]);
  useEffect(() => {
    const el = scroller.current;
    const doc = el?.firstElementChild;
    if (!el || !doc) return;
    const ro = new ResizeObserver(() => follow.current && (el.scrollTop = el.scrollHeight));
    ro.observe(doc);
    return () => ro.disconnect();
  }, [rootId]);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    follow.current = atEnd;
    setAway(!atEnd);
  };

  const row = useMemo(() => (root ? threadsOf(nodes, branches, boards, ready, root.boardId).find((t) => t.root.id === rootId) : undefined), [nodes, branches, boards, ready, rootId]);
  if (!root || !tip) return <div className="px px-gone">This agent was deleted.</div>;
  const board = boards.find((b) => b.id === root.boardId);
  const full = pathTo(nodes, tip.id);
  const from = root.startAt ? full.findIndex((t) => t.id === root.startAt) : -1;
  const path = from > 0 ? full.slice(from) : full;
  const pathIds = new Set(full.map((t) => t.id));
  const cwd = branches[tip.branchId]?.cwd;
  const folder = board ? (home ? board.cwd.replace(home, '~') : board.cwd) : '';
  const live = path.find(isLive);
  const kind = row ? statusKind(row) : 'ready';
  const target = (branchFrom && (nodes[branchFrom] as TurnNode | undefined)) || tip;
  const branchCount = new Set(Object.values(nodes).filter((n) => n.kind === 'turn' && pathTo(nodes, n.id)[0]?.id === rootId).map((n) => (n as TurnNode).branchId)).size;

  const items: MenuItem[] = [
    { label: root.memo || memoOpen ? 'Edit the note' : 'Add a note', icon: 'note', onClick: () => (setMemoOpen(true), setTimeout(editMemo, 30)) },
    { label: 'Tags…', icon: 'tag', onClick: () => setTagging({ x: menu?.x ?? 300, y: menu?.y ?? 80 }) },
    { label: 'Copy what you asked first', icon: 'copy', onClick: () => navigator.clipboard?.writeText(root.prompt).then(() => toast('Copied')) },
    ...(branchCount > 1
      ? [
          'sep' as const,
          ...[...new Set(Object.values(nodes).filter((n) => n.kind === 'turn' && pathTo(nodes, n.id)[0]?.id === rootId).map((n) => (n as TurnNode).branchId))].map((b) => {
            const head = branches[b]?.headNodeId;
            return {
              label: branches[b]?.purpose || `Branch ${b.slice(0, 4)}`,
              icon: (b === tip.branchId ? 'check' : 'branch') as 'check' | 'branch',
              hint: b === tip.branchId ? 'showing' : undefined,
              onClick: () => head && setTipId(head),
            };
          }),
        ]
      : []),
    ...(canClose ? ['sep' as const, { label: 'Close this pane', icon: 'x' as const, onClick: onClose }] : []),
  ];

  return (
    <TaskShell rootId={root.id} branchId={tip.branchId}>
      <section className={`px ${focused ? 'focused' : ''} k-${kind}`} onMouseDown={() => !focused && onFocus(tip.id)}>
        <header className="px-head">
          <ClaudeMark size={14} />
          <b className="px-title" title={taskName(root)}>
            {taskName(root)}
          </b>
          {board && (
            <span className="px-where" title={`${folder}${cwd && cwd !== board.cwd ? `\nThis branch works in ${cwd}` : ''}`}>
              {folder.split('/').filter(Boolean).pop()}
            </span>
          )}
          {branchCount > 1 && (
            <span className="px-branch" style={{ ['--branch' as any]: branchColor(tip.branchId) }} title="Which branch this pane shows (⋯ to switch)">
              <Icon name="branch" size={11} />
              {branches[tip.branchId]?.purpose || 'branch'}
            </span>
          )}
          <span className="spacer" />
          {row && !live && <KeepButton row={row} tip={tip} onKeep={setKeeping} />}
          <span className={`px-state k-${kind}`} title={live ? (live.status === 'waiting' ? 'Needs you' : 'Working') : undefined}>
            {live ? live.status === 'waiting' ? <span className="px-needs">Needs you</span> : <span className="tx-spin" /> : <StatusIcon kind={kind} size={12} />}
          </span>
          <button
            className="px-btn"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.right - 240, y: r.bottom + 4 });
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
        {(root.memo || memoOpen) && (
          <div className="px-memo">
            <TaskMemo key={root.id} root={root} />
          </div>
        )}
        <div className="px-scroll" ref={scroller} onScroll={onScroll}>
          <div className="px-doc">
            {path.map((t) => (
              <StepBlock
                key={t.id}
                node={t}
                cwd={cwd}
                others={childrenOf(nodes, t.id).filter((k) => !pathIds.has(k.id))}
                onBranchHere={() => {
                  setBranchFrom(t.id);
                  wantFork(t.id);
                  setTimeout(() => (document.querySelector('.px.focused .px-input textarea') as HTMLTextAreaElement | null)?.focus(), 30);
                }}
                onRedo={() => onRedo(t)}
                onGo={(id) => setTipId(tipFrom(nodes, id).id)}
              />
            ))}
          </div>
        </div>
        <div className="px-input">
          {away && (
            <button className="px-latest" onClick={() => ((follow.current = true), scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight), setAway(false))}>
              <Icon name="chevronDown" size={12} /> Latest
            </button>
          )}
          {branchFrom && (
            <div className="px-branching" style={{ ['--branch' as any]: branchColor(target.branchId) }}>
              <Icon name="branch" size={11} /> New branch from “{stepLabel(target)}”. Your other work stays.
              <button onClick={() => (setBranchFrom(null), wantFork(null))}>Cancel</button>
            </div>
          )}
          {composer(target, () => (setBranchFrom(null), wantFork(null)), !!branchFrom)}
        </div>
        {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
        {tagging && board && <TagPicker board={board} root={root} x={tagging.x} y={tagging.y} onClose={() => setTagging(null)} />}
        {keeping && <KeepSheet root={root} tip={tip} start={keeping} onClose={() => setKeeping(null)} onAsk={(p) => onAsk(tip.id, p)} />}
      </section>
    </TaskShell>
  );
}
