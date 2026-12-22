/** Sharding (D6 decision 2), pure: the table of `shardOf`, its distribution, its refusals and the SQL fragment. The database parity is in `claimBoards.db.test.ts`. */
import { describe, expect, test } from 'vitest';
import { InvalidClaimInputError } from './errors.ts';
import { SHARD_MODULUS, SHARD_MULTIPLIER, shardExpressionSql, shardOf } from './shard.ts';

describe('shardOf', () => {
  // Expected values computed independently (Python, arbitrary-precision integers): ((id * 2654435761) mod 2^32) mod N.
  const table: ReadonlyArray<readonly [id: number, n1: number, n4: number, n7: number, n8: number]> = [
    [1, 0, 1, 5, 1],
    [2, 0, 2, 6, 2],
    [3, 0, 3, 4, 3],
    [4, 0, 0, 5, 4],
    [5, 0, 1, 6, 5],
    [6, 0, 2, 4, 6],
    [7, 0, 3, 5, 7],
    [8, 0, 0, 3, 0],
    [1000, 0, 0, 1, 0],
    [123456789, 0, 1, 1, 5],
    [2 ** 31 - 1, 0, 3, 1, 7],
    [2 ** 32, 0, 0, 0, 0],
    [Number.MAX_SAFE_INTEGER, 0, 3, 6, 7],
  ];

  test.each(table.map((row) => [row[0], row] as const))('id %s', (_id, [id, n1, n4, n7, n8]) => {
    expect([shardOf(id, 1), shardOf(id, 4), shardOf(id, 7), shardOf(id, 8)]).toEqual([n1, n4, n7, n8]);
  });

  test('the constants are the brief\'s (Knuth multiplicative hash on 32 bits)', () => {
    expect(SHARD_MULTIPLIER).toBe(2654435761);
    expect(SHARD_MODULUS).toBe(2 ** 32);
  });

  test('4 shards over 10,000 sequential ids are within 5% of an even split', () => {
    const counts = [0, 0, 0, 0];
    for (let id = 1; id <= 10_000; id++) counts[shardOf(id, 4)]++;
    for (const count of counts) expect(Math.abs(count - 2500) / 2500, `counts ${counts.join(',')}`).toBeLessThanOrEqual(0.05);
  });

  test('7 shards over 10,000 sequential ids are within 5% of an even split too', () => {
    const counts = Array.from({ length: 7 }, () => 0);
    for (let id = 1; id <= 10_000; id++) counts[shardOf(id, 7)]++;
    for (const count of counts) expect(Math.abs(count - 10_000 / 7) / (10_000 / 7), `counts ${counts.join(',')}`).toBeLessThanOrEqual(0.05);
  });

  test('every id has exactly one shard, in range, and the answer is stable', () => {
    for (const n of [1, 2, 3, 4, 7, 16]) {
      for (let id = 1; id <= 200; id++) {
        const shard = shardOf(id, n);
        expect(shard).toBeGreaterThanOrEqual(0);
        expect(shard).toBeLessThan(n);
        expect(shardOf(id, n)).toBe(shard);
      }
    }
  });

  test('KNOWN LIMIT (documented): for a power-of-two N the shard is a permutation of id mod N, so ids that are all multiples of N land in one shard', () => {
    const multiplesOfFour = Array.from({ length: 1000 }, (_, index) => shardOf((index + 1) * 4, 4));
    expect(new Set(multiplesOfFour).size).toBe(1);
    // A prime N does not have it.
    const withSeven = Array.from({ length: 1000 }, (_, index) => shardOf((index + 1) * 4, 7));
    expect(new Set(withSeven).size).toBe(7);
  });

  // The claim's id domain is 1 … 2^53 − 1 (boardId.ts): 0 and the negatives are outside it, and so is anything a number cannot hold exactly.
  test.each([0, -1, -(2 ** 31), 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, 2 ** 63 - 1, Number.POSITIVE_INFINITY, '5' as unknown as number])('id %s is refused', (id) => {
    expect(() => shardOf(id, 4)).toThrow(InvalidClaimInputError);
  });

  test('the domain edges: 1 and 2^53 − 1 are accepted', () => {
    expect(() => shardOf(1, 4)).not.toThrow();
    expect(() => shardOf(Number.MAX_SAFE_INTEGER, 4)).not.toThrow();
  });

  test.each([0, -2, 1.5, Number.NaN])('shardCount %s is refused', (count) => {
    expect(() => shardOf(1, count)).toThrow(InvalidClaimInputError);
  });
});

describe('shardExpressionSql', () => {
  test('numeric arithmetic with the constants of the TypeScript twin', () => {
    expect(shardExpressionSql('boards.id', '$6')).toBe(`mod(mod(boards.id::numeric * ${SHARD_MULTIPLIER}, ${SHARD_MODULUS}), $6::numeric)`);
  });

  test.each(['id; DROP TABLE boards', 'boards.id::text', "x'", 'a b', '', '1id'])('a column that is not a plain name (%j) is refused', (column) => {
    expect(() => shardExpressionSql(column, '$1')).toThrow(InvalidClaimInputError);
  });

  test.each(['1', '$0', '$a', '$1; --', '$ 1'])('a placeholder that is not $n (%j) is refused', (placeholder) => {
    expect(() => shardExpressionSql('boards.id', placeholder)).toThrow(InvalidClaimInputError);
  });
});
