// Row D19 decision 4, the CLI guard and the environment (no database needed): `scripts/purge.ts` refuses a database that is not on this machine BEFORE it connects, and says so without
// echoing the URL (it may hold a password). The happy path on a real local PostgreSQL is `cli.db.test.ts`.
import path from 'node:path';
import pg from 'pg';
import { describe, expect, test, vi } from 'vitest';
import { PGDATA_DIR } from '../../scripts/local-url-guard.mjs';
import { checkHost } from '../../scripts/ingest.ts';
import { checkDirect, purge } from '../../scripts/purge.ts';
import { DEFAULT_CLI_BUDGET_MS, parsePurgeEnv } from './index.ts';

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

describe('the local-only guard (the same one as scripts/ingest.ts)', () => {
  test.each(LOCAL)('%s is accepted', (url) => {
    expect(() => checkHost(url, false)).not.toThrow();
  });

  test.each(REFUSED)('%s is refused, and the message never carries the URL or its password', (_name, url) => {
    let message = '';
    try {
      checkHost(url, false);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/refusing a database that is not on this machine/);
    expect(message).not.toContain('hunter2');
    if (url !== '') expect(message).not.toContain(url);
  });

  test('ALLOW_REMOTE_DB=1 is the one switch that lifts it', () => {
    expect(() => checkHost('postgres://u:pw@ep-x.neon.tech/db', true)).not.toThrow();
  });

  test('D19-4 (documented, not a defect): ALLOW_REMOTE_DB=1 is the designed D17/L1 switch shared with scripts/ingest.ts: without it a remote host never reaches the driver; with it the run reaches `connect` (stubbed here: nothing is dialled)', async () => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      const url = 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb';
      const refused = await purge({ DATABASE_URL: url }, { stdout: sink(), stderr: sink() });
      expect(refused.code).toBe(1);
      expect(connect).not.toHaveBeenCalled();
      const stderr = sink();
      const attempted = await purge({ DATABASE_URL: url, ALLOW_REMOTE_DB: '1' }, { stdout: sink(), stderr });
      expect(attempted.code).toBe(1); // the stub refused the dial
      expect(connect).toHaveBeenCalledTimes(1);
      expect(stderr.chunks.join('')).toContain('stubbed dial');
      expect(stderr.chunks.join('')).not.toContain('hunter2');
    } finally {
      connect.mockRestore();
    }
  });

  test('a pooled Neon host is refused even with ALLOW_REMOTE_DB=1: the purge holds a session advisory lock and needs the direct URL (D19-2)', async () => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      const stderr = sink();
      const result = await purge({ DATABASE_URL: 'postgres://u:hunter2@ep-cool-123456-pooler.eu-central-1.aws.neon.tech/neondb', ALLOW_REMOTE_DB: '1' }, { stdout: sink(), stderr });
      expect(result.code).toBe(1);
      expect(connect).not.toHaveBeenCalled();
      expect(stderr.chunks.join('')).toContain('direct DATABASE_URL');
      expect(stderr.chunks.join('')).not.toContain('hunter2');
      expect(() => checkDirect('postgres://u:pw@ep-cool-123456.eu-central-1.aws.neon.tech/neondb')).not.toThrow();
      expect(() => checkDirect('postgres://u:pw@localhost/db')).not.toThrow();
    } finally {
      connect.mockRestore();
    }
  });

  test.each<[string, string, RegExp | null]>([
    ['a direct Neon host', 'postgres://u:pw@ep-cool-123456.eu-central-1.aws.neon.tech/neondb', null],
    ['a local host', 'postgres://u:pw@localhost/db', null],
    ['a pooled Neon host', 'postgres://u:pw@ep-cool-123456-pooler.eu-central-1.aws.neon.tech/neondb', /refusing a pooled connection/],
    ['a pooled Neon host with a percent-encoded hyphen (backlog 259 b)', 'postgres://u:pw@ep-x%2Dpooler.eu-central-1.aws.neon.tech/neondb', /refusing a pooled connection/],
    ['a pooled host with a lower-case percent escape', 'postgres://u:pw@ep-x%2dpooler.eu-central-1.aws.neon.tech/neondb', /refusing a pooled connection/],
  ])('checkDirect: %s', (_name, url, refusal) => {
    if (refusal === null) expect(() => checkDirect(url)).not.toThrow();
    else expect(() => checkDirect(url)).toThrow(refusal);
  });

  test.each(REFUSED)('purge(): %s exits 1 with one line on stderr, prints nothing, and never connects', async (_name, url) => {
    const stdout = sink();
    const stderr = sink();
    const result = await purge({ DATABASE_URL: url }, { stdout, stderr, now: () => new Date('2026-12-24T12:00:00Z') });
    expect(result).toEqual({ code: 1, summary: null });
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]?.endsWith('\n')).toBe(true);
    expect(stderr.chunks[0]).not.toContain('hunter2');
  });
});

describe('the environment', () => {
  test('DATABASE_URL is required; the limits are optional whole numbers in range; the budget has a default', () => {
    expect(() => parsePurgeEnv({})).toThrow('DATABASE_URL is required');
    expect(() => parsePurgeEnv({ DATABASE_URL: '  ' })).toThrow('DATABASE_URL is required');
    expect(parsePurgeEnv({ DATABASE_URL: 'postgres://localhost/db' })).toEqual({ databaseUrl: 'postgres://localhost/db', allowRemote: false, budgetMs: DEFAULT_CLI_BUDGET_MS });
    expect(parsePurgeEnv({ DATABASE_URL: 'postgres://localhost/db', ALLOW_REMOTE_DB: '1', PURGE_BATCH_SIZE: '200', PURGE_MAX_BATCHES: '50', PURGE_BUDGET_MS: '60000' })).toEqual({
      databaseUrl: 'postgres://localhost/db',
      allowRemote: true,
      batchSize: 200,
      maxBatches: 50,
      budgetMs: 60_000,
    });
    for (const bad of [{ PURGE_BATCH_SIZE: '0' }, { PURGE_BATCH_SIZE: '5001' }, { PURGE_BATCH_SIZE: 'ten' }, { PURGE_MAX_BATCHES: '-1' }, { PURGE_BUDGET_MS: '10' }, { ALLOW_REMOTE_DB: 'yes' }]) {
      expect(() => parsePurgeEnv({ DATABASE_URL: 'postgres://localhost/db', ...bad })).toThrow(RangeError);
    }
    // a bad value names the variable, never the value
    expect(() => parsePurgeEnv({ DATABASE_URL: 'postgres://localhost/db', PURGE_BATCH_SIZE: 'hunter2' })).toThrow(/PURGE_BATCH_SIZE/);
    expect(() => parsePurgeEnv({ DATABASE_URL: 'postgres://localhost/db', PURGE_BATCH_SIZE: 'hunter2' })).not.toThrow(/hunter2/);
  });
});
