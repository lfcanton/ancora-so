/**
 * The schedule policy and the cadence (D4 decision 4): each tier's nominal interval, jitter 0 and
 * 1, the active cap, `cadenceSeconds` only on a healthy decision, and the checks of
 * `makeSchedulePolicy`.
 */
import { describe, expect, it, test } from 'vitest';
import { classifyFetch } from '../core/classifyFetch.ts';
import { parsedBody } from '../core/fixtures/postings.ts';
import { applyObservation } from './applyObservation.ts';
import { boardRefOf, fakeBoardState } from './fakes.ts';
import {
  cadenceIntervalMs,
  CADENCE_TIERS,
  DEFAULT_SCHEDULE_POLICY,
  makeSchedulePolicy,
  VISIBILITY_WINDOW_MS,
  type CadenceTier,
} from './policy.ts';
import type { BoardState, Signals } from './types.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('cadenceIntervalMs: nominal plus injected jitter', () => {
  it.each([
    ['active', 0, 2 * HOUR],
    ['active', 1, Math.round(2 * HOUR * 1.1)],
    ['watching', 0, DAY],
    ['watching', 1, Math.round(DAY * 1.1)],
    ['dormant', 0, 7 * DAY],
    ['dormant', 1, Math.round(7 * DAY * 1.1)],
    ['candidate', 0, DAY],
    ['candidate', 1, Math.round(DAY * 1.1)],
    ['active', 0.5, Math.round(2 * HOUR * 1.05)],
  ] as const)('%s with jitter %s is %s ms', (tier, fraction, expected) => {
    expect(cadenceIntervalMs(tier, makeSchedulePolicy({ cadenceJitterFraction: fraction }))).toBe(expected);
  });

  test('jitter only ever lengthens: for every tier and a grid of draws the interval is at least the nominal and never decreases', () => {
    for (const tier of CADENCE_TIERS) {
      let previous = 0;
      for (let step = 0; step <= 20; step++) {
        const interval = cadenceIntervalMs(tier, makeSchedulePolicy({ cadenceJitterFraction: step / 20 }));
        expect(interval).toBeGreaterThanOrEqual(DEFAULT_SCHEDULE_POLICY.cadenceMs[tier]);
        expect(interval).toBeGreaterThanOrEqual(previous);
        previous = interval;
      }
    }
  });

  test('an active interval never exceeds activeMaxCadenceMs (3 h), even with the largest jitter the policy allows', () => {
    const widest = makeSchedulePolicy({ cadenceJitterMaxRatio: 1, cadenceJitterFraction: 1 });
    expect(cadenceIntervalMs('active', widest)).toBe(3 * HOUR);
    expect(cadenceIntervalMs('watching', widest)).toBe(2 * DAY); // only active is capped
    for (let step = 0; step <= 20; step++) {
      for (const ratio of [0, 0.1, 0.5, 1]) {
        const policy = makeSchedulePolicy({ cadenceJitterMaxRatio: ratio, cadenceJitterFraction: step / 20 });
        expect(cadenceIntervalMs('active', policy)).toBeLessThanOrEqual(policy.activeMaxCadenceMs);
        expect(cadenceIntervalMs('active', policy)).toBeLessThan(VISIBILITY_WINDOW_MS);
      }
    }
  });

  test('a different cap is honoured', () => {
    const policy = makeSchedulePolicy({ activeMaxCadenceMs: 2 * HOUR + 60_000, cadenceJitterFraction: 1 });
    expect(cadenceIntervalMs('active', policy)).toBe(2 * HOUR + 60_000);
  });
});

describe('through applyObservation: next_due_at and cadence_seconds on a healthy decision', () => {
  const healthyPatch = (board: Partial<BoardState>, jitter: number, signals: Partial<Signals> = {}) => {
    const state = fakeBoardState({ nextDueAt: NOW, lastJobCount: 3, lastInScopeSeenAt: new Date(NOW.getTime() - DAY), ...board });
    const classification = classifyFetch({ pollId: 'p', observedAt: NOW, result: { kind: 'ok', status: 200, body: parsedBody(3) } }, boardRefOf(state));
    return applyObservation(state, classification, { acceptedSuspect: false, possiblyInScopeSeen: false, ...signals }, NOW, makeSchedulePolicy({ cadenceJitterFraction: jitter }));
  };

  it.each([
    ['active', 0, 7200], ['active', 1, 7920],
    ['watching', 0, 86400], ['watching', 1, 95040],
    ['dormant', 0, 604800], ['dormant', 1, 665280],
  ] as const)('%s, jitter %s: cadence_seconds %s and next_due_at = observed + the same interval', (tier, jitter, seconds) => {
    const patch = healthyPatch({ tier, createdAt: new Date(NOW.getTime() - DAY) }, jitter);
    expect(patch.cadenceSeconds).toBe(seconds);
    expect(patch.nextDueAt?.getTime()).toBe(NOW.getTime() + seconds * 1000);
  });

  test('a candidate promoted by this very observation gets the NEW tier\'s cadence', () => {
    expect(healthyPatch({ tier: 'candidate', lastJobCount: 3 }, 0, { possiblyInScopeSeen: true })).toMatchObject({ tier: 'active', cadenceSeconds: 7200 });
    expect(healthyPatch({ tier: 'candidate', lastJobCount: 3 }, 0)).toMatchObject({ tier: 'watching', cadenceSeconds: 86400 });
  });

  test('an active board that goes dormant in this observation gets the weekly cadence', () => {
    const patch = healthyPatch({ tier: 'active', lastInScopeSeenAt: new Date(NOW.getTime() - 181 * DAY) }, 0);
    expect(patch).toMatchObject({ tier: 'dormant', cadenceSeconds: 604800 });
  });

  test('cadence_seconds appears ONLY on a healthy decision (never on suspect, failed, not-found, blocked, defer or aborted)', () => {
    const board = fakeBoardState({ nextDueAt: NOW, lastJobCount: 8, cadenceSeconds: 7200 });
    const results = [
      { kind: 'ok', status: 200, body: parsedBody(0) }, // suspect
      { kind: 'http_error', status: 500, retryAfterRaw: null, definitiveNotFound: false },
      { kind: 'http_error', status: 404, retryAfterRaw: null, definitiveNotFound: true },
      { kind: 'transport_error', error: 'timeout', message: 'x' },
      { kind: 'robots_blocked' },
      { kind: 'robots_refresh_failed' },
      { kind: 'host_unavailable', reason: 'parked', until: new Date(NOW.getTime() + HOUR) },
      { kind: 'aborted' },
    ] as const;
    for (const result of results) {
      const classification = classifyFetch({ pollId: 'p', observedAt: NOW, result }, boardRefOf(board));
      const patch = applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: false }, NOW);
      expect(patch, result.kind).not.toHaveProperty('cadenceSeconds');
    }
  });

  test('a changed cadence_seconds is in the patch, an unchanged one is not', () => {
    expect(healthyPatch({ tier: 'active', cadenceSeconds: 7200 }, 0)).not.toHaveProperty('cadenceSeconds');
    expect(healthyPatch({ tier: 'active', cadenceSeconds: 7000 }, 0)).toHaveProperty('cadenceSeconds', 7200);
  });
});

describe('makeSchedulePolicy', () => {
  test('the default policy is the one of architecture §4.1', () => {
    expect(DEFAULT_SCHEDULE_POLICY.cadenceMs).toEqual({ candidate: DAY, watching: DAY, active: 2 * HOUR, dormant: 7 * DAY });
    expect(DEFAULT_SCHEDULE_POLICY.inScopeWindowMs).toBe(180 * DAY);
    expect(DEFAULT_SCHEDULE_POLICY.activeMaxCadenceMs).toBe(3 * HOUR);
    expect(DEFAULT_SCHEDULE_POLICY.cadenceJitterMaxRatio).toBe(0.1);
    expect(DEFAULT_SCHEDULE_POLICY.candidateMaxRetries).toBe(3);
    expect(DEFAULT_SCHEDULE_POLICY.deferRetryMs).toBe(15 * 60_000);
  });

  test('it reuses the fetch policy instead of repeating it, and validates an override of it', () => {
    expect(makeSchedulePolicy().fetch.notFoundGoneSpacingMs).toBe(DAY);
    expect(makeSchedulePolicy({ fetch: { suspectRefetchMs: HOUR } }).fetch.suspectRefetchMs).toBe(HOUR);
    expect(makeSchedulePolicy({ fetch: { suspectRefetchMs: HOUR } }).fetch.robotsRecheckMs).toBe(DAY);
    expect(() => makeSchedulePolicy({ fetch: { jitterFraction: 2 } })).toThrow(RangeError);
  });

  test('a policy is frozen', () => {
    expect(Object.isFrozen(makeSchedulePolicy())).toBe(true);
    expect(Object.isFrozen(makeSchedulePolicy().cadenceMs)).toBe(true);
  });

  it.each([
    ['a zero cadence', { cadenceMs: { watching: 0 } }],
    ['a NaN cadence', { cadenceMs: { dormant: Number.NaN } }],
    ['jitter ratio above 1', { cadenceJitterMaxRatio: 1.5 }],
    ['negative jitter ratio', { cadenceJitterMaxRatio: -0.1 }],
    ['a jitter draw above 1', { cadenceJitterFraction: 1.01 }],
    ['a jitter draw below 0', { cadenceJitterFraction: -0.01 }],
    ['an active cap beyond the 8 h visibility window', { activeMaxCadenceMs: 8 * HOUR + 1 }],
    ['an active cap below the nominal active cadence', { activeMaxCadenceMs: HOUR }],
    ['a negative window', { inScopeWindowMs: -1 }],
    ['a fractional retry count', { candidateMaxRetries: 1.5 }],
    ['a negative retry count', { candidateMaxRetries: -1 }],
    ['a negative candidate retry floor', { candidateRetryMinMs: -1 }],
    ['a zero defer delay', { deferRetryMs: 0 }],
  ] as const)('refuses %s', (_name, overrides) => {
    expect(() => makeSchedulePolicy(overrides as never)).toThrow(RangeError);
  });

  test('tiers are the cadence tiers', () => {
    const tiers: CadenceTier[] = [...CADENCE_TIERS];
    expect(tiers.sort()).toEqual(['active', 'candidate', 'dormant', 'watching']);
  });
});
