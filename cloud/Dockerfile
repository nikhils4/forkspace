# Forkspace Cloud: the same Forkspace server, headless, for a Linux machine you own.
# Build from the repo root:  docker build -f cloud/Dockerfile -t forkspace .
# Run it with cloud/run.sh, which adds the locked-down settings (read-only, no capabilities).

FROM node:22-trixie-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund
# Trim what this image never runs: Claude Code's musl copy (this is glibc Linux, and the SDK picks the
# glibc one first), node-pty's Mac and Windows binaries (it's built from source here), and the build's
# own leftovers. About 400 MB.
RUN rm -rf node_modules/@anthropic-ai/claude-agent-sdk-linux-*-musl \
      node_modules/node-pty/prebuilds node_modules/node-pty/deps node_modules/node-pty/third_party \
      node_modules/node-pty/build/Release/obj.target node_modules/node-pty/build/Release/.deps \
      ios android mac site dist-mac docs \
    && find node_modules -name '*.map' -delete

FROM node:22-trixie-slim
# What agents work with: git and gh, Python and build tools, a browser for screenshots,
# qrencode for the phone pairing code. No Docker, no sudo.
RUN apt-get update && apt-get install -y --no-install-recommends \
      git gh ca-certificates openssh-client curl python3 python3-venv make g++ \
      chromium fonts-liberation qrencode tini procps less \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
RUN ln -s /app/bin/forkspace.js /usr/local/bin/forkspace
# Everything that changes lives under /data: Forkspace's state, your projects, logins.
ENV HOME=/data/home \
    FORKSPACE_NAME="Forkspace Cloud" \
    FORKSPACE_IN_CONTAINER=1 \
    FORKSPACE_UPDATE_CHECK=off \
    NODE_ENV=production
RUN mkdir -p /data/home /data/projects && chown -R node:node /data
USER node
WORKDIR /data/projects
VOLUME /data
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/build/server/index.js"]
