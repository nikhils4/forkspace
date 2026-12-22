# Forkspace in the cloud

Run Forkspace on your own small Linux server, so agents keep going when your Mac is closed. Your phone reaches it the same way it reaches a Mac. It's your server, at the provider you pick, so you pay them directly. Forkspace takes nothing.

## What you need

- A server with **Ubuntu 24.04** and **8 GB of memory**, that you can log in to as root with an SSH key.
- Two that fit, as of December 2026. Check their sites for today's prices:
  - **Hetzner CAX21**: 4 ARM cores, 8 GB. About €10.49 a month, billed monthly.
  - **Hostinger KVM 2**: 2 cores, 8 GB. About $9 a month on a two-year plan.
- Forkspace on your Mac, for setting it up.

## Set it up

1. In Forkspace on your Mac, open **Settings → Cloud** and press **Copy my SSH key**. If this Mac has no key yet, it makes one.
2. At your provider, create the server with Ubuntu 24.04. Paste the key where it asks for an SSH key.
3. Back in Settings → Cloud, type `root@` and the server's address, like `root@203.0.113.7`. Press **Set up**. It takes a few minutes the first time, and shows each step.
4. Press **Open cloud Forkspace**. In it, open Settings → General → **Claude sign-in** and add an Anthropic API key from console.anthropic.com. Or log in to Claude when the first agent asks. Pair your phone from its Settings → Phone, like a Mac.

## From your own clone

The same, when you run Forkspace from source on macOS or Linux:

```bash
git clone https://github.com/nikhils4/forkspace && cd forkspace
npm install
npm start          # builds, then opens http://localhost:4747
```

Then follow the steps above in Settings → Cloud. Set up gets the released version that matches your copy from GitHub. To run your own changes on the server instead, start it with `FORKSPACE_CLOUD_SRC=local npm start`: Set up then sends your checkout (without `node_modules`, `.git` and builds) and builds that.

How each piece connects:

| Step | Where | What happens |
|---|---|---|
| Copy my SSH key | your computer | Reads `~/.ssh/id_ed25519.pub`, or makes the key. Only the public half leaves it |
| Set up | your computer → server | `ssh root@server`, running [setup.sh](setup.sh). Your keys and `known_hosts`. Never a password |
| Installing updates and Docker | server | Ubuntu's own Docker and git packages |
| Locking the server down | server | Firewall: SSH only. Keys only. Daily security updates |
| Getting Forkspace, Building it | server | The release from GitHub (or your checkout), built into an image there. A few minutes the first time |
| Starting it | server | A read-only container, as a normal user, with no extra Linux powers, listening only inside the server |
| Ready | your computer | The address is kept in `~/.forkspace/cloud.json` |
| Open cloud Forkspace | your computer | An SSH tunnel from a free port on your computer to Forkspace inside the server. Its own access key is read over SSH each time, never stored on your computer. In the Mac app it opens in the app's window, which chimes and notifies for cloud agents too; View → Back to This Mac returns. In a browser it opens in a new tab. Once set up, the Cloud line at the bottom of the sidebar opens it too |
| Sign in to Claude | cloud Forkspace | Settings → General → Claude sign-in → Add a key. Or, when an agent stops with "Claude Code is logged out", log in there or press Use an API key instead |
| Pair your phone | cloud Forkspace | Settings → Phone, like a Mac. The phone goes through the relay, sealed end to end |

## What it costs

| | A month |
|---|---|
| Hetzner CAX21 server | about €10.49 |
| Hostinger KVM 2 server | about $9 on a two-year plan, then about $15 |
| Forkspace, the relay, the SSH tunnel | nothing |
| Claude | your plan or API use, as on your Mac |

Prices as of December 2026. Backups at your provider cost extra (Hetzner adds about 20%).

## What Set up does to the server

It runs [setup.sh](setup.sh) as root, over SSH. You can read it, or run it yourself: `ssh root@your-server 'bash -s' -- <version> < cloud/setup.sh`.

- Installs Docker and git from Ubuntu's own packages.
- **Firewall:** blocks everything coming in except SSH.
- **SSH:** keys only. Password logins are turned off.
- **Security updates** install by themselves every day.
- Builds Forkspace from the release's tag on GitHub, on the server itself, and runs it in a container that:
  - can't change its own files (read-only), and runs as a normal user, not root;
  - has no extra Linux powers and can't gain any;
  - listens only on the server's own loopback, so nothing on the internet can reach it.
- Inside that container, agents get git, gh, Node, Python, build tools and Chromium. gh comes from GitHub's own package repo (cli.github.com/packages), not Debian's, and every Update installs the current one. There's no Docker and no root in it, on purpose; each new chat tells its agent so, along with gh's version and whether it's signed in.

Your Mac reaches it through an SSH tunnel, with your key. Your phone reaches it through the relay, sealed end to end, like a Mac. Your projects, chats and Claude login live in a Docker volume on the server (`forkspace-data`) and stay when you update.

## Update

When your Mac has a newer Forkspace, Settings → Cloud shows **Update**. It rebuilds the server's copy at your Mac's version and keeps everything.

## Stop paying

**Forget** in Settings → Cloud only makes your Mac stop connecting. To stop the server and its bill, delete it at your provider. That deletes everything on it.
