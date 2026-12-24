// Row D14a, (xi): scale. A 5,000 and a 100,000 posting company set inserted DIRECTLY (not through the adapters) on a real local PostgreSQL; the builder runs over a FILE store
// in a scratch directory. The numbers (time, peak heap, statements, the plan of the keyset read on the view) are printed for the report; the assertions are upper bounds on
// the SHAPE: statements per batch (never per posting), heap that does not hold the result set twice, and the plan of the view.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { BATCH_SQL } from './cut.ts';
import { createFileStore } from './fsStore.ts';
import { AMSTERDAM, BERLIN, LONDON, NEW_YORK } from './testing/rows.ts';
import { AS_OF, LABEL, createSnapshotRig, type SnapshotRig } from './testing/rig.ts';

/** Prints a measurement and, when `SNAPSHOT_MEASUREMENTS` names a file, appends it there (a passing test's console output is not shown by the runner). */
const record = (text: string): void => {
  console.log(text);
  if (process.env.SNAPSHOT_MEASUREMENTS) appendFileSync(process.env.SNAPSHOT_MEASUREMENTS, `${text}\n`);
};

let rig: SnapshotRig;
beforeAll(async () => {
  rig = await createSnapshotRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});

const PER_BOARD = 25;
const ROLES = `ARRAY['product','uxui','interaction','research','content','systems','service','ops']`;
const LEVELS = `ARRAY['junior','mid','senior','staff','principal','manager','head','director_plus']`;
const MODES = `ARRAY['onsite','hybrid','remote']`;
const CITIES = `ARRAY[${BERLIN}, ${LONDON}, ${NEW_YORK}, ${AMSTERDAM}]`;
const COUNTRIES = `ARRAY['DE','GB','US','NL']`;
const META = JSON.stringify(Object.fromEntries(['seniority', 'track', 'employment_type', 'work_mode', 'remote_regions', 'remote_countries', 'countries', 'city_ids', 'salary'].map((key) => [key, { source: 'rule', confidence: 0.9, via: 'structured', rules: [] }])));

/** `n` open, classified, visible postings on `n / 25` boards of as many companies; every 7th posting shares a card with the same board's next one. Plain SQL set operations. */
async function insertCompanySet(n: number): Promise<number> {
  const boards = Math.ceil(n / PER_BOARD);
  await rig.session.query(`INSERT INTO companies (id, name, canonical_domain, industry) SELECT g, 'Company ' || g, 'c' || g || '.example', 'Fintech' FROM generate_series(1, $1) g`, [boards]);
  await rig.session.query(
    `INSERT INTO boards (id, company_id, ats, slug, host, tier, last_healthy_fetch_at)
     SELECT g, g, (ARRAY['greenhouse','lever','ashby','recruitee','personio'])[1 + g % 5], 'b' || g, 'h' || (g % 5) || '.example', 'active', $2::timestamptz - interval '1 hour' FROM generate_series(1, $1) g`,
    [boards, AS_OF],
  );
  await rig.session.query(
    `INSERT INTO postings (id, board_id, external_id, url, apply_url, title_raw, desc_excerpt, desc_hash, input_hash, first_seen_at, ats_posted_at, cluster_key)
     SELECT g, 1 + (g - 1) / $2, 'e' || g, 'https://boards.example.com/p/' || g, 'https://boards.example.com/p/' || g || '/apply', 'Product Designer ' || g, 'text', md5('d'), md5(g::text) || md5(g::text || 'x'),
            $3::timestamptz - (g % 700) * interval '1 hour', $3::timestamptz - (g % 500) * interval '1 hour',
            CASE WHEN g % 7 = 0 AND (g % $2) <> 0 THEN 'c' || g WHEN g % 7 = 1 AND g > 1 AND ((g - 1) % $2) <> 0 THEN 'c' || (g - 1) END
     FROM generate_series(1, $1) g`,
    [n, PER_BOARD, AS_OF],
  );
  await rig.session.query(
    `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, seniority, employment_type, work_mode, countries, city_ids, salary_min, salary_max, salary_currency, salary_period, field_meta)
     SELECT g, $2, md5(g::text) || md5(g::text || 'x'), 'classified', 'design', (${ROLES})[1 + g % 8], 0.9, (${LEVELS})[1 + g % 8], 'full_time', (${MODES})[1 + g % 3],
            ARRAY[(${COUNTRIES})[1 + g % 4]], ARRAY[(${CITIES})[1 + g % 4]], 50000 + (g % 50) * 1000, 70000 + (g % 50) * 1000, 'EUR', 'year', $3::jsonb
     FROM generate_series(1, $1) g`,
    [n, LABEL, META],
  );
  await rig.session.query(`ANALYZE companies, boards, postings, classifications`);
  await rig.setActive(LABEL);
  return boards;
}

const explain = async (analyze: boolean, after: number): Promise<string> =>
  (await rig.session.query(`EXPLAIN (${analyze ? 'ANALYZE, BUFFERS, ' : ''}FORMAT TEXT) ${BATCH_SQL.replace('$1::bigint', String(after)).replace('$2::bigint', String(after + 2000))}`)).rows.map((row) => row['QUERY PLAN'] as string).join('\n');

async function measure(n: number): Promise<Record<string, unknown>> {
  await rig.reset();
  const boards = await insertCompanySet(n);
  const dir = await mkdtemp(join(tmpdir(), 'jb-snapshot-scale-'));
  try {
    const store = createFileStore(dir);
    let peakHeap = 0;
    let peakRss = 0;
    let batches = 0;
    const sample = (): void => {
      const usage = process.memoryUsage();
      peakHeap = Math.max(peakHeap, usage.heapUsed);
      peakRss = Math.max(peakRss, usage.rss);
    };
    const hooks = {
      afterBatch() {
        batches += 1;
        sample();
      },
      phase() {
        sample();
      },
    };
    const baseline = process.memoryUsage();
    rig.counted.reset();
    const started = performance.now();
    const report = await rig.build({ store, options: { batchSize: 2000 }, hooks });
    const ms = Math.round(performance.now() - started);
    const after = process.memoryUsage();
    sample();
    const peakHeapAfter = peakHeap;
    expect(report).toMatchObject({ viewRows: n, postings: n });
    const resultsBytes = report.files[`g${report.g}/results.json`]?.bytes ?? 0;
    const row = {
      n,
      boards,
      batches,
      ms,
      statements: report.statements,
      statementsPerBatch: Number((report.statements / batches).toFixed(2)),
      peakHeapDeltaMB: Math.round((peakHeapAfter - baseline.heapUsed) / 1_048_576),
      peakRssDeltaMB: Math.round((Math.max(peakRss, after.rss) - baseline.rss) / 1_048_576),
      resultsMB: Number((resultsBytes / 1_048_576).toFixed(1)),
      resultsBytesPerPosting: Math.round(resultsBytes / n),
      detailsBytesPerPosting: Math.round((report.bytesWritten - Object.values(report.files).reduce((sum, file) => sum + file.bytes, 0)) / n),
      writes: report.writes,
      cards: report.cards,
      durationsMs: report.durationsMs,
    };
    // the ROUTINE second build over a non-empty store: every detail is reused and the previous generation is read (D14a-4)
    peakHeap = 0;
    batches = 0;
    const secondBase = process.memoryUsage().heapUsed;
    rig.counted.reset();
    const second = await rig.build({ store, options: { batchSize: 2000 }, hooks });
    sample();
    const secondPeakMB = Math.round((peakHeap - secondBase) / 1_048_576);
    expect(second).toMatchObject({ detailsWritten: 0, detailsReused: n, previousGeneration: report.g });
    Object.assign(row, { secondPeakHeapDeltaMB: secondPeakMB, secondMs: second.durationsMs.total, secondStatements: second.statements });
    // never one statement per posting: a fixed number plus one per batch (the keyset read) and one per chunk of places (they are 4)
    expect(report.statements).toBeLessThanOrEqual(2 * batches + 25);
    expect(report.statements / n).toBeLessThan(0.05);
    return row;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('(xi) scale', () => {
  test('5,000 postings: time, heap, statements per batch, and the plan of the keyset read on the view', async () => {
    const row = await measure(5_000);
    record(`SCALE 5000 ${JSON.stringify(row)}`);
    const plan = await explain(true, 2500);
    record(`PLAN keyset batch of 2000 after posting 2500 (5,000 postings)\n${plan}`);
    expect(plan).toMatch(/Index Scan using postings_pkey on postings p/); // an id range of the primary key, never a scan of the whole table
    expect(Number(/Execution Time: ([0-9.]+) ms/.exec(plan)?.[1])).toBeLessThan(2_000);
    expect(row.statements).toBeLessThanOrEqual(2 * 3 + 25);
  }, 300_000);

  test('100,000 postings: bounded statements, bounded heap, the plan of the keyset read at the start, the middle and the end', async () => {
    const row = await measure(100_000);
    record(`SCALE 100000 ${JSON.stringify(row)}`);
    for (const after of [0, 50_000, 98_000]) {
      const plan = await explain(true, after);
      record(`PLAN keyset batch of 2000 after posting ${after} (100,000 postings)\n${plan}`);
      expect(plan).toMatch(/Index Scan using postings_pkey on postings p/);
      expect(plan).not.toMatch(/Seq Scan on (postings|classifications) /);
      expect(Number(/Execution Time: ([0-9.]+) ms/.exec(plan)?.[1])).toBeLessThan(2_000);
    }
    expect(row.statements).toBeLessThanOrEqual(2 * 50 + 25); // two statements per window of 2,000 (50 windows) plus the fixed statements
    // the result rows are held ONCE (about 100,000 objects): the heap must stay well under what two full copies of the 100,000 rows would take
    expect(row.peakHeapDeltaMB as number).toBeLessThan(900);
    // D14a-4: the ROUTINE second build over a non-empty store reads the previous generation from its compact index, never its 56 MB results: its peak stays within 100 MB of the first
    // build's (the first version parsed the whole previous results and measured 849 MB against 422 MB on this very data)
    expect(row.secondPeakHeapDeltaMB as number).toBeLessThan((row.peakHeapDeltaMB as number) + 100);
    expect(row.secondStatements as number).toBeLessThanOrEqual(2 * 50 + 30);
  }, 900_000);
});
