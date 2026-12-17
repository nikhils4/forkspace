// Reads a shell line the way a shell does: quotes, backslashes, redirects, here-documents and
// $(…) are understood, so a path with a space stays one word. Enough for the safety check
// (guard.ts), not a full shell.

export interface Cmd {
  /** The words, quotes taken off. A $(…) stays in its word as typed, so it reads as "can't tell". */
  words: string[];
  redirs: { op: string; target: string }[];
  /** Here-document text this command reads. */
  doc?: string;
}
/** 'open' and 'close' mark a subshell: a cd inside it ends with it. */
export type Item = Cmd | 'open' | 'close';

class Unreadable extends Error {}

/** A here-document's delimiter, from just after "<<": the word, if it's quoted, and where it ends. */
function delimiter(s: string, i: number) {
  const m = /^(-?)[ \t]*(?:(["'])([^"'\n]+)\2|\\?([\w.-]+))/.exec(s.slice(i, i + 200));
  return m && { strip: !!m[1], word: m[3] ?? m[4], quoted: !!m[2] || /\\/.test(m[0]), end: i + m[0].length };
}

/** The here-document that starts on the line at `i`: its text, and where the line after it starts. */
function docBody(s: string, i: number, d: { word: string; strip: boolean }) {
  let at = i;
  const lines: string[] = [];
  while (at < s.length) {
    const nl = s.indexOf('\n', at);
    const end = nl < 0 ? s.length : nl;
    const line = s.slice(at, end);
    at = Math.min(end + 1, s.length);
    if (line.replace(/^[ \t]+/, '') === d.word || line === d.word) return { text: lines.join('\n'), next: at };
    lines.push(line);
  }
  return { text: lines.join('\n'), next: at };
}

/** Where the ")" that closes "$(" is. `i`: just after the opening bracket. */
function closing(s: string, i: number): number {
  const docs: { word: string; strip: boolean }[] = [];
  for (let start = true; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === "'") {
      i = s.indexOf("'", i + 1);
      if (i < 0) break;
    } else if (c === '"') i = endQuote(s, i + 1);
    else if (c === '(') i = closing(s, i + 1);
    else if (c === ')') return i;
    else if (c === '#' && start) {
      const nl = s.indexOf('\n', i);
      if (nl < 0) break;
      i = nl - 1;
    } else if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<') {
      const d = delimiter(s, i + 2);
      if (d) docs.push(d), (i = d.end - 1);
    } else if (c === '\n' && docs.length) {
      let at = i + 1;
      for (const d of docs.splice(0)) at = docBody(s, at, d).next;
      i = at - 1;
    }
    start = /[\s;&|(]/.test(s[i] ?? '');
  }
  throw new Unreadable();
}

/** Where a double quote ends. `i`: just after it opened. */
function endQuote(s: string, i: number): number {
  for (; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '"') return i;
    else if (s[i] === '$' && s[i + 1] === '(') i = closing(s, i + 2);
  }
  throw new Unreadable();
}

/** Commands the shell runs inside text in double quotes or a here-document. */
function within(text: string): Item[] {
  const out: Item[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '$' && text[i + 1] === '(') {
      const end = closing(text, i + 2);
      if (text[i + 2] !== '(') out.push('open', ...read(text.slice(i + 2, end)), 'close');
      i = end;
    } else if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end < 0) break;
      out.push('open', ...read(text.slice(i + 1, end)), 'close');
      i = end;
    }
  }
  return out;
}

function read(s: string): Item[] {
  const out: Item[] = [];
  let cmd: Cmd = { words: [], redirs: [] };
  let inner: Item[] = [];
  let word: string | null = null;
  let op: string | null = null;
  let docs: { cmd: Cmd; word: string; strip: boolean; quoted: boolean }[] = [];
  const endWord = () => {
    if (word === null) return;
    if (op) cmd.redirs.push({ op, target: word }), (op = null);
    else cmd.words.push(word);
    word = null;
  };
  const endCmd = () => {
    endWord();
    op = null;
    out.push(...inner);
    inner = [];
    if (cmd.words.length || cmd.redirs.length || docs.some((d) => d.cmd === cmd)) out.push(cmd);
    cmd = { words: [], redirs: [] };
  };
  let i = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    const next = s[i + 1];
    if (c === '\\') {
      if (next === '\n') i++;
      else (word = (word ?? '') + (next ?? '')), i++;
    } else if (c === "'" || (c === '$' && next === "'")) {
      const from = c === '$' ? i + 2 : i + 1;
      let end = s.indexOf("'", from);
      while (c === '$' && end > 0 && s[end - 1] === '\\') end = s.indexOf("'", end + 1);
      if (end < 0) throw new Unreadable();
      word = (word ?? '') + s.slice(from, end);
      i = end;
    } else if (c === '"') {
      const end = endQuote(s, i + 1);
      const text = s.slice(i + 1, end);
      inner.push(...within(text));
      word = (word ?? '') + text.replace(/\\(["\\$`])/g, '$1').replace(/\\\n/g, '');
      i = end;
    } else if (c === '$' && next === '(') {
      const end = closing(s, i + 2);
      if (s[i + 2] !== '(') inner.push('open', ...read(s.slice(i + 2, end)), 'close');
      word = (word ?? '') + s.slice(i, end + 1);
      i = end;
    } else if (c === '`') {
      const end = s.indexOf('`', i + 1);
      if (end < 0) throw new Unreadable();
      inner.push('open', ...read(s.slice(i + 1, end)), 'close');
      word = (word ?? '') + s.slice(i, end + 1);
      i = end;
    } else if (c === '#' && word === null) {
      const nl = s.indexOf('\n', i);
      if (nl < 0) break;
      i = nl - 1;
    } else if (c === '<' || c === '>' || (c === '&' && next === '>')) {
      // "2>": the number belongs to the redirect.
      if (word !== null && /^\d+$/.test(word)) word = null;
      endWord();
      if (next === '(' && c !== '&') {
        const end = closing(s, i + 2);
        inner.push('open', ...read(s.slice(i + 2, end)), 'close');
        word = s.slice(i, end + 1);
        i = end;
        continue;
      }
      const m = /^(?:<<<|<<|&>>|&>|>>|>\||>&|<&|<>|>|<)/.exec(s.slice(i, i + 3))![0];
      i += m.length - 1;
      if (m === '<<') {
        const d = delimiter(s, i + 1);
        if (!d) throw new Unreadable();
        docs.push({ cmd, ...d });
        i = d.end - 1;
      } else op = m;
    } else if (c === '\n') {
      endCmd();
      if (docs.length) {
        let at = i + 1;
        for (const d of docs) {
          const b = docBody(s, at, d);
          d.cmd.doc = (d.cmd.doc ?? '') + b.text;
          if (!d.quoted) out.push(...within(b.text));
          at = b.next;
        }
        docs = [];
        i = at - 1;
      }
    } else if (c === ';' || c === '&' || c === '|') endCmd();
    else if (c === '(') endCmd(), out.push('open');
    else if (c === ')') endCmd(), out.push('close');
    else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endCmd();
  return out;
}

/** The commands of a shell line, in order. Null when it can't be read (a quote that never closes). */
export function readShell(line: string): Item[] | null {
  try {
    return read(line);
  } catch (e) {
    if (e instanceof Unreadable) return null;
    throw e;
  }
}
