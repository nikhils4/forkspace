// Commands a side question may run: ones that only look (git status, ls, npm ls). Anything that
// could change a file, the repo or a service is refused. When unsure, it says no.

const SIMPLE = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'pwd', 'echo', 'which', 'stat', 'du', 'df',
  'uniq', 'cut', 'diff', 'date', 'basename', 'dirname', 'realpath', 'true', 'cd', 'jq',
]);

const GIT = new Set(['status', 'log', 'diff', 'show', 'blame', 'ls-files', 'ls-tree', 'rev-parse', 'describe', 'shortlog', 'grep', 'cat-file', 'merge-base', 'count-objects']);
const NPM = new Set(['ls', 'list', 'view', 'info', 'outdated', 'explain', 'why', '-v', '--version']);
const GH_READ = new Set(['view', 'list', 'status', 'diff', 'checks']);

/** The words of one simple command, quotes taken off. */
const wordsOf = (seg: string) => (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));

function segmentOk(seg: string): boolean {
  const w = wordsOf(seg.trim());
  if (!w.length) return true;
  const [cmd, sub, ...rest] = w;
  const args = w.slice(1);
  if (SIMPLE.has(cmd)) return true;
  if (cmd === 'sed') return !args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place') || /(^|;)\s*[wW]\s/.test(a));
  if (cmd === 'sort') return !args.some((a) => /^-[a-zA-Z]*o/.test(a) || a.startsWith('--output') || a.startsWith('--compress'));
  // rg --pre runs a program on each file; tree -o writes one.
  if (cmd === 'rg') return !args.some((a) => a.startsWith('--pre'));
  if (cmd === 'tree') return !args.some((a) => a === '-o');
  if (cmd === 'find') return !args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(a));
  if (cmd === 'node' || cmd === 'python3' || cmd === 'python') return args.length === 1 && /^(-v|--version|-V)$/.test(args[0]);
  if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn') return !!sub && NPM.has(sub);
  if (cmd === 'git') {
    if (!sub) return false;
    if (GIT.has(sub)) return !args.some((a) => a === '--output' || a.startsWith('--output=') || a === '--ext-diff' || a === '-O' || a.startsWith('--open-files-in-pager'));
    if (sub === 'reflog') return rest.length === 0 || rest[0] === 'show';
    // Listing only: a bare name would make a branch.
    if (sub === 'branch') return rest.every((a) => /^(-a|-r|-v|-vv|--all|--remotes|--list|--show-current)$/.test(a));
    if (sub === 'remote') return rest.length === 0 || (rest.length === 1 && rest[0] === '-v');
    if (sub === 'stash') return rest[0] === 'list' || rest[0] === 'show';
    if (sub === 'tag') return rest.length === 0 || rest[0] === '-l' || rest[0] === '--list';
    return false;
  }
  if (cmd === 'gh') {
    if (sub === 'api') return !args.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)$/.test(a) || /^-[XfF]./.test(a) || /^--(method|field|raw-field|input)=/.test(a));
    return ['pr', 'issue', 'run', 'repo', 'release', 'workflow'].includes(sub ?? '') && GH_READ.has(rest[0] ?? '');
  }
  return false;
}

/** True when every part of the command only looks. */
export function looksOnly(command: string): boolean {
  const c = command.trim();
  if (!c) return false;
  // No command substitution, process substitution, or writing to files (2>&1 and >/dev/null are fine).
  if (/[`]|\$\(|<\(|>\(/.test(c)) return false;
  const noSafe = c.replace(/\d?>&\d/g, '').replace(/\d?>\s*\/dev\/null/g, '');
  // Split on ; | & and newlines outside quotes (quoted text can't run anything once $( and ` are out).
  const quoted: string[] = [];
  const bare = noSafe.replace(/"[^"]*"|'[^']*'/g, (q) => `\u0000${quoted.push(q) - 1}\u0000`);
  if (/["']/.test(bare) || />/.test(bare)) return false;
  const back = (seg: string) => seg.replace(/\u0000(\d+)\u0000/g, (_, i) => quoted[Number(i)]);
  // Leading VAR=value changes how a command behaves; keep it out.
  return bare.split(/&&|\|\||[;|&\n]/).every((seg) => !/^\s*\w+=/.test(seg) && segmentOk(back(seg)));
}
