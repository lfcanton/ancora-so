// Row D22: the stratified draw. Pure. Every ATS at least once, in proportion, fewer than 50, none, and the same sample from the same seed.
import { describe, expect, test } from 'vitest';
import { quotas, stratifiedSample, type Candidate } from './select.ts';

function population(sizes: Record<string, number>): Candidate[] {
  const out: Candidate[] = [];
  let id = 1;
  for (const [ats, n] of Object.entries(sizes)) for (let i = 0; i < n; i += 1) out.push({ postingId: id++, ats });
  return out;
}
const countBy = (chosen: readonly Candidate[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const c of chosen) out[c.ats] = (out[c.ats] ?? 0) + 1;
  return out;
};
const SIZES = { greenhouse: 400, lever: 120, ashby: 300, recruitee: 40, personio: 6, workday: 100 };

describe('quotas', () => {
  test('proportional, a floor of one each, the sum is exactly the size, and the ties are broken the same way every time', () => {
    const q = quotas(SIZES, 50);
    expect(q).toEqual({ ashby: 15, greenhouse: 21, lever: 6, personio: 1, recruitee: 2, workday: 5 });
    expect(Object.values(q).reduce((a, b) => a + b, 0)).toBe(50);
  });

  test('a tiny source is still represented and the big one gives way (the floor comes out of the largest)', () => {
    expect(quotas({ greenhouse: 1000, lever: 10, ashby: 1 }, 50)).toEqual({ ashby: 1, greenhouse: 48, lever: 1 });
  });

  test('a quota never exceeds the stratum: fewer candidates than the size means all of them', () => {
    expect(quotas({ a: 3, b: 2 }, 50)).toEqual({ a: 3, b: 2 });
    expect(quotas({ a: 30, b: 30 }, 50)).toEqual({ a: 25, b: 25 });
    expect(quotas({ a: 2, b: 100 }, 50)).toEqual({ a: 1, b: 49 });
    expect(quotas({ a: 1, b: 100 }, 50)).toEqual({ a: 1, b: 49 }); // the quota of a one-posting stratum is its one posting
  });

  test('more strata than places: the biggest strata get one each; no strata, a size of 0', () => {
    expect(quotas({ a: 1, b: 1, c: 1, d: 1 }, 3)).toEqual({ a: 1, b: 1, c: 1, d: 0 });
    expect(quotas({}, 50)).toEqual({});
    expect(quotas({ a: 5 }, 0)).toEqual({ a: 0 });
  });

  test('every size from 1 to 120 over a skewed population sums to the size, and each stratum keeps at least one while there is room', () => {
    for (let total = 1; total <= 120; total += 1) {
      const q = quotas(SIZES, total);
      const sum = Object.values(q).reduce((a, b) => a + b, 0);
      expect(sum).toBe(Math.min(total, 966));
      if (total >= 6) for (const n of Object.values(q)) expect(n).toBeGreaterThanOrEqual(1);
      for (const [ats, n] of Object.entries(q)) expect(n).toBeLessThanOrEqual(SIZES[ats as keyof typeof SIZES]);
    }
  });
});

describe('stratifiedSample', () => {
  const all = population(SIZES);

  test('50 postings, every source at least once, in the proportions of the quotas, in id order', () => {
    const { chosen, sampledAll } = stratifiedSample(all, 50, '2026-W52');
    expect(sampledAll).toBe(false);
    expect(chosen).toHaveLength(50);
    expect(countBy(chosen)).toEqual({ ashby: 15, greenhouse: 21, lever: 6, personio: 1, recruitee: 2, workday: 5 });
    expect(chosen.map((c) => c.postingId)).toEqual([...chosen.map((c) => c.postingId)].sort((a, b) => a - b));
    expect(new Set(chosen.map((c) => c.postingId)).size).toBe(50);
  });

  test('the same seed and data give the same sample, pinned; another seed gives another', () => {
    const ids = (seed: string) => stratifiedSample(all, 50, seed).chosen.map((c) => c.postingId).join(',');
    expect(ids('2026-W52')).toBe('21,38,50,71,83,109,147,211,215,231,248,254,278,283,297,301,316,320,322,332,381,416,447,486,501,502,516,525,536,566,592,603,612,615,637,687,705,741,758,784,797,819,833,842,862,870,878,886,889,914');
    expect(ids('2026-W52')).toBe(ids('2026-W52'));
    expect(ids('2026-W53')).not.toBe(ids('2026-W52'));
  });

  test('the order the candidates arrive in does not matter', () => {
    const shuffled = [...all].reverse();
    expect(stratifiedSample(shuffled, 50, 'x').chosen).toEqual(stratifiedSample(all, 50, 'x').chosen);
  });

  test('fewer visible postings than the size: all of them, and it says so', () => {
    const few = population({ greenhouse: 7, lever: 4 });
    const { chosen, sampledAll } = stratifiedSample(few, 50, 'x');
    expect(sampledAll).toBe(true);
    expect(chosen.map((c) => c.postingId)).toEqual(few.map((c) => c.postingId));
  });

  test('exactly the size is all of them too; one more is a draw', () => {
    expect(stratifiedSample(population({ a: 50 }), 50, 'x')).toMatchObject({ sampledAll: true });
    expect(stratifiedSample(population({ a: 51 }), 50, 'x')).toMatchObject({ sampledAll: false });
    expect(stratifiedSample(population({ a: 51 }), 50, 'x').chosen).toHaveLength(50);
  });

  test('no visible posting: nothing drawn, no failure', () => {
    expect(stratifiedSample([], 50, 'x')).toEqual({ chosen: [], sampledAll: true });
  });

  test('a source with one posting among a thousand is in the sample', () => {
    const lopsided = population({ greenhouse: 1000, ashby: 1 });
    expect(countBy(stratifiedSample(lopsided, 50, 's').chosen)).toEqual({ ashby: 1, greenhouse: 49 });
  });
});
