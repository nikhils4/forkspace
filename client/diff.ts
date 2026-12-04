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
