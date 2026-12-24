// Row D19 (AC-P9), part C: the purge at volume on a REAL local PostgreSQL (npm run test:db): 100,000 fetches, 20,000 closed postings (15,000 of them past 90 days) with 80,000+ classification
// rows and the requests that name them, 50,000 scheduled polls, 20,000 ip hashes. What is proved: every rule drains, the number of statements per batch is a constant, no batch plan
// reads a big table sequentially (plans, and `pg_stat_user_tables.seq_scan` deltas for the cascade targets, whose plans EXPLAIN cannot show), and the second run changes nothing.
// Set PURGE_VOLUME_REPORT=<file> to write the measured numbers (time and plan of each statement) as JSON.
import { writeFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { pinStatistics } from '../../db/testing/stats.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import {
  CLOSED_POSTINGS_DELETE_SQL,
  CLOSED_POSTINGS_REMAINING_SQL,
  FETCHES_REMAINING_SQL,
  RECHECK_HASHES_REMAINING_SQL,
  SCHEDULED_POLLS_REMAINING_SQL,
  CLOSED_POSTINGS_PICK_SQL,
  CLOSED_POSTINGS_WINDOW_SQL,
  FETCHES_BATCH_SQL,
  RECHECK_HASHES_BATCH_SQL,
  SCHEDULED_POLLS_BATCH_SQL,
  SUGGESTION_HASHES_BATCH_SQL,
} from './rules.ts';
import { GROWTH_HOSTS_SQL, GROWTH_TABLES_SQL } from './growth.ts';
import { GROWTH_HOST_CAP, GROWTH_TABLES, runPurge, type PurgeClient } from './index.ts';
import { DAY_MS, HASH, NOW, xminDigests } from './testing/db.ts';

let db: TestDatabase;
let session: pg.Client;
let probe: pg.Client;
const report: Record<string, unknown> = {};
const BATCH = 500;
const iso = (ageMs: number) => new Date(NOW.getTime() - ageMs).toISOString();

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  probe = await db.connect();
  await migrateTo(session, 'latest');
}, 120_000);
afterAll(async () => {
  if (process.env.PURGE_VOLUME_REPORT !== undefined) writeFileSync(process.env.PURGE_VOLUME_REPORT, `${JSON.stringify(report, null, 2)}\n`);
  await db?.drop();
});

async function seed(): Promise<void> {
  const q = (text: string, values: unknown[] = []) => session.query(text, values);
  // No autovacuum or autoanalyze may rewrite the statistics, the visibility map or the sizes between the ANALYZE below and the plans and `seq_scan` counters the tests read: under load
  // (a full `test:db` run) a worker that reached this database mid-test made the sequential-scan assertion for `scheduled_polls` fail once (backlog 244 k).
  await pinStatistics(session);
  await q(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('design', 'product', true)`);
  await q(`INSERT INTO companies (id, name, canonical_domain) SELECT g, 'Company ' || g, 'c' || g || '.example' FROM generate_series(1, 200) g`);
  await q(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) SELECT g, g, 'greenhouse', 'b' || g, 'boards-api.greenhouse.io', 'active', '2026-01-01T00:00:00Z' FROM generate_series(1, 200) g`);
  // 100,000 fetches: ages 0.5 to 59.5 days, half of them older than 30 days
  await q(`INSERT INTO fetches (board_id, poll_id, started_at, outcome) SELECT 1 + (g % 200), gen_random_uuid(), $1::timestamptz - ((g % 60) * interval '1 day' + interval '12 hours'), 'healthy' FROM generate_series(1, 100000) g`, [NOW.toISOString()]);
  // 20,000 closed postings: 15,000 closed 91 to 290 days ago, 5,000 closed 1 to 89 days ago; plus 20,000 open ones
  await q(
    `INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, lifecycle, closed_at, desc_excerpt, cluster_key, first_seen_at, last_seen_at)
     SELECT 1 + (g % 200), 'closed-' || g, 'https://x.example/' || g, 'Closed job', $2, 'closed',
            $1::timestamptz - (CASE WHEN g % 4 = 0 THEN (1 + g % 89) ELSE (91 + g % 200) END) * interval '1 day', NULL, NULL, $1::timestamptz - interval '300 days', $1::timestamptz - interval '300 days'
     FROM generate_series(1, 20000) g`,
    [NOW.toISOString(), HASH],
  );
  await q(
    `INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, lifecycle, desc_excerpt, cluster_key, first_seen_at, last_seen_at)
     SELECT 1 + (g % 200), 'open-' || g, 'https://x.example/o' || g, 'Open job', $2, 'open', 'An excerpt.', 'c' || g, $1::timestamptz - interval '10 days', $1::timestamptz
     FROM generate_series(1, 20000) g`,
    [NOW.toISOString(), HASH],
  );
  await q(`INSERT INTO classifications (posting_id, version, input_hash, status) SELECT id, v, input_hash, 'pending' FROM postings, unnest(ARRAY['v1', 'v2']) AS v`);
  await q(`INSERT INTO classification_negatives (posting_id, version, input_hash) SELECT id, 'v3', input_hash FROM postings WHERE lifecycle = 'closed'`);
  // requests: 10,000 on closed postings (half of them old), 5,000 that name an old fetch, 20,000 with an ip hash older than 7 days (the rest younger)
  await q(
    `INSERT INTO recheck_requests (posting_id, status, requested_at, ip_hash)
     SELECT id, 'pending', $1::timestamptz - ((id % 14) * interval '1 day' + interval '1 hour'), CASE WHEN id % 2 = 0 THEN 'deadbeefdeadbeef' ELSE NULL END FROM postings WHERE lifecycle = 'closed' AND id % 2 = 0`,
    [NOW.toISOString()],
  );
  await q(
    `INSERT INTO recheck_requests (posting_id, status, requested_at, concluded_at, concluded_fetch_id)
     SELECT p.id, 'concluded', $1::timestamptz - interval '40 days', $1::timestamptz - interval '40 days', f.id
     FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM postings WHERE lifecycle = 'open' LIMIT 5000) p
     JOIN (SELECT id, row_number() OVER (ORDER BY id) AS n FROM fetches WHERE started_at < $1::timestamptz - interval '31 days' LIMIT 5000) f ON f.n = p.n`,
    [NOW.toISOString()],
  );
  await q(`INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at, created_at) SELECT gen_random_uuid(), 1 + (g % 200), 'cadence', $1::timestamptz, $1::timestamptz - ((g % 14) * interval '1 day' + interval '2 hours') FROM generate_series(1, 50000) g`, [NOW.toISOString()]);
  await q(`INSERT INTO suggestions (name, careers_url, created_at, ip_hash) SELECT 'Suggested ' || g, 'https://careers.example/' || g, $1::timestamptz - ((g % 14) * interval '1 day' + interval '3 hours'), 'deadbeefdeadbeef' FROM generate_series(1, 2000) g`, [NOW.toISOString()]);
  await q('ANALYZE');
}

type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; Plans?: PlanNode[] };
function nodes(plan: PlanNode): PlanNode[] {
  return [plan, ...(plan.Plans ?? []).flatMap(nodes)];
}
const seqScans = (plan: PlanNode): string[] => nodes(plan).filter((node) => node['Node Type'] === 'Seq Scan').map((node) => node['Relation Name'] ?? '?');
const outline = (plan: PlanNode): string => nodes(plan).map((node) => `${node['Node Type']}${node['Relation Name'] === undefined ? '' : ` on ${node['Relation Name']}`}${node['Index Name'] === undefined ? '' : ` using ${node['Index Name']}`}`).join(' > ');
const indexes = (plan: PlanNode): string[] => nodes(plan).flatMap((node) => (node['Index Name'] === undefined ? [] : [node['Index Name']]));

/** EXPLAIN (ANALYZE) of one batch statement inside a transaction that is rolled back: the plan, the time and the time of each RI trigger. */
async function explain(sql: string, values: unknown[]): Promise<{ plan: PlanNode; ms: number; triggers: { name: string; calls: number; ms: number }[] }> {
  await session.query('BEGIN');
  try {
    const result = await session.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, values);
    const doc = (result.rows[0] as { 'QUERY PLAN': { Plan: PlanNode; 'Execution Time': number; Triggers?: { 'Trigger Name': string; Calls: number; Time: number }[] }[] })['QUERY PLAN'][0];
    return { plan: doc.Plan, ms: doc['Execution Time'], triggers: (doc.Triggers ?? []).map((t) => ({ name: t['Trigger Name'], calls: t.Calls, ms: t.Time })) };
  } finally {
    await session.query('ROLLBACK');
  }
}

describe('(C) the purge at volume', () => {
  test('the data is what the test says it is', async () => {
    await seed();
    const n = async (sql: string) => Number((await session.query(sql)).rows[0]?.n);
    expect(await n(`SELECT count(*)::int AS n FROM fetches`)).toBe(100_000);
    expect(await n(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'closed'`)).toBe(20_000);
    expect(await n(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'closed' AND closed_at < '${iso(90 * DAY_MS)}'`)).toBe(15_000);
    expect(await n(`SELECT count(*)::int AS n FROM classifications`)).toBe(80_000);
    expect(await n(`SELECT count(*)::int AS n FROM scheduled_polls`)).toBe(50_000);
    expect(await n(`SELECT count(*)::int AS n FROM recheck_requests WHERE concluded_fetch_id IS NOT NULL`)).toBe(5_000);
    // what the seeded data weighs (heap + indexes), for the Neon 1 GB budget in the report
    const sizes = (await session.query(`SELECT c.relname, pg_total_relation_size(c.oid)::bigint AS bytes FROM pg_class c WHERE c.relname = ANY($1::text[]) AND c.relkind = 'r' ORDER BY c.relname`, [['fetches', 'postings', 'classifications', 'classification_negatives', 'scheduled_polls', 'recheck_requests', 'suggestions']])).rows;
    report.bytesBeforePurge = Object.fromEntries(sizes.map((row) => [row.relname as string, Number(row.bytes)]));
  }, 180_000);

  test('every batch statement reads its table by index (EXPLAIN ANALYZE, rolled back); without migration 0011 the closed-posting pick and the poll delete read the table whole', async () => {
    const cutoff = (ms: number) => iso(ms);
    const statements: [string, string, unknown[], string][] = [
      ['fetches', FETCHES_BATCH_SQL, [cutoff(30 * DAY_MS), BATCH], 'fetches_started_at_idx'],
      ['scheduled_polls', SCHEDULED_POLLS_BATCH_SQL, [cutoff(7 * DAY_MS), BATCH], 'scheduled_polls_created_at_idx'],
      ['recheck_ip_hashes', RECHECK_HASHES_BATCH_SQL, [cutoff(7 * DAY_MS), BATCH], 'recheck_requests_ip_hash_idx'],
      ['suggestion_ip_hashes', SUGGESTION_HASHES_BATCH_SQL, [cutoff(7 * DAY_MS), BATCH], 'suggestions_ip_hash_idx'],
      ['closed_postings_window', CLOSED_POSTINGS_WINDOW_SQL, [cutoff(90 * DAY_MS), BATCH, [], NOW.toISOString()], 'postings_closed_at_idx'],
    ];
    const plans: Record<string, unknown> = {};
    for (const [name, sql, values, index] of statements) {
      const { plan, ms, triggers } = await explain(sql, values);
      if (seqScans(plan).length > 0 || !indexes(plan).includes(index)) throw new Error(`${name}: expected an index plan using ${index}, got ${outline(plan)}`);
      plans[name] = { ms: Math.round(ms * 10) / 10, indexes: indexes(plan), seqScans: seqScans(plan), triggers };
    }
    // the delete of a picked batch, with the cascades' trigger times
    await session.query('BEGIN');
    const window = (await session.query(CLOSED_POSTINGS_WINDOW_SQL, [cutoff(90 * DAY_MS), BATCH, [], NOW.toISOString()])).rows.map((row) => String(row.id));
    const picked = (await session.query(CLOSED_POSTINGS_PICK_SQL, [window, cutoff(90 * DAY_MS)])).rows.map((row) => String(row.id));
    await session.query('ROLLBACK');
    expect(picked.length).toBe(BATCH);
    const pick = await explain(CLOSED_POSTINGS_PICK_SQL, [window, cutoff(90 * DAY_MS)]);
    if (seqScans(pick.plan).length > 0) throw new Error(`closed_postings_pick: ${outline(pick.plan)}`);
    plans.closed_postings_pick = { ms: Math.round(pick.ms * 10) / 10, indexes: indexes(pick.plan) };
    const del = await explain(CLOSED_POSTINGS_DELETE_SQL, [picked, cutoff(90 * DAY_MS)]);
    expect(seqScans(del.plan)).toEqual([]);
    plans.closed_postings_delete = { ms: Math.round(del.ms * 10) / 10, indexes: indexes(del.plan), seqScans: seqScans(del.plan), triggers: del.triggers };
    expect(del.triggers.length).toBeGreaterThanOrEqual(3); // classifications, classification_negatives, recheck_requests
    // the growth telemetry reads the catalog and a LIMITed count: no user table is read whole (a Seq Scan is allowed only under a Limit)
    const growth = await explain(GROWTH_TABLES_SQL, [[...GROWTH_TABLES]]);
    const hosts = await explain(GROWTH_HOSTS_SQL, [GROWTH_HOST_CAP + 1]);
    const unbounded = (plan: PlanNode, underLimit = false): string[] =>
      [
        ...(plan['Node Type'] === 'Seq Scan' && !underLimit && !(plan['Relation Name'] ?? '').startsWith('pg_') ? [plan['Relation Name'] ?? '?'] : []),
        ...(plan.Plans ?? []).flatMap((child) => unbounded(child, underLimit || plan['Node Type'] === 'Limit')),
      ];
    expect(unbounded(growth.plan)).toEqual([]);
    expect(unbounded(hosts.plan)).toEqual([]);
    expect(outline(hosts.plan)).toContain('Limit');
    plans.growth_tables = { ms: Math.round(growth.ms * 10) / 10, outline: outline(growth.plan) };
    plans.growth_hosts = { ms: Math.round(hosts.ms * 10) / 10, outline: outline(hosts.plan) };
    report.plans = plans;

    // negative control: the same statements without the new indexes read the table whole (so the indexes, not luck, make the plans above)
    await session.query('BEGIN');
    await session.query(`DROP INDEX postings_closed_at_idx; DROP INDEX scheduled_polls_created_at_idx`);
    await session.query('ANALYZE postings');
    const pickWithout = (await session.query(`EXPLAIN (FORMAT JSON) ${CLOSED_POSTINGS_WINDOW_SQL}`, [cutoff(90 * DAY_MS), BATCH, [], NOW.toISOString()])).rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] };
    const pollsWithout = (await session.query(`EXPLAIN (FORMAT JSON) ${SCHEDULED_POLLS_BATCH_SQL}`, [cutoff(7 * DAY_MS), BATCH])).rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] };
    await session.query('ROLLBACK');
    expect(seqScans(pickWithout['QUERY PLAN'][0]!.Plan)).toContain('postings');
    expect(seqScans(pollsWithout['QUERY PLAN'][0]!.Plan)).toContain('scheduled_polls');
  }, 180_000);

  test('runPurge drains everything in batches of 500: a constant number of statements per batch, no sequential scan on any table the purge touches, the second run changes nothing', async () => {
    const statements: Record<string, number> = {};
    let current = 'start';
    const client: PurgeClient = {
      query: (text, values) => {
        statements[current] = (statements[current] ?? 0) + 1;
        return session.query(text, values) as never;
      },
    };
    const tables = ['fetches', 'scheduled_polls', 'recheck_requests', 'suggestions', 'postings', 'classifications', 'classification_negatives'];
    const seq = async (): Promise<Record<string, number>> => {
      await probe.query('SELECT pg_stat_clear_snapshot()');
      const rows = (await probe.query(`SELECT relname, seq_scan::int AS n FROM pg_stat_user_tables WHERE relname = ANY($1::text[])`, [tables])).rows;
      return Object.fromEntries(rows.map((row) => [row.relname as string, Number(row.n)]));
    };
    // what each rule owes, counted from the seeded data before the run
    const owed = async (sql: string) => Number((await session.query(sql)).rows[0]?.n);
    const expected = {
      fetches: await owed(`SELECT count(*)::int AS n FROM fetches WHERE started_at < '${iso(30 * DAY_MS)}'`),
      polls: await owed(`SELECT count(*)::int AS n FROM scheduled_polls WHERE created_at < '${iso(7 * DAY_MS)}'`),
      closed: await owed(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'closed' AND closed_at < '${iso(90 * DAY_MS)}'`),
      recheckHashes: await owed(`SELECT count(*)::int AS n FROM recheck_requests WHERE ip_hash IS NOT NULL AND requested_at < '${iso(7 * DAY_MS)}'`),
      suggestionHashes: await owed(`SELECT count(*)::int AS n FROM suggestions WHERE ip_hash IS NOT NULL AND created_at < '${iso(7 * DAY_MS)}'`),
    };
    expect(expected.closed).toBe(15_000);
    for (const value of Object.values(expected)) expect(value).toBeGreaterThanOrEqual(1_000);
    // The statistics this run plans with are pinned right here: the purge has not started, the tables are full, and the plan of the poll batch is checked below against this ANALYZE
    // (it is the same statement the run sends); a plan that is not an index plan fails with its outline, not with a counter.
    await session.query('ANALYZE');
    const pollPlan = await explain(SCHEDULED_POLLS_BATCH_SQL, [iso(7 * DAY_MS), BATCH]);
    if (seqScans(pollPlan.plan).length > 0) throw new Error(`scheduled_polls: the batch plan before the run is not an index plan: ${outline(pollPlan.plan)}`);
    await session.query('SELECT pg_stat_force_next_flush()');
    const before = await seq();
    const timings: Record<string, number> = {};
    const summary = await runPurge({
      client,
      now: () => NOW,
      batchSize: BATCH,
      maxBatches: 400,
      onBatch: ({ rule }) => {
        current = rule;
      },
    });
    await session.query('SELECT pg_stat_force_next_flush()');
    const after = await seq();
    for (const [rule, result] of Object.entries(summary.rules)) timings[rule] = result.durationMs;

    expect(summary.errors).toEqual([]);
    const batches = (n: number) => Math.floor(n / BATCH) + 1; // full batches, then the one that drains
    expect(summary.rules.fetches).toMatchObject({ deleted: expected.fetches, batches: Math.ceil(expected.fetches / BATCH), remaining: 0 });
    expect(summary.rules.scheduled_polls).toMatchObject({ deleted: expected.polls, remaining: 0 });
    expect(summary.rules.closed_postings).toMatchObject({ deleted: expected.closed, batches: 30, remaining: 0 });
    expect(summary.rules.recheck_ip_hashes).toMatchObject({ nulled: expected.recheckHashes, remaining: 0 });
    expect(summary.rules.suggestion_ip_hashes).toMatchObject({ nulled: expected.suggestionHashes, remaining: 0 });
    expect(batches(0)).toBe(1);
    // queries per batch are bounded by a constant, whatever the size of the batch (BEGIN, limits, [LOCK, WINDOW, PICK,] statement, COMMIT)
    const perRule: Record<string, number> = {};
    for (const [rule, result] of Object.entries(summary.rules)) {
      const sent = statements[rule] ?? 0;
      perRule[rule] = result.batches === 0 ? 0 : sent / result.batches;
    }
    report.statementsPerBatch = perRule;
    for (const [rule, value] of Object.entries(perRule)) expect(value, rule).toBeLessThanOrEqual(8);

    // no sequential scan, on the tables the purge reads or writes AND on the tables its cascades reach
    const deltas = Object.fromEntries(tables.map((table) => [table, (after[table] ?? 0) - (before[table] ?? 0)]));
    report.seqScanDeltas = deltas;
    // `suggestions` is a 2,000-row table in this run (it grows by a handful of rows a day): the planner may read it whole for the cheap `remaining` count, and that is fine
    for (const table of tables.filter((name) => name !== 'suggestions')) expect(deltas[table], table).toBe(0);

    // the `remaining` counts after a mass delete, BEFORE any ANALYZE (the statistics still describe the full table): still an index plan
    const stale: Record<string, string> = {};
    for (const [name, sql, cut] of [
      ['fetches', FETCHES_REMAINING_SQL, 30],
      ['scheduled_polls', SCHEDULED_POLLS_REMAINING_SQL, 7],
      ['recheck_ip_hashes', RECHECK_HASHES_REMAINING_SQL, 7],
      ['closed_postings', CLOSED_POSTINGS_REMAINING_SQL, 90],
    ] as const) {
      const { plan } = await explain(sql, [iso(cut * DAY_MS), 100_001]);
      stale[name] = outline(plan);
      if (seqScans(plan).length > 0) throw new Error(`${name}: the remaining count reads the table whole on stale statistics: ${outline(plan)}`);
    }
    report.remainingPlansOnStaleStatistics = stale;

    report.run = { summary, durationMsByRule: timings, totalMs: Object.values(timings).reduce((a, b) => a + b, 0) };
    // what the purge must have left
    const n = async (sql: string) => Number((await session.query(sql)).rows[0]?.n);
    expect(await n(`SELECT count(*)::int AS n FROM fetches`)).toBe(100_000 - expected.fetches);
    expect(await n(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'closed'`)).toBe(5_000);
    expect(await n(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'open'`)).toBe(20_000);
    expect(await n(`SELECT count(*)::int AS n FROM classifications`)).toBe(50_000); // 25,000 postings x 2 versions
    // the 5,000 requests that named an old fetch kept their row: the reference is NULL now (ON DELETE SET NULL)
    expect(await n(`SELECT count(*)::int AS n FROM recheck_requests WHERE status = 'concluded' AND concluded_fetch_id IS NULL`)).toBe(5_000);
    expect(await n(`SELECT count(*)::int AS n FROM recheck_requests WHERE ip_hash IS NOT NULL AND requested_at < '${iso(7 * DAY_MS)}'`)).toBe(0);
    // the second run finds nothing and writes nothing
    const digests = [['fetches', 'id'], ['scheduled_polls', 'poll_id'], ['recheck_requests', 'id'], ['suggestions', 'id']] as const;
    const first = await xminDigests(session, digests);
    const second = await runPurge({ client: session, now: () => NOW, batchSize: BATCH });
    for (const result of Object.values(second.rules)) expect(result).toMatchObject({ batches: 0, remaining: 0 });
    expect(await xminDigests(session, digests)).toEqual(first);
  }, 300_000);
  test('D19-3: with 100,000 hosts in robots_cache and 100,000 rows in host_permits the growth telemetry stays bounded: a capped host count, catalog numbers, inside the statement timeout', async () => {
    await session.query(`INSERT INTO robots_cache (host, fetched_at, expires_at, http_status, body) SELECT 'h' || g || '.example', $1::timestamptz - interval '10 days', $1::timestamptz - interval '9 days', 200, 'User-agent: *' FROM generate_series(1, 100000) g`, [NOW.toISOString()]);
    await session.query(`INSERT INTO host_permits (host, request_id, expires_at) SELECT 'h' || g || '.example', '__gap__', $1::timestamptz - interval '9 days' FROM generate_series(1, 100000) g`, [NOW.toISOString()]);
    await session.query('ANALYZE robots_cache; ANALYZE host_permits');
    const hosts = await explain(GROWTH_HOSTS_SQL, [GROWTH_HOST_CAP + 1]);
    const read = nodes(hosts.plan).find((node) => node['Node Type'] === 'Seq Scan') as (PlanNode & { 'Actual Rows'?: number }) | undefined;
    expect(read?.['Actual Rows']).toBeLessThanOrEqual(GROWTH_HOST_CAP + 1); // it stopped at the cap, it did not read 100,000 rows
    const summary = await runPurge({ client: session, now: () => NOW, batchSize: BATCH });
    expect(summary.errors).toEqual([]);
    expect(summary.growth).toMatchObject({ estimated: true, robotsCacheHosts: { count: GROWTH_HOST_CAP, capped: true } });
    const tables = (summary.growth as { tables: Record<string, { estimatedRows: number | null; bytes: number }> }).tables;
    expect(tables.robots_cache?.estimatedRows).toBe(100_000); // the planner's number, after ANALYZE
    expect(tables.host_permits?.estimatedRows).toBe(100_000);
    expect(tables.host_permits?.bytes).toBeGreaterThan(1_000_000);
    report.growthAt100kHosts = { robotsCacheHosts: (summary.growth as { robotsCacheHosts: unknown }).robotsCacheHosts, hostsPlanActualRows: read?.['Actual Rows'], hostsMs: Math.round(hosts.ms * 10) / 10 };
  }, 120_000);
});
