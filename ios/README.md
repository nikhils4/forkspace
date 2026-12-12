# Forkspace for iPhone

A native SwiftUI app that runs the agents on your Mac from your phone. You can see every agent and what it's doing, reply, start new ones, stop them, and allow or deny what they ask.

Your Mac stays the only copy. The phone is a remote: it sends intents ("reply to this agent", "allow that command") and shows what the Mac reports back. Code and diffs never leave the Mac.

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
| On the phone | The private key lives in the Keychain, this device only. It isn't in backups or iCloud Keychain. Face ID can be required to open the app and before every Allow. |
| On the Mac | `~/.forkspace/remote.json`, mode 600. Settings → Phone lists paired phones; Remove cuts one off at once. |
| What the phone sees | Titles, states, what Claude said, one line per tool (the command, or a file name), and the details of an approval. Never file contents or diffs. |
| What the phone can do | Reply, start an agent, stop, allow or deny, mark done. No terminal, no file reads, no settings. |

## When the phone and the desktop overlap

- **Both reply at once.** Both messages reach the agent in order. If it's working, a message is read straight away or runs as its next step, the same as from the desktop.
- **Both answer the same approval.** The first answer wins. The second gets "Already answered on your Mac."
- **The phone's screen is out of date.** Commands name the agent, not a step. The Mac works out the latest step when the command arrives, so an old screen can't fork a branch by accident.
- **Weak signal.** Commands wait in an outbox and go again after a reconnect, with the same id. The Mac runs each id once and replays its first answer.
- **The lid is closed.** Settings → Phone → Stay awake for your phone keeps the Mac awake while the link is on (`pmset disablesleep`). Setup asks for your password once and adds `/etc/sudoers.d/forkspace-awake`, which allows only `pmset -a disablesleep 1` and `0`. Forkspace turns it off when the link goes off, when Forkspace quits (or on its next start after a crash), and when the battery is under 20% unplugged. It never undoes a setting it didn't make. Remove the setup to delete the rule.
- **The Mac is asleep or Forkspace is closed.** The relay tells the phone, the app says "Your Mac is away", and anything you send goes when it's back.

## Status

### Done (Forkspace 0.123.0)

- [x] Relay (`relay/`): rooms, one Mac per room, up to 8 phones, rate limits, health check, Dockerfile, `fly.toml`.
- [x] Mac side (`server/remote.ts`): keys, pairing, a reconnecting relay client, sealed messages, the command set, batched live updates (agent list, plus the open agent's page).
- [x] Settings → Phone: relay address, on/off switch, pairing QR code (`client/qr.ts`, no new packages), paired phones with Remove.
- [x] iPhone app: pairing by QR scan, pasted link or `forkspace://pair` link; agents grouped by state; the agent page (messages, tool lines, live progress, approval card, composer, Stop, Mark done); new agent; Face ID lock; Unpair; a demo mode with sample agents.
- [x] Tested end to end on this Mac, with the relay, a test Forkspace and the app in the iOS simulator: pairing, live updates, an approval answered from the phone, a reply, a repeated command, tampered and expired messages, an unknown device. Each check passed.

### Next: notifications (phase 2)

The app only hears from the Mac while it's open. Notifications for "needs you" and "done" with the app closed need Apple's push service (APNs), and the APNs key has to live on a server. The relay is that server, and it can stay blind:

1. The phone sends its APNs device token to the Mac inside a sealed message.
2. When an agent needs you or finishes, the Mac asks the relay for a push. The request holds the token and a sealed payload.
3. The relay sends APNs a generic alert ("Forkspace") with `mutable-content` and the sealed payload.
4. A Notification Service Extension on the phone opens the payload with the link key (shared with the app through an App Group Keychain) and rewrites the text: "Needs you · storefront: Allow npm install?" Tapping it opens `forkspace://agent?id=…`. That link already works.
5. The relay rate-limits pushes per room.

Needs: an APNs key (.p8) from your Apple Developer account, set on the relay as secrets.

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
- More than one Mac per phone.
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

## Protocol

Phone to relay: `wss://<relay>/phone?room=<room>`. Mac to relay: `wss://<relay>/mac?s=<room secret>`.

An envelope is `{v: 1, dev, n, c}`: the device id, then base64url nonce and ciphertext. Pairing sends `{v: 1, pair: <phone public key>, n, c}` instead. Opened, each message is JSON with `id`, `at` and `op`:

| op (phone → Mac) | does |
|---|---|
| `hello` | answered with the Mac's name, projects and agents |
| `watch` / `unwatch` | open or close an agent's page; the Mac then sends `detail` on every change |
| `send` | reply to an agent (its latest step) |
| `new` | start an agent in a project |
| `stop`, `done` | stop it, or mark it done |
| `answer` | allow or deny a pending request (`step`, `requestId`, `decision`) |
| `bye` | this phone unpairs itself |

The Mac answers every command with `ack` (`re`, `ok`, `note` or `error`) and pushes `agents` (changed and gone) and `detail` as things happen.
