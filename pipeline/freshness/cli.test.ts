// Row D22, the CLI guard and the environment (no database needed): `scripts/freshness.ts` refuses a database that is not on this machine BEFORE it connects, says so without echoing the URL (it may
// hold a password), and NEVER reaches the real network in this suite (the global fetch is a trap). The happy path and the dry refusal on a real local PostgreSQL are `run.db.test.ts`.
import path from 'node:path';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PGDATA_DIR } from '../../scripts/local-url-guard.mjs';
import { checkHost } from '../../scripts/ingest.ts';
import { DRY_MESSAGE, freshness } from '../../scripts/freshness.ts';

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

const LOCAL = ['postgres://u:pw@localhost:5432/db', 'postgres://u:pw@127.0.0.1:5432/db', 'postgres://u:pw@[::1]:5432/db', `postgres://u@${encodeURIComponent(path.join(PGDATA_DIR, 'sock'))}/db`];
const REFUSED: [string, string][] = [
  ['a Neon host', 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb'],
  ['a pooled Neon host', 'postgres://u:hunter2@ep-cool-123456-pooler.eu-central-1.aws.neon.tech/neondb'],
  ['a look-alike host', 'postgres://u:hunter2@localhost.evil.com:5432/db'],
  ['a host that ends in a local name', 'postgres://u:hunter2@evil-127.0.0.1.example.com/db'],
  ['a host override in the query', 'postgres://u:hunter2@localhost/db?host=db.example.com'],
  ['a socket outside .pgdata', `postgres://u@${encodeURIComponent('/var/run/postgresql')}/db`],
  ['an empty URL', ''],
  ['a malformed URL', 'not a url at all, password hunter2'],
  ['another scheme', 'mysql://u:hunter2@localhost/db'],
];

let globalFetch: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  globalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('this suite must never reach the network');
  });
});
afterEach(() => {
  expect(globalFetch).not.toHaveBeenCalled();
  globalFetch.mockRestore();
});

describe('the local-only guard (the same one as scripts/ingest.ts, purge.ts and report.ts)', () => {
  test.each(LOCAL)('%s is accepted', (url) => {
    expect(() => checkHost(url, false)).not.toThrow();
  });

  test.each(REFUSED)('%s is refused by the CLI before any connection, with and without --live, and nothing it prints carries the URL or its password', async (_name, url) => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      for (const args of [[], ['--live']]) {
        const stdout = sink();
        const stderr = sink();
        const fetch = vi.fn();
        const result = await freshness({ DATABASE_URL: url }, args, { stdout, stderr, fetch });
        expect(result).toEqual({ code: 1, run: null });
        expect(connect).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        expect(stdout.chunks).toEqual([]);
        expect(stderr.chunks.join('')).toMatch(/freshness could not start/);
        expect(stderr.chunks.join('')).not.toContain('hunter2');
        if (url !== '') expect(stderr.chunks.join('')).not.toContain(url);
      }
    } finally {
      connect.mockRestore();
    }
  });

  test('ALLOW_REMOTE_DB=1 is the one switch that lifts it (the designed D17/L1 switch): the run reaches `connect` (stubbed here: nothing is dialled)', async () => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      const url = 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb';
      const stderr = sink();
      const attempted = await freshness({ DATABASE_URL: url, ALLOW_REMOTE_DB: '1' }, [], { stdout: sink(), stderr });
      expect(attempted.code).toBe(1); // the stub refused the dial
      expect(connect).toHaveBeenCalledTimes(1);
      expect(stderr.chunks.join('')).toContain('stubbed dial');
      expect(stderr.chunks.join('')).not.toContain('hunter2');
    } finally {
      connect.mockRestore();
    }
  });

  test('a bad environment or argument is exit code 1 with one line on stderr and nothing on stdout, before any connection', async () => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      for (const [env, args] of [
        [{}, []],
        [{ DATABASE_URL: 'postgres://u:pw@localhost/db', FRESHNESS_NOW: 'soon' }, []],
        [{ DATABASE_URL: 'postgres://u:pw@localhost/db', FRESHNESS_SEED: 'a b' }, []],
        [{ DATABASE_URL: 'postgres://u:pw@localhost/db' }, ['--html']],
        [{ DATABASE_URL: 'postgres://u:pw@localhost/db' }, ['--live', '--out']],
      ] as const) {
        const stdout = sink();
        const stderr = sink();
        expect((await freshness(env, args, { stdout, stderr })).code).toBe(1);
        expect(stdout.chunks).toEqual([]);
        expect(stderr.chunks).toHaveLength(1);
      }
      expect(connect).not.toHaveBeenCalled();
    } finally {
      connect.mockRestore();
    }
  });

  test('an unreachable database is exit code 1 with one line, with --live too, and still no request', async () => {
    const stderr = sink();
    const fetch = vi.fn();
    const result = await freshness({ DATABASE_URL: 'postgres://u:hunter2@127.0.0.1:1/none' }, ['--live'], { stdout: sink(), stderr, fetch });
    expect(result).toEqual({ code: 1, run: null });
    expect(fetch).not.toHaveBeenCalled();
    expect(stderr.chunks.join('')).toMatch(/freshness could not start/);
    expect(stderr.chunks.join('')).not.toContain('hunter2');
  });

  test('the dry message is exactly the one the brief names', () => {
    expect(DRY_MESSAGE).toBe('dry mode: pass --live (workflow only)');
  });
});
