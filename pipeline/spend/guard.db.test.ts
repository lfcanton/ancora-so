// Row D12, parts B and C: the guard against a REAL local PostgreSQL (npm run test:db) with a FAKE price table. Admission under one row lock, idempotent reserve and settle (xmin), uncertain
// keeps the reservation, reconcile releases only what the console proves, month rollover, fail closed. No provider, no key, no network.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { CAP_POLICY, markUncertain, microToUsd, reconcile, releaseHold, reserve, settle, status, usdToMicro, type SpendClient, type ReserveResult } from './index.ts';
import { DAY, HOUR, ledger, one, OPTIONS, request, T0, createRig, usd, type SpendRig } from './testing/rig.ts';

let rig: SpendRig;
beforeAll(async () => {
  rig = await createRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});

const PERIOD = '2026-12';
const reserved = (result: ReserveResult) => {
  if (!result.ok) throw new Error(`expected a reservation, got ${result.reason}`);
  return result;
};
const fill = async (kind: 'core' | 'optional' | 'eval', micro: bigint, extra: Parameters<typeof request>[2] = {}) => reserved(await reserve(rig.pool, request(kind, micro, extra), OPTIONS));
const probe = async (kind: 'core' | 'optional' | 'eval', micro: bigint, extra: Parameters<typeof request>[2] = {}) => reserve(rig.pool, request(kind, micro, extra), OPTIONS);
const counts = async () => ({
  attempts: Number((await one(rig.session, `SELECT COUNT(*)::int AS n FROM attempts`)).n),
  reservations: Number((await one(rig.session, `SELECT COUNT(*)::int AS n FROM reservations`)).n),
});
const money = async (period = PERIOD) => {
  const row = await ledger(rig.session, period);
  return { billed: usdToMicro(String(row.billed)), reserved: usdToMicro(String(row.reserved)), calls: Number(row.calls) };
};
const xmins = async (attemptId: string, period = PERIOD) => ({
  attempt: (await one(rig.session, `SELECT xmin::text AS x FROM attempts WHERE attempt_id = $1`, [attemptId])).x,
  reservation: (await one(rig.session, `SELECT xmin::text AS x FROM reservations WHERE attempt_id = $1`, [attemptId])).x,
  period: (await one(rig.session, `SELECT xmin::text AS x FROM model_spend WHERE provider_period = $1`, [period])).x,
});

describe('C5 1 against the real ledger: all four caps together, "exactly at the cap" allowed', () => {
  test('total $5: exactly at the cap is admitted, one micro-USD more is refused and writes nothing', async () => {
    await fill('core', usd(4.99));
    expect((await probe('core', usd(0.01))).ok).toBe(true);
    const before = await counts();
    expect(await probe('core', BigInt(1))).toEqual({ ok: false, reason: 'total_cap' });
    expect(await counts()).toEqual(before);
    expect((await money()).reserved).toBe(usd(5));
  });

  test('optional $2 billed-plus-reserved: exactly at the cap admitted, one micro-USD more refused', async () => {
    await fill('optional', usd(1.5));
    expect((await probe('optional', usd(0.5))).ok).toBe(true);
    expect(await probe('optional', BigInt(1))).toEqual({ ok: false, reason: 'optional_cap' });
    await rig.reset();
    await fill('optional', usd(1.5));
    expect(await probe('optional', usd(0.500001))).toEqual({ ok: false, reason: 'optional_cap' });
  });

  test('eval shares the $2 with optional', async () => {
    await fill('eval', usd(0.5), { runId: 'r1' });
    await fill('eval', usd(0.5), { runId: 'r2' });
    await fill('eval', usd(0.5), { runId: 'r3' });
    await fill('optional', usd(0.5));
    expect(await probe('optional', BigInt(1))).toEqual({ ok: false, reason: 'optional_cap' });
    expect(await probe('eval', BigInt(1), { runId: 'r4' })).toEqual({ ok: false, reason: 'optional_cap' });
  });

  test('the core reserve: optional spending can never eat what core keeps ($3); core itself is never blocked by optional', async () => {
    await fill('optional', usd(2));
    expect(await probe('optional', BigInt(1))).toEqual({ ok: false, reason: 'optional_cap' });
    expect((await probe('core', usd(3))).ok).toBe(true);
    expect(await probe('core', BigInt(1))).toEqual({ ok: false, reason: 'total_cap' });
    expect((await money()).reserved).toBe(usd(5));
  });

  test('the core reserve as its own rule (a policy whose optional cap is looser than 5 - 3): it fires, and a core that already spent shrinks it', async () => {
    const policy = { ...CAP_POLICY, optionalCap: usd(4) };
    const opts = { ...OPTIONS, policy };
    await reserve(rig.pool, request('core', usd(1)), opts);
    await reserve(rig.pool, request('optional', usd(1)), opts);
    // total 2, core 1: 2 of the reserve is left. +1 = 3 + 2 = 5: exactly allowed. +1.000001 refused as core_reserve.
    expect(await reserve(rig.pool, request('optional', usd(1.000001)), opts)).toEqual({ ok: false, reason: 'core_reserve' });
    expect((await reserve(rig.pool, request('optional', usd(1)), opts)).ok).toBe(true);
  });

  test('per eval run $0.50 in the same path: another run id has its own $0.50, an optional request has none', async () => {
    await fill('eval', usd(0.4), { runId: 'run-a' });
    expect((await probe('eval', usd(0.1), { runId: 'run-a' })).ok).toBe(true);
    expect(await probe('eval', BigInt(1), { runId: 'run-a' })).toEqual({ ok: false, reason: 'eval_run_cap' });
    expect((await probe('eval', usd(0.5), { runId: 'run-b' })).ok).toBe(true);
    expect((await probe('optional', usd(0.5), { runId: 'run-a' })).ok).toBe(true);
  });

  test('the run cap counts settled spend and ignores a released reservation', async () => {
    const first = await fill('eval', usd(0.3), { runId: 'run-s' });
    expect((await settle(rig.pool, first.attemptId, usd(0.2), { now: T0 })).ok).toBe(true);
    // run total = 0.2 billed. +0.3 = 0.5 exactly allowed; +0.300001 refused.
    expect(await probe('eval', usd(0.300001), { runId: 'run-s' })).toEqual({ ok: false, reason: 'eval_run_cap' });
    expect((await probe('eval', usd(0.3), { runId: 'run-s' })).ok).toBe(true);
  });

  test('all four together: the first refused rule is reported, nothing is written by any refusal', async () => {
    await fill('core', usd(3));
    await fill('eval', usd(0.5), { runId: 'run-t' });
    await fill('optional', usd(1.4));
    // total 4.9, non-core 1.9, run 0.5
    const before = await counts();
    expect(await probe('eval', usd(0.2), { runId: 'run-t' })).toEqual({ ok: false, reason: 'eval_run_cap' });
    expect(await probe('eval', usd(0.2), { runId: 'run-u' })).toEqual({ ok: false, reason: 'total_cap' });
    expect(await probe('optional', usd(0.2))).toEqual({ ok: false, reason: 'total_cap' });
    expect(await probe('core', usd(0.200001))).toEqual({ ok: false, reason: 'total_cap' });
    expect(await counts()).toEqual(before);
    expect((await probe('core', usd(0.1))).ok).toBe(true);
  });

  test('an eval request without a run id, a bad kind, a bad id and bad bounds are typed refusals that write nothing', async () => {
    const before = await counts();
    expect(await probe('eval', usd(0.1), { runId: null })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await probe('core', usd(0.1), { attemptId: 'not-a-uuid' })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await probe('core', usd(0.1), { maxTokens: 0 })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await probe('core', usd(0.1), { inputTokens: -5 })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await probe('core', usd(0.1), { now: new Date('nope') })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await reserve(rig.pool, { ...request('core', usd(0.1)), kind: 'bogus' as never }, OPTIONS)).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await reserve(rig.pool, null as never, OPTIONS)).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await counts()).toEqual(before);
  });

  test('an unknown model fails closed: refused, nothing written, even with the production table', async () => {
    const before = await counts();
    expect(await reserve(rig.pool, { ...request('core', usd(0.1)), model: 'gpt-nope' })).toEqual({ ok: false, reason: 'unknown_model' });
    expect(await reserve(rig.pool, { ...request('core', usd(0.1)), model: '' }, OPTIONS)).toEqual({ ok: false, reason: 'unknown_model' });
    expect(await counts()).toEqual(before);
    // the production table has a model; with it an admitted request reserves its exact worst case (1000 in x USD 5/M + 200 out x USD 25/M = 0.01)
    const ok = reserved(await reserve(rig.pool, { ...request('core', BigInt(1)), model: 'claude-haiku-5-5', inputTokens: 1000, maxTokens: 200 }));
    expect(ok.reservedMicro).toBe(usd(0.01));
  });
});

describe('reserve: the row it writes, and idempotency by attempt id', () => {
  test('one attempt row (sent), one reservation row, the period row bumped, stamped with the send time', async () => {
    const result = await fill('optional', usd(0.25), { runId: 'r' });
    expect(result).toMatchObject({ period: PERIOD, reservedMicro: usd(0.25), fresh: true, state: 'sent' });
    const attempt = await one(rig.session, `SELECT state, kind, run_id, billed_usd, provider_period, created_at FROM attempts WHERE attempt_id = $1`, [result.attemptId]);
    expect(attempt).toMatchObject({ state: 'sent', kind: 'optional', run_id: 'r', billed_usd: null, provider_period: PERIOD });
    expect((attempt.created_at as Date).toISOString()).toBe(T0.toISOString());
    const reservation = await one(rig.session, `SELECT amount_usd::text AS amount, released_at, provider_period FROM reservations WHERE attempt_id = $1`, [result.attemptId]);
    expect(reservation).toMatchObject({ amount: microToUsd(usd(0.25)), released_at: null, provider_period: PERIOD });
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(0.25), calls: 1 });
  });

  test('the same attempt id twice returns the FIRST result and reserves once (xmin of every row unchanged)', async () => {
    const attemptId = randomUUID();
    const first = reserved(await reserve(rig.pool, request('core', usd(0.4), { attemptId }), OPTIONS));
    const before = await xmins(attemptId);
    const second = reserved(await reserve(rig.pool, request('core', usd(0.4), { attemptId }), OPTIONS));
    expect(second).toEqual({ ...first, fresh: false, state: 'sent' });
    // a replay with different numbers (and a later month) still returns the first result
    const third = reserved(await reserve(rig.pool, request('core', usd(4), { attemptId, now: new Date('2027-03-01T00:00:00Z') }), OPTIONS));
    expect(third).toEqual({ ...first, fresh: false, state: 'sent' });
    expect(await xmins(attemptId)).toEqual(before);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(0.4), calls: 1 });
    expect((await counts()).attempts).toBe(1);
  });

  test('the same attempt id from 12 parallel calls reserves exactly once', async () => {
    const attemptId = randomUUID();
    const results = await Promise.all(Array.from({ length: 12 }, () => reserve(rig.pool, request('core', usd(0.4), { attemptId }), OPTIONS)));
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.filter((result) => result.ok && result.fresh)).toHaveLength(1);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(0.4), calls: 1 });
  });

  test('the same attempt id raced from two periods (a send at 23:59:59 and a retry at 00:00:01) reserves exactly once, in the first committed period', async () => {
    const attemptId = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) => reserve(rig.pool, request('core', usd(0.4), { attemptId, now: new Date(index % 2 === 0 ? '2026-12-31T23:59:59.000Z' : '2027-01-01T00:00:01.000Z') }), OPTIONS)),
    );
    expect(results.every((result) => result.ok)).toBe(true);
    expect(new Set(results.map((result) => (result.ok ? result.period : ''))).size).toBe(1);
    expect(results.filter((result) => result.ok && result.fresh)).toHaveLength(1);
    expect((await counts()).attempts).toBe(1);
    const total = (await rig.session.query(`SELECT SUM(reserved_usd)::text AS s FROM model_spend`)).rows[0];
    expect(usdToMicro(String(total?.s))).toBe(usd(0.4));
  });

  test('a replay reports the attempt\'s CURRENT state, never creates a period row, and never writes (J122 a)', async () => {
    const a = await fill('core', usd(0.4));
    await markUncertain(rig.pool, a.attemptId);
    const before = await xmins(a.attemptId);
    const replay = reserved(await reserve(rig.pool, request('core', usd(0.4), { attemptId: a.attemptId, now: new Date('2027-05-02T00:00:00Z') }), OPTIONS));
    expect(replay).toMatchObject({ fresh: false, state: 'uncertain', period: PERIOD });
    expect((await rig.session.query(`SELECT provider_period FROM model_spend ORDER BY 1`)).rows).toEqual([{ provider_period: PERIOD }]);
    await settle(rig.pool, a.attemptId, usd(0.1), { now: T0 });
    expect(reserved(await reserve(rig.pool, request('core', usd(0.4), { attemptId: a.attemptId }), OPTIONS))).toMatchObject({ fresh: false, state: 'settled' });
    expect((await xmins(a.attemptId)).attempt).not.toBe(before.attempt);
  });

  test('a denial is NOT sticky (J122 a): the same id is evaluated again and admitted once headroom frees up, as a fresh admission', async () => {
    const big = await fill('core', usd(5));
    const attemptId = randomUUID();
    expect(await probe('core', usd(1), { attemptId })).toEqual({ ok: false, reason: 'total_cap' });
    expect(await probe('core', usd(1), { attemptId })).toEqual({ ok: false, reason: 'total_cap' });
    expect((await counts()).attempts).toBe(1);
    await settle(rig.pool, big.attemptId, usd(1), { now: T0 });
    expect(reserved(await probe('core', usd(1), { attemptId }))).toMatchObject({ fresh: true, state: 'sent' });
    expect((await counts()).attempts).toBe(2);
  });
});

describe('settle: per attempt, idempotent, in the attempt\'s own period (C5 2)', () => {
  test('success moves exactly that attempt\'s amount from reserved to billed and stamps released_at', async () => {
    const a = await fill('core', usd(0.4));
    const b = await fill('core', usd(0.3));
    const result = await settle(rig.pool, a.attemptId, usd(0.12), { now: new Date(T0.getTime() + 5000) });
    expect(result).toEqual({ ok: true, attemptId: a.attemptId, period: PERIOD, billedMicro: usd(0.12), replayed: false, overspendMicro: BigInt(0), releasedMicro: usd(0.4) });
    expect(await money()).toEqual({ billed: usd(0.12), reserved: usd(0.3), calls: 2 });
    const attempt = await one(rig.session, `SELECT state, billed_usd::text AS billed, settled_at FROM attempts WHERE attempt_id = $1`, [a.attemptId]);
    expect(attempt).toMatchObject({ state: 'settled', billed: microToUsd(usd(0.12)) });
    expect((attempt.settled_at as Date).toISOString()).toBe(new Date(T0.getTime() + 5000).toISOString());
    expect((await one(rig.session, `SELECT released_at FROM reservations WHERE attempt_id = $1`, [a.attemptId])).released_at).not.toBeNull();
    expect((await one(rig.session, `SELECT released_at FROM reservations WHERE attempt_id = $1`, [b.attemptId])).released_at).toBeNull();
  });

  test('a second settle of the same attempt changes nothing (xmin of every row), even with another amount', async () => {
    const a = await fill('core', usd(0.4));
    await settle(rig.pool, a.attemptId, usd(0.12), { now: T0 });
    const before = await xmins(a.attemptId);
    const again = await settle(rig.pool, a.attemptId, usd(0.3), { now: new Date(T0.getTime() + HOUR) });
    expect(again).toEqual({ ok: true, attemptId: a.attemptId, period: PERIOD, billedMicro: usd(0.12), replayed: true, overspendMicro: BigInt(0), releasedMicro: BigInt(0) });
    expect(await xmins(a.attemptId)).toEqual(before);
    expect(await money()).toEqual({ billed: usd(0.12), reserved: BigInt(0), calls: 1 });
  });

  test('a zero settle (rejected before processing) releases the reservation and bills nothing', async () => {
    const a = await fill('optional', usd(0.4));
    expect((await settle(rig.pool, a.attemptId, BigInt(0), { now: T0 })).ok).toBe(true);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(0), calls: 1 });
  });

  test('an actual ABOVE the reservation is recorded in full, flagged and counted (billed is truth)', async () => {
    const a = await fill('core', usd(0.1));
    const result = await settle(rig.pool, a.attemptId, usd(0.35), { now: T0 });
    expect(result).toMatchObject({ ok: true, billedMicro: usd(0.35), overspendMicro: usd(0.25), releasedMicro: usd(0.1) });
    expect(await money()).toEqual({ billed: usd(0.35), reserved: BigInt(0), calls: 1 });
    const rows = (await rig.session.query(`SELECT key, n::int AS n FROM counters WHERE kind = 'spend' ORDER BY key`)).rows;
    expect(rows).toEqual([
      { key: 'overspend', n: 1 },
      { key: 'overspend_micro', n: Number(usd(0.25)) },
    ]);
    // the settled replay is not counted twice
    await settle(rig.pool, a.attemptId, usd(0.35), { now: T0 });
    expect((await one(rig.session, `SELECT n::int AS n FROM counters WHERE kind = 'spend' AND key = 'overspend'`)).n).toBe(1);
  });

  test('the overspend is counted against the caps afterwards: billed 0.35 of a 0.1 reservation leaves less room', async () => {
    await fill('core', usd(4.5));
    const a = await fill('core', usd(0.1));
    await settle(rig.pool, a.attemptId, usd(0.6), { now: T0 });
    expect(await probe('core', usd(0.000001))).toEqual({ ok: false, reason: 'total_cap' });
  });

  test('an unknown attempt and bad arguments are typed results', async () => {
    expect(await settle(rig.pool, randomUUID(), BigInt(1), { now: T0 })).toEqual({ ok: false, reason: 'unknown_attempt' });
    expect(await settle(rig.pool, 'nope', BigInt(1), { now: T0 })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await settle(rig.pool, randomUUID(), BigInt(-1), { now: T0 })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await settle(rig.pool, randomUUID(), 5 as never, { now: T0 })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await settle(rig.pool, randomUUID(), BigInt(1), { now: new Date('x') })).toEqual({ ok: false, reason: 'invalid_request' });
  });
});

describe('uncertain keeps the reservation; a retry is a NEW attempt (GB-21)', () => {
  test('markUncertain keeps the reservation held, is idempotent and never downgrades a settled attempt', async () => {
    const a = await fill('core', usd(0.4));
    expect(await markUncertain(rig.pool, a.attemptId)).toEqual({ ok: true, attemptId: a.attemptId, state: 'uncertain', changed: true });
    expect(await markUncertain(rig.pool, a.attemptId)).toEqual({ ok: true, attemptId: a.attemptId, state: 'uncertain', changed: false });
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(0.4), calls: 1 });
    expect((await one(rig.session, `SELECT released_at FROM reservations WHERE attempt_id = $1`, [a.attemptId])).released_at).toBeNull();
    const b = await fill('core', usd(0.1));
    await settle(rig.pool, b.attemptId, usd(0.05), { now: T0 });
    expect(await markUncertain(rig.pool, b.attemptId)).toEqual({ ok: true, attemptId: b.attemptId, state: 'settled', changed: false });
    expect(await markUncertain(rig.pool, randomUUID())).toEqual({ ok: false, reason: 'unknown_attempt' });
    expect(await markUncertain(rig.pool, 'x')).toEqual({ ok: false, reason: 'invalid_request' });
  });

  test('uncertain-then-success: the retry settles with its own reservation and the first attempt\'s exposure stays reserved', async () => {
    const first = await fill('core', usd(1));
    await markUncertain(rig.pool, first.attemptId);
    const retry = await fill('core', usd(1));
    expect(retry.attemptId).not.toBe(first.attemptId);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(2), calls: 2 });
    const settled = await settle(rig.pool, retry.attemptId, usd(0.3), { now: T0 });
    expect(settled).toMatchObject({ ok: true, releasedMicro: usd(1) });
    // exactly the retry's reservation went; the first attempt's 1.00 is still held
    expect(await money()).toEqual({ billed: usd(0.3), reserved: usd(1), calls: 2 });
    expect((await one(rig.session, `SELECT released_at FROM reservations WHERE attempt_id = $1`, [first.attemptId])).released_at).toBeNull();
    const state = await status(rig.pool, PERIOD);
    expect(state).toMatchObject({ ok: true, uncertainCount: 1, billedMicro: usd(0.3), reservedMicro: usd(1) });
    // and the held exposure still counts against the caps: 0.3 billed + 1 held leaves 3.7
    expect((await probe('core', usd(3.7))).ok).toBe(true);
    expect(await probe('core', BigInt(1))).toEqual({ ok: false, reason: 'total_cap' });
  });

  test('an uncertain attempt whose answer arrives later can still be settled in its own period', async () => {
    const a = await fill('core', usd(1));
    await markUncertain(rig.pool, a.attemptId);
    expect(await settle(rig.pool, a.attemptId, usd(0.4), { now: new Date(T0.getTime() + DAY) })).toMatchObject({ ok: true, releasedMicro: usd(1), billedMicro: usd(0.4) });
    expect(await money()).toEqual({ billed: usd(0.4), reserved: BigInt(0), calls: 1 });
  });
});

describe('reconcile never releases; it books console exposure the ledger cannot explain (J122 d)', () => {
  const NOW = new Date(T0.getTime() + 3 * DAY);
  const rec = (consoleMicro: bigint, extra: Record<string, unknown> = {}) => reconcile(rig.pool, PERIOD, consoleMicro, { now: NOW, ...extra });
  const unattributed = async (period = PERIOD) => usdToMicro(String((await one(rig.session, `SELECT unattributed_usd::text AS u FROM model_spend WHERE provider_period = $1`, [period])).u));
  async function twoUncertain() {
    const a = await fill('core', usd(1));
    const b = await fill('core', usd(1), { now: new Date(T0.getTime() + HOUR) });
    await markUncertain(rig.pool, a.attemptId);
    await markUncertain(rig.pool, b.attemptId);
    return { a, b };
  }
  const heldIds = async () => (await rig.session.query(`SELECT attempt_id::text AS id FROM reservations WHERE released_at IS NULL ORDER BY created_at`)).rows.map((row) => row.id);

  test('a console total of zero (or equal to what the ledger settled) releases NOTHING: every hold stays, nothing is booked', async () => {
    const { a, b } = await twoUncertain();
    const done = await rec(BigInt(0));
    expect(done).toMatchObject({ ok: true, billedMicro: BigInt(0), heldMicro: usd(2), heldUncertainMicro: usd(2), shortfallMicro: BigInt(0), bookedMicro: BigInt(0), consoleBehind: false });
    expect(await heldIds()).toEqual([a.attemptId, b.attemptId]);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(2), calls: 2 });
    expect(await rec(BigInt(0))).toMatchObject({ ok: true, shortfallMicro: BigInt(0) });
    expect(await rec(usd(2))).toMatchObject({ ok: true, shortfallMicro: BigInt(0), bookedMicro: BigInt(0) });
    expect(await heldIds()).toEqual([a.attemptId, b.attemptId]);
  });

  test('the Checker\'s probe 1 (a young hold the console has not caught up with): exposure never drops below the real exposure and no extra dollar is admitted', async () => {
    // $3 settled, a mature $1 hold and a young $1 hold. The console shows 4 (3 settled + the mature charge); the young charge is not reported yet. Real exposure is 5.
    const settled = await fill('core', usd(3));
    await settle(rig.pool, settled.attemptId, usd(3), { now: T0 });
    const mature = await fill('core', usd(1), { now: new Date(NOW.getTime() - 2 * DAY) });
    const young = await fill('core', usd(1), { now: new Date(NOW.getTime() - HOUR) });
    await markUncertain(rig.pool, mature.attemptId);
    await markUncertain(rig.pool, young.attemptId);
    expect(await rec(usd(4))).toMatchObject({ ok: true, shortfallMicro: BigInt(0), heldMicro: usd(2) });
    expect(await heldIds()).toEqual([mature.attemptId, young.attemptId]);
    expect(await money()).toEqual({ billed: usd(3), reserved: usd(2), calls: 3 });
    expect(await probe('core', usd(1))).toEqual({ ok: false, reason: 'total_cap' });
  });

  test('the Checker\'s probe 2 (attribution): a console charge no attempt explains counts against the optional cap AND the total, so exposure is never below the console', async () => {
    // Core holds 3 (uncertain). The console says 4. The ledger cannot say whose the extra dollar is: it books it, worst case, as optional.
    const core = await fill('core', usd(3));
    await markUncertain(rig.pool, core.attemptId);
    expect(await rec(usd(4))).toMatchObject({ ok: true, shortfallMicro: usd(1), bookedMicro: usd(1) });
    expect(await unattributed()).toBe(usd(1));
    expect(await heldIds()).toEqual([core.attemptId]);
    // the total is 3 held + 1 booked = 4: one more dollar fits, one micro-USD more does not, whatever the kind
    expect(await probe('optional', usd(1.000001))).toEqual({ ok: false, reason: 'total_cap' });
    expect((await probe('optional', usd(1))).ok).toBe(true);
    expect(await probe('core', BigInt(1))).toEqual({ ok: false, reason: 'total_cap' });
    await rig.reset();
    // with room under the total the OPTIONAL cap binds: 1 core held + 1 booked, then optional may use only 1 more of its 2
    const small = await fill('core', usd(1));
    await markUncertain(rig.pool, small.attemptId);
    await rec(usd(2));
    expect(await unattributed()).toBe(usd(1));
    expect(await probe('optional', usd(1.000001))).toEqual({ ok: false, reason: 'optional_cap' });
    expect((await probe('optional', usd(1))).ok).toBe(true);
    await rig.reset();
    // the same console on a core-only ledger: core can still use the rest of the TOTAL, never more
    const again = await fill('core', usd(3));
    await markUncertain(rig.pool, again.attemptId);
    await rec(usd(4));
    expect((await probe('core', usd(1))).ok).toBe(true);
    expect(await probe('core', BigInt(1))).toEqual({ ok: false, reason: 'total_cap' });
  });

  test('the Checker\'s probe 3 (a console total equal to billed while an older charge has not been reported): the older hold is NOT released', async () => {
    const ok = await fill('core', usd(1));
    await settle(rig.pool, ok.attemptId, usd(1), { now: T0 });
    const older = await fill('core', usd(1), { now: new Date(T0.getTime() + HOUR) });
    await markUncertain(rig.pool, older.attemptId);
    expect(await rec(usd(1))).toMatchObject({ ok: true, shortfallMicro: BigInt(0), heldUncertainMicro: usd(1) });
    expect(await heldIds()).toEqual([older.attemptId]);
    expect(await money()).toEqual({ billed: usd(1), reserved: usd(1), calls: 2 });
  });

  test('a console total above billed + held + booked is booked as unattributed exposure; the same total again books nothing more; a lower one never decreases it', async () => {
    await twoUncertain();
    const first = await rec(usd(2.5));
    expect(first).toMatchObject({ ok: true, shortfallMicro: usd(0.5), bookedMicro: usd(0.5), heldMicro: usd(2) });
    expect(await unattributed()).toBe(usd(0.5));
    expect(await rec(usd(2.5))).toMatchObject({ ok: true, shortfallMicro: BigInt(0), bookedMicro: usd(0.5) });
    expect(await rec(usd(3))).toMatchObject({ ok: true, shortfallMicro: usd(0.5), bookedMicro: usd(1) });
    expect(await rec(usd(1))).toMatchObject({ ok: true, shortfallMicro: BigInt(0), bookedMicro: usd(1) });
    expect(await unattributed()).toBe(usd(1));
    // billed stays the sum of the settled attempts: the console figure is not written into it
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(2), calls: 2 });
    // and the cap counts it: total 2 held + 1 booked leaves 2
    expect((await probe('core', usd(2))).ok).toBe(true);
    expect(await probe('core', BigInt(1))).toEqual({ ok: false, reason: 'total_cap' });
    const counters = (await rig.session.query(`SELECT key, n::int AS n FROM counters WHERE kind = 'spend' AND key LIKE 'reconcile_%' ORDER BY key`)).rows;
    expect(counters).toEqual([
      { key: 'reconcile_booked_micro', n: Number(usd(1)) },
      { key: 'reconcile_shortfall', n: 2 },
    ]);
  });

  test('a console total below the settled spend is flagged and books nothing', async () => {
    const ok = await fill('core', usd(0.5));
    await settle(rig.pool, ok.attemptId, usd(0.4), { now: T0 });
    expect(await rec(usd(0.2))).toMatchObject({ ok: true, consoleBehind: true, shortfallMicro: BigInt(0) });
    expect(await unattributed()).toBe(BigInt(0));
  });

  test('a `sent` attempt nobody settled for an hour becomes uncertain (its reservation stays held)', async () => {
    const a = await fill('core', usd(1));
    expect(await rec(BigInt(0), { staleSentMs: 100 * DAY })).toMatchObject({ ok: true, staleSent: 0 });
    expect(await rec(BigInt(0))).toMatchObject({ ok: true, staleSent: 1, heldUncertainMicro: usd(1) });
    expect((await one(rig.session, `SELECT state FROM attempts WHERE attempt_id = $1`, [a.attemptId])).state).toBe('uncertain');
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(1), calls: 1 });
  });

  test('reconcile never touches settled attempts or other periods, and refuses bad arguments', async () => {
    const jan = await fill('core', usd(1), { now: new Date('2027-01-05T00:00:00Z') });
    await markUncertain(rig.pool, jan.attemptId);
    const ok = await fill('core', usd(1));
    await settle(rig.pool, ok.attemptId, usd(0.7), { now: T0 });
    expect(await rec(usd(0.7))).toMatchObject({ ok: true, shortfallMicro: BigInt(0), heldUncertainMicro: BigInt(0) });
    expect(await money('2027-01')).toEqual({ billed: BigInt(0), reserved: usd(1), calls: 1 });
    expect(await reconcile(rig.pool, '2030-06', BigInt(0), { now: NOW })).toMatchObject({ ok: true, shortfallMicro: BigInt(0), billedMicro: BigInt(0) });
    expect(await reconcile(rig.pool, 'nope', BigInt(0), { now: NOW })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await reconcile(rig.pool, PERIOD, BigInt(-1), { now: NOW })).toEqual({ ok: false, reason: 'invalid_request' });
  });

  test('status shows billed, reserved, unattributed, headroom per kind, the uncertain count and the caps (one statement)', async () => {
    await twoUncertain();
    const ok = await fill('optional', usd(0.5));
    await settle(rig.pool, ok.attemptId, usd(0.25), { now: T0 });
    await rec(usd(2.5));
    const state = await status(rig.pool, PERIOD);
    expect(state).toMatchObject({
      ok: true,
      period: PERIOD,
      billedMicro: usd(0.25),
      reservedMicro: usd(2),
      unattributedMicro: usd(0.25),
      uncertainCount: 2,
      byKind: { core: { billedMicro: BigInt(0), reservedMicro: usd(2) }, optional: { billedMicro: usd(0.25), reservedMicro: BigInt(0) }, eval: { billedMicro: BigInt(0), reservedMicro: BigInt(0) } },
      caps: { totalMicro: usd(5), optionalMicro: usd(2), coreReserveMicro: usd(3), evalRunMicro: usd(0.5) },
    });
    // exposure 2 + 0.25 + 0.25 = 2.5. core: 5 - 2.5 = 2.5; optional: min(2.5 - reserve left 1, 2 - 0.5) = 1.5
    expect(state.ok && state.headroomMicro).toEqual({ core: usd(2.5), optional: usd(1.5), eval: usd(1.5) });
    expect(await status(rig.pool, '2031-01')).toMatchObject({ ok: true, billedMicro: BigInt(0), reservedMicro: BigInt(0), unattributedMicro: BigInt(0), uncertainCount: 0, headroomMicro: { core: usd(5), optional: usd(2), eval: usd(2) } });
    expect(await status(rig.pool, 'bad')).toEqual({ ok: false, reason: 'invalid_request' });
  });
});

describe('releaseHold: the only release of an unsettled hold, per attempt, with evidence, audited, idempotent (J122 d)', () => {
  const EVIDENCE = 'console usage page, December, no request id 4f2a (read by the operator)';
  const NOW = new Date(T0.getTime() + DAY);

  test('releases exactly that attempt\'s reservation, keeps the attempt uncertain, audits it, and reopens the caps', async () => {
    const a = await fill('core', usd(3));
    const b = await fill('core', usd(2));
    await markUncertain(rig.pool, a.attemptId);
    expect(await probe('core', BigInt(1))).toEqual({ ok: false, reason: 'total_cap' });
    const done = await releaseHold(rig.pool, a.attemptId, { evidence: EVIDENCE, now: NOW });
    expect(done).toEqual({ ok: true, attemptId: a.attemptId, period: PERIOD, releasedMicro: usd(3), replayed: false, evidence: EVIDENCE });
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(2), calls: 2 });
    expect((await one(rig.session, `SELECT state FROM attempts WHERE attempt_id = $1`, [a.attemptId])).state).toBe('uncertain');
    expect((await one(rig.session, `SELECT released_at FROM reservations WHERE attempt_id = $1`, [a.attemptId])).released_at).not.toBeNull();
    expect((await one(rig.session, `SELECT released_at FROM reservations WHERE attempt_id = $1`, [b.attemptId])).released_at).toBeNull();
    expect((await probe('core', usd(3))).ok).toBe(true);
    expect((await rig.session.query(`SELECT key, n::int AS n FROM counters WHERE kind = 'spend' AND key LIKE 'release_hold%' ORDER BY key`)).rows).toEqual([
      { key: 'release_hold', n: 1 },
      { key: 'release_hold_micro', n: Number(usd(3)) },
    ]);
  });

  test('twice changes nothing (xmin of every row, counters once)', async () => {
    const a = await fill('core', usd(1));
    await releaseHold(rig.pool, a.attemptId, { evidence: EVIDENCE, now: NOW });
    const before = await xmins(a.attemptId);
    const again = await releaseHold(rig.pool, a.attemptId, { evidence: EVIDENCE, now: new Date(NOW.getTime() + HOUR) });
    expect(again).toEqual({ ok: true, attemptId: a.attemptId, period: PERIOD, releasedMicro: BigInt(0), replayed: true, evidence: EVIDENCE });
    expect(await xmins(a.attemptId)).toEqual(before);
    expect((await one(rig.session, `SELECT n::int AS n FROM counters WHERE kind = 'spend' AND key = 'release_hold'`)).n).toBe(1);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(0), calls: 1 });
  });

  test('refuses a settled attempt, an unknown one, missing or oversized evidence, and a bad id; nothing changes', async () => {
    const a = await fill('core', usd(1));
    await settle(rig.pool, a.attemptId, usd(0.5), { now: T0 });
    const b = await fill('core', usd(1));
    const before = await xmins(a.attemptId);
    expect(await releaseHold(rig.pool, a.attemptId, { evidence: EVIDENCE, now: NOW })).toEqual({ ok: false, reason: 'settled' });
    expect(await releaseHold(rig.pool, randomUUID(), { evidence: EVIDENCE, now: NOW })).toEqual({ ok: false, reason: 'unknown_attempt' });
    for (const evidence of ['', '   ', 'x'.repeat(501), undefined as never]) expect(await releaseHold(rig.pool, b.attemptId, { evidence, now: NOW })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await releaseHold(rig.pool, 'nope', { evidence: EVIDENCE, now: NOW })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await releaseHold(rig.pool, b.attemptId, { evidence: EVIDENCE, now: new Date('x') })).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await xmins(a.attemptId)).toEqual(before);
    expect(await money()).toEqual({ billed: usd(0.5), reserved: usd(1), calls: 2 });
  });

  test('a `sent` hold can be released too (a lost commit acknowledgement that never dispatched): it becomes uncertain; a later settle of it is recorded in full and flagged', async () => {
    const a = await fill('core', usd(1));
    expect((await releaseHold(rig.pool, a.attemptId, { evidence: EVIDENCE, now: NOW })).ok).toBe(true);
    expect((await one(rig.session, `SELECT state FROM attempts WHERE attempt_id = $1`, [a.attemptId])).state).toBe('uncertain');
    // the console later shows the charge after all: the operator settles it. Nothing is reserved any more, so ALL of it is an overspend.
    expect(await settle(rig.pool, a.attemptId, usd(0.4), { now: NOW })).toMatchObject({ ok: true, billedMicro: usd(0.4), releasedMicro: BigInt(0), overspendMicro: usd(0.4) });
    expect(await money()).toEqual({ billed: usd(0.4), reserved: BigInt(0), calls: 1 });
  });

  test('the ledger unavailable is a typed result', async () => {
    const dead: SpendClient = { query: () => Promise.reject(new Error('down')) };
    expect(await releaseHold(dead, randomUUID(), { evidence: EVIDENCE, now: NOW })).toEqual({ ok: false, reason: 'ledger_unavailable' });
  });
});

describe('month rollover: every attempt bills and reserves in the period of ITS send time (C5 2)', () => {
  test('a retry after 23:59:59 UTC on the 31st lands in the new month with its own period row; the old reservation stays in the old period', async () => {
    const lastSecond = new Date('2026-12-31T23:59:59.000Z');
    const first = reserved(await reserve(rig.pool, request('core', usd(1), { now: lastSecond }), OPTIONS));
    expect(first.period).toBe('2026-12');
    await markUncertain(rig.pool, first.attemptId);
    const retry = reserved(await reserve(rig.pool, request('core', usd(1), { now: new Date('2027-01-01T00:00:01.000Z') }), OPTIONS));
    expect(retry.period).toBe('2027-01');
    expect(await money('2026-12')).toEqual({ billed: BigInt(0), reserved: usd(1), calls: 1 });
    expect(await money('2027-01')).toEqual({ billed: BigInt(0), reserved: usd(1), calls: 1 });
    // the retry settles in January; December keeps the uncertain exposure
    expect(await settle(rig.pool, retry.attemptId, usd(0.2), { now: new Date('2027-01-01T00:00:05.000Z') })).toMatchObject({ ok: true, period: '2027-01' });
    expect(await money('2026-12')).toEqual({ billed: BigInt(0), reserved: usd(1), calls: 1 });
    expect(await money('2027-01')).toEqual({ billed: usd(0.2), reserved: BigInt(0), calls: 1 });
    const attemptRows = (await rig.session.query(`SELECT attempt_id::text AS id, provider_period AS p FROM attempts ORDER BY created_at`)).rows;
    expect(attemptRows).toEqual([
      { id: first.attemptId, p: '2026-12' },
      { id: retry.attemptId, p: '2027-01' },
    ]);
  });

  test('each month has its own $5: a full December does not block January', async () => {
    await fill('core', usd(5), { now: new Date('2026-12-31T23:59:59.000Z') });
    expect(await reserve(rig.pool, request('core', BigInt(1), { now: new Date('2026-12-31T23:59:59.500Z') }), OPTIONS)).toEqual({ ok: false, reason: 'total_cap' });
    expect((await reserve(rig.pool, request('core', usd(5), { now: new Date('2027-01-01T00:00:00.000Z') }), OPTIONS)).ok).toBe(true);
  });

  test('an attempt sent in December and settled in January is billed to December (the period of its send time)', async () => {
    const dec = reserved(await reserve(rig.pool, request('core', usd(1), { now: new Date('2026-12-31T23:59:59.000Z') }), OPTIONS));
    expect(await settle(rig.pool, dec.attemptId, usd(0.5), { now: new Date('2027-01-01T00:00:30.000Z') })).toMatchObject({ ok: true, period: '2026-12' });
    expect(await money('2026-12')).toEqual({ billed: usd(0.5), reserved: BigInt(0), calls: 1 });
    expect((await rig.session.query(`SELECT 1 FROM model_spend WHERE provider_period = '2027-01'`)).rowCount).toBe(0);
  });

  test('a replay of the first attempt after midnight returns the December period, not January', async () => {
    const attemptId = randomUUID();
    const first = reserved(await reserve(rig.pool, request('core', usd(1), { attemptId, now: new Date('2026-12-31T23:59:59.000Z') }), OPTIONS));
    const replay = reserved(await reserve(rig.pool, request('core', usd(1), { attemptId, now: new Date('2027-01-01T00:00:02.000Z') }), OPTIONS));
    expect(replay).toEqual({ ...first, fresh: false, state: 'sent' });
    expect(replay.period).toBe('2026-12');
  });
});

describe('the period is the period of the instant the reservation was ADMITTED (J122 b, D12-2)', () => {
  const waitForLockWait = async (): Promise<void> => {
    for (let attempt = 0; attempt < 2000; attempt += 1) {
      const rows = (await rig.session.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`)).rows;
      if (rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('nobody waited for a lock');
  };

  test('a December lock held across midnight: the waiting reserve is re-evaluated in JANUARY against the January ledger (full: denied), and December is untouched', async () => {
    await fill('core', usd(5), { now: new Date('2027-01-01T00:00:00.500Z') });
    await fill('core', usd(0.1), { now: new Date('2026-12-31T23:59:00Z') });
    const holder = await rig.db.connect();
    await holder.query('BEGIN');
    await holder.query(`SELECT 1 FROM model_spend WHERE provider_period = '2026-12' FOR UPDATE`);
    let clockNow = new Date('2026-12-31T23:59:59.000Z');
    try {
      const pending = reserve(rig.pool, request('core', usd(0.5), { now: () => clockNow }), OPTIONS);
      await waitForLockWait();
      clockNow = new Date('2027-01-01T00:00:01.000Z');
      await holder.query('ROLLBACK');
      expect(await pending).toEqual({ ok: false, reason: 'total_cap' });
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
    }
    expect(await money('2026-12')).toEqual({ billed: BigInt(0), reserved: usd(0.1), calls: 1 });
    expect(await money('2027-01')).toEqual({ billed: BigInt(0), reserved: usd(5), calls: 1 });
    expect((await counts()).attempts).toBe(2);
  });

  test('the same held lock with room in January: the reservation is made and stamped in January', async () => {
    await fill('core', usd(0.1), { now: new Date('2026-12-31T23:59:00Z') });
    const holder = await rig.db.connect();
    await holder.query('BEGIN');
    await holder.query(`SELECT 1 FROM model_spend WHERE provider_period = '2026-12' FOR UPDATE`);
    let clockNow = new Date('2026-12-31T23:59:59.000Z');
    try {
      const pending = reserve(rig.pool, request('core', usd(0.5), { now: () => clockNow }), OPTIONS);
      await waitForLockWait();
      clockNow = new Date('2027-01-01T00:00:01.000Z');
      await holder.query('ROLLBACK');
      const result = reserved(await pending);
      expect(result).toMatchObject({ period: '2027-01', fresh: true });
      const attempt = await one(rig.session, `SELECT provider_period AS p, created_at FROM attempts WHERE attempt_id = $1`, [result.attemptId]);
      expect(attempt.p).toBe('2027-01');
      expect((attempt.created_at as Date).toISOString()).toBe('2027-01-01T00:00:01.000Z');
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
    }
    expect(await money('2026-12')).toEqual({ billed: BigInt(0), reserved: usd(0.1), calls: 1 });
    expect(await money('2027-01')).toEqual({ billed: BigInt(0), reserved: usd(0.5), calls: 1 });
  });

  test('a clock that returns nothing valid is invalid_request', async () => {
    expect(await reserve(rig.pool, request('core', usd(0.1), { now: () => new Date('nope') }), OPTIONS)).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await reserve(rig.pool, request('core', usd(0.1), { now: (() => 5) as never }), OPTIONS)).toEqual({ ok: false, reason: 'invalid_request' });
  });
});

describe('an eval run\'s cap holds across months (J122 c, D12-3)', () => {
  test('two $0.30 reservations of one run in adjacent periods, concurrently: exactly one is admitted (10 repetitions)', async () => {
    for (let round = 0; round < 10; round += 1) {
      await rig.reset();
      const results = await Promise.all([
        reserve(rig.pool, request('eval', usd(0.3), { runId: 'run-x', now: new Date('2026-12-31T23:59:59Z') }), OPTIONS),
        reserve(rig.pool, request('eval', usd(0.3), { runId: 'run-x', now: new Date('2027-01-01T00:00:01Z') }), OPTIONS),
      ]);
      expect(results.filter((result) => result.ok), `round ${round}`).toHaveLength(1);
      expect(results.find((result) => !result.ok)).toEqual({ ok: false, reason: 'eval_run_cap' });
      expect(Number((await one(rig.session, `SELECT COUNT(*)::int AS n FROM reservations WHERE run_id = 'run-x'`)).n)).toBe(1);
    }
  });

  test('a run that spent in December sees it in January; another run does not', async () => {
    await fill('eval', usd(0.4), { runId: 'run-y', now: new Date('2026-12-30T00:00:00Z') });
    const jan = { now: new Date('2027-01-02T00:00:00Z') };
    expect(await probe('eval', usd(0.100001), { runId: 'run-y', ...jan })).toEqual({ ok: false, reason: 'eval_run_cap' });
    expect((await probe('eval', usd(0.1), { runId: 'run-y', ...jan })).ok).toBe(true);
    expect((await probe('eval', usd(0.5), { runId: 'run-z', ...jan })).ok).toBe(true);
  });
});

describe('fail closed: a ledger problem is a typed refusal, never an exception', () => {
  const throwing: SpendClient = {
    query: () => {
      throw new Error('connection refused');
    },
  };
  const rejecting: SpendClient = { query: () => Promise.reject(new Error('boom')) };

  test('a client that throws or rejects: every call returns ledger_unavailable', async () => {
    for (const client of [throwing, rejecting]) {
      expect(await reserve(client, request('core', usd(0.1)), OPTIONS)).toEqual({ ok: false, reason: 'ledger_unavailable' });
      expect(await settle(client, randomUUID(), BigInt(1), { now: T0 })).toEqual({ ok: false, reason: 'ledger_unavailable' });
      expect(await markUncertain(client, randomUUID())).toEqual({ ok: false, reason: 'ledger_unavailable' });
      expect(await reconcile(client, PERIOD, BigInt(0), { now: T0 })).toEqual({ ok: false, reason: 'ledger_unavailable' });
      expect(await status(client, PERIOD)).toEqual({ ok: false, reason: 'ledger_unavailable' });
    }
  });

  test('a closed connection and an ended pool', async () => {
    const dead = await rig.db.connect();
    await dead.end();
    expect(await reserve(dead, request('core', usd(0.1)), OPTIONS)).toEqual({ ok: false, reason: 'ledger_unavailable' });
    const ended = new (await import('pg')).default.Pool({ connectionString: rig.db.url, max: 1 });
    await ended.end();
    expect(await reserve(ended, request('core', usd(0.1)), OPTIONS)).toEqual({ ok: false, reason: 'ledger_unavailable' });
    expect(await status(ended, PERIOD)).toEqual({ ok: false, reason: 'ledger_unavailable' });
  });

  test('a database that rejects the statement (a dropped table) is ledger_unavailable and leaves the connection usable', async () => {
    const client = await rig.db.connect();
    try {
      await client.query(`ALTER TABLE reservations RENAME TO reservations_gone`);
      expect(await reserve(client, request('core', usd(0.1)), OPTIONS)).toEqual({ ok: false, reason: 'ledger_unavailable' });
      await client.query(`ALTER TABLE reservations_gone RENAME TO reservations`);
      // the same session works again: the failed call rolled back instead of leaving a transaction open
      expect((await reserve(client, request('core', usd(0.1)), OPTIONS)).ok).toBe(true);
    } finally {
      await client.query(`ALTER TABLE IF EXISTS reservations_gone RENAME TO reservations`).catch(() => undefined);
    }
  });

  test('the period row lock held by someone else: the call gives up at its lock timeout with ledger_unavailable, writes nothing, and works after the lock is gone', async () => {
    await fill('core', usd(0.1));
    const holder = await rig.db.connect();
    await holder.query('BEGIN');
    await holder.query(`SELECT 1 FROM model_spend WHERE provider_period = $1 FOR UPDATE`, [PERIOD]);
    try {
      const started = Date.now();
      expect(await reserve(rig.pool, request('core', usd(0.1)), { ...OPTIONS, lockTimeoutMs: 150 })).toEqual({ ok: false, reason: 'ledger_unavailable' });
      expect(Date.now() - started).toBeLessThan(3000);
      expect(await settle(rig.pool, (await one(rig.session, `SELECT attempt_id::text AS id FROM attempts LIMIT 1`)).id as string, BigInt(1), { now: T0, lockTimeoutMs: 150 })).toEqual({ ok: false, reason: 'ledger_unavailable' });
    } finally {
      await holder.query('ROLLBACK');
    }
    expect((await counts()).attempts).toBe(1);
    expect((await probe('core', usd(0.1))).ok).toBe(true);
  });

  /** The backend pid of a session of this database that waits for a lock (the guard's checked-out pool client, blocked on the period row). */
  const waitingBackend = async (): Promise<number> => {
    for (let attempt = 0; attempt < 2000; attempt += 1) {
      const rows = (await rig.session.query(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`)).rows;
      if (rows[0]) return Number(rows[0].pid);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('nobody waited for a lock');
  };

  test('F2: a backend killed while the guard has its pool client checked out is ledger_unavailable, not an uncaught exception; the earlier hold is kept and the client is destroyed', async () => {
    const earlier = await fill('core', usd(0.4));
    await markUncertain(rig.pool, earlier.attemptId);
    const holder = await rig.db.connect();
    await holder.query('BEGIN');
    await holder.query(`SELECT 1 FROM model_spend WHERE provider_period = $1 FOR UPDATE`, [PERIOD]);
    const uncaught: unknown[] = [];
    const record = (error: unknown) => uncaught.push(error);
    process.on('uncaughtException', record);
    try {
      const pool = new (await import('pg')).default.Pool({ connectionString: rig.db.url, max: 2 });
      const pending = reserve(pool, request('core', usd(0.1)), { ...OPTIONS, lockTimeoutMs: 20_000 });
      const pid = await waitingBackend();
      await rig.session.query(`SELECT pg_terminate_backend($1)`, [pid]);
      expect(await pending).toEqual({ ok: false, reason: 'ledger_unavailable' });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(uncaught).toEqual([]);
      expect(pool.totalCount).toBe(0); // the dead client was destroyed, not returned to the pool
      await holder.query('ROLLBACK');
      // the same pool works again, and the earlier hold and its reservation are intact
      expect((await reserve(pool, request('core', usd(0.1)), OPTIONS)).ok).toBe(true);
      await pool.end();
    } finally {
      process.off('uncaughtException', record);
      await holder.query('ROLLBACK').catch(() => undefined);
    }
    expect((await one(rig.session, `SELECT released_at FROM reservations WHERE attempt_id = $1`, [earlier.attemptId])).released_at).toBeNull();
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(0.5), calls: 2 });
  });

  test('one session shared by parallel calls runs them one at a time (no shared transaction)', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => reserve(rig.session, request('core', usd(0.1)), OPTIONS)));
    expect(results.every((result) => result.ok)).toBe(true);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: usd(2), calls: 20 });
  });
});

describe('the schema and the guard agree', () => {
  test('the kinds of the guard are the kinds the ledger accepts', async () => {
    const { SPEND_KINDS } = await import('../../db/schema/spend.ts');
    const { SPEND_KINDS: GUARD_KINDS } = await import('./types.ts');
    expect([...GUARD_KINDS]).toEqual([...SPEND_KINDS]);
  });
});
