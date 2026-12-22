// Row D5b: the board UPDATE, built from the allow-list (decision 5, backlog 183). Pure.
import { describe, expect, test } from 'vitest';
import { applyObservation } from '../scheduling/applyObservation.ts';
import { fakeBoardState } from '../scheduling/fakes.ts';
import { PATCH_META_KEYS } from '../scheduling/types.ts';
import { classifyFetch } from '../core/classifyFetch.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../scheduling/policy.ts';
import { buildBoardUpdate, splitBoardPatch, suspectCacheColumns } from './boardWrite.ts';
import { BOARD_COLUMN_KEYS } from './columns.ts';
import { HOST, httpError, observationOf, ok, rawRange, T0 } from './testing/fixtures.ts';

describe('splitBoardPatch', () => {
  test('columns go to SQL, meta fields to the result', () => {
    const { columns, meta } = splitBoardPatch({ tier: 'active', nextDueAt: T0, reason: 'healthy', report: true, parkedReason: 'candidate_retries_exhausted' });
    expect(columns).toEqual({ tier: 'active', nextDueAt: T0 });
    expect(meta).toEqual({ reason: 'healthy', report: true, parkedReason: 'candidate_retries_exhausted' });
  });

  test('a meta-only patch (a zero-change observation, backlog 183) has no column and no UPDATE', () => {
    const { columns, meta } = splitBoardPatch({ reason: 'healthy' });
    expect(columns).toEqual({});
    expect(meta).toEqual({ reason: 'healthy' });
    expect(buildBoardUpdate(1, columns)).toBeNull();
  });

  test('a null value is a value (the parked board has no due time), undefined is not', () => {
    const { columns } = splitBoardPatch({ nextDueAt: null, lastJobCount: undefined } as never);
    expect(columns).toEqual({ nextDueAt: null });
  });

  test('a key that is neither a column nor a meta key throws and never reaches SQL', () => {
    expect(() => splitBoardPatch({ tier: 'active', 'tier = 1; DROP TABLE boards; --': 1 } as never)).toThrow(/unknown key/);
    expect(() => splitBoardPatch({ leaseOwner: 'x' } as never)).toThrow(/unknown key/);
    expect(() => splitBoardPatch({ suspectStreak: 3 } as never)).toThrow(/unknown key/); // the cache is the commit's, not the machine's
  });

  test('every meta key of the tier machine is accepted', () => {
    for (const key of PATCH_META_KEYS) expect(() => splitBoardPatch({ [key]: key === 'reason' ? 'healthy' : true } as never), key).not.toThrow();
  });
});

describe('buildBoardUpdate', () => {
  test('one parameterised statement: the columns in allow-list order, the board id as $1', () => {
    const statement = buildBoardUpdate(5, { nextDueAt: T0, tier: 'active', suspectStreak: 0, suspectSince: null });
    expect(statement).toEqual({
      text: 'UPDATE boards SET tier = $2, next_due_at = $3, suspect_streak = $4, suspect_since = $5 WHERE id = $1',
      values: [5, 'active', T0.toISOString(), 0, null],
    });
  });

  test('a key outside the allow-list is ignored by the builder itself (defence in depth)', () => {
    const statement = buildBoardUpdate(1, { tier: 'gone', ['evil = 1']: 2 } as never);
    expect(statement?.text).toBe('UPDATE boards SET tier = $2 WHERE id = $1');
  });

  test('every key the builder knows is in the allow-list order, none from the lease or the identity', () => {
    expect(BOARD_COLUMN_KEYS).toContain('suspectSince');
    expect(BOARD_COLUMN_KEYS.join(',')).not.toMatch(/lease|slug|host|companyId/);
  });

  test('a real D4 patch (healthy) becomes columns plus a reason, and the SQL has no meta name', () => {
    const board = fakeBoardState({ tier: 'candidate', createdAt: new Date('2026-12-01T00:00:00.000Z') });
    const classification = classifyFetch(observationOf(1, T0, ok(rawRange(1, 3))), { id: 1, ats: 'toy', host: HOST, slug: 'a', lastJobCount: null, consecutiveFailures: 0 });
    const patch = applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: true }, T0, DEFAULT_SCHEDULE_POLICY);
    const { columns, meta } = splitBoardPatch(patch);
    expect(meta).toEqual({ reason: 'healthy' });
    const statement = buildBoardUpdate(1, columns);
    expect(statement?.text).not.toMatch(/reason|report|parkedReason/);
    expect(columns).toMatchObject({ tier: 'active', lastJobCount: 3, lastHealthyFetchAt: T0, lastFetchAt: T0 });
  });

  test('a failed observation: the failure count and the backoff due time', () => {
    const board = fakeBoardState({ tier: 'active' });
    const classification = classifyFetch(observationOf(2, T0, httpError(500)), { id: 1, ats: 'toy', host: HOST, slug: 'a', lastJobCount: null, consecutiveFailures: 0 });
    const { columns } = splitBoardPatch(applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: false }, T0));
    expect(columns).toMatchObject({ consecutiveFailures: 1, lastFetchAt: T0 });
    expect((columns.nextDueAt as Date).getTime()).toBe(T0.getTime() + 2 * 3_600_000);
  });
});

describe('suspectCacheColumns', () => {
  const SINCE = new Date('2026-12-22T07:00:00.000Z');
  test.each([
    ['no change: nothing to write', { suspectStreak: 0, suspectSince: null }, { streak: 0, suspectSince: null }, {}],
    ['a streak starts', { suspectStreak: 0, suspectSince: null }, { streak: 1, suspectSince: SINCE }, { suspectStreak: 1, suspectSince: SINCE }],
    ['a streak grows, same start', { suspectStreak: 1, suspectSince: SINCE }, { streak: 2, suspectSince: SINCE }, { suspectStreak: 2 }],
    ['acceptance resets both', { suspectStreak: 2, suspectSince: SINCE }, { streak: 0, suspectSince: null }, { suspectStreak: 0, suspectSince: null }],
    ['an equal instant (another Date object) is no change', { suspectStreak: 1, suspectSince: SINCE }, { streak: 1, suspectSince: new Date(SINCE.getTime()) }, {}],
  ])('%s', (_name, current, next, expected) => {
    expect(suspectCacheColumns(current, next)).toEqual(expected);
  });
});
