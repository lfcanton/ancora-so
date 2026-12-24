// Row D22: the headline rule of AC-F5, in whole numbers. Pure.
import { describe, expect, test } from 'vitest';
import { headlineOf, requiredVerified, summarise } from './summary.ts';
import { fifty, repeat, resultOf } from './testing/results.ts';

describe('headlineOf', () => {
  test('39 of 50 verified is NOT a headline: unavailable (too few verified), whatever the percentage would be', () => {
    expect(headlineOf(39, 0, 50)).toEqual({ state: 'unavailable', reason: 'too few verified (39 of 50)', verified: 39, sampled: 50 });
    expect(headlineOf(0, 0, 50)).toMatchObject({ state: 'unavailable', reason: 'too few verified (0 of 50)' });
  });

  test('40 of 50 verified is a headline: 40 open is 100 % and met', () => {
    expect(headlineOf(40, 0, 50)).toEqual({ state: 'ok', open: 40, closed: 0, verified: 40, sampled: 50, openPercent: 100, targetPercent: 98, met: true });
  });

  test('40 verified with 1 closed is 97.5 %, not met', () => {
    expect(headlineOf(39, 1, 50)).toMatchObject({ state: 'ok', openPercent: 97.5, met: false, verified: 40 });
  });

  test('the 98 % boundary, in whole numbers: 49 of 50 is exactly 98 % and met; 48 of 49 is 97.96 % and not; 98 of 100-like ratios', () => {
    expect(headlineOf(49, 1, 50)).toMatchObject({ openPercent: 98, met: true });
    expect(headlineOf(48, 1, 49)).toMatchObject({ openPercent: 97.9, met: false }); // 97.959...: cut, never rounded up to the target it misses
    expect(headlineOf(48, 2, 50)).toMatchObject({ openPercent: 96, met: false });
    expect(headlineOf(50, 0, 50)).toMatchObject({ openPercent: 100, met: true });
  });

  test('a 99.x % is met and a 97.x % is not (one closed over 40 to 50 verified)', () => {
    for (let verified = 40; verified <= 50; verified += 1) expect(headlineOf(verified - 1, 1, 50)).toMatchObject({ met: (verified - 1) * 100 >= 98 * verified });
    expect(headlineOf(39, 1, 50)).toMatchObject({ met: false });
    expect(headlineOf(49, 1, 50)).toMatchObject({ met: true });
  });

  test('the minimum is 80 % of the sample, rounded up, so a smaller sample has its own bar (all 25 visible postings: 20 must verify)', () => {
    expect([requiredVerified(50), requiredVerified(25), requiredVerified(7), requiredVerified(1)]).toEqual([40, 20, 6, 1]);
    expect(headlineOf(19, 0, 25).state).toBe('unavailable');
    expect(headlineOf(20, 0, 25).state).toBe('ok');
    expect(headlineOf(5, 0, 7).state).toBe('unavailable');
  });

  test('nothing sampled: unavailable, with its own words (no ratio, no zero)', () => {
    expect(headlineOf(0, 0, 0)).toMatchObject({ state: 'unavailable', reason: 'nothing was sampled: no posting was visible' });
  });
});

describe('summarise', () => {
  test('a closed fake LOWERS the headline: the same sample with one open posting turned closed', () => {
    const before = summarise(fifty(50, 0)).headline;
    const after = summarise(fifty(49, 1)).headline;
    expect(before).toMatchObject({ openPercent: 100, met: true });
    expect(after).toMatchObject({ openPercent: 98, met: true });
    const worse = summarise(fifty(48, 2)).headline;
    expect(worse).toMatchObject({ openPercent: 96, met: false });
    expect(worse.state === 'ok' && before.state === 'ok' && worse.openPercent < before.openPercent).toBe(true);
  });

  test('an unverifiable posting is in neither term: 45 open, 1 closed, 4 unverifiable is 45 of 46', () => {
    const summary = summarise(fifty(45, 1));
    expect(summary).toMatchObject({ sampled: 50, verified: 46, open: 45, closed: 1, unverifiable: 4, byReason: { network: 4 } });
    expect(summary.headline).toMatchObject({ state: 'ok', openPercent: 97.8, met: false, verified: 46 });
  });

  test('per source: sampled, verified, open, closed, unverifiable by reason (in the enum\'s order), the method used', () => {
    const summary = summarise(
      resultOf([
        ...repeat(3, { ats: 'greenhouse', verdict: 'open' }),
        { ats: 'greenhouse', verdict: 'closed' },
        { ats: 'greenhouse', verdict: 'unverifiable', reason: 'rate_limited' },
        ...repeat(2, { ats: 'lever', verdict: 'open' }),
        { ats: 'lever', verdict: 'unverifiable', reason: 'challenge' },
        { ats: 'lever', verdict: 'unverifiable', reason: 'timeout' },
        { ats: 'lever', verdict: 'unverifiable', reason: 'challenge' },
        { ats: 'workable', verdict: 'unverifiable', reason: 'no_method', method: 'none' },
      ]),
    );
    expect(summary.perAts).toEqual([
      { ats: 'greenhouse', methods: ['single_job'], sampled: 5, verified: 4, open: 3, closed: 1, unverifiable: 1, byReason: { rate_limited: 1 } },
      { ats: 'lever', methods: ['board_list'], sampled: 5, verified: 2, open: 2, closed: 0, unverifiable: 3, byReason: { timeout: 1, challenge: 2 } },
      { ats: 'workable', methods: ['none'], sampled: 1, verified: 0, open: 0, closed: 0, unverifiable: 1, byReason: { no_method: 1 } },
    ]);
    expect(summary.byReason).toEqual({ rate_limited: 1, timeout: 1, challenge: 2, no_method: 1 });
  });

  test('every closed posting is listed, with its board and the ages since it was last seen and since its board was last healthy, oldest first', () => {
    const summary = summarise(
      resultOf([
        { verdict: 'open' },
        { ats: 'lever', verdict: 'closed', boardId: 7, lastSeenAt: '2026-12-22T09:30:00.000Z', boardLastHealthyAt: '2026-12-22T10:00:00.000Z' },
        { ats: 'greenhouse', verdict: 'closed', boardId: 9, lastSeenAt: '2026-12-22T02:30:00.000Z', boardLastHealthyAt: '2026-12-22T09:30:00.000Z' },
      ]),
    );
    expect(summary.closedFindings.map((f) => [f.boardId, f.ats, f.method, f.lastSeenAgeSeconds, f.boardHealthyAgeSeconds])).toEqual([
      [9, 'greenhouse', 'single_job', 8 * 3600, 3600],
      [7, 'lever', 'board_list', 3600, 1800],
    ]);
  });

  test('an age is never negative (a clock that disagrees reads 0, not a made-up negative)', () => {
    const summary = summarise(resultOf([{ verdict: 'closed', lastSeenAt: '2026-12-22T11:00:00.000Z' }]));
    expect(summary.closedFindings[0]?.lastSeenAgeSeconds).toBe(0);
  });
});
