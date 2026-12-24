// Row D15a decision 3, the thin CLI (`scripts/ingest.ts`) on a REAL local PostgreSQL: the production composition (`createProductionDeps`: the Postgres permit store, the robots gate
// on `robots_cache`, the real adapters, the real timers and the system clock) over a FAKE fetch. The script is NOT run against any real database: the database here is the
// test's own `jb_test_<uuid>`, on this machine.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type pg from 'pg';
import { migrateTo } from '../../db/migrate.ts';
import { seedReferenceData } from '../../db/seed.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { checkHost, ingest } from '../../scripts/ingest.ts';
import { fakeFetch } from '../core/fakes.ts';
import { LEVER } from './testing/feeds.ts';

let db: TestDatabase;
let session: pg.Client;
beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(async () => {
  await session.query(`TRUNCATE company_cluster_state, classifications, classification_negatives, postings, scheduled_polls, fetches, host_permits, robots_cache, boards, companies, role_taxonomy, ats_terms RESTART IDENTITY CASCADE`);
  await seedReferenceData(session);
  await session.query(`UPDATE active_policy_version SET version = '0'`);
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Palantir', 'palantir.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'lever', $1, $2, 'candidate', '2026-12-01T00:00:00Z')`, [LEVER.slug, LEVER.host]);
});

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};
const ENV = (extra: Record<string, string> = {}) => ({ DATABASE_URL: db.url, RUN_ID: 'run-cli', SHARD_INDEX: '0', SHARD_COUNT: '1', ...extra });

describe('scripts/ingest.ts', () => {
  test('one shard end to end: one JSON line on stdout that is the summary, exit code 0, the Postgres permits and the robots cache used and clean', async () => {
    const stdout = sink();
    const stderr = sink();
    const fetcher = fakeFetch({ ...LEVER.routes() }); // robots.txt is not served: a 404 reads as "no rules" (RFC 9309)
    const result = await ingest(ENV(), { fetch: fetcher, stdout, stderr });
    expect(result.code).toBe(0);
    expect(stderr.chunks).toEqual([]);
    expect(stdout.chunks).toHaveLength(1);
    expect(stdout.chunks[0]?.endsWith('\n')).toBe(true);
    const line = JSON.parse(stdout.chunks[0] as string);
    expect(line).toEqual(result.summary);
    expect(line).toMatchObject({ runId: 'run-cli', shard: { index: 0, count: 1 }, claimed: 1, committed: 1, outcomes: { healthy: 1 }, failed: [], skipped: [] });
    expect(stdout.chunks[0]).not.toContain(db.url);
    expect(fetcher.calls).toEqual([`https://${LEVER.host}/robots.txt`, LEVER.url]);
    expect(await session.query(`SELECT count(*)::int AS n FROM postings`)).toMatchObject({ rows: [{ n: 4 }] });
    // permits are released; the robots rules are cached 24 h in Postgres
    expect((await session.query(`SELECT count(*)::int AS n FROM host_permits WHERE request_id NOT IN ('__park__', '__gap__')`)).rows).toEqual([{ n: 0 }]);
    expect((await session.query(`SELECT host, http_status, body IS NULL AS no_rules FROM robots_cache`)).rows).toEqual([{ host: LEVER.host, http_status: 404, no_rules: true }]);
    expect((await session.query(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).rows).toEqual([{ n: 0 }]);
  });

  test('a board that fails is in the summary, not in the exit code', async () => {
    const stdout = sink();
    const result = await ingest(ENV(), { fetch: fakeFetch({ [LEVER.url]: { status: 500, body: 'down' } }), stdout, stderr: sink() });
    expect(result.code).toBe(0);
    expect(JSON.parse(stdout.chunks[0] as string)).toMatchObject({ committed: 1, outcomes: { failed: 1 } });
  });

  test('an external abort stops the shard before any board starts: exit code 0, every board dropped, the leases back', async () => {
    const controller = new AbortController();
    controller.abort();
    const stdout = sink();
    const fetcher = fakeFetch({ ...LEVER.routes() });
    const result = await ingest(ENV(), { fetch: fetcher, stdout, stderr: sink(), signal: controller.signal });
    expect(result.code).toBe(0);
    expect(JSON.parse(stdout.chunks[0] as string).dropped).toEqual([{ boardId: 1, reason: 'shard_aborted' }]);
    expect(fetcher.calls).toEqual([]);
    expect((await session.query(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).rows).toEqual([{ n: 0 }]);
  });

  test.each([
    ['no DATABASE_URL', { DATABASE_URL: '' }, /DATABASE_URL is required/],
    ['no RUN_ID', { RUN_ID: '' }, /RUN_ID must be/],
    ['a shard index past the count', { SHARD_INDEX: '1' }, /SHARD_INDEX must be a whole number from 0 to 0/],
    ['a shard count of 0', { SHARD_COUNT: '0' }, /SHARD_COUNT must be/],
    ['a shard index that is not a number', { SHARD_INDEX: 'two' }, /SHARD_INDEX must be/],
    ['ALLOW_REMOTE_DB with a wrong value', { ALLOW_REMOTE_DB: 'yes' }, /ALLOW_REMOTE_DB must be 1/],
  ])('a run that cannot start (%s): exit code 1, nothing on stdout, one line on stderr', async (_name, extra, message) => {
    const stdout = sink();
    const stderr = sink();
    const result = await ingest(ENV(extra), { fetch: fakeFetch({}), stdout, stderr });
    expect(result.code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]).toMatch(message);
  });

  test('a database that is not on this machine is refused and its credentials never printed', async () => {
    const stdout = sink();
    const stderr = sink();
    const result = await ingest(ENV({ DATABASE_URL: 'postgres://svc:TOP-SECRET-PW@ep-cool-lake.example.neon.tech/main?connect_timeout=5' }), { fetch: fakeFetch({}), stdout, stderr });
    expect(result.code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks.join('')).toMatch(/not on this machine/);
    expect(stderr.chunks.join('')).not.toMatch(/TOP-SECRET-PW|svc:|connect_timeout/);
  });
});

describe('checkHost: the local-only rule and its one switch', () => {
  const refusing = (url: string) => {
    if (!url.includes('localhost')) throw new Error('Refusing to use database host "remote.example": Track D is local-only');
  };
  test('a local URL passes; a remote one is refused without the switch and passes with it', () => {
    expect(() => checkHost('postgres://localhost/x', false, refusing)).not.toThrow();
    expect(() => checkHost('postgres://remote.example/x', false, refusing)).toThrow(/local-only until L1/);
    expect(() => checkHost('postgres://remote.example/x', true, refusing)).not.toThrow();
  });
  test('the real guard refuses a loopback look-alike and a host parameter', () => {
    expect(() => checkHost('postgres://localhost.evil.example/x', false)).toThrow(/not on this machine/);
    expect(() => checkHost('postgres://127.0.0.1/x?host=evil.example', false)).toThrow(/not on this machine/);
    expect(() => checkHost('postgres://127.0.0.1:5432/x', false)).not.toThrow();
  });
});
