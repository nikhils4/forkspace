# Forkspace for iPhone

A native SwiftUI app that runs the agents on your Mac from your phone. You can see every agent and what it's doing, reply, start new ones, stop them, and allow or deny what they ask.

Your Mac stays the only copy. The phone is a remote: it sends intents ("reply to this agent", "allow that command") and shows what the Mac reports back. Code and diffs show on the phone too, sealed end to end, unless you turn off **Show code on your phone**.

## How it fits together

```
 iPhone app  ──sealed──▶  relay  ◀──sealed──  Forkspace on your Mac
 (SwiftUI)                (relay/)             (server/remote.ts)
```

- **Nothing on the Mac is opened to the internet.** Forkspace dials out to the relay, and so does the phone. The local server still refuses every request that isn't from the Mac itself.
- **The relay is blind.** It forwards bytes between one Mac and its phones. It never holds a key, so it can't read or forge a message. All it knows is a random room id. `relay/relay.mjs` is about 130 lines. Anyone can run their own.
- **One writer.** Only the Mac changes state. Phone commands go through the same code paths as the desktop, so there is nothing to merge.

## Security

| Piece | How |
|---|---|
| Pairing | The Mac shows a QR code with the relay address, room id, the Mac's public key and a one-time secret. It works once and expires after 10 minutes. The phone proves it saw the code by sealing its hello with a key mixed from that secret. |
| Keys | X25519 on both sides. Each paired phone gets its own pair of keys, derived with HKDF-SHA256: one for phone to Mac, one for Mac to phone. |
| Messages | ChaCha20-Poly1305 with a random 96-bit nonce. Anything tampered with fails to open and is dropped. |
| Replay | Every message carries a time and an id. The Mac refuses anything more than 5 minutes old and runs each command id once. |
| Relay room | The Mac proves it owns the room with a secret only it holds (room id = SHA-256 of the secret). A phone can't pose as the Mac. |
| On the phone | The private key lives in the Keychain, this device only. It isn't in backups or iCloud Keychain. Face ID can be required to open the app and before an Allow; one check covers the next 5 minutes, until you leave the app. |
| On the Mac | `~/.forkspace/remote.json`, mode 600. Settings → Phone lists paired phones; Remove cuts one off at once. |
| What the phone sees | Agents and projects, what Claude said, each tool with its output, edits, sub-agents, the plan, team rounds, PR status, and diffs. Turn off **Show code on your phone** on the Mac (Settings → Phone) and output, edits and diffs stay on the Mac. The phone keeps its pairing key, screenshots it opened and pages of your apps until you unpair. |
| What the phone can do | What the desktop does with an agent: reply, start one (solo or team), stop, every approval answer, questions, challenge the work, commit or put in your folder, open a PR, fix a PR, team approve/stop/resume, rename, notes, queued messages, mark done, reopen, discard. Per project: how much it asks, model, effort, team default, PR auto fix, to-dos. The Mac runs these through the desktop's own handler, from a fixed list with fixed fields. No terminal, no file reads, no other settings. |
| Notifications | The Mac seals the text with the phone's key. The relay asks Apple to deliver a generic alert plus the sealed blob, and the app's notification extension opens it on the phone. Apple and the relay see only that something happened. |

## When the phone and the desktop overlap

- **Both reply at once.** Both messages reach the agent in order. If it's working, a message is read straight away or runs as its next step, the same as from the desktop.
- **Both answer the same approval.** The first answer wins. The second gets "Already answered on your Mac."
- **The phone's screen is out of date.** Commands name the agent, not a step. The Mac works out the latest step when the command arrives, so an old screen can't fork a branch by accident.
- **Weak signal.** Commands wait in an outbox and go again after a reconnect, with the same id. The Mac runs each id once and replays its first answer.
- **The lid is closed.** Settings → Phone → Stay awake for your phone keeps the Mac awake while the link is on (`pmset disablesleep`). Setup asks for your password once and adds `/etc/sudoers.d/forkspace-awake`, which allows only `pmset -a disablesleep 1` and `0`. Forkspace turns it off when the link goes off and when Forkspace quits (or on its next start after a crash), whatever the battery. It never undoes a setting it didn't make. Remove the setup to delete the rule.
- **The Mac is asleep or Forkspace is closed.** The relay tells the phone, the app says "Your Mac is away", and anything you send goes when it's back.

## Status

### Done (Forkspace 0.124.0): the app, v2

- [x] Bottom tabs: **Inbox** (needs you first, with Allow and Deny right in the list), **Agents** (search, project filter, live and history, swipe actions), **Projects** (agents, to-dos, settings), **Settings**.
- [x] Sidebar (swipe in from the left or tap the sidebar button): your Mac, what's running now, projects, and a live activity feed.
- [x] Agent page: Chat (markdown, code blocks, tool output, edits, sub-agents, thinking), Plan, Changes (diff viewer by file, by step), Team (brief, approve, rounds, findings), PR (checks, comments, Fix it). Approvals with Always, Run it myself and Skip; questions with options. Queued messages. The + menu: challenge, team next, commit, folder, open PR, mark done.
- [x] New agent sheet with Solo or Team.
- [x] In-app banners when an agent needs you or finishes, haptics, the app badge.
- [x] Push notifications end to end (`ForkspaceNotify` extension, relay → APNs). They start working once the relay has an APNs key, below.
- [x] Tested against a test Forkspace and a local relay: snapshot, detail, diff, to-do edits, refused fields, Show code off, replay and tamper checks.

### 0.125.0: the desktop's layout

Home is the desktop sidebar (Projects, then Agents by project with sub-agents). Bottom bar: Agents, History, To-do, Settings. An agent page is the chat under one status line (state, then Plan, PR and Changes as taps). Team mode pins a bar with the six stages above the chat. Every action is in the ⋯ menu; the title menu renames it or switches to another agent. Changes is a file list, then one file at a time with line numbers. Settings → Appearance has the desktop's 16 themes (or Match iPhone), Geist or system text, JetBrains Mono, SF Mono or Menlo for code, text size and accent. The fonts are the desktop's own files, loaded by Core Text. A Mac on 0.123 still loads (the app reads its older replies and asks you to update).

### Turn on notifications

1. developer.apple.com → Certificates, IDs & Profiles → Keys → **+** → name it, tick **Apple Push Notifications service (APNs)** → Continue → Register → **Download** the .p8 (once only). Note the Key ID.
2. Give it to the relay:

```sh
cd relay
fly secrets set APNS_KEY_ID=<key id> APNS_TEAM_ID=<your team id> APNS_TOPIC=<the app's bundle id> APNS_KEY="$(cat ~/Downloads/AuthKey_<key id>.p8)"
```

The relay logs `(push on)` when it starts with a key. Without one, pushes are dropped and everything else works.

### Next: App Store (phase 3)

You need to do these yourself (your Apple account):

1. **Deploy the relay.** From `relay/`: `fly launch --copy-config --name <name>`, then `fly deploy`. Or use any host that runs Node or Docker and gives you `wss://`. It costs about one small always-on machine.
2. **Make the relay the default** so people don't have to type it. Set `FORKSPACE_RELAY`, or put the URL in `server/remote.ts` `fresh()`, and pre-fill it in Settings → Phone.
3. **Bundle id and team.** Open `ios/Forkspace.xcodeproj` and set your Team and a bundle id you own (it's `com.nikhils4.forkspace` now).
4. **App Store Connect.** Create the app. Category: Developer Tools. Age rating 4+.
5. **Privacy.** Privacy policy URL: a page on the Forkspace site. Nutrition label: "Data Not Collected", since nothing goes to you or anyone else; the relay only passes ciphertext.
6. **Export compliance.** The app uses standard encryption (CryptoKit) to protect user data. Answer the questions in App Store Connect; this usually qualifies for the exemption without paperwork. Check that the answer fits before you submit.
7. **App Review notes.** The app needs a Mac to be useful, so tell reviewers to tap **Try a demo** on the first screen. It runs on sample agents with nothing sent anywhere. Name the Mac app and the open-source repo too.
8. **Screenshots.** Take them in the demo (6.9" and 6.5" iPhone, plus iPad if you keep it universal).
9. **Archive and upload.** In Xcode, Product → Archive → Distribute → App Store Connect. TestFlight first, then submit.

### Later

- iPad layout with the list and the agent side by side.
- Send a photo or a file with a reply.
- Home Screen widget and Live Activity for a running agent (built on the push channel).

## Build and run

```sh
open ios/Forkspace.xcodeproj    # pick a simulator, ⌘R
```

To test locally without a phone:

```sh
cd relay && npm install && PORT=8787 npm start   # a relay on this Mac
```

In Forkspace, go to Settings → Phone, set the relay to `ws://localhost:8787`, turn the link on and tap **Pair a phone**. Then, in the simulator:

```sh
xcrun simctl launch booted com.nikhils4.forkspace -open "<pairing link from Copy link>"
```

`-open` works only in Debug builds. It follows a `forkspace://` link without the system prompt, which helps in scripted tests.

## Upload to TestFlight

```sh
ios/upload.sh <API key id> <issuer id>
```

It archives, signs for the App Store in the cloud with your API key, and uploads. Build numbers go up on their own.

## Protocol

Phone to relay: `wss://<relay>/phone?room=<room>`. Mac to relay: `wss://<relay>/mac?s=<room secret>`.

An envelope is `{v: 1, dev, n, c}`: the device id, then base64url nonce and ciphertext. Pairing sends `{v: 1, pair: <phone public key>, n, c}` instead. Opened, each message is JSON with `id`, `at` and `op`:

| op (phone → Mac) | does |
|---|---|
| `hello` | answered with a snapshot: Mac name, `showCode`, `allowRun`, `allowPreview`, projects (with `app`, like `localhost:3000`, when the phone may open it), live agents, history. Carries the phone's name, APNs token and notification choices |
| `watch` / `unwatch` | open or close an agent's page; the Mac then sends `detail` on every change |
| `send`, `challenge`, `askPr` | reply to an agent (its latest step), ask the adversary to break the work, ask it to open a PR |
| `new` | start an agent in a project (`team` true or false) |
| `stop`, `done`, `reopen`, `discard`, `rename`, `memo` | the agent's own controls |
| `answer` | a pending request: `step`, `requestId`, `decision` (allow, always, deny, skip, self), `answers` for questions |
| `keep` | commit (`mode: commit`, message in `text`) or put in your folder |
| `unqueue`, `sendQueued` | queued messages |
| `team` | `action`: approve (with `parallel`), stop, resume, on, off |
| `pr` | `action`: refresh, fix, link, unlink. With `url`, one pull request: refresh, fix, hide (put its question away), say (`text` goes to its own chat) |
| `diff` | the whole task, or one `step`. Refused when Show code is off |
| `project` | patch a project: permissionMode, model, effort, team, autoFix, todos, protectedBranches |
| `models` | the models this Mac can use |
| `aside`, `asideAnswer`, `dropAside` | a side question on a `step` about a `quote` (`root` for a follow-up), its approvals, removing it. Answers come back in the step's `asides` |
| `run` | run `cmd` in the agent's own terminal (tag `run:<task>`); answers `term` and `base` (commands finished there before). Refused when the Mac turns it off |
| `peek`, `interrupt` | that terminal's output and state, or Ctrl-C. Only `run:` terminals; output empty when Show code is off |
| `web` | one request from a project's app open on the phone: `project`, `method`, `path`, `headers`, `body` (base64, 1 MB at most). The Mac fetches it from the project's app address, only on localhost and never Forkspace's own port, and keeps cookies itself, per phone and project. Answered with `ack` (`data`: `status`, `headers`, `parts`, first part of `body`), then a `webPart` (`re`, `i`, `body`) for each further 512 KB. Never resent or replayed. Refused unless the Mac turns on Open your apps on your phone |
| `bye` | this phone unpairs itself |

The Mac answers every command with `ack` (`re`, `ok`, `note` or `error`, `data`) and pushes `agents` (changed and gone, plus `projects` when they change), `detail`, `alert` (needs you, done, failed) and `reload` as things happen. Pushes for a closed app go Mac → relay as `{t: 'push', tok, env, kind, d}`, where `d` is sealed for the phone.
