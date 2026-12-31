import type { TurnEvent } from '../shared/types.ts';

export type Line = { t: ' ' | '+' | '-'; s: string };
const MAX = 700; // lines per side we diff properly; bigger edits show as removed then added

/** Line diff of two texts (longest common subsequence, after trimming the shared start and end). */
export function lineDiff(before: string, after: string): Line[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const head = a.slice(0, start).map((s): Line => ({ t: ' ', s }));
  const tail = a.slice(endA).map((s): Line => ({ t: ' ', s }));
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  let mid: Line[];
  if (x.length > MAX || y.length > MAX) mid = [...x.map((s): Line => ({ t: '-', s })), ...y.map((s): Line => ({ t: '+', s }))];
  else {
    // dp[i][j] = longest common run of x[i..] and y[j..]
    const dp = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    mid = [];
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        mid.push({ t: ' ', s: x[i++] });
        j++;
      } else if (i < x.length && (j >= y.length || dp[i + 1][j] >= dp[i][j + 1])) mid.push({ t: '-', s: x[i++] });
      else mid.push({ t: '+', s: y[j++] });
    }
  }
  return [...head, ...mid, ...tail];
}

type Tool = Extract<TurnEvent, { t: 'tool' }>;

/** The edits a file tool made, as before/after pairs. Null for tools that don't change files. */
export function editsOf(e: Pick<Tool, 'name' | 'input'>): { path: string; pairs: { before: string; after: string }[]; isNew: boolean } | null {
  const i = (e.input ?? {}) as any;
  const path = String(i.file_path ?? i.notebook_path ?? '');
  if (e.name === 'Edit' && typeof i.old_string === 'string') return { path, pairs: [{ before: i.old_string, after: String(i.new_string ?? '') }], isNew: false };
  if (e.name === 'MultiEdit' && Array.isArray(i.edits)) return { path, pairs: i.edits.map((x: any) => ({ before: String(x.old_string ?? ''), after: String(x.new_string ?? '') })), isNew: false };
  if (e.name === 'Write' && typeof i.content === 'string') return { path, pairs: [{ before: '', after: i.content }], isNew: true };
  return null;
}

/** How many lines an edit adds and removes. */
export function editCounts(e: Pick<Tool, 'name' | 'input'>) {
  const ed = editsOf(e);
  if (!ed) return null;
  let add = 0;
  let del = 0;
  for (const p of ed.pairs)
    for (const l of p.before ? lineDiff(p.before, p.after) : p.after.split('\n').map((s): Line => ({ t: '+', s })))
      if (l.t === '+') add++;
      else if (l.t === '-') del++;
  return { add, del };
}

/** A diff split per file, with counts. */
export function parseDiff(text: string) {
  const out: { path: string; add: number; del: number; isNew: boolean; lines: string[] }[] = [];
  let cur: (typeof out)[number] | null = null;
  for (const l of text.split('\n')) {
    const m = l.match(/^diff --git a\/(.*) b\/(.*)$/);
    if (m) {
      cur = { path: m[2], add: 0, del: 0, isNew: false, lines: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^new file mode/.test(l)) cur.isNew = true;
    if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename |old mode|new mode)/.test(l)) continue;
    if (l.startsWith('+')) cur.add++;
    else if (l.startsWith('-')) cur.del++;
    cur.lines.push(l);
  }
  return out;
}
