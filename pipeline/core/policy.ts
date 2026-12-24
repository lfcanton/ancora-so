/**
 * NOTE (C2 versus architecture §4.3): a count of 0 is suspect from ANY non-zero previous
 * count (architecture §4.3, and C2's explicit "1 → 0"). C2's sentence can also be read as
 * "to 0 only from a count of 4 or more, plus 1 → 0", which would leave 2 → 0 and 3 → 0
 * healthy; that reading is not implemented (the safer one wins) and the D2 report lists it.
 *
 * The ONE policy object of the fetch classifier (C2, architecture §4.3). Every threshold is a
 * named field here; nothing is a magic number in `classifyFetch.ts`.
 *
 * Fields marked "D5b" or "D4" are declared so the later rows read them from the same place;
 * the classifier in this row does not use them.
 */
const HOUR = 3_600_000;
const YEAR = 365 * 24 * HOUR;

export interface FetchPolicy {
  /** Suspect: a previous count at least this big can suspect a large drop (C2: 4). */
  readonly suspectMinPreviousCount: number;
  /** Suspect: a drop STRICTLY larger than this fraction of the previous count (C2: 0.5; exactly 50 % is healthy). */
  readonly suspectDropFraction: number;
  /** Delay before refetching a suspect board: 3 h, so three observations span the 6 h of D5b. */
  readonly suspectRefetchMs: number;
  /** D5b: consecutive comparable observations that accept a suspect count (C2: 3). */
  readonly suspectAcceptObservations: number;
  /** D5b: the span those observations must cover (C2: 6 h). */
  readonly suspectAcceptSpanMs: number;
  /** D5b: two consecutive counted suspect observations further apart than this end the streak (12 h; failed ones are not counted). */
  readonly suspectStreakMaxGapMs: number;
  /** Backoff after a failed fetch: 2 h, then 6 h, then 24 h for every later one (C2). */
  readonly backoffMs: readonly [number, number, number];
  /**
   * Jitter, INJECTED (never `Math.random`): a draw in [0, 1] chosen by the caller. A backoff
   * of `b` becomes `round(b * (1 + jitterMaxRatio * jitterFraction))`, so jitter only ever
   * lengthens the wait and the 2 h / 6 h / 24 h floors always hold.
   */
  readonly jitterFraction: number;
  /** The largest proportional extension jitter may add (0.2 = up to +20 %). */
  readonly jitterMaxRatio: number;
  /** A `Retry-After` STRICTLY longer than this parks the board and reports it (C2: 24 h). */
  readonly parkAfterMs: number;
  /** A floor under `Retry-After: 0` or a date already past, so a 429 never gets an instant retry. */
  readonly minRateLimitWaitMs: number;
  /** Only so a delay is representable as a Date; a board parked this long needs a human anyway. */
  readonly maxDelayMs: number;
  /** D4: definitive not-found observations needed for `gone` (C2: 2). */
  readonly notFoundGoneObservations: number;
  /** D4: minimum spacing between those observations (C2: 24 h). Also the recheck delay. */
  readonly notFoundGoneSpacingMs: number;
  /** A board suppressed by robots is rechecked daily (C2). */
  readonly robotsRecheckMs: number;
  /**
   * How long a host that answered with a bot challenge is held (row D26d, W-AC3, J123): at least 24 h. The adapter parks the
   * host for this long the moment it sees the challenge, and the classifier asks the runner to park it again (`parkHost`).
   */
  readonly challengeHoldMs: number;
  /** D26d-3: after a run that deferred some details to stay within the shard budget (`details_deferred`) the board is looked at again after this long: the next slice, not a failure. */
  readonly deferredDetailsRetryMs: number;
}

export const DEFAULT_POLICY: FetchPolicy = Object.freeze({
  suspectMinPreviousCount: 4,
  suspectDropFraction: 0.5,
  suspectRefetchMs: 3 * HOUR,
  suspectAcceptObservations: 3,
  suspectAcceptSpanMs: 6 * HOUR,
  suspectStreakMaxGapMs: 12 * HOUR,
  backoffMs: Object.freeze([2 * HOUR, 6 * HOUR, 24 * HOUR]) as unknown as readonly [number, number, number],
  jitterFraction: 0,
  jitterMaxRatio: 0.2,
  parkAfterMs: 24 * HOUR,
  minRateLimitWaitMs: 60_000,
  maxDelayMs: 10 * YEAR,
  notFoundGoneObservations: 2,
  notFoundGoneSpacingMs: 24 * HOUR,
  robotsRecheckMs: 24 * HOUR,
  challengeHoldMs: 24 * HOUR,
  deferredDetailsRetryMs: 15 * 60_000,
});

function assertNumber(name: string, value: number, min: number, max = Number.POSITIVE_INFINITY): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`policy.${name} must be a finite number in [${min}, ${max}], got ${value}`);
  }
}

/** The one place a policy is built and checked. Throws RangeError on a nonsensical value. */
export function makePolicy(overrides: Partial<FetchPolicy> = {}): FetchPolicy {
  const policy: FetchPolicy = { ...DEFAULT_POLICY, ...overrides };
  assertNumber('suspectMinPreviousCount', policy.suspectMinPreviousCount, 1);
  assertNumber('suspectDropFraction', policy.suspectDropFraction, 0, 1);
  assertNumber('suspectRefetchMs', policy.suspectRefetchMs, 1);
  assertNumber('suspectAcceptObservations', policy.suspectAcceptObservations, 1);
  assertNumber('suspectAcceptSpanMs', policy.suspectAcceptSpanMs, 0);
  assertNumber('suspectStreakMaxGapMs', policy.suspectStreakMaxGapMs, 1);
  // Otherwise no streak could ever span `suspectAcceptSpanMs` and a suspect count would never be accepted.
  if (policy.suspectStreakMaxGapMs * (policy.suspectAcceptObservations - 1) < policy.suspectAcceptSpanMs) {
    throw new RangeError('policy.suspectStreakMaxGapMs is too small: the accepting observations could never span suspectAcceptSpanMs');
  }
  assertNumber('jitterFraction', policy.jitterFraction, 0, 1);
  assertNumber('jitterMaxRatio', policy.jitterMaxRatio, 0, 1);
  assertNumber('parkAfterMs', policy.parkAfterMs, 1);
  assertNumber('minRateLimitWaitMs', policy.minRateLimitWaitMs, 0);
  assertNumber('maxDelayMs', policy.maxDelayMs, 1);
  assertNumber('notFoundGoneObservations', policy.notFoundGoneObservations, 1);
  assertNumber('notFoundGoneSpacingMs', policy.notFoundGoneSpacingMs, 1);
  assertNumber('robotsRecheckMs', policy.robotsRecheckMs, 1);
  assertNumber('challengeHoldMs', policy.challengeHoldMs, 1);
  assertNumber('deferredDetailsRetryMs', policy.deferredDetailsRetryMs, 1);
  policy.backoffMs.forEach((delay, step) => assertNumber(`backoffMs[${step}]`, delay, 1));
  if (!(policy.backoffMs[0] <= policy.backoffMs[1] && policy.backoffMs[1] <= policy.backoffMs[2])) {
    throw new RangeError('policy.backoffMs must not decrease');
  }
  return Object.freeze(policy);
}
