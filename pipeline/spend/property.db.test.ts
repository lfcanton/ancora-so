// Row D12, part D: a seeded property test. Random sequences of reserve, replay, settle (over and under the reservation), markUncertain and reconcile across a month boundary, on a REAL local
// PostgreSQL. After EVERY operation, for every period: reserved = sum of the open reservations, billed = sum of the settled attempts, calls = attempts, nothing negative, and billed + reserved
// + unattributed <= $5 (non-core + unattributed <= $2, an eval run <= $0.50) unless an overspend or a console shortfall was recorded for it; unattributed never decreases. A failing sequence replays from its seed.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { markUncertain, reconcile, releaseHold, reserve, settle, usdToMicro, type ReserveResult } from './index.ts';
import { createRig, OPTIONS, request, seeded, T0, usd, type SpendRig } from './testing/rig.ts';

let rig: SpendRig;
beforeAll(async () => {
  rig = await createRig();
});
afterAll(async () => {
  await rig?.close();
});

const TIMES = [new Date('2026-12-30T10:00:00Z'), new Date('2026-12-31T23:59:58Z'), new Date('2027-01-01T00:00:03Z'), new Date('2027-01-04T09:00:00Z')];
const PERIODS = ['2026-12', '2027-01'];
const DAY = 86_400_000;

interface Known {
  readonly id: string;
  readonly kind: 'core' | 'optional' | 'eval';
  readonly runId: string | null;
  readonly amount: bigint;
  readonly period: string;
}

async function invariants(label: string, overspent: Set<string>, overspentRuns: Set<string>, booked: Map<string, bigint>): Promise<void> {
  const q = (text: string, values?: unknown[]) => rig.session.query(text, values);
  for (const period of PERIODS) {
    const row = (await q(`SELECT billed_usd::text AS billed, reserved_usd::text AS reserved, unattributed_usd::text AS unattributed, calls FROM model_spend WHERE provider_period = $1`, [period])).rows[0];
    if (!row) continue;
    const billed = usdToMicro(String(row.billed));
    const reserved = usdToMicro(String(row.reserved));
    const unattributed = usdToMicro(String(row.unattributed));
    expect(unattributed >= (booked.get(period) ?? BigInt(0)), `${label} ${period}: unattributed never decreases`).toBe(true);
    booked.set(period, unattributed);
    const open = usdToMicro(String((await q(`SELECT COALESCE(SUM(amount_usd), 0)::text AS s FROM reservations WHERE provider_period = $1 AND released_at IS NULL`, [period])).rows[0]?.s));
    const settled = usdToMicro(String((await q(`SELECT COALESCE(SUM(billed_usd), 0)::text AS s FROM attempts WHERE provider_period = $1 AND state = 'settled'`, [period])).rows[0]?.s));
    const attempts = Number((await q(`SELECT COUNT(*)::int AS n FROM attempts WHERE provider_period = $1`, [period])).rows[0]?.n);
    expect(reserved, `${label} ${period}: reserved = sum(open reservations)`).toBe(open);
    expect(billed, `${label} ${period}: billed = sum(settled attempts)`).toBe(settled);
    expect(Number(row.calls), `${label} ${period}: calls = attempts`).toBe(attempts);
    expect(billed >= BigInt(0) && reserved >= BigInt(0), `${label} ${period}: never negative`).toBe(true);
    if (!overspent.has(period)) {
      expect(billed + reserved + unattributed, `${label} ${period}: total <= $5`).toBeLessThanOrEqual(usd(5));
      const nonCore = usdToMicro(
        String((await q(`SELECT (COALESCE((SELECT SUM(billed_usd) FROM attempts WHERE provider_period = $1 AND state = 'settled' AND kind <> 'core'), 0) + COALESCE((SELECT SUM(amount_usd) FROM reservations WHERE provider_period = $1 AND released_at IS NULL AND kind <> 'core'), 0))::text AS s`, [period])).rows[0]?.s),
      );
      expect(nonCore + unattributed, `${label} ${period}: optional, eval and unattributed <= $2`).toBeLessThanOrEqual(usd(2));
    }
  }
  const runs = (await q(`SELECT run_id, (COALESCE(SUM(billed_usd) FILTER (WHERE state = 'settled'), 0) + COALESCE((SELECT SUM(r.amount_usd) FROM reservations r WHERE r.run_id = a.run_id AND r.released_at IS NULL), 0))::text AS s FROM attempts a WHERE kind = 'eval' GROUP BY run_id`)).rows;
  for (const run of runs) if (!overspentRuns.has(String(run.run_id))) expect(usdToMicro(String(run.s)), `${label}: run ${String(run.run_id)} <= $0.50`).toBeLessThanOrEqual(usd(0.5));
}

async function sequence(seed: number, steps: number): Promise<{ admitted: number; denied: number; settled: number; released: number; booked: number }> {
  await rig.reset();
  const random = seeded(seed);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const known: Known[] = [];
  const overspent = new Set<string>();
  const overspentRuns = new Set<string>();
  const booked = new Map<string, bigint>();
  const tally = { admitted: 0, denied: 0, settled: 0, released: 0, booked: 0 };
  for (let step = 0; step < steps; step += 1) {
    const label = `seed ${seed} step ${step}`;
    const roll = random();
    if (roll < 0.45 || known.length === 0) {
      const kind = pick(['core', 'core', 'optional', 'optional', 'eval'] as const);
      const micro = BigInt(Math.floor(20_000 + random() * 900_000));
      const body = request(kind, micro, { now: pick(TIMES), runId: kind === 'eval' ? pick(['run-1', 'run-2', 'run-3']) : random() < 0.2 ? 'any' : null });
      const result: ReserveResult = await reserve(rig.pool, body, OPTIONS);
      if (result.ok) {
        tally.admitted += 1;
        known.push({ id: result.attemptId, kind, runId: body.runId ?? null, amount: result.reservedMicro, period: result.period });
      } else tally.denied += 1;
    } else if (roll < 0.55) {
      const target = pick(known);
      const replay = await reserve(rig.pool, request(target.kind, BigInt(1), { attemptId: target.id, runId: target.runId, now: pick(TIMES) }), OPTIONS);
      expect(replay, label).toMatchObject({ ok: true, fresh: false, period: target.period, reservedMicro: target.amount });
    } else if (roll < 0.8) {
      const target = pick(known);
      const factor = pick([0, 0.2, 0.5, 1, 1, 1.2]);
      const actual = BigInt(Math.floor(Number(target.amount) * factor));
      const result = await settle(rig.pool, target.id, actual, { now: new Date(pick(TIMES).getTime() + DAY) });
      expect(result.ok, label).toBe(true);
      if (result.ok) {
        if (!result.replayed) tally.settled += 1;
        if (result.overspendMicro > BigInt(0)) {
          overspent.add(result.period);
          if (target.runId) overspentRuns.add(target.runId);
        }
      }
    } else if (roll < 0.86) {
      await markUncertain(rig.pool, pick(known).id);
    } else if (roll < 0.92) {
      const target = pick(known);
      const result = await releaseHold(rig.pool, target.id, { evidence: 'seeded test evidence', now: new Date(T0.getTime() + 40 * DAY) });
      if (result.ok && !result.replayed) tally.released += 1;
      // a hold released without a charge can still be settled later: that is an overspend (nothing was reserved any more), flagged like any other
      if (!result.ok) expect(result.reason, label).toBe('settled');
    } else {
      const period = pick(PERIODS);
      const result = await reconcile(rig.pool, period, BigInt(Math.floor(random() * 5_500_000)), { now: new Date(T0.getTime() + 40 * DAY), staleSentMs: random() < 0.5 ? 0 : 365 * DAY });
      expect(result.ok, label).toBe(true);
      if (result.ok && result.shortfallMicro > BigInt(0)) {
        tally.booked += 1;
        overspent.add(period); // the console showed exposure the ledger could not explain: the caps are exceeded by what the console proves, not by an admission
      }
    }
    await invariants(label, overspent, overspentRuns, booked);
  }
  return tally;
}

describe('invariants after every operation of a seeded random sequence (reserve, replay, settle, uncertain, reconcile, across a month boundary)', () => {
  test.each(Array.from({ length: 24 }, (_, index) => 1000 + index * 37))('seed %i', async (seed) => {
    const tally = await sequence(seed, 70);
    expect(tally.admitted).toBeGreaterThan(0);
  }, 60_000);

  test('the sequences exercise every branch: admissions, denials, settles and releases all happen across the seeds', async () => {
    let total = { admitted: 0, denied: 0, settled: 0, released: 0, booked: 0 };
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const tally = await sequence(seed, 90);
      total = { admitted: total.admitted + tally.admitted, denied: total.denied + tally.denied, settled: total.settled + tally.settled, released: total.released + tally.released, booked: total.booked + tally.booked };
    }
    expect(total.admitted).toBeGreaterThan(20);
    expect(total.denied).toBeGreaterThan(0);
    expect(total.settled).toBeGreaterThan(10);
    expect(total.released).toBeGreaterThan(0);
    expect(total.booked).toBeGreaterThan(0);
  }, 120_000);
});
