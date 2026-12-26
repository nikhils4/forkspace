import type { TurnNode } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { Widgets } from './Widgets.tsx';
import { prNeeds } from './PrBar.tsx';
import { prsIn, useAgentRows, type AgentRow } from './Sidebar.tsx';
import { useStore } from './store.ts';
import { tipFrom } from './Workspace.tsx';

// Today: where you land. What needs you, what's ready to keep, and a box to start the next thing.

const hello = () => {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Today({ onPick, onNew, todoCount }: { onPick: (tip: TurnNode) => void; onNew: () => void; todoCount: number }) {
  const { nodes } = useStore();
  const rows = useAgentRows();
  const needs = rows.filter((t) => t.state === 'needs' || t.state === 'failed');
  const ready = rows.filter((t) => t.state === 'ready' || t.state === 'checks');
  const working = rows.filter((t) => t.state === 'working');
  const open = (t: AgentRow) => onPick(tipFrom(nodes, t.root.id));

  const line = [ready.length && `${plural(ready.length, 'agent')} finished`, needs.length && `${needs.length} ${needs.length === 1 ? 'needs' : 'need'} you`, working.length && `${working.length} still working`].filter(Boolean).join(', ');

  const detail = (t: AgentRow): string => {
    const tip = tipFrom(nodes, t.root.id);
    const pr = prsIn(t).find((p) => p.pr.state === 'OPEN')?.pr;
    const waiting = t.prWaits && prsIn(t).find((p) => prNeeds(p))?.pr;
    if (waiting) return `PR #${waiting.number} · ${waiting.chase?.need?.replace(/`/g, '') || 'its chat is waiting for you'}`;
    if (t.state === 'needs') return tip.pending ? 'Waiting for your answer' : 'Waiting for you';
    if (t.state === 'failed') return (tip.error ?? 'It stopped with an error').split('\n')[0].slice(0, 120);
    if (t.state === 'checks') return pr ? `PR #${pr.number} · checks still running` : 'Checks still running';
    if (pr) {
      const c = pr.checks;
      return `PR #${pr.number}${c ? (c.failing ? ` · ${plural(c.failing, 'check')} failing` : c.pending ? ' · checks running' : ' · checks passed') : ''}`;
    }
    return 'Finished. Look it over, then keep it';
  };

  const item = (t: AgentRow, act: string, primary?: boolean) => (
    <button key={t.root.id} className="td-item" onClick={() => open(t)}>
      <span className={`sb-dot st-${t.state}`} />
      <span className="td-w">
        <b className="ellipsis">{t.title}</b>
        <span className="ellipsis">{detail(t)}</span>
      </span>
      <span className={`td-go ${primary ? 'p' : ''}`}>{act}</span>
    </button>
  );

  return (
    <div className="today">
      <div className="today-in">
        <h1>{hello()}</h1>
        <p className="today-sub">{line ? `${line}.` : rows.length ? 'Nothing needs you right now.' : 'Start an agent and it shows up here.'}</p>
        <Widgets />

        {needs.length > 0 && (
          <section className="today-card">
            <h2>Needs you</h2>
            {needs.map((t) => item(t, t.state === 'failed' || t.prWaits ? 'Look' : 'Answer', t.state === 'needs'))}
          </section>
        )}
        {ready.length > 0 && (
          <section className="today-card">
            <h2>Ready to keep</h2>
            {ready.map((t) => item(t, 'Review'))}
          </section>
        )}

        <div className="today-stats">
          <div>
            <b>{working.length}</b>
            <span>working now</span>
          </div>
          <div>
            <b>{ready.length}</b>
            <span>ready to keep</span>
          </div>
          <div>
            <b>{todoCount}</b>
            <span>{todoCount === 1 ? 'to-do left' : 'to-dos left'}</span>
          </div>
        </div>

        <button className="today-new" onClick={onNew}>
          <span>What should an agent do next?</span>
          <kbd>N</kbd>
          <span className="today-send">
            <Icon name="send" size={14} />
          </span>
        </button>
      </div>
    </div>
  );
}
