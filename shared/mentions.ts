// @file mentions in the message box: how they're written, found and ranked. Used by both sides.
// A mention is `@path` (or `@"path with spaces"`) at the start or after a space or "(".
// Folders end in "/".

export const MENTION_RE = /(^|[\s(])@(?:"([^"\n]+)"|([^\s"@]+))/g;

/** Paths mentioned in a message, in order, each once. */
export function parseMentions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(MENTION_RE)) {
    const p = m[2] ?? m[3].replace(/[.,;:!?)\]]+$/, '');
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

/** What the picker puts in the box for a path. */
export const mentionText = (p: string) => (/\s/.test(p) ? `@"${p}"` : `@${p}`);

/** The mention being typed at the caret: where its "@" is and what's typed after it. */
export function mentionAt(text: string, caret: number): { start: number; q: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|[\s(])@("?)([^\s"@]*)$/.exec(before) ?? /(^|[\s(])@(")([^"\n@]*)$/.exec(before);
  if (!m) return null;
  return { start: m.index + m[1].length, q: m[3] };
}

const depth = (p: string) => p.replace(/\/$/, '').split('/').length - 1;
const SEP = new Set(['/', '.', '_', '-']);

function score(p: string, q: string): number | null {
  if (p.startsWith(q)) return 2000 - depth(p.slice(q.length)) * 20 - p.length * 0.1;
  const trimmed = p.replace(/\/$/, '');
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  if (base.startsWith(q)) return 1500 - p.length * 0.1;
  if (base.includes(q)) return 1200 - p.length * 0.1;
  if (p.includes(q)) return 900 - p.length * 0.1;
  // In order, with gaps: matches at the start of a part count most.
  let s = 500;
  let at = 0;
  let last = -1;
  for (const ch of q) {
    const i = p.indexOf(ch, at);
    if (i < 0) return null;
    if (i === 0 || SEP.has(p[i - 1])) s += 8;
    if (last >= 0 && i !== last + 1) s -= Math.min(10, i - last);
    last = i;
    at = i + 1;
  }
  return s - p.length * 0.1;
}

/** The best few paths for what's typed. Nothing typed: the top of the folder, folders first. */
export function rankMentions(paths: string[], q: string, n = 8): string[] {
  const ql = q.toLowerCase();
  if (!ql) return paths.filter((p) => depth(p) === 0).sort((a, b) => Number(b.endsWith('/')) - Number(a.endsWith('/')) || a.localeCompare(b)).slice(0, n);
  const hits: { p: string; s: number }[] = [];
  for (const p of paths) {
    // The folder you've already typed in full is not a choice; what's in it is.
    if (p === q && q.endsWith('/')) continue;
    const s = score(p.toLowerCase(), ql);
    if (s !== null) hits.push({ p, s });
  }
  return hits.sort((a, b) => b.s - a.s || a.p.localeCompare(b.p)).slice(0, n).map((h) => h.p);
}

/** Every folder a file list implies, with "/" on the end, then the files. */
export function withFolders(files: string[]): string[] {
  const dirs = new Set<string>();
  for (const f of files) for (let i = f.indexOf('/'); i > 0; i = f.indexOf('/', i + 1)) dirs.add(f.slice(0, i + 1));
  return [...[...dirs].sort(), ...files];
}
