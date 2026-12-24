// Row D22: the seeded shuffle and the ISO week. Pure. The exact order is PINNED: a change to the hash or the generator would change which postings a given week checks, and must be a decision.
import { describe, expect, test } from 'vitest';
import { hashSeed, isoWeek, rng, seededShuffle } from './shuffle.ts';

const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe('seededShuffle', () => {
  test('the same seed and items give the same order, pinned (so it is the same on every machine)', () => {
    expect(seededShuffle(ten, '2026-W52')).toEqual([2, 8, 6, 7, 1, 9, 4, 10, 5, 3]);
    expect(seededShuffle(ten, '2026-W52')).toEqual(seededShuffle(ten, '2026-W52'));
  });

  test('another seed, or another stream of the same seed, gives another order (the checklist draws with its own stream)', () => {
    expect(seededShuffle(ten, '2026-W53')).toEqual([2, 6, 9, 7, 10, 1, 3, 5, 8, 4]);
    expect(seededShuffle(ten, '2026-W52', 'checklist')).toEqual([4, 2, 6, 8, 5, 9, 7, 3, 1, 10]);
    expect(seededShuffle(ten, '2026-W52', '')).toEqual(seededShuffle(ten, '2026-W52'));
  });

  test('it is a permutation: nothing lost, nothing repeated, the input untouched', () => {
    const input = Array.from({ length: 200 }, (_, i) => i);
    const copy = [...input];
    const out = seededShuffle(input, 'any seed');
    expect(input).toEqual(copy);
    expect([...out].sort((a, b) => a - b)).toEqual(copy);
    expect(out).not.toEqual(copy);
  });

  test('0, 1 and 2 items', () => {
    expect(seededShuffle([], 's')).toEqual([]);
    expect(seededShuffle(['a'], 's')).toEqual(['a']);
    expect([...seededShuffle(['a', 'b'], 's')].sort()).toEqual(['a', 'b']);
  });

  test('the draws are evenly spread (a coarse check, not a statistical test): every item leads in some seed', () => {
    const firsts = new Set<number>();
    for (let seed = 0; seed < 200; seed += 1) firsts.add(seededShuffle(ten, `s${seed}`)[0] as number);
    expect(firsts.size).toBe(10);
  });
});

describe('hashSeed and rng', () => {
  test('a pinned hash, 32 bits, and a generator in [0, 1) that repeats from the same seed', () => {
    expect(hashSeed('2026-W52')).toBe(3451525614);
    expect(hashSeed('')).toBe(167010153);
    const a = rng(1);
    const b = rng(1);
    const draws = Array.from({ length: 1000 }, () => a());
    expect(draws).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(draws.every((n) => n >= 0 && n < 1)).toBe(true);
  });
});

describe('isoWeek', () => {
  test.each([
    ['2026-01-01', '2026-W01'], // a Thursday: week 1
    ['2026-12-24', '2026-W52'],
    ['2026-12-28', '2026-W53'], // 2026 has 53 weeks
    ['2027-01-01', '2026-W53'], // a Friday: still the last week of 2026
    ['2027-01-03', '2026-W53'], // the Sunday
    ['2027-01-04', '2027-W01'], // the Monday
    ['2024-12-30', '2025-W01'], // a Monday of the next ISO year
    ['2021-01-03', '2020-W53'],
  ])('%s is %s', (day, week) => {
    expect(isoWeek(new Date(`${day}T12:00:00Z`))).toBe(week);
  });

  test('it counts in UTC: the last second of a Sunday is still that week, the next instant is the next week', () => {
    expect(isoWeek(new Date('2026-12-27T23:59:59Z'))).toBe('2026-W52');
    expect(isoWeek(new Date('2026-12-28T00:00:00Z'))).toBe('2026-W53');
  });
});
