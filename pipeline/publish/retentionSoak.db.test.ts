// Row D14b-4, AC-PUB-23: a month of simulated publishes (31 days at 12 a day = 372 runs; 3 days by default, the whole month only with `JB_SOAK=1`) through the REAL publisher, ledger, sweep
// and audit on a real local PostgreSQL and the fakes, with the churn of the design scaled to the size of the test (design 4.6: 150 new and 50 changed details a day against `ROLLING_MAX` 400 and
// `PACK_MAX` 400; here 15 new and 5 changed against 40 and 40: the same half-full day). Retention is ON: the sweep runs on the first run after 03:00 UTC, the audit weekly.
//   - the counted advanced operations (puts and lists; deletes are NOT counted, S2b) equal what the fake Blob saw and stay at or under 900; the figure WITH deletes counted is reported too;
//   - the storage the ledger estimates stays bounded: no file older than about two days is left unswept;
//   - every file a served generation, a generation served within 24 h, or one of the last 3 fenced references is never deleted: asserted after every sweep and after every day, against an independent
//     reading of the rule, never against the sweep's own query.
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { LABEL, HOUR } from '../snapshot/testing/rig.ts';
import { pointerSchema } from '../../lib/data/schema.ts';
import { runRetention } from './retention.ts';
import { assertNoWrongPointer, createPublishRig, type PublishRig } from './testing/publishRig.ts';

const record = (text: string): void => {
  console.log(text);
  if (process.env.SNAPSHOT_MEASUREMENTS) appendFileSync(process.env.SNAPSHOT_MEASUREMENTS, `${text}\n`);
};

let rig: PublishRig;
beforeAll(async () => {
  rig = await createPublishRig();
});
afterAll(async () => {
  await rig?.close();
});

const DAYS = process.env.JB_SOAK === '1' ? 31 : 3;
const RUNS = DAYS * 12;

/** The files the rule says nobody may delete NOW, read independently of the sweep's own query: the generation served now, any served within 24 h, the last 3 fenced. */
async function assertProtectedFilesExist(where: string): Promise<number> {
  const at = rig.clock.now();
  const rows = (
    await rig.snap.session.query(
      `WITH last_fenced AS (SELECT g FROM snapshot_generations WHERE fenced_at IS NOT NULL ORDER BY fenced_at DESC, g DESC LIMIT 3),
            protected AS (SELECT g FROM last_fenced UNION SELECT g FROM snapshot_generations WHERE state = 'served' AND (superseded_at IS NULL OR superseded_at > $1::timestamptz - interval '24 hours'))
       SELECT DISTINCT r.g, b.path, b.state FROM snapshot_blob_refs r JOIN protected p ON p.g = r.g JOIN snapshot_blobs b ON b.path = r.path`,
      [at],
    )
  ).rows;
  for (const row of rows) {
    expect(row.state, `${where}: generation ${row.g} references ${row.path}`).toBe('uploaded');
    expect(rig.blob.files.has(String(row.path)), `${where}: generation ${row.g} references a file that is not in Blob`).toBe(true);
  }
  return rows.length;
}

describe(`${DAYS} days of publishes at 12 a day, with the sweep and the audit`, () => {
  test(`${RUNS} runs: every one is served, the counted operations stay at or under 900, nothing referenced is ever deleted, the storage stays bounded`, async () => {
    const LIMITS = { packMax: 40, rollingMax: 40 };
    const INITIAL = 200;
    const NEW_PER_DAY = 15;
    const CHANGED_PER_DAY = 5;
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= INITIAL; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
    const start = Date.parse('2026-12-25T00:00:00.000Z');
    let nextId = INITIAL + 1;
    let served = 0;
    let sweeps = 0;
    let audits = 0;
    let deletedTotal = 0;
    let maxStorage = 0;
    let maxCores = 0;
    let checks = 0;
    for (let day = 0; day < DAYS; day += 1) {
      for (let slot = 0; slot < 12; slot += 1) {
        await rig.setTime(new Date(start + (day * 12 + slot) * 2 * HOUR).toISOString());
        if (slot === 0 && day > 0) {
          for (let i = 0; i < NEW_PER_DAY; i += 1) {
            await rig.snap.addPosting({ id: nextId, boardId: 10 });
            nextId += 1;
          }
          for (let i = 0; i < CHANGED_PER_DAY; i += 1) {
            const id = 1 + ((day * CHANGED_PER_DAY + i) % (nextId - 1));
            await rig.snap.session.query(`UPDATE postings SET ats_posted_at = ats_posted_at - interval '1 minute' WHERE id = $1`, [id]);
          }
        }
        const result = await rig.run({ options: { limits: LIMITS, retention: true } });
        expect(result.outcome, `day ${day} slot ${slot}: ${result.reason ?? ''}`).toBe('served');
        expect(result.exitCode, `day ${day} slot ${slot}`).toBe(0);
        expect(result.retention?.sweep?.failed ?? null).toBeNull();
        expect(result.retention?.audit?.outcome === 'incident' || result.retention?.audit?.outcome === 'failed').toBe(false);
        served += 1;
        if (result.retention?.sweep?.status === 'ran') {
          sweeps += 1;
          deletedTotal += result.retention.sweep.deleted.length;
          // the first run after 03:00 UTC: slot 2 (04:00)
          expect(slot, `the sweep of day ${day} ran at slot ${slot}`).toBe(2);
          checks += await assertProtectedFilesExist(`day ${day} right after the sweep`);
        }
        if (result.retention?.audit?.status === 'ran') {
          audits += 1;
          // the audit finds a ledger that matches Blob exactly: nothing unknown, nothing missing, nothing to give back
          expect(result.retention.audit).toMatchObject({ outcome: 'ok', orphans: [], missing: [], resurrected: [], outsideLayout: [] });
        }
      }
      // the end of the day
      checks += await assertProtectedFilesExist(`end of day ${day}`);
      await assertNoWrongPointer(rig, null);
      const live = (await rig.snap.session.query(`SELECT coalesce(sum(bytes), 0)::bigint AS bytes FROM snapshot_blobs WHERE state <> 'deleted'`)).rows[0];
      maxStorage = Math.max(maxStorage, Number(live?.bytes));
      const cores = [...rig.blob.files.keys()].filter((path) => path.includes('/core/')).length;
      maxCores = Math.max(maxCores, cores);
      // nothing older than 49 h that the rule allows to delete is left in the ledger at the end of a day (the sweep is daily: at most about 48 h)
      expect((await rig.ledger.sweepCandidates({ now: rig.clock.now(), graceMs: 49 * HOUR })).map((candidate) => candidate.path), `day ${day}: stragglers`).toEqual([]);
      // the ledger and Blob agree file for file (a `deleted` row has no file, an `uploaded` row has one)
      const rows = (await rig.snap.session.query(`SELECT path, state FROM snapshot_blobs`)).rows;
      for (const row of rows) expect(rig.blob.files.has(String(row.path)), `${String(row.path)} (${String(row.state)})`).toBe(row.state !== 'deleted');
      expect(rows.filter((row) => row.state !== 'deleted').length).toBe(rig.blob.files.size);
    }
    expect(served).toBe(RUNS);
    const end = rig.clock.now();
    const window = await rig.ledger.blobWindow(end);
    const puts = rig.blob.count('put');
    const lists = rig.blob.count('list');
    const delPaths = rig.blob.calls.filter((call) => call.op === 'del').reduce((sum, call) => sum + call.paths.length, 0);
    record(`RETENTION SOAK ${DAYS} DAYS x 12 ${JSON.stringify({ members: nextId - 1, counted: window.advanced, puts, lists, deletes: delPaths, countedWithDeletes: window.advanced + delPaths, sweeps, audits, deletedTotal, maxStorageBytes: maxStorage, maxCoresInBlob: maxCores, protectedFileChecks: checks, blobsLeft: rig.blob.files.size })}`);
    expect(window.advanced).toBe(puts + lists); // every counted call is a call the fake saw
    expect(window.byOp.del).toBe(delPaths); // and every path of every `del`
    expect(window.byOp.head + window.byOp.get).toBe(0);
    expect(window.advanced).toBeLessThanOrEqual(900);
    expect(window.advanced + delPaths).toBeLessThanOrEqual(900); // deletes counted too
    expect(sweeps).toBe(DAYS); // once a day
    expect(audits).toBe(Math.ceil(DAYS / 7)); // weekly: the first run, then every 7 days
    expect(lists).toBe(audits);
    expect(deletedTotal).toBeGreaterThan(0);
    expect(maxCores).toBeLessThanOrEqual(12 * 2 + 4); // 24 h of grace, a day without a sweep, the last 3
    expect(rig.blob.count('head')).toBe(0);
    await assertNoWrongPointer(rig, null);
  }, 1_200_000);
});

// D14b-4-1: a Redis outage between the fence and the pointer update. The CAS fails for 30 h (the fence, the ledger and Blob work), so for 30 h Redis keeps serving a generation whose successors are
// fenced and, during the outage, no run gets past step 0. The sweep (the publisher's, and one called directly at every step as a stopped run would not) must never delete anything Redis serves
// now or served within the last 24 h, or any of the last 3 fenced generations reference. The rule is read here independently: from what the Redis fake held at every step, never from `superseded_at`.
describe('a Redis outage of 30 h across several publishes (the CAS fails, the fence works)', () => {
  test('nothing a Redis-served, a recently Redis-served or a last-3-fenced generation references is deleted, asserted after every step; the old generation is swept once its 24 h are over', async () => {
    await rig.reset();
    const LIMITS = { packMax: 20, rollingMax: 20 };
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= 60; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
    const start = Date.parse('2026-12-25T00:00:00.000Z');
    const OUTAGE_FROM = 24; // hours
    const OUTAGE_TO = OUTAGE_FROM + 30;
    const END = OUTAGE_TO + 52;
    let outage = false;
    rig.redis.onCommand = (command) => {
      if (outage && command.name === 'eval') throw new Error('redis unreachable');
    };
    // what Redis served and until when: the clock is constant inside a step, so a change seen after a step happened AT that step's instant
    const servedUntil = new Map<number, number | null>();
    let previousG: number | null = null;
    let nextId = 61;
    let lastServedBeforeOutage: number | null = null;
    let outageServed = 0;
    const outcomes: string[] = [];
    for (let hour = 0; hour <= END; hour += 2) {
      const at = start + hour * HOUR;
      outage = hour >= OUTAGE_FROM && hour < OUTAGE_TO;
      await rig.setTime(new Date(at).toISOString());
      if (hour % 24 === 0 && hour > 0) {
        for (let i = 0; i < 6; i += 1) {
          await rig.snap.addPosting({ id: nextId, boardId: 10 });
          nextId += 1;
        }
      }
      const result = await rig.run({ options: { limits: LIMITS, retention: true } });
      outcomes.push(result.outcome);
      // a stopped run does not retire anything in production (retention follows a served run); here the sweep and the audit also run on their own at every step
      await runRetention({ ledger: rig.ledger, blob: rig.blob, pointer: rig.redis, now: rig.clock.now });
      const currentG = rig.redis.current?.g ?? null;
      if (currentG !== previousG) {
        if (previousG !== null) servedUntil.set(previousG, at);
        if (currentG !== null) servedUntil.set(currentG, null);
        previousG = currentG;
      }
      if (outage) {
        expect(result.outcome === 'served', `hour ${hour}: nothing is served while the CAS is down`).toBe(false);
        outageServed += result.outcome === 'served' ? 1 : 0;
      } else if (hour === OUTAGE_FROM - 2) {
        lastServedBeforeOutage = currentG;
      }

      // ---- the invariant, read independently of the sweep ----
      const protectedGs = new Set<number>();
      for (const [g, until] of servedUntil) if (until === null || at - until < 24 * HOUR) protectedGs.add(g);
      const lastFenced = (await rig.snap.session.query(`SELECT g::int AS g FROM snapshot_generations WHERE fenced_at IS NOT NULL ORDER BY fenced_at DESC, g DESC LIMIT 3`)).rows;
      for (const row of lastFenced) protectedGs.add(Number(row.g));
      for (const g of protectedGs) {
        const refs = (await rig.snap.session.query(`SELECT b.path, b.state FROM snapshot_blob_refs r JOIN snapshot_blobs b ON b.path = r.path WHERE r.g = $1`, [g])).rows;
        const core = (await rig.snap.session.query(`SELECT core_path, state FROM snapshot_generations WHERE g = $1`, [g])).rows[0];
        for (const ref of [...refs, ...(core === undefined ? [] : [{ path: core.core_path, state: 'uploaded' }])]) {
          expect(rig.blob.files.has(String(ref.path)), `hour ${hour}: generation ${g} is protected and its file ${String(ref.path)} is gone`).toBe(true);
          if (core === undefined || ref.path !== core.core_path) expect(ref.state, `hour ${hour}: generation ${g}`).toBe('uploaded');
        }
      }
      // the pointer Redis holds is readable: its core and every pack it lists are in Blob and hash to their names
      if (rig.redis.current !== null) {
        pointerSchema.parse(JSON.parse(rig.redis.current.json));
        await assertNoWrongPointer(rig, null);
      }
    }
    expect(outageServed).toBe(0);
    expect(lastServedBeforeOutage).not.toBeNull();
    // Redis served that generation until the outage ended; 52 h later its files are old news and the sweep has deleted its core
    const old = String((await rig.snap.session.query(`SELECT core_path FROM snapshot_generations WHERE g = $1`, [lastServedBeforeOutage])).rows[0]?.core_path);
    expect((await rig.snap.session.query(`SELECT state FROM snapshot_blobs WHERE path = $1`, [old])).rows).toEqual([{ state: 'deleted' }]);
    expect(rig.blob.files.has(old)).toBe(false);
    expect(outcomes.filter((outcome) => outcome === 'served').length).toBeGreaterThan(20);
    rig.redis.onCommand = null;
  }, 600_000);
});
