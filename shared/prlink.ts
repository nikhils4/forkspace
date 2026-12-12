/**
 * "#128" or "PR #128" in an agent's words becomes a link to that pull request, when 128 is the
 * PR this agent's work is linked to. Code blocks, inline code and existing links stay as they are.
 * The phone apps do the same (PrLink in ios/Forkspace/ChatView.swift, android ui/Markdown.kt).
 */
export function linkPr(text: string, pr?: { number: number; url: string } | null): string {
  if (!pr || !/^https:\/\//.test(pr.url) || !text.includes(`#${pr.number}`)) return text;
  const re = new RegExp(`(?<![\\w#/\\[])((?:PR|pull request) )?#${pr.number}(?![\\w\\]])`, 'gi');
  return text
    .split(/(```[\s\S]*?(?:```|$))/)
    .map((part, i) => (i % 2 ? part : part.split(/(`[^`\n]*`|\[[^\]\n]*\]\([^)\s]*\))/).map((p, j) => (j % 2 ? p : p.replace(re, (m) => `[${m}](${pr.url})`))).join('')))
    .join('');
}
