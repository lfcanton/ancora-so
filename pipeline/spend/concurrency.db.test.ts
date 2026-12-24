// Row D12, part B: atomic admission under contention, on a REAL local PostgreSQL. 50 parallel reserve calls on 8 connections against a cap that fits 7, 20 times; two "processes" (two pools)
// interleaving reserve, settle and uncertain; the ledger always equals the sum of the reservations. No provider, no network.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { markUncertain, reserve, settle, usdToMicro, type ReserveResult } from './index.ts';
import { ledger, one, OPTIONS, request, T0, createRig, usd, type SpendRig } from './testing/rig.ts';

let rig: SpendRig;
beforeAll(async () => {
  rig = await createRig(8);
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});

const PERIOD = '2026-12';

/** What the ledger says against what the rows say, for one period: the identities of the property test, asserted after every concurrent run. */
async function expectConsistent(period = PERIOD): Promise<{ billed: bigint; reserved: bigint }> {
  const row = await ledger(rig.session, period);
  const open = await one(rig.session, `SELECT COALESCE(SUM(amount_usd), 0)::text AS s FROM reservations WHERE provider_period = $1 AND released_at IS NULL`, [period]);
  const settled = await one(rig.session, `SELECT COALESCE(SUM(billed_usd), 0)::text AS s FROM attempts WHERE provider_period = $1 AND state = 'settled'`, [period]);
  expect(usdToMicro(String(row.reserved))).toBe(usdToMicro(String(open.s)));
  expect(usdToMicro(String(row.billed))).toBe(usdToMicro(String(settled.s)));
  return { billed: usdToMicro(String(row.billed)), reserved: usdToMicro(String(row.reserved)) };
}

describe('50 parallel reserves against a cap that fits 7', () => {
  test('core ($0.70 each, total cap $5): exactly 7 succeed, none over the cap, the ledger equals the sum of the reservations (20 repetitions)', async () => {
    for (let round = 0; round < 20; round += 1) {
      await rig.reset();
      const results = await Promise.all(Array.from({ length: 50 }, () => reserve(rig.pool, request('core', usd(0.7)), OPTIONS)));
      const admitted = results.filter((result) => result.ok);
      expect(admitted, `round ${round}`).toHaveLength(7);
      expect(results.filter((result) => !result.ok).every((result) => !result.ok && result.reason === 'total_cap'), `round ${round}`).toBe(true);
      const sum = admitted.reduce((total, result) => total + (result.ok ? result.reservedMicro : BigInt(0)), BigInt(0));
      const { reserved } = await expectConsistent();
      expect(reserved).toBe(sum);
      expect(reserved).toBe(usd(4.9));
      expect(Number((await one(rig.session, `SELECT COUNT(*)::int AS n FROM attempts`)).n)).toBe(7);
    }
  });

  test('optional ($0.28 each, optional cap $2): exactly 7 succeed (20 repetitions)', async () => {
    for (let round = 0; round < 20; round += 1) {
      await rig.reset();
      const results = await Promise.all(Array.from({ length: 50 }, () => reserve(rig.pool, request('optional', usd(0.28)), OPTIONS)));
      expect(results.filter((result) => result.ok), `round ${round}`).toHaveLength(7);
      expect(results.filter((result) => !result.ok).every((result) => !result.ok && result.reason === 'optional_cap')).toBe(true);
      expect((await expectConsistent()).reserved).toBe(usd(1.96));
    }
  });

  test('eval, per run ($0.07 each, run cap $0.50): exactly 7 per run, two runs in parallel get 7 each', async () => {
    for (let round = 0; round < 10; round += 1) {
      await rig.reset();
      const results = await Promise.all(Array.from({ length: 50 }, (_, index) => reserve(rig.pool, request('eval', usd(0.07), { runId: index % 2 === 0 ? 'run-a' : 'run-b' }), OPTIONS)));
      expect(results.filter((result) => result.ok), `round ${round}`).toHaveLength(14);
      const rows = (await rig.session.query(`SELECT run_id, COUNT(*)::int AS n FROM reservations GROUP BY run_id ORDER BY run_id`)).rows;
      expect(rows).toEqual([
        { run_id: 'run-a', n: 7 },
        { run_id: 'run-b', n: 7 },
      ]);
      await expectConsistent();
    }
  });

  test('all four caps at once under contention: mixed kinds never exceed total, optional or a run cap', async () => {
    for (let round = 0; round < 10; round += 1) {
      await rig.reset();
      const kinds = ['core', 'optional', 'eval', 'core', 'optional', 'eval', 'core'] as const;
      const results = await Promise.all(
        Array.from({ length: 60 }, (_, index) => {
          const kind = kinds[index % kinds.length] as 'core' | 'optional' | 'eval';
          return reserve(rig.pool, request(kind, usd(0.45), { runId: kind === 'eval' ? `run-${index % 3}` : null }), OPTIONS);
        }),
      );
      const open = (kind: string) => one(rig.session, `SELECT COALESCE(SUM(amount_usd), 0)::text AS s FROM reservations WHERE kind = $1`, [kind]);
      const core = usdToMicro(String((await open('core')).s));
      const optional = usdToMicro(String((await open('optional')).s));
      const evalTotal = usdToMicro(String((await open('eval')).s));
      expect(core + optional + evalTotal).toBeLessThanOrEqual(usd(5));
      expect(optional + evalTotal).toBeLessThanOrEqual(usd(2));
      const perRun = (await rig.session.query(`SELECT run_id, SUM(amount_usd)::text AS s FROM reservations WHERE kind = 'eval' GROUP BY run_id`)).rows;
      for (const row of perRun) expect(usdToMicro(String(row.s))).toBeLessThanOrEqual(usd(0.5));
      expect(results.filter((result) => result.ok).length).toBeGreaterThan(0);
      await expectConsistent();
    }
  });
});

describe('two processes\' worth of interleaving: reserve, settle and uncertain mixed', () => {
  test('two pools of 4 connections run a random mix of reserve, settle and markUncertain; after every round the ledger equals the sum of the rows and the caps held', async () => {
    const poolA = new pg.Pool({ connectionString: rig.db.url, max: 4 });
    const poolB = new pg.Pool({ connectionString: rig.db.url, max: 4 });
    try {
      for (let round = 0; round < 12; round += 1) {
        await rig.reset();
        const admitted: Extract<ReserveResult, { ok: true }>[] = [];
        const track = async (promise: Promise<ReserveResult>) => {
          const result = await promise;
          if (result.ok) admitted.push(result);
          return result;
        };
        // wave 1: 30 reserves from both processes
        await Promise.all(Array.from({ length: 30 }, (_, index) => track(reserve(index % 2 === 0 ? poolA : poolB, request(index % 3 === 0 ? 'optional' : 'core', usd(0.4)), OPTIONS))));
        const wave1 = [...admitted];
        // wave 2: settle half, mark a quarter uncertain, and keep reserving, all at once, on both processes
        const operations: Promise<unknown>[] = [];
        wave1.forEach((result, index) => {
          const pool = index % 2 === 0 ? poolB : poolA;
          if (index % 2 === 0) operations.push(settle(pool, result.attemptId, usd(0.15), { now: T0 }));
          else if (index % 4 === 1) operations.push(markUncertain(pool, result.attemptId));
        });
        for (let index = 0; index < 20; index += 1) operations.push(track(reserve(index % 2 === 0 ? poolA : poolB, request(index % 3 === 0 ? 'optional' : 'core', usd(0.35)), OPTIONS)));
        await Promise.all(operations);
        const { billed, reserved } = await expectConsistent();
        // no overspend in this test (every actual is below its reservation): billed + reserved stays within $5
        expect(billed + reserved, `round ${round}`).toBeLessThanOrEqual(usd(5));
        const nonCore = await one(rig.session, `SELECT COALESCE(SUM(amount_usd), 0)::text AS s FROM reservations WHERE kind <> 'core' AND released_at IS NULL`);
        const nonCoreBilled = await one(rig.session, `SELECT COALESCE(SUM(billed_usd), 0)::text AS s FROM attempts WHERE kind <> 'core' AND state = 'settled'`);
        expect(usdToMicro(String(nonCore.s)) + usdToMicro(String(nonCoreBilled.s))).toBeLessThanOrEqual(usd(2));
      }
    } finally {
      await Promise.all([poolA.end(), poolB.end()]);
    }
  });

  test('settles of different periods and reserves of a third run side by side without a deadlock or a lost update', async () => {
    const decAttempts: string[] = [];
    const janAttempts: string[] = [];
    for (let index = 0; index < 8; index += 1) {
      const dec = await reserve(rig.pool, request('core', usd(0.1), { now: new Date('2026-12-30T12:00:00Z') }), OPTIONS);
      const jan = await reserve(rig.pool, request('core', usd(0.1), { now: new Date('2027-01-02T12:00:00Z') }), OPTIONS);
      if (dec.ok) decAttempts.push(dec.attemptId);
      if (jan.ok) janAttempts.push(jan.attemptId);
    }
    const work: Promise<unknown>[] = [];
    for (const id of decAttempts) work.push(settle(rig.pool, id, usd(0.05), { now: new Date('2027-01-03T00:00:00Z') }));
    for (const id of janAttempts) work.push(settle(rig.pool, id, usd(0.06), { now: new Date('2027-01-03T00:00:00Z') }));
    for (let index = 0; index < 20; index += 1) work.push(reserve(rig.pool, request('core', usd(0.1), { now: new Date('2027-02-01T00:00:00Z') }), OPTIONS));
    await Promise.all(work);
    expect(await expectConsistent('2026-12')).toEqual({ billed: usd(0.4), reserved: BigInt(0) });
    expect(await expectConsistent('2027-01')).toEqual({ billed: usd(0.48), reserved: BigInt(0) });
    expect((await expectConsistent('2027-02')).reserved).toBe(usd(2));
  });
});

describe('throughput of reserve under contention (reported, not a promise)', () => {
  test('300 reserves of the same period on 8 connections', async () => {
    const started = performance.now();
    const results = await Promise.all(Array.from({ length: 300 }, () => reserve(rig.pool, request('core', BigInt(1000)), OPTIONS)));
    const seconds = (performance.now() - started) / 1000;
    expect(results.every((result) => result.ok)).toBe(true);
    console.log(`D12 throughput: 300 contended reserves in ${seconds.toFixed(2)} s = ${(300 / seconds).toFixed(0)} per second (8 connections, one period row lock)`);
    expect(seconds).toBeLessThan(60);
    expect((await expectConsistent()).reserved).toBe(BigInt(300_000));
  });

  test('a settle for every reserve, interleaved, on the same period', async () => {
    const admitted = await Promise.all(Array.from({ length: 100 }, () => reserve(rig.pool, request('core', BigInt(1000)), OPTIONS)));
    const started = performance.now();
    await Promise.all([
      ...admitted.map((result) => (result.ok ? settle(rig.pool, result.attemptId, BigInt(400), { now: T0 }) : Promise.resolve())),
      ...Array.from({ length: 100 }, () => reserve(rig.pool, request('core', BigInt(1000)), OPTIONS)),
    ]);
    console.log(`D12 throughput: 100 settles + 100 reserves interleaved in ${((performance.now() - started) / 1000).toFixed(2)} s`);
    expect(await expectConsistent()).toEqual({ billed: BigInt(40_000), reserved: BigInt(100_000) });
  });

  test('the attempt id is a UUID the caller makes: a malformed one never reaches the database', async () => {
    expect(await reserve(rig.pool, request('core', BigInt(1), { attemptId: randomUUID().replace(/-/g, '') }), OPTIONS)).toEqual({ ok: false, reason: 'invalid_request' });
  });
});
