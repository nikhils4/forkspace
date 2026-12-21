import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Diagram, DiagramKind, DiagramLayer, DiagramMark, FileResult } from '../shared/types.ts';
import { Icon } from './icons.tsx';
import { Md } from './nodes.tsx';
import { request, toast } from './store.ts';
import type { Tool } from './StepStory.tsx';
import { Sheet } from './ui.tsx';

// Live diagrams: drawn by the agent in the chat as it builds, so you can follow how the code fits
// together the way you would if you had written it: what calls what, what the data looks like,
// which file does what, what goes over the wire, and why it's built that way. Any box that names
// a file opens that code, with what this thread changed marked.

const CodeEditor = lazy(() => import('./CodeEditor.tsx'));

const KIND_LABEL: Record<DiagramKind, string> = { flow: 'Call flow', model: 'Data model', files: 'Files', request: 'Request', sequence: 'Sequence', states: 'States' };
const LAYERS: DiagramLayer[] = ['screen', 'api', 'logic', 'data', 'shared', 'config', 'test'];
const LAYER_LABEL: Record<DiagramLayer, string> = { screen: 'Screens', api: 'API', logic: 'Logic', data: 'Data', shared: 'Shared', config: 'Config', test: 'Tests' };
const MARK_LABEL: Record<Exclude<DiagramMark, 'same'>, string> = { new: 'new', changed: 'changed', removed: 'removed' };

/** Where to read code from: the thread's branch, and its folder (to turn absolute paths relative). */
export type CodeSource = { branchId: string; cwd?: string };
type Open = (file: string, symbol?: string, find?: string) => void;

const base = (p: string) => p.split('/').pop() || p;
const markOf = (m?: DiagramMark) => (m && m !== 'same' ? m : undefined);

/** The diagram's input as the agent sent it, if it's one we can draw. */
export function asDiagram(input: unknown): Diagram | null {
  const d = input as Diagram | null;
  if (!d || typeof d !== 'object' || typeof d.title !== 'string' || typeof d.why !== 'string') return null;
  switch (d.kind) {
    case 'flow':
      return (d.steps?.length ?? 0) >= 2 ? d : null;
    case 'model':
      return d.entities?.length ? d : null;
    case 'files':
      return d.files?.length ? d : null;
    case 'request':
      return d.request?.method && d.request.path ? d : null;
    case 'sequence':
      return (d.actors?.length ?? 0) >= 2 && d.messages?.length ? d : null;
    case 'states':
      return (d.states?.length ?? 0) >= 2 && d.moves?.length ? d : null;
    default:
      return null;
  }
}

function Mark({ m }: { m?: DiagramMark }) {
  const k = markOf(m);
  return k ? <span className={`dg-mark m-${k}`}>{MARK_LABEL[k]}</span> : null;
}

/** A box that opens its code when it names a file. */
function Ref({ file, symbol, find, open, className = '', children }: { file?: string; symbol?: string; find?: string; open?: Open; className?: string; children: ReactNode }) {
  if (!file || !open) return <div className={className}>{children}</div>;
  return (
    <button className={`${className} dg-link`} onClick={() => open(file, symbol, find)} title={`Open ${file}${symbol ? ` at ${symbol}` : ''}`}>
      {children}
    </button>
  );
}

const Where = ({ file, symbol }: { file?: string; symbol?: string }) =>
  file || symbol ? (
    <span className="dg-where">
      {file && base(file)}
      {file && symbol && ' · '}
      {symbol}
    </span>
  ) : null;

function Flow({ d, open }: { d: Diagram; open?: Open }) {
  const steps = d.steps ?? [];
  return (
    <div className="dg-flow">
      {steps.map((s, i) => (
        <div key={i} className="dg-flow-row">
          <Ref file={s.file} symbol={s.symbol} open={open} className={`dg-box ${markOf(s.mark) ? `m-${s.mark}` : ''}`}>
            <span className="dg-box-top">
              <b>{s.label}</b>
              <Mark m={s.mark} />
            </span>
            <Where file={s.file} symbol={s.symbol} />
            {s.note && <span className="dg-note">{s.note}</span>}
          </Ref>
          {s.else && (
            <div className="dg-else">
              <span className="dg-else-when">{s.else.when}</span>
              <span className="dg-else-then">{s.else.then}</span>
            </div>
          )}
          {i < steps.length - 1 && (
            <div className="dg-arrow">
              <span className="dg-arrow-line" />
              {s.via && <code>{s.via}</code>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Model({ d, open }: { d: Diagram; open?: Open }) {
  return (
    <div className="dg-model">
      {(d.entities ?? []).map((e, i) => (
        <div key={i} className={`dg-entity ${markOf(e.mark) ? `m-${e.mark}` : ''}`}>
          <Ref file={e.file} symbol={e.symbol ?? e.name} open={open} className="dg-entity-head">
            <b>{e.name}</b>
            <Mark m={e.mark} />
            {e.file && <span className="dg-where">{base(e.file)}</span>}
          </Ref>
          {e.note && <div className="dg-note dg-pad">{e.note}</div>}
          <div className="dg-fields">
            {e.fields.map((f, j) => (
              <div key={j} className={`dg-field ${markOf(f.mark) ? `m-${f.mark}` : ''}`} title={f.note}>
                <span className="dg-fname">{f.name}</span>
                <span className="dg-ftype">{f.type}</span>
                <Mark m={f.mark} />
                {f.note && <span className="dg-note dg-fnote">{f.note}</span>}
              </div>
            ))}
          </div>
          {!!e.links?.length && (
            <div className="dg-elinks">
              {e.links.map((l, j) => (
                <span key={j}>
                  → <b>{l.to}</b>
                  {l.label && <span className="dg-faint"> {l.label}</span>}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Files({ d, open }: { d: Diagram; open?: Open }) {
  const [hover, setHover] = useState<string | null>(null);
  const files = d.files ?? [];
  const links = d.links ?? [];
  // Links may name a file by its full path or just its name.
  const same = (a: string, b: string) => a === b || base(a) === base(b);
  const near = useMemo(() => {
    if (!hover) return null;
    const s = new Set<string>([hover]);
    for (const l of links) {
      if (same(l.from, hover)) s.add(files.find((f) => same(f.path, l.to))?.path ?? l.to);
      if (same(l.to, hover)) s.add(files.find((f) => same(f.path, l.from))?.path ?? l.from);
    }
    return s;
  }, [hover, links, files]);
  const lanes = LAYERS.map((layer) => ({ layer, list: files.filter((f) => f.layer === layer) })).filter((l) => l.list.length);
  return (
    <>
      <div className="dg-lanes" style={{ gridTemplateColumns: `repeat(${lanes.length}, minmax(0, 1fr))` }}>
        {lanes.map(({ layer, list }) => (
          <div key={layer} className={`dg-lane l-${layer}`}>
            <div className="dg-lane-head">{LAYER_LABEL[layer]}</div>
            {list.map((f) => (
              <div key={f.path} onMouseEnter={() => setHover(f.path)} onMouseLeave={() => setHover(null)} className={near ? (near.has(f.path) ? 'dg-lit' : 'dg-dim') : ''}>
                <Ref file={f.path} open={open} className={`dg-box dg-file ${markOf(f.mark) ? `m-${f.mark}` : ''}`}>
                  <span className="dg-box-top">
                    <b title={f.path}>{base(f.path)}</b>
                    <Mark m={f.mark} />
                  </span>
                  {f.role && <span className="dg-note">{f.role}</span>}
                </Ref>
              </div>
            ))}
          </div>
        ))}
      </div>
      {links.length > 0 && (
        <div className="dg-links">
          {links.map((l, i) => {
            const lit = !hover || same(l.from, hover) || same(l.to, hover);
            return (
              <div key={i} className={`dg-linkrow ${lit ? '' : 'dg-dim'}`}>
                <code>{base(l.from)}</code>
                <span className="dg-faint">→</span>
                <code>{base(l.to)}</code>
                {l.label && <span className="dg-note">{l.label}</span>}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

const statusClass = (n: number) => (n < 300 ? 'ok' : n < 400 ? 'redirect' : n < 500 ? 'warn' : 'err');

function Request({ d, open }: { d: Diagram; open?: Open }) {
  const r = d.request!;
  const headers = (side: 'request' | 'response') => (r.headers ?? []).filter((h) => h.side === side);
  const HeaderList = ({ side }: { side: 'request' | 'response' }) =>
    headers(side).length ? (
      <div className="dg-hcol">
        <div className="dg-sub">{side === 'request' ? 'Request headers' : 'Response headers'}</div>
        {headers(side).map((h, i) => (
          <div key={i} className="dg-header">
            <code>
              {h.name}
              {h.value ? `: ${h.value}` : ''}
            </code>
            {h.why && <span className="dg-note">{h.why}</span>}
          </div>
        ))}
      </div>
    ) : null;
  return (
    <div className="dg-req">
      <Ref file={r.file} symbol={r.symbol} find={r.path} open={open} className="dg-req-line">
        <span className={`dg-method v-${r.method.toLowerCase()}`}>{r.method.toUpperCase()}</span>
        <code className="dg-path">{r.path}</code>
        <Where file={r.file} symbol={r.symbol} />
      </Ref>
      {r.auth && (
        <div className="dg-auth">
          <Icon name="lock" size={12} /> {r.auth}
        </div>
      )}
      {(headers('request').length > 0 || headers('response').length > 0) && (
        <div className="dg-hcols">
          <HeaderList side="request" />
          <HeaderList side="response" />
        </div>
      )}
      {!!r.body?.length && (
        <div>
          <div className="dg-sub">Body</div>
          <div className="dg-fields">
            {r.body.map((f, i) => (
              <div key={i} className={`dg-field ${markOf(f.mark) ? `m-${f.mark}` : ''}`}>
                <span className="dg-fname">{f.name}</span>
                <span className="dg-ftype">{f.type}</span>
                <Mark m={f.mark} />
                {f.note && <span className="dg-note dg-fnote">{f.note}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      {!!r.responses?.length && (
        <div>
          <div className="dg-sub">Responses</div>
          {r.responses.map((x, i) => (
            <div key={i} className="dg-resp">
              <span className={`dg-status s-${statusClass(x.status)}`}>{x.status}</span>
              <span>{x.when}</span>
              {x.shape && <code className="dg-shape">{x.shape}</code>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Sequence({ d }: { d: Diagram }) {
  const actors = d.actors ?? [];
  const n = actors.length;
  const col = (name: string) => {
    const i = actors.findIndex((a) => a.toLowerCase() === name.toLowerCase());
    return i < 0 ? 0 : i;
  };
  return (
    <div className="dg-seq" style={{ ['--n' as string]: n }}>
      <div className="dg-seq-lives" aria-hidden>
        {actors.map((a, i) => (
          <span key={a} style={{ left: `${((i + 0.5) / n) * 100}%` }} />
        ))}
      </div>
      <div className="dg-seq-grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {actors.map((a, i) => (
          <div key={a} className={`dg-actor a-${i % 6}`} style={{ gridColumn: i + 1, gridRow: 1 }}>
            {a}
          </div>
        ))}
        {(d.messages ?? []).map((m, i) => {
          const a = col(m.from);
          const b = col(m.to);
          if (a === b)
            return (
              <div key={i} className="dg-msg self" style={{ gridColumn: a + 1, gridRow: i + 2 }}>
                <span className="dg-msg-label">{m.label}</span>
                {m.note && <span className="dg-note">{m.note}</span>}
              </div>
            );
          const lo = Math.min(a, b);
          const span = Math.abs(a - b) + 1;
          const inset = `${100 / (2 * span)}%`;
          return (
            <div key={i} className={`dg-msg ${b < a ? 'back' : ''}`} style={{ gridColumn: `${lo + 1} / span ${span}`, gridRow: i + 2, ['--inset' as string]: inset }}>
              <span className="dg-msg-label">{m.label}</span>
              <span className={`dg-msg-line a-${a % 6}`} />
              {m.note && <span className="dg-note">{m.note}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Each state as a box, with every way out of it beside it. */
function States({ d, open }: { d: Diagram; open?: Open }) {
  const states = d.states ?? [];
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const hue = (name: string) => states.findIndex((s) => same(s.name, name)) % 6;
  // A move can name a state the list left out: it still gets its row.
  const extra = [...new Set((d.moves ?? []).map((m) => m.from))].filter((n) => !states.some((s) => same(s.name, n))).map((name) => ({ name }) as NonNullable<Diagram['states']>[number]);
  return (
    <div className="dg-states">
      {[...states, ...extra].map((s, i) => {
        const out = (d.moves ?? []).filter((m) => same(m.from, s.name));
        return (
          <div key={i} className="dg-state-row">
            <Ref file={s.file} symbol={s.symbol} open={open} className={`dg-box dg-state a-${hue(s.name)} ${markOf(s.mark) ? `m-${s.mark}` : ''}`}>
              <span className="dg-box-top">
                <b>{s.name}</b>
                <Mark m={s.mark} />
              </span>
              {s.note && <span className="dg-note">{s.note}</span>}
            </Ref>
            <div className="dg-outs">
              {out.length ? (
                out.map((m, j) => (
                  <div key={j} className="dg-out">
                    <span className="dg-out-when">{m.when}</span>
                    <Icon name="chevronRight" size={11} />
                    <span className={`dg-chip a-${hue(m.to)}`}>{m.to}</span>
                    <Mark m={m.mark} />
                  </div>
                ))
              ) : (
                <span className="dg-faint">ends here</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** What's under a learning card: how it works, what breaks it, a question to check yourself, and whether you got it. */
function Deeper({ d, open, card }: { d: Diagram; open?: Open; card?: CardRef }) {
  const [how, setHow] = useState(false);
  const [quiz, setQuiz] = useState(false);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const learn = card?.e.learn;
  const act = (what: 'got' | 'clear' | 'again') => {
    if (!card) return;
    if (what === 'again') setBusy(true);
    request({ type: 'learnCard', nodeId: card.nodeId, eventId: card.e.id, what })
      .catch((e: Error) => toast(e.message, 'error'))
      .finally(() => setBusy(false));
  };
  return (
    <div className="dg-deep">
      <div className="dg-acts">
        <button className={how ? 'on' : ''} aria-expanded={how} onClick={() => setHow(!how)}>
          Under the hood
        </button>
        {d.check && (
          <button className={quiz ? 'on' : ''} aria-expanded={quiz} onClick={() => setQuiz(!quiz)}>
            Quick check
          </button>
        )}
        {card && (
          <span className="dg-acts-r">
            <button disabled={busy || !!learn?.again} onClick={() => act('again')} title="The same thing, explained with one worked example">
              {busy ? 'Writing…' : 'Explain another way'}
            </button>
            <button className={learn?.mark === 'got' ? 'got' : ''} aria-pressed={learn?.mark === 'got'} onClick={() => act(learn?.mark === 'got' ? 'clear' : 'got')} title="Agents won't explain this to you again">
              <Icon name="check" size={11} /> Got it
            </button>
          </span>
        )}
      </div>
      {how && (
        <div className="dg-how">
          <ol>
            {(d.how ?? []).map((h, i) => (
              <li key={i}>
                <Inline text={h.text} />
                {h.file && (
                  <Ref file={h.file} symbol={h.symbol} open={open} className="dg-at">
                    <Where file={h.file} symbol={h.symbol} />
                  </Ref>
                )}
              </li>
            ))}
          </ol>
          <p>
            <b>Why this way.</b> <Inline text={d.why} />
          </p>
          {d.instead && (
            <p>
              <b>Instead of.</b> <Inline text={d.instead} />
            </p>
          )}
          {d.breaks && (
            <p className="dg-breaks">
              <b>What breaks it.</b> <Inline text={d.breaks} />
            </p>
          )}
        </div>
      )}
      {quiz && d.check && (
        <div className="dg-quiz">
          <b><Inline text={d.check.q} /></b>
          {shown ? (
            <p><Inline text={d.check.a} /></p>
          ) : (
            <button onClick={() => setShown(true)}>Show the answer</button>
          )}
        </div>
      )}
      {learn?.again && (
        <div className="dg-again">
          <div className="dg-sub">Another way</div>
          <Md text={learn.again} />
        </div>
      )}
    </div>
  );
}

/** Text with `code` in it. */
const Inline = ({ text }: { text: string }) => <>{text.split(/(`[^`]+`)/).map((t, i) => (i % 2 ? <code key={i}>{t.slice(1, -1)}</code> : t))}</>;

type CardRef = { nodeId: string; e: Tool };

/** A live diagram in the chat. `src` lets its boxes open code; without it they're plain. */
export function DiagramCard({ d, src, card }: { d: Diagram; src?: CodeSource; card?: CardRef }) {
  const [code, setCode] = useState<{ file: string; symbol?: string; find?: string } | null>(null);
  const open: Open | undefined = src ? (file, symbol, find) => setCode({ file, symbol, find }) : undefined;
  return (
    <div className={`dg k-${d.kind}`}>
      <div className="dg-head">
        <span className="dg-kind">{KIND_LABEL[d.kind]}</span>
        <b className="dg-title">{d.title}</b>
      </div>
      {d.remember && (
        <p className="dg-remember">
          <Inline text={d.remember} />
        </p>
      )}
      <div className="dg-body">
        {d.kind === 'flow' ? <Flow d={d} open={open} /> : d.kind === 'model' ? <Model d={d} open={open} /> : d.kind === 'files' ? <Files d={d} open={open} /> : d.kind === 'request' ? <Request d={d} open={open} /> : d.kind === 'states' ? <States d={d} open={open} /> : <Sequence d={d} />}
      </div>
      {d.how?.length ? (
        <Deeper d={d} open={open} card={card} />
      ) : (
      <div className="dg-why">
        <div>
          <span className="dg-sub">Why this way</span> {d.why}
        </div>
        {d.instead && (
          <div>
            <span className="dg-sub">Instead of</span> {d.instead}
          </div>
        )}
      </div>
      )}
      {code && src && createPortal(<CodeSheet src={src} {...code} onClose={() => setCode(null)} />, document.body)}
    </div>
  );
}

// ---- the code behind a box ----

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Lines (1-based) where `symbol` is defined in `text`, or where `find` first appears. */
export function findSymbol(text: string, symbol?: string, find?: string): { from: number; to: number } | null {
  const lines = text.split('\n');
  const name = symbol?.replace(/\(.*$/s, '').split(/[.#:]/).filter(Boolean).pop()?.trim();
  let start = -1;
  if (name && /^[\w$]+$/.test(name)) {
    const n = esc(name);
    const def = new RegExp(`(^|[^\\w$.])(function\\*?\\s+|class\\s+|interface\\s+|type\\s+|enum\\s+|def\\s+|func\\s+|fn\\s+|struct\\s+|model\\s+|(const|let|var)\\s+)${n}\\b`);
    const member = new RegExp(`^\\s*(export\\s+)?(default\\s+)?(async\\s+)?(static\\s+)?((public|private|protected)\\s+)?((get|set)\\s+)?${n}\\s*[(<:=]`);
    const any = new RegExp(`\\b${n}\\b`);
    start = lines.findIndex((l) => def.test(l));
    if (start < 0) start = lines.findIndex((l) => member.test(l));
    if (start < 0) start = lines.findIndex((l) => any.test(l));
  }
  if (start < 0 && find) start = lines.findIndex((l) => l.includes(find));
  if (start < 0) return null;
  // Its end: where its braces close, or (no braces) where the indentation comes back.
  let depth = 0;
  let opened = false;
  for (let i = start; i < Math.min(lines.length, start + 160); i++) {
    for (const ch of lines[i].replace(/(['"`]).*?\1/g, '')) {
      if (ch === '{') (depth++, (opened = true));
      else if (ch === '}') depth--;
    }
    if (opened && depth <= 0) return { from: start + 1, to: i + 1 };
    if (!opened && i - start >= 2) break;
  }
  const indent = (l: string) => l.match(/^\s*/)![0].length;
  const own = indent(lines[start]);
  let end = start;
  for (let i = start + 1; i < Math.min(lines.length, start + 80); i++) {
    if (!lines[i].trim()) continue;
    if (indent(lines[i]) <= own) break;
    end = i;
  }
  return { from: start + 1, to: end + 1 };
}

function relPath(cwd: string | undefined, p: string) {
  if (cwd && p.startsWith(cwd + '/')) return p.slice(cwd.length + 1);
  return p.replace(/^\.\//, '');
}

export function CodeSheet({ src, file, symbol, find, onClose }: { src: CodeSource; file: string; symbol?: string; find?: string; onClose: () => void }) {
  const path = relPath(src.cwd, file);
  const [res, setRes] = useState<FileResult | null>(null);
  const [err, setErr] = useState('');
  const [diff, setDiff] = useState(true);
  useEffect(() => {
    request<FileResult>({ type: 'readFile', branchId: src.branchId, path }).then(setRes, (e: Error) => setErr(e.message));
  }, [src.branchId, path]);
  const at = useMemo(() => (res?.exists ? findSymbol(res.text, symbol, find) : null), [res, symbol, find]);
  const changed = !!res && res.base !== undefined && res.base !== res.text;
  return (
    <Sheet
      wide
      className="dg-code"
      onClose={onClose}
      title={
        <span className="dg-code-title">
          <code>{path}</code>
          {symbol && <span className="dg-faint"> · {symbol}</span>}
        </span>
      }
    >
      {err ? (
        <div className="error-box">{err}</div>
      ) : !res ? (
        <div className="dg-faint">
          <span className="spinner" /> Opening…
        </div>
      ) : !res.exists ? (
        <div className="dg-faint">This file isn't there now. It may have moved or been removed since.</div>
      ) : res.binary || res.tooLarge ? (
        <div className="dg-faint">This file is too big or not text, so it can't be shown here.</div>
      ) : (
        <>
          <div className="dg-code-bar">
            {symbol && !at && <span className="dg-faint">Couldn't find {symbol} in this file; showing the top.</span>}
            {changed && (
              <label className="dg-faint">
                <input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} /> Show what this thread changed
              </label>
            )}
            {res.base === '' && <span className="dg-mark m-new">new file</span>}
          </div>
          <div className="dg-code-ed">
            <Suspense fallback={<span className="spinner" />}>
              <CodeEditor path={path} text={res.text} base={res.base} diff={changed && diff} jump={at ? { line: at.from, n: 1 } : null} mark={at} />
            </Suspense>
          </div>
        </>
      )}
    </Sheet>
  );
}
