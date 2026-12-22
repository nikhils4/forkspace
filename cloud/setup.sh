#!/usr/bin/env bash
# Sets up Forkspace on a fresh Ubuntu server. Run as root, over SSH:
#   ssh root@your-server 'bash -s' -- <version> < cloud/setup.sh
# Safe to run again: it updates Forkspace to <version> and keeps your data.
# The source comes either from the GitHub release tag, or (for testing) as a tarball on stdin after the script.
set -euo pipefail
FS_VERSION="${1:?which version}"
SRC="${2:-github}"
REPO="https://github.com/nikhils4/forkspace.git"
PORT=4747
CUR="Connecting"
step() { CUR="$*"; echo "::step $*"; }
# Any failure names the step it stopped at; the Mac adds the server's last error line.
trap 'echo "::error Stopped at: $CUR."' ERR

[ "$(id -u)" = 0 ] || { echo "::error Run this as root (ssh root@your-server)."; exit 1; }
. /etc/os-release
case "$ID" in ubuntu|debian) ;; *) echo "::error This needs Ubuntu or Debian. This server runs $PRETTY_NAME."; exit 1 ;; esac
export DEBIAN_FRONTEND=noninteractive

step "Installing updates and Docker"
apt-get update -qq
apt-get install -y -qq ca-certificates git ufw unattended-upgrades >/dev/null
command -v docker >/dev/null || apt-get install -y -qq docker.io >/dev/null
systemctl enable --now docker >/dev/null 2>&1 || true

step "Locking the server down"
# Only SSH comes in. Forkspace listens on this server's own loopback; your Mac reaches it through SSH.
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw --force enable >/dev/null
# Keys only: no password logins.
mkdir -p /etc/ssh/sshd_config.d
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/10-forkspace.conf
systemctl reload ssh >/dev/null 2>&1 || systemctl reload sshd >/dev/null 2>&1 || true
# Security fixes install by themselves.
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades

step "Getting Forkspace $FS_VERSION"
WORK=/opt/forkspace-src
rm -rf "$WORK" && mkdir -p "$WORK"
if [ "$SRC" = stdin ]; then
  tar -xzf - -C "$WORK"
else
  git clone -q --depth 1 --branch "v$FS_VERSION" "$REPO" "$WORK"
fi

step "Building it (a few minutes the first time)"
# The version also rebuilds the gh layer, so every update brings the current gh.
docker build -q --build-arg FORKSPACE_VERSION="$FS_VERSION" -t "forkspace:$FS_VERSION" -f "$WORK/cloud/Dockerfile" "$WORK" >/dev/null
docker tag "forkspace:$FS_VERSION" forkspace:current

step "Starting it"
docker rm -f forkspace >/dev/null 2>&1 || true
docker run -d --name forkspace --restart unless-stopped --network host \
  --read-only --tmpfs /tmp:rw,nosuid,size=2g --shm-size 512m \
  --cap-drop ALL --security-opt no-new-privileges \
  -e FORKSPACE_PORT="$PORT" -v forkspace-data:/data forkspace:current >/dev/null
for i in $(seq 1 60); do
  curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" && break
  sleep 1
done
curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" || { echo "::error Forkspace didn't start. docker logs forkspace shows why."; exit 1; }
# Old builds take disk: keep only this one.
docker image prune -f >/dev/null 2>&1 || true
echo "::done $FS_VERSION"
