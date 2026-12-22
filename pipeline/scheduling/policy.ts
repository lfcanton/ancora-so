/**
 * The ONE scheduling policy (D4, architecture §4.1, contracts C2 and C7): every number the board
 * tier machine and the tier scheduler use is a named field here. It REUSES `FetchPolicy` (the
 * backoff ladder, `suspectRefetchMs`, `notFoundGone*`, `robotsRecheckMs`) through `fetch` instead
 * of repeating those numbers.
 *
 * Jitter is never drawn here: `cadenceJitterMaxRatio` is only the largest extension (0.1 = up to
 * +10 %); the draw in [0, 1] (`cadenceJitterFraction`) is an injected value, exactly as
 * `FetchPolicy.jitterFraction` is. Build one policy per board when each board needs its own draw.
 */
import { DEFAULT_POLICY, makePolicy, type FetchPolicy } from '../core/policy.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** AC-F2 / architecture §3: a posting is visible only with a healthy fetch in the last 8 h. */
export const VISIBILITY_WINDOW_MS = 8 * HOUR;

/** Tiers that are fetched on a cadence (`gone` is never fetched). */
export const CADENCE_TIERS = ['candidate', 'watching', 'active', 'dormant'] as const;
export type CadenceTier = (typeof CADENCE_TIERS)[number];

export interface SchedulePolicy {
  /** The fetch classifier's policy: ladder, suspect refetch, `gone` spacing, robots recheck. */
  readonly fetch: FetchPolicy;
  /** Nominal cadence per tier (§4.1): active 2 h, watching daily, dormant weekly; candidate is retried daily. */
  readonly cadenceMs: Readonly<Record<CadenceTier, number>>;
  /** The largest proportional extension jitter may add to a healthy cadence (0.1 = up to +10 %). */
  readonly cadenceJitterMaxRatio: number;
  /** INJECTED draw in [0, 1]; jitter only ever lengthens an interval. */
  readonly cadenceJitterFraction: number;
  /**
   * An active board's interval, jitter included, never exceeds this (3 h): a board that is late
   * past the 8 h visibility window drops out of the view, so jitter must never eat the margin.
   */
  readonly activeMaxCadenceMs: number;
  /** AC-P6: a watching or active board with no in-scope sighting for longer than this is `dormant` (180 d). */
  readonly inScopeWindowMs: number;
  /** A candidate is retried at most this many times after its first attempt (§4.1: 3). */
  readonly candidateMaxRetries: number;
  /** A failing candidate waits at least this long between attempts (§4.1: retried daily). */
  readonly candidateRetryMinMs: number;
  /** After a `defer` for a robots refresh: the next shard run looks again (15 min). */
  readonly deferRetryMs: number;
}

export const DEFAULT_SCHEDULE_POLICY: SchedulePolicy = Object.freeze({
  fetch: DEFAULT_POLICY,
  cadenceMs: Object.freeze({ candidate: DAY, watching: DAY, active: 2 * HOUR, dormant: 7 * DAY }),
  cadenceJitterMaxRatio: 0.1,
  cadenceJitterFraction: 0,
  activeMaxCadenceMs: 3 * HOUR,
  inScopeWindowMs: 180 * DAY,
  candidateMaxRetries: 3,
  candidateRetryMinMs: DAY,
  deferRetryMs: 15 * MINUTE,
});

export interface SchedulePolicyOverrides extends Partial<Omit<SchedulePolicy, 'fetch' | 'cadenceMs'>> {
  readonly fetch?: Partial<FetchPolicy>;
  readonly cadenceMs?: Partial<Record<CadenceTier, number>>;
}

function assertNumber(name: string, value: number, min: number, max = Number.POSITIVE_INFINITY): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`schedulePolicy.${name} must be a finite number in [${min}, ${max}], got ${value}`);
  }
}

/** The one place a schedule policy is built and checked. Throws RangeError on a nonsensical value. */
export function makeSchedulePolicy(overrides: SchedulePolicyOverrides = {}): SchedulePolicy {
  const policy: SchedulePolicy = {
    ...DEFAULT_SCHEDULE_POLICY,
    ...overrides,
    fetch: overrides.fetch === undefined ? DEFAULT_SCHEDULE_POLICY.fetch : makePolicy({ ...DEFAULT_SCHEDULE_POLICY.fetch, ...overrides.fetch }),
    cadenceMs: { ...DEFAULT_SCHEDULE_POLICY.cadenceMs, ...overrides.cadenceMs },
  };
  for (const tier of CADENCE_TIERS) assertNumber(`cadenceMs.${tier}`, policy.cadenceMs[tier], 1);
  assertNumber('cadenceJitterMaxRatio', policy.cadenceJitterMaxRatio, 0, 1);
  assertNumber('cadenceJitterFraction', policy.cadenceJitterFraction, 0, 1);
  assertNumber('activeMaxCadenceMs', policy.activeMaxCadenceMs, 1, VISIBILITY_WINDOW_MS);
  assertNumber('inScopeWindowMs', policy.inScopeWindowMs, 0);
  assertNumber('candidateMaxRetries', policy.candidateMaxRetries, 0);
  if (!Number.isInteger(policy.candidateMaxRetries)) {
    throw new RangeError(`schedulePolicy.candidateMaxRetries must be an integer, got ${policy.candidateMaxRetries}`);
  }
  assertNumber('candidateRetryMinMs', policy.candidateRetryMinMs, 0);
  assertNumber('deferRetryMs', policy.deferRetryMs, 1);
  if (policy.cadenceMs.active > policy.activeMaxCadenceMs) {
    throw new RangeError('schedulePolicy.cadenceMs.active must not exceed activeMaxCadenceMs');
  }
  return Object.freeze({ ...policy, cadenceMs: Object.freeze(policy.cadenceMs) });
}

/**
 * The interval after a HEALTHY observation (§4.1, C7): the tier's nominal cadence plus the
 * injected jitter, `round(nominal * (1 + cadenceJitterMaxRatio * cadenceJitterFraction))`.
 * Jitter only ever lengthens it, and an active board's interval never exceeds
 * `activeMaxCadenceMs`, so jitter cannot push it past the 8 h visibility window.
 */
export function cadenceIntervalMs(tier: CadenceTier, policy: SchedulePolicy): number {
  const interval = Math.round(policy.cadenceMs[tier] * (1 + policy.cadenceJitterMaxRatio * policy.cadenceJitterFraction));
  return tier === 'active' ? Math.min(interval, policy.activeMaxCadenceMs) : interval;
}
