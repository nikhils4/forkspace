# Forkspace

**Run a team of agents. Stay on top of all of them.**

An open source workspace for [Claude Code](https://docs.anthropic.com/en/docs/claude-code). Run many agents side by side, see at a glance which one needs you, branch any step (the code branches too), and let an adversary try to break each change before you keep it.

[![Latest release](https://img.shields.io/github/v/release/nikhils4/forkspace?label=release&color=ff7a45)](https://github.com/nikhils4/forkspace/releases)
[![MIT license](https://img.shields.io/badge/license-MIT-27272a)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-20%2B-3f3f46)](https://nodejs.org)

![Forkspace: two agents side by side, one running two sub-agents, with the sidebar sorted by what needs you](site/assets/shot-hero.webp)

[Website](https://forkspace-app.netlify.app) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/nikhils4/forkspace/discussions)

## Quick start

You need Node 20+, git and an Anthropic API key. macOS or Linux.

```bash
git clone https://github.com/nikhils4/forkspace && cd forkspace
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # from console.anthropic.com
npm start                             # builds, then serves http://localhost:4747
```

Add a project folder, type what you want, and you have an agent. Start another and put them side by side.

Then, in **Settings**:

- **Keep running in the background** (macOS): starts Forkspace at login and restarts it if it stops.
- **Mac app** (macOS): a native Forkspace app in your Applications folder. It chimes and shows a banner when an agent finishes or needs you, even with its window closed. Built on your Mac, so there's nothing to download and macOS doesn't block it.
- **Install the app (other systems)** from your browser for its own window and Dock icon.

Forkspace is a third party app, so it signs in with an API key. Anthropic asks third party apps not to use Claude.ai logins.

## The layout

| Part | What it does |
|---|---|
| **Sidebar** | Projects, then every agent sorted by what it wants from you: needs you, failed, ready, working, idle. Sub-agents show under their agent while they work. History, Work, Learn, Notes and Settings sit at the bottom. |
| **Tabs** | One per agent. Drag to reorder, pin the ones you keep coming back to, `←` `→` to move between them. The selected tab and its sidebar row always match. |
| **Panes** | Each agent reads like a terminal: what you asked on a shaded line, then what it said and did, with each result under it and edits as red and green lines. **Split** puts another agent beside it, up to three. ⌘ click an agent in the sidebar to open it beside the one you're on. |
| **Status line** | Where you are, how many agents are idle or working, theme, **Terminal** and `⌘K`. |

**Canvas**, **Code** and **Map** views are one key away (`2` `3` `4`; `1` is back to agents).

## Know what needs you

- A chime when an agent is ready (it finished while you looked elsewhere) and another when it needs you. Each screen keeps its own sounds.
- A question or permission card shows in the pane. Answer with `Y` allow, `N` skip, or `A` always when it's offered. `Esc` stops the agent.
- The browser tab title counts what's waiting.

## Branch any step

Reply to continue. Branch from any earlier step to try another idea; the agent remembers the conversation up to that step and nothing after.

For git repos, each branch works in its own git worktree under `~/.forkspace/worktrees/`, on a branch named `forkspace/<id>`. Forkspace never commits. After every step it saves a hidden snapshot so the step's changes can be shown. Branching from a step lays that step's code on top, so the branch sees the code exactly as it was.

**Keep** is the only thing that commits, and only when you press it: **commit it** (as you, just the task's files), **leave the changes in your folder**, or **open a pull request**.

**Same folder** mode works without git, but every agent edits the same files.

## Work in parallel without losing your place

Reading something and want the agent to go on with something else? Pick **Work on this in parallel…** in the pane's ⋯ menu. What you send starts a new branch in a pane beside; your pane stays held at the step you were reading until you click **follow latest**.

If you scroll up to read, new output never pulls you down; **Latest** takes you there.

## Sub-agents and the adversary

When an agent hands work to a sub-agent, it shows inside the pane as its own small terminal, live, with its report at the end. Click it in the sidebar to jump there.

Every agent can call an **adversary**: a sub-agent whose only job is to break the work. It checks each claim, runs the tests, tries nasty inputs and reports what breaks, most serious first, with a verdict. It never edits files. Press **Challenge** on a pane and it writes the instruction into the message box. Add what to focus on, change anything you like, then send. Or turn on **Challenge every change** for a project.

**Make your own** from **Sub-agents…** in a project's or pane's ⋯ menu: a name, when to use it, what it should do, and whether it may change files.

## Learn: a teacher for your codebase

Each project has a teacher. It reads the real code (it can't change anything) and explains it in plain words: how a part works here, what part of the business it serves and how it connects to the rest, with links to the lines.

- After each step, it writes a lesson about the code that step touched. Turn this off with **After each step**.
- Ask it anything: "Where does checkout get its prices?"
- Pick how it explains (new to code, new to this project, or expert) in project settings.

## Save a response for later

Hover anything an agent says (or a sub-agent's report) and click **Save**. It goes to **Notes** under **To review**, linked back to the agent and step it came from. Mark it **Reviewed** when you're done.

## Connections

Agents use your claude.ai connectors (Linear, Gmail, Calendar and so on) and any MCP servers you added to Claude Code. Forkspace waits for them to connect, so the tools are there on the first turn. **Settings → Connections** shows what agents can use, what needs a sign in, and how to add what's missing.

Agents read GitHub, pull request comments included, with the `gh` command line.

## Terminal

**Terminal** in the status line (or `` Ctrl+` ``) opens a real shell in the project folder. **Run** on any command an agent suggests runs it in a terminal for that task. If that shell is busy (a dev server, a watcher), Run opens another beside it, numbered 1, 2, and never blocks.

Each command is its own block: a line above every prompt, and a bar beside each command that pulses while it runs, turns green when it works, and red with its exit code when it fails. This comes from a small hook added after your own zsh or bash startup files; set `FORKSPACE_SHELL_INTEGRATION=0` to turn it off.

On Linux the terminal needs build tools for `node-pty`. Everything else works without it.

## Safety

| Mode | Behaviour |
|---|---|
| Ask me | Risky steps wait for you |
| Accept edits | File edits run on their own; commands still ask |
| Auto | Safe steps run; unsure ones ask |
| Plan only | Reads and plans, changes nothing |
| Full access | Never asks. Only for throwaway folders. |

Whatever the mode, a guard refuses pushing, merging, closing, deleting and other changes to GitHub. Posting a pull request comment or review reply asks you first, every time.

## On your phone

Agents run on your computer. Your phone is a remote.

1. Install [Tailscale](https://tailscale.com/download) on both, signed in to the same account.
2. In **Settings**, turn on **Use Forkspace on your phone**.
3. Scan the QR code, or open the address and type the 6 digit code.
4. On iPhone: Share, then **Add to Home Screen**, and pair from the installed app.

Turn on **Notifications** per device to get a ping when an agent needs you or finishes.

## Make it yours

**Settings → Look and sound** sets theme, accent, font, size, spacing and the two sounds.

For anything else, edit `~/.forkspace/custom.css`. It loads after Forkspace's own styles and applies the moment you save. Or ask any agent: "make Forkspace warmer, with a wider sidebar". It knows where the file is.

## What agents get

The same Claude Code you already use, through Anthropic's [Agent SDK](https://docs.anthropic.com/en/docs/claude-code/sdk). Your `~/.claude` settings, `CLAUDE.md`, MCP servers, hooks and skills all come along. Sessions are saved where Claude Code keeps them, so `claude --resume` works on them too.

Every agent also gets three skills from [`agent-plugin/`](agent-plugin):

- **plain-language**: lead with the result, short sentences, say what wasn't done.
- **check-your-work**: run the project's own checks, read the diff, report exactly what ran.
- **forkspace-look**: change how Forkspace looks by editing `custom.css`, and nothing else.

Already worked in a folder with Claude Code? **Bring in Claude Code sessions** (from `⌘K`) turns each prompt into a step you can continue or branch.

## Shortcuts

| Key | Action |
|---|---|
| `Enter` | Send (`Shift+Enter` for a new line) |
| `/` | Focus the message box |
| `⌘K` or `⌘P` | Search projects, agents, files and actions |
| `1` `2` `3` `4` | Agents, Canvas, Code, Map |
| `←` `→` | Previous or next tab |
| `Y` `N` `A` | Allow, skip, always (on a question) |
| `Esc` | Stop the agent |
| `]` | Show or hide what changed |
| `⌘\` | Show or hide the sidebar |
| `` Ctrl+` `` | Terminal |

## Updating

When a new version is out, the status line shows **Update to x.y.z**. Open Settings, read what's new and click **Update**. Forkspace downloads, rebuilds and restarts itself. It won't update while agents are running.

**Settings → Move to another Mac** exports every project, step, note and branch's code into one file to import on the other machine.

## Configuration

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | | Required |
| `PORT` | `4747` | |
| `HOST` | `127.0.0.1` | Keep it on localhost; agents can run commands on this machine |
| `FORKSPACE_HOME` | `~/.forkspace` | State, worktrees and logs |
| `FORKSPACE_EDITOR` | | Command for **Open in editor**. Without it, Forkspace tries VS Code, Cursor, then Finder. |
| `FORKSPACE_MENTOR_MODEL` | `haiku` | Small jobs: titles, commit messages |
| `FORKSPACE_TEACHER_MODEL` | `sonnet` | The teacher |

## Security

- Your code never leaves your computer. The only calls out are model calls to Anthropic and the connectors you set up.
- Every connection needs an access key. Pages on the computer itself get it automatically; other devices pair with a 6 digit code that expires after 5 minutes, with wrong guesses rate limited.
- A request only counts as local when it reaches the server directly over loopback, with a localhost `Host` header and no proxy headers.
- File reads are locked to the project folder.
- **Sign out others** (Settings) rotates the key, so every paired device pairs again.

Forkspace runs agents with your user's permissions. Use Tailscale or another private tunnel for remote access; don't expose the port publicly. See [SECURITY.md](SECURITY.md).

## Development

```bash
npm run dev        # server with reload + Vite on http://localhost:5173 (Node 22.18+)
npm run typecheck
npm run build      # client to dist/, server to build/
```

- `server/`: agent runner (Claude Agent SDK), worktrees and snapshots, the teacher, the guard, updates, auth.
- `client/`: the React app, installable as a PWA.
- `agent-plugin/`: the skills every agent gets.
- `shared/`: types shared by both.
- `site/`: the website.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Questions go in [Discussions](https://github.com/nikhils4/forkspace/discussions).

## License

MIT · Built by [nikhils4](https://github.com/nikhils4). An independent project, not made by Anthropic.
