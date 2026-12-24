// Row D12, part A: the PURE part of the spend guard (money, prices, period, worst case, the cap policy). No database, no clock. Every sentence of contract C5 1 is a table row.
import { describe, expect, test } from 'vitest';
import { actualCost, CAP_POLICY, ceilDiv, decide, formatUsd, headroom, isProviderPeriod, MAX_LEDGER_MICRO, microToUsd, PRICE_TABLE, priceFor, providerPeriod, reserveLeft, usdToMicro, worstCase, type LedgerView } from './index.ts';
import { TEST_PRICES, MODEL, seeded } from './testing/rig.ts';

const B = (n: number): bigint => BigInt(n);

describe('money: integer micro-USD, never a float', () => {
  test.each([
    ['0', 0],
    ['5', 5_000_000],
    ['0.5', 500_000],
    ['0.000001', 1],
    ['12.345600', 12_345_600],
    ['999999.999999', 999_999_999_999],
  ])('usdToMicro(%s) = %i', (text, micro) => {
    expect(usdToMicro(text)).toBe(B(micro));
  });

  test.each(['', '-1', '1e3', '0.0000001', '1.', '.5', '1,5', 'abc', '1234567', ' 1'])('usdToMicro refuses %j', (text) => {
    expect(() => usdToMicro(text)).toThrow(RangeError);
  });

  test('microToUsd prints the six decimals the ledger stores, and refuses what the ledger cannot hold', () => {
    expect(microToUsd(B(0))).toBe('0.000000');
    expect(microToUsd(B(5_000_000))).toBe('5.000000');
    expect(microToUsd(B(1))).toBe('0.000001');
    expect(microToUsd(MAX_LEDGER_MICRO)).toBe('999999.999999');
    expect(() => microToUsd(B(-1))).toThrow(RangeError);
    expect(() => microToUsd(MAX_LEDGER_MICRO + B(1))).toThrow(RangeError);
  });

  test('round trip text <-> micro over a seeded sweep (property test against a BigInt model)', () => {
    const random = seeded(12);
    for (let index = 0; index < 2000; index += 1) {
      const micro = BigInt(Math.floor(random() * 1e12)) % (MAX_LEDGER_MICRO + B(1));
      expect(usdToMicro(microToUsd(micro))).toBe(micro);
    }
  });

  test('ceilDiv rounds UP, exactly, for any size', () => {
    expect(ceilDiv(B(0), B(7))).toBe(B(0));
    expect(ceilDiv(B(1), B(7))).toBe(B(1));
    expect(ceilDiv(B(7), B(7))).toBe(B(1));
    expect(ceilDiv(B(8), B(7))).toBe(B(2));
    expect(() => ceilDiv(B(-1), B(7))).toThrow(RangeError);
    expect(() => ceilDiv(B(1), B(0))).toThrow(RangeError);
  });

  test('formatUsd is for display only', () => {
    expect(formatUsd(B(5_000_000))).toBe('$5.0');
    expect(formatUsd(B(1_234_500))).toBe('$1.2345');
  });
});

describe('period: the UTC month of the SEND time', () => {
  test.each([
    ['2026-12-15T10:00:00.000Z', '2026-12'],
    ['2026-12-31T23:59:59.999Z', '2026-12'],
    ['2027-01-01T00:00:00.000Z', '2027-01'],
    ['2026-01-01T00:00:00.000Z', '2026-01'],
    ['2026-02-28T23:59:59.000Z', '2026-02'],
    ['2028-02-29T12:00:00.000Z', '2028-02'],
  ])('providerPeriod(%s) = %s', (instant, period) => {
    expect(providerPeriod(new Date(instant))).toBe(period);
  });

  test('a local offset never moves the month: 31 Dec 23:30 at UTC-5 is already January in UTC', () => {
    expect(providerPeriod(new Date('2026-12-31T23:30:00-05:00'))).toBe('2027-01');
    expect(providerPeriod(new Date('2027-01-01T00:30:00+05:00'))).toBe('2026-12');
  });

  test('an invalid date throws', () => {
    expect(() => providerPeriod(new Date('nope'))).toThrow(RangeError);
    expect(isProviderPeriod('2026-12')).toBe(true);
    expect(isProviderPeriod('2026-13')).toBe(false);
    expect(isProviderPeriod('2026-1')).toBe(false);
  });
});

describe('prices: data, unverified, an unknown model is refused', () => {
  test('every entry of the production table says it is unverified and where it comes from', () => {
    expect(Object.keys(PRICE_TABLE).length).toBeGreaterThan(0);
    for (const entry of Object.values(PRICE_TABLE)) {
      expect(entry.verified).toBe(false);
      expect(entry.source.length).toBeGreaterThan(10);
      expect(entry.inputMicroPerMTok > B(0) && entry.outputMicroPerMTok > B(0)).toBe(true);
    }
  });

  test('a model id is looked up by its own key only', () => {
    expect(priceFor(PRICE_TABLE, 'claude-haiku-5-5')).not.toBeNull();
    for (const model of ['nope', '', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) expect(priceFor(PRICE_TABLE, model)).toBeNull();
    expect(worstCase({ model: 'constructor', inputTokens: 1, maxTokens: 1 })).toEqual({ ok: false, reason: 'unknown_model' });
  });
});

describe('worstCase and actualCost: integer arithmetic, rounded up', () => {
  const price = (input: number, output: number) => ({ m: { inputMicroPerMTok: B(input), outputMicroPerMTok: B(output), source: 'test', verified: false } });

  test('the formula: bounded input x input price + max_tokens x output price, one rounding up', () => {
    // USD 1 / M in, USD 1 / M out: one micro-USD per token.
    expect(worstCase({ model: MODEL, inputTokens: 300, maxTokens: 50 }, TEST_PRICES)).toEqual({ ok: true, micro: B(350) });
    // 3 tokens in at 0.5 micro each plus 1 token out at 0.25 micro: 1.75 micro, rounded UP to 2.
    expect(worstCase({ model: 'm', inputTokens: 3, maxTokens: 1 }, price(500_000, 250_000))).toEqual({ ok: true, micro: B(2) });
    // A fraction of a micro-USD still reserves one micro-USD, never zero.
    expect(worstCase({ model: 'm', inputTokens: 0, maxTokens: 1 }, price(1, 1))).toEqual({ ok: true, micro: B(1) });
    // The placeholder haiku entry: 1,000 in + 200 out = 5,000 + 5,000 micro.
    expect(worstCase({ model: 'claude-haiku-5-5', inputTokens: 1000, maxTokens: 200 })).toEqual({ ok: true, micro: B(5000 + 5000) });
  });

  test('bad bounds are typed refusals, never a guess', () => {
    for (const bounds of [
      { inputTokens: -1, maxTokens: 1 },
      { inputTokens: 1.5, maxTokens: 1 },
      { inputTokens: Number.NaN, maxTokens: 1 },
      { inputTokens: 0, maxTokens: 0 },
      { inputTokens: 0, maxTokens: Number.POSITIVE_INFINITY },
      { inputTokens: 1e12, maxTokens: 1 },
    ]) {
      expect(worstCase({ model: MODEL, ...bounds }, TEST_PRICES)).toEqual({ ok: false, reason: 'invalid_request' });
    }
    expect(worstCase({ model: 'unlisted', inputTokens: 1, maxTokens: 1 }, TEST_PRICES)).toEqual({ ok: false, reason: 'unknown_model' });
  });

  test('property: worst case equals a BigInt model, and no usage within the bounds costs more than it (seeded)', () => {
    const random = seeded(7);
    const prices = { m: { inputMicroPerMTok: B(800_000), outputMicroPerMTok: B(4_000_000), source: 'test', verified: false } };
    for (let index = 0; index < 3000; index += 1) {
      const inputTokens = Math.floor(random() * 200_000);
      const maxTokens = 1 + Math.floor(random() * 8_000);
      const result = worstCase({ model: 'm', inputTokens, maxTokens }, prices);
      const model = (BigInt(inputTokens) * B(800_000) + BigInt(maxTokens) * B(4_000_000) + B(999_999)) / B(1_000_000);
      expect(result).toEqual({ ok: true, micro: model });
      const inTokens = Math.floor(random() * (inputTokens + 1));
      const outTokens = Math.floor(random() * (maxTokens + 1));
      const actual = actualCost({ model: 'm', inputTokens: inTokens, outputTokens: outTokens }, prices);
      expect(actual.ok && result.ok && actual.micro <= result.micro).toBe(true);
    }
  });

  test('integer arithmetic has no float in it: a value beyond 2^53 stays exact', () => {
    const big = worstCase({ model: 'm', inputTokens: 99_999_999, maxTokens: 99_999_999 }, { m: { inputMicroPerMTok: B(9_007_199_254), outputMicroPerMTok: B(9_007_199_254), source: 'test', verified: false } });
    // 199,999,998 tokens x 9,007,199,254 / 1e6 = 1,801,439,848,... exactly (above 2^53 before the division).
    expect(big).toEqual({ ok: false, reason: 'invalid_request' });
    const exact = worstCase({ model: 'm', inputTokens: 99_999_999, maxTokens: 1 }, { m: { inputMicroPerMTok: B(9_007_199_254), outputMicroPerMTok: B(1), source: 'test', verified: false } });
    expect(exact).toEqual({ ok: true, micro: (BigInt(99_999_999) * B(9_007_199_254) + B(1) + B(999_999)) / B(1_000_000) });
  });
});

/** A ledger view in dollars, for the table of C5 1. */
const view = (v: { total: number; core?: number; nonCore?: number; evalRun?: number }): LedgerView => ({
  total: BigInt(Math.round(v.total * 1e6)),
  core: BigInt(Math.round((v.core ?? 0) * 1e6)),
  nonCore: BigInt(Math.round((v.nonCore ?? 0) * 1e6)),
  evalRun: BigInt(Math.round((v.evalRun ?? 0) * 1e6)),
});
const w = (dollars: number): bigint => BigInt(Math.round(dollars * 1e6));

describe('C5 1, sentence by sentence: "refuse if billed + reserved + worst_case > cap(kind)"', () => {
  type Row = [name: string, kind: 'core' | 'optional' | 'eval', ledger: ReturnType<typeof view>, worst: number, expected: 'ok' | string];
  const rows: Row[] = [
    // "$5 total"
    ['total: just under (4.99 + 0.009999)', 'core', view({ total: 4.99, core: 4.99 }), 0.009999, 'ok'],
    ['total: EXACTLY at the cap is allowed (4.99 + 0.01 = 5)', 'core', view({ total: 4.99, core: 4.99 }), 0.01, 'ok'],
    ['total: one micro-USD over is refused', 'core', view({ total: 4.99, core: 4.99 }), 0.010001, 'total_cap'],
    ['total: an empty ledger, a request of exactly 5', 'core', view({ total: 0 }), 5, 'ok'],
    ['total: an empty ledger, a request of 5.000001', 'core', view({ total: 0 }), 5.000001, 'total_cap'],
    ['total: the cap binds an optional request too (3 core + 1.99 optional, then 0.02)', 'optional', view({ total: 4.99, core: 3, nonCore: 1.99 }), 0.02, 'total_cap'],
    // "optional kinds <= $2 billed-plus-reserved"
    ['optional: just under (1.5 + 0.499999)', 'optional', view({ total: 1.5, nonCore: 1.5 }), 0.499999, 'ok'],
    ['optional: EXACTLY at the cap is allowed (1.5 + 0.5 = 2)', 'optional', view({ total: 1.5, nonCore: 1.5 }), 0.5, 'ok'],
    ['optional: one micro-USD over is refused', 'optional', view({ total: 1.5, nonCore: 1.5 }), 0.500001, 'optional_cap'],
    ['optional: eval counts in the same $2 (1.9 eval + 0.1 optional is exactly 2)', 'optional', view({ total: 1.9, nonCore: 1.9 }), 0.1, 'ok'],
    ['optional: eval counts in the same $2 (1.9 eval + 0.100001 optional)', 'optional', view({ total: 1.9, nonCore: 1.9 }), 0.100001, 'optional_cap'],
    ['optional: core spending does not count against the $2 (4 core, 0 optional, then 0.5: total 4.5)', 'optional', view({ total: 4, core: 4 }), 0.5, 'ok'],
    // "core keeps the $3 reserve"
    ['core reserve: core never waits on optional (2 optional spent, core asks for 3)', 'core', view({ total: 2, nonCore: 2 }), 3, 'ok'],
    ['core reserve: core asks for 3.000001 with 2 optional spent', 'core', view({ total: 2, nonCore: 2 }), 3.000001, 'total_cap'],
    ['core reserve: an optional request cannot eat core\'s untouched 3 (optional 2 spent, +0.000001)', 'optional', view({ total: 2, nonCore: 2 }), 0.000001, 'optional_cap'],
    ['core reserve: once core used 3 the reserve is spent: optional may use up to its own $2 cap', 'optional', view({ total: 3, core: 3 }), 2, 'ok'],
    ['core reserve: core used 4 (past its reserve): optional gets what is left under $5 (0.9 + 0.1)', 'optional', view({ total: 4.9, core: 4.9 }), 0.1, 'ok'],
    ['core reserve: core used 4.9, optional asks 0.100001', 'optional', view({ total: 4.9, core: 4.9 }), 0.100001, 'total_cap'],
    // "trusted CI eval has a per-run $0.50 cap in the same statement"
    ['eval run: just under (0.4 + 0.099999)', 'eval', view({ total: 0.4, nonCore: 0.4, evalRun: 0.4 }), 0.099999, 'ok'],
    ['eval run: EXACTLY at the per-run cap is allowed (0.4 + 0.1)', 'eval', view({ total: 0.4, nonCore: 0.4, evalRun: 0.4 }), 0.1, 'ok'],
    ['eval run: one micro-USD over the per-run cap', 'eval', view({ total: 0.4, nonCore: 0.4, evalRun: 0.4 }), 0.100001, 'eval_run_cap'],
    ['eval run: another run with room is not blocked by this run (run total 0, month 0.9 of eval)', 'eval', view({ total: 0.9, nonCore: 0.9, evalRun: 0 }), 0.5, 'ok'],
    ['eval run: the per-run cap binds even when the month has room', 'eval', view({ total: 0, evalRun: 0 }), 0.500001, 'eval_run_cap'],
    ['eval run: the per-run cap does not apply to optional', 'optional', view({ total: 0, evalRun: 9 }), 1, 'ok'],
    // "all four enforced together"
    ['together: eval within its run cap but over the optional cap (1.9 non-core + 0.2, run 0)', 'eval', view({ total: 1.9, nonCore: 1.9, evalRun: 0 }), 0.2, 'optional_cap'],
    ['together: eval within the optional cap but over its run cap (run 0.5 + 0.01)', 'eval', view({ total: 0.5, nonCore: 0.5, evalRun: 0.5 }), 0.01, 'eval_run_cap'],
    ['together: eval over the run cap AND the optional cap AND the total reports the first rule (eval run)', 'eval', view({ total: 4.9, core: 3, nonCore: 1.9, evalRun: 0.5 }), 0.3, 'eval_run_cap'],
    ['together: eval within the run cap, over total (4.8 total, 0.3)', 'eval', view({ total: 4.8, core: 4.8, evalRun: 0.1 }), 0.3, 'total_cap'],
  ];

  test.each(rows)('%s', (_name, kind, ledger, worst, expected) => {
    const decision = decide(CAP_POLICY, ledger, kind, w(worst));
    expect(decision.ok ? 'ok' : decision.reason).toBe(expected);
  });

  test('the production constants are the contract\'s: 5, 2, 3 and 0.50 dollars', () => {
    expect(CAP_POLICY).toEqual({ totalCap: B(5_000_000), optionalCap: B(2_000_000), coreReserve: B(3_000_000), evalRunCap: B(500_000) });
    expect(CAP_POLICY.totalCap - CAP_POLICY.coreReserve).toBe(CAP_POLICY.optionalCap);
  });

  test('the core reserve is its own rule: with an optional cap that is NOT 5 - 3 it fires, and core used shrinks it', () => {
    const loose = { ...CAP_POLICY, optionalCap: w(4) };
    // 1 core used: 2 of the reserve is left. Total 2 (1 core, 1 optional) + 0.5 = 2.5, + 2 reserve left = 4.5 <= 5: allowed.
    expect(decide(loose, view({ total: 2, core: 1, nonCore: 1 }), 'optional', w(0.5)).ok).toBe(true);
    // Same ledger, +1.1: total 3.1 + 2 reserve left = 5.1 > 5, and the loose optional cap (4) is not reached (2.1).
    expect(decide(loose, view({ total: 2, core: 1, nonCore: 1 }), 'optional', w(1.1))).toEqual({ ok: false, reason: 'core_reserve' });
    // Exactly at the reserve boundary: 3 + 2 = 5.
    expect(decide(loose, view({ total: 2, core: 1, nonCore: 1 }), 'optional', w(1)).ok).toBe(true);
    // Core used 3 of its reserve: nothing is left to protect.
    expect(reserveLeft(CAP_POLICY, view({ total: 3, core: 3 }))).toBe(B(0));
    expect(reserveLeft(CAP_POLICY, view({ total: 4, core: 4 }))).toBe(B(0));
    expect(reserveLeft(CAP_POLICY, view({ total: 1, core: 1 }))).toBe(w(2));
  });

  test('headroom is the largest request that still passes, per kind, never negative', () => {
    const cases: [ReturnType<typeof view>, 'core' | 'optional' | 'eval'][] = [
      [view({ total: 0 }), 'core'],
      [view({ total: 0 }), 'optional'],
      [view({ total: 2, nonCore: 2 }), 'optional'],
      [view({ total: 4.9, core: 4.9 }), 'optional'],
      [view({ total: 5.5, core: 5.5 }), 'core'],
      [view({ total: 3.5, core: 3, nonCore: 0.5 }), 'eval'],
    ];
    for (const [ledger, kind] of cases) {
      const room = headroom(CAP_POLICY, ledger, kind);
      expect(room >= B(0)).toBe(true);
      // headroom ignores the per-run cap (it needs a run id), so lift it for this comparison.
      const policy = { ...CAP_POLICY, evalRunCap: w(100) };
      if (room > B(0)) expect(decide(policy, { ...ledger, evalRun: B(0) }, kind, room)).toEqual({ ok: true });
      expect(decide(policy, { ...ledger, evalRun: B(0) }, kind, room + B(1)).ok).toBe(false);
    }
  });
});
