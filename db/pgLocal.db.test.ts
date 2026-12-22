// D1a-3: the local server script owns exactly the server its own invocation launched.
// Fault injection on a SCRATCH cluster (JB_PGDATA), so the shared server of `npm run test:db` is
// never touched. Needs PostgreSQL 17 (npm run test:db).

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = process.env.JB_PG_BIN ?? '/opt/homebrew/opt/postgresql@17/bin';
// Inside the git-ignored .pgdata/ so a unix socket path stays short and nothing can be committed.
const SCRATCH = path.join(ROOT, '.pgdata', `scratch-${randomUUID().slice(0, 8)}`);
const SCRIPT = path.join(ROOT, 'scripts', 'pg-local.mjs');

/** PIDs this test file learned from its own scratch servers: the only ones it may ever signal. */
const known = new Set<number>();

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

function serverStatus(): number | null {
  return spawnSync(path.join(BIN, 'pg_ctl'), ['status', '-D', path.join(SCRATCH, 'data')], { stdio: 'ignore' }).status;
}

afterAll(() => {
  for (const pid of known) if (alive(pid)) process.kill(pid, 'SIGINT');
  rmSync(SCRATCH, { recursive: true, force: true });
});

describe('startup failure after the server launched (D1a-3)', () => {
  test('a failing port-file write stops the server this run launched, exits non-zero, leaves no files', () => {
    const result = spawnSync('node', [SCRIPT, 'start'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, JB_PGDATA: SCRATCH, JB_PG_FAULT_INJECT: 'port-file' },
    });
    const launched = /launched \(PID (\d+)\)/.exec(result.stderr);
    if (launched) known.add(Number(launched[1]));

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Injected fault: could not write port-file file/);
    // The script says which PID it launched and that it stopped it...
    expect(launched, result.stderr).not.toBeNull();
    const pid = Number(launched?.[1]);
    // ...and that process is really gone, pg_ctl agrees (3 = no server running), and no state file is left.
    expect(alive(pid)).toBe(false);
    expect(serverStatus()).toBe(3);
    expect(existsSync(path.join(SCRATCH, 'pid'))).toBe(false);
    expect(existsSync(path.join(SCRATCH, 'port'))).toBe(false);
    expect(existsSync(path.join(SCRATCH, 'data', 'postmaster.pid'))).toBe(false);
  });
});

describe('ownership: stop what this invocation started, nothing else', () => {
  test('stopOwned uses the identity it was given, not the shared PID file', async () => {
    process.env.JB_PGDATA = SCRATCH;
    const { start, stopOwned } = await import('../scripts/pg-local.mjs');
    const server = await start();
    known.add(server.pid);
    try {
      expect(server.started).toBe(true);
      expect(typeof server.startTime).toBe('string');
      // Another run rewrote the shared PID file meanwhile: it must neither redirect the stop nor be erased.
      writeFileSync(path.join(SCRATCH, 'pid'), '999999\n');
      // A wrong identity (same PID, different start time) stops nothing.
      const wrong = await stopOwned({ pid: server.pid, startTime: 'Mon Jan  1 00:00:00 1990' });
      expect(wrong.stopped).toBe(false);
      expect(alive(server.pid)).toBe(true);
      // The right identity stops exactly that server.
      const right = await stopOwned({ pid: server.pid, startTime: server.startTime });
      expect(right.stopped).toBe(true);
      expect(alive(server.pid)).toBe(false);
      expect(readFileSync(path.join(SCRATCH, 'pid'), 'utf8')).toBe('999999\n');
    } finally {
      if (alive(server.pid)) await stopOwned({ pid: server.pid, startTime: server.startTime });
      delete process.env.JB_PGDATA;
    }
  });
});
