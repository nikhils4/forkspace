// Commands a pull request's agent left for you to run (it can't push outside Go mode), and whether a
// "Needs you" line is only that. Those are a to-do for you, never a question to answer: answering
// one sent the agent back to say the same commands again, round and round.

/** The commands in its last shell block that touches git, one per line, without prompts and comments. */
export function commandsOf(text: string): string[] {
  const blocks = [...text.matchAll(/```[ \t]*(bash|sh|shell|zsh|console|terminal)?[^\n]*\n([\s\S]*?)```/gi)]
    .filter((m) => !m[1] || /^(bash|sh|shell|zsh|console|terminal)$/i.test(m[1]))
    .map((m) => m[2]);
  const pick = [...blocks].reverse().find((b) => /(^|\n)\s*(\$\s*)?git\s/.test(b));
  if (!pick) return [];
  return pick
    .split('\n')
    .map((l) => l.replace(/^\s*\$\s?/, '').trimEnd())
    .filter((l) => l.trim() && !/^\s*#/.test(l))
    .slice(0, 20)
    .map((l) => l.slice(0, 400));
}

/** A "Needs you" line that only asks you to run the commands or push. */
export const onlyRun = (need: string | undefined) =>
  !!need && (/\b(run|paste|execute|copy)\b[^.?!]*\b(commands?|terminal|block)\b/i.test(need) || /^\s*(please\s+)?(commit and push|push|commit)\b/i.test(need));

/** The commands as one line for a terminal: each runs only if the one before worked. */
export const asOneRun = (cmds: string[]) => (cmds.some((c) => /\\$/.test(c)) ? cmds.join('\n') : cmds.join(' && '));
