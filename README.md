| `Enter` | Send (`Shift+Enter` for a new line) |
| `/` | Focus the message box |
| `Shift+Tab` | Plan on or off, in the message box |
| `@` | Mention a file or folder, in the message box |
| `N` | New agent |
| `E` | Mark the agent done |
| `P` | The agent's pull requests |
| `W` | Preview your app |
| `⌥1` to `⌥9` | Run buttons |
| `⌘K` | Search projects, agents, files and actions |
| `⌘P` | Open a project: pick one and start an agent in it |
| `1` `2` `3` | Agents, Code, Map |
| `←` `→` | Previous or next tab |
| `Y` `N` `A` | Allow, skip, always (on a question) |
| `Esc` | Stop the agent. A message you had waiting is sent next |
| `]` | Open or close Changes |
| `⌘\` | Show or hide the sidebar |
| `` Ctrl+` `` | Terminal |
| `?` | Every shortcut |

Change any of them in the `?` sheet: click one and press new keys. They're saved in `~/.forkspace/keybindings.json`.

## Plan, setup and run buttons

**Plan** (by the message box, or `Shift+Tab`) has the agent read and write a plan without changing anything. **Build it** runs that plan in the same chat.

In a project's settings, **Setup for new agents** runs commands like `npm ci` in each new agent's copy before it starts. `$FORKSPACE_PROJECT` is the project's own folder, so `cp "$FORKSPACE_PROJECT/.env" .env` brings your env file along. **Run buttons** (`Name: command`, one per line) show under the play button on the agent's header.

# Forkspace

**Run a team of agents. Stay on top of all of them.**

An open source workspace for [Claude Code](https://docs.anthropic.com/en/docs/claude-code). Run many agents side by side, see at a glance which one needs you, branch any step (the code branches too), and let an adversary try to break each change before you keep it.

[![Latest release](https://img.shields.io/github/v/release/nikhils4/forkspace?label=release&color=ff7a45)](https://github.com/nikhils4/forkspace/releases)
[![MIT license](https://img.shields.io/badge/license-MIT-27272a)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-20%2B-3f3f46)](https://nodejs.org)

![Forkspace: agents in tabs, the sidebar with each project's agents, and a to-do list](site/assets/desk.webp)

[Website](https://forkspace-app.netlify.app) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/nikhils4/forkspace/discussions)

## Quick start

**On a Mac with Apple silicon:** [download Forkspace for Mac](https://github.com/nikhils4/forkspace/releases/latest/download/Forkspace-arm64.dmg) (macOS 13.5 or newer). Open it and drag Forkspace to Applications. It carries everything it needs, and uses your Claude Code login or an `ANTHROPIC_API_KEY` from your shell profile.

**From source** (macOS or Linux): you need Node 20+, git and an Anthropic API key. macOS or Linux. The GitHub CLI (`gh`, signed in) is optional; pull request watching needs it.

```bash
git clone https://github.com/nikhils4/forkspace && cd forkspace
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # from console.anthropic.com
npm start                             # builds, then serves http://localhost:4747
```

Add a project folder, type what you want, and you have an agent. Start another and put them side by side.

Then, in **Settings**:

- **Keep running in the background** (macOS): starts Forkspace at login and restarts it if it stops.
- **Agents carry on by themselves**: if Forkspace stops while agents are working, they pick up where they were when it starts again. On from the start.
- **Repeating tasks**: an agent does something every day at a time, or every few hours, with no window open. Ask for it in the chat, or right click an agent → Repeat on a schedule. You choose if it notifies you. Forkspace has to be running and the Mac awake; a missed time runs once when it's back.
- **Mac app** (macOS): a native Forkspace app in your Applications folder. It chimes and shows a banner when an agent finishes or needs you, even with its window closed. Compiled on your Mac from `mac/Forkspace.swift` when Xcode's command line tools are there, else taken from the copy built from that file in `mac/`. Signed on your Mac, so macOS doesn't block it.

Forkspace is a third party app, so it signs in with an API key. Anthropic asks third party apps not to use Claude.ai logins. Add yours in Settings → General → **Claude sign-in** (checked with Anthropic, then kept in `~/.forkspace/apikey.json`, readable only by you), or set `ANTHROPIC_API_KEY` before you start Forkspace. A key set at start wins.

## The layout

| Part | What it does |
|---|---|
| **Sidebar** | **Today** at the top: what needs you, what's ready to keep, and a box to start the next agent. Forkspace opens on it. Below it, every agent you're working on, from all your projects, one line each, as a triage inbox: **Needs you** (a question, a failure, or a pull request waiting on you), **Running** and **Done**. Each line is a state glyph, the name and how long ago; the project is in its tooltip. `j` and `k` move down and up the list, `Enter` opens, `e` marks done, `Esc` lets go. An agent stays there until you close it, or put it away from its menu. Finishing, a merge or a commit never moves it. **New agent** at the top starts one in the project you're in. In the new thread box, **Also in** lets the agent work in other projects too: each gets its own copy on the agent's branch, so their folders stay as they are. The phones pick several projects the same way. Projects aren't listed: press **⌘P** (Ctrl+P elsewhere), or click **Open a project**, to search them and start an agent in one. The same box has **Add a project**, the agents you put away, and each project's settings when you type its name. Sub-agents show under their agent while they work. History, Notes, Journal, Repeats and Settings are the icons at the bottom. |
| **Tabs** | One per agent. Drag to reorder, pin the ones you keep coming back to, `←` `→` to move between them. The selected tab and its sidebar row always match. |
| **Panes** | Each agent reads like a terminal: what you asked on a shaded line, then what it said and did, with each result under it and edits as red and green lines. **Split** puts another agent beside it, up to three. ⌘ click an agent in the sidebar to open it beside the one you're on. |
| **Status line** | Where you are, how many agents are idle or working, theme, **Terminal** and `⌘K`. |

**Code** and **Map** views are one key away (`2` `3`; `1` is back to agents).

## Home: an agent for everything else

Projects are for code. **Home**, at the top of the left bar, is for the rest. It works in your home folder with your files, your Chrome and the terminal, and knows your projects.

- **Everyday jobs:** "move the PDFs on my Desktop into a Bills folder", "fill in this job application in Chrome". It is told to stop and ask before anything that submits, sends, buys or deletes, and to end with a screenshot of the result (the booking, the sent form). Screenshots are saved on your Mac.
- **Coding goes to the right project.** Home starts an agent in that project, with its own context and rules, and checks on it for you. A new idea gets its own folder and project first.
- **Where was that agent?** Ask Home and it answers with a link to the agent. Click or tap it to open that project and the agent's tab, on the Mac or your phone. It searches agent names, what they were asked, branches and pull requests on every project.
- **Your tracker, if you connect one.** With a to-do and project tracker connected as an MCP server, Home keeps it current. It checks that new work has a project and a to-do. It adds them when you ask, and suggests them otherwise.
- It runs in Auto mode, and it's on your phone like any project. Remove it like a project if you don't want it.

## Summary of a chat

Click **Summary** in the chat's header (the button with the colour ring) for the chat written up like a PRD: in short, the problem, what changes for people using it, every decision and why, how it ended, learnings, open questions, then the technical details for engineers. Anyone can read it, technical or not. Fable writes it when you open it and new steps have finished since (Opus if Fable can't). It's also written once when you mark the chat done; otherwise nothing runs in the background. Set `FORKSPACE_SUMMARY_MODEL` to use another model.

## Know what needs you

- A chime when an agent is ready (it finished while you looked elsewhere) and another when it needs you. Each screen keeps its own sounds.
- A question or permission card shows in the pane. Answer with `Y` allow, `N` skip, or `A` always when it's offered. `Esc` stops the agent.
- A team that needs your approval or is stuck, and a pull request that needs you, chime and show a note in the browser too.
- The browser tab title counts what needs you: questions, teams and pull requests.
- Claude Code got logged out? The step that stopped shows **Log in**. Your browser opens to sign in, and once you're in, the agents that stopped for it start again. On your phone, or if the browser didn't open, open the login page there and paste the code it gives you.

## Branch any step

Reply to continue. Branch from any earlier step to try another idea; the agent remembers the conversation up to that step and nothing after.

For git repos, each branch works in its own git worktree under `~/.forkspace/worktrees/`, on a branch named `forkspace/<id>`. A new agent starts from the newest code: Forkspace fetches first, and if your folder is behind GitHub (you haven't pulled what was merged), the agent's copy starts at the remote's latest commit. Your folder isn't touched. If your folder has commits the remote doesn't, or the fetch fails (offline, signed out), it starts from your folder's commit. Forkspace never commits. After every step it saves a hidden snapshot so the step's changes can be shown. Branching from a step lays that step's code on top, so the branch sees the code exactly as it was.

**Keep** is the only thing that commits, and only when you press it: **commit it** (as you, just the task's files), **leave the changes in your folder**, or **open a pull request**.

**Same folder** mode works without git, but every agent edits the same files.

## See what changed, and ask about it

**Changes** (or `]`) opens every file the task changed in a window. Select any code to ask about it, branch from it or quote it in your reply. Comment on lines and send your comments to the agent as one review.

**Branches** show as sub-tabs under the thread's title once a thread has more than one: Main first, then each branch in its colour, with a dot when one is working or needs you. Click a tab to switch. Each tab shows only its own steps, and what you send goes to the tab you're on. The × on a branch tab closes it; its steps are kept, and **Reopen** in the ⋯ menu brings it back. The lines of a thread can read each other: an agent on a branch can look up what Main asked, did and answered, and Main can read its branches. Just ask, like "use what the other branch found". They only read, and only within their own thread.

**To-do** has two views. **Tabs** has a card for each open tab, in tab order, with the tasks you asked for in its chat, each with its sub-steps. Cards stay folded to one line (count, progress, next task); the tab you're on opens and highlights its card, and switching tabs folds the others. Click a card to open it, or its arrow to go to that tab. When you ask for work with several parts, or a plan with steps, the agent posts them on the card as it starts and ticks each step and task as it finishes them. When it didn't, Claude reads the chat after the step and does the same; questions don't become tasks. Open suggestions wait for your yes (approve one, or Approve all); finished ones go straight on the list. Done tasks and steps are hidden; Show done at the bottom of a card brings them back. Click a task or a step to tick or untick it; ⋯ opens the step that did it, adds it to My list, or removes it. Claude leaves anything you ticked or unticked alone. Turn it off at the bottom of the view. **My list** is your own list, one for all of Forkspace: every project shows the same one. It's sorted by priority (Urgent, High, Medium, Low); agents never see it. New items land at the top, under No priority, so you can sort them. Drag items to reorder them or to move them between groups. With a row focused: 0 to 4 sets the priority, x marks it done, Alt+↑/↓ moves it, Enter edits it. When a reply has a list in it, like a plan for the day, **To-do** on the reply adds each item. The printer button prints your open items and each tab's open tasks with a box to tick beside each, or saves them as a PDF.

## Watch two branches side by side

There is one way to branch: the branch button on any step. To watch two lines at once, ⌘ click a branch tab, or right click it and pick **Open beside**. The pane you're in stays on its own tab.

If you scroll up to read, new output never pulls you down; **Latest** takes you there.

## Sub-agents, the review and the adversary

When an agent hands work to a sub-agent, it shows inside the pane as its own small terminal, live, with its report at the end. Click it in the sidebar to jump there.

## Review before a pull request

Every agent has a **review** tool. It reads everything on the branch against the branch a pull request would merge into, committed or not, the way the pull request's bots and reviewers will. It also reads the repo's own review rules (BUGBOT.md, .cursor/rules, AGENTS.md, CLAUDE.md, nested ones next to the changed files) and what reviewers flagged on the repo's recent pull requests. It hunts for paths over the same data that disagree, statuses and error kinds left out, values the caller controls trusted for access, screens that keep stale state, and what breaks outside the test run. Then a checker opens each finding, tries to prove it, merges repeats and drops the wrong ones. What's left comes back with where, how it breaks and the smallest fix. A big branch gets one reviewer per kind of problem. It never edits files.

**Forkspace runs this review itself, once, at the end of a thread.** When a step pushes the work or opens a pull request, the review reads the whole thread's change. Before that, the latest step says it isn't reviewed yet, with **Review now** to read it any time. A line under the step shows it reading, then what it found. What it must fix goes back to the same agent once, under the project's own mode, and the review reads the fix when that step ends. Whatever is still found after that waits for you, with **Fix these** and **Review again**; the thread says Needs you. If the agent reads what was found and changes nothing (it's already fixed, say), the review settles: its reply says why, and nothing asks you again. Team mode has its own adversary and isn't reviewed here. **Skip** stops a review that's running. Each review uses a few dollars of usage. In a project's settings, **Review the work** turns it off, and **When it reads** can switch it to after every step that changes code.

Agents also run it once before a push. In Go mode Forkspace holds a push or a new pull request until the review has read the branch. Then the agent fixes what must be fixed and pushes, without reviewing its fixes again. Must-fix means a real bug, high or medium, not a guess. Low findings, like a missing test, go in the agent's report for you. A branch gets 2 reviews at most, unless you ask for another. Set `FORKSPACE_PR_REVIEW=off` to turn the hold off.

Every agent can also call an **adversary**: a sub-agent whose only job is to break the work, for a quick look mid-task. It checks each claim, runs the tests, tries nasty inputs and reports what breaks, most serious first, with a verdict. It never edits files. Press **Adversarial review** on an agent and it writes an instruction to run the review into the message box. Add what to focus on, change anything you like, then send.

**Make your own** from **Sub-agents…** in a project's or pane's ⋯ menu: a name, when to use it, what it should do, and whether it may change files.

## Team mode

**Team mode is per tab.** Flip **Solo / Team** in the box where you start a task: Team for a feature, Solo for a quick fix. Each tab's header shows a **Team** chip when it's on; click it to switch that tab or pick the reviewer (the builder's model, most thorough and the default, or Sonnet, cheaper). Turn a solo tab to Team and your next message starts with a brief. Project settings set the default for new tabs. A Team task runs as a small team:

1. **Understand.** The agent reads the code without changing anything and writes a brief: the goal, the approach, numbered checks that prove it's done, and what it will leave alone. It also lists plans, notes or CLAUDE.md lines that disagree with the code, because the code wins.
2. **Approve.** You read the brief and press **Approve and build**, or reply with changes. This is the only stop.
3. **Build.** The same agent builds exactly the brief.
4. **Check.** Forkspace runs your project's checks itself: typecheck, lint and test from package.json, cargo check or go vet, or commands you set.
5. **Challenge.** The review (above) reads the whole branch with the brief, tries every check in the brief itself, and returns a verdict with proof for each. Findings outside the brief, minor ones and guesses are set aside, so the work doesn't drift.
6. **Fix or finish.** Failing checks and real findings go back as the next step, round after round, with no limit, until it's clean. It stops and asks you only when it's going in circles: no fewer problems than 3 rounds before. When it's clean you get the evidence: each check with its proof, every round and what was set aside.

Step in any time by replying. The team waits, and **Carry on** has it check again.

**What the team remembers**, in project settings under Team mode:

- **Rules.** When a pull request reviewer or the adversary catches something the builder had to fix, Forkspace proposes a rule if it teaches something beyond that one change. You keep or drop it. Kept rules go to every brief, build and adversary. They lapse after 90 days unless they catch a change breaking them, or you renew them.
- **Weekly notes sweep.** A read-only check of CLAUDE.md, the README, docs and plans against the code. **Fix these notes** starts a task to update them.
- **Pull requests.** When a finished task's pull request gets a failing check or a conflict, the team fixes it, checks it again and tells you to push. Up to 3 times, then it asks you. New comments show **Needs you**: you decide, and **Have the agent handle them** sends them. Agents never push.
- **Parts at once.** If a brief splits into 2 or 3 parts that change different files, **Build parts at once** builds each in its own copy, checks each, then joins them and checks the whole.

## Pull requests it chases

A thread keeps an eye on its pull requests until each is merged or you close the thread. A thread can have several, say a planned series opened one by one, and each is chased on its own. Forkspace links one when the agent opens or views it, when the agent pushes a branch that has one, or when you run `gh pr create` or `git push` yourself in that thread's terminal (**Run** on a command does that). A pull request it finds is linked only when it's in this project's own GitHub repo and is your work: you opened it, or its branch is in your repo. Reading someone else's (a library's fix, say) links nothing. You can also paste any link.

**Work on a pull request never goes into the chat you're in.** It runs in a branch of the agent called **PR #12**, with its own copy of the code at the pull request's newest commit. Your chat, your folder and your git branch stay as they are, and it starts even while the main chat is busy. (In Team mode, a task fixes its own pull request in its own run.)

Forkspace watches each pull request, and its row on the right shows where it stands: failing checks, new comments, checks running, ready or merged. New failing checks and conflicts start a fix on their own:

- **Go mode:** the agent fixes, commits and pushes, then keeps watching.
- **Other modes:** the agent fixes and ends with the commit and push commands. Run them, and it keeps watching.

**Comments are always your call, in every mode.** When a reviewer or a bug finder comments, the agent reads the comment and the code, says whether it's right and what it suggests, and changes nothing. The pull request shows **Needs you** and you get a notification. Needs you lists each comment with three parts: **Comment** (what the reviewer said, in plain words), **Fix** (what solves it, or the reply to post when nothing should change) and **Plan** (what the agent will do once you say yes). The phones show the same. Answer in the chat ("1 yes, 2 leave it") and it does only that. **Do what it suggests** says yes to all of it.

**An agent's pull requests sit in a thin strip under its chat header**, one line each, the ones that need you first: the number, the title and where it stands, with ↗ for GitHub. Click one and it opens in a window over the chat, with its own chat and reply box, and a tab for each of the agent's other pull requests; `Esc` closes it. The card says what it needs from you, shows the open comments and failing checks, and has the button that moves it on. Click a row's name to fold it. All of them take messages at any time, whatever the others are doing, and a message to a pull request without a chat starts one. With more than one, the rest are listed at the top of the open one.

It never posts on GitHub for you; it drafts the reply for you to post. Outside Go mode a finished fix shows **Push it** until GitHub has your push, and the commands cover every fix you haven't pushed yet. After 3 fixes in a row on a pull request, or with **Fix pull requests on their own** off in project settings, the pull request shows **Needs you** with the reason.

In the sidebar, an agent with pull requests has a small branch mark after its name with how many, in the colour of the one that needs you most. Click it to list them under the agent, each with its number, title and state; click one to open its chat. An agent stays in the sidebar and the tabs until you close it, in either place. A merged pull request or a commit never puts it away. Below the agents, **Pull requests** starts folded: one line with a small coloured count per state at its end (amber needs you, blue checks running, green ready to merge, purple merged; hover one for its words). Merged ones count for a day. Click the heading or any count to open the list.

## Questions first, then live notes

Before a real task, an agent reads the code and asks every question that would change what it builds, in one round, with options and its pick. Then it builds without stopping. A quick, clear task skips the round. Go mode never asks; it writes its guesses as **Assumed:** lines instead.

While it works, the agent drops short notes in the chat, each in its own colour:

- **Why**: what it is about to do and why
- **Concept**: an idea or pattern the code uses, named
- **Decision**: what it picked and what it gave up
- **How it looks**: what someone will see or do

Pick how they're pitched (new to code, new to this project, or expert) in project settings. The phone apps show them too.

This is **Learn mode**, and it's on by default. Turn it off in Settings → General for a plain chat everywhere, or in one project's settings for just that project. Notes and diagrams already in a chat are hidden while it's off and come back when you turn it on.

### Learning cards

When an agent builds or changes how something works, fixes a bug, or you ask how a part works, it shows a card at that point in the chat:

- **One line to remember**: the idea in everyday words
- **A picture**: a call flow (with the way out when a step fails), a data model, the files by layer, a request on the wire, a sequence over time, or the states something moves through. What the work added or changed is marked
- **Under the hood**: what really happens, in order, with the real names and values, why it's built this way, what it was chosen over, and what would break it
- **Quick check**: a "what happens if" question, with the answer behind a click

Click a box or a name to see its code, with what the thread changed marked (on your computer; the phones show the card only). The files and names on a card are checked against your code before it shows.

**Got it** tells agents not to explain that again. **Explain another way** writes it again as one worked example, and agents know it wasn't clear yet. Both are kept in the Journal, and new agents start out knowing what you've been shown. Agents can get deep in the work and forget to teach, so Forkspace reminds one that has changed a fair amount of code without showing a card. Small changes get none.

Screenshots show in the chat too: any image a tool returns to the agent appears where it happened.

### Walk me through it

When an agent has written a lot of code, **Walk me through it** (under its last step, or at the top of Changes) turns the change into a guided tour. It follows the code the way it runs, from where it starts (a button, a route, a command) to where it ends (what is saved, sent or shown), in 3 to 12 stops. Each stop shows the few real lines that carry one idea, with the new ones marked, then what they do, one thing to notice and sometimes a quick "what happens if" question. Tests, generated files and small renames are listed at the end instead of getting stops.

Use ← and → or Next to move. Click a stop's file name to see that file's whole change, and select any code to ask about it. The lines always come from your code, never from the model. The tour is written once by one model call on your Mac and kept until the change moves on. The phone apps have it too, in the ⋯ menu and under the last step.

## Journal

Every concept, decision and learning card an agent makes is kept in the **Journal**, by date, with **Not clear yet** for the ones you asked to have explained again, with its project and the files it was about. Search it, filter by project or kind, and jump back to the step it came from. Lessons from the old Learn tab moved in as older entries.

## Save a response for later

Hover anything an agent says (or a sub-agent's report) and click **Save**. It goes to **Notes** under **To review**, linked back to the agent and step it came from. Mark it **Reviewed** when you're done.

## Connections

Agents use your claude.ai connectors (Linear, Gmail, Calendar and so on) and any MCP servers you added to Claude Code. Forkspace waits for them to connect, so the tools are there on the first turn.

**Settings → Connections** shows what agents can use in each project, and fixes it:

- The Claude account agents run on, GitHub through `gh`, and whether Chrome is set up.
- Every connector and MCP server, with its tools, where it's set up, and the error when it fails.
- **Sign in**, **Reconnect**, **Turn off** in one project, **Remove**.
- **Add a connection**: one click for Linear, Notion, Sentry, Jira and Confluence, Vercel, Supabase or Stripe (it opens their sign-in), or your own web address or command, for every project or just one.

It all goes through Claude Code's own settings, the same as `claude mcp add`, so what you set up here works in Claude Code too.

Agents can also use your own Chrome, with your tabs and sign-ins, but only when you ask: say "use Chrome" or "my browser" in your message. It works through Claude Code's Chrome connection, so Chrome needs the Claude extension, signed in to the same Claude account. A thread where you never asked has no Chrome tools.

Agents read GitHub, pull request comments included, with the `gh` command line.

## Your phone

Run your agents from the Forkspace iPhone app: reply with photos or files, start new ones, stop them, allow or deny what they ask, branch, comment on their changes and ask for an explanation. Pair it in Settings → Phone. The apps are in a private beta for now; to use one, build it yourself from [ios/](ios/README.md) or [android/](android/README.md). Open a project's app on the phone too: set its app address in project settings (like `http://localhost:3000`) and turn on Settings → Phone → **Open your apps on your phone**. The phone asks your Mac for each page and the Mac fetches it from that address, sealed the same way; nothing on your Mac is opened to the network. Your Mac does the work and keeps every file. The phone and Mac meet at a small relay and seal every message end to end, so the relay can't read them. How it works, and how to run your own relay: [ios/README.md](ios/README.md).

## Cloud

Run Forkspace on your own small Linux server, so agents keep going when your Mac is closed. Create an Ubuntu 24.04 server with 8 GB of memory at any provider, such as Hetzner or Hostinger, with your Mac's SSH key. Then type its address in Settings → Cloud and press **Set up**. It installs Forkspace in a locked-down container, closes every port but SSH and turns on security updates. Your Mac opens it through an SSH tunnel and your phone pairs with it like a Mac. Step by step, and what it changes on the server: [cloud/README.md](cloud/README.md).

## Terminal

**Terminal** in the status line (or `` Ctrl+` ``) opens a real shell in the project folder. **Run** on any command an agent suggests runs it in a terminal for that task. If that shell is busy (a dev server, a watcher), Run opens another beside it, numbered 1, 2, and never blocks.

A tab is named after the command it's running or the one that failed, with a dot: green while it runs, red when it failed, grey when it waits for you. The buttons on the right are the next step: open the address a server printed, stop what runs, run a failed command again, or **Ask the agent to fix it**, which puts the command and its error in the message box for you to send. **Run** lists all the scripts in the project's `package.json`. The status line shows a dot while something runs, also with the terminal hidden. Telling which command runs needs zsh; in other shells a tab shows the program's name.

Each command is its own block: a line above every prompt, and a bar beside each command that pulses while it runs, turns green when it works, and red with its exit code when it fails. This comes from a small hook added after your own zsh or bash startup files; set `FORKSPACE_SHELL_INTEGRATION=0` to turn it off.

**From your phone**, ⋯ → **Terminal** opens the agent's terminal on your Mac. The name at the top switches to any other terminal in the project: another agent's, or one you opened on the Mac. Each command shows as its own card with Ran or Failed, and long output shows its last 40 lines until you ask for all. Type a command at the bottom; while something runs, what you type answers it, and Stop is beside it. ⋯ has Clear, Restart and Copy all. Closing it loses nothing. It needs Settings → Phone → **Run commands from your phone**.

On Linux the terminal needs build tools for `node-pty`. Everything else works without it.

## Safety

| Mode | Behaviour |
|---|---|
| Ask me | Risky steps wait for you |
| Accept edits | File edits run on their own; commands still ask |
| Auto | Safe steps run; unsure ones ask |
| Plan only | Reads and plans, changes nothing |
| Full access | Asks only before something that can't be undone. Only for throwaway folders. |
| Go | Runs on its own, up to opening the pull request: commits, reviews once and fixes what it must, pushes its branch and opens it. Choosing Go counts as asking for that, also where a CLAUDE.md says not to push unless asked. Protected branches, tags, releases, repo settings and anything that can't be undone wait for you |

**Nothing destructive without your yes, in any mode.** Every agent, Home included, stops and asks before something that can't be undone or that others will see:

- deleting files git can't bring back (untracked or uncommitted work, ignored files like `.env`, anything outside a git repo); build output like `dist` and `node_modules` is fine. In Go mode new and changed files in the repo go ahead, because Forkspace saves them as a hidden commit first; ignored files and very large piles still ask
- throwing away uncommitted changes (`git reset --hard`, `git clean`, `git checkout` or `restore` of changed files, dropping a stash). In Go mode these go ahead, except dropping a stash and `git clean -x`: Forkspace first saves the whole folder as a hidden commit, and the chat says how to get it back
- force-pushing, deleting branches or tags, closing pull requests
- dropping or deleting data in a database, also one on your Mac (except in Go mode, below), Docker volumes and images, wiping disks
- replacing a whole file when git doesn't have what's in it now; files the agent made itself in this chat, logs and build output are fine
- publishing or unpublishing packages, pushing images, deploying
- changing something on another machine, or sending a web request off your Mac that changes something; looking around is fine
- a connected service's tools that delete, cancel, send, post, comment, invite, publish or pay; a calendar event asks only when it has guests

In Go mode, opening the pull request and commenting on it are part of the job and don't ask.

In Go mode you can also turn on **Merge pull requests when ready** in the project's settings (off unless you do). Once an agent's pull request has every check passed, no open comments, any approval it needs, and GitHub says it can merge, Forkspace merges it with the repo's own merge method. It waits a couple of minutes on the same commit first, merges only that commit, never overrides the repo's rules, and leaves the branch in place. If GitHub refuses, the pull request says why.

It only does plain merges. Right before merging it reads the description, labels, comments, reviews and open review threads again. It leaves the merge to you, and says why, if any of them has a warning or caution, a "don't merge" or WIP, an order to keep (a deploy request or migration that goes first, "merge after #12", "depends on"), or a step outside the merge, or if the pull request doesn't merge into the repo's main branch.

In Go mode, a database on your Mac, or in a container on it, is the agent's: it can migrate, seed, reset and wipe it without asking. That holds when the command or the project's `.env` points at this machine. A database anywhere else, or one Forkspace can't place, still waits for your yes, migrations included.

Agents are told this rule, and a guard checks each command before it runs. It reads the scripts in your `package.json` too. It is a safety net, not a wall: other script files are judged by their name, not by what's inside. `npm run check:guard` tests it.

Outside Go mode, the guard refuses pushing, merging, closing, deleting and other changes to GitHub, and the agent gives you the commands to run instead. Opening an issue, or posting a comment or review reply, asks you first, every time.

Commits and pull requests stay yours: agents add no "Co-Authored-By: Claude" line to commits and no "Generated with Claude Code" line to pull requests. This holds even if your Claude Code settings set their own attribution text.

## Make it yours

**Settings → Appearance** sets theme, accent, font, size, spacing and the two sounds.

For anything else, edit `~/.forkspace/custom.css`. It loads after Forkspace's own styles and applies the moment you save. Or ask any agent: "make Forkspace warmer, with a wider sidebar". It knows where the file is.

## What agents get

The same Claude Code you already use, through Anthropic's [Agent SDK](https://docs.anthropic.com/en/docs/claude-code/sdk). Your `~/.claude` settings, `CLAUDE.md`, MCP servers, hooks and skills all come along. Sessions are saved where Claude Code keeps them, so `claude --resume` works on them too.

Every agent also gets three skills from [`agent-plugin/`](agent-plugin):

- **plain-language**: lead with the result, short sentences, say what wasn't done.
- **check-your-work**: run the project's own checks, read the diff, report exactly what ran.
- **forkspace-look**: change how Forkspace looks by editing `custom.css`, and nothing else.

**Your other projects come along too.** Claude Code keeps memory and chats per folder, so on its own an agent knows nothing about what you did in another folder. Forkspace tells every agent the titles of the memory notes saved in your other folders. It also gives agents a search over those notes and every past chat on this Mac, from Forkspace and from Claude Code alike, and lets them read one chat. Ask about something you built elsewhere and the agent looks it up and says where it found it. Agents can open code and docs in your other Forkspace projects without asking. Config, anything named like a secret, searching and writing there ask as before.

Already worked in a folder with Claude Code? **Bring in Claude Code sessions** (from `⌘K`) turns each prompt into a step you can continue or branch (the newest 500 of a very long session).

## Shortcuts

| Key | Action |
|---|---|
| `Enter` | Send (`Shift+Enter` for a new line) |
| `/` | Focus the message box |
| `⌘K` | Search projects, agents, files and actions |
| `⌘P` | Open a project: pick one and start an agent in it |
| `1` `2` `3` | Agents, Code, Map |
| `←` `→` | Previous or next tab |
| `Y` `N` `A` | Allow, skip, always (on a question) |
| `Esc` | Stop the agent. A message you had waiting is sent next |
| `]` | Open or close Changes |
| `⌘\` | Show or hide the sidebar |
| `` Ctrl+` `` | Terminal |

## Updating

When a new version is out, the status line shows **Update to x.y.z**. Open Settings, read what's new and click **Update**. Forkspace downloads, rebuilds and restarts itself. While agents are working, Settings lists them (click one to open its tab) and the button becomes **Stop all and update**.

**Settings → Move to another Mac** puts your projects and their settings, steps, notes, to-dos, journal, repeating tasks, attached files and each branch's code into one file to import on the other machine. Uncommitted work in the branches comes along and is still uncommitted there. What can't come along is listed when you export, with why.

- On the other Mac each project needs its folder first: clone the repo, then import and point Forkspace at it.
- Repeating tasks arrive switched off, so two Macs don't both run them. Full access and Go mode arrive as Ask me. Team mode's check commands are not brought in.
- Files git ignores (like `.env` and `node_modules`) stay behind, and so do uncommitted files whose name looks like a key. Work in the project folder itself is yours to push or copy.
- The file holds your code and everything said in your chats, so keep it private. Forkspace's access key, sign-ins and phone pairing are never in it.

## Configuration

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | | Required |
| `PORT` | `4747` | |
| `FORKSPACE_HOME` | `~/.forkspace` | State, worktrees and logs |
| `FORKSPACE_EDITOR` | | Command for **Open in editor**. Without it, Forkspace tries VS Code, Cursor, then Finder. |
| `FORKSPACE_MENTOR_MODEL` | `haiku` | Small jobs: titles, commit messages |
| `FORKSPACE_TEACHER_MODEL` | `sonnet` | Team mode's weekly notes sweep |
| `FORKSPACE_REVIEW_MODEL` | `opus` | The review |
| `FORKSPACE_LIVE_OUTPUT` | on | `off`: a running command shows its output only when it ends |
| `FORKSPACE_SUBAGENT_QUIET_MS` | `1200000` (20 min) | A helper agent that does nothing new for this long is stopped |
| `FORKSPACE_SUBAGENT_MAX_MS` | `14400000` (4 h) | A helper agent still working is stopped after this long in all |
| `FORKSPACE_ADVERSARY_MODEL` | `sonnet` | Team mode's reviewer when a tab picks Sonnet |
| `FORKSPACE_PR_REVIEW` | on | `off`: Go mode pushes without waiting for a review |
| `FORKSPACE_RECALL` | on | `off`: agents don't see or search your other folders' notes and chats |
| `FORKSPACE_UPDATE_CHECK` | on | `off`: don't fetch release tags from GitHub every 15 minutes. Settings can still check. |

**Keep running in the background** copies these settings into the service when you turn it on. Change one later and turn it off and on again.

## Security

- Your code never leaves your computer except in what agents send to Anthropic's models. Forkspace itself calls out only for:
  - model calls to Anthropic, and the connectors you set up;
  - `git fetch` of release tags from the repo you cloned, at start and every 15 minutes (`FORKSPACE_UPDATE_CHECK=off` stops it);
  - `gh` calls to GitHub for pull requests you link or open;
  - a one time speech model download (about 550 MB, from Hugging Face) the first time you press the mic;
  - the phone relay, only after you turn on Settings → Phone. It sees sealed messages, not their text.
- Forkspace only opens on the Mac it runs on. It listens on loopback and turns away anything that isn't a direct local request: a loopback connection with a localhost `Host` header and no proxy headers. Tunnels and other devices get nothing.
- Every connection also needs an access key, which pages on this Mac read from Forkspace itself. Other web pages in your browser can't.
- File reads are locked to the project folder.
- Agents can search your memory notes and past chats in every folder on this Mac without asking, so they know your other projects. Keys and passwords in common forms are hidden from what the search returns. Set `FORKSPACE_RECALL=off` to turn this off.

Forkspace runs agents with your user's permissions. See [SECURITY.md](SECURITY.md).

## Development

```bash
npm run dev        # server with reload + Vite on http://localhost:5173 (Node 22.18+)
npm run typecheck
npm run check:store  # saving and reading back, with damaged files (also check:guard, check:changes, check:patch, check:terminal)
npm run build      # client to dist/, server to build/
```

- `server/`: agent runner (Claude Agent SDK), worktrees and snapshots, live notes and the journal, the guard, updates, auth.
- `client/`: the React app.
- `mac/`: the Mac app (one Swift file; `mac/build.sh` rebuilds the checked-in program).
- `agent-plugin/`: the skills every agent gets.
- `shared/`: types shared by both.
- `site/`: the website.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Questions go in [Discussions](https://github.com/nikhils4/forkspace/discussions).

## License

MIT · Built by [nikhils4](https://github.com/nikhils4). An independent project, not made by Anthropic.

The Geist and JetBrains Mono fonts are under the SIL Open Font License 1.1: [client/public/fonts/OFL.txt](client/public/fonts/OFL.txt).
