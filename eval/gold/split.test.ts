import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { assignSplit, DEV_BELOW, SPLIT_CONSTANT, SPLIT_RULE, testDigestOf } from './split.ts';
import { refKey, type GoldRef } from './schema.ts';

const ref = (externalId: string, board = 'acme', ats = 'greenhouse'): GoldRef => ({ ats, board, externalId });

describe('assignSplit', () => {
  test('is stable: golden refs (computed once with an independent script) keep their split for ever; a failure here means the constant or the rule moved', () => {
    const golden: [GoldRef, 'dev' | 'test'][] = [
      [ref('1'), 'dev'],
      [ref('2'), 'test'],
      [ref('3'), 'dev'],
      [ref('4'), 'dev'],
      [ref('5'), 'test'],
      [ref('6'), 'dev'],
      [ref('7'), 'dev'],
      [ref('8'), 'dev'],
      [ref('abc-123', 'x', 'lever'), 'test'],
      [ref('00000000-0000-0000-0000-000000000000', 'palantir', 'lever'), 'dev'],
    ];
    expect(golden.map(([item]) => assignSplit(item))).toEqual(golden.map(([, split]) => split));
  });

  test('is about two thirds dev over 10,000 synthetic refs (bounds, not exact)', () => {
    let dev = 0;
    for (let n = 0; n < 10_000; n += 1) if (assignSplit(ref(`synthetic-${n}`)) === 'dev') dev += 1;
    expect(dev / 10_000).toBeGreaterThan(0.64);
    expect(dev / 10_000).toBeLessThan(0.7);
    expect(DEV_BELOW / 256).toBeCloseTo(2 / 3, 1);
  });

  test('does not depend on the order, the batch or the other records', () => {
    const refs = Array.from({ length: 500 }, (_, n) => ref(`order-${n}`));
    const forward = refs.map(assignSplit);
    const backward = [...refs].reverse().map(assignSplit).reverse();
    const alone = refs.map((item) => assignSplit({ ...item }));
    expect(backward).toEqual(forward);
    expect(alone).toEqual(forward);
    expect(refs.map((item) => assignSplit(JSON.parse(JSON.stringify(item))))).toEqual(forward);
  });

  test('every part of the ref matters (the ats, the board and the external id)', () => {
    const base = ref('same');
    const variants = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const splits = new Set([...variants.map((suffix) => assignSplit({ ...base, board: `b-${suffix}` })), ...variants.map((suffix) => assignSplit({ ...base, ats: `lever-${suffix}` }))]);
    expect(splits.size).toBe(2);
    expect(refKey(base)).not.toBe(refKey({ ...base, board: 'other' }));
  });
});

describe('the lock file', () => {
  const lock = JSON.parse(readFileSync(new URL('./split.lock.json', import.meta.url), 'utf8')) as Record<string, unknown>;
  test('holds the constant, the rule and the digest slot of split.ts; a 32-byte constant', () => {
    expect(lock.constant).toBe(SPLIT_CONSTANT);
    expect(SPLIT_CONSTANT).toMatch(/^[0-9a-f]{64}$/);
    expect(lock.devBelow).toBe(DEV_BELOW);
    expect(lock.rule).toBe(SPLIT_RULE);
    expect(lock).toHaveProperty('testDigest');
  });
  test('the real set starts empty: no record, an unfrozen lock', () => {
    expect(readFileSync(new URL('./dev.jsonl', import.meta.url), 'utf8')).toBe('');
    expect(readFileSync(new URL('./test.jsonl', import.meta.url), 'utf8')).toBe('');
    expect(lock.testDigest).toBeNull();
    expect(lock.testCount).toBeNull();
  });
  test('testDigestOf is the digest of the sorted refs, whatever the order', () => {
    const refs = [ref('b'), ref('a'), ref('c')];
    expect(testDigestOf(refs)).toBe(testDigestOf([...refs].reverse()));
    expect(testDigestOf(refs)).not.toBe(testDigestOf(refs.slice(0, 2)));
    expect(testDigestOf(refs)).toMatch(/^[0-9a-f]{64}$/);
  });
});
