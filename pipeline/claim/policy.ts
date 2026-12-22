/**
 * The claim policy (D6, architecture §4.4): every number the lease and the shard claim use is a
 * named field here, validated in ONE place like `makeSchedulePolicy` and `makePolicy`. The
 * CADENCES and the due order come from `pipeline/scheduling`'s `SchedulePolicy`, not from here.
 */
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * The most boards one claim may take: the largest value Postgres accepts for the `int` the due query binds as its
 * LIMIT. ONE constant for both caps: the explicit `maxBoards` of a claim and the policy's `maxBoardsDefault`.
 */
export const MAX_BOARDS_LIMIT = 2_147_483_647;

export interface ClaimPolicy {
  /** A claim's lease length (§4.4: 30 min). A run that does not commit within it loses the board to the next claim. */
  readonly leaseMs: number;
  /** N of `hash(board_id) mod N` (§4.4: 4 to start). The matrix of D15b runs one job per shard index. */
  readonly shardCount: number;
  /**
   * The least lease a claimed board must still have when the claim transaction is about to commit
   * (D6-5; default 60 s). A board with less is UN-claimed in the same transaction and not returned,
   * so a returned board always has at least this long to be dispatched. At least 1 ms (D6R-1): a
   * minimum of 0 would return a lease that has exactly expired. `leaseMs` must be at least twice this.
   */
  readonly minRemainingLeaseMs: number;
  /** A pending poll (no `fetches` row) younger than this is REUSED by the next claim of its board (C3 retry). */
  readonly pollReuseWindowMs: number;
  /** The most boards one shard run takes when the caller does not say (the shard budget, §4.4; 0 claims nothing). */
  readonly maxBoardsDefault: number;
}

export const DEFAULT_CLAIM_POLICY: ClaimPolicy = Object.freeze({
  leaseMs: 30 * MINUTE,
  minRemainingLeaseMs: MINUTE,
  shardCount: 4,
  pollReuseWindowMs: 6 * HOUR,
  // UNVERIFIED: the 15 min shard budget is time, this is a count. 60 per shard-run is what the D4 starvation test
  // models; D15a/D15b tune it against measured fetch durations.
  maxBoardsDefault: 60,
});

export type ClaimPolicyOverrides = Partial<ClaimPolicy>;

function assertInteger(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`claimPolicy.${name} must be an integer in [${min}, ${max}], got ${value}`);
  }
}

/** The one place a claim policy is built and checked. Throws RangeError on a nonsensical value. */
export function makeClaimPolicy(overrides: ClaimPolicyOverrides = {}): ClaimPolicy {
  const policy: ClaimPolicy = { ...DEFAULT_CLAIM_POLICY, ...overrides };
  assertInteger('leaseMs', policy.leaseMs, 1, DAY);
  assertInteger('minRemainingLeaseMs', policy.minRemainingLeaseMs, 1, DAY);
  if (policy.leaseMs < 2 * policy.minRemainingLeaseMs) {
    throw new RangeError(`claimPolicy.leaseMs (${policy.leaseMs}) must be at least twice claimPolicy.minRemainingLeaseMs (${policy.minRemainingLeaseMs})`);
  }
  assertInteger('shardCount', policy.shardCount, 1, 1024);
  assertInteger('pollReuseWindowMs', policy.pollReuseWindowMs, 1, 30 * DAY);
  assertInteger('maxBoardsDefault', policy.maxBoardsDefault, 0, MAX_BOARDS_LIMIT);
  return Object.freeze(policy);
}
