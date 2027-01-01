# Changelog

Each version here is a release. Forkspace shows these notes in Settings when an update is ready.
To cut one: add a section below, then run `npm run release -- <version>`.

## 0.231.0

- **Answer an agent from the sidebar.** Rest the mouse on an agent that needs you and its preview opens for use. It shows the last thing the agent said, and its question or approval, with the same buttons as in the chat: Allow, Always, Skip, Run it myself, or pick answers and Send. Side questions waiting for your OK work the same way. Move the mouse into the preview to use it. It says "Sent" and closes when you answer. If it waits on something you can't answer there (a review's findings, a team's plan, a pull request), it says what, with **Open chat**. The same works on the tabs at the top.
- **Earlier is back in the sidebar.** **Move to Earlier** did nothing you could see, because the sidebar had no Earlier section. Now it sits under Done. It holds finished agents you haven't opened for 4 hours, and any you move there from the row's menu or by dragging. **Move back to Done** or drag it up to bring one back. Opening one brings it back to Done too.

## 0.230.0

- **Update git and gh from Forkspace.** Settings → Updates has a new Developer tools section. It shows the git and gh your agents use, their versions, and whether Homebrew has newer ones. One button updates them.
- **They update by themselves too.** Once a day, while no agent is working, Forkspace updates them through Homebrew. Settings says what it did last and when. Switch it off there if you'd rather do it yourself.
- **Only Homebrew's copies are touched.** If your agents use Apple's git, or a gh from another installer, Forkspace leaves it alone and shows the one command that would fix that.
- **Fix it from the chat.** When a new chat says gh is too old, it now has an Update now link right beside the warning.

## 0.229.0

- **Chats stay at the newest line.** The main chat, side questions, the reader and Watch's chat kept following new words, but not when the space for them got shorter. Then a longer message, a pull request bar, a question for you or files you attached pushed the last lines, and the working line, out of view above the box. Now they scroll back down as long as you were at the end. Scroll up to read and they leave you there, as before.
- **Following works from the first moment.** An agent opened while its steps were still loading could stop following its chat until you switched away and back. It follows as soon as it has loaded now.

## 0.228.0

- **Watch's terminal is typed so you can read it.** A command at the prompt now goes in a letter at a time you can follow, about three times slower than before. Code in the editor types at the same speed as before.
- **The pointer's box stays up.** It no longer vanishes when a step ends: it stays until the next step takes its place. A quick step waits until its box has been on screen long enough to read, from 1.4 seconds for a few words up to 5 for a long reason. At ½× or ¼× the agent waits through that too. At 1× and 2× the agent doesn't wait, so when it gets ahead, the replay goes back to its quicker pace to catch up.

## 0.227.0

- **The pointer says what it's doing.** A small box rides with the pointer in Watch. On a command it shows the command and, in plain words, what it does. On an edit it shows the file, how many lines go in and out, and why the agent is making the change. On a read, the file and the lines it reads. On a search, what it looks for. It moves to the other side near the edge of the screen.
- **Pick Watch's speed.** **Speed** at the top of Watch goes ¼×, ½×, 1× or 2×. Below 1× the agent itself waits before each step until the replay has shown the one before, so it's never more than one step ahead of you, and the top says "Agent waits for you". The speed is only for Watch: leave it and the agent is back to full speed at once, and Watch opens at 1× every time. A wait never lasts more than 40 seconds a step, and ends if the Watch window closes.

## 0.226.0

- **Watch's chat floats over the code.** It's a card over the editor's bottom-right corner now, not a column, so the code gets the whole width. Drag it anywhere by its top bar. Fold it to a small pill that shows the agent's latest line, and click the pill to open it again. It remembers where you left it, and opens by itself when the agent asks you something.
- **The pointer moves like a hand.** It travels from the file list to the line it opens, and on to the terminal, on a smooth curve that starts slow and stops slow, instead of jumping. The editor scrolls down to the spot instead of snapping there, and the pointer stays with the caret while it types, and with the command as it's typed at the prompt.
- **Pointing at one pull request lights only that one.** In the sidebar's Pull requests, hovering a pull request used to light up every pull request from the same agent. Now it's just the one under your mouse, and its agent. Pointing at the agent still lights all of its pull requests.

## 0.225.0

- **Send is instant.** The message box empties and is free the moment you press Send, with no spinner. If a message can't be sent, its text comes back with the reason, as before. Files you attach while one is sending stay for the next, and a second Send goes right after the first.
- **Dictation is ready in about a second, not five to ten.** When you stopped speaking, Forkspace waited up to 1.5 seconds for the browser's last words, ran Whisper (about a second), then ran an AI pass for another 2 to 6 seconds to add punctuation and fix names. Whisper already punctuates and is given your project's names, and in a test the AI pass changed one capital letter. Now Whisper starts at once and its text is used as it is. The AI pass still runs when Whisper isn't set up. Pressing Send while you dictate empties the box straight away, and the message goes as soon as Whisper has written it.
- **A new agent starts without waiting on the network.** Before making the agent's copy of the code, Forkspace fetched the newest code from GitHub, while you waited: about a second, up to 10 on a slow connection. Now it fetches while you type the task, and Send uses that fetch if it's less than a minute old.
- **Saving doesn't hold up the reply.** Each send saved everything before answering, which took up to a few hundred milliseconds in a big workspace. Now the answer goes first and the save follows straight after.

## 0.224.0

- **The chat is in Watch.** A column down the right shows the conversation as it happens: what you asked, what the agent says back, each thing it does as a small line (click one to open its file), what it's doing right now, and messages waiting for the step to end. The message box and its questions for you sit at the bottom of it. The Why panel is gone, since its reasons are now the agent's own words in the chat.
- **Architecture is your project's tree.** In place of the boxes, it shows the real folder tree. Folders the agent works in are open, the rest folded with how many files they hold. Each file it touched is a card where it lives: read, edited or new, lines in and out, what it uses and what uses it (from the files' imports), and "it's here" on the one it's working in now. A few untouched files sit around them for context. **Add notes from the map** puts a one-line note from the project's map on files and folders.
- **Watch covers the agent's whole run.** Files from its earlier steps now show in the tree and the changes, not only from its last few steps. The chat shows its last 8 steps.

## 0.223.0

- **Drive Watch yourself.** Click any folder or file in the tree, switch and close tabs, scroll, and press ⌘F to find in a file. **Go to file** at the top of the files finds any file by name. A file you open shows what the agent has changed in it so far. The moment you touch anything the screen is yours and the replay steps aside. The terminal, the reasons and the changes keep updating, and the tab the agent is on gets a dot. **Follow agent** takes you straight back to the file it's on now.
- **Point the agent at lines.** Select some lines and press **Ask about lines 5–7**. They go with your next message, quoted with their file and line numbers.
- **Architecture view in Watch.** Switch the middle from **Code** to **Architecture** to see the project's parts, with the ones the agent is touching lit up (read, edited or new), the one it's on now pulsing, and lines for what uses what. It uses the project's map when there is one. Without one, the parts are the project's folders, and lines draw in from the imports in the files it opens. **Draw the real map** builds the map. Click a part to see its files, and click a file to open it.
- **A file's changes show right in a linked folder.** For a project opened through a link (anything under `/tmp` on a Mac, or a linked folder), every file looked new in the Code view's changes, as if nothing had been there before. Now only what really changed shows.

## 0.222.0

- **Watch an agent code, like you used to.** Press **O** (or the code button at the top of the sidebar) and one agent's work plays out like an editor. Its project's files are on the left, and folders open as it goes into them. A pointer clicks each file it opens, the lines it reads light up, and its edits are typed out line by line, old text marked and taken out, new text going in. Underneath, where the terminal sits, are the commands it ran with their output, what it said it was about to do and why, and the files it touched, grouped by part of the project with lines added and taken out. Its edits arrive whole, so the typing is a replay. When the agent gets ahead it speeds up, and far behind it jumps, so it's never more than a few actions behind. An edit waiting for your OK isn't typed until it's made. You can message the agent and answer its questions without leaving, and pick any agent at the top. Esc leaves.
- **Constellation is gone.** Watch takes its place, its key and its button. If you'd changed Constellation's shortcut, the new key carries over to Watch.
- **Files under /tmp show in the Code view.** On a Mac an agent can write `/private/tmp/...` for a project in `/tmp/...`. Those files didn't show as changed in the Code view, and now they do.

## 0.221.2

- **Learning cards break less often.** About one card in ten never showed up, and you saw "could not be parsed as JSON" instead. The agent wrote the card, but Claude Code couldn't read it before Forkspace ever got it, and almost always on long cards: none of the cards under 2,000 characters broke, and about one in four over 3,500 did. Agents are now asked to keep cards to about 2,000 characters, and if one still breaks, to send it once more at half the length instead of the same card again.

## 0.221.1

- **Helpers waiting on you or on a long command aren't stopped.** Forkspace stops a helper (sub-agent) that does nothing for 20 minutes, and it counted waiting as doing nothing: a helper whose command sat waiting for your OK, or ran one long render or download, was stopped mid-work. Now a helper with a command still out is left alone, and the 20 minutes count from when that command ends. The 4-hour limit still applies.

## 0.221.0

- **Smooth while agents work, even in long chats.** One style rule (it held Constellation's dots still under a pull request window) made the browser restyle the whole page every time anything new appeared anywhere: about 35 ms for each new line or tool row in a long chat. Now it's a class Constellation sets itself, and a new row costs 2 ms. In a chat with 2,000 events and five agents streaming, the window went from about 90 to 120 frames a second, the worst frame from over 140 ms to under 30 ms, and the short freezes while scrolling are gone.
- **Lists are worked out once, not ten times.** The sidebar, tabs, dock, Today and the open chat each rebuilt the list of every agent on every streamed word, and finding an agent's newest step looked through every step once per level of its chat. Now each is worked out once per change and shared.
- **Sub-agents send only what's new.** A sub-agent's whole transcript went to the window each time it did one more thing, hundreds of kilobytes many times a second. Now only its new actions go: about 200 bytes.
- **Shell commands don't hold up Forkspace.** Around every command an agent ran, Forkspace looked at the project's changed files with git and read them while everything else waited, so every window froze briefly each time. Now that happens in the background.
- **A side question that needs your OK shows as Needs you.** When a side question wanted to run something, it asked only in its own window. The sidebar, Today, the dock and your phone still showed the agent as finished, so you didn't know it was waiting. Now they show **Needs you**.
- **Scrolling a chat does less work.** Measuring where you are reading, which of your messages is on screen and the pinned header now happens once a frame instead of on every scroll event.

## 0.220.1

- **Learning cards fail far less.** About 4 in 10 cards were refused, so the agent had to send them again. The biggest cause: an agent working in a sibling project (a backend beside its frontend) wrote a short file path, and the card was refused even though Forkspace knew the full path. Now it uses that path and draws the card. A text a few characters over its limit is shortened instead of refused. Played back against past chats, 24 of the 45 refused cards would now draw.
- **Agents don't slip into History.** A finished agent could be marked done by one stray key: `E` on the Mac, whenever the message box didn't have focus, with no question. On the phones a long swipe on a row did the same. Now every Mark done on the Mac shows **Undo**, a long swipe on iPhone and Android only shows the buttons (tap Done to close), and History says what closed each agent ("by E key on the open agent", "by Done on the phone"). Forkspace's log notes it too.
- **See which Forkspace tools fail, and why.** `npm run tool-health` reads your saved chats and lists each of Forkspace's own agent tools with how often it failed, grouped by cause, with the latest example. Add `-- --days 7` or `-- --tool diagram` to narrow it.

## 0.220.0

- **Pull request commands are a to-do, not a question.** Outside Go mode the agent can't push, so it leaves you commands to run. Forkspace showed those as a question with "Do what it suggests". Pressing it sent the agent back to give the same commands again, round and round. Now they show in their own colour as **For you to run**, with the commands, Copy, **Run in terminal** and **I ran them**. The phones show them the same way, with Copy and **I ran them**.
- **Git decides what's left to push.** Forkspace now asks git, in the pull request's own folder, what isn't on GitHub yet, and shows it: commits not pushed, files not committed. Once nothing is left, the card goes, also when there was nothing to change.
- **Only a real suggestion gets a button.** A question with no suggestion no longer shows "Do what it suggests". You answer it in the chat.
- **A task working on its pull request shows as Running.** When the agent was fixing its pull request (failing checks, review comments), the task showed Ready in the sidebar, Today and on your phone, as if nothing was happening. Now it shows Running, with the pull request's work as its current line. Needs you and a failed step still come first.

## 0.219.0

- **Notes on answers.** Select any part of an agent's answer and press **Note** (or N). Write what you think of it and keep reading. Nothing is sent. Noted text stays highlighted, and its mark lets you change or delete the note. Your next message in that chat takes every note along, each under the part it's about, so the agent works with all of them. The box shows which notes will go, and you can take one out. You can send notes on their own, with nothing typed. They go with messages from your phone too.

## 0.218.0

- **Helper agents aren't cut off while they work.** Forkspace stopped any helper agent after 20 minutes, even one in the middle of a big build. Twice in one day that killed a build partway, and the agent then said you had stopped it. Now a helper is stopped only after 20 minutes with nothing new done, or 4 hours in all. When Forkspace stops one, the agent is told it was Forkspace, so it carries on with the work instead of blaming you.
- **Esc closes a popup without stopping the agent.** Pressing Esc to close History, the Team mode popup, the mode picker, a status bar widget or a sheet also stopped the agent behind it. Now Esc only closes the popup. With nothing open, Esc still stops the agent.
- **Pictures show whole.** Screenshots in the chat were cut to a fixed box from the top, so a tall page showed only its top half. Pictures you sent were cut to small squares. Now each shows in its own shape, all of it. Opened big, a tall picture used to run past the window and get cut off. Now it fits the window. The iPhone app showed very tall or very wide screenshots cropped too, and now shows them whole.

## 0.217.0

- **Opens about 6 times faster.** A window used to get every chat's whole history when it opened: 25 MB on one real workspace, about 1 second, with a 770 ms freeze. Now it gets finished steps without their history, and a chat fetches its own when you open it. Same workspace: 1.4 MB, about 160 ms, no freeze, a quarter of the memory. Reconnecting after sleep is just as quick. Steps that are working come whole, as before.
- **Saving while agents work is 25 times cheaper.** Each save read every step in the workspace, about 75 ms on a big one, every second or two. Now steps that finished and didn't change are skipped, 3 ms a save, with a full read every 10 seconds and on quit.
- **Smaller app script.** The map's drawing library loads only when you open the map: the main script went from 886 KB to 703 KB.

## 0.216.0

- **The review stops looping.** An agent ran the review, fixed what it found, then reviewed its fixes, over and over: one thread spent 66 minutes on 20 reviews after 23 minutes of building. Now an agent reviews once, fixes what must be fixed and pushes. Go mode lets the fix round go up without another review. A branch gets 2 reviews at most, unless you ask for one.
- **Must-fix means a real bug.** Only high or medium findings that aren't a guess hold a push. Low ones, like a missing test or a narrow timing gap, go in the agent's report for you to decide.
- **No third look at the end.** When the agent already reviewed and fixed, Forkspace's own end review doesn't read it again. **Review now** still does.

## 0.215.0

- **Go mode stops less for local Terraform and OpenTofu.** `fmt`, `validate`, `version`, `providers`, `graph`, `get` and `init -backend=false` run without a stop in every mode, also after `-chdir=`. `plan` runs in Go mode. `apply`, `destroy`, `output` and a plain `init` still ask.
- **Go mode deletes new files after saving a copy.** Deleting or moving files git doesn't have yet, inside the repo, goes ahead once Forkspace has saved the folder as a hidden commit, like the uncommitted changes in 0.214.0. Ignored files like `.env`, anything outside the repo and very large piles still ask.
- **Knows a folder by its name.** In `V=build/out && rm -rf $V`, a name set once to a plain path is read as that path, so the check sees what is really deleted.

## 0.214.0

- **Go mode doesn't stop to throw away uncommitted changes.** `git checkout` of a file, `git restore`, `git reset --hard`, `git switch --discard-changes` and `git clean` go ahead, because Forkspace first saves the whole folder, new files too, as a hidden commit. The chat says how to get it back. Dropping a stash and `git clean -x` still ask, and so does every other mode.
- **Says why a model declined.** When Opus declines a step and another model carries on, the line now says what its safety check flagged (security work, say) and its own reason when it gives one. It says when the rest of the chat stays on the other model. Side questions say it too.

## 0.213.0

- **The review runs once, at the end.** Before, it read after every step that changed code, and its fix rounds often found problems in their own fixes, so a thread could loop for a long time. Now it reads the whole thread when the work is pushed or a pull request opens, or when you press **Review now**. What it finds goes back to the agent once, it reads the fix, and anything still open waits for you. Go mode's push check gives the push to you after 2 reviews, not 3. Want the old way? A project's settings have **When it reads: Every step**.
- **Side questions show their work like the chat.** Each command shows what it's for, the command itself, its output live while it runs, and its last lines after, with the rest a click away. Edits show as code windows, lookups fold into one line, and what it said along the way stays in order.
- **The chat knows what happened beside it.** With your next message the agent now hears what it didn't see: side questions you asked in Ask and their answers, commands you ran in its terminal or with Run buttons and how they ended, review findings left to you, and your note on the task when it changes. Each goes once.
- **Side questions know each other.** A new side question hears what the others on that chat already settled.
- **A pull request's own chat hears the main chat moved on**, as the main chat already heard about work on its pull requests.

## 0.212.0

- **Nothing to change, nothing to answer.** When an agent reads a pull request's comments and finds nothing should change, it no longer raises Needs you with "Yes, do that". The card closes and its answer in the chat says why.

## 0.211.0

- **Cloudy days show in the Weather scene.** Before, overcast drew three faint clouds and looked switched off. Now a grey haze sits along the top with puffy clouds drifting at different heights, heavier when it rains or snows.

## 0.210.0

- **Phones catch up.** The iPhone and Android apps get Plan mode (a Plan pill, then Build it or Change plan), the project's Run buttons, live output from running commands, the review with its trail, @ files in the reply box, and timers, alarms and weather on Home. A timer rings on the phone too, even with the app closed.
- **Triage on the phone.** The agent list groups into Needs you, Running and Done. Done folds away.
- Needs this Mac version. On an older Mac the new phone parts stay hidden.

## 0.209.0

- **Reviews never stall.** One once ran over an hour: a reviewer searched the whole temp folder and the review waited on it. Now each reviewer has a time budget (`FORKSPACE_REVIEW_MINUTES`, 8 by default). When it runs low, or its turns do, it's told to answer with what it found, so nothing is lost. Its commands get a minute each, and searches through the whole disk, home or temp folders are refused.
- **An agent's own review shows its progress.** `review_changes` in the chat says which files it reads, what it opens and runs, and what it raised, as it goes.
- **Go mode asks less.** Looking at a cloud account goes ahead: `fly status`, `render logs`, `kubectl get`, `aws … describe`, and lists and lookups in connected cloud and database services. So do labels, editing an issue, a private repo of your own, adding a git remote, and merging a pull request with its branch deleted when it doesn't land on a protected branch. Secrets, SQL, deploys, anything that posts as you and anything that can't be undone still ask.

## 0.208.0

- **Widgets.** Today shows the time, the weather and your timers and alarms. They sit small in the status bar too: hover one and it opens as a card, click it to keep it open.
- **Timers and alarms in a few words.** Type `10m tea`, `1h30m` or `7:30 standup daily`. Forkspace rings them, so a closed window still chimes and shows a banner in the Mac app. Pause, snooze 5 minutes or stop.
- **Weather, off until you add a city.** It comes from Open-Meteo, free with no account. Only the city you type and its position are sent.
- **Follow the sky.** The accent turns with dawn, day, dusk and night, and with the weather once you add a city. Settings → Colour and type.
- **Sidebar scenes.** Big pixels behind the sidebar. Weather: rain runs down it and snow piles up along the bottom. Meadow: hills that turn with the sun. Space: a planet lit from where the sun is now. The sidebar's icons take the scene's colour. Off unless you pick one, and still when you ask for less motion.
- **The review in the open.** While it reads you see the files, what each reviewer opens and runs, and what it says it's checking. After, **How it reviewed** shows what it read, what the reviewers raised and how many the checker kept.

## 0.207.0

- **Pull requests open in a window.** A line in the strip under the chat header, or a pull request in the sidebar, opens it in a window over the chat, with a tab for each of the agent's other pull requests. `Esc` closes it. The main chat never gives up its place.
- **See each command as it runs.** Every command shows what it's for in plain words, the command itself, and its output streaming in under it while it runs, with a clock. When it ends, its last lines stay, and a click shows it all. A command that failed opens by itself. Nothing about the command changes: same exit code, same output for the agent, same permission check. `FORKSPACE_LIVE_OUTPUT=off` turns it off.
- **A plain sentence before the work.** Agents now say in one short line what they're about to do and why, before each batch of commands or edits.
- **Team mode fixes until it's clean.** No more 3-round limit. It stops and asks you only when it's going in circles: no fewer problems than 3 rounds before.
- **The review runs on Opus.** Not the project's model, so a project on a smaller model still gets a careful review. Still 3 rounds of fixes. `FORKSPACE_REVIEW_MODEL` picks another.
- **Helper agents stop after 20 minutes.** A helper (sub-agent) that runs past 20 minutes is stopped and the agent carries on without it, saying so in the chat. One once ran for 12 hours while its step waited. `FORKSPACE_SUBAGENT_MAX_MS` changes the limit.
- **Plan first.** Press **Plan** by the message box, or `Shift+Tab`, and the agent reads the code and writes a plan without changing anything. **Build it** runs the approved plan in the same chat, in your project's normal mode. **Change plan**, or any reply, gets a new plan. A project setting starts new agents in Plan. The review checks the change against the plan you approved.
- **Setup for new agents.** Commands you save in project settings, like `npm ci`, run in each new agent's copy before it starts. `$FORKSPACE_PROJECT` points at the project's own folder. If one fails, the chat says so and the agent is told what went wrong. Setup only ever comes from what you saved on this Mac, never from the repo, the phone or a moved workspace.
- **Run buttons.** Save commands like Dev or Test in project settings. Run them from the play button on the agent's header, or with `⌥1` to `⌥9`, in that agent's terminal.
- **@ a file.** Type `@` in the message box to pick a file or folder from the agent's folder. The agent gets the exact paths, and small files come along whole. Mentions show as code chips in the chat.
- **Preview.** Press `W`, or the globe on the chat header, to see your app beside the chat. The address is kept per project. It reloads after a step that changed files, and says so when nothing is running or the site won't show inside Forkspace.
- **Every shortcut can change.** The `?` sheet lists them all. Click one and press new keys. They're saved in `~/.forkspace/keybindings.json`, which you can edit by hand, and keys used twice are marked. New keys: `E` marks the agent done, `P` opens its pull requests, `S` opens another agent beside, `T` shows the to-do list, `⌘,` opens Settings. On a permission question, `Y` `N` `A` now only answer it.
- **Concepts is gone.** No more **Keep in Concepts** on a chat's summary, and a deleted chat's summary isn't kept. Moving to another Mac no longer carries them.

## 0.206.0

- **New agents start from the newest code.** Before, a new agent's copy started from your folder's last commit, so anything merged on GitHub that you hadn't pulled was missing and its pull request started out of date. Forkspace now fetches first (10 seconds at most, never asking for a password) and starts from the remote's latest commit when your folder is behind it. Your folder isn't touched. With unpushed commits in your folder, or no way to reach the remote, it starts from your folder as before. Copies in other projects (**Also in**) do the same.

## 0.205.1

- **Repeating tasks keep fixing what their review finds.** From the second round of fixes, a repeating task's run was taken for an agent you had closed: it stopped fixing and its tab came back saying "Found after you closed it". It now goes on fixing, with its tab closed, as it should. And when its fixes run out (3 rounds) or the review says the approach is wrong, its tab now opens and it says Needs you, where before it stayed hidden

## 0.205.0

- **The sidebar is a triage inbox.** Three groups: **Needs you** (a question, a failure, or a pull request waiting on you), **Running** and **Done**. Each line is one state glyph, the name and how long ago. No topic words, no counts, no glow. `j`/`k` move through it, `Enter` opens, `e` marks done, `Esc` lets go.
- **Pull requests live in the chat, not beside it.** A thin strip under the agent's header has one line per pull request, the ones that need you first, with ↗ for GitHub. Click one and its chat takes the main chat's place at full width; **Main chat** or `Esc` goes back. Nothing opens on the right anymore.
- **Everything moves fast.** Every transition is a tenth of a second or less, with no slow springs. Folding, sliding and opening are near instant.
- Topic words are off, since the sidebar doesn't show them, so Forkspace no longer spends a Haiku call naming agents.

## 0.204.0

- **Pick where a new agent starts.** The new-agent box shows the project it will start in, in Home too. Click it to pick Home or any project, and what you've typed goes with you
- **The review skips small steps.** After a step, Forkspace's review now runs only when what's new since the last review is worth it: more than 15 changed lines, or more than 3 files. Docs alone never are. Small steps add up, so the next step past that is read, whole branch and all. Fix rounds and Review again always run. A skipped step says so on its review line
- **A review that finds problems after you close the agent brings it back.** Close an agent (or merge its pull request) while its review still runs, and if the review finds something to fix, the agent comes back to the sidebar and its tab, marked Needs you, with the findings and Fix these. It doesn't start fixing by itself any more after you've closed it. A clean review leaves it closed
- **A lighter Constellation.** Its cards no longer blur the moving dots behind them, and the sky holds still while a chat window is open over it

## 0.203.0

- **Agents are done when they stop, not when the review does.** After an agent changes code, it now shows as finished (Ready, chime and banner) the moment it stops, on the Mac and the phones. Forkspace's review still reads every change, just as thoroughly, beside it on the review line. If it finds something to fix, the agent starts again on its own. Before, the agent stayed "working" for the 1 to 4 minutes the review took
- **Messages start right away.** A new message no longer waits up to 6 seconds for your connected services (claude.ai connectors, MCP servers) to finish connecting. They connect while the agent reads your message, the way Claude Code does

## 0.202.1

- **Writing to a finished agent brings it back.** Send a message (from the Mac, a phone or your to-do app, in its chat or its pull request's chat) to an agent you had marked done or discarded, and it reopens: back in the sidebar, under Working while it runs. Before, it ran but stayed hidden, in no group at all, until you pressed Reopen

## 0.202.0

- **Update your cloud server from your phone.** Settings on iPhone and Android now shows your cloud server's version under your Mac. When your Mac runs a newer Forkspace, **Update cloud server** has your Mac update it over SSH, just like Settings → Cloud, with each step showing as it goes. Your Mac needs to be on. Update your Mac first (the row above), then the server
- **Go mode stops asking about lock files, tests and temp files.** Agents in Go mode now create, rewrite and delete lock files (package-lock.json, yarn.lock, Cargo.lock and the like), test files and folders (`*.test.*`, `*.spec.*`, `tests/`, `__snapshots__`, fixtures) and temp files (`tmp/`, `*.tmp`) in the project's own git repo without stopping, even when git doesn't have them. That includes `git checkout` or `git restore` of a changed lock file. A `.env`, a folder holding one or holding its own git repo, the Home agent's home folder, and everything outside Go mode still ask
- **Working agents spin again in the sidebar.** A small spinner sits on the corner of the project mark while an agent works, and goes away the moment it finishes, needs you or fails. It went missing with the heat trails. In the Terminal theme the row's end shows a blinking `[*]` instead

## 0.201.0

- **Task inbox: one computer per job.** Every call to the inbox now says which Forkspace is asking (a random id kept with the inbox settings) and its version. An inbox that answers 409 to a report means another of your computers already has the job: this one stops its agent and lets it go, so two Macs never do the same to-do twice. Inboxes that don't use the id keep working as before
- **Task inbox problems reach the log.** When the inbox can't be reached or refuses the token, the server log says so once, and again when it's back

## 0.200.1

- **Pull requests fold to one line.** The tracked list's heading, now just **Pull requests**, carries one small chip per state at its end: only the count, in the state's colour (amber needs you, blue checks running, green ready to merge, purple merged). Hover a chip for its words. It starts folded; click the heading or any chip to open the list.

## 0.200.0

- **A calmer sidebar: topic words instead of heat trails.** Under each agent's name is one word for what it's about (checkout, auth, tests), so related work looks alike at a glance. Forkspace picks it with one small Haiku call when an agent gets its name, and reuses words already in use. The word's underline is the agent's state in colour (amber needs you, red failed, blue working, green ready, grey resting) and fades as you leave the agent alone. No glow and no flicker; only an agent that needs you breathes, slowly. Set `FORKSPACE_TOPICS=off` to skip the words.
- **Tracked pull requests fold into chips.** The list starts folded as a row of coloured chips, one per state: 1 need you, 1 checks running, 1 ready to merge, 2 merged. Pull requests merged in the last day count too. Click the heading or a chip to list them; Forkspace remembers if you keep it open.

## 0.199.2

- **Tracked pull requests are one line each**: number, title and where it stands. The agent's name moved to the tooltip. Click the heading to fold the list away; folded, it still says how many need you.
- **No pull request listed twice in the sidebar.** One that needs you shows under Tracked pull requests only, not also under its agent. Click an agent's pull request badge to list them all there.

## 0.199.1

- **The review hears the whole conversation.** It used to judge a change only against your typed messages, so work you picked by answering an agent's question (or asked for in a follow-up) could be flagged as "not asked for". It now also reads your answers to the agent's questions and what you sent while it worked, and on a later round it sees the agent's reasons for leaving a finding, so it stops raising the same one again without new evidence.
- **Your project's principles, written down.** If a project has `docs/PRODUCT.md` (what it's for), `docs/DESIGN.md` (how it should look and behave) or `docs/SECURITY.md` (what must never be possible), every agent is pointed at them before it changes anything, and the adversarial review checks each change against them.

## 0.199.0

- **"Ready to merge" means GitHub agrees.** Repos that use GitHub rulesets don't say "review required" when an approval is missing (a push that dismissed it, say), so a pull request showed Ready to merge while GitHub blocked it. Forkspace now reads GitHub's own blocked signal too: it shows **Waiting for approval**, **N to resolve** when unresolved review threads hold it, or **Check GitHub** when it's blocked for a reason Forkspace doesn't read.
- **Fixed comments get resolved.** When an agent fixes a review comment and pushes (outside Team mode), it resolves that comment's thread on GitHub (Go mode), or adds the command to resolve it to the commands it gives you. Comments it didn't change anything for stay open.
- **Your own instructions.** Settings → General has a box every agent reads, in every project. Each project's settings has its own box too, read after it. Forkspace's safety rules still come first.
- **Jump back to your last message.** Once what you last sent has scrolled up out of view, a **Your last message** button sits at the bottom of the chat, next to Latest. On the Mac, iPhone and Android.
- **A tidier sidebar.** No separate Needs you group: agents waiting on you lead Working, with their mark. A pull request that needs you shows under Tracked pull requests and no longer pulls its agent up.

## 0.198.3

- **Code windows are back for every edit.** Agents had started changing files with shell commands (sed, heredocs, small scripts) instead of their edit tools, so most edits showed only as a command line. Now:
  - Agents are told to change files with their edit tools, so you can watch each one.
  - When a shell command changes files anyway, Forkspace compares them before and after and shows each changed file as a code window under the command.

## 0.198.2

- **Constellation is a bento grid.** Cards still fill the screen, but their size says where each agent stands: one that needs you or failed is the biggest, one at work is wide or tall so more of its log shows, the rest are small. The grid packs the gaps.

## 0.198.1

- **Constellation is a control room.** Cards are small and all one size, so the screen fills with them, each with its title, where it stands and its newest lines.
- **Cards only show.** Nothing on a card can be pressed. Click one and it grows into its chat in a window on top, where you answer, allow and reply. Close it to come back.

## 0.198.0

- **Home and Today are one.** The Home line in the sidebar now opens Today (what needs you, what's ready, and a box for the next agent), with Home picked for new agents. It shows how many agents need you.
- **Open a project moved up**, right under Home.
- **Constellation is a small button** at the top of the sidebar, next to Search, with a tiny count of agents at work. O still opens it.

## 0.197.1

- **Cloud agents know their server.** At the start of each chat a cloud agent is told what the server has: the GitHub CLI version and whether it's signed in, no Docker, no root. A new chat warns when the GitHub CLI is too old.
- **Current GitHub CLI on cloud servers.** The cloud image installs the GitHub CLI from GitHub's own package repo, and every Update reinstalls it.
- **One review per repo.** When a task spans several repos, each one gets its own review before its push.

## 0.197.0

- **Tracked pull requests.** A new list at the bottom of the sidebar shows every open pull request Forkspace is reading, with where it stands and which agent it belongs to.
  - Marking an agent done (or discarding it) no longer stops its pull request from being read. One waiting on a review keeps being watched until it's merged or closed.
  - When a watched pull request has news (approved, a new comment, a question, failing checks), its agent comes back to the sidebar. While the agent is done, its pull request is only watched: fixes and auto-merge wait until it comes back.
  - Point at a pull request in the list and its agent lights up; point at an agent and its pull requests do. Click one to open its chat with the pull request beside it, ⌘-click for GitHub, right-click to stop tracking it

## 0.196.1

- **Drag agents between On your desk and Earlier.** Drop one on On your desk to keep it there for the next four hours, or on Earlier to put it away now. While you drag, both groups show, even an empty one. The row's right-click menu has the same moves: **Keep on your desk** and **Move to Earlier**. An agent you put away comes back to the desk the next time you open it. Needs you, Working and Ready still follow what the agent is doing

## 0.196.0

- **What you're working on stays put.** A new **On your desk** group sits between Ready and Earlier. An agent you open stays there for four hours after you last looked at it, instead of dropping to Earlier the moment you click elsewhere
- **Heat trails instead of dots.** Each sidebar row glows from its left edge, and the glow cools the longer you leave it: ember when you just worked on it, grey ash after a few hours. The glow's motion tells the state: it pulses when the agent needs you or failed, flickers while it works, and holds steady once it's ready. With reduced motion turned on, it holds still

## 0.195.0

- **A cleaner home list on iPhone and Android.** Each agent is now one calm row, like the desktop sidebar: the project's letter with its state on the corner, the title, one quiet line under it and the time on the right. Allow, Deny and Answer are small pills under the text instead of full-width buttons. The project filters are smaller. Pull requests and sub-agents line up under the text

## 0.194.2

- **Wider Constellation cards.** The narrowest card is now about a third wider, so its chat reads easily. On a laptop four fit across, and an agent that needs you gets two of those columns

## 0.194.1

- **Settings → Cloud and Connections look right again.** 0.194.0 broke their layout; the steps of the Cloud walkthrough open normally again
- **Constellation cards run each agent's chat, live.** Every card shows its agent's chat as you'd see it in the chat itself, following the newest line: what it said, the code it changed, the question it's asking. Titles show in full. Cards come in more uneven sizes, and lean toward the pointer
- **What you asked stands out.** Your messages sit on a tinted block with an accent edge in every theme, in the main chat, a branch, a pull request's chat and Constellation's cards

## 0.194.0

- **Constellation.** Every open agent at once, as cards across the whole screen over a moving field of dots, with a moon going round for each agent. A card's size and edge say where it stands: one that needs you is big, with an amber edge that breathes and the question it's asking; one at work has light running round its edge and a short log of what it just did; a failed one is red, a finished one green. A card flares when its state changes. Click one and its chat opens in a window on top (a pull request that waits on you opens that one). Close the window and you're back in Constellation. Open it from the sidebar or press O; Esc leaves
- **Edits show as code windows in the chat.** Each file change says what it did in words, like "Replaced `applyDiscount` in totals.ts" or "Created giftcards.ts", then shows the change in a small window with its path, +/− lines and coloured code. Open shows the whole file at that spot
- **Pull requests: a list, then one chat.** The panel right of the chat lists the agent's pull requests, one row each with where it stands, the ones that need you first. Pick one and its chat fills the space under the list, with one reply box. No more stacks of open cards, each with its own box
- **The summary is about the big ideas.** Small changes and small decisions stay out; anything people will notice, any risk, limit or cost, and anything you still have to do stays in. Decisions are now Key decisions
- **Diagrams and numbers in the summary.** Technical details start with the work in numbers (steps, files, lines in and out, agent time) and a chart of the lines each step changed. Up to three diagrams show how it's built (a flow, a sequence, states or the data), each where it belongs, with links to the code. Summaries written before this are rewritten in the new shape when you next open them

## 0.193.1

- **Double-click a message box to open its chat large.** The main chat or a pull request's chat opens in its own window. Double-clicking words you typed still selects them
- **Needs you fits in short chats.** In a small pull request card its comments scroll, and its title, its buttons and the reply box stay on screen
- **Opening a Ready agent keeps the sidebar still.** It stays under Ready while you're in it, and moves to Earlier once you go elsewhere

## 0.193.0

- **The summary reads like a PRD.** Summary in a chat's header now says, in words anyone can follow: in short, the problem, what changes for people using it, every decision and why, how it ended, what was learned and what's still open, then the technical details for engineers. Fable writes it when you open it (Opus if Fable can't), once when you mark a chat done, and after each step once you keep it in Concepts. Nothing else runs in the background
- **The Summary button has its colour ring back**, so it's easy to spot at the top of a chat
- **Pull requests that need you show again.** An agent whose pull request has a question for you, or a push to make, moves to Needs you with "PR needs you", and that pull request shows under it without opening the list. Today counts it too
- **Each agent in the sidebar shows its project**: its icon or first letter, where the dot was
- **One theme ticked.** Under Match my Mac, only the theme showing now has the tick; the other says when it's used
- **Buttons in your theme's colour.** Allow and the other main buttons use the theme's own accent with text you can read, in every theme and with an accent you pick yourself
- **No second ring inside the message box.** The Ink theme drew a square ring inside text boxes that already light up; every text box now shows focus once

## 0.192.0

- **Your cloud Forkspace in the Mac app.** Open cloud Forkspace now shows it in the app's own window instead of a browser tab, with the app's chimes and notifications. Cloud agents chime and notify too, marked Cloud, even while you're looking at this Mac's work. Go back with Back to this Mac in the sidebar or View → Back to This Mac. If the tunnel drops, the window comes back to this Mac by itself. Press Update in Settings → Cloud so the server has the sidebar's way back too
- **Your cloud server in the sidebar.** Once it's set up, a Cloud line above the pages at the bottom of the sidebar says which server and opens it in one click

## 0.191.1

- **The main chat in its own window.** The ⤢ button in a chat's header opens it large over the page, like a pull request's chat. Esc, a click outside or the shrink button puts it back, and the agent keeps going

## 0.191.0

- **Task inbox.** Let a to-do app hand you to-dos to do (Orbit is one). Settings → General → Task inbox takes the inbox's address and token; Forkspace checks it every 30 seconds. Each to-do becomes one agent, in the project whose folder it names (else Home), three at a time. Agents draft and research only: anything that sends, pays, pushes or deletes waits for your yes, asked and answered in the to-do app. What they're doing, what they need and what they did go back there. Taking a to-do back stops its agent. The inbox's JSON is described at the top of `server/inbox.ts`

## 0.190.1

- **Pull requests in the sidebar again.** An agent with pull requests has a small branch mark after its name, with how many, in the colour of the one that needs you most. Click it and they fold open under the agent, each with its number, title and state. Click one to open its chat
- **Softer motion.** The pull requests, the to-do list and a step's changes slide in instead of snapping open. Today and the new agent page rise in, and buttons ease on hover and press. Reduce motion turns it off

## 0.190.0

- **Today.** Forkspace opens on a page that says what needs you, what's ready to keep and what's still working, with a box to start the next agent
- **A calmer sidebar.** One line per agent, grouped as Needs you, Working, Ready and Earlier. A dot shows its state and the end of the line says why or how long ago
- **The chat reads like a document.** Centred, with your messages as bold lines, quiet tool lines, and a raised reply box. The header is quieter, with one solid Commit
- **One drawer at a time.** Pull requests open when you ask, as plain rows instead of boxes, and share the right side with the to-do list. Opening a second chat beside the first puts them away
- **Reviews know when they're done.** When the agent reads what the review found and changes nothing (it's already fixed, say), the review settles and stops asking you. A review on an older step goes quiet. No more cost on review lines or in Team mode
- **Phones say server for a cloud copy.** Paired with Forkspace in the cloud, the iPhone and Android apps say your server, not your Mac
- **A smaller cloud image.** About 600 MB less to build and store
- **No more group naming.** The small background call that named sidebar groups is off, since the sidebar groups by state now

## 0.189.2

- **Settings → Appearance.** The Look and sound tab is now Appearance, one word like the others. Theme, font, size, spacing and sounds are all still there

## 0.189.1

- **Cloud setup, step by step.** Settings → Cloud walks you through five steps: copy your SSH key, create a server (Hetzner or Hostinger, with what to pick), set it up, open it and sign in to Claude, then pair your phone. Each step ticks off when it's done
- **Notes keep their height when you edit.** Double-click, Edit or E no longer shrinks a long note to a short box

## 0.189.0

- **Cloud mode.** Run Forkspace on your own small Linux server, so agents keep working with your Mac closed. Settings → Cloud sets up any Ubuntu server you can reach over SSH: it locks the server to SSH keys only, runs Forkspace in a locked down container, and opens it through an SSH tunnel. Nothing is open to the internet but SSH. The guide and costs are in `cloud/README.md`
- **Sign in with an API key.** Settings → General → Claude sign-in takes an Anthropic API key, checks it, and keeps it readable only by you. A logged out agent offers Use an API key instead
- **Clearer colours.** Faint text and borders are lifted in every theme until they're easy to read. Your messages have a tint and an edge
- **States on the sidebar.** A bar on an agent's row shows amber when it needs you, red when it failed and green when it's ready, with one soft flash when that changes
- **A calmer chat.** Three or more reads and searches in a row fold into one line you can open. Edits and commands stay in view. Headings in replies step down clearly
- **The working line says what's happening**, like Working: editing cart.js
- **A short guide on first run**, in three steps
- **N starts a new agent** when you're not typing

## 0.188.0

- **A calmer chat header.** It shows the title, Summary and Commit. Changed lines and pull requests share one chip. Adversarial review and Team mode moved into the ⋯ menu, and Explain is gone from the Mac because Summary covers it
- **To-do text uses the full width.** A row's priority and delete buttons fade in over its end on hover, so the text no longer stops short
- **Quieter sidebar.** Pull request tags are a dot and grey words, and only comments and failures stay filled. Two or more merged ones fold into one line you can open. When all your active agents are in one project, rows skip its name and mark
- **Reply buttons stay off the text.** To-do and Save on a reply are small icons beside it. The pinned ask at the top is one line
- **A shorter status bar.** The theme, shortcuts, ⌘K and Changes buttons are gone. Themes live in Settings, shortcuts and search in ⌘K, and Changes in the chat's header
- **Run never covers a command.** Code blocks leave room for every Run state
- **The empty screen shows the welcome again** when there's no project yet

## 0.187.0

- **Needs you explains each comment.** For every comment on a pull request it shows what the reviewer said, the fix, and what the agent plans to do once you say yes, each in plain words. When nothing should change, the fix says so and gives the reply to post. Same on the phones
- **Bigger icons at the bottom of the sidebar.** History, Journal, Notes, Repeats and Settings are icon buttons now, with the name on hover
- **The Summary chip has a slow colour ring** round its edge, so it's easy to spot. It stays still if your Mac is set to reduce motion

## 0.186.0

- **A cleaner sidebar.** The top bar is gone, and the open tab now blends into the window with a soft curve. **New agent** sits at the top of the sidebar. Agents in Active never hide by themselves: only you close one or put it away
- **Active is grouped by task.** Agents working on the same thing sit together, across projects, with a short name for each group. The rest sit under Other
- **⌘P opens a project.** Projects aren't listed in the sidebar anymore. Press ⌘P (Ctrl+P elsewhere), or click Open a project, to search them and start an agent in one. Agents you put away are in the same box. ⌘K still searches everything
- **One agent, several projects.** Also in, in the new thread box, lets an agent work in other projects too. Each gets its own copy on the agent's branch. The phones pick several projects the same way: tap to add or remove
- **Auto-merge only does plain merges.** Go mode leaves a pull request for you when its description, a comment or a review has a warning, a deploy or order note, a "don't merge yet", a migration or other step outside the merge, or when it targets a branch other than the repo's main one. It says why
- **Log in from the error.** If Claude Code gets logged out, the stopped step shows Log in. Your browser opens, and once you're in, the agents that stopped for it start again. On your phone, open the login page there and paste the code it gives you
- **Update while agents run.** Settings lists which agents are running, each a link to its tab, and a button to stop them and update
- **"Where is that agent?"** Ask Home and it answers with a link that opens the agent's tab in its project
- **Summary of a chat.** A Summary chip at the top of each chat holds what changed, the decisions, how it's built and what's still open, in plain words
- **Plainer words everywhere.** Agents and Forkspace's own helpers are told to write short, plain, one-line points
- **Every pull request shows in the sidebar.** Merged ones no longer drop off after a few

## 0.185.0

- **The phone's terminal is a real terminal now.** ⋯ → Terminal opens the agent's terminal on your Mac as it is, so closing it loses nothing. Switch at the top to any terminal in the project, another agent's or one opened on the Mac, and run there without going to another thread. Each command is its own card with Ran or Failed and its output, wrapped to fit. Clear, Restart and Copy all are in ⋯. While something runs, what you type answers it, with Stop beside it. A Running button in the chat opens it
- **Run shows on longer commands.** A command block with no language now gets Run for up to 12 lines, after `sudo` or `NAME=value`, and for many more tools (gh, fly, vercel, aws, kubectl, psql and others). A long command an agent ran is sent whole, so Run never runs a cut copy
- **"I pushed it" goes away once you have.** Right after a push, GitHub can briefly report the old commit, and Forkspace took that as not pushed and stopped looking. It now checks the commit GitHub reports, looks again every couple of minutes while it waits, and at once when you press I pushed it

## 0.184.0

- **Every change gets an adversarial review, in every mode.** After each step that changes code, Forkspace has its review hunt for what the agent missed, without anyone asking. What must be fixed goes straight back to the same agent, and the review reads it again after, up to 3 rounds. What's still left after that shows under the step with Fix these and Review again, and the thread says Needs you. Skip stops one that's running. On for every project; turn it off in the project's settings under Review every change. Team mode keeps its own adversary
- **Phones show it too:** a step started by the review says what it found, and the thread reads as working while the review runs

## 0.183.0

- **Writing a pull request body no longer asks for a yes.** A body saved to a file before `gh pr edit` that mentioned `~/.aws`, `.env.production` or a cloud database address paused as if the agent were reading secrets or connecting. Text written to a notes file is now treated as text. Reading those files, or running what's written, still asks

## 0.182.0

- **Go mode can merge pull requests for you.** Turn on Merge pull requests when ready in the project's settings (it starts off). Once an agent's pull request has every check passed, no open comments, any approval it needs, and GitHub says it can merge, Forkspace merges it. It waits a couple of minutes on the same commit first, merges only that commit, keeps the repo's own rules and merge method, and leaves the branch in place. If GitHub says no, the pull request shows why

## 0.181.0

- **Go mode works on local databases without asking.** On a database on your Mac or in a container on it, Go now runs migrations, seeds, resets and wipes on its own, and can delete a SQLite file in the project. A database anywhere else, or one whose settings Forkspace can't read, still waits for your yes. Other modes ask as before

## 0.180.0

- **No more limit of 10 terminals per project.** Open as many as you need in one project. Only past 50 running terminals across all your projects does Forkspace ask you to close one, and it says which projects have them

## 0.179.0

**Walk me through it.** Learn the code an agent wrote, not just which files changed.

- Under an agent's last step, or at the top of Changes, **Walk me through it** turns the change into a guided tour, in the order the code runs
- Each stop shows the few real lines that matter, with the new ones marked, what they do and one thing to notice. Some stops ask a quick question, with the answer behind a click
- Move with ← and → or Next. A stop's file name opens that file's whole change, and you can select any code to ask about it
- Tests, generated files and small renames are listed at the end instead
- The lines come from your code, never from the model. The tour is written once and kept until the change moves on
- On the iPhone and Android apps too: swipe through the stops, from the ⋯ menu or under the last step

## 0.178.0

A big update to the iPhone and Android apps. They now look and work the same.

**The message box**
- **It empties the moment you send**, in a chat and when you start an agent. Your words show in the chat right away
- Start an agent and you're in its chat at once, instead of waiting on the form
- A question from an agent shows one at a time and moves on as you pick. Type your own answer in the message box if none fits

**Finding your way**
- The home screen puts who needs you first, then active, then idle. Tap a project to see only its agents
- Swipe an agent to mark it done, discard it, stop it or move it to Idle
- "What should an agent do?" is always at the bottom of the home screen
- While you read one chat, a small bar takes you to the next agent that needs you
- History goes back further and searches all of it, not only what's on the phone

**On a bad connection**
- The app opens on what you last saw, with the time it's from, and catches up
- A reply you write while your Mac is off is kept, even if you close the app, and sends once when the Mac is back. After a day it asks you first
- A message that couldn't be sent stays under "Not sent", where you can edit it, send it again or delete it
- Your answer goes to the question you were looking at, never to one that arrived as you tapped

**Reading**
- An approval waiting in another chat of the same agent is named, with a way there
- Big changes and long steps say what was left out
- A wide table no longer pushes the chat sideways

## 0.177.0

Forkspace was checked feature by feature for things that went missing without a word. These are the fixes.

**Asks before it acts**
- Agents ask before publishing, deploying, posting, dropping data or changing something on another machine, in every mode, Go included. In Go they still open pull requests, comment on them and push their own branch without asking
- Package scripts are read before they run, so a harmless name can't hide a deploy or a database reset
- Replacing a file git doesn't have asks first. Files the agent made itself in the chat don't
- The safety checks now work in folders with a space in the name

**Chats**
- **A message you sent is not lost when you press Stop.** If the agent hadn't read it yet, it goes next. The same after an error or a restart
- **Type your answer to a question.** What you write in the message box is the answer. Permissions still need the button
- **Old chats open again.** Claude Code deletes a chat's history after 30 days. Forkspace now asks it to keep them, and if one is already gone the agent starts again from the saved steps and tells you
- An agent in its own copy works from your last commit. If your folder has uncommitted files, the chat says so and the agent knows which ones
- A quiet line shows when a long chat was summed up or another model took over, and the Working line says when the AI service is busy
- Too many attached files, or one that is gone, now says so. Repeating tasks keep their files
- When an agent needs two approvals, the second one notifies you too

**Pull requests**
- A reviewer's comment stays on Needs you until you answer it or put it away. A new commit no longer makes it disappear
- Agents see reviewers' comments with their code intact. Things like `<Button>` and `Map<string, User>` used to be dropped
- "Ready to merge" no longer shows too early. One that still needs a review says "Waiting for approval", and up to 500 checks are read. Past that it says "Check GitHub"
- Team tasks look after every pull request they have, also when Team mode is on for just that tab, and no longer lose a part when two parts change the same lines
- "Push it" stays until your fix is on GitHub, even if someone else pushes first
- The review no longer says "Clean" when one of its reviewers couldn't finish. It reads code in build folders too and lists what it skipped
- An agent that keeps failing to fix the same pull request stops after 3 tries and asks you

**Finding and keeping things**
- **Move to another Mac** brings uncommitted work, to-dos, the journal, repeating tasks, attached files and project settings. It lists what stays behind and why. Repeating tasks arrive switched off
- Agents searching your past chats read whole messages, your answers to their questions and what you typed while they worked. Long cuts are named, with a way to read the rest
- ⌘K finds agents in every project by name or message, and finds files right away
- Side questions can be up to 100,000 characters. Longer ones are refused with a message, never cut
- Explain says what an agent is waiting for, and names any file that was too long to read
- The Journal shows every entry. Bringing in a Claude Code session keeps its newest 500 steps and says how many were left

**On the Mac**
- The browser chimes, shows a note and counts in the tab title when a team or a pull request needs you
- Connections says when Claude isn't signed in, or when it couldn't check
- A command cut off before it finished shows Stopped, not Ran
- The terminal's Run menu lists every script, not just the first 12

## 0.176.0

- **The agent reads the reason behind "Request changes".** What a reviewer writes in the summary of their review now reaches it, and you, like any other comment. Before, Forkspace only knew that changes were asked
- **It reads whole conversations**, not only the first comment and the newest reply. A very long one keeps its start and its newest replies
- It knows what the pull request is for: its description goes along, once per chat
- Long comments aren't cut at 1,500 characters any more, but at about 4,000
- A list inside a comment no longer shows up as separate comments
- Still left out: review bots' overviews (their comments on the code do count) and approvals that only say "looks good"

## 0.175.0

- **Your pull requests on iPhone and Android, like on the Mac.** Each one has its own line under its agent, with where it stands. Merged ones stay, marked merged. Tap one to open its own chat
- A line glows softly while the agent works on that pull request
- **The new "Needs you" is on the phones too**: the question, what the agent suggests, a button for yes, a fold and an ×. It goes as soon as you answer
- Comments and failing checks from GitHub show as they are in the chat. The long instructions are folded under them
- In a pull request's chat, the line at the top says where that one stands and opens it on GitHub
- The phones need this version on the Mac for all of it. With an older Mac they show what they did before

## 0.174.0

- **"Needs you" is one clear question now.** It says what the agent needs from you in plain words and what it would do, with a button for yes. The comments from GitHub are a click away instead of filling the box
- **It goes when you answer.** Before, it came back once the agent had finished, until GitHub was read again, and then a second box took its place. Both are gone
- Fold it to one line, or put it away with the ×. It comes back only for something new. In the main chat it starts as one line
- If the agent answers you with another question, that one shows too
- The card that needs you gets more room than the others
- What Forkspace sends the agent from GitHub shows as the comment or the failing check itself. The long instructions are folded under it

## 0.173.0

- **Merged pull requests stay.** They keep their line under the agent in the sidebar, tagged Merged, until you close the agent. The same goes for their cards beside the chat. The newest three show; the rest are one click away
- **A pull request's chat in its own window.** Use the expand button on its card, or right-click it in the sidebar. The agent's other pull requests are along the top, so you can go from one to the next. Esc closes the window and never stops the agent
- **You see which ones are being worked on.** A soft light goes round the card and its line in the sidebar breathes. With reduced motion on, it's a still tint
- The lines from the main chat to its pull requests are unbroken, and each branch has the colour of where its pull request stands
- Sending a message no longer makes the pull requests or their chats disappear for a moment

## 0.172.0

- **Make every part the size you like.** Point at the edge between two parts and drag. It works on the sidebar, the to-do list, chats side by side, pull requests beside a chat, a side question, the file and step lists in Code, the details in Map, the file list in Changes and the terminal
- Sizes are remembered on your computer. Double-click an edge to put it back. Two chats, three chats and a chat with pull requests each keep their own widths
- Pull request cards get taller or shorter when you drag the edge between them, until you leave that view
- With the keyboard: Tab to an edge, then the arrow keys. Shift moves further, Enter puts it back
- A panel always leaves the chats enough room to read, also after you make the window smaller

## 0.171.0

- **Tabs line up.** The close button sits in the middle of its circle, and tab names, close buttons, the plus and the tools on the right share one line, whichever tab is open
- Small icon buttons across the app (menu, close, print, send, the plus next to Projects) have their icon in the centre. Titles sit level with their icons
- The Terminal theme shows the menu, print and close buttons again. They were there but had no icon
- A long path in a step breaks onto the next line instead of running out of its card
- Settings: theme names line up across a row, and the project picker in Connections matches the rest
- Package updates, including the one that carries messages between the server and its windows

## 0.170.0

Faster:

- **Switching agents is quick and clean.** The new chat and its tab appear together, so the old chat never shows under the new tab. In a test with three agents working, a switch went from about 156 ms to 21 ms, and the slowest from 299 ms to 31 ms
- Working agents no longer slow the window down. It gets only what changed in a step, not the whole step again many times a second
- A long chat opens with as many recent steps as fill the screen. Scroll up for the rest, as before

Safer, after a security review of the Mac app, the phone apps and the relay:

- **The safety check sees through more disguises.** A push, delete or cloud command wrapped in `if`, `{ }`, `bash -lc`, `xargs` or a variable is now caught, and commands piped into a shell pause for your yes. It reads commands, not scripts, so a script file an agent runs can still do more than its name says
- A crafted workspace file can't pass options to git when you import it
- A command from your phone runs once, even if it's sent again while the first is running or after Forkspace restarts
- **The phone lock covers open sheets**, and nothing is sent from the app while it's locked
- With "Show code on your phone" off, screenshots stay on the Mac too
- Unpairing clears the screenshots and app pages the phone kept
- The phone screens no longer say code stays on your Mac: it shows on the phone unless you turn that off
- For anyone running their own relay: a malformed request no longer stops it, and someone who stops reading can't fill its memory. Deploy `relay/` again to get this

## 0.169.0

- **Terminals in other projects no longer block this one.** The limit is now 10 per project, so three tabs here and seven elsewhere leave room for seven more here
- A shell that has ended no longer takes a slot. Its tab stays so you can read how it ended; past 20 ended tabs, the oldest close
- When you do hit a limit, it says what's holding it: "10 terminals are open in this project", or, past 40 across all projects, which projects have them

## 0.168.0

- **The terminal says what's going on.** A tab carries the command it's running or the one that failed, with a dot: green while it runs, red when it failed, grey when it waits for you
- **The next step is a button.** A server's address opens with **Open localhost:3000**. Something that runs has **Stop**. A command that failed has **Run again** and **Ask the agent to fix it**, which puts the command and its error in the message box for you to send
- **Run** lists the project's own scripts (dev, test, build) and runs the one you pick
- Web addresses in the output open with a click
- **+** asks where when the agent you're on has its own copy of the code: the project folder, or that copy
- Closing a terminal with something running asks first. The status bar shows a dot while something runs, also with the terminal hidden
- Copy the last output, clear the screen and restart the shell are under **⋯**

## 0.167.0

- **The main chat on the left, its pull requests on the right.** Each pull request is a card beside the main chat: its number, its title, where it stands, its own chat and its own reply box. You see them all at once, and you can fold a card or hide them all
- **Click a pull request in the sidebar and its card lights up.** Both get the same colour, so you always know which is which
- **Pull requests branch off their agent in the sidebar again**, with a line to each, its title and its state. Sub-agents too
- **You can always write.** To the main chat while its pull requests work, and to any pull request while the main chat works. Writing to a pull request that has no chat yet starts one, even when the main chat is still on its very first step
- The reply box no longer goes away for a few seconds while an agent starts, and what you're typing stays when the next step begins
- A merged pull request's chat stays readable, under its agent's other pull requests

## 0.166.0

- **Open your app on your phone.** A project with an app address (like http://localhost:3000) gets **Open the app** on iPhone and Android: on the project's page and in an agent's menu. Pages, scripts, images, API calls and sign-ins work. Tap Reload to see new changes
- It goes through the same sealed link as everything else, so it works away from home and the relay can't read it. Nothing on your Mac is opened to the network
- Only the project's own address on your Mac can open, never another port, another machine or Forkspace itself. Off until you turn on Settings → Phone → **Open your apps on your phone**. Turning it off stops every preview and forgets the app's cookies
- A big app with many files takes a few seconds to load the first time
- Your app's own JavaScript can't read its cookies on the phone, so apps that copy a cookie into each request (some CSRF setups) may refuse changes there
- No live reload on the phone: the dev server's live connection waits quietly, so the page doesn't keep reloading. Tap Reload
- Turning the setting off signs the phone out of cookie sign-ins. A sign-in your app keeps in the browser's storage stays on the phone until you sign out in the app

## 0.165.1

- **Click a pull request's tag and see what it's about.** A bar above the reply box says what it needs from you, shows the open comments and failing checks themselves, and has the button that moves it on: **Do what it suggests**, **Have the agent handle it**, or **Open its chat to answer**
- In the main chat, the bar also shows by itself when one of its pull requests needs you
- Only what really waits for you is amber now. A comment that's just open on GitHub has a quiet tag
- The arrow no longer sits on top of a tag's words. ⌘-click a tag, or use the link in the bar, to open it on GitHub

## 0.165.0

- **Out of usage on one model? Pick another right there.** When a model runs out, the chat now says so and shows the other models in a dropdown. **Switch and try again** changes the project's model and runs your message again. On iPhone and Android too
- Any failed step on the Mac has a **Try again** button
- **Go mode opens the pull request itself.** Finished work is committed, reviewed, pushed on its own branch, and the pull request is opened, with the link at the end. Merging into a protected branch still waits for your yes
- **Switching a project to Go now reaches chats that were already going.** They kept the rules they started with, so they went on giving you commands to run. A step that's at work when you switch follows too. The same goes the other way, and for Learn mode and Team mode
- Choosing Go counts as asking for the push and the pull request, also where a CLAUDE.md says not to push unless asked. Say "keep it local" in the chat and it stays local
- A commit message or pull request description that mentions a cloud tool no longer pauses the command
- **Short names on the Mac.** Agents are named by what the work is, like on the phones, instead of the first words of your message. The name comes while the agent starts. Names you gave stay
- **Rest on an agent to see what it's about**, in the sidebar or on a tab: what you asked, where it is now, and your note

## 0.164.0

- **Learn mode teaches now.** Diagrams became learning cards: one line to remember, a picture, and the depth under a click. **Under the hood** walks through what really happens with the real names and values, why it's built that way and what would break it. **Quick check** asks you a "what happens if" question
- **Got it** and **Explain another way** on every new card. Agents don't repeat what you've got, and come at it differently when something wasn't clear. The Journal lists what's not clear yet
- **Agents no longer forget to teach.** Forkspace reminds an agent that changed a fair amount of code without showing how it works. Small changes still get nothing
- Bug fixes show how it went wrong, and "how does this work?" gets a picture too
- New picture: the states something moves through, like an order from open to paid or expired. Call flows show the way out when a step fails
- Files and names on a card are checked against your code before it shows
- **Learn mode works in Home**, when the work there is on code
- All of it on iPhone and Android too

## 0.163.0

- **Work on a pull request no longer lands in the chat you're reading.** A failing check, a conflict or new comments now open a branch of that agent called PR #12, with its own copy of the code. Your chat, your folder and your git branch stay as they are. It starts even while the main chat is busy
- **Click a pull request's tag in the sidebar to open its branch.** Click the agent's name to go back to the main chat. If a question is waiting there, the tag says Needs you
- If an agent has several pull requests, each gets its own branch, and they can be worked on at the same time
- **A more colourful sidebar.** Each active agent has coloured tags under its name for its state and its pull requests. Idle agents are in their project's colour
- iPhone and Android open the main chat too. Pick PR #12 from the agent's branches to see its work. Alerts say which pull request they're about
- Team mode is unchanged: a task fixes its own pull request in its own run

## 0.162.1

- **Commands agents give you work from any terminal.** Agents are told to start each one with `cd` and the full path of the right folder, so it doesn't fail because your terminal is in your home folder, and to join the steps so nothing after a failed one runs

## 0.162.0

- **Repeating tasks.** Have an agent do something every day at a time, on the days you pick, or with a gap between runs (15 minutes at least). Forkspace runs it in the same chat by itself, with no tab or window open, even if the chat is idle or marked done
- Set one up from a chat: just ask for it ("do this every weekday at 8:30"), hover what you asked and click the clock, or right click the agent. **Repeats** at the bottom of the sidebar lists them all: turn one off, run it now, change it or delete it. Same on iPhone and Android, in the ⋯ menu and in Settings
- **You choose at setup if it notifies you.** A quiet one doesn't chime, show a banner or move in the sidebar. You always hear about it when a run needs you or fails
- A run can remember the chat and earlier runs, or start clean each time
- Forkspace has to be running and your Mac awake. A missed time runs once when it's back. If the chat is busy, the run waits for it. If runs keep failing for a few hours, it turns itself off and says why
- The last 30 runs are kept whole. Older ones keep what the agent said, not every command

## 0.161.0

- **Move agents between Active and Idle yourself.** On the Mac, right click an agent or drag it. On iPhone and Android, hold it in the list, or use the ⋯ menu on its page. It's kept on your Mac, so every device shows the same. One you move to Active stays there until you move it back. One you move to Idle comes back when it does something new
- **Phones now have Active and Idle too**, with Needs you on top. A finished agent no longer drops to Idle the moment you open it
- **iPhone: the reply box stays empty after you send.** Dictation could finish seconds after you sent and write the whole message back in. The box is now replaced with a new one on every send

## 0.160.0

- **A finished agent stays at the top.** The list at the top of the sidebar is now called Active. An agent used to drop out of it the moment it finished. Now it keeps its place until you've seen the result and it has been quiet for 4 hours. Agents with an open pull request stay as long as it's open

## 0.159.0

- **Your question stays at the top on iPhone and Android.** Scroll through a chat and the question whose answer you're reading sticks under the header, the same as on the desktop. It changes as you scroll from one question to the next. Tap it to go to that question

## 0.158.0

- **A calmer sidebar.** Working is now one list at the top with the busy agents from all your projects, each with its project's icon in front. Your projects are below with their idle agents
- Everything lines up on two edges. The empty column on the left is gone: hover a project's icon to fold it. Names use the full width, and the buttons on hover float over the end
- A pull request is one quiet line under its agent: its number and where it stands. A merged one just says Merged
- Pinned agents are rows with a pin, first in their project, instead of cards
- Two projects no longer get the same colour while there are enough to go round (eight)
- Home stays one line at the top. Its agents fold under it
- History, Journal, Notes and Settings sit in one row at the bottom

## 0.157.0

- **Agents carry on after a restart.** If Forkspace stops while agents are working (a crash, a reboot, you quit it), each one picks up where it was when Forkspace starts again. It's told to check whether its last action went through before doing it again, and to ask if it can't tell. Messages it hadn't read yet go along. Turn it off in Settings → General, and the chat shows a **Carry on** button instead
- It waits for you when the cut was over a day ago, when the same work has been cut off three times in a row, and in Team mode, which has its own button
- **No agent works on alone.** After a crash, an agent used to keep going by itself until its turn ended, without Forkspace's safety rules. Now Forkspace stops those when it starts, and stops its own agents when it quits. That includes commands they left running, such as a dev server
- **Safer saving.** Each save adds only what changed, instead of writing the whole workspace again. A copy of the last full save is kept beside it, and Forkspace opens that by itself if the main file is damaged
- **Live notes cost far less if you use claude.ai connectors.** The helper that reads your project for notes was also given the description of every tool in your connectors. With ten connectors that was close to 100,000 extra tokens on most runs
- For contributors: `npm run check:store` tests saving against cut off writes, damaged files and older versions
- **Working on top, idle at the bottom.** In the sidebar each project's agents are in two parts. Working is every agent that's running, waiting on you or has an open pull request. Idle is the rest. An agent moves between them on its own. The headings show only when a project has both
- Dragging still changes the order within a part. Pinned agents stay at the top

## 0.156.0

- **Agents stay until you close them.** An agent used to leave the sidebar and the tabs when its pull request was merged or closed, or when you committed its work. Now only you close one, in the sidebar or on its tab. Agents put away this way in the last week come back; older ones are in History, where you can reopen them
- You can commit an agent's work more than once. Each time takes only what's new
- **Comments on a pull request are always your call.** In every mode, Go included, the agent reads the comment and the code, suggests what to do, and changes nothing. The pull request shows **Needs you** and you're notified. Answer in the chat and it does only what you approved. Failing checks and conflicts are still fixed on their own
- **See what actually happened.** When an agent does something in your Chrome, such as booking or filling in a form, it's told to take a screenshot before it asks for your yes and one of the final page. They show in the chat and are saved on your Mac
- Fixed: stopping a step in its first second could put the next pull request fix on a separate branch of the chat

## 0.155.0

- **Needs you when the agent isn't sure.** If a comment on a pull request needs your decision or reply, or the agent changed nothing for it, the pull request now shows **Needs you** with the question. Answer in the chat and it clears. Before, the question was only in the chat
- The lines added and removed are gone from the tabs at the top. They're still in the chat's header

## 0.154.0

- **Waiting messages aren't lost when you press Stop.** Stopping an agent, from the Mac or a phone, now sends the message you had waiting. Before, it stayed on the card unsent
- **A background command no longer locks you out.** When an agent has answered but a watcher or dev server is still running, your message goes straight in and the command keeps running. Before, it waited for the command to end. After 10 quiet minutes the run closes, as a dev server may never end
- **Pull requests: a second conflict is picked up.** Once a conflict had been handled, a later one on the same pull request was missed. The same goes for outside checks that keep one link
- **The commands you get cover everything.** If you haven't pushed the last fix when the next one starts, the agent is told to give one set of commands for both
- **Push it.** When a fix is done and waiting for your push, the pull request says so in the sidebar. It clears once GitHub has the new commit
- A reviewer's reply inside an existing thread now starts a fix, and a comment that came in while the agent was working isn't skipped
- Comments from people get up to 10 fixes in a row, separate from the 3 for checks, bots and conflicts

## 0.153.0

- **Learn mode, on or off.** Settings → General has one switch for the live notes and diagrams. It's on by default. Turn it off and every chat goes back to plain: agents stop writing notes and drawing, and the ones already there are hidden. Turn it on and they come back
- A single project can still turn it off in its own settings
- The phone apps follow the same switch

## 0.152.0

- **Live diagrams in the chat.** While an agent builds, it can draw how the code fits together, right where it makes the change. Every diagram says why it's built that way, and what it didn't do when there was a real choice. There are five kinds:
  - call flow: which function calls which, across files
  - data model: tables or types, with added, changed and removed fields marked
  - files: which file does what, by layer, and what uses what
  - request: method, path, auth, headers and why each is there, body and responses
  - sequence: who talks to whom, for logins, webhooks and jobs
- **Click a box to see its code.** It opens the file at that function, with what the thread changed marked
- Diagrams are kept in the Journal. The same project setting as live notes turns them on or off
- **Screenshots show where the agent took them.** Any image a tool returns now appears in the chat. Click it to open it big. Before, you only saw the word `[image]`
- iPhone and Android show both too
- Fixed on both phones: removing a waiting message, removing a side question, and allowing or denying a side question's request. Those buttons did nothing. Update both the phone app and the Mac

## 0.151.0

- **Download Forkspace for Mac.** A signed app for Apple silicon Macs, from the website or the GitHub release. No Node or git needed: it carries everything inside. Drag it to Applications (it offers to move itself)
- It uses your Claude Code login, or an `ANTHROPIC_API_KEY` from your shell profile. Agents get the same PATH as your Terminal
- Build it yourself with `npm run mac-app`

## 0.150.0

- **The iPhone reply box clears when you send.** It's now a native text box the app controls. Sending empties it and tells the keyboard. If the keyboard tries to write the sent words back (a late spelling fix), they're refused. The Ask box works the same way
- **Smoother phones while an agent works.** The Mac used to send the whole chat page about three times a second. Now it sends only the steps that changed (an older phone still gets the whole page). Both phones:
  - read each update off the main thread
  - skip steps that didn't change
  - cache each reply's formatted text
  - only touch the agent list when something in it changed

## 0.149.0

- **Nothing destructive without your yes, in any mode.** Every agent, Home included, now stops and asks first before something that can't be undone. That holds in Go mode and Full access too:
  - deleting files git can't bring back
  - throwing away uncommitted changes
  - force-pushing, deleting branches or tags, closing pull requests
  - deleting database data or Docker volumes, wiping disks, unpublishing packages
  - writing over a file that isn't in git
  - a connected service's tools that delete, cancel, send, post or pay

  Build output like `dist` and `node_modules`, and files git still has, go ahead as before. `npm run check:guard` tests 55 cases
- **To-do panel header fixed.** Its title and buttons were stacked down the side since 0.144

## 0.148.0

- **Connections you can fix.** Settings → Connections:
  - Pick a project to see exactly what its agents get
  - Each connection opens to show its tools, where it's set up, and the error when it fails
  - Buttons on each one: Sign in, Reconnect, Turn off in this project, Remove
  - Add one: Linear, Notion, Sentry, Jira and Confluence, Vercel, Supabase or Stripe in one click (it opens their sign-in), or your own web address or command
  - New rows for the Claude account agents run on, and for Chrome
- It all goes through Claude Code's own settings, so it works in Claude Code too
- The old "Linear isn't connected" note is gone

## 0.147.4

- **iPhone: the reply box always clears after you send.** A word the keyboard was still composing could stay in the box after sending. It's now committed before the send, and the box itself is emptied, not just the app's copy of it. Same for Ask

## 0.147.3

- **iPhone: the Mac's full name in the title.** With two Macs paired, a long name shrinks to fit instead of being cut off, so "MacBook Pro" and "MacBook Pro (2)" no longer look the same

## 0.147.2

- **The Mac app opens again.** 0.147.1 compiled it for whatever macOS your Xcode targets, so with a newer Xcode it asked for a macOS you don't have. It's now built for macOS 13 and up and checked before it's installed. Update from Forkspace in the browser (http://localhost:4747, Settings → Update) and the app is rebuilt on its own

## 0.147.1

- **Ready for anyone to run.** A review for people who aren't the author:
  - Keep running in the background now keeps every setting you started Forkspace with, like `FORKSPACE_RECALL=off`, plus Bedrock, Vertex and proxy settings
  - The Mac app is compiled on your Mac from `mac/Forkspace.swift` when Xcode's command line tools are there
  - `FORKSPACE_UPDATE_CHECK=off` stops the check for new releases. The README now lists every call Forkspace makes out
  - Agents no longer assume `gh` is installed
  - A self-hosted phone relay needs its own `APNS_TOPIC`
  - The font licenses ship with the fonts
  - Prompts and demo screens no longer mention the author's own projects

## 0.147.0

- **One to-do list for everything.** My list is no longer per project: every project, Home and the phone apps show the same list. Your existing lists from each project are merged into it, nothing lost

## 0.146.1

- **Only your own pull requests get linked.** An agent reading someone else's pull request (a library's fix, an upstream issue) no longer links it to the thread. A pull request it finds must be in the project's own GitHub repo and be your work: you opened it, or its branch is in your repo. Ones linked wrongly before drop off on their own. Links you paste stay

## 0.146.0

- **Several pull requests per thread.** A thread that opens a planned series one by one keeps every pull request, not just the last. Each shows under its agent in the sidebar and is chased on its own, with its own 3 tries. A fix is told which git branch its pull request merges from
- **Link another pull request** in the pull request panel. Unlink takes off just that one
- **A stopped step no longer blocks a fix.** The fix continues from the last step that has a session

## 0.145.0

- **Agents chase their pull requests.** A new failing check, review comment, bug finder's thread or conflict starts a fix on its own, in every thread, not just Team mode. In Go mode it pushes the fix; otherwise it ends with the commands for you to run. It stops when the pull request is merged or you close the thread
- **Pull requests in the sidebar.** Each one shows under its agent with where it stands. After 3 fixes in a row, or with fixing on its own off, it shows **Needs you** with why. The phone apps show it too
- **More pull requests found.** After the agent pushes, and when you run `gh pr create` or `git push` in a thread's terminal, the pull request links to that thread
- **Safety section fixed.** The README now says Go mode pushes feature branches

## 0.144.0

- **Questions first.** Before a real task, an agent reads the code and asks every question that would change what it builds, in one round. Then it builds without stopping. Quick tasks skip it, and Go mode never asks
- **Live notes.** While it works, an agent notes what it's doing and why, the concepts it uses, its decisions and how things will look. Each kind has its own colour, on the Mac and on the phone apps
- **Journal replaces Learn.** Concepts and decisions are kept by date in the Journal, searchable and linked to the step. The teacher and its lesson after each step are gone; your old lessons moved into the Journal

## 0.143.1

- **Fast typing on iPhone and Android.** Typing a reply in a long chat could lag, because every letter redrew the whole chat. Now only the reply box redraws, and your draft saves when you pause
- **Sent words stay gone.** After you tap send, the keyboard sometimes wrote your words back into the box. The box now spots its own sent words coming back and clears them, however slow the phone is

## 0.143.0

- **Question options look like buttons.** When an agent asks you something, its options are ordinary buttons in your theme, with the same shape and colours as Skip. The one you pick is marked in your theme's accent
- **No more buttons that look switched off.** Buttons with a word on them use normal text colour, not the faint grey kept for hints. A button that can't be pressed yet keeps its own colours, faded, so it stays readable in every theme
- **Cleaner sidebar.** No guide line beside a project's agents and no coloured edge on the open one; it keeps a soft tint

## 0.142.0

- **A calmer sidebar.** One list: Home, then your projects, each with its agents under it. Nothing moves when you switch projects. Fold a project with its arrow and it stays folded. **+** on a project starts an agent there. Each project shows once, not twice
- **Thread header on one line.** Explain and Adversarial review fold to their icons in split panes, and Mark done does too in very narrow ones. Hover for the name. Nothing wraps or gets cut off
- **Home with other trackers.** If your to-do tracker has no way to suggest, Home asks you in chat before adding its own ideas

## 0.141.2

- **Agents don't make up or mix up past work.** When an agent looks through your other folders, it uses only what it found and says so when it found nothing. It keeps one project's facts out of another and checks the current code before trusting an old chat. It says which folder and date each fact came from

## 0.141.1

- **Fixed: Code view crashed on Home.** Opening the Code view from a Home thread showed an error page. It now opens with an empty file list, since Home has no codebase

## 0.141.0

- **Home: an agent for everything else.** A new Home line at the top of the left bar, above your projects. It works in your home folder with your files, your Chrome and the terminal, so you can ask it for things that aren't code: tidy a folder, fill in a form, find a file. It is told to stop and ask before anything that submits, sends, buys or deletes. On iPhone and Android it is first in the project list
- **Home hands coding to the right project.** It starts an agent in that project with a task, and checks on it, including when it's waiting on you. A new idea gets its own folder and project first
- **Home keeps your tracker current.** If a to-do and project tracker is connected as an MCP server, Home checks that new work has a project and a to-do. It adds them when you ask, and suggests them when it's its own idea
- **Removed Home?** It stays gone. Click Home in the left bar to bring it back

## 0.140.0

- **Agents know what you did in your other folders.** Claude Code keeps memory and chats per folder, so an agent in one project knew nothing about work in another. Now every agent sees the titles of the notes saved in your other folders, and can search those notes and every past chat on this Mac, from Forkspace and Claude Code. Ask "what did we decide about X" from any project and it finds it and says where
- **Read past chats.** An agent can open one of those chats and read the part about what you asked
- **No more Allow for reading code in your other projects.** Opening a code or docs file in another of your Forkspace projects no longer asks. Config, anything named like a secret, searching and writing there ask as before
- **Shown plainly.** These lookups show as "Looked through past work" in the app and on iPhone and Android
- **Secrets stay out.** Keys and passwords in common forms are hidden from what the search returns. Set FORKSPACE_RECALL=off to turn the search off
- **Reviews no longer leave chats behind.** The pull request review no longer saves its own runs as chats, so they don't clutter your history or the search

## 0.139.0

- **Agents can use your Chrome when you ask.** Say "use Chrome" or "my browser" in your message and the agent gets Claude Code's Chrome tools for that thread: your real Chrome, with your tabs and sign-ins. Without those words it has no Chrome tools. Needs the Claude extension in Chrome, signed in to the same Claude account
- **Same permission rules.** Chrome actions follow the project's permission mode like any other tool, so the default mode asks you to Allow each one. The agent is told to work in a new tab and to stop before anything that sends, posts, buys or deletes
- **Name your Macs on your phone.** In Settings, tap a Mac's name to give it your own, like Work or Home. The name is kept on that phone only and shows in the switcher, alerts and notifications. Leave it empty to go back to the Mac's own name. iPhone and Android
- **The reply box clears after you send.** On iPhone, a message sent while the keyboard was still fixing the last word could stay in the box. It now clears. The side-question box too
- **The Projects list folds.** The left bar now shows only the project you're in. Click Projects to see them all, and click it again to fold the list. Your choice is kept. Agents from every project still show below
- **No Claude credit lines.** Agents no longer end commit messages with "Co-Authored-By: Claude" or pull requests with "Generated with Claude Code", in what they write and in the commands they hand you

## 0.138.0

- **A review before every pull request.** Agents have a new review tool. It reads the whole branch against the branch a pull request merges into, the way pull request bots and reviewers do, with the repo's own review rules (BUGBOT.md, .cursor/rules, AGENTS.md, CLAUDE.md) and what reviewers flagged on its recent pull requests. It hunts for paths over the same data that disagree, statuses left out, values the caller controls trusted for access, screens that keep stale state, and what breaks outside the test run. A checker then tries to prove each finding and drops the wrong ones. No more limit of 7 findings
- **Go mode holds the push until the review is clean.** A push or a new pull request waits until the review has read everything being pushed and nothing it must fix is left. After 3 rounds that still find problems, it's your call. Set FORKSPACE_PR_REVIEW=off to turn this off
- **Team mode reviews with the builder's model by default, and reads the whole branch.** Pick Sonnet on a tab to keep it cheaper. Adversarial review now runs the same review
- **Fixes to more than one Mac.** Switching Macs from an agent's page no longer mutes that agent's alerts on the Mac you left. On iPhone, a notification from a Mac that isn't connected shows while the app is open. A Mac you weren't looking at that removes this phone now says so. Notification settings reach every Mac. On Android, the Pair another Mac screen no longer lets taps through to the page under it. Swiping away Pair another Mac on iPhone stops the pairing

## 0.137.0

- **One phone, more than one Mac.** Pair your work Mac and your personal Mac and keep them apart. Settings has Pair another Mac. On the home screen, the Mac button switches between them. Each Mac keeps its own key, agents and history. Your current pairing carries over. iPhone and Android
- **Alerts from every Mac.** While the app is open, each Mac stays connected. An agent that needs you on the other Mac shows a banner with that Mac's name. Tap it to switch. Notifications say which Mac too
- **Unpair one Mac at a time.** Unpair, or removing the phone on a Mac, drops only that Mac. The others stay paired

## 0.136.0

- **For contributors: Android releases in one step.** `android/upload.mjs` puts the signed bundle on a Google Play testing track, with notes from this changelog, like `ios/upload.sh` does for TestFlight. Setup is in android/README.md

## 0.135.0

- **PR numbers open the pull request.** "#128" or "PR #128" in an agent's reply links to its pull request, on the Mac, iPhone and Android. On the phones, the #128 pill opens it too. Checks and comments are under ⋯
- **Links in replies work on Android.** A plain web address, like a GitHub review thread, is now a link you can tap. The iPhone already did this. On the Mac, an address in angle brackets now shows without them
- **Lists read right on the phones.** A list item's second line stays with its item instead of dropping out of the list
- **Review comments are formatted.** In a pull request's What needs attention, comments show their code and links, as on GitHub
- **Fewer unlock prompts.** With the lock on, one Face ID or fingerprint check covers the next 5 minutes, so a run of Allows or commands asks once. Leaving the app ends it. iPhone and Android
- **Scanning the pairing code no longer crashes.** Fixed on Android and iPhone. The iPhone camera now starts only after you allow it

## 0.134.0

- **Pairing links ask first.** A pairing link opened from a web page or another app now shows the Mac's name and the relay, and pairs only when you tap Pair. A link can't pair a phone that is already paired, and nothing pairs behind the lock. Scanned and pasted codes work as before. iPhone and Android
- **Only your Mac can unpair your phone.** A phone you remove on the Mac is told in a sealed message. A plain "unknown phone" answer from the relay no longer wipes the pairing. The phone says so and you remove it in Settings. Update the Mac and the phone together
- **Android notifications, built.** The Mac seals each alert and the phone opens it, the same as on iPhone. They stay off until the app and the relay are set up with Google's push service

## 0.133.0

- **Android app, built.** Same screens, features and look as the iPhone app, pairing with your Mac the same way. It goes on Google Play next
- **No endless spinner.** If your phone can't read an agent's page, it says so and tells you to update Forkspace

## 0.132.0

- **See earlier steps on the phone.** The phone opens on the last 10 steps. Tap Show earlier steps for 10 more
- **Try again on a failed step.** When the last step stopped with an error, Try again sits right under it
- **Big text fits.** With the largest text sizes, an agent's page no longer runs off the side of the screen. Pills that don't fit move to the ⋯ menu
- **Know when the Mac can't hear you.** An agent's page says Offline or Mac away, and how many things are waiting to send. With nothing loaded yet, the home screen says what to check on the Mac and offers Try again
- **Approvals explain themselves.** When a safety rule pauses a command, the card says it's working out what the command does until the Mac's plain answer arrives
- **See the edit before you allow it.** An approval for a file edit shows the lines it changes, when Show code on your phone is on
- **Reconnect now.** Offline? Tap Try now, or pull to refresh, instead of waiting for the next retry. With the app open but cut off from the Mac, alerts still show as notifications
- **Changes stick right away.** Ticking a to-do or changing a project setting shows at once instead of snapping back while the Mac answers. Clearing done to-dos asks first
- **Nothing typed is lost.** A side question, review comments, a new branch and a pull request link stay put when the Mac says no
- **Fewer wrong buttons.** Stop only shows while the agent works, not while it waits on you. Commit shows only when something changed. Reopen is gone from agents finished by their pull request. Rename needs a name
- **Clearer empty screens.** Nothing says "No projects yet" before your Mac has answered. New agent says how to add a project. An agent deleted on the Mac says so instead of spinning. Explain says it waits for your Mac when offline
- **Pairing can be cancelled.** It also gives up after 20 seconds if the relay never answers
- **Face ID asks on its own** when you come back to a locked app
- **VoiceOver.** Icon buttons have names, picked answers and done to-dos say so, and the menu drawer holds focus until closed
- **The agent page keeps its place** when you open its changes and come back

## 0.131.0

- **Photos and files from your phone.** The paperclip in any reply, new agent or branch sends a screenshot or a file to the agent, up to 1 MB each. Big photos are made smaller first
- **Comment on a change from your phone.** Tap a line in a file's diff, or use ⋯ for the whole file. Comments wait on the phone until you send them to the agent as one message
- **Explain on the phone.** Where an agent stands from ⋯, what a whole change does from Changes, and what one file's change does from that file
- **Branches on the phone.** ⋯ under a finished step branches from there or runs it again. The branch pill at the top switches between them, and your messages go to the one you're on
- **To-dos from a reply.** ⋯ under a step adds its list or table to your to-dos
- **Edit and sort to-dos on the phone.** Tap an item to edit it, Edit to drag items within a priority, and pick a priority before you add one
- **Team mode per task on the phone.** ⋯ → Team mode turns it on or off for this task and picks the reviewer, the same as the desktop's tab chip
- **Update your Mac from the phone.** Settings shows the Mac's Forkspace version, and Update when a newer one is out
- **Link a pull request from the phone.** Paste a GitHub link in the pull request sheet, or Unlink one. Forkspace then watches its checks and comments
- **Delete for good from the phone.** Swipe a task in History, or use ⋯ on a finished agent. Open tasks can't be deleted
- **Search more from the phone.** The home search finds History, to-dos and projects too, not only open agents
- **Save for my Mac.** On the phone, ⋯ under a reply, a picked bit of text, or ⋯ → Note for my Mac. It lands in Notes on the Mac, to review, linked to the agent. When you're back at the Mac, it tells you what you saved
- **The Mac says what the phone did.** Reply, stop, approve, run, rename and the rest show a short note on the desktop with Open, so working on both at once isn't confusing
- **No more blank chat on the phone.** Coming back to the app, or sending a waiting message, could leave the middle empty until you scrolled. Fixed
- **Run buttons know what ran.** Ran, Failed or Running now comes from your Mac, so the phone and desktop agree. A command you type in a terminal counts too (zsh). Tap Ran to run it again
- **The chat stays where you are.** New lines only pull you down if you were at the bottom. Latest takes you there
- **Small things on the phone.** Working shows how long. Sub-agents show their clock and open the agent. Your reply comes back if the Mac turns it down, and what you were typing waits per agent. New agent stays open until the Mac takes it. A failed tool shows its last line. Problems show longer, with a buzz
- **Asks before the big ones.** Mark done or Discard on a working agent, and Team mode off mid-run, ask first and stop it properly. Discard from the list asks too
- **Little fixes.** Tap a picked answer again to unpick it. I'll run it myself copies the command. The pull request sheet checks GitHub when it opens. Changes has Try again

## 0.130.0

- **Team mode waits when it hands you something.** When the builder needs you to run a command, push or deploy, it stops and says so. The card shows the steps with Run and Copy, and the task reads Needs you, not Working. Reply in the thread or press Carry on when you're done, and the checks run then
- **The phone lists the agents your desktop has open.** Merged and closed pull requests and finished work go to History, the same as the tabs. Needs you comes first, then Working, then the rest, each row with its project. Ready means finished and not opened yet, like the desktop
- **To-dos by priority on the phone.** Urgent, High, Medium, Low, then No priority, then Done. Tap the bars on an item, or long press it, to set its priority
- **Fonts that fit.** Mono reads a size smaller so lines don't wrap so much, section labels lose their wide spacing in mono, and the big titles follow your font

## 0.129.0

- **A calmer iPhone app.** An agent is now the chat under one status line: how it's doing, then its plan, pull request and changes, each a tap away. Every action sits in the ⋯ menu. Tap the title to rename it or switch to another agent
- **Team mode pinned on the phone too.** The six stages, what it's doing now and Approve or Carry on sit above the chat. Tap for the brief and every round
- **Tables read as tables.** Replies with tables, task lists and nested lists show properly instead of pipes and dashes. Runs of tool calls fold into one line, like "Read 2 files, ran a command"
- **Changes you can read on a phone.** A list of files with what each added and removed, then one file at a time with line numbers, wrapped to the screen, and the next file a tap away
- **Your themes and fonts on the phone.** Settings → Appearance has all 16 desktop themes or Match iPhone, Geist or San Francisco, JetBrains Mono, SF Mono or Menlo for code, text size and accent

## 0.128.1

- **Rename an agent from the sidebar.** Right-click it and pick Rename, or double-click it. The whole name fits there, even when the tabs at the top are too squeezed to use

## 0.128.0

- **Team mode's stages sit at the top of the thread.** Understand, Approve, Build, Check, Challenge and Done stay pinned above the steps, with the buttons and what it is doing now, so the agent's latest work is always at the end. Details opens the brief and every round, and opens by itself when there is a brief to approve or it needs you
- **Your Mac app stays yours, really.** The 0.127.1 guard missed an app whose settings file had line breaks, so a test copy could still take it over

## 0.127.2

- **The iPhone app shows what an agent changed, even with a Mac on 0.123.** That Mac sends the counts inside each step, not on the agent, so Changes said "No file changes yet" for every agent. The phone now adds them up itself, and shows each step's change in the chat

## 0.127.1

- **Stay awake keeps your Mac up on any battery.** It no longer lets the Mac sleep under 20% unplugged, so your phone can reach it until you turn the link off or quit Forkspace
- **Your Mac app stays yours.** A second Forkspace started for testing or development no longer points the installed app at itself

## 0.127.0

- **Ask on your phone.** Select text in an agent's reply and tap Ask. The answer shows beside that step and is never added to the thread, the same as asking on the desktop. Follow-ups, approvals and Remove work there too. Reply with quote puts the text in your reply instead
- **Run from your phone.** Shell code blocks get a Run button, and the + menu has Run a command. It runs in that agent's own terminal on your Mac, the same one the desktop's Run button uses, and the Mac's terminal panel opens on it. The phone shows the output as it runs, with Stop
- **Settings → Phone → Run commands from your phone** turns it off. The phone asks for Face ID before each run. With Show code off, the output stays on your Mac

## 0.126.0

- **Changes shows only what that agent did.** It used to compare the folder at the start with the folder now, so anything else that touched the folder got mixed in: another agent in the same folder, your own edits and pulls between steps, main merged or rebased into the branch. Now each step's own work is added up and the rest is left out. In an agent's own copy, your hand edits still count
- **The count on the header matches.** The +/− on an agent's header is counted from the same diff the Changes window shows
- **Commit from a shared folder takes only that agent's files**, never what another agent changed there meanwhile
- **Explain.** One click, plain words. On an agent: what you asked, what it has done, where it stands, what it needs from you. In Changes: what the whole change does, split by purpose, with what deserves a careful look. On any file: what changed in it. Written only when you click, and kept until the work changes
- **Agents ask before they build.** They read the code first, then stop with their questions in one go when the request can mean two things, a choice is hard to undo, or a fact is missing. Each question comes with options and a recommendation. Small decisions are listed as "Assumed". In Go mode they don't stop: they say what they assumed first, so you can redirect them
- **Cleaner work.** Every agent is told how good work is done here: reuse what the codebase has, smallest change, handle what can really go wrong, a test that fails without the fix, nothing left behind. Bigger or risky changes get attacked by the adversary before the agent reports
- **Team briefs lead with questions.** Each is one decision with the agent's pick. Approve as it is and it goes with its picks. The brief also lists what it assumes and what could break
- **A sharper reviewer.** It now checks callers still work, that new tests can fail, guesses the brief never made, and code that repeats what already exists

## 0.125.0

- **The iPhone app works like the desktop.** Its home is the desktop's sidebar: Projects with their status, then Agents grouped by project (Needs you, Failed, Ready, Working) with running sub-agents under them. The bottom bar matches the sidebar's footer: Agents, History, To-do, Settings
- **On an agent:** tabs for the project's other agents across the top, and the desktop's buttons under the title: Changes, Team, Adversarial review, Keep, PR, Done. The sidebar is one tap away to jump anywhere
- **Loads with any Mac.** A Mac still on 0.123 now shows its agents and messages on the phone, with a note to update for the rest. Before, the phone stayed empty
- **Faster on a slow network.** Agent pages are smaller (older output is trimmed, the latest step is whole), and a page is only sent again when it changed

## 0.124.0

- **A new iPhone app.** Bottom tabs for Inbox, Agents, Projects and Settings. The Inbox puts what needs you first, with Allow and Deny right in the list. Swipe in from the left for a sidebar with what's running and a live feed of what just happened
- **Everything the desktop does with an agent, from your phone.** Plan, changes with a diff viewer, team mode (approve the brief, follow the rounds, see findings), pull requests (checks, comments, Fix it), challenge the work, commit, put in your folder, open a PR, queued messages, notes, rename, reopen, discard. Every approval answer, and questions with options
- **Solo or team** when you start an agent from the phone
- **Projects on the phone.** To-dos, how much agents ask, model, effort, team by default, PR auto fix
- **Notifications.** When an agent needs you or finishes, sealed on your Mac and opened on your phone. Apple and the relay only see that something happened. They switch on once the relay has an Apple push key
- **Show code on your phone** (Settings → Phone). On: command output, edits and diffs show on the phone, sealed end to end. Off: they stay on your Mac

## 0.123.0

- **Forkspace for iPhone (coming to the App Store).** A native app to run your agents from your phone: see what each one is doing, reply, start new ones, stop them, and allow or deny what they ask. It's in the ios folder of the repo; build it with Xcode for now
- **Settings → Phone.** Pair a phone by scanning a code. See which phones are paired and online, and remove one at once
- **Sealed end to end.** Your Mac and phone share a key made when you pair, and every message is sealed with it. They meet at a small relay that only passes the sealed bytes along. It can't read or change them. Nothing on your Mac is opened to the internet, and code and diffs never leave it
- **No mix-ups between phone and desktop.** Your Mac stays the only copy. Two answers to one approval: the first wins. A message sent from an old screen goes to the agent's latest step. A command resent after a dropped connection runs once
- **Stay awake for your phone.** Settings → Phone can keep your Mac awake while the link is on, even with the lid closed, so your phone can always reach it. It asks for your Mac password once. It sleeps again when you turn the link off, quit Forkspace, or the battery drops under 20% unplugged
- **Run your own relay.** The relay folder has it, with a Dockerfile and a Fly config. The ios/README.md has the full plan, including notifications and App Store steps

## 0.122.0

- **Go mode stops asking during pull request work.** Reading review threads, replying to a review comment, resolving a thread, editing the PR description, adding reviewers or labels, reopening a PR and re-running CI all go ahead now. Merging, closing, deleting branches, running workflows and pushing to main still pause for your yes
- **Protected branches.** Each project in Go mode now has a list of protected branches (Project settings, Permissions). Out of the box: main, master, dev, develop, staging, production and the like, plus release/* and the repo's default branch. Agents pause only before pushing to, merging into or deleting one of those. Every other branch runs freely: merging a pull request into a feature branch, closing a pull request or deleting an old branch goes ahead
- **Reading GitHub never asks, in any mode.** A GitHub query (gh api graphql) was treated as a write because it is sent as a POST. Only real changes count now

## 0.121.0

- **Pull requests in repos with number names load again.** A repo named with digits only (like 42) made the PR panel say "Variable $r of type String! was provided invalid value". The repo name is now always sent to GitHub as text
- **Agents know your other projects.** Every agent now gets a short list of your other Forkspace projects and their folders, so it reads a related repo (an API, a shared library) on its own instead of saying it can't see it. It still only changes files in its own project unless you ask
- **Agents don't sit waiting on CI.** Watching checks (`gh run watch`, `gh pr checks --watch`) is turned down, because while a command runs you can't reach the agent. It checks once, tells you where things stand and stops. Forkspace keeps watching the PR checks for you

## 0.120.0

- **Each Run button is its own.** Buttons were matched by their text, so the same command shown three times (say, npm install in three folders) all showed Running when you ran one. Now each knows its own place: the tool call it belongs to, or its code block in a message. Only the one you ran shows Running, then Ran

## 0.119.0

- **The spinner stops when the agent does.** An agent that started something in the background that never ends, like a dev server or a watcher, kept its run open, so the sidebar spun forever. Now only background sub-agents keep a run going, and Forkspace follows the live list of background work, so one missed "finished" can't leave it spinning

## 0.118.0

- **The priority menu is never covered.** It used to open under the next section, so most choices were hidden. It now floats over everything, opening upward when there's no room below
- **Dragging between sections holds.** An update arriving while you held an item snapped it back; now the list waits until you drop. Pressing on a to-do no longer starts selecting its text, which could cancel the drag in the Mac app
- **A real drag handle.** Rows show six dots to grab, not three, so it no longer looks like a menu

## 0.117.0

- **Keep is now Commit.** The button in an agent's header says what it does, with a commit icon. It still turns red when a check it ran failed
- **The menu uses git words.** Commit (git commit), Open a pull request (gh pr create), Leave uncommitted, Mark done, Discard
- **The commit sheet names your branch** when it knows it, and its title follows what you pick: Commit changes, Open a pull request, Leave uncommitted
- **No git, no Commit.** In a folder that isn't a git repo the button just says Mark done

## 0.116.0

- **Printing works after an update.** An update rebuilt the Mac app but left the old one running, so Print kept asking you to update. Now an open Mac app restarts itself when it's rebuilt
- **One click fix.** If the app open is older than the one installed, Print offers Restart. It takes a second and you stay where you were

## 0.115.0

- **Review is now Adversarial review.** The button wears a red sign, so it's clear a second agent is out to break the work

## 0.114.0

- **Tab titles fade only when they don't fit.** A title that fits shows in full, however short. A long one fades at the tab's end, the same place on every tab

## 0.113.0

- **Settings keeps one size.** Switching tabs no longer shrinks or jumps the window. Only the tab's content scrolls, and it starts at the top each time
- **Tabs fill the row and stay put.** The highlight slides to the tab you pick, and the tabs stay visible while you scroll
- **Wider Settings.** Themes show four to a row, two on a phone
- **Cleaner theme previews.** Code no longer runs under the little square

## 0.112.0

- **Changes shows a folder tree.** Files sit under their folders, like your editor. Folders fold open and shut, a closed one shows how many files it holds, and a single-child chain reads as one line ("lib/git"). New files get an N
- **Diffs follow the tree.** The right side reads in the same order as the left

## 0.111.0

- **Eight developer themes.** Frost, Mocha, Harbor, Vamp, Retro and Ink (true black, high contrast) for dark. Solar and Dawn for light. Each brings its own syntax colours for code and diffs
- **Theme studio.** Click the theme name in the status bar, or ⌘K and type "themes". Every theme is drawn as a little Forkspace: tabs, left bar, code and a diff. Hover one and the whole app wears it; click to keep it
- **Match my Mac, your way.** Pick which light theme and which dark theme to switch between
- **Code font.** Choose JetBrains Mono, Fira Code, Cascadia Code and others already on your computer, and turn ligatures on or off

## 0.110.0

- **Ticking a to-do plays out.** The circle fills with a little bounce, the check draws itself, a line strikes through the words, then the row slides away into Done and the Done count ticks up
- **The open tab glides.** Switch tabs and the open tab's surface slides over to the new one
- **Even tab bar.** Pinned tabs are identical squares with their state as a badge in the corner, so the space after them never changes. On other tabs the state dot sits in one fixed spot on the right
- **Pinned agents, redone.** In the left bar they're small cards: the name, then its state or age and the lines it changed. Needs you gets an amber edge and a soft pulse. Unpin from the corner
- **State labels pop in** when an agent becomes Ready or needs you

## 0.109.0

- **Tabs and page are one piece.** The open tab joins the page under it, like a browser or an editor. Panes and side panels sit in one surface, split by thin lines
- **Git at a glance.** The open tab shows the lines its agent changed (+42 −7). The agent's header shows its folder, git branch and changes; click the changes to see them. The status bar shows the branch you're on
- **Keyboard.** ⌘1 to ⌘8 jump to a tab, ⌘9 to the last. ⌃Tab and ⌘⇧] / ⌘⇧[ step through them. Press ? for every shortcut
- **Go mode is stricter where it matters.** Merging, closing or moving branches through `gh api`, and GraphQL writes, now ask. So do pushes hidden in `bash -c`, `eval` or after a lone `&`, and tag pushes like `2.0.0`
- **Fixes.** A long agent no longer drops the step you're reading when a new one lands. Closing another project's agent from the left bar works. Pinned agents scroll into view. Esc closes the approval mode picker
- **Cleanup.** Code and styles left over from groups, tags and challenge are gone

## 0.108.0

- **Reorder agents.** Drag an agent up or down in the left bar, or right-click it for Move up and Move down. The tabs at the top follow, and dragging a tab moves the agent in the left bar too. One order for both

## 0.107.0

- **Groups are gone.** No more coloured group labels in the tab bar, no folders, emoji or Tidy in the left bar. Tabs are just tabs
- **Agents listed by state.** Each project's agents in the left bar sort into Needs you, Running, Ready and Idle. Headings show only when there's more than one kind

## 0.106.0

- **Faster tab switching.** A long agent opens at its last few steps. Earlier ones load as you scroll up, and you keep your place
- **Pinned agents are small.** In the left bar they sit as compact tiles under the project. Pinned tabs at the top are small squares
- **Less text.** Agent rows drop the age and idle ring (hover for them). Projects drop the folder name. The bottom bar drops "This computer", "idle" and "commands"

## 0.105.0

- **Tab groups, like Chrome.** Your left-bar groups now show in the tab bar: a coloured label, then that group's tabs with a line under them. Click the label to fold the tabs away (the left bar folds too). Drag a tab into a group to add it, or right-click a tab: Add to a group, Add to a new group, Take out of group. Each group's colour shows in the left bar as well
- **Tags are gone.** Groups do that job now
- **Review button.** Every agent's header has Review: a second agent tries to break the work and says what it finds. It fills in the message; you send it
- **Simpler menu.** "Challenge every change" is gone. Sub-agents are now Helper agents, with a short note on what they are and how they're used

## 0.104.0

- **Cleaner tabs.** Tabs look like Chrome's: flat, with thin dividers, the open one raised. Long titles fade out at the edge, and × shows only on hover
- **Cleaner header.** Split, Changes, Learn and To-do are icons now; hover one for its name. To-do shows a small count
- **Clearer left bar.** Each project is its own section, with its colour tile and agent count. Agents not in a group split quietly into Today, This week and Older
- **Tidy into groups.** Hover a project's heading and press ✦: Claude sorts its agents into a few broad groups by topic, with a symbol each. It only runs when you ask, and Undo puts everything back
- **Work** is gone from the bottom of the left bar

## 0.103.0

- **Drag to-dos up and down.** Pick an item up from anywhere on its row and move it: the others slide out of the way as you go. Drop it in another group to give it that priority, or under a group's last item to keep it at the end. The list scrolls when you near its edge, Esc puts it back, and a plain click still edits the text. Alt+↑ and Alt+↓ move the selected item too

## 0.102.0

- **Smoother everywhere.** Forkspace now moves with [Motion](https://motion.dev). Tabs slide over when one opens, closes or is pinned. Agents slide into place in the left bar, and groups fold open and shut smoothly. To-do items slide when you add, tick or move them. Pop-ups, settings and notes in the corner ease out instead of vanishing. If your Mac is set to reduce motion, things fade instead of moving

## 0.101.0

- **Switch approval mode from the bottom bar.** The bar always shows the project's mode (Ask me, Go mode and so on). Click it to switch, Go mode included. Full access asks you to confirm
- **To-do is just your list.** The Tabs view is gone, and agents no longer fill in task cards from each chat

## 0.100.0

- **Agents can set up Forkspace for you.** Ask an agent to add folders as projects, rename a project or change its model, and it does it straight away. New projects show in your left bar at once. No access keys, no questions. Agents can't change a project's approval mode: that stays yours

## 0.99.0

- **Go mode pushes feature branches.** Agents in Go mode now push feature branches and open pull requests on their own. Pushing to main, master, a release or production branch, the repo's default branch, or tags still waits for your yes

## 0.98.0

- **Select to copy in the terminal.** Select text in the terminal and it goes straight to your clipboard, with a small note in the bottom right. Turn it off in Settings → General → Terminal

## 0.97.0

- **Go mode.** A new approval mode in board settings. Agents do the whole job themselves: they run commands instead of handing them to you, commit, open pull requests, and never stop to ask a question. Each step says in one line what it is running. They still stop for your yes before anything that can reach production: AWS and other cloud accounts, databases not on this machine, migrations, production secrets, and pushes. The bottom bar shows Go mode while it is on

## 0.96.1

- **Know a pinned tab before you click it.** Hover a pinned tab and its name and state show under it straight away. Hover any tab and its agent lights up in the left bar (or its group, if folded shut)

## 0.96.0

- **Group agents in the left bar.** Each project's agents can go into groups. Hover the project's name and press `+`, or pick New group from a project's menu. Give it a name and, if you like, a symbol (pick one, or type an emoji before the name). Drag an agent onto a group to move it in, or use Move to in its menu. Drop it on the project's name to take it out. Click a group to fold it shut: it still shows when something inside needs you. Rename, reorder or delete a group from its menu; deleting keeps its agents

## 0.95.0

- **Send a message while it works.** A message you send to a step that's still working now goes straight in, and the agent reads it right away. Before, it waited for the step to finish, so a step waiting on you ("log in, then reply done") could never get your reply. Your message shows in the step where you sent it. The same works in Ask: Send stays on while it answers

## 0.94.0

- **Ask works like the main chat.** A side question now has the same tools and permissions as the thread: it can edit files, run commands, save to your Claude memory, use Forkspace's skills and sub-agents, and save notes. Anything your permission mode would ask about asks in the side window, with the same Allow, Always and Skip buttons. Forkspace's safety rules still apply. The conversation itself still stays out of the thread, so it says plainly what it changed

## 0.93.0

- **Ask can save notes and run commands that only look.** Ask it to save something and it goes to Notes, marked to review, linked to the step. It can run commands like `git status`, `git log`, `ls`, `npm ls` and `gh pr view` to answer. Anything that changes files, the repo or a service is still refused, even if your own settings allow it. Ask for those in the thread. It can also read the thread's other branches

## 0.92.1

- **Ask answers like the chat does.** Side questions now use your project's model and effort, your settings and CLAUDE.md, and the same writing guide as the chat's agents, instead of a fixed model with its own rules. They can also search the web to get an answer right. They still only read: nothing is changed, and nothing joins the thread

## 0.92.0

- **Ask opens its own chat window.** Select text and press Ask (or `A`): a side window opens where the To-do panel sits, with what you selected at the top. It reads and types like the main chat: your question on the shaded line, the answer under it, Enter to send, Shift+Enter for a new line, `↑` for your last question, ⌘↵ to send it as a new branch. The thread stays as it was: nothing dims, clicking the thread doesn't close it, and with no side panel the thread moves over to make room. Esc closes it; the mark on the text opens it again

## 0.91.2

- **A long side question no longer hides its answer.** What you asked stays pinned above the answer at three lines at most; "Show all" opens the rest. Opening a finished side question starts at the top of its answer, not the end

## 0.91.1

- **Ask answers only what you asked.** A side question answers that one question about the passage you selected. The main chat is still read for context, but it no longer recaps earlier questions. Answers lead with the direct answer and stay short unless you ask for depth. Follow ups don't repeat what was already said

## 0.91.0

- **More depth in dark mode.** The page is the darkest layer, panels sit clearly above it, and cards sit above the panels. Each tab is its own box, so you see where one ends and the next starts
- **Popups float.** The ask box, menus and the side question window are lighter than what's under them, with a real shadow. While you ask about a passage, the chat behind it dims
- **Canvas view removed.** Agents, Code and Map are keys `1` `2` `3`
- **Thread walkthroughs removed.** "Learn this thread" and its saved walkthroughs are gone. Learn and the Map stay

## 0.90.4

- **The ask stays pinned while you scroll.** Scroll through an answer and what you asked stays at the top of the pane, so you know what you're reading. The next ask pushes it out and takes its place. Click it to jump back to it

## 0.90.3

- **Tab cards fold small and follow your tabs.** Every active tab gets a compact card, in the same order as the tab bar, with its count, progress and next task. The tab you're on opens its card and lights it up; switch tabs and that card opens while the others fold. Click any card to open it without leaving your tab, or the arrow to go to that tab

## 0.90.2

- **Done tasks and steps are hidden on tab cards.** What's left to do is all you see. "Show N done" at the bottom of a card brings them back, and "Hide done" puts them away; each card remembers. Something ticked stays in view for a moment so you see it go
- When everything on a card is done, it says so

## 0.90.1

- **The agent keeps the tab's card itself.** When you ask for work with several parts or a plan with steps, it posts the tasks and their sub-steps as it starts, and ticks each one off the moment it's done. Claude reading the chat is now only the fallback, and questions ("explain…", "help me understand…") no longer turn into tasks
- **Sub-steps show under each task**, with a count, and you can tick them yourself
- **Click a task to tick or untick it.** The whole task is crossed out when done, reason included. Ticks show at once
- **⋯ on a task:** open the step that did it, mark done or not, add it to My list, or remove it. It sits in its own space, so it never covers the words
- Finished suggestions go straight on the list: approving is only for work still to do

## 0.90.0

- **A live task card for every tab.** To-do → Tabs. After each step Claude reads the tab's chat and suggests the tasks you asked for. Approve them one by one or all at once. As the chat finishes each one, it ticks itself off and says what was done. Click a task to open the step that did it. Add, tick or untick tasks yourself; Claude leaves those alone
- **My list sorts by priority only.** The Status view is gone. New items go straight to the top so you can give them a priority. The circle on each row just ticks it done
- **Printing includes each tab's open tasks** under your own list

## 0.89.3

- **Clicking a note no longer throws you into editing.** One click lets you read, select text, open links and tick boxes; on the canvas it selects the note so you can move it. Double-click to edit, with the cursor where you clicked. Enter (canvas) or E (Notes) edits too; Esc or ⌘↵ goes back. An empty note still opens ready to type
- **Editing looks like reading.** Same type and spacing, a light wash while you type, and it opens scrolled to where you were

## 0.89.2

- **Saved notes open in a wide reading view.** Twice as much room for tables and code, and the header no longer cuts off: where it came from sits on its own line with the full agent name, and the actions sit below it. New Edit button
- **Saved notes read well in every theme.** In terminal they use the theme's colours with a strip of the note's colour, instead of green text on yellow paper. Checkboxes draw light on the paper, and code wraps between words
- **Notes page:** card titles show plain words instead of markdown marks, and long "From" names end with "…"

## 0.89.1

- **Attached images stay in the message box.** Switching tabs, opening another page or reloading used to drop them. They now stay with the box, like the text you typed

## 0.89.0

- **Main and its branches can read each other.** Each line is its own session, so before this a branch couldn't see what Main did, and Main couldn't see its branches. Now an agent can list the thread's lines and read any of them: what was asked, the tools used, what it answered. Ask things like "use what the other branch found". Read only, within the same thread, and it never asks for permission

## 0.88.0

- **Turn a plan into to-dos.** A reply with a list in it (a plan for the day, steps to take) has a To-do button beside Save. It adds each item to your list, with Undo
- **Print your to-do list.** The printer button in the To-do header prints the open items, grouped as on screen, with a box to tick beside each and room for notes. Save as PDF is in the print dialog. Update the Mac app to print from it

## 0.87.0

- **No more suggestion chips in the ask popup.** Just the box
- **Message box buttons line up.** Attach, mic and send sit together on the last line as you type more lines, in every theme
- **Nothing shifts on hover.** Sidebar rows keep their titles in place when their buttons show
- **Narrow split panes work.** The title, the message box and replies keep room; branch tabs shrink instead of cutting off
- **Fainter text is easier to read** in light and dark
- **Many smaller fixes.** To-do menus open upward near the bottom, the History list opens beside its link, the ⌘K search row keeps its height, menus line up with their buttons, focus rings aren't clipped, long errors wrap, terminal theme tab and tool rows fixed, and dragging the terminal no longer selects text


- **Close branch tabs.** The × on a branch tab hides it. Its steps are kept, and Reopen in the ⋯ menu brings it back. New work on it brings it back too
- **One way to branch.** The separate parallel button and its beside mode are gone. To watch two branches at once, ⌘ click a tab or right click it and pick Open beside

## 0.86.2

- **Hovering what you asked no longer moves it.** The branch, parallel, run again and copy buttons took space when they appeared, so the text rewrapped and jumped. They now sit in a small toolbar on the block's top edge, covering nothing

## 0.86.1

- **Main and branch tabs switch properly.** Clicking Main could land you back on the branch when the branch split off main's latest step. Now each tab opens its own line
- **Each tab shows only its own steps.** A branch starts where it split off, with a small line saying where it came from; Main shows only main's steps. What you send goes to the tab you're on, so main and the branch go their own ways
- **No banner.** The tabs are the switch; Back to main is gone

## 0.86.0

- **Always know if you're on a branch.** A thread with branches shows them as sub-tabs under its title: Main first, then each branch in its colour, with a spinner or a dot when one is working or needs you. Click one to switch. On a branch, a line says where it split off, with Back to main, and the conversation marks where the branch starts

## 0.85.1

- **To-do groups by priority first.** Urgent, High, Medium, Low, then No priority. Switch to Status any time
- **Clearer sections.** Each group has a small label and a thin line in its colour: red for Urgent, amber for High and In progress, green for Done
- **Changes move you to the top.** Give an item a new priority or status and it goes to the top of that group, lit up for a moment. In the Status view the most urgent items come first in each group
- **Cleaner header.** Just To-do; the project name and count are gone

## 0.85.0

- **A better to-do list.** Items now have a status (In progress, To do, Backlog, Done) and a priority (Urgent, High, Medium, Low). Group by status or by priority, fold any group, and add straight into one with its +. Drag to reorder, or drag into another group to change its status or priority. Keys on a focused row: 0 to 4 for priority, x for done, Alt+↑/↓ to move, Enter to edit. Your old items carry over as To do and Done

## 0.84.3

- **Changes shows only this thread's work.** It could list thousands of files: everything since the thread began, including commits pulled or made meanwhile, edits from other threads in the same folder, and the thread it was forked from. Now it shows only the files this thread's own steps changed (and its Team parts)

## 0.84.2

- **Changes is simpler.** No more Whole task and Last step switch. Changes shows every file the task changed, and that's it

## 0.84.1

- **Changes no longer freeze on big tasks.** The window drew every line of every file at once, so a task with a lockfile or build output (tens of thousands of lines) locked the page on "Loading…". Now closed files draw nothing, big files show 400 lines at a time with Show more, lockfiles, minified files and build output start closed and are marked generated, and only the first few small files open. The diff draws in the background, so Close and Esc always work. 30,000 changed lines now open in about a quarter of a second
- **Better loading.** A skeleton of what's coming instead of "Loading…", a note if a big project takes a while, and Try again if reading the changes fails

## 0.84.0

- **Changes open in a window.** Changes (or `]`) opens every changed file in a large window over a blurred workspace: the files on the left with their counts, the diffs on the right. Select any code to ask about it: the answer appears beside it and never joins the thread, and the question carries the file name. Or start a branch from it, or quote it in your reply. Line comments, Edited chips and the pull request panel work there too

## 0.83.0

- **Team mode per tab.** The box where you start a task has a Team / Solo switch: Team for a feature, Solo for a quick fix. It starts at the project's default and goes back to it after each task, so a small fix never turns into a team by accident. Each tab's header shows a Team chip when it's on and a quiet icon when it's not; click it to switch that tab. Turn a solo tab to Team and your next message starts with a brief
- **Pick the reviewer per tab.** Sonnet (cheaper, the default) or the builder's own model (most thorough), from the tab's Team card. Big changes and the thorough reviewer get room for twice as many steps
- **Briefs really change nothing.** A brief step could still edit files through the shell. Now edits, shell writes and redirects to files are refused until you approve, in every permission mode, and a brief in a tab that was solo until then gets the full brief instructions
- The status line's Team button is gone: the switch lives in the new task box and on each tab. Project settings now set the default for new tabs

## 0.82.0

- **Team mode costs much less.** The adversary now reviews on Sonnet instead of the builder's model. When Forkspace's own checks fail, the work goes straight back to the builder without a review, since there's nothing to review yet. Parts built at once get their checks run but no review of their own; the whole task gets one review after the join, and a clean join needs no extra agent step. The same two-part task went from about $6.40 to $2.51 with every check still proven. Set FORKSPACE_ADVERSARY_MODEL to use another model
- **See what a task costs.** The team card shows the running cost of the task: every step, review and part

## 0.81.0

- **A calmer pane header.** Just the task, its folder and branch on the left, Keep and the ⋯ menu on the right. Challenge and Learn this thread moved to the top of ⋯, saved responses show as a small bookmark with a count, and the branch chip no longer shouts in colour
- **Team mode where you can see it.** The status line shows Team on or off for the project you're in. Click it for what Team mode does, a switch, and what it applies to: every new task in that project, in any tab, while tasks already started keep the way they began. Team tasks also carry a small Team tag in their header that opens the same card

## 0.80.0

- **Team mode learns rules.** When a pull request reviewer or the adversary catches something the builder had to fix, Forkspace asks whether it teaches anything beyond that one change. If it does, it proposes a rule with what taught it, and you keep it or drop it in project settings. Kept rules go to every brief, build and adversary, and an adversary that catches a change breaking one says which. Rules lapse after 90 days unless they catch something or you renew them, so the list stays short. Add your own too
- **Weekly notes sweep.** Once a week, Team mode projects get a read-only check of CLAUDE.md, the README, docs and plans against the code, rules included. What's gone stale shows in project settings, with Fix these notes to start a task for it. Sweep now runs it any time
- **Pull requests fix themselves.** When a finished Team mode task's pull request gets a failing check or a new review comment, the team sends it back to the builder with the failing job's log, checks the fix again and tells you to push. Up to 3 times, then it asks you. Turn it off in project settings. Any thread's pull request panel also has Fix these
- **Separate parts build at once.** When a brief splits into 2 or 3 parts that change different files, the card offers Build parts at once. Each part is built in its own copy and checked on its own, then Forkspace joins them and checks the whole brief together

## 0.79.0

- **Team mode.** Turn it on in a project's settings or a pane's ⋯ menu. Each new task then starts with a brief: the goal, the approach, numbered checks that prove it's done, what it leaves alone, and any plans or notes that disagree with the code. You approve it once, or reply with changes. Then it builds, Forkspace runs your project's checks itself, and a fresh adversary that never saw the build tries every check in the brief and reviews the diff. Real problems go back as the next step, up to 3 rounds; anything outside the brief, minor or only a guess is set aside. The team card shows every round, each check with its proof, and stops to ask you when it can't settle. Set which checks run in project settings, or leave it empty and Forkspace finds them

## 0.78.3

- **Side questions have the full message box.** Attach images and files (the clip, paste or drop), dictate with the mic, and write several lines (Shift+Enter), in the first question and in follow-ups. Claude sees what you attached, and still has it for later follow-ups in the same side conversation. Sending it as a branch takes the files along too

## 0.78.2

- **Your questions stand out in side questions.** Each question you ask is now a card marked "You asked", tinted in your theme's accent color, so it's easy to spot between long answers. While you scroll through an answer, its question stays pinned at the top

## 0.78.1

- **Side answers stay in view.** After you ask a follow-up, the side question now follows the answer to the end as it's written, like the chat does. Scroll up to reread and it leaves you there

## 0.78.0

- **Learn a thread in depth.** A Learn button on each thread (also in its ⋯ menu) writes a walkthrough when you ask for it: the code on the left with the lines highlighted, and on the right each step in the order the code runs, first in plain words and then the technical detail, with the data at that point. Around it: the big picture (where it sits in the whole app, one example followed start to end, the logic behind every rule, edge cases and failures), the tables it touches with their fields, every file and its role, a glossary, and answers to the questions people are likely to ask you. Step through with ← and →. It's saved, listed in the Learn panel, and stays after the thread is deleted
- **Ask about any part of a thread.** Select text in a thread's chat and choose Ask: a side question, answered in a popup right there, in plain words then the technical detail. It never joins the thread. Or choose Branch to send it as a real step on a new branch from that point. The text you asked about stays highlighted with a small mark; click the mark for the whole side conversation, ask follow-ups that remember the earlier questions, or turn it into a branch

## 0.77.2

- **Website: clearer theme button.** The rainbow dot in the header looked like a loader. It is now a labelled Theme button with the current colour

## 0.77.1

- **Terminal looks like a terminal.** Real CRT scanlines and glow, one phosphor green for everything (icons and project pictures too), inverse video for what's selected, numbered tabs like tmux windows, a solid tmux status bar, [ ] [*] [!] for each agent's state, a $ before what you typed, [ bracketed ] buttons, a ❯ prompt and a blinking block cursor

## 0.77.0

- **Five new themes.** Midnight (deep blue, cyan), Neon (synthwave pink and cyan), Dune (warm dark, amber), Paper (cream paper, red ink) and Glacier (cool blue and ice). Pick one in Settings → Look and sound, where every theme shows a small preview, or type "theme" in ⌘K. The ✦ button in the status bar steps through them. Switching fades from one look to the next
- **A new website.** Live agents you can answer with Y, a branch that draws itself as you scroll, and every theme to try on the page itself

## 0.76.1

- **A new website.** The project site is redesigned around the Mac app, with fresh screenshots and a light theme. Nothing in the app changed

## 0.76.0

- **Forkspace is local only.** It only opens on the Mac it runs on: phone access, pairing, Tailscale, browser notifications and the install-from-browser app are gone. The Mac app does the chime and notifications. A narrow window keeps the desktop layout, with the side panel under the agent
- **Closing a working agent asks first.** The × on a tab or in the sidebar asks before closing an agent that's still working or waiting on you. Keep it open is the default, so a stray click or Enter changes nothing

## 0.75.0

- **A Mac app.** Settings → General → Mac app → Install puts Forkspace in your Applications folder with its own window and Dock icon. It chimes and shows a Mac notification when an agent finishes or needs you, even with its window closed or behind other apps. Click a notification to open that task. Built on your Mac, so nothing to download and macOS doesn't block it. Allow notifications the first time it asks
- **The chime plays on every finish.** It now chimes even for the task you're watching. The Ready pop-up still stays out of your way there

## 0.74.0

- **A to-do list at the bottom right.** Your own to-dos and notes for each project, under Changes and Learn. Enter adds one, tick it when done, click it to change it. The same list on every window and your phone; agents never see it. To-do in the top bar shows or hides it
- **Notifications open Forkspace.** A dev server started from a Forkspace terminal or agent could take Forkspace's port, so a notification opened "Cannot GET" instead. Forkspace no longer hands its port down, and keeps localhost for itself
- **The chime plays when you've looked away.** The agent you had open never chimed while its window was focused. Now it stays quiet only if you used the window in the last 15 seconds

## 0.73.0

- **Tabs match the sidebar.** The tabs at the top are the project's agents that aren't done, the same list as the sidebar. A finished task, opened from History or just marked done, shows as a tab only while you're on it
- Close finished tabs is gone, since finished tabs no longer pile up

## 0.72.0

- **Ran means this one ran.** A Run button only shows Ran for runs since its own step started, so when an agent asks for the same command again later, it reads Run
- **Failed shows in red.** Run buttons read the command's real exit code from the terminal, so a failing command shows Failed with its exit code instead of Ran
- Ran waits until the command has actually finished

## 0.71.0

- **The Update button stays readable.** While it works, its text and spinner keep the button's colours instead of fading to gray, and it shows each step
- **Updates never fail silently.** A failure shows under the button, a stall says so with a way out, and every step goes to `~/.forkspace/server.log`
- Install and build output can no longer make an update hang

## 0.70.0

- **Every command is its own block in the terminal.** A line separates each command, and a bar beside it pulses while it runs, turns green when it works, and red with its exit code when it fails. Works with zsh and bash, after your own startup files; FORKSPACE_SHELL_INTEGRATION=0 turns it off
- **Better terminal colours.** A full palette tuned for dark and light, and faint text stays readable in light mode

## 0.69.0

- **Buttons don't act for you.** Challenge and Ask a sub-agent write their instruction into the message box of the agent you clicked. Say what to focus on, change anything, then send it yourself
- **Agent status is the agent's own.** Pull request comments and checks no longer make an agent show as needing you, failed or checking
- The one-click Fix PR buttons are gone

## 0.68.0

- **Linear, GitHub and your other connections work from the first message.** Agents wait for claude.ai connectors and MCP servers to connect before they start, and read GitHub (pull request comments included) with gh. Settings → Connections shows what agents can use and how to add what's missing
- **Reply on pull requests, with your OK.** An agent can post a PR comment or review reply after you approve it, every time. Pushing, merging and other GitHub changes stay refused
- **Run never blocks.** If the task's terminal is busy (a dev server, a watcher), Run opens another terminal beside it, numbered 1, 2
- The terminal's + sits centred on hover
- A new website and README

## 0.67.0

- **Work in parallel without losing your place.** Work on this in parallel (in a pane's ⋯ menu, or the split icon on a step) starts a new branch in a pane beside. Your pane holds at the step you're reading, scroll and all, until you click follow latest
- **Fix PR comments in parallel.** When a branch's pull request has comments or failing checks, one click sends them to the agent in a pane beside
- **Reading is never interrupted.** If you've scrolled up, new output doesn't pull you down; Latest takes you there
- The message box text lines up with its buttons

## 0.66.0

- **Notes show tables and code properly.** Saved responses, and any note with tables, code, numbered lists or links, get full formatting. Previews on the cards are clean
- **Notes and agents link both ways.** A saved note shows the agent it came from, with a way back to that exact step, and Mark reviewed. Each agent shows how many responses you saved from it; Saved on a message opens that note. Filter Notes to saved responses, grouped by agent
- **Go to a sub-agent while it works.** Clicking a sub-agent (like the adversary) in the sidebar opens its agent, scrolls to it, opens and highlights it, and stays there
- **Sub-agents look alive.** Running ones show a ticking clock and tool count in the sidebar

## 0.65.0

- **Save a response to review later.** Hover anything an agent says and click Save. It waits in Notes under To review, with a link back to where it came from, until you mark it Reviewed. The sidebar shows how many are waiting
- **Sub-agents you can trust.** Sub-agents that run in the background now show as working until they really finish, with a live note of what they're doing and their real report. They stay listed under their agent in the sidebar until the agent is done
- **Make your own sub-agents.** Per project, from Sub-agents… in a project's or pane's menu: a name, when to use it, what it should do, and whether it may change files. Ask one from a pane's menu
- **An agent counts as working until it truly ends**, and "Worked for" shows the whole run
- **Arrange your tabs.** Drag them, pin them (they shrink to an icon at the left and stay open), or use Move left and Move right
- **Every action, visible.** Hover an agent or project in the sidebar for a ⋯ menu
- **Clear mapping.** The agent you're on is highlighted in the sidebar and scrolled into view when you switch tabs; a working agent keeps its spinner while you hover it
- **Keyboard.** Enter jumps to the newest output, Esc stops a working agent, up arrow brings back your last message, Y / A / N answer permissions, ⌘⇧[ and ⌘⇧] switch tabs. Opening an agent puts the cursor in its box

## 0.64.0

- **Easier to scan.** In an agent's pane, each kind of thing has its own size and background: what you asked stands out most, what the agent said is the main text, its tool runs are grouped in a quieter block with a thin green rule, and results, diffs and timings are smaller. A little smaller overall, so more fits
- **Full width again.** The conversation and message box use the whole pane, and the agent keeps its bordered card
- **Closing from the sidebar closes the tab too.** Mark done or Discard removes the agent from the sidebar, its tab and its pane together. Hover an agent for a one-click ×
- **Clicking an agent in another project opens that agent**, not the one you last replied to there
- Agents show Claude Code's own mark
- The empty page and the message box are back to how they were

## 0.63.0

- **Roomier and calmer.** One agent fills the page with a centered reading column. The agent's words read as prose; commands, files and diffs stay terminal-style. A proper message box, more space in the sidebar and tabs, and a calmer empty page
- **Split view stays readable.** Narrow panes fold their buttons to icons so titles keep their room
- **No spinner after an agent finishes.** GitHub checks still running on its pull request show as a quiet Checks pill instead, and a step counts as done the moment its answer arrives
- **Titles use your own words.** Pasted tags and markers no longer become a thread's name, and pasted text folds into a small block you can open
- Branch from here puts your cursor in the box again when one agent is on screen

## 0.62.0

- **A new look.** Your projects and every agent sit in a sidebar on the left, grouped by project and sorted by what needs you. Flat tabs on top, a thin status line below, new fonts
- **Agents read like a terminal.** What you asked on a shaded line, then each thing the agent did with its result under it, edits as red and green lines, and how long it worked
- **Side by side.** Split shows another agent next to this one, up to three. ⌘-click an agent in the sidebar to open it beside
- **See what needs you at a glance.** Every agent shows Needs you, Failed, Ready, Working or Idle, in the sidebar, the tabs and the status line
- **Sounds.** A chime when an agent is ready and another when it needs you, only for agents you aren't looking at. Pick them in Settings → Look and sound
- **Sub-agents you can watch.** When an agent hands work to a sub-agent, it shows inside the pane as its own small terminal, live, and under its agent in the sidebar
- **Challenge.** An adversary sub-agent tries to break what an agent just did and reports what it found. Or turn on Challenge every change for a project
- **Learn.** A teacher for each project reads your code and explains it in plain words: how it works, why it matters to the business, how it connects. A lesson after each step, and you can ask it anything. It replaces Concepts and thread notes
- **Better agents.** Every agent now reports back in plain language and checks its work before saying it's done
- **Make it yours.** Accent colour, font, size and spacing in Settings, or ask an agent to restyle Forkspace. It edits ~/.forkspace/custom.css and the change shows at once
- Real icons: Claude's mark on agents, each project's own icon, and a picture for each tool
- Tab text no longer jumps when you switch tabs

## 0.61.0

- **Cleaner tags on tabs.** The colour band follows the tab's own shape, with a light wash of the tag's colour, and splits into one colour per tag. Titles get their full width back; tag names show on hover and in the header
- **Header tags no longer slide under the status**
- **The open tab curves the same on both sides** and joins the page below it
- Tabs fade out cleanly behind the "needs you" buttons at the edges

## 0.60.0

- **Calmer while it works.** The "Working on…" bar is gone, so the page stops jumping. Stop is its own button in the header
- **Stays with the newest text.** While a step works, the page follows the bottom. Scroll up and it stays put; Latest brings you back

## 0.59.0

- **Steps show what Claude sent, as sent.** No more summary cards on top. Its messages and thinking appear in order, the tools it used stay as one quiet line between them, and its plan shows where it wrote it

## 0.58.0

- **A sticky note on every task.** Add a note at the top of the step list, or press N. It stays in view, saves as you type, and shows when you hover the tab. The agent never sees it

## 0.57.0

- **Tags you can see.** A tab shows its tag's name as a coloured pill and a band of that colour across its top. Header chips are filled with their colour
- **Run remembers.** A Run button shows Running, then a green Ran that stays, with a short note when it finishes. Running it again takes a second click, so you don't repeat it by accident

## 0.56.0

- **Steps read as a story.** Each step opens on where it landed (or what it's doing now), then its plan and how it thought its way there. The tools it used shrink to one quiet line you can open
- **Comment on changes.** In Changes, hover a line and click + to leave a note, or comment on a whole file. Send N to agent puts them all in the message box as one review with file and line
- **Accurate PR checks.** Only the latest run of each check counts, and GitHub's own all green wins. If gh isn't signed in it says so, old results show when they were last read, and opening the panel checks again

## 0.55.0

- **Quick tags.** Make your own tags (security, infra…) and put them on tasks. Right-click a tab and choose Tags…, or press T while reading a task. Each tag has a colour; click its dot to change it
- **Simpler tabs.** One line: status, the start of what you asked, and tag dots. A name you give with Rename still wins
- **Short summary on the left.** The step tree starts with the task in a few words; the page title keeps your question

## 0.54.0

- **Run opens the terminal at the bottom.** The command runs in the task's own tab, named after the task, so you see the output right away
- **Simpler terminal bar.** Just the tabs, a new terminal, Fresh, fill the window and hide. The script buttons and split are gone

## 0.53.0

- **Run commands right in the step.** Every command it ran, and every shell block in its answer, has a Run button. It runs in one shell per task that starts in the task's folder, so a `cd` carries to the next command. The output shows right below
- **Fresh** starts a new shell back in the task's folder. **Stop** sends Ctrl+C while something runs

## 0.52.0

- **Start the tree here.** Right-click a step on the left to hide every step above it. The tree moves up, numbering starts from that step, and the step list follows. Nothing is deleted, and Keep still includes those changes; "Show" at the top of the tree brings them back
- Right-click a step to copy what you asked or what it said

## 0.51.0

- **No more box above the reply.** Keep is a small green button in the header once a task finishes; its menu has the other ways to keep it, Done and Discard. Hover it to see which checks passed
- A task with nothing to keep shows **Finish** there instead, and a finished one shows **Reopen**
- The line above the reply box now only appears while it's working (with Stop) or needs you (with Show me)

## 0.50.0

- **Right-click a tab** for Rename (right in the tab), Copy title, Mark done or Reopen, Discard, Close tab, and Close finished tabs
- Middle-click closes a finished tab, like a browser

## 0.49.0

- **The thread notes bar is gone from the top of the page.** The notes are one small icon in the header instead, with a dot when new steps aren't in them yet; click it to open them (they catch up on their own)

## 0.48.0

- **A calmer header.** The bar of step segments is gone. One small button shows which step you're on ("15/24"); click it for a list of every step, opening at the one you're on, and jump to any of them
- Long menus scroll instead of running off the screen

## 0.47.0

- **See where you are in a long thread.** A bar across the top has one segment per step, coloured by how it went (done, failed, needs you, working). Click any segment to go there; the count shows which step you're on
- **A clearer step header.** The step number sits in a badge in its branch's colour, with the title beside it and its status, time and changes spaced out underneath
- Next slides in from the right and Previous from the left, so moving between steps feels like turning pages
- **One set of status icons everywhere**, like Linear's: a ring when ready, a turning half circle while working, amber when it needs you, red when it failed, a filled check once kept
- **A merge box above the reply**, like a pull request's: whether its checks passed (the tests, lint and builds it ran), and a green **Keep** with a menu for the other ways to keep: leave it uncommitted or open a pull request

## 0.46.0

- **One step at a time.** Picking a step on the left swaps the page to it, from the top, instead of scrolling through everything before it. Previous and Next at the bottom, or `J` `K`
- **Easier to read.** What it said comes first; what you asked is a quiet quote above it; the commands it ran are one line each with ✓ or ✕ (click for the output, failures open on their own); edited files and actions follow
- On the latest step, a new step opens by itself as it starts
- Taller tabs with room around the text, and hovering a tab shows it in its own shape

## 0.45.0

- **Tabs look like tabs.** The open one joins the page below it; the others sit on the bar with thin dividers
- **History** holds every finished task: kept, done and discarded. Click as many as you like and each opens as its own tab, staying until you close it
- **Discard never deletes.** It moves the task to History, code and all. Reopen it from there, or delete it for good
- Closing the tab you're on opens the one next to it

## 0.44.0

- **Tasks, with a tab each.** Every thread gets a tab along the top with its title and where it stands: Needs you, Working, Failed or Ready to review. Tabs keep their place; `←` `→` move between them
- **Beacons for hidden tabs.** With more tabs than fit, one that needs you or just finished lights a beacon at that edge. Click it to bring the tab into view
- **The steps, one line each, on the left.** Branches are lettered side lanes leaving from the step they grew from
- **Each step explained in the middle:** what you asked, what it said, the commands it ran with their output and whether they worked, and the files it edited (click one for its diff). Branch from here, Redo this step and Copy on every step
- **One thing to do next**, above the reply box: answer what it's asking, stop it, or Keep, Done or Discard
- **Keep is the only way anything gets committed.** Commit it as you with your message, leave the changes in your folder, or have the agent open a pull request
- Done tasks close their tab and wait in the **Done** list. Canvas, Code and Map moved to icons on the right of the tabs

## 0.43.0

- **A clearer thread map.** Each stop shows what happened, what it changed (+/−) and how long it took, or that it's still working or needs you
- Each branch says what it's for right in its own lane, with nothing cut off
- Branches drop down from the step they leave, so it's easy to see where each one started
- **Fold the map** into a one-line trail of the steps when you want more room to read; it remembers

## 0.42.0

- **The thread map says what happened.** Every step on the map is labelled in a few words ("Handle negatives", "Add result cache") and every branch says what it's for. A small model writes them once per step
- **Threads read like a document.** All the steps of the path you're on, top to bottom: what you asked, the answer, how it got there, where branches leave. Scroll and the map follows; click a stop on the map and the page goes there
- **Branch from here** on any step, with a clear note above the box until you send or cancel
- **A calmer thread list.** One line per thread says what it's doing, what it needs, or the path it took. A spinner for working, an amber dot when it needs you, a tick when done
- The map fits the space it has, so the whole thread shows at once

## 0.41.0

- **Threads is now three panes.** Every thread stays listed on the left, so you never lose your place. The open thread reads in the middle, with what its step changed on the right
- **A map of each thread's branches** sits on top of it. Click any dot or branch name to jump there
- **Steps read like a document.** The one you pick is open, the rest are one line each. Branches that leave a step show as chips under it
- **Keys for everything:** `↑` `↓` threads, `J` `K` steps, `]` shows or hides the changes, `1` to `4` switch views. Filter threads by name
- Thread tabs and the stacks page are gone; the list on the left replaces both

## 0.40.0

- **A new layout, like a browser.** Tabs along the top: Threads, Canvas, Code and Map, then every thread you open. The left sidebar is gone; boards, Work, Notes, Concepts, running agents, Terminal and Settings live in a slim status bar at the bottom
- **Threads are stacks of cards.** The Threads tab shows each thread as a stack: what it's doing, its steps and branches, what changed. Grouped by needs you, working, open and done. No more scrolling one long thread
- **Open a thread and it gets its own tab.** Steps sit on the left as short cards, branches above them. The step you pick reads on the right, with the reply box under it. Clicking a card on the canvas opens it here too
- **A terminal that's part of the layout.** It sits under the page instead of floating over it. Your project's scripts are one tap away, two terminals fit side by side, and one can fill the window. Inside a thread, open a shell in that thread's own copy in one click
- **Forkspace no longer commits.** Each step used to be committed to its branch with a written message. Now it saves a hidden snapshot instead: the changes still show, nothing lands on any branch, and committing is yours. Branching from a step carries its work over uncommitted

## 0.39.0

- **Much more accurate dictation.** Words still appear as you speak. When you stop, Whisper on your Mac listens to the recording again, primed with your project's file names, and its text replaces the live one. Then the usual quick pass fixes names and drops filler. Nothing leaves your Mac
- Needs `whisper-cpp` and `ffmpeg` (`brew install whisper-cpp ffmpeg`). The first time you press the mic, Forkspace fetches the speech model (about 550 MB, once). Until then, or without Whisper, dictation works as before
- **Settings → General → Dictation** shows whether it's ready, the download progress, or the command to install it

## 0.38.1

- **New thread starts a new thread again.** With a card open, New thread (sidebar +, right-click on the canvas, or the command palette) used to drop you into that card's reply box, so your message became a branch. It now closes the details panel and puts you in the main box

## 0.38.0

- **A calmer look, all over.** Neutral graphite (or warm paper in light mode) with one accent colour. The sidebar, top bar and details panel are flat and edge to edge, separated by thin lines instead of floating boxes
- **Quieter cards.** One thin border, a soft ring on the card you're on, no branch codes. Click anywhere on a card to open it; the Details button is gone
- **Thread names read as headings** over the first card, large enough to read when you zoom out
- **A plain message box.** The moving colour glow is gone
- The view switch, toolbar and buttons lost their extra boxes and gradients

## 0.37.0

- **Ask about anything you select.** Select part of a card's details and click **Ask** (or press A). Pick "What is this?", "Explain simply", "What does it mean for users?" or type your own question. The answer streams in right under the selection. It knows the whole conversation and can read the code, but it never changes anything and never joins the thread. Ask a follow-up, or turn it into a real branch with one click. Past questions stay under the answer
- **Branch from any card.** The latest card in a thread now has a Branch button beside Reply, and the message box has a **Continue / Branch** switch. Press **B** to branch from the open card
- **Branches fan out like a tree.** A new branch lands right beside the card it came from: the existing branch slides a little left, the new one goes right. Other threads only move when they're actually in the way
- **Move between steps** with the arrows in the details panel, or **J** and **K**
- **Calmer canvas.** One quiet toolbar at the bottom left replaces the floating buttons and zoom controls. The overview map is off unless you turn it on. Edge labels are gone. With a card open, only its message box shows
- **Away mode is gone.** "Start at login" moved to Settings → General
- Update notes in Settings show **bold** and `code` properly instead of raw asterisks and backticks

## 0.36.0

- **Threads in the sidebar.** Every thread on the board with its branches nested under it, each with where it stands and its pull request. Click one to go straight to its latest card
- **Work page.** Every branch on every board, grouped by stage: needs you, failed, checks failing, has comments, working, ready to merge, ready for review, idle. The count beside Work is what needs you
- **Pull requests tracked.** When an agent opens or views a PR, or a worktree's branch has an open one, it's linked to that branch (or paste a link in the details panel). Forkspace reads it every 2 minutes with your `gh` login: failing checks, bug reports from review bots, comments from people, merge conflicts. With nothing open it says **Ready to merge**. **Fix these** sends everything open to the agent as the next step
- **Agent questions can always be answered.** The question now sits above the reply box in the details panel (it used to show nowhere when the card was zoomed out). Picks survive zooming and switching views, there's an **Other** box for your own answer, options with commas work, and it says how many questions are left
- **Smoother canvas.** Cards no longer redraw on every word an agent streams, and the frosted glass and moving lights pause while you pan or zoom

## 0.35.0

- Thread notes (and Concepts) are laid out status first: **Now** and **Next** at the top in their own block, then a **Work** table of every piece of work with its state (done, in progress, planned, open, dropped, failed as coloured chips), then What changed, How it works as short bullets, Decided ("choice: why") and Open
- Empty sections are left out instead of saying "Nothing", and notes no longer talk about themselves
- Concepts cards show where each thread stands instead of its opening paragraph
- Existing notes switch to the new layout the next time they update, or right away with Rewrite

## 0.34.0

- Removed the lists of options Claude offered: the chip on cards, the "3/4" line above prompts, the list in the details panel and under answers in the chat. Answers aren't read for options any more, so no extra model calls after each step

## 0.33.0

- Work Claude lists, kept track of. When an answer lays out tickets, issues, problems found, next steps or approaches, the card keeps the list. Yes or no offers like "Want me to add tests?" no longer count
- Each step you take from that card is matched to the item it works on, even in your own words ("ok take CALC-3"). It shows above the step's prompt as "3/4 CALC-3: …", on the canvas, in the details panel and in the chat
- No more panel hanging off the card's side. The card gets a small "4 listed · 1 picked" chip in its footer; it opens the list in the details panel, where each item shows whether it was picked and links to that step
- Recent answers are read again the new way after updating

## 0.32.3

- Tapping a card when zoomed far out no longer zooms the canvas in. It opens the card's details and slides it into view at the zoom you're at.
- With the details panel open, the terminal fits the space beside it instead of hiding behind it, and goes back to full width when the panel closes.

## 0.32.2

- Fix: the terminal failed to open after an update ("posix_spawnp failed"). Each update's install strips the run permission from node-pty's helper, so it's now checked before every new terminal, not once per start. Shell start errors now say what failed.

## 0.32.1

- Settings and Away at the bottom of the sidebar sit centred in their buttons

## 0.32.0

- Options Claude offered stay with the card: when an answer ends with choices ("1. Cache it 2. … Which one?", "Want me to add tests?"), they show as "3 options" on the card's left edge, open on the latest card. Use puts that choice in the message box aimed at that card, ready to send or edit. One you went with gets a tick. Also in the details panel and under the answer in the chat. A small model reads only answers that look like they offer choices; recent steps are read once after updating
- Thread notes are one note for the whole thread now, every branch included (with a Branches section when it split), instead of a separate note per branch that left the top note stale
- Stopped and failed steps count too, so the note no longer skips them
- The note says when it's behind ("2 new steps not in the notes yet") with a Sync button on the bar, the tab and the note itself. Opening a note that's behind syncs it on its own. Rewrite starts it over from every step

## 0.31.1

- Comments beside a card are wider (340px) with a taller box to type in, so longer thoughts fit without wrapping every few words

## 0.31.0

- Tidier sidebar: the header is just the logo, name, connection dot and one collapse button (⌘\ still hides it fully). The Agents section only shows while something is running
- Light, dark and terminal now sit together as a small switch at the bottom of the sidebar, next to Settings and Away. The terminal panel button in the top bar is no longer confused with terminal mode
- Away uses a phone icon, so the moon only ever means dark mode
- Concepts gets a plain bookmark icon, and the purple dot next to the board name (thread notes on) is gone from the top bar; it's still in the board menu

## 0.30.0

- Terminal mode: the whole app as a shell. Everything in monospace, phosphor green on black, square corners, no blur or glow, buttons in [ brackets ], faint scanlines, working cards blink, comments in amber. The terminal panel and code view follow it too
- Turn it on with the >_ button next to the logo, ⌥⌘T, or Settings → Appearance → Terminal. Turning it off goes back to the theme you had before

## 0.29.0

- Safety pauses explain themselves: under the command, what it would actually do and what could go wrong, in plain words (written in a few seconds by a small model)
- New choices on a safety pause: Allow once, Run it myself (types the command into a terminal in the card's folder for you to check and run; the agent carries on without it), or Skip, keep going (the agent skips just that command, finishes the rest, and lists what it skipped at the end). Saying no no longer stops the work
- Ordinary permission prompts get Skip, keep going too
- Smoother panning when zoomed out: the tags on working and ready cards no longer trail behind or re-blur every frame, the canvas no longer restyles every card on each move, and the dot grid hides when zoomed far out
- File edits under "How it got there" show as a red and green diff (− removed, + added, unchanged lines folded) instead of raw JSON, and each edit line shows its +/− counts

## 0.28.0

- Comments panel: the speech-bubble button on the canvas (with a count) lists every comment on the board, grouped by thread and step. Click a step to jump to its card
- Tick a comment off when it's dealt with. Done ones leave the card and sit under Done in the panel, where you can untick them
- Send one comment, or a thread's open comments all at once, to your next prompt from the panel
- The details panel shows a step's comments under what you asked, with when you wrote them
- Zoomed far out, cards with comments show a yellow count instead of hiding them

## 0.27.0

- Thread notes: every thread gets one note at its top, kept up to date by Claude after each step. It says what the thread is for, every change made (with links to the code), how it works step by step with each if/else spelled out, what was decided, and what's still open. Click any `file:line` in it to open that spot in the Code view
- Find a thread's notes on the tab above its first card, at the top of the details panel and the chat, or from the card's menu. Rewrite them from scratch any time
- Concepts is now your threads, explained: when you delete a thread its note moves there (or keep one there any time; it stays in sync while the thread lives). Search across everything you've built
- The old tech concepts (and Practice) are gone, cleared once on every device when it updates. "Learn concepts" in board settings is now "Thread notes"
- Forgot something while an agent is working? Send it anyway: it waits on the card ("1 queued") and runs as the next step in the same thread as soon as the agent finishes, even with the page closed. Several become one step, in order. Drop any of them with × above the message box. If the agent was stopped or failed, they stay put until you press Send now
- Choose a board's effort (how hard the model thinks) right under the model: Default, Low, Medium, High, Extra high or Max. Only the levels the chosen model takes are offered, each explained in a line
- Pick a board's model at the top of Board settings: the newest Opus, Sonnet, Haiku, Fable and Mythos, with older versions folded under "More versions". The list comes from your Claude account, so new models show up on their own
- Terminal tabs say where they are: your project's folder name, or the thread a card's own copy belongs to, plus what's running in it right now (yarn, node…) instead of "zsh 4 8Hq-coBd"
- New terminals (+) always open in your project's main folder. To work in a card's own copy, use "Terminal here" on the card's menu or in its details. Clicking a card no longer opens terminals by itself; it just shows that card's terminal if it has one
- In the details panel, keep scrolling past the top to move to the step above in the thread (past the bottom: the step after). A pill fills as you push so it never happens by accident; the panel slides and the canvas follows
- Safety rules for every agent, on every board, in every approval mode: agents never push (they give you the commands instead), never commit on their own, and stop to ask before using AWS or other clouds, databases that aren't on this machine, or credential files. The card says which rule paused it, and these can't be "always allowed"
- Fixed: "What changed" counted everyone else's work when an agent switched to newer code mid-step (for example `git checkout -b … origin/main`), showing hundreds of files instead of the handful it changed. Steps already saved this way are corrected on the next start
- Ready for review: when a card finishes while you're looking elsewhere, it says "Ready for review" (or "Failed, take a look"), on the card and on a tag at the edge of the view pointing to it. It clears once you click the card, open it, or start the next step from it
- Notes off screen get small, faint pointers at the edge of the view. They darken on hover; click one to fly to the note
- Tags at the edge of the view now always stay fully visible, instead of being cut off on the right next to the details panel
- Concepts page tidy-up: topic counts sit next to their name; file paths keep their real case; code in an idea no longer breaks words in half or hides under the copy button; names read "PR", "HMAC" and "Git" properly; on phones the search box isn't cut off, short cards aren't padded tall, and Practice doesn't show keyboard hints

## 0.26.0

- Save a flow: keep any walkthrough under a name ("Checkout"). Saved flows sit at the top of the map and in the side list, and never get pushed out by newer questions
- When the code changes after a flow was worked out, it says so; Refresh works it out again and keeps the name
- Check it for real: one click starts an agent that writes tests sending the walkthrough's example through the real code, one test per decision where it can. It works in its own copy of the code, never touches live databases, payments or email, and only changes tests
- The result shows on the walkthrough: a one-line verdict, a table of what matched, and anything the walkthrough got wrong or any bug it found. Open the thread to see the work

## 0.25.0

- Walkthroughs are easier to follow: each step has a short headline, and only the step you're on is open. The rest stay as one line each
- Every decision is spelled out: each if/else, limit, error, retry and special case gets its own "If … then …" box, coloured by what happens (stops, goes another way, skips, tries again), followed by what happens otherwise
- The journey is split into a few parts (like Holding stock, Paying, Saving the order) on a bar at the top; click one to jump there
- "What changed" says it in words. The raw data is one click away and remembers if you like it open
- Plainer language throughout: what the person sees, not status codes. The code details sit at the bottom of each step
- Play gives longer steps more time to read

## 0.24.0

- Map walkthroughs: ask how something happens ("What happens at checkout?") and watch it play out. A sample of the real data starts the trip, then each step shows the function, file and line, what it does in plain words, and how the data looks now, with new and changed fields highlighted
- The map follows along: the card for each step lights up, the path so far glows, and the database tables a step reads or changes pulse in their own colour (read, add, change, remove)
- Play, pause, or step with the arrow keys. Click any step to jump there or open its file at that exact line
- Open up any card (the arrow, or double click) to see the files and functions inside, each with one line on what it does and what it calls. Click one to open it at its line
- Data models show their fields right on the card, like a table
- The map suggests the main flows of your app to walk through, and keeps your questions so walkthroughs are there next time

## 0.23.0

- Map: a new view that shows how your project fits together. Claude reads the code (read-only, with your Claude Code login) and draws lanes for screens, API routes, logic, data, jobs and setup, with a card for every page, route, service and model and lines for what uses what
- Click a card to see what it does, what it connects to, and open its file in the Code view
- Ask anything about the codebase in plain words ("Where is checkout handled?"). The answer names files and lines, and the parts it's about light up on the map, numbered in the order to read them
- Search the map by name, route or file; Redraw when the code has changed (it tells you)

## 0.22.0

- Concepts, rebuilt: ten plain topics that don't overlap (Problem solving, The language, Code structure, Screens, Servers & APIs, Data, Speed, Safety, Testing & debugging, Tools & shipping), each with a line saying what lives there. Older concepts move over on their own
- Each topic is a shelf of idea cards: the name, the idea in one line, and how well you know it
- Open an idea for the one-line gist, the explanation, the real code it came from, what it goes with and where you met it
- Practice: flashcards to actually remember. See the name, think, flip. What you know comes back in days, the rest sooner
- "Got it" stays on steps only; the Concepts page no longer shows it

## 0.21.0

- The details panel is one page that reads top to bottom, no tabs: You asked, Answer, What changed, Worth knowing, and How it got there (folded)
- Its header says where you are: the thread's name and which step this is
- What changed is a tidy file list with counts; click a file to see its changes. When nothing changed, it says so in one quiet line
- Comments stay beside the card on the canvas; the panel no longer repeats them. The extra Reply button is gone too: the box at the bottom says what sending will do ("Reply · continues this thread" or "Branch · starts a new path from here")
- Explain this step and Copy folder path are in the panel's ⋯ menu

## 0.20.0

- Shrink the sidebar to a slim rail of icons (the ‹ button next to its name): Concepts, Notes, boards, working agents, Away and Settings stay one click away
- A card you send now glides to the middle of what you can see (left of the details panel, above the message box), even from far away on the board. It used to stay where it landed
- While it works, the view follows the card as it grows, until you move the view yourself

## 0.19.0

- Changes show while a step is still working, and for steps that were stopped: the branch folder as it is right now, new files included, refreshing as the agent edits
- A step cut off by a restart or update gets its checkpoint when Forkspace starts again, so its changes are never lost from view
- Steps that change nothing no longer make empty commits, and say so plainly: "This step didn't change any files"
- Steps that run in your own project folder show their changes too, using a hidden snapshot (your branch and staging area are never touched)

## 0.18.1

- Attached images and files on a card line up with the rest of the card instead of touching its edge

## 0.18.0

- Working cards say what they're doing, live: "Editing math.ts", "Running npm test", "Needs your OK". It replaces the plain "Running" label
- A thin light circles a working card's edge (amber when it needs you), in place of the thick glow
- Zoomed far out, working cards wear a readable tag. Off screen, the tag waits at the edge of the view and points the way; click it to fly there
- Little lights travel down the line into a working card

## 0.17.0

- Working cards glow and pulse in their branch colour, and stay easy to spot at any zoom; they blink on the minimap too
- Select several cards: drag a box on empty canvas, or ⇧/⌘ click. Drag any of them to move them all
- ⌘Z undoes moving cards and notes (and tidy layout); ⇧⌘Z redoes. ⌘A selects everything, ⇧1 fits the board
- Walk a thread with the arrow keys: ↑ the step before, ↓ the next one, ← → other branches. Enter opens details
- The path from a thread's start to the card you're on is drawn bold; the rest steps back
- Pan with two fingers, the scroll wheel, Space + drag or the middle mouse button; pinch or ⌘ scroll zooms
- The details panel follows a new thread as soon as you send it, and closes when you go to Concepts or Notes
- Smoother motion: pages and views ease in, cards lift while dragged, lines ease when the path changes

## 0.16.0

- The details panel has its own message box for the step it shows: type, dictate, paste or drop images and files, and send right from there
- Comments now sit beside the card, joined by a short line. Hover a card and click the + on its edge to add one
- "Add to prompt" on a comment goes to the box you can see: the panel's when it is open

## 0.15.0

- Comments on cards: your own quick notes on any step, as many as you like. Add one from the comment button on the card or by right-clicking it
- Each comment can go straight into your next prompt, be copied, edited (double-click) or deleted; "All to prompt" adds them as a list
- Comments also show in the details panel; they never go to the agent unless you put them in a prompt

## 0.14.1

- Terminal: clicking another card reuses the open terminal if nothing was run in it, instead of adding a new tab
- Dictation is more accurate: it keeps listening through pauses, phrases no longer run together or repeat, and when you stop, misheard words are fixed using your project's file names and recent prompts, with punctuation added and filler removed

## 0.14.0

- Attach images and files to a prompt: the paperclip in the message box, paste, or drag and drop
- Images go to Claude as images; other files (PDFs, logs, code, anything) are saved and Claude reads them
- What you attached shows on the card, in the details panel and in Chat; click an image to open it big

## 0.13.4

- Concepts are plainer and more direct: a comparison only when it really helps
- Fewer, better concepts: at most one per step, and only ideas worth knowing; small and routine things are skipped

## 0.13.3

- With the details panel open, the message box moves into the space left of it, so the mic and send buttons stay clickable

## 0.13.2

- Sending while dictating stops the microphone and sends what it heard; nothing comes back into the box afterwards

## 0.13.1

- Click anywhere on a card to open its details; the card glides to the middle of the space left of the panel
- Agent replies read properly: tables, headings, numbered and nested lists, task lists, quotes, links and code all render cleanly

## 0.13.0

- "Got it" on concepts: tick a concept and it clears from the step views. It stays in Concepts, marked as reviewed, and you can bring it back
- Dictate in the message box: the microphone button types what you say as you speak (Chrome and Safari)

## 0.12.1

- Scrolling and zooming work over notes and cards too: notes grow to fit their content, and scroll areas inside cards hand the wheel to the canvas when there's nothing left to scroll. Pinch or ⌘-scroll always zooms
- The details panel, the selected card and the terminal stay in sync: open details on a card and it becomes the selected one; select another card (or send a prompt) and the open panel follows

## 0.12.0

- Notes folder: move notes you want to keep for later (on-call steps, setup commands) off the canvas with the folder button. Find them under Notes in the sidebar, next to Concepts
- Open a note there to edit it on a big paper sheet, tick its checklist, recolour it, or put it back on the canvas
- New notes can start right in Notes. On phones, Notes sits next to Concepts in the Learn tab

## 0.11.2

- Floating panels: the sidebar, the step details and the terminal float as rounded panels instead of being stuck to the window edge
- Hide the sidebar for more room (⌘\ or the button next to the logo); a button at the top left brings it back
- The "Add this image?" card on notes has neatly stacked buttons and a close button in the corner

## 0.11.1

- Images in notes: paste or drop an image on a note and choose Add image, or Turn into text to type out what's written in it (lists and checkboxes included)
- Notes grow to fit what you add

## 0.11.0

- Screenshots on threads: set your app's address in board settings and Forkspace snaps it after each step that changes files. The newest becomes the thread's cover above its title, so you can see what each thread built
- Add your own: paste (⌘V) onto a selected step, drop an image on a card, or Add screenshot… in the card menu. Click any preview to see it big

## 0.10.1

- Sticky notes, reworked: they always sit above cards, new ones land in free space, and they look like paper
- Checklists in notes: write "- [ ] task" and tick it off, with a progress line; lists continue when you press Enter
- Headings, bullets and **bold** in notes; colours, a checklist button and delete on hover

## 0.10.0

- Every thread has a title, in a box between its circle and its first card. Imported threads keep their Claude Code title; new ones get a short title when the first step finishes. Click a title to rename it
- Importing Claude Code sessions no longer turns background task notices into steps

## 0.9.5

- The message box has a soft watercolour glow that drifts slowly, and brightens while you type

## 0.9.4

- A calmer top bar: the board name opens a menu with its folder, permissions, Learn on or off and settings; terminal and search are icons. Full access still shows, in red, when it's on

## 0.9.3

- Checkpoint commits are authored as you (your git name and email), so hosts like Vercel accept them
- Commit messages describe the work in conventional style ("fix(cart): …", "feat: …"), match your repo's recent commits, and include a ticket like ENG-1234 when one is in your prompt, the conversation or your branch name

## 0.9.2

- The terminal follows the card you click: it switches to that branch's terminal, or opens one in its folder
- Every code block has a copy button

## 0.9.1

- Concepts in even simpler words: an everyday comparison first, then what it means in your code
- Calmer while agents work: at most two concepts per step, a concept you're reading never folds away or moves, and new ones wait quietly with a New tag
- The floating concepts box in Code shows one at a time, with a "new" button when more arrive

## 0.9.0

- A terminal in the app: the Terminal button (or Ctrl+`) opens a real shell at the bottom, in the folder of the branch you're on. Tabs, resizable, keeps running when hidden
- Other devices can't use the terminal unless you allow it on the computer (Settings, Phone)

## 0.8.1

- A calmer step details panel: your prompt, what changed, one Reply button, and Summary, Steps and Changes. Branch, folder and terminal commands moved behind ⋯
- On phones the panel now fills the screen properly
- Esc closes a menu without closing what's behind it

## 0.8.0

- A friendlier concept map: each area of tech is an island with a one-line meaning, ideas are bubbles (bigger when you met them more), and lines show what works together
- Hover an idea for a one-sentence peek; click it to read it in full

## 0.7.3

- New versions show up in the sidebar by themselves: Forkspace checks every 15 minutes and tells every open screen right away, and checks again when you come back to it

## 0.7.2

- One circle per thread, above its first card: click it to complete the thread and fade it back
- Concepts opens on the map; the list is now a grid of cards with area filters, and both share a detail panel
- Updating no longer shows "disconnected": every screen says it's updating and comes back on its own

## 0.7.1

- Concepts is a full page now, opened from the top of the sidebar (Esc or a board takes you back)

## 0.7.0

- Mark a step complete: click the circle at the top of a finished card. It fills with a green tick and every card after it fades back
- Website: the big statement lights up as you scroll in dark mode too

## 0.6.0

- Concepts are never repeated: each idea has one name across all your boards, and the same idea seen again links to it
- Concept map: your concepts grouped by where they belong in tech, with the links between them and where you learned each one
- The library shows each concept once, with every step it came up in

## 0.5.1

- Explain this step (right-click a card) now shows it's working and opens the explanation when it's ready

## 0.5.0

- Away mode is now a full screen: a calm moving wallpaper, the time, what your agents are doing, and a welcome back summary
- Bringing your phone along is one step at a time, right on the away screen
- Opening Forkspace while away mode is on takes you straight to the away screen
- Settings is tidier: General, Phone, Away, Updates and Help

## 0.4.0

- Away mode: keeps your computer awake while you're gone (Mac, Windows, Linux), with phone setup step by step
- Phones reconnect by themselves after waking up, and get notifications reliably
- Safer imports: damaged or tampered files are refused, Full access never comes in from a file
- A bad message from any device can no longer stop Forkspace
- Deleting a board now cleans up its branch copies
- Updates work cleanly when Forkspace runs in the background
- A broken state file is kept for recovery instead of being replaced
- Many smaller fixes from a full security review

## 0.3.0

- Move to another Mac: export every board, conversation and code branch to one file, then import it anywhere (Settings)

## 0.2.2

- Help and feedback in Settings: report a bug, suggest an idea or ask a question on GitHub, with your version and device filled in
- A crash screen can report itself on GitHub

## 0.2.1

- Deleted the cards from a Claude Code session? It can be brought in again
- Website: clearer search listing, questions answered, better share image

## 0.2.0

- Right-click or long-press anything on the canvas for a menu: reply, branch, explain, copy, recolour, delete
- Boards get a menu too, with Start fresh and Delete board
- Click a card to glide it to the centre; boards open centred
- The coloured line on a card shows only while its agent works
- Updates now come as versions with notes, and never get stuck on local edits
- No more blank screens; Tidy up spacing fixed

## 0.1.0

- Canvas of agents: branch any step, and the code branches with it
- Chat, Canvas and Code views with live diffs and Follow agent
- Concepts explained in plain words while agents work
- Use it on your phone, install it as an app, keep it running in the background
- Bring in your Claude Code sessions
- One-click updates, light and dark themes
