// Row D20, part D (cost): the loader at volume on a REAL local PostgreSQL (`npm run test:db`): 20,000 visible postings and 4,000 closed ones, 60,000 fetches over 30 days, 4,000 distinct click keys over a year of daily counters (the table is never purged, backlog 239 g),
// 3,000 model attempts. What is proved: the statements per report are the same as on an empty database, every statement of the report reads its table by index except the ones named below (the
// view, which IS a full read of the visible set, and the posting count by `first_seen_at`, which has no index: the one accepted scan, reported), a repeat gives the same input, and it is
// read only. Set REPORT_VOLUME_REPORT=<file> to write the measured numbers (time and plan outline of each statement) as JSON.
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { pinStatistics } from '../../db/testing/stats.ts';
import { LABEL, AS_OF, createSnapshotRig, type SnapshotRig } from '../snapshot/testing/rig.ts';
import { AMSTERDAM, BERLIN, LONDON, NEW_YORK } from '../snapshot/testing/rows.ts';
import { HEALTHY_STATEMENTS } from './constants.ts';
import { loadReportInput, type ReportClient } from './load.ts';
import { digestEverything } from './testing/db.ts';

let rig: SnapshotRig;
const measured: Record<string, unknown> = {};
const NOW = new Date(AS_OF);

const ROLES = `ARRAY['product','uxui','interaction','research','content','systems','service','ops']`;
const LEVELS = `ARRAY['junior','mid','senior','staff','principal','manager','head','director_plus']`;
const MODES = `ARRAY['onsite','hybrid','remote']`;
const CITIES = `ARRAY[${BERLIN}, ${LONDON}, ${NEW_YORK}, ${AMSTERDAM}]`;
const COUNTRIES = `ARRAY['DE','GB','US','NL']`;
const META = JSON.stringify(Object.fromEntries(['seniority', 'track', 'employment_type', 'work_mode', 'remote_regions', 'remote_countries', 'countries', 'city_ids', 'salary'].map((key) => [key, { source: 'rule', confidence: 0.9, via: 'structured', rules: [] }])));
const VISIBLE = 20_000;
const CLOSED = 4_000;
const PER_BOARD = 25;

async function seed(): Promise<void> {
  const q = (text: string, values: unknown[] = []) => rig.session.query(text, values);
  await pinStatistics(rig.session); // no autovacuum between the ANALYZE below and the plans and sizes the tests read (backlog 243 d, 244 k)
  const boards = VISIBLE / PER_BOARD;
  await q(`INSERT INTO companies (id, name, canonical_domain, industry) SELECT g, 'Company ' || g, 'c' || g || '.example', 'Fintech' FROM generate_series(1, $1) g`, [boards]);
  await q(
    `INSERT INTO boards (id, company_id, ats, slug, host, tier, last_healthy_fetch_at, next_due_at, consecutive_failures)
     SELECT g, g, (ARRAY['greenhouse','lever','ashby','recruitee','personio'])[1 + g % 5], 'b' || g, 'h' || (g % 5) || '.example', 'active', $2::timestamptz - interval '1 hour', $2::timestamptz + interval '1 hour', CASE WHEN g % 50 = 0 THEN 3 ELSE 0 END
       FROM generate_series(1, $1) g`,
    [boards, AS_OF],
  );
  await q(
    `INSERT INTO postings (id, board_id, external_id, url, apply_url, title_raw, desc_excerpt, desc_hash, input_hash, first_seen_at, ats_posted_at, cluster_key)
     SELECT g, 1 + (g - 1) / $2, 'e' || g, 'https://boards.example.com/p/' || g, 'https://boards.example.com/p/' || g || '/apply', 'Product Designer ' || g, 'text', md5('d'), md5(g::text) || md5(g::text || 'x'),
            $3::timestamptz - (g % 700) * interval '1 hour', $3::timestamptz - (g % 500) * interval '1 hour', CASE WHEN g % 7 = 0 AND (g % $2) <> 0 THEN 'c' || g END
       FROM generate_series(1, $1) g`,
    [VISIBLE, PER_BOARD, AS_OF],
  );
  await q(
    `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, seniority, employment_type, work_mode, countries, city_ids, salary_min, salary_max, salary_currency, salary_period, field_meta)
     SELECT g, $2, md5(g::text) || md5(g::text || 'x'), 'classified', 'design', (${ROLES})[1 + g % 8], 0.9, (${LEVELS})[1 + g % 8], 'full_time', (${MODES})[1 + g % 3],
            ARRAY[(${COUNTRIES})[1 + g % 4]], ARRAY[(${CITIES})[1 + g % 4]], 50000 + (g % 50) * 1000, 70000 + (g % 50) * 1000, 'EUR', 'year', $3::jsonb
       FROM generate_series(1, $1) g`,
    [VISIBLE, LABEL, META],
  );
  await q(
    `INSERT INTO postings (id, board_id, external_id, url, title_raw, input_hash, lifecycle, closed_at, desc_excerpt, first_seen_at, last_seen_at)
     SELECT $1 + g, 1 + g % $2, 'closed-' || g, 'https://boards.example.com/c/' || g, 'Closed ' || g, md5(g::text) || md5(g::text || 'y'), 'closed', $3::timestamptz - (1 + g % 120) * interval '1 day', NULL,
            $3::timestamptz - (30 + g % 200) * interval '1 day', $3::timestamptz - (1 + g % 120) * interval '1 day'
       FROM generate_series(1, $4) g`,
    [VISIBLE, boards, AS_OF, CLOSED],
  );
  await q(
    `INSERT INTO fetches (board_id, poll_id, started_at, outcome, http_status)
     SELECT 1 + g % $1, gen_random_uuid(), $2::timestamptz - ((g % 30) * interval '1 day' + (g % 24) * interval '1 hour' + interval '5 minutes'),
            (ARRAY['healthy','healthy','healthy','healthy','suspect','failed','not_found'])[1 + g % 7], (ARRAY[200, 200, 200, 200, 200, 503, 404])[1 + g % 7]
       FROM generate_series(1, 60000) g`,
    [boards, AS_OF],
  );
  await q(
    `INSERT INTO counters (day, kind, key, n)
     SELECT ($1::timestamptz - d * interval '1 day')::date, 'view', r, 10 + d FROM generate_series(0, 399) d, unnest(ARRAY['europe','north-america','asia','latin-america','middle-east-africa','oceania']) r`,
    [AS_OF],
  );
  await q(`INSERT INTO counters (day, kind, key, n) SELECT ($1::timestamptz - (g % 400) * interval '1 day')::date, 'click', 'p' || g, 1 FROM generate_series(1, 4000) g ON CONFLICT DO NOTHING`, [AS_OF]);
  await q(`INSERT INTO counters (day, kind, key, n) SELECT ($1::timestamptz - (g % 400) * interval '1 day')::date, 'alert', md5(g::text), 1 FROM generate_series(1, 1000) g ON CONFLICT DO NOTHING`, [AS_OF]);
  await q(`INSERT INTO model_spend (provider_period, billed_usd, reserved_usd, calls) VALUES ('2026-11', 1.5, 0, 1000), ('2026-12', 0.5, 0.3, 2000)`);
  await q(`INSERT INTO attempts (attempt_id, provider_period, kind, state, billed_usd, created_at, settled_at) SELECT gen_random_uuid(), '2026-12', 'core', 'settled', 0.0001, $1::timestamptz - g * interval '5 minutes', $1::timestamptz - g * interval '5 minutes' FROM generate_series(1, 3000) g`, [AS_OF]);
  await q(
    `INSERT INTO attempts (attempt_id, provider_period, kind, state, created_at) SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '2026-12', 'optional', 'uncertain', $1::timestamptz - (g + 2) * interval '1 hour' FROM generate_series(1, 5) g`,
    [AS_OF],
  );
  await q(`INSERT INTO reservations (attempt_id, provider_period, kind, amount_usd, created_at) SELECT attempt_id, provider_period, kind, 0.06, created_at FROM attempts WHERE state = 'uncertain'`);
  await q(`INSERT INTO reservations (attempt_id, provider_period, kind, amount_usd, created_at, released_at) SELECT attempt_id, provider_period, kind, 0.0001, created_at, settled_at FROM attempts WHERE state = 'settled'`);
  await rig.setActive(LABEL);
  await q('ANALYZE');
}

beforeAll(async () => {
  rig = await createSnapshotRig();
  await rig.reset();
  await seed();
}, 300_000);
afterAll(async () => {
  if (process.env.REPORT_VOLUME_REPORT !== undefined) writeFileSync(process.env.REPORT_VOLUME_REPORT, `${JSON.stringify(measured, null, 2)}\n`);
  await rig?.close();
});

type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; Plans?: PlanNode[] };
const nodes = (plan: PlanNode): PlanNode[] => [plan, ...(plan.Plans ?? []).flatMap(nodes)];
const seqScans = (plan: PlanNode): string[] => nodes(plan).filter((node) => node['Node Type'] === 'Seq Scan').map((node) => node['Relation Name'] ?? '?');
const indexes = (plan: PlanNode): string[] => nodes(plan).flatMap((node) => (node['Index Name'] === undefined ? [] : [node['Index Name']]));
const outline = (plan: PlanNode): string => nodes(plan).map((node) => `${node['Node Type']}${node['Relation Name'] === undefined ? '' : ` on ${node['Relation Name']}`}${node['Index Name'] === undefined ? '' : ` using ${node['Index Name']}`}`).join(' > ');

/** Tables that are small by construction (one row per board at most, or a handful of rows) and may be read whole. */
const SMALL = new Set(['boards', 'visibility_settings', 'active_policy_version', 'policy_activations', 'model_spend', 'attempts', 'reservations', 'robots_cache', 'ats_terms', 'pg_class', 'pg_namespace']);

describe('the report at volume', () => {
  test('the data is what the test says it is', async () => {
    const n = async (sql: string) => Number((await rig.session.query(sql)).rows[0]?.n);
    expect(await n(`SELECT count(*)::int AS n FROM visible_postings`)).toBe(VISIBLE);
    expect(await n(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'closed'`)).toBe(CLOSED);
    expect(await n(`SELECT count(*)::int AS n FROM fetches`)).toBe(60_000);
    expect(await n(`SELECT count(*)::int AS n FROM counters WHERE kind = 'click'`)).toBe(4000);
  }, 120_000);

  test('every statement of the report, with the plan the planner picks at this size: no sequential read of a big table except the view and the first-seen count', async () => {
    const statements: { text: string; values: unknown[] | undefined }[] = [];
    const client: ReportClient = {
      query: (text, values) => {
        statements.push({ text, values });
        return rig.session.query(text, values) as never;
      },
    };
    // row D27a: one source is OFF, so the statement that counts the open postings on the boards of switched-off sources is among the statements the plan check reads (it is not issued when every source is on)
    await rig.session.query(`UPDATE ats_terms SET enabled = false, disabled_at = $1::timestamptz, disabled_reason = 'volume test' WHERE ats = 'personio'`, [AS_OF]);
    try {
    const before = await digestEverything(rig.session);
    const started = performance.now();
    const input = await loadReportInput(client, { now: NOW, monthlyCostEur: 3.5 });
    const elapsedMs = Math.round(performance.now() - started);
    expect(await digestEverything(rig.session)).toEqual(before);
    for (const section of [input.engagement, input.boards, input.fetches, input.postings, input.money, input.retention, input.policy]) expect(section.ok, JSON.stringify(section)).toBe(true);
    expect(statements.length).toBeLessThanOrEqual(HEALTHY_STATEMENTS);
    measured.loaderMs = elapsedMs;
    measured.statements = statements.length;
    expect(elapsedMs).toBeLessThan(20_000);

    const plans: Record<string, unknown> = {};
    await rig.session.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await rig.session.query(`SET LOCAL TIME ZONE 'UTC'`);
      await rig.session.query(`SET LOCAL jb.as_of = '${AS_OF}'`);
      for (const { text, values } of statements) {
        if (!/^\s*(SELECT|WITH)/.test(text)) continue;
        const result = await rig.session.query(`EXPLAIN (FORMAT JSON) ${text}`, values);
        const plan = (result.rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] })['QUERY PLAN'][0]!.Plan;
        const name = /FROM visible_postings/.test(text)
          ? 'visible_view'
          : /FROM counters/.test(text) && /count\(DISTINCT key\)/.test(text)
            ? 'counters_week'
            : /FROM counters/.test(text)
              ? 'counters_month'
              : /FROM fetches f JOIN boards b/.test(text) && /GROUP BY 1, 2, 3, 4, 5/.test(text)
                ? 'fetches_weeks'
                : /FROM fetches f JOIN boards b/.test(text)
                  ? 'fetches_last_24h'
                  : /first_seen_at >= \$1::timestamptz AND first_seen_at < \$3/.test(text)
                    ? 'postings_counts'
                    : /FROM boards GROUP BY ats, tier/.test(text)
                      ? 'boards_tiers'
                      : /FROM attempts a JOIN reservations r/.test(text)
                        ? 'holds'
                        : /UNION ALL/.test(text) && /model_spend/.test(text)
                          ? 'spend_status'
                          : /pg_class/.test(text)
                            ? 'catalog'
                            : /FROM boards/.test(text)
                              ? 'boards_other'
                              : `other:${text.trim().slice(0, 40)}`;
        const scans = seqScans(plan);
        plans[`${name}#${Object.keys(plans).length}`] = { outline: outline(plan), seqScans: scans, indexes: indexes(plan) };
        if (name === 'visible_view') continue; // a full read of the visible set, by definition (the snapshot builder reads the same rows)
        if (name === 'postings_counts') {
          // the ONE accepted scan: `first_seen_at` has no index; the closed branch must still use the partial index
          expect(scans.filter((relation) => relation !== 'postings')).toEqual([]);
          expect(indexes(plan)).toContain('postings_closed_at_idx');
          continue;
        }
        for (const relation of scans) expect(SMALL.has(relation), `${name}: a sequential scan of ${relation} in ${outline(plan)}`).toBe(true);
        if (name === 'fetches_weeks' || name === 'fetches_last_24h') expect(indexes(plan), name).toContain('fetches_started_at_idx');
        if (name === 'counters_week' || name === 'counters_month') expect(indexes(plan), name).toContain('counters_pk');
      }
    } finally {
      await rig.session.query('ROLLBACK');
    }
    measured.plans = plans;
    expect(Object.keys(plans).some((key) => key.startsWith('postings_counts'))).toBe(true);
    expect(Object.keys(plans).some((key) => key.startsWith('fetches_weeks'))).toBe(true);
    expect(Object.keys(plans).some((key) => key.startsWith('counters_week'))).toBe(true);
    // the open-postings count of the switched-off source ran, probed each board through the index of postings, and read no big table whole (the loop above checked every plan)
    expect(statements.some((entry) => /CROSS JOIN LATERAL \(SELECT count\(\*\)::int AS n FROM postings p/.test(entry.text))).toBe(true);
    const lateral = Object.entries(plans).find(([, plan]) => (plan as { indexes: string[] }).indexes.includes('postings_board_id_lifecycle_idx'));
    expect(lateral, 'a plan that uses postings_board_id_lifecycle_idx').toBeDefined();
    expect(input.boards.ok && input.boards.data.switches.find((row) => row.ats === 'personio')).toMatchObject({ enabled: false, openPostings: expect.any(Number) });
    } finally {
      await rig.session.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = 'personio'`);
    }
  }, 120_000);

  test('a repeat with the same clock gives the same input; the counts are the tables', async () => {
    const first = await loadReportInput(rig.session, { now: NOW });
    const second = await loadReportInput(rig.session, { now: NOW });
    // Every section but `retention` is equal byte for byte. `retention` (the `growth` figures, the biggest tables and the database size) reads row estimates and sizes from the live catalog,
    // outside the read snapshot: any write or autovacuum between the two loads moves them (backlog 243 d). Its SHAPE is still compared: the same ok flags, the same keys at every level,
    // the same tables in `growth` and the same capped host count (a count of rows, not an estimate).
    const { retention: firstRetention, ...firstRest } = first;
    const { retention: secondRetention, ...secondRest } = second;
    expect(JSON.stringify(secondRest)).toBe(JSON.stringify(firstRest));
    if (!firstRetention.ok || !secondRetention.ok) throw new Error('the retention section failed');
    const shape = (section: typeof firstRetention.data) => ({
      keys: Object.keys(section).sort(),
      growthKeys: Object.keys(section.growth).sort(),
      growthTables: section.growth.tables.map((table) => [table.name, Object.keys(table).sort()]),
      robotsCacheHosts: section.growth.robotsCacheHosts,
      biggestKeys: section.biggest.map((table) => Object.keys(table).sort()).slice(0, 1),
      databaseBytesIsNumber: Number.isFinite(section.databaseBytes),
    });
    expect(shape(secondRetention.data)).toEqual(shape(firstRetention.data));
    if (!first.postings.ok || !first.fetches.ok || !first.boards.ok) throw new Error('a section failed');
    expect(first.postings.data.visible).toBe(VISIBLE);
    expect(first.postings.data.closedStillClosed.current).toBeGreaterThan(0);
    const oracle = Number((await rig.session.query(`SELECT count(*)::int AS n FROM fetches WHERE started_at >= $1::timestamptz - interval '168 hours' AND started_at < $1::timestamptz`, [AS_OF])).rows[0]?.n);
    expect(first.fetches.data.rows.filter((row) => row.window === 'current').reduce((sum, row) => sum + row.n, 0)).toBe(oracle);
    expect(first.boards.data.unreachable.reduce((sum, row) => sum + row.failing, 0)).toBe(VISIBLE / PER_BOARD / 50);
  });
});
