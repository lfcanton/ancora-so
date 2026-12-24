// Row D12, part D: the rules-only fallback seam `withGuard` with a FAKE provider, against a REAL local PostgreSQL. A denial never calls the provider and never throws; success settles with the
// actual cost; a rejection settles 0; a timeout or an unknown outcome keeps the reservation; the guard never retries. No model, no key, no network.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { reconcile, releaseHold, status, withGuard, type GuardDeps, type GuardedAttempt, type GuardedRequest, type ProviderOutcome, type SpendClient } from './index.ts';
import { DAY, ledger, MODEL, one, OPTIONS, T0, createRig, usd, type SpendRig } from './testing/rig.ts';
import { usdToMicro } from './money.ts';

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
let clock = T0;
const deps = (client: SpendClient = rig.pool): GuardDeps => ({ client, now: () => clock, ...OPTIONS });
const req = (kind: 'core' | 'optional' | 'eval' = 'core', extra: Partial<GuardedRequest> = {}): GuardedRequest => ({
  attemptId: randomUUID(),
  kind,
  runId: kind === 'eval' ? 'run-w' : null,
  model: MODEL,
  inputTokens: 300,
  maxTokens: 100,
  ...extra,
});
beforeEach(() => {
  clock = T0;
});

/** A fake provider: records its calls and answers from a script. */
function provider<T>(answer: (attempt: GuardedAttempt, call: number) => Promise<ProviderOutcome<T>> | ProviderOutcome<T>) {
  const calls: GuardedAttempt[] = [];
  const call = async (attempt: GuardedAttempt): Promise<ProviderOutcome<T>> => {
    calls.push(attempt);
    return answer(attempt, calls.length);
  };
  return { call, calls };
}
const ok = (inputTokens: number, outputTokens: number): ProviderOutcome<string> => ({ status: 'ok', value: 'answer', usage: { inputTokens, outputTokens } });
const money = async () => {
  const row = await ledger(rig.session, PERIOD);
  return { billed: usdToMicro(String(row.billed)), reserved: usdToMicro(String(row.reserved)) };
};
const stateOf = async (attemptId: string) => (await one(rig.session, `SELECT state FROM attempts WHERE attempt_id = $1`, [attemptId])).state;

/** A call whose outcome is unknown: its worst case stays HELD, so the ledger is as full as the test needs. */
const hold = (kind: 'core' | 'optional' | 'eval', micro: bigint, extra: Partial<GuardedRequest> = {}) =>
  withGuard(deps(), req(kind, { inputTokens: 0, maxTokens: Number(micro), ...extra }), provider(() => ({ status: 'unknown' as const })).call);

describe('denied: the provider is never called, nothing throws, the caller falls back to rules-only', () => {
  test.each([
    ['total cap', 'core', usd(5), 'total_cap'],
    ['optional cap', 'optional', usd(2), 'optional_cap'],
  ] as const)('%s', async (_name, kind, held, reason) => {
    expect((await hold(kind, held)).kind).toBe('uncertain');
    const spy = provider(() => ok(1, 1));
    expect(await withGuard(deps(), req(kind, { inputTokens: 1, maxTokens: 1 }), spy.call)).toEqual({ kind: 'denied', reason });
    expect(spy.calls).toHaveLength(0);
  });

  test('an unknown model, an invalid request and an eval without a run id', async () => {
    const spy = provider(() => ok(1, 1));
    expect(await withGuard(deps(), req('core', { model: 'gpt-nope' }), spy.call)).toEqual({ kind: 'denied', reason: 'unknown_model' });
    expect(await withGuard(deps(), req('core', { maxTokens: 0 }), spy.call)).toEqual({ kind: 'denied', reason: 'invalid_request' });
    expect(await withGuard(deps(), req('eval', { runId: null }), spy.call)).toEqual({ kind: 'denied', reason: 'invalid_request' });
    expect(spy.calls).toHaveLength(0);
  });

  test('an unavailable ledger is a denial (ledger_unavailable): the provider is not called', async () => {
    const dead: SpendClient = { query: () => Promise.reject(new Error('down')) };
    const spy = provider(() => ok(1, 1));
    expect(await withGuard(deps(dead), req(), spy.call)).toEqual({ kind: 'denied', reason: 'ledger_unavailable' });
    expect(spy.calls).toHaveLength(0);
  });

  test('the per-run eval cap denies the next call of the run without a provider call', async () => {
    const spy = provider(() => ok(10, 10));
    expect((await hold('eval', usd(0.5))).kind).toBe('uncertain');
    expect(await withGuard(deps(), req('eval', { inputTokens: 0, maxTokens: 1 }), spy.call)).toEqual({ kind: 'denied', reason: 'eval_run_cap' });
    expect(spy.calls).toHaveLength(0);
  });
});

describe('admitted: one provider call, then settle, release or keep', () => {
  test('success settles with the cost of the reported usage (not the worst case) and hands back the value', async () => {
    const spy = provider(() => ok(120, 40));
    const request = req('core', { inputTokens: 300, maxTokens: 100 });
    const result = await withGuard(deps(), request, spy.call);
    expect(result).toMatchObject({ kind: 'ok', attemptId: request.attemptId, value: 'answer', settle: { ok: true, billedMicro: BigInt(160), releasedMicro: BigInt(400), overspendMicro: BigInt(0) } });
    expect(spy.calls).toEqual([{ attemptId: request.attemptId, period: PERIOD, kind: 'core', model: MODEL, maxTokens: 100, runId: null }]);
    expect(await money()).toEqual({ billed: BigInt(160), reserved: BigInt(0) });
    expect(await stateOf(request.attemptId)).toBe('settled');
  });

  test('a provider that reports more usage than the bounds is settled in full and flagged', async () => {
    const spy = provider(() => ok(500, 200));
    const result = await withGuard(deps(), req('core', { inputTokens: 300, maxTokens: 100 }), spy.call);
    expect(result).toMatchObject({ kind: 'ok', settle: { ok: true, billedMicro: BigInt(700), overspendMicro: BigInt(300) } });
  });

  test('"rejected before processing" settles with 0 and releases the reservation', async () => {
    const spy = provider(() => ({ status: 'rejected', error: new Error('400 invalid request') }));
    const request = req('optional');
    const result = await withGuard(deps(), request, spy.call);
    expect(result).toMatchObject({ kind: 'rejected', attemptId: request.attemptId, settle: { ok: true, billedMicro: BigInt(0), releasedMicro: BigInt(400) } });
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(0) });
  });

  test.each([
    ['an unknown outcome', () => ({ status: 'unknown' as const, error: new Error('timeout') })],
    ['a thrown error', () => {
      throw new Error('socket hang up');
    }],
    ['a rejected promise', () => Promise.reject(new Error('ECONNRESET'))],
    ['no recognised outcome', () => undefined as never],
    ['an ok without usage', () => ({ status: 'ok' as const, value: 'x', usage: undefined as never })],
    ['an ok with unpriceable usage', () => ({ status: 'ok' as const, value: 'x', usage: { inputTokens: -1, outputTokens: 2 } })],
  ])('%s: the attempt is uncertain and its reservation STAYS held; the provider was called once', async (_name, answer) => {
    const spy = provider(answer as never);
    const request = req('core');
    const result = await withGuard(deps(), request, spy.call);
    expect(result).toMatchObject({ kind: 'uncertain', attemptId: request.attemptId, mark: { ok: true, state: 'uncertain' } });
    expect(spy.calls).toHaveLength(1);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(400) });
    expect(await stateOf(request.attemptId)).toBe('uncertain');
  });

  test('the guard never retries by itself; the caller\'s retry is a NEW attempt with its own reservation, and the first exposure stays', async () => {
    const spy = provider((_attempt, call) => (call === 1 ? { status: 'unknown', error: new Error('timeout') } : ok(100, 50)));
    const first = await withGuard(deps(), req('core'), spy.call);
    expect(first.kind).toBe('uncertain');
    expect(spy.calls).toHaveLength(1);
    const second = await withGuard(deps(), req('core'), spy.call);
    expect(second.kind).toBe('ok');
    expect(spy.calls).toHaveLength(2);
    expect(spy.calls[0]?.attemptId).not.toBe(spy.calls[1]?.attemptId);
    expect(await money()).toEqual({ billed: BigInt(150), reserved: BigInt(400) });
    expect(await status(rig.pool, PERIOD)).toMatchObject({ ok: true, uncertainCount: 1 });
  });

  test('D12-1: a replayed attempt id NEVER dispatches: one id, two calls, one provider call; the replay reports the attempt\'s state', async () => {
    const request = req('core');
    const spy = provider(() => ok(10, 10));
    expect((await withGuard(deps(), request, spy.call)).kind).toBe('ok');
    expect(await withGuard(deps(), request, spy.call)).toEqual({ kind: 'replay', attemptId: request.attemptId, state: 'settled' });
    expect(spy.calls).toHaveLength(1);
    expect((await one(rig.session, `SELECT COUNT(*)::int AS n FROM attempts`)).n).toBe(1);
    expect(await money()).toEqual({ billed: BigInt(20), reserved: BigInt(0) });
  });

  test('D12-1: a replay of an uncertain attempt reports uncertain and never dispatches; 6 parallel calls of one id make one provider call', async () => {
    const request = req('core');
    const spy = provider(() => ({ status: 'unknown' as const }));
    await withGuard(deps(), request, spy.call);
    expect(await withGuard(deps(), request, spy.call)).toEqual({ kind: 'replay', attemptId: request.attemptId, state: 'uncertain' });
    const parallel = req('core');
    const spy2 = provider(() => ok(5, 5));
    const results = await Promise.all(Array.from({ length: 6 }, () => withGuard(deps(), parallel, spy2.call)));
    expect(spy2.calls).toHaveLength(1);
    expect(results.filter((result) => result.kind === 'ok')).toHaveLength(1);
    expect(results.filter((result) => result.kind === 'replay')).toHaveLength(5);
  });

  test('D12-5: a lost COMMIT acknowledgement leaves the hold; the second call with the same id does NOT dispatch (the first call did not either)', async () => {
    let loseNextCommit = true;
    const flaky: SpendClient = {
      query: async (text, values) => {
        const result = await rig.session.query(text, values);
        if (text === 'COMMIT' && loseNextCommit) {
          loseNextCommit = false;
          throw new Error('connection lost after the commit');
        }
        return result as never;
      },
    };
    const request = req('core');
    const spy = provider(() => ok(10, 10));
    expect(await withGuard(deps(flaky), request, spy.call)).toEqual({ kind: 'denied', reason: 'ledger_unavailable' });
    expect(spy.calls).toHaveLength(0);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(400) });
    expect(await withGuard(deps(), request, spy.call)).toEqual({ kind: 'replay', attemptId: request.attemptId, state: 'sent' });
    expect(spy.calls).toHaveLength(0);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(400) });
  });

  test('D12-2: the clock crosses midnight between the admission and the send: the attempt is cancelled (settled at 0, "not sent"), the provider is not called, the answer is period_changed', async () => {
    let flipped = false;
    const session: SpendClient = {
      query: async (text, values) => {
        const result = await rig.session.query(text, values);
        if (text === 'COMMIT') flipped = true; // the reserve has committed: the next clock read is already January
        return result as never;
      },
    };
    const december = new Date('2026-12-31T23:59:59.900Z');
    const january = new Date('2027-01-01T00:00:00.100Z');
    const spy = provider(() => ok(10, 10));
    const request = req('core');
    const result = await withGuard({ client: session, now: () => (flipped ? january : december), ...OPTIONS }, request, spy.call);
    expect(result).toEqual({ kind: 'denied', reason: 'period_changed' });
    expect(spy.calls).toHaveLength(0);
    expect(await stateOf(request.attemptId)).toBe('settled');
    expect((await one(rig.session, `SELECT billed_usd::text AS b FROM attempts WHERE attempt_id = $1`, [request.attemptId])).b).toBe('0.000000');
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(0) });
    expect((await rig.session.query(`SELECT provider_period FROM model_spend ORDER BY 1`)).rows).toEqual([{ provider_period: '2026-12' }]);
    // the caller's retry is a NEW attempt, reserved in the new month
    flipped = true;
    const retry = await withGuard({ client: rig.pool, now: () => january, ...OPTIONS }, req('core'), spy.call);
    expect(retry).toMatchObject({ kind: 'ok', settle: { ok: true, period: '2027-01' } });
  });

  test('D12-6: the connection dies after the provider answered: the VALUE IS WITHHELD (ledger_unavailable, rules-only), the hold is kept', async () => {
    const victim = await rig.db.connect();
    victim.on('error', () => undefined); // the backend is killed on purpose
    const pid = Number((await victim.query(`SELECT pg_backend_pid() AS pid`)).rows[0]?.pid);
    const request = req('core');
    const spy = provider(async () => {
      await rig.session.query(`SELECT pg_terminate_backend($1)`, [pid]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return ok(50, 50);
    });
    const result = await withGuard(deps(victim as unknown as SpendClient), request, spy.call);
    expect(result.kind).toBe('ledger_unavailable');
    expect(JSON.stringify(result, (_key, value) => (typeof value === 'bigint' ? value.toString() : value))).not.toContain('answer');
    expect(result).toMatchObject({ attemptId: request.attemptId, mark: { ok: false, reason: 'ledger_unavailable' } });
    expect(spy.calls).toHaveLength(1);
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(400) });
    expect(await stateOf(request.attemptId)).toBe('sent');
  });

  test('D12-6: a settle that fails while the connection still works marks the attempt uncertain, keeps the hold and withholds the value', async () => {
    let failSettle = false;
    const session: SpendClient = {
      query: (text, values) => {
        if (failSettle && /state = 'settled'/.test(text)) return Promise.reject(new Error('lost connection'));
        return rig.session.query(text, values) as never;
      },
    };
    const request = req('core');
    const spy = provider(() => {
      failSettle = true;
      return ok(50, 50);
    });
    const result = await withGuard(deps(session), request, spy.call);
    failSettle = false;
    expect(result).toMatchObject({ kind: 'ledger_unavailable', attemptId: request.attemptId, mark: { ok: true, state: 'uncertain' } });
    expect(result).not.toHaveProperty('value');
    expect(await money()).toEqual({ billed: BigInt(0), reserved: BigInt(400) });
    expect(await stateOf(request.attemptId)).toBe('uncertain');
  });

  test('month-end: two attempts of one logical call land in the periods of their own send time', async () => {
    const spy = provider((_attempt, call) => (call === 1 ? { status: 'unknown', error: new Error('timeout') } : ok(100, 100)));
    clock = new Date('2026-12-31T23:59:59.000Z');
    const first = await withGuard(deps(), req('core'), spy.call);
    clock = new Date('2027-01-01T00:00:02.000Z');
    const second = await withGuard(deps(), req('core'), spy.call);
    expect(first.kind).toBe('uncertain');
    expect(second).toMatchObject({ kind: 'ok', settle: { ok: true, period: '2027-01' } });
    expect(spy.calls.map((attempt) => attempt.period)).toEqual(['2026-12', '2027-01']);
    expect(await status(rig.pool, '2026-12')).toMatchObject({ ok: true, reservedMicro: BigInt(400), billedMicro: BigInt(0) });
    expect(await status(rig.pool, '2027-01')).toMatchObject({ ok: true, reservedMicro: BigInt(0), billedMicro: BigInt(200) });
  });

  test('uncertain holds stay until an operator releases them with evidence: reconcile alone never reopens the caps (J122 d)', async () => {
    const spy = provider(() => ({ status: 'unknown', error: new Error('timeout') }));
    const held = req('core', { inputTokens: 0, maxTokens: Number(usd(5)) });
    await withGuard(deps(), held, spy.call);
    expect(await withGuard(deps(), req('core', { inputTokens: 0, maxTokens: 1 }), spy.call)).toEqual({ kind: 'denied', reason: 'total_cap' });
    const done = await reconcile(rig.pool, PERIOD, BigInt(0), { now: new Date(T0.getTime() + 2 * DAY) });
    expect(done).toMatchObject({ ok: true, heldUncertainMicro: usd(5), shortfallMicro: BigInt(0) });
    expect(await withGuard(deps(), req('core', { inputTokens: 0, maxTokens: 1 }), spy.call)).toEqual({ kind: 'denied', reason: 'total_cap' });
    expect((await releaseHold(rig.pool, held.attemptId, { evidence: 'console shows no charge for this request', now: new Date(T0.getTime() + 2 * DAY) })).ok).toBe(true);
    expect((await withGuard(deps(), req('core', { inputTokens: 0, maxTokens: 1 }), provider(() => ok(0, 1)).call)).kind).toBe('ok');
  });
});
