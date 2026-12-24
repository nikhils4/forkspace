import fs from 'node:fs';
import path from 'node:path';

// A project can write down what it's for, how it should look and feel, and what it must never allow:
// docs/PRODUCT.md, docs/DESIGN.md and docs/SECURITY.md. Agents are pointed at them before they change
// anything, and the adversarial review holds every change against them, as they were before the change.

export const DOCS = [
  { file: 'docs/PRODUCT.md', what: 'what the product is for and who it serves' },
  { file: 'docs/DESIGN.md', what: 'how it should look and behave' },
  { file: 'docs/SECURITY.md', what: 'its threat model: what must never be possible' },
];
/** The most of one doc the review gets in its instructions. Past that it reads the rest itself. */
const KEEP = 6000;

/** The docs this folder has, read from the copy the agent works in (a branch can change them). */
function found(cwd: string) {
  return DOCS.flatMap((d) => {
    try {
      const text = fs.readFileSync(path.join(cwd, d.file), 'utf8').trim();
      return text ? [{ ...d, text }] : [];
    } catch {
      return [];
    }
  });
}

/** For agents doing the work: where the docs are, to read the ones the task touches. */
export function docsNote(cwd: string) {
  const docs = found(cwd);
  if (!docs.length) return '';
  return `

# This project's principles, written down
${docs.map((d) => `- ${d.file}: ${d.what}`).join('\n')}
Before you change anything, read the ones this task touches and keep to them. If the task asks for something that goes against one, say so before you build it.`;
}

/** For the adversarial review, in its message (never its standing instructions): the docs as they were
 * at the base commit, so the change under review can't rewrite the rules it's judged by. `before` reads a
 * file at the base ('' when it wasn't there). `edited`: the changed files. */
export async function docsForReview(before: (file: string) => Promise<string>, edited: string[]) {
  const docs = (await Promise.all(DOCS.map(async (d) => ({ ...d, text: (await before(d.file)).trim() })))).filter((d) => d.text);
  if (!docs.length) return '';
  const touched = docs.filter((d) => edited.includes(d.file)).map((d) => d.file);
  return `# This project's written principles (as they were before this change)
A change that goes against one is a finding: say which doc and which part.${touched.length ? ` This change also edits ${touched.join(' and ')}: a rule it weakens or removes is a finding of its own, above all next to code that needs the rule gone.` : ''}
${docs.map((d) => `\n## ${d.file} (${d.what})\n${d.text.length > KEEP ? `${d.text.slice(0, KEEP)}\n(cut here)` : d.text}`).join('\n')}`;
}
