#!/bin/sh
# Start Forkspace Cloud on this Linux machine, locked down:
# - host network, so Forkspace still listens only on this machine's 127.0.0.1 (nothing else can reach it)
# - read-only system, writable only /data (a named volume) and a small /tmp
# - no Linux capabilities, no new privileges, runs as a normal user
#   cloud/run.sh [image]          image: forkspace (default)
set -eu
IMAGE=${1:-forkspace}
PORT=${FORKSPACE_PORT:-4747}
exec docker run -d --name forkspace --restart unless-stopped \
  --network host \
  --read-only --tmpfs /tmp:rw,nosuid,size=2g --shm-size 512m \
  --cap-drop ALL --security-opt no-new-privileges \
  -e FORKSPACE_PORT="$PORT" \
  -v forkspace-data:/data \
  "$IMAGE"
