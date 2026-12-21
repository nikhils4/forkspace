import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TurnEvent } from '../shared/types.ts';
import { CodeSheet } from './Diagram.tsx';
import { Icon } from './icons.tsx';
import { editsOf, lineDiff } from './ToolDiff.tsx';

// An agent's edit, in the chat, as a small code window: one line in words saying what it did
// ("Replaced applyDiscount", "Created retry.ts"), the file, how many lines went in and out, and the
// change itself with its code coloured. Open shows the whole file at that spot.

type Tool = Extract<TurnEvent, { t: 'tool' }>;
type Row = { k: '+' | '-' | ' '; t: string } | { gap: number };

const base = (p: string) => p.split('/').pop() || p;
const dir = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');

const LANG: Record<string, string> = { ts: 'TypeScript', tsx: 'TSX', js: 'JavaScript', jsx: 'JSX', mjs: 'JavaScript', cjs: 'JavaScript', py: 'Python', rb: 'Ruby', go: 'Go', rs: 'Rust', swift: 'Swift', kt: 'Kotlin', java: 'Java', css: 'CSS', scss: 'SCSS', html: 'HTML', json: 'JSON', md: 'Markdown', sql: 'SQL', sh: 'Shell', yml: 'YAML', yaml: 'YAML', php: 'PHP', c: 'C', cpp: 'C++', h: 'C', cs: 'C#', vue: 'Vue', svelte: 'Svelte', toml: 'TOML' };
const extOf = (p: string) => (base(p).includes('.') ? base(p).split('.').pop()!.toLowerCase() : '');

// ---- naming what changed ----

/** The thing a line declares: a function, class, type, method or CSS rule. */
const DECL = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function|[A-Za-z_$][\w$]*\s*=>|<)/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:class|interface|enum|struct|trait|protocol|extension)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*=/,
  /^\s*(?:pub\s+)?(?:async\s+)?(?:def|fn|func)\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/,
  /^\s*(?:public|private|protected|static|override|async|\s)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/,
  /^\s*([.#]?[A-Za-z][\w-]*(?:[\s>+~.:#[\]()\w-]*)?)\s*\{\s*$/,
];
const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'do', 'try', 'with', 'function']);
function declIn(line: string): string | undefined {
  for (const re of DECL) {
    const m = line.match(re);
    const n = m?.[1]?.trim();
    if (n && !NOT_NAMES.has(n)) return n.length > 48 ? `${n.slice(0, 46)}…` : n;
  }
  return undefined;
}

/** What an edit did, in a few words, and to what. */
export function editTitle(e: Pick<Tool, 'name' | 'input' | 'result'>): { verb: string; what?: string; file: string } {
  const ed = editsOf(e)!;
  const file = base(ed.path);
  if (ed.isNew) return { verb: /updated|overwr/i.test(e.result ?? '') ? 'Rewrote' : 'Created', file };
  let add = 0;
  let del = 0;
  const names: string[] = [];
  for (const p of ed.pairs) {
    const diff = lineDiff(p.before, p.after);
    for (const l of diff) {
      if (l.t === '+') add++;
      if (l.t === '-') del++;
    }
    // Name what it touched: a declaration among the changed lines, else the nearest one above them in the snippet.
    const changed = diff.findIndex((l) => l.t !== ' ');
    const inChange = diff.filter((l) => l.t !== ' ').map((l) => declIn(l.s)).find(Boolean);
    const above = diff.slice(0, Math.max(0, changed)).reverse().map((l) => declIn(l.s)).find(Boolean);
    const n = inChange ?? above;
    if (n && !names.includes(n)) names.push(n);
  }
  const what = names.length ? (names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and ')) : undefined;
  const verb = !del ? 'Added to' : !add ? 'Removed from' : del >= 3 && add >= 3 ? 'Replaced' : 'Changed';
  return { verb: ed.pairs.length > 1 && verb === 'Changed' ? `Made ${ed.pairs.length} changes in` : verb, what, file };
}

// ---- colouring code, line by line ----

const KW = new Set(
  'abstract as async await break case catch class const continue def default defer del do elif else enum export extends false final finally fn for from func function go if impl implements import in instanceof interface is let match mod module mut new nil none not null of or package private protected pub public return self static struct super switch this throw throws trait true try type typeof undefined use var void where while with yield None True False lambda pass raise except and elif guard override protocol extension val when object fun'.split(' '),
);
const TOKEN = /(\/\/.*$|#(?![\w-]*\s*\{).*$|\/\*.*?(?:\*\/|$)|`(?:[^`\\]|\\.)*`?|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|\b\d[\d_.]*(?:e[+-]?\d+)?\b|\b0x[\da-f]+\b|[A-Za-z_$][\w$]*(?=\s*\()|[A-Z][\w$]*|[A-Za-z_$][\w$]*|[{}()[\];,.:<>=+\-*/%!&|?^~]+)/gi;
function paint(line: string, lang: string): ReactNode[] {
  if (!line) return [' '];
  const out: ReactNode[] = [];
  let at = 0;
  const hashComment = lang === 'py' || lang === 'rb' || lang === 'sh' || lang === 'yml' || lang === 'yaml' || lang === 'toml';
  for (const m of line.matchAll(TOKEN)) {
    const s = m[0];
    const i = m.index!;
    if (i > at) out.push(line.slice(at, i));
    at = i + s.length;
    let c = '';
    if (s.startsWith('//') || s.startsWith('/*') || (s.startsWith('#') && hashComment)) c = 'c';
    else if (s.startsWith('#')) {
      out.push(s);
      continue;
    } else if (/^["'`]/.test(s)) c = 's';
    else if (/^\d|^0x/i.test(s)) c = 'n';
    else if (KW.has(s)) c = 'k';
    else if (/^[A-Za-z_$][\w$]*$/.test(s) && line.slice(at).match(/^\s*\(/)) c = 'f';
    else if (/^[A-Z]/.test(s)) c = 't';
    else if (/^[{}()[\];,.:<>=+\-*/%!&|?^~]+$/.test(s)) c = 'p';
    out.push(c ? <span key={i} className={`cwx-${c}`}>{s}</span> : s);
  }
  if (at < line.length) out.push(line.slice(at));
  return out;
}

/** Changed lines with three around them; longer quiet runs fold. A new file is all added. */
function rowsOf(e: Pick<Tool, 'name' | 'input'>): Row[] {
  const ed = editsOf(e)!;
  const out: Row[] = [];
  ed.pairs.forEach((p, n) => {
    if (n) out.push({ gap: -1 });
    const all = p.before ? lineDiff(p.before, p.after) : p.after.replace(/\n$/, '').split('\n').map((t) => ({ t: '+' as const, s: t }));
    const keep = all.map((l) => l.t !== ' ' || !p.before);
    all.forEach((l, i) => {
      if (l.t !== ' ') for (let k = Math.max(0, i - 3); k <= Math.min(all.length - 1, i + 3); k++) keep[k] = true;
    });
    let gap = 0;
    all.forEach((l, i) => {
      if (!keep[i]) return void gap++;
      if (gap) out.push(gap < 3 ? { gap } : { gap });
      gap = 0;
      out.push({ k: l.t, t: l.s });
    });
    if (gap) out.push({ gap });
  });
  return out;
}

const SHOW = 16;

/** One edit, as a code window in the chat. */
export function CodeWindow({ e, cwd, branchId, live, children }: { e: Tool; cwd?: string; branchId?: string; live: boolean; children?: ReactNode }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(false);
  const ed = editsOf(e)!;
  const path = cwd ? ed.path.split(cwd + '/').join('') : ed.path;
  const lang = extOf(path);
  const rows = rowsOf(e);
  let add = 0;
  let del = 0;
  for (const r of rows) if ('k' in r) r.k === '+' ? add++ : r.k === '-' && del++;
  const title = editTitle(e);
  const pending = e.result == null;
  const failed = !!e.isError;
  const shown = all ? rows : rows.slice(0, SHOW);
  const firstNew = rows.find((r): r is { k: '+'; t: string } => 'k' in r && r.k === '+' && r.t.trim().length > 3)?.t.trim();
  return (
    <div className={`cwin ${pending ? (live ? 'run' : 'stop') : failed ? 'err' : 'ok'} ${ed.isNew ? 'new' : ''}`} data-tool={e.id}>
      <div className="cwin-say">
        <span className="cwin-ico">{pending && live ? <span className="tx-spin" /> : <Icon name={ed.isNew ? 'filePlus' : 'pencil'} size={12} />}</span>
        <span>
          {pending && live ? (title.verb === 'Created' ? 'Creating' : 'Editing') : failed ? `Couldn't change` : title.verb} {title.what && !failed ? <code>{title.what}</code> : null}
          {title.what && !failed ? ' in ' : ' '}
          <b>{title.file}</b>
        </span>
      </div>
      <div className="cwin-win">
        <div className="cwin-bar">
          <span className="cwin-dots" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          <span className="cwin-path ellipsis" title={ed.path}>
            <span className="cwin-dir">{dir(path)}</span>
            {base(path)}
          </span>
          {ed.isNew && <span className="cwin-tag">new file</span>}
          {LANG[lang] && <span className="cwin-lang">{LANG[lang]}</span>}
          <span className="cwin-n">
            {add > 0 && <span className="add">+{add}</span>}
            {del > 0 && <span className="del">−{del}</span>}
          </span>
          {branchId && !failed && (
            <button className="cwin-open" onClick={() => setOpen(true)} title="Open the whole file at this change">
              Open
            </button>
          )}
        </div>
        <pre className="cwin-code">
          {shown.map((r, i) =>
            'gap' in r ? (
              <div key={i} className="cwin-gap">
                {r.gap < 0 ? 'next change' : `⋯ ${r.gap} unchanged line${r.gap === 1 ? '' : 's'}`}
              </div>
            ) : (
              <div key={i} className={`cwin-l ${r.k === '+' ? 'add' : r.k === '-' ? 'del' : ''}`}>
                <span className="cwin-k">{r.k === ' ' ? '' : r.k === '-' ? '−' : '+'}</span>
                <span className="cwin-t">{paint(r.t, lang)}</span>
              </div>
            ),
          )}
        </pre>
        {rows.length > SHOW && (
          <button className="cwin-more" onClick={() => setAll(!all)}>
            {all ? 'Show less' : `Show all ${rows.length} lines`}
          </button>
        )}
        {failed && e.result && <div className="cwin-fail">{e.result.split('\n')[0].slice(0, 300)}</div>}
      </div>
      {children}
      {open && branchId && createPortal(<CodeSheet src={{ branchId, cwd }} file={path} find={firstNew} onClose={() => setOpen(false)} />, document.body)}
    </div>
  );
}
