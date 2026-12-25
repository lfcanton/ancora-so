// Row D14a, part E: the five RECORDED real feeds (Greenhouse, Lever, Ashby, Recruitee, Personio: `docs/briefs/row-d7-samples` to `row-d8d-samples`) are ingested through the
// REAL runner into a scratch local database (fake `fetch`, no network), the rules version is activated as the D10c tests do, and a generation is built from what the view
// shows. A MEASUREMENT, not a precision or recall claim: it prints counts per ATS, published against held out (and why), cards, bytes per file and per posting, and the facets.
import { appendFileSync } from 'node:fs';
import { allRolesFilters } from '../../lib/filters/index.ts';
import { getJob, getResults } from '../../lib/data/index.ts';
import { countCards } from '../clustering/counts.ts';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { seedGeoCities } from '../../db/seedGeo.ts';
import { createRig, LABEL, MINUTE, type Rig } from '../runner/testing/rig.ts';
import { FEED_BOARDS } from '../runner/testing/feeds.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { buildGeneration } from './build.ts';
import { createMemoryStore } from './store.ts';
import { loadSource } from './testing/source.ts';
import { sha256Hex } from './canonical.ts';
import type { SnapshotDb } from './types.ts';

/** Prints a measurement and, when `SNAPSHOT_MEASUREMENTS` names a file, appends it there (a passing test's console output is not shown by the runner). */
const record = (text: string): void => {
  console.log(text);
  if (process.env.SNAPSHOT_MEASUREMENTS) appendFileSync(process.env.SNAPSHOT_MEASUREMENTS, `${text}\n`);
};

let rig: Rig;
beforeAll(async () => {
  rig = await createRig();
  await seedGeoCities(rig.session);
}, 120_000);
afterAll(async () => {
  await rig?.close();
});

describe('the real recorded feeds through the runner and the snapshot builder', () => {
  test('counts per ATS, published against held out and why, cards, bytes per file and per posting, the facets', async () => {
    await rig.reset();
    for (const [index, feed] of FEED_BOARDS.entries()) {
      await rig.addCompany(index + 1);
      await rig.addBoard({ id: index + 1, feed });
      Object.assign(rig.routes, feed.routes());
    }
    await rig.setActive(LABEL);
    const summary = await rig.shard({ runId: 'real-1', maxBoards: 10 }, rig.deps({ mappers: [rulesMapper] }));
    expect(summary).toMatchObject({ claimed: 5, committed: 5, failed: [] });
    await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex(), mapper: rulesMapper });
    const asOf = new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString();
    await rig.session.query(`SELECT set_config('jb.as_of', $1, false)`, [asOf]);
    const db: SnapshotDb = {
      async connect() {
        const client = await rig.pool.connect();
        await client.query(`SELECT set_config('jb.as_of', $1, false)`, [asOf]);
        return client as never;
      },
    };
    const store = createMemoryStore();
    const report = await buildGeneration({ db, store, clock: () => performance.now() });
    const source = await loadSource(store, report.g); // hash-checked, every blob through the strict schemas

    const viewByAts = (await rig.rows(`SELECT source, count(*)::int AS n FROM visible_postings GROUP BY source ORDER BY source`)).map((row) => `${row.source}:${row.n}`);
    const totalPosted = FEED_BOARDS.reduce((sum, feed) => sum + feed.postings, 0);
    const bytesOfGeneration = Object.values(report.files).reduce((sum, file) => sum + file.bytes, 0);
    const detailBytes = report.bytesWritten - bytesOfGeneration;
    const measurement = {
      postingsInFeeds: totalPosted,
      viewRows: report.viewRows,
      published: report.postings,
      heldOut: report.heldOut,
      heldOutShare: report.viewRows === 0 ? 0 : Number(((report.viewRows - report.postings) / report.viewRows).toFixed(3)),
      perSource: report.perSource,
      viewByAts,
      cards: report.cards,
      dropped: report.dropped,
      mapped: report.mapped,
      unknownCounts: report.unknownCounts,
      bytesPerFile: Object.fromEntries(Object.entries(report.files).map(([path, file]) => [path, file.bytes])),
      detailBytes,
      bytesPerPosting: report.postings === 0 ? 0 : Math.round(report.bytesWritten / report.postings),
      writes: report.writes,
      facets: {
        total: source.results.facets.total,
        levels: source.results.facets.levels.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        modes: source.results.facets.modes.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        types: source.results.facets.types.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        countries: source.results.facets.countries.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        cities: source.results.facets.cities.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        roles: source.results.facets.roles.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        sources: source.results.facets.sources.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        regions: source.results.facets.regions.filter((o) => o.count > 0).map((o) => `${o.value}:${o.count}`),
        salary: source.results.facets.salary,
      },
      companies: source.companies.companies.map((company) => ({ boards: company.boards.map((board) => `${board.ats}:${board.tier}:${board.cadence}`) })),
      health: Object.keys(source.health.sources),
      statements: report.statements,
      durationsMs: report.durationsMs,
    };
    record(`REAL SAMPLE GENERATION ${JSON.stringify(measurement)}`);

    expect(report.viewRows).toBe(report.postings + Object.values(report.heldOut).reduce((a, b) => a + b, 0));
    expect(report.viewRows).toBeGreaterThan(0);
    // D14c, measured: all 4 real in-scope postings of the samples have a resolved city, so before and after the rule "a remote role with no city is published" the counts are the
    // same: 0 held out as `noLocation`, 4 published, none of them with an empty location list.
    expect(report.heldOut.noLocation).toBe(0);
    expect(source.results.rows.filter((row) => row.locations.length === 0)).toHaveLength(0);
    expect(source.results.rows).toHaveLength(report.postings);
    expect(Object.keys(source.details)).toHaveLength(report.postings);
    expect(JSON.stringify(report)).not.toMatch(/https?:/);
    for (const [path, file] of Object.entries(report.files)) expect(sha256Hex((await store.get(path)) as Uint8Array)).toBe(file.sha256);

    // the same data a second time: byte-identical, every detail blob reused
    const again = await buildGeneration({ db, store, clock: () => performance.now() });
    expect(again).toMatchObject({ detailsWritten: 0, detailsReused: report.postings });
    expect(again.files[`g${again.g}/results.json`]?.sha256).toBe(report.files[`g${report.g}/results.json`]?.sha256);
  }, 300_000);

  test('D14a-1: the real Greenhouse board with its receipt 4:59, exactly 5:00 and 5:01 ahead of the cut: the writer and the web reader agree on what is verified', async () => {
    const asOf = new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString();
    const db: SnapshotDb = {
      async connect() {
        const client = await rig.pool.connect();
        await client.query(`SELECT set_config('jb.as_of', $1, false)`, [asOf]);
        return client as never;
      },
    };
    const SKEW = 5 * MINUTE;
    const visibleCards = async (): Promise<number> => countCards(rig.session as never);
    for (const [offset, expectedCards] of [[SKEW - 1000, 4], [SKEW, 4], [SKEW + 1000, 0]] as const) {
      await rig.session.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE ats = 'greenhouse'`, [new Date(Date.parse(asOf) + offset).toISOString()]);
      const store = createMemoryStore();
      const report = await buildGeneration({ db, store, clock: () => performance.now() });
      const source = await loadSource(store, report.g);
      const web = getResults({ filters: allRolesFilters() }, { now: asOf, source });
      if (web.status !== 'ok') throw new Error(web.status);
      const verified = (await rig.rows(`SELECT count(DISTINCT coalesce(cluster_key, 'u' || posting_id::text))::int AS n FROM visible_postings WHERE verified_at <= $1::timestamptz + interval '5 minutes'`, [asOf]))[0]?.n;
      // the view still shows all four (it has no skew rule); the snapshot and the reader hold the verified subset only
      expect(await visibleCards(), `view at +${offset} ms`).toBe(4);
      expect(verified, `verified subset at +${offset} ms`).toBe(expectedCards);
      expect(report.cards).toBe(verified);
      expect(web.data.facets.total).toBe(verified);
      expect(web.data.rows).toHaveLength(verified as number);
      expect(source.results.facets.total).toBe(verified);
      expect(report.heldOut.receiptAhead).toBe(expectedCards === 0 ? 4 : 0);
      expect(web.data.earliest_expires_at === null).toBe(expectedCards === 0);
    }
  }, 300_000);

  test('D14a-3 (re-check): the closure TTL is ELAPSED time, so under a session time zone with a clock change the tombstone and the known id still appear and disappear together (Europe/Madrid, 2027-03-28 spring forward and 2027-10-31 autumn change, real Greenhouse closure)', async () => {
    const week = 7 * 24 * 60 * MINUTE;
    const first = (await rig.rows(`SELECT posting_id FROM visible_postings ORDER BY posting_id LIMIT 1`))[0]?.posting_id as string;
    expect(first).toBeDefined();
    const zones = (await rig.rows(`SELECT name FROM pg_timezone_names WHERE name = 'Europe/Madrid'`)).length;
    expect(zones).toBe(1);
    // Cuts two days after the change, so that "seven local calendar days back" is not "168 elapsed hours back": 167 h across the spring change, 169 h across the autumn one.
    for (const cut of ['2027-03-30T12:00:00.000Z', '2027-11-02T12:00:00.000Z']) {
      for (const [offset, inside] of [[week - 1000, true], [week, true], [week + 1000, false]] as const) {
        const db: SnapshotDb = {
          async connect() {
            const client = await rig.pool.connect();
            await client.query(`SELECT set_config('jb.as_of', $1, false), set_config('TimeZone', 'Europe/Madrid', false)`, [cut]);
            return client as never;
          },
        };
        await rig.session.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL WHERE id = $1`, [first]);
        await rig.session.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE ats = 'greenhouse'`, [new Date(Date.parse(cut) - 60 * MINUTE).toISOString()]);
        const store = createMemoryStore();
        const one = await buildGeneration({ db, store, clock: () => performance.now() });
        expect(one.postings, `${cut} the whole sample is published first`).toBe(4);
        await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = $2`, [new Date(Date.parse(cut) - offset).toISOString(), first]);
        const two = await buildGeneration({ db, store, clock: () => performance.now() });
        const source = await loadSource(store, two.g);
        const tombstone = source.tombstones.entries.some((entry) => entry.id === first);
        const known = source.manifest.known_ids.some((entry) => entry.id === first && entry.state === 'closed');
        const where = `cut ${cut}, closed ${offset} ms before`;
        expect([tombstone, known], where).toEqual([inside, inside]);
        expect(getJob(first, { now: cut, source }).status, where).toBe(inside ? 'closed' : 'notFound');
        expect(two.policy.activeLabel, where).toBe(LABEL); // the fence is time-zone proof too: no false policy_moved
      }
    }
    await rig.session.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL WHERE id = $1`, [first]);
  }, 300_000);
});
