// Row D15b (D): `scripts/plan-shards.ts` refuses a database that is not on this machine BEFORE it connects, and says so without echoing the URL (it may hold a password). The happy path on a real
// local PostgreSQL is `cli.db.test.ts`. The same guard cases as the purge and the report: localhost, 127.0.0.1, ::1, a socket inside .pgdata, a Neon host, a look-alike host, an empty URL, a malformed one.
import path from 'node:path';
import pg from 'pg';
import { describe, expect, test, vi } from 'vitest';
import { PGDATA_DIR } from '../../../scripts/local-url-guard.mjs';
import { checkHost } from '../../../scripts/ingest.ts';
import { planShardsCli } from '../../../scripts/plan-shards.ts';
import { parsePlanEnv } from './env.ts';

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

describe('the local-only guard (the same one as scripts/ingest.ts, purge.ts and report.ts)', () => {
  test.each(LOCAL)('%s is accepted', (url) => {
    expect(() => checkHost(url, false)).not.toThrow();
  });

  test.each(REFUSED)('%s is refused by the CLI before any connection, and nothing it prints carries the URL or its password', async (_name, url) => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      const stdout = sink();
      const stderr = sink();
      const result = await planShardsCli({ DATABASE_URL: url }, { stdout, stderr });
      expect(result).toEqual({ code: 1, plan: null });
      expect(connect).not.toHaveBeenCalled();
      expect(stdout.chunks).toEqual([]);
      expect(stderr.chunks.join('')).toMatch(/plan:shards could not start/);
      expect(stderr.chunks.join('')).not.toContain('hunter2');
      if (url !== '') expect(stderr.chunks.join('')).not.toContain(url);
    } finally {
      connect.mockRestore();
    }
  });

  test('ALLOW_REMOTE_DB=1 is the one switch that lifts it (the designed D17/L1 switch): the run reaches `connect` (stubbed here: nothing is dialled)', async () => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      const stderr = sink();
      const attempted = await planShardsCli({ DATABASE_URL: 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb', ALLOW_REMOTE_DB: '1' }, { stdout: sink(), stderr });
      expect(attempted.code).toBe(1);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(stderr.chunks.join('')).not.toContain('hunter2');
    } finally {
      connect.mockRestore();
    }
  });

  test('a bad environment is exit code 1 with one line on stderr and nothing on stdout, before any connection', async () => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      for (const env of [{}, { DATABASE_URL: 'postgres://u:pw@localhost/db', PLAN_NOW: 'soon' }, { DATABASE_URL: 'postgres://u:pw@localhost/db', PLAN_WORKERS: '0' }, { DATABASE_URL: 'postgres://u:pw@localhost/db', PLAN_BUDGET_MS: 'x' }, { DATABASE_URL: 'postgres://u:pw@localhost/db', ALLOW_REMOTE_DB: 'yes' }]) {
        const stdout = sink();
        const stderr = sink();
        expect((await planShardsCli(env, { stdout, stderr })).code).toBe(1);
        expect(stdout.chunks).toEqual([]);
        expect(stderr.chunks).toHaveLength(1);
      }
      expect(connect).not.toHaveBeenCalled();
    } finally {
      connect.mockRestore();
    }
  });
});

describe('parsePlanEnv', () => {
  test('defaults: 4 workers and the 15-minute budget; a pinned clock', () => {
    expect(parsePlanEnv({ DATABASE_URL: 'postgres://u@localhost/db' })).toEqual({ databaseUrl: 'postgres://u@localhost/db', allowRemote: false, now: null, workers: 4, budgetMs: 900_000 });
    expect(parsePlanEnv({ DATABASE_URL: ' postgres://u@localhost/db ', PLAN_NOW: '2026-12-24T10:00:00Z', PLAN_WORKERS: '2', PLAN_BUDGET_MS: '600000', ALLOW_REMOTE_DB: '1' })).toMatchObject({ allowRemote: true, now: new Date('2026-12-24T10:00:00Z'), workers: 2, budgetMs: 600_000 });
  });

  test('a message names the variable and never the value', () => {
    expect(() => parsePlanEnv({ DATABASE_URL: 'postgres://u:hunter2@localhost/db', PLAN_WORKERS: '99' })).toThrow(/PLAN_WORKERS/);
    try {
      parsePlanEnv({ DATABASE_URL: 'postgres://u:hunter2@localhost/db', PLAN_NOW: 'hunter2' });
    } catch (error) {
      expect(String(error)).not.toContain('hunter2');
    }
  });
});
