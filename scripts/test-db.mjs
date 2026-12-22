#!/usr/bin/env node
// `npm run test:db` (row D1a): starts the local PostgreSQL through scripts/pg-local.mjs when it
// is not already running, runs the *.db.test.ts files with Vitest (2 workers, nice 10), and
// stops the server only if THIS run started it, on success, failure or interrupt. It stops the
// identity (PID and start time) that its own `start()` returned, never one read back from the
// shared PID file.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalDatabaseUrl } from './local-url-guard.mjs';
import { start, stopOwned } from './pg-local.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extraArgs = process.argv.slice(2);

/** Identity of the server this run launched; null when it did not launch one. */
let owned = null;
let child = null;
let interrupted = false;

// A signal only records the interrupt and stops our own Vitest child (by handle). The one
// cleanup below stops the server, and only if this run started it.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    interrupted = true;
    if (child && child.exitCode === null) child.kill('SIGTERM');
  });
}

async function cleanup() {
  if (owned === null) return;
  const result = await stopOwned(owned);
  console.error(result.stopped ? `Postgres stopped (PID ${result.pid}).` : `Postgres not stopped: ${result.reason}.`);
}

let code = 1;
try {
  // start() blocks until the server is ready; a signal that arrives meanwhile is handled after it.
  const server = await start();
  if (server.started) owned = { pid: server.pid, startTime: server.startTime };
  assertLocalDatabaseUrl(server.url);
  console.error(
    server.started
      ? `Postgres started (PID ${server.pid}).`
      : `Using the running Postgres (PID ${server.pid}), which this run will leave running.`,
  );
  if (!interrupted) {
    child = spawn(
      'nice',
      ['-n', '10', path.join(ROOT, 'node_modules/.bin/vitest'), 'run', '--config', 'vitest.db.config.mts', '--maxWorkers=2', ...extraArgs],
      { cwd: ROOT, stdio: 'inherit', env: { ...process.env, JB_PG_ADMIN_URL: server.url } },
    );
    code = await new Promise((resolve) => {
      child.on('exit', (exitCode, signal) => resolve(exitCode ?? (signal ? 1 : 0)));
      child.on('error', () => resolve(1));
    });
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  await cleanup();
}
process.exit(interrupted ? 130 : code);
