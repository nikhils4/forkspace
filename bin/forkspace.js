#!/usr/bin/env node
const cmd = process.argv[2];
if (cmd && !cmd.startsWith('-')) {
  const { cli } = await import('../build/server/cli.js');
  await cli(cmd);
} else await import('../build/server/index.js');
