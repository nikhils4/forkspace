import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { nanoid } from 'nanoid';
import type { TerminalInfo } from '../shared/types.ts';
import { HOME, getBoard } from './store.ts';
import { commandEnded, commandStarted, setRunsPeek, startRun, terminalGone } from './runs.ts';

// Real terminals in the app, on this machine, through node-pty (the same library VS Code uses).
// Terminals belong to a board and keep their recent output, so closing the panel or a reconnect
// never loses what was on screen.

type Pty = {
  onData: (f: (d: string) => void) => void;
  onExit: (f: (e: { exitCode: number }) => void) => void;
  write: (d: string) => void;
  resize: (c: number, r: number) => void;
  kill: () => void;
  /** The program in the foreground right now (macOS and Linux). */
  readonly process?: string;
};

interface Term extends TerminalInfo {
  pty: Pty;
  buffer: string;
  /** The end of the last chunk when it stopped inside an OSC 133 mark. */
  oscTail?: string;
  /** The command zsh said it's about to run, until it starts. */
  nextCmd?: string;
}

// Read the shell's own marks (OSC 133) to know when each command starts and how it ended, so a
// Run button can say Ran or Failed from the real exit code instead of guessing.
// zsh also says which command it's about to run (633;E, base64), so commands you type count as runs.
const OSC133 = /\x1b\](?:133;([ACD])(?:;(-?\d+))?|633;E;([A-Za-z0-9+/=]*))(?:\x07|\x1b\\)/g;
function readMarks(t: Term, d: string) {
  const s = (t.oscTail ?? '') + d;
  t.oscTail = undefined;
  let changed = false;
  for (const m of s.matchAll(OSC133)) {
    if (m[3] !== undefined) {
      t.nextCmd = Buffer.from(m[3], 'base64').toString('utf8').slice(0, 4000);
    } else if (m[1] === 'C') {
      t.busy = true;
      changed = true;
      t.cmd = t.nextCmd?.trim() || undefined;
      commandStarted(info(t), t.nextCmd);
      t.nextCmd = undefined;
    } else if (m[1] === 'D') {
      t.busy = false;
      t.finished = (t.finished ?? 0) + 1;
      t.lastExit = Number(m[2] ?? 0) || 0;
      changed = true;
      commandEnded(info(t), t.lastExit);
    }
  }
  // A mark split across chunks: keep its start for the next one.
  const cut = s.lastIndexOf('\x1b');
  const rest = s.slice(cut);
  if (cut >= 0 && rest.length < 2048 && ('\x1b]133;'.startsWith(rest.slice(0, 7)) || '\x1b]633;'.startsWith(rest.slice(0, 7))) && !/\x07/.test(rest)) t.oscTail = rest;
  if (changed) emit({ type: 'termList', boardId: t.boardId });
}

// Live shells only: one that has exited holds nothing and doesn't count. One cap across all
// projects, only there to stop a runaway.
const MAX_TOTAL = 50;
// Exited shells stay as tabs so you can read how they ended; past this many, the oldest go.
const MAX_EXITED = 20;
const MAX_BUFFER = 256 * 1024;
const terms = new Map<string, Term>();

type Emit = (msg: { type: 'termData'; id: string; data: string } | { type: 'termExit'; id: string; code: number } | { type: 'termList'; boardId: string }) => void;
let emit: Emit = () => {};
export const setTerminalEmitter = (f: Emit) => (emit = f);

// node-pty is optional: Linux needs build tools for it. Without it, the terminal says so.
let ptyLib: { spawn: (file: string, args: string[], opts: object) => Pty } | null | undefined;
export function loadPty() {
  if (ptyLib !== undefined) return ptyLib;
  try {
    const require = createRequire(import.meta.url);
    ptyLib = require('node-pty');
    ptyDir = path.dirname(require.resolve('node-pty/package.json'));
    fixHelper();
  } catch {
    ptyLib = null;
  }
  return ptyLib;
}

// node-pty 1.1 ships its macOS helper without the execute bit, and every npm install (each
// update runs one) puts it back that way. Without it every new terminal fails with
// "posix_spawnp failed", so check it before each spawn, not just once.
let ptyDir = '';
function fixHelper() {
  if (process.platform !== 'darwin' || !ptyDir) return;
  for (const arch of ['darwin-arm64', 'darwin-x64']) {
    const helper = path.join(ptyDir, 'prebuilds', arch, 'spawn-helper');
    try {
      if (fs.existsSync(helper) && !(fs.statSync(helper).mode & 0o111)) fs.chmodSync(helper, 0o755);
    } catch {}
  }
}

export const terminalSupported = () => !!loadPty();

// ---- shell integration ----
// The shell marks where each prompt, command and result starts (OSC 133, the same marks VS Code,
// iTerm and Warp use), so the terminal can draw each command as its own block with its exit code.
// Your own startup files still run first and unchanged. FORKSPACE_SHELL_INTEGRATION=0 turns it off.
const SI_DIR = path.join(HOME, 'shell');
const ZSH_HOOKS = `
__fs_precmd() { local s=$?; [[ -n $__fs_ran ]] && printf '\\e]133;D;%s\\a' "$s"; __fs_ran=; printf '\\e]133;A\\a'; }
__fs_preexec() { __fs_ran=1; printf '\\e]633;E;%s\\a' "$(print -rn -- "$1" | base64 | tr -d '\\n')"; printf '\\e]133;C\\a'; }
autoload -Uz add-zsh-hook 2>/dev/null && { add-zsh-hook precmd __fs_precmd; add-zsh-hook preexec __fs_preexec; }
`;
// Each file runs yours with ZDOTDIR pointing at your folder, then points zsh back here for the next one.
const zshFile = (name: string, after = '') => `__fs_here=$ZDOTDIR; ZDOTDIR=$FORKSPACE_USER_ZDOTDIR
[[ -f "$ZDOTDIR/${name}" ]] && . "$ZDOTDIR/${name}"
FORKSPACE_USER_ZDOTDIR=$ZDOTDIR; ZDOTDIR=$__fs_here; unset __fs_here
${after}`;
const BASH_INIT = `[ -f /etc/profile ] && . /etc/profile
for __fs_f in ~/.bash_profile ~/.bash_login ~/.profile; do [ -f "$__fs_f" ] && { . "$__fs_f"; break; }; done; unset __fs_f
__fs_prompt() { local s=$?; [ -n "$__fs_ran" ] && printf '\\e]133;D;%s\\a' "$s"; __fs_ran=1; printf '\\e]133;A\\a'; return $s; }
__fs_ran=
PROMPT_COMMAND="__fs_prompt\${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
PS0=$'\\e]133;C\\a'"\${PS0:-}"
`;
function writeIntegration() {
  fs.mkdirSync(path.join(SI_DIR, 'zsh'), { recursive: true });
  const files: [string, string][] = [
    ['zsh/.zshenv', zshFile('.zshenv')],
    ['zsh/.zprofile', zshFile('.zprofile')],
    ['zsh/.zshrc', zshFile('.zshrc', ZSH_HOOKS)],
    // Last file at login: zsh is left pointing at your own folder afterwards.
    ['zsh/.zlogin', zshFile('.zlogin', 'ZDOTDIR=$FORKSPACE_USER_ZDOTDIR\n')],
    ['bash-init.sh', BASH_INIT],
  ];
  for (const [rel, body] of files) {
    const f = path.join(SI_DIR, rel);
    try {
      if (fs.readFileSync(f, 'utf8') === body) continue;
    } catch {}
    fs.writeFileSync(f, body);
  }
}

function shell(): { file: string; args: string[]; env: Record<string, string> } {
  if (process.platform === 'win32') return { file: process.env.COMSPEC || 'powershell.exe', args: [], env: {} };
  const file = process.env.SHELL || (fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash');
  const name = path.basename(file);
  if (process.env.FORKSPACE_SHELL_INTEGRATION !== '0') {
    try {
      writeIntegration();
      if (name === 'zsh') return { file, args: ['-l'], env: { ZDOTDIR: path.join(SI_DIR, 'zsh'), FORKSPACE_USER_ZDOTDIR: process.env.ZDOTDIR || os.homedir() } };
      if (name === 'bash') return { file, args: ['--init-file', path.join(SI_DIR, 'bash-init.sh')], env: {} };
    } catch {}
  }
  return { file, args: ['-l'], env: {} };
}

const info = (t: Term): TerminalInfo => ({ id: t.id, boardId: t.boardId, branchId: t.branchId, cwd: t.cwd, title: t.title, createdAt: t.createdAt, exited: t.exited, used: t.used, running: t.running, tag: t.tag, busy: t.busy, finished: t.finished, lastExit: t.lastExit, cmd: t.cmd?.slice(0, 400) });

// Keep each tab's "what's running" up to date (yarn dev, node, vim…). Only tells screens when it changes.
const SHELLS = new Set(['zsh', 'bash', 'sh', 'fish', 'login', '-zsh', '-bash', 'powershell.exe', 'cmd.exe', 'pwsh']);
setInterval(() => {
  const changed = new Set<string>();
  for (const t of terms.values()) {
    if (t.exited !== undefined) continue;
    let p = '';
    try {
      p = path.basename(t.pty.process ?? '');
    } catch {}
    const running = p && !SHELLS.has(p) ? p : undefined;
    if (running !== t.running) {
      t.running = running;
      changed.add(t.boardId);
    }
  }
  for (const boardId of changed) emit({ type: 'termList', boardId });
}, 1500).unref();

export function openTerminal(boardId: string, cwd: string, branchId: string | undefined, cols: number, rows: number, tag?: string): TerminalInfo {
  const lib = loadPty();
  if (!lib) throw new Error('The terminal needs node-pty, which could not load here. On Linux, install build tools and run npm install.');
  roomFor();
  const exited = [...terms.values()].filter((t) => t.exited !== undefined);
  for (const t of exited.slice(0, Math.max(0, exited.length - MAX_EXITED + 1))) closeTerminal(t.id);
  if (!fs.existsSync(cwd)) throw new Error('That folder no longer exists.');
  const { file, args, env: extraEnv } = shell();
  fixHelper();
  let pty: Pty;
  try {
    pty = lib.spawn(file, args, {
      name: 'xterm-256color',
      cols: Math.max(20, Math.min(400, cols || 100)),
      rows: Math.max(5, Math.min(200, rows || 30)),
      cwd,
      env: { ...process.env, ...extraEnv, TERM: 'xterm-256color', COLORTERM: 'truecolor', FORKSPACE: '1' },
    });
  } catch (e: any) {
    throw new Error(`Could not start a shell (${file}): ${e?.message ?? e}`);
  }
  const n = [...terms.values()].filter((t) => t.boardId === boardId).length + 1;
  const t: Term = { id: nanoid(8), boardId, branchId, cwd, title: `${path.basename(file)} ${n}`, createdAt: Date.now(), pty, buffer: '', tag: typeof tag === 'string' ? tag.slice(0, 80) : undefined };
  terms.set(t.id, t);
  pty.onData((d) => {
    t.buffer = (t.buffer + d).slice(-MAX_BUFFER);
    emit({ type: 'termData', id: t.id, data: d });
    if (t.oscTail || d.includes('\x1b')) readMarks(t, d);
    // A terminal tied to a thread: a PR it opened, or a push, links to the thread.
    if (t.branchId && (d.includes('/pull/') || /^To\s/m.test(d))) prHook(t.branchId, t.buffer.slice(-6000));
  });
  pty.onExit(({ exitCode }) => {
    t.exited = exitCode;
    terminalGone(t.id);
    emit({ type: 'termExit', id: t.id, code: exitCode });
  });
  emit({ type: 'termList', boardId });
  return info(t);
}

/** Throws, naming what holds the slots, when one more live shell would be too many. */
function roomFor() {
  const live = [...terms.values()].filter((t) => t.exited === undefined);
  if (live.length < MAX_TOTAL) return;
  const per = new Map<string, number>();
  for (const t of live) per.set(t.boardId, (per.get(t.boardId) ?? 0) + 1);
  const where = [...per].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${getBoard(id)?.name || 'a removed project'} (${n})`);
  throw new Error(`${MAX_TOTAL} terminals are open across your projects: ${where.join(', ')}. Close one in any of them first.`);
}

let prHook: (branchId: string, tail: string) => void = () => {};
/** Hears terminal output that may name a pull request (github.ts links it). */
export const setTerminalPrHook = (fn: typeof prHook) => (prHook = fn);

/** A terminal's state without its output. */
export const termInfo = (id: string) => {
  const t = terms.get(id);
  return t ? info(t) : null;
};

export const listTerminals = (boardId: string) => [...terms.values()].filter((t) => t.boardId === boardId).map(info);

export function attachTerminal(id: string) {
  const t = terms.get(id);
  if (!t) throw new Error('That terminal is gone.');
  return { ...info(t), buffer: t.buffer };
}

export function writeTerminal(id: string, data: string) {
  const t = terms.get(id);
  if (!t || t.exited !== undefined || typeof data !== 'string') return;
  t.pty.write(data.slice(0, 64 * 1024));
  if (!t.used && /[\r\n]/.test(data)) {
    t.used = true;
    emit({ type: 'termList', boardId: t.boardId });
  }
}

export function resizeTerminal(id: string, cols: number, rows: number) {
  const t = terms.get(id);
  if (!t || t.exited !== undefined) return;
  if (!Number.isFinite(cols) || !Number.isFinite(rows)) return;
  try {
    t.pty.resize(Math.max(20, Math.min(400, Math.floor(cols))), Math.max(5, Math.min(200, Math.floor(rows))));
  } catch {}
}

export function clearTerminal(id: string) {
  const t = terms.get(id);
  if (t) t.buffer = '';
}

export function closeTerminal(id: string) {
  const t = terms.get(id);
  if (!t) return;
  terms.delete(id);
  terminalGone(id);
  try {
    t.pty.kill();
  } catch {}
  emit({ type: 'termList', boardId: t.boardId });
}

/**
 * Run a command in a task's own shell (tag "run:<task id>"), the way the desktop's Run button does:
 * the last idle one with that tag, else a new one beside a busy one. Used from the phone.
 */
export function runTagged(boardId: string, cwd: string, branchId: string | undefined, tag: string, cmd: string): TerminalInfo {
  const mine = [...terms.values()].filter((t) => t.boardId === boardId && t.tag === tag && t.exited === undefined);
  let t = mine.filter((x) => !x.running && !x.busy).at(-1);
  if (!t) t = terms.get(openTerminal(boardId, cwd, branchId, 100, 30, tag).id)!;
  const before = info(t);
  startRun({ boardId, rootId: tag.startsWith('run:') ? tag.slice(4) : undefined, cmd }, before);
  sendCommand(t.id, cmd);
  return before;
}

/** Type a command in and press Enter. Several lines go in as one paste so zsh takes them as one block. */
export function sendCommand(id: string, cmd: string) {
  const t = terms.get(id);
  if (!t) return;
  // bash doesn't say which command it runs; zsh does, and replaces this.
  t.nextCmd = cmd;
  const multi = cmd.includes('\n');
  writeTerminal(t.id, multi && /zsh/.test(t.title) ? `\x1b[200~${cmd}\x1b[201~\r` : `${cmd.replace(/\r?\n/g, '\r')}\r`);
}

/** A desktop Run button's command, in the terminal it picked: logged as a run, then sent. */
export function runInTerminal(id: string, cmd: string, rootId: string, ident?: string) {
  const t = terms.get(id);
  if (!t || t.exited !== undefined) throw new Error('That terminal has closed.');
  const e = startRun({ boardId: t.boardId, rootId, ident, cmd }, info(t));
  sendCommand(id, cmd);
  return e;
}

/** Terminal output as plain text: colours, cursor moves and the shell's marks taken out. */
function plain(s: string) {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][A-Za-z0-9]|\x1b[=>78]/g, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => (l.includes('\r') ? l.slice(l.lastIndexOf('\r', l.length - 2) + 1).replace(/\r$/, '') : l))
    .join('\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}

/** The end of a terminal's output as plain text (colours and cursor moves taken out), and its state. */
export function peekTerminal(id: string, max = 8000) {
  const t = terms.get(id);
  if (!t) return null;
  return { ...info(t), out: plain(t.buffer).slice(-max) };
}

/** One command and what it printed, read from the shell's marks. exit is missing while it runs. */
export type TermBlock = { cmd: string; out: string; exit?: number };
const MARK = /\x1b\](?:133;([ACD])(?:;(-?\d+))?|633;E;([A-Za-z0-9+/=]*))(?:\x07|\x1b\\)/g;

/**
 * A terminal's recent commands, each with its own output and exit code, oldest first, so a phone can
 * show them one by one. `before` is output that isn't inside a command (or all of it, in a shell without
 * the marks). Each output keeps its last `each` characters.
 */
export function termBlocks(buffer: string, keep = 20, each = 4000): { blocks: TermBlock[]; before: string } {
  const blocks: TermBlock[] = [];
  let before = '';
  let said: string | undefined;
  let promptAt = -1;
  let open: { cmd: string; from: number } | undefined;
  let last = 0;
  const clipOut = (s: string) => {
    const out = plain(s).replace(/^\n+|\s+$/g, '');
    return out.length > each ? `…${out.slice(-each)}` : out;
  };
  for (const m of buffer.matchAll(MARK)) {
    const at = m.index!;
    if (m[3] !== undefined) said = Buffer.from(m[3], 'base64').toString('utf8').trim().slice(0, 2000);
    else if (m[1] === 'A') {
      if (!open && !blocks.length) before += buffer.slice(last, at);
      promptAt = at + m[0].length;
    } else if (m[1] === 'C') {
      // bash doesn't say the command: the prompt line it was typed on is the next best thing.
      const typed = promptAt >= 0 ? plain(buffer.slice(promptAt, at)).trim().split('\n').pop()!.trim() : '';
      open = { cmd: said || typed || 'command', from: at + m[0].length };
      said = undefined;
      promptAt = -1;
    } else if (m[1] === 'D') {
      // Its start is gone (cleared, or the kept output rolled past it): what's left still counts as its output.
      blocks.push({ cmd: open?.cmd ?? (said || '…'), out: clipOut(buffer.slice(open?.from ?? last, at)), exit: Number(m[2] ?? 0) || 0 });
      open = undefined;
    }
    last = at + m[0].length;
  }
  if (open) blocks.push({ cmd: open.cmd, out: clipOut(buffer.slice(open.from)) });
  else if (!blocks.length && promptAt < 0) before += buffer.slice(last);
  return { blocks: blocks.slice(-keep), before: clipOut(before) };
}

/** A terminal's state with its commands as blocks, for the phone. */
export function readTerminal(id: string) {
  const t = terms.get(id);
  if (!t) return null;
  return { ...info(t), ...termBlocks(t.buffer) };
}

/** Clear what it shows: here, and on the Mac's screen too when the shell is at its prompt. */
export function wipeTerminal(id: string) {
  const t = terms.get(id);
  if (!t) return;
  t.buffer = '';
  if (t.exited === undefined && !t.busy && !t.running) t.pty.write('\x0c');
}

/** A fresh shell in the same place, with the same tag, in place of this one. */
export function restartTerminal(id: string): TerminalInfo {
  const t = terms.get(id);
  if (!t) throw new Error('That terminal is gone.');
  // Closed first, so a restart at the limit of open terminals still works.
  const { boardId, cwd, branchId, tag } = t;
  closeTerminal(id);
  return openTerminal(boardId, fs.existsSync(cwd) ? cwd : os.homedir(), branchId, 100, 30, tag);
}

/** A board was deleted: its terminals go with it. */
export function closeBoardTerminals(boardId: string) {
  for (const t of [...terms.values()]) if (t.boardId === boardId) closeTerminal(t.id);
}

for (const sig of ['exit', 'SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    for (const t of terms.values())
      try {
        t.pty.kill();
      } catch {}
  });

export const homeDir = os.homedir;

setRunsPeek((id) => {
  const t = terms.get(id);
  return t ? info(t) : null;
});
