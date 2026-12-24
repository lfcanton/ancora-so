#!/usr/bin/env node
// Local PostgreSQL 17 for Track D (row D1a). Local only until L1: this script never
// reads .env files and never talks to a network database.
//
//   node scripts/pg-local.mjs start   initialise .pgdata/ on first use, start the server, print its URL
//   node scripts/pg-local.mjs stop    stop the server by the PID in .pgdata/pid (and only that PID)
//   node scripts/pg-local.mjs url     print the connection URL of a running server
//
// Layout (git-ignored): .pgdata/data (cluster), .pgdata/sock (unix socket), .pgdata/pid,
// .pgdata/port, .pgdata/server.log. Server: localhost TCP on a free port plus the socket,
// trust auth, started under `nice -n 10`. Never stop a Postgres by name or pattern.
//
// Ownership (D1a-3): `start()` returns the identity (PID and process start time) of the server
// THIS invocation launched. If anything fails after the launch, `start()` stops that identity
// before it throws. A caller that wants to stop what it started uses `stopOwned(identity)`,
// which never reloads the shared PID file to decide what to stop.
//
// Test hooks: JB_PGDATA moves the whole layout (the fault-injection test uses a scratch cluster
// so it never touches the shared server); JB_PG_FAULT_INJECT=port-file makes the port-file write
// fail after the server launched, to prove that nothing is left running.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalDatabaseUrl, PGDATA_DIR } from './local-url-guard.mjs';

const BIN = process.env.JB_PG_BIN ?? '/opt/homebrew/opt/postgresql@17/bin';
const PGDATA = process.env.JB_PGDATA ? path.resolve(process.env.JB_PGDATA) : PGDATA_DIR;
const DATA = path.join(PGDATA, 'data');
const SOCK = path.join(PGDATA, 'sock');
const PID_FILE = path.join(PGDATA, 'pid');
const PORT_FILE = path.join(PGDATA, 'port');
const LOG_FILE = path.join(PGDATA, 'server.log');

function bin(name) {
  const file = path.join(BIN, name);
  if (!existsSync(file)) {
    throw new Error(
      `PostgreSQL 17 binary not found: ${file}. Install it with "brew install postgresql@17" ` +
        `(keg-only) or set JB_PG_BIN to its bin directory.`,
    );
  }
  return file;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function readPid() {
  if (!existsSync(PID_FILE)) return null;
  const pid = Number.parseInt(readFileSync(PID_FILE, 'utf8').trim(), 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

/** First line of postmaster.pid is the postmaster PID. */
function readPostmasterPid() {
  const file = path.join(DATA, 'postmaster.pid');
  if (!existsSync(file)) return null;
  const pid = Number.parseInt(readFileSync(file, 'utf8').split('\n')[0], 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function readPort() {
  if (!existsSync(PORT_FILE)) return null;
  const port = Number.parseInt(readFileSync(PORT_FILE, 'utf8').trim(), 10);
  return Number.isInteger(port) ? port : null;
}

export function connectionUrl(port) {
  const value = `postgres://postgres@127.0.0.1:${port}/postgres`;
  assertLocalDatabaseUrl(value);
  return value;
}

/** The start time of a process as `ps` prints it (second precision), or null when it is gone. */
function processStart(pid) {
  try {
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out === '' ? null : out;
  } catch {
    return null;
  }
}

/** The identity of a live process: its PID and the time it started (guards against PID reuse). */
function identityOf(pid) {
  const startTime = processStart(pid);
  return startTime === null ? null : { pid, startTime };
}

function sameProcess(identity) {
  return identity !== null && isAlive(identity.pid) && processStart(identity.pid) === identity.startTime;
}

/** Writes a state file; JB_PG_FAULT_INJECT=<name> makes the write of `<name>` fail (test hook). */
function writeStateFile(name, file, text) {
  if (process.env.JB_PG_FAULT_INJECT === name) {
    throw new Error(`Injected fault: could not write ${name} file.`);
  }
  writeFileSync(file, text);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** PID (first line) and process start time (second line) recorded by the `start` that launched it. */
function readRecordedIdentity() {
  const pid = readPid();
  if (pid === null) return null;
  const startTime = readFileSync(PID_FILE, 'utf8').split('\n')[1]?.trim() || null;
  return { pid, startTime };
}

function runningState() {
  const recorded = readRecordedIdentity();
  const port = readPort();
  if (
    recorded !== null &&
    port !== null &&
    isAlive(recorded.pid) &&
    readPostmasterPid() === recorded.pid &&
    (recorded.startTime === null || processStart(recorded.pid) === recorded.startTime)
  ) {
    return { pid: recorded.pid, port, startTime: recorded.startTime ?? processStart(recorded.pid) };
  }
  return null;
}

/** Removes the state files, but only when the PID file still names `pid` (never another run's). */
function removeStateFiles(pid) {
  if (readPid() === pid) {
    rmSync(PID_FILE, { force: true });
    rmSync(PORT_FILE, { force: true });
  }
}

/**
 * Stops the server of `identity` (the PID and start time returned by the `start` that launched
 * it) and nothing else. The shared PID file is never used to decide WHAT to stop.
 */
async function stopOwned(identity) {
  if (!sameProcess(identity)) {
    removeStateFiles(identity.pid);
    return { stopped: false, pid: identity.pid, reason: 'process is gone, or is not the one this run started' };
  }
  process.kill(identity.pid, 'SIGINT'); // fast shutdown
  const deadline = Date.now() + 30_000;
  while (sameProcess(identity)) {
    if (Date.now() > deadline) throw new Error(`Postgres PID ${identity.pid} did not exit within 30 s.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  removeStateFiles(identity.pid);
  return { stopped: true, pid: identity.pid };
}

async function start() {
  const running = runningState();
  if (running) {
    return { ...running, url: connectionUrl(running.port), started: false };
  }

  // A stale pid file (the server died without `stop`): drop it. We never signal it.
  rmSync(PID_FILE, { force: true });
  rmSync(PORT_FILE, { force: true });

  mkdirSync(SOCK, { recursive: true });
  if (!existsSync(path.join(DATA, 'PG_VERSION'))) {
    mkdirSync(DATA, { recursive: true });
    execFileSync(
      'nice',
      [
        '-n',
        '10',
        bin('initdb'),
        '-D',
        DATA,
        '-U',
        'postgres',
        '-A',
        'trust',
        '-E',
        'UTF8',
        '--no-locale',
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
  }

  const port = await freePort();
  // Local-only server: durability is not needed (fsync off), connections are few.
  const options = [
    `-p ${port}`,
    '-c listen_addresses=127.0.0.1',
    `-c unix_socket_directories=${SOCK}`,
    '-c fsync=off',
    '-c synchronous_commit=off',
    '-c full_page_writes=off',
    // 200, not 60: db/migrations.db.test.ts keeps ~47 connections open and the spend tests add 9 to 12 (two workers), so 60 failed one run in four with "too many clients".
    '-c max_connections=200',
    '-c shared_buffers=64MB',
    '-c log_min_messages=warning',
  ].join(' ');

  // A postmaster.pid that exists before we launch is not ours (stale, or a server somebody
  // else started on this data directory): whatever we find afterwards that differs is ours.
  const priorPid = readPostmasterPid();

  // pg_ctl -w returns once the server accepts connections. nice is inherited by postgres.
  const result = spawnSync(
    'nice',
    ['-n', '10', bin('pg_ctl'), 'start', '-D', DATA, '-l', LOG_FILE, '-w', '-t', '60', '-o', options],
    { stdio: ['ignore', 'ignore', 'inherit'], encoding: 'utf8' },
  );

  // From here on a server that THIS invocation launched may be running, whatever pg_ctl said
  // (a timeout leaves the server starting). Capture its identity before anything else can fail.
  const launchedPid = readPostmasterPid();
  const launched =
    launchedPid !== null && launchedPid !== priorPid && isAlive(launchedPid) ? identityOf(launchedPid) : null;

  try {
    if (result.status !== 0) {
      throw new Error(`pg_ctl start failed (exit ${result.status}); see ${LOG_FILE}`);
    }
    if (launched === null) throw new Error('Server started but postmaster.pid has no PID.');
    writeStateFile('pid-file', PID_FILE, `${launched.pid}\n${launched.startTime}\n`);
    writeStateFile('port-file', PORT_FILE, `${port}\n`);
    return { pid: launched.pid, startTime: launched.startTime, port, url: connectionUrl(port), started: true };
  } catch (error) {
    if (launched !== null) {
      const stopped = await stopOwned(launched);
      process.stderr.write(
        stopped.stopped
          ? `Startup failed: stopped the Postgres this run launched (PID ${launched.pid}).\n`
          : `Startup failed: the Postgres this run launched (PID ${launched.pid}) was already gone.\n`,
      );
    }
    throw error;
  }
}

/** CLI `stop`: the server recorded in .pgdata/pid, and only when postmaster.pid and the start time agree. */
async function stop() {
  const recorded = readRecordedIdentity();
  if (recorded === null) return { stopped: false, reason: 'no pid file' };
  if (!isAlive(recorded.pid)) {
    removeStateFiles(recorded.pid);
    return { stopped: false, reason: 'process already gone' };
  }
  if (readPostmasterPid() !== recorded.pid) {
    return { stopped: false, reason: `pid ${recorded.pid} is not the postmaster of ${DATA}; left running` };
  }
  const startTime = processStart(recorded.pid);
  if (recorded.startTime !== null && recorded.startTime !== startTime) {
    return { stopped: false, reason: `pid ${recorded.pid} is a different process than the one that was started; left running` };
  }
  return stopOwned({ pid: recorded.pid, startTime });
}

function url() {
  const running = runningState();
  return running ? connectionUrl(running.port) : null;
}

export { start, stop, stopOwned, url };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  try {
    if (command === 'start') {
      const state = await start();
      console.error(
        state.started
          ? `Postgres started (PID ${state.pid}, port ${state.port}).`
          : `Postgres already running (PID ${state.pid}, port ${state.port}).`,
      );
      console.log(state.url);
    } else if (command === 'stop') {
      const result = await stop();
      console.error(
        result.stopped ? `Postgres stopped (PID ${result.pid}).` : `Nothing stopped: ${result.reason}.`,
      );
    } else if (command === 'url') {
      const value = url();
      if (!value) {
        console.error('Postgres is not running. Start it with: npm run db:start');
        process.exitCode = 1;
      } else {
        console.log(value);
      }
    } else {
      console.error('Usage: node scripts/pg-local.mjs start|stop|url');
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
