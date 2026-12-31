import type { TurnEvent } from '../shared/types.ts';
import { editCounts, editsOf, lineDiff, type Line } from './diff.ts';

export { editCounts, editsOf, lineDiff };

// An agent's file edit, shown the way you'd read it in a review: removed lines in red with −,
// added lines in green with +, a few unchanged lines around them. Instead of raw JSON.

/** Keep changed lines plus `ctx` around them; long unchanged runs fold into "⋯ N unchanged lines". */
function fold(lines: Line[], ctx = 3): (Line | { gap: number })[] {
  const keep = lines.map(() => false);
  lines.forEach((l, i) => {
    if (l.t !== ' ') for (let k = Math.max(0, i - ctx); k <= Math.min(lines.length - 1, i + ctx); k++) keep[k] = true;
  });
  // Folding one or two lines saves nothing: show them.
  for (let i = 0; i < lines.length; ) {
    if (keep[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && !keep[j]) j++;
    if (j - i < 3) for (let k = i; k < j; k++) keep[k] = true;
    i = j;
  }
  const out: (Line | { gap: number })[] = [];
  let gap = 0;
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (gap) out.push({ gap });
      gap = 0;
      out.push(l);
    } else gap++;
  });
  if (gap) out.push({ gap });
  return out;
}

type Tool = Extract<TurnEvent, { t: 'tool' }>;

const WRITE_MAX = 400;

/** A file tool's change as a coloured diff. */
export function ToolDiff({ e, cwd }: { e: Pick<Tool, 'name' | 'input'>; cwd?: string }) {
  const ed = editsOf(e);
  if (!ed) return null;
  const path = cwd ? ed.path.split(cwd + '/').join('') : ed.path;
  const c = editCounts(e)!;
  return (
    <div className="tool-diff">
      {ed.isNew && (
        <div className="td-head">
          <span className="fr-tag">new file</span>
          <span className="ellipsis" title={ed.path}>
            {path}
          </span>
          <span className="add-text">+{c.add}</span>
        </div>
      )}
      {ed.pairs.map((p, n) => {
        const all = p.before ? lineDiff(p.before, p.after) : p.after.split('\n').map((s): Line => ({ t: '+', s }));
        const rows = p.before ? fold(all) : all.slice(0, WRITE_MAX);
        return (
          <pre key={n} className="diff">
            {ed.pairs.length > 1 && <div className="hunk">Edit {n + 1} of {ed.pairs.length}</div>}
            {rows.map((l, i) =>
              'gap' in l ? (
                <div key={i} className="gap">
                  ⋯ {l.gap} unchanged line{l.gap === 1 ? '' : 's'}
                </div>
              ) : (
                <div key={i} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}>
                  <span className="dm">{l.t === ' ' ? ' ' : l.t === '-' ? '−' : '+'}</span>
                  {l.s || ' '}
                </div>
              ),
            )}
            {!p.before && all.length > WRITE_MAX && <div className="gap">⋯ {all.length - WRITE_MAX} more lines</div>}
          </pre>
        );
      })}
    </div>
  );
}
