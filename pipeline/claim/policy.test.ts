/** The claim policy (D6): defaults, overrides, validation like `makeSchedulePolicy`. */
import { describe, expect, test } from 'vitest';
import { DEFAULT_CLAIM_POLICY, MAX_BOARDS_LIMIT, makeClaimPolicy } from './policy.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;

describe('the defaults are the architecture\'s', () => {
  test('lease 30 min, at least 60 s left at the end of a claim, 4 shards, poll reuse 6 h', () => {
    expect(DEFAULT_CLAIM_POLICY).toMatchObject({ leaseMs: 30 * MINUTE, minRemainingLeaseMs: MINUTE, shardCount: 4, pollReuseWindowMs: 6 * HOUR });
    expect(Number.isInteger(DEFAULT_CLAIM_POLICY.maxBoardsDefault)).toBe(true);
  });

  test('the policy is frozen, and makeClaimPolicy() equals the default', () => {
    expect(Object.isFrozen(DEFAULT_CLAIM_POLICY)).toBe(true);
    expect(makeClaimPolicy()).toEqual(DEFAULT_CLAIM_POLICY);
    expect(Object.isFrozen(makeClaimPolicy({ shardCount: 8 }))).toBe(true);
  });

  test('an override changes only its field', () => {
    expect(makeClaimPolicy({ shardCount: 8 })).toEqual({ ...DEFAULT_CLAIM_POLICY, shardCount: 8 });
  });
});

describe('the two board caps are one constant (D6R-2)', () => {
  test('MAX_BOARDS_LIMIT is the largest int32', () => {
    expect(MAX_BOARDS_LIMIT).toBe(2 ** 31 - 1);
  });
});

describe('validation', () => {
  const rows: ReadonlyArray<readonly [name: string, overrides: Parameters<typeof makeClaimPolicy>[0], valid: boolean]> = [
    ['lease of 2 ms with a minimum remaining of 1 ms', { leaseMs: 2, minRemainingLeaseMs: 1 }, true],
    ['lease of 1 ms with a minimum remaining of 1 ms', { leaseMs: 1, minRemainingLeaseMs: 1 }, false],
    ['lease of 1 ms with a minimum remaining of 0 (D6R-1)', { leaseMs: 1, minRemainingLeaseMs: 0 }, false],
    ['lease of 1 ms with the default minimum remaining', { leaseMs: 1 }, false],
    ['lease of 0', { leaseMs: 0 }, false],
    ['lease of 24 h', { leaseMs: 24 * HOUR }, true],
    ['lease past 24 h', { leaseMs: 24 * HOUR + 1 }, false],
    ['fractional lease', { leaseMs: 1.5 }, false],
    ['minimum remaining of 0 (D6R-1: a positive minimum is required)', { minRemainingLeaseMs: 0 }, false],
    ['minimum remaining of 1 ms', { minRemainingLeaseMs: 1 }, true],
    ['a 20 ms lease with a minimum remaining of 0 (D6R-1)', { leaseMs: 20, minRemainingLeaseMs: 0 }, false],
    ['negative minimum remaining', { minRemainingLeaseMs: -1 }, false],
    ['fractional minimum remaining', { minRemainingLeaseMs: 0.5 }, false],
    ['NaN minimum remaining', { minRemainingLeaseMs: Number.NaN }, false],
    ['lease of exactly twice the minimum remaining', { leaseMs: 2 * MINUTE, minRemainingLeaseMs: MINUTE }, true],
    ['lease of twice the minimum remaining minus 1 ms', { leaseMs: 2 * MINUTE - 1, minRemainingLeaseMs: MINUTE }, false],
    ['a 20 ms lease with a 10 ms minimum remaining', { leaseMs: 20, minRemainingLeaseMs: 10 }, true],
    ['a minimum remaining that leaves no room (lease 10 min, minimum 6 min)', { leaseMs: 10 * MINUTE, minRemainingLeaseMs: 6 * MINUTE }, false],
    ['NaN lease', { leaseMs: Number.NaN }, false],
    ['1 shard', { shardCount: 1 }, true],
    ['0 shards', { shardCount: 0 }, false],
    ['1024 shards', { shardCount: 1024 }, true],
    ['1025 shards', { shardCount: 1025 }, false],
    ['fractional shards', { shardCount: 2.5 }, false],
    ['reuse window of 1 ms', { pollReuseWindowMs: 1 }, true],
    ['reuse window of 0', { pollReuseWindowMs: 0 }, false],
    ['infinite reuse window', { pollReuseWindowMs: Number.POSITIVE_INFINITY }, false],
    ['maxBoardsDefault 0 (claims nothing)', { maxBoardsDefault: 0 }, true],
    ['negative maxBoardsDefault', { maxBoardsDefault: -1 }, false],
    ['fractional maxBoardsDefault', { maxBoardsDefault: 0.5 }, false],
    ['maxBoardsDefault 1,000,001 (the old cap, now accepted)', { maxBoardsDefault: 1_000_001 }, true],
    ['maxBoardsDefault at the shared maximum 2^31 - 1 (D6R-2)', { maxBoardsDefault: 2 ** 31 - 1 }, true],
    ['maxBoardsDefault one above the shared maximum', { maxBoardsDefault: 2 ** 31 }, false],
  ];

  test.each(rows.map((row) => [row[0], row] as const))('%s', (_name, [, overrides, valid]) => {
    if (valid) expect(() => makeClaimPolicy(overrides)).not.toThrow();
    else expect(() => makeClaimPolicy(overrides)).toThrow(RangeError);
  });
});
