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
      git ca-certificates openssh-client curl python3 python3-venv make g++ \
      chromium fonts-liberation qrencode tini procps less \
    && rm -rf /var/lib/apt/lists/*
# gh from GitHub's own apt repo: Debian's lags far behind (2.46 in trixie), and pull request work
# needs a current one (server/toolcheck.ts, MIN_GH_VERSION). setup.sh passes the Forkspace version,
# so this layer is built again on every update and gh stays current.
ARG FORKSPACE_VERSION=dev
RUN echo "gh for Forkspace $FORKSPACE_VERSION" \
    && mkdir -p -m 755 /etc/apt/keyrings \
    && curl -fsSL -o /etc/apt/keyrings/githubcli-archive-keyring.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/* \
    && gh --version
COPY --from=build /app /app
RUN ln -s /app/bin/forkspace.js /usr/local/bin/forkspace
# Everything that changes lives under /data: Forkspace's state, your projects, logins.
# ~/.local/bin is where agents put programs they install for themselves (no root here).
ENV HOME=/data/home \
    PATH=/data/home/.local/bin:$PATH \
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
