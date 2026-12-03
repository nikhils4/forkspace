# Forkspace

**The editor for the age of agents.** An open source editor for [Claude Code](https://docs.anthropic.com/en/docs/claude-code) agents: run many on one canvas, branch any conversation from any step (the code branches too), review every change as a live diff, and learn how your codebase works.

[![Latest release](https://img.shields.io/github/v/release/nikhils4/forkspace?label=release&color=d4451b)](https://github.com/nikhils4/forkspace/releases)
[![MIT license](https://img.shields.io/badge/license-MIT-16140f)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-20%2B-4a463d)](https://nodejs.org)
[![Stars](https://img.shields.io/github/stars/nikhils4/forkspace?style=flat&color=8a8476)](https://github.com/nikhils4/forkspace/stargazers)

![Forkspace Code view: a live diff with a concept explained beside it](site/assets/code-learn.webp)

[Website](https://forkspace-app.netlify.app) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/nikhils4/forkspace/discussions) · Built by [nikhils4](https://github.com/nikhils4)

- **Direct.** Every prompt becomes a step on a canvas. Branch from any step and the code branches with it. Run many agents side by side.
- **Review.** See each branch's files with a live diff. Follow the agent as it edits. Approve risky steps right where they happen, even from your phone.
- **Learn.** A teacher for each project reads your code and explains how it works, why it matters and how it connects, in plain words.

Runs on your machine. Use it from the browser, as an installed app, or from your phone.

## Quick start

You need Node 20+, git, and an Anthropic API key.

```bash
git clone https://github.com/nikhils4/forkspace && cd forkspace
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # from https://console.anthropic.com
npm start                             # builds, then serves http://localhost:4747
```

Then, in **Settings**:

- **Keep running in the background** (macOS): starts Forkspace at login and restarts it if it stops. No terminal needed after this.
- **Install the app** from your browser for its own window and Dock icon.

Forkspace is a third-party app, so it signs in with an API key. Anthropic's terms ask third-party apps not to use Claude.ai logins.

### Updating

Forkspace ships as versions (see [CHANGELOG.md](CHANGELOG.md)). When one is out, the status bar shows **Update to x.y.z**. Open Settings to read what's new and click **Update**. Forkspace downloads it, reinstalls if needed, rebuilds, restarts, and the page reloads itself. It won't update while agents are running.

- Edits you made in the Forkspace folder are kept. If the update changes the same files, you get **Set aside my edits and update**, which moves them into `git stash` (bring them back with `git stash pop`).
- Pulled by hand while Forkspace was running? Settings shows **Update** to rebuild and restart.

By hand: `git pull && npm install && npm start`.

Maintainers: add a section to CHANGELOG.md, then `npm run release -- 0.3.0` (or `patch`, `minor`, `major`). It bumps the version, tags it with the notes, pushes, and makes a GitHub release.

## How it works

- **Board:** one project folder.
- **Step:** one prompt and everything the agent did for it.
- **Reply** to the latest step to continue. **Branch** from any earlier step to try another idea. The agent remembers the conversation up to that step and nothing after it.
- **Notes:** double-click the canvas (or press `n`). They sit above cards and land in free space. Write `- [ ] task` for a checklist you can tick, `# ` for a heading, `**bold**`. Paste or drop an image on a note and choose **Add image** or **Turn into text** (it types out what's written in the picture). Notes you want to keep but not see all the time (on-call steps, setup commands) go to **Notes** with the folder button; open them there to edit, or put them back on the canvas. Drag between dots to link anything.
- **Screenshots:** set your app's address (like `http://localhost:3000`) in board settings and Forkspace snaps it after each step that changes files, using the Chrome you already have. The newest screenshot becomes the thread's cover, so you can see at a glance what each thread built. You can also paste (`⌘V`) onto a selected step, drop an image on a card, or pick one from the card's menu.
- **Complete:** each thread has a circle above its first card. Click it when the thread is finished: it fills with a green tick and the whole thread fades back, so what's left stands out.

### Tasks

Every thread is a **task**, with its own tab along the top: one line with a status icon, the start of what you asked (or the name you gave it), and its tag as a coloured pill. Hover a tab to see where it stands. Tabs keep their place like a browser's; `←` `→` move between them and `+` starts a new one. When there are more tabs than fit, a tab that needs you or just finished and is scrolled out of sight lights a beacon at that edge ("1 needs you ›"); click it to bring the tab into view. **Tags** are yours to make: right-click a tab and choose **Tags…**, or press `T` while reading a task. Type a name like security or infra and press Enter; each new tag gets its own colour, and clicking its dot changes it. **Notes** are yours too: **Add a note** at the top of the step list (or press `N`) gives the task a sticky note that stays in view. It saves as you type, and the agent never sees it. Right-click a tab to rename it, mark it done, discard it or close finished tabs. **×** on a live task marks it done. Finished, kept and discarded tasks all wait in **History**: click as many as you like and each opens as a tab, which stays until you close it. From History you can also reopen a task or delete it for good. **Discard** never deletes anything; it only puts the task in History. **Canvas**, **Code** and **Map** sit as icons on the right (keys `1` to `4`).

Under the tab, three panes:

| Pane | What's there |
|---|---|
| **Left** | The task in a few words at the top (the page's title keeps what you asked), then its steps, one short line each (written by a small model once per step). Branches are side lanes, lettered B, C…, leaving from the step they grew from. A pulsing dot is working, amber needs you, red failed. Click a step to read it. Right-click a step and choose **Start the tree here** to hide everything above it: the tree moves up and the numbering starts there. Nothing is deleted (Keep still includes those changes), and **Show** at the top brings them back. |
| **Middle** | One step at a time, so picking another step swaps the page instead of scrolling past everything. What you asked sits as a quiet quote at the top. Then **Where it landed** (what it said at the end) or, while it works, **Now** (its latest thought, without the page jumping to the bottom). **Heading to** shows its plan with what's done. **How it got there** tells the story: its thinking and what it said along the way, with the tools it used shrunk to one quiet line between thoughts ("Read 2 files · Searched"; click for each one, its output and a Run button; a red "1 failed" shows when something broke). Then the files it edited (click one to see its diff). **Branch from here**, **Redo this step** and **Copy** sit under it, and Previous / Next at the bottom. When it finishes, a small green **Keep** sits in the header, with a menu for the other ways to keep it, **Done** and **Discard** (Discard moves it to History; only *Delete for good* there removes it); hover it to see which checks passed. While it works or needs you, a line above the reply box says so, with **Stop** or **Show me**. `J` `K` move between steps; when you're on the latest step, a new one opens as it starts. **Run** on a command, or on a shell block in the answer, runs it in one shell per task that starts in the task's folder, so a `cd` carries to the next command. The terminal opens at the bottom with the output, in a tab named after the task; **Fresh** there starts it over in the task's folder. |
| **Right** | What the step you're reading changed, file by file, plus the pull request. Hover a line and click **+** to comment on it, or use the comment icon on a file's header for the whole file. Comments sit under their line; **Send N to agent** puts them all in the message box as one review, with file and line, for you to send. `]` hides it for more reading room. |

**Keep** is the only thing that commits, and only when you say so: **Commit it** (as you, with your message, just the task's files), **leave the changes in your folder** uncommitted, or **open a pull request** (the agent pushes a branch and opens one with `gh`). For a task that worked in its own copy, Keep brings its changes into your folder first.

Clicking a card on the canvas, a search result or a running agent opens it here. The status bar along the bottom holds the board switcher, **Work**, **Notes**, **Learn**, running agents, **Terminal** and **Settings**. On a phone it stays the familiar chat, with tabs at the bottom.

### Terminal

Click **Terminal** in the status bar (or press `Ctrl+\``) for a real shell under the page, in the project folder. **Run** on a command opens it too, in the task's own tab. Fresh (the circle arrow) starts the shell you're on over in the same folder, and the arrow up **fills the window**. Terminals keep running when you hide the panel, and reopening shows what was on screen.

Phones and other paired devices can't open a terminal unless you allow it on the computer itself (Settings, Phone). On Linux the terminal needs build tools for `node-pty`; everything else works without it.

### Learn: a teacher for your codebase

Each project has a teacher. It reads the real code (it can't change anything) and explains it in plain words: how a part works here, which part of the business it serves, and how it connects to the rest, with links to the files.

- After each step an agent finishes, it writes a lesson about the parts of the code that step touched. Turn this off with **After each step** in the Learn panel, or in project settings.
- Ask it anything: "Where does checkout get its prices?" It explores and answers as a lesson, with questions to ask next.
- Open **Learn** in the sidebar or the top bar. Pick how it explains (new to code, new to this project, or expert) in project settings.

### Work in parallel without losing your place

Reading something while you want the agent to go on with something else? Pick **Work on this in parallel…** in the pane's ⋯ menu (or the split icon on any step). What you send starts a new branch in a pane beside; your pane stays held at the step you were reading, marked **Held**, until you click **follow latest**. When the branch has a pull request with comments or failing checks, **Fix PR items in parallel** in the pane header sends them to the agent the same way. If you scroll up to read, new output never pulls you down; **Latest** takes you there.

### Connections: Linear, GitHub and the rest

Agents use your claude.ai connectors (Linear, Gmail, Calendar and so on) and any MCP servers you added to Claude Code. Forkspace waits for them to connect before an agent starts, so the tools are there on the first turn. **Settings → Connections** shows what your agents can use right now, what needs a sign-in, and how to add what's missing (Linear: connect it on claude.ai, or run the `claude mcp add` line shown there). Agents read GitHub, including pull request comments, through the `gh` command line; Connections shows whether it's signed in. An agent can reply on a pull request (a comment, a review reply), but Forkspace asks you first every time. Pushing, merging, closing and other changes to GitHub stay off limits.

### Save a response for later

Hover anything an agent says (or a sub-agent's report) and click **Save**. It goes to **Notes**, under **To review**, with a link back to the agent and step it came from. Mark it **Reviewed** when you're done; it stays in Notes. The sidebar shows how many are waiting.

### Sub-agents and the adversary

When an agent hands work to a sub-agent, the sub-agent shows inside the agent's pane as its own small terminal: what it reads and runs, live, and its report at the end. While it works it's listed under its agent in the sidebar.

Every agent can call an **adversary**: a sub-agent whose only job is to break the work. It reads the change, checks each claim, runs the tests, tries nasty inputs, and reports what breaks, most serious first, with a verdict. It never edits files. Press **Challenge** on a pane to send it after what the agent just did, or turn on **Challenge every change** for a project.

**Make your own sub-agents** per project from **Sub-agents…** in the project's or a pane's ⋯ menu: a name, when to use it, what it should do, and whether it may change files. Agents hand them work when the job fits, or pick **Ask <name>…** in a pane's ⋯ menu.

### Branching the code, not just the chat

With **Separate copy per branch** (the default for git repos):

1. Each branch works in its own git worktree under `~/.forkspace/worktrees/`, on a branch named `forkspace/<id>`.
2. Forkspace never commits. After every step it saves a hidden snapshot of the worktree (a git object on no branch), so the step's changes can be shown. The work stays uncommitted for you to review and commit.
3. Branching from a step starts a new worktree with that step's code laid on top, uncommitted, so the branch sees the code exactly as it was then.

Branches never overwrite each other. To keep a result, click **Keep** on the task, or merge its `forkspace/<id>` branch like any other. A step's **Details** panel shows the branch, folder and diff, plus a command to continue from that exact point in your terminal.

**Same folder** mode works without git, but every agent edits the same files. Agents start from your last commit, so commit anything they need first.

### Bring in your Claude Code sessions

Already worked in this folder with the Claude Code extension or CLI? When you create a board, Forkspace offers to bring those sessions in (or use **Bring in Claude Code sessions** from the branch list or `⌘K`). Each prompt becomes a step you can continue or branch from.

- Continuing runs in your real folder, just like the original session.
- Branching starts from a snapshot of the folder as it is now, including uncommitted work. Your checkout and git staging are never touched.

## What runs behind the scenes

No magic. Here is everything, in plain words.

| Part | What it is |
|---|---|
| **The agents** | The same Claude Code you already use, through Anthropic's [Agent SDK](https://docs.anthropic.com/en/docs/claude-code/sdk). Your `~/.claude` settings, `CLAUDE.md`, MCP servers, hooks and skills all come along. |
| **The teacher** | A Claude model (Sonnet) with read-only tools (Read, Grep, Glob) explores your code and writes lessons. It can't change your files. |
| **Your key** | Agents and the teacher both run on your own Claude sign-in or API key, from your machine. |
| **Your code** | Never leaves your computer. Branches are plain git worktrees. Sessions are saved where Claude Code keeps them (`~/.claude/projects`), so `claude --resume` works on them too. |
| **Forkspace** | A small Node server on your machine plus a web page. Nothing is sent anywhere except the model calls to Anthropic. |

Why an API key and not your Claude.ai login? Anthropic asks apps built on Claude Code to use API keys. If no key is set, the SDK may fall back to an existing Claude Code login on your machine, but the supported way is a key.

## Moving to another Mac

In **Settings → Move to another Mac**, click **Export everything**. You get one `.forkspace` file with every board, step, note and concept, the Claude Code conversations behind them, and each branch's code (as a git bundle). Your access key and paired devices are not included.

On the other Mac:

1. Install Forkspace and clone or copy your projects.
2. Open **Settings → Move to another Mac → Import a file** and choose the file.
3. Check where each project lives (Forkspace guesses from the old path) and click **Import**.

Conversations continue where they left off and code branches come back as their own copies. Boards already on that Mac are skipped, so importing twice is safe. If a branch's code needs commits your copy of the repo doesn't have yet, pull first and import again.

## On your phone

Agents always run on your Mac. Your phone is a remote control.

1. Install [Tailscale](https://tailscale.com/download) on your Mac and phone, signed in to the same account.
2. In Forkspace, open **Settings**, find **Use Forkspace on your phone**, and turn it on. This serves Forkspace over HTTPS to your own devices only.
3. Scan the QR code with your phone, or open the address and type the 6-digit code.
4. On iPhone: Share, then **Add to Home Screen**, and pair from the installed app.

Turn on **Notifications** per device to get a ping when an agent needs you or finishes. On the phone you get Chat, Canvas and Code views, an **Agents** tab with Allow and Deny, and **Learn**.

Any other HTTPS tunnel works too: set its address in Settings.

## Permissions

Pick per board, change any time.

| Mode | Behaviour |
|---|---|
| Ask me | Risky steps wait for Allow, Always or Deny |
| Accept edits | File edits run on their own; commands still ask |
| Auto | Safe steps run; unsure ones ask |
| Plan only | Reads and plans, changes nothing |
| Full access | Never asks. Only for throwaway folders. |

Anything waiting on you glows amber, shows in the status bar, and adds a count to the tab title.

## Shortcuts

| Key | Action |
|---|---|
| `Enter` | Send (`Shift+Enter` for a new line) |
| `/` or `r` | Focus the message box |
| `⌘K` or `⌘P` | Search boards, branches, files and actions |
| `1` `2` `3` `4` | Agent, Canvas, Code, Map |
| `⌘\` | Show or hide the sidebar |
| `←` `→` | Previous or next task tab |
| `J` `K` | Next or previous step |
| `T` | Tag the task you're reading |
| `]` | Show or hide what changed |
| `n` | New note |
| `Ctrl+`` ` | Terminal |
| `Backspace` | Delete selected steps (and their branches) or notes |
| Click a step | Read it in Tasks |
| Right-click (long-press on a phone) | Menu for a step, note or empty canvas: reply, branch, explain, copy, recolour, delete |
| Right-click a board, or its `···` | Board settings, **Start fresh** (clear every card, keep the board), Delete board |

## Settings

In the app: phone access and pairing, notifications, background mode, updates, and **Sign out others**.

**Look and sound** sets the theme, accent colour, font, size and spacing, and the two sounds: one when an agent is ready (it finished while you were looking elsewhere) and one when it needs you. Each screen keeps its own choices, so your laptop can chime while your phone stays quiet.

### Agents side by side

Each agent shows as a pane, read like a terminal: what you asked on a shaded line, then each thing it said or did with the result under it, edits as red and green lines. **Split** (top right) puts the next agent beside it, up to three. ⌘-click an agent in the sidebar to open it beside the one you're on. **Changes** shows what the focused agent changed.

Projects show their own icon when their folder has one (a favicon or logo), and the sidebar sorts agents by what needs you: needs you, failed, ready, working, idle.

### Make it yours

For anything else, edit `~/.forkspace/custom.css`. It loads after Forkspace's own styles and shows on every open screen the moment you save. The file starts with the colours and parts you can change. Or ask any agent: "make Forkspace warmer, with a wider sidebar". It knows where the file is and how to edit it.

### What agents get from Forkspace

Every agent runs with three skills from [`agent-plugin/`](agent-plugin):

- **plain-language**: start with the result, short sentences, say what wasn't done, one clear question.
- **check-your-work**: run the project's own checks, read the diff, report exactly what ran and what passed.
- **forkspace-look**: change how Forkspace looks by editing `custom.css`, and nothing else.

Environment variables:

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | | Required |
| `PORT` | `4747` | |
| `HOST` | `127.0.0.1` | Keep it on localhost; agents can run commands on this machine |
| `FORKSPACE_HOME` | `~/.forkspace` | State, worktrees and logs |
| `FORKSPACE_EDITOR` | | Editor command for **Open in editor**. Without it, Forkspace tries VS Code, Cursor, then Finder. |
| `FORKSPACE_MENTOR_MODEL` | `haiku` | Model for small jobs: titles, commit messages |
| `FORKSPACE_TEACHER_MODEL` | `sonnet` | Model the teacher uses |

## Security

- Every connection needs an access key. Pages on the Mac itself get it automatically. Other devices pair with a 6-digit code that expires after 5 minutes, and wrong guesses are rate limited.
- A request only counts as local when it reaches the server directly over loopback, with a localhost `Host` header and no proxy headers. This blocks DNS rebinding and tunnelled requests.
- File reads are locked to the board's folder; `../` paths and symlinks that point outside are refused.
- **Sign out others** (Settings) rotates the key, so every paired device has to pair again.
- Keys live in `~/.forkspace/auth.json` and `push.json` (mode 600).

Forkspace runs agents with your user's permissions. Use Tailscale or another private tunnel for remote access; don't expose the port publicly.

## Development

```bash
npm run dev        # server with reload + Vite on http://localhost:5173 (Node 22.18+)
npm run typecheck
npm run build      # client to dist/, server to build/
```

- `server/`: agent runner (Claude Agent SDK), worktrees and checkpoints, the teacher, sessions import, updates, auth.
- `client/`: React app (canvas, chat, code view, settings), installable as a PWA.
- `shared/`: types shared by both.
- `site/`: the website.

## Roadmap

- Merge a branch back from the app
- Search across every step and note

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Questions go in [Discussions](https://github.com/nikhils4/forkspace/discussions). Security issues: see [SECURITY.md](SECURITY.md).

If Forkspace helps you, a star helps others find it.

## License

MIT · Built by [nikhils4](https://github.com/nikhils4). An independent project, not made by Anthropic.
