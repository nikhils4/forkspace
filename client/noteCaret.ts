// Double-click a formatted note to edit it: put the cursor in the markdown where you clicked.
// The view and the markdown differ (no ** or ` in the view), so this finds the clicked line's
// words in order on one markdown line, and falls back to the same share of the way down.

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The offset in `text` for a double-click on `target` (inside `root`, the formatted view). */
export function caretFor(text: string, target: Node | null, root: HTMLElement): number {
  const el = (target instanceof Element ? target : target?.parentElement)?.closest('li, p, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, label, div') as HTMLElement | null;
  const said = (el && root.contains(el) ? el.textContent ?? '' : '').replace(/\s+/g, ' ').trim();
  const words = said.split(' ').filter((w) => /\w/.test(w)).slice(0, 5);
  if (words.length) {
    // The words in order on one line, anything (marks, links) between them.
    const re = new RegExp(words.map(esc).join('[^\\n]*?'));
    const m = re.exec(text);
    if (m) {
      // The end of the word you double-clicked, if it's there.
      const word = (getSelection()?.toString() ?? '').trim();
      const at = word ? text.indexOf(word, m.index) : -1;
      return at >= 0 && at < m.index + m[0].length + 200 ? at + word.length : m.index + m[0].length;
    }
  }
  // Not found: the same share of the way down.
  if (!el) return text.length;
  const r = root.getBoundingClientRect();
  const share = Math.min(1, Math.max(0, (el.getBoundingClientRect().top - r.top + root.scrollTop) / Math.max(1, root.scrollHeight)));
  const lines = text.split('\n');
  const n = Math.floor(share * lines.length);
  return lines.slice(0, n).join('\n').length;
}

/** Put the cursor at `at` and scroll so its line sits where `y` was (px from the box's top). */
export function placeCaret(area: HTMLTextAreaElement, at: number, y?: number) {
  area.focus({ preventScroll: true });
  area.setSelectionRange(at, at);
  // Measure the caret's line with a hidden copy of the text up to it.
  const cs = getComputedStyle(area);
  const probe = document.createElement('div');
  for (const p of ['font', 'letterSpacing', 'lineHeight', 'padding', 'border', 'boxSizing', 'whiteSpace', 'wordWrap', 'overflowWrap', 'tabSize'] as const) (probe.style as any)[p] = (cs as any)[p];
  probe.style.cssText += `;position:absolute;visibility:hidden;white-space:pre-wrap;width:${area.clientWidth}px;`;
  probe.textContent = area.value.slice(0, at) + '​';
  document.body.appendChild(probe);
  const top = probe.scrollHeight;
  probe.remove();
  area.scrollTop = Math.max(0, top - (y ?? area.clientHeight / 3));
}
