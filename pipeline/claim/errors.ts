/** The typed failures of the claim (D6). Pure. */

/**
 * The caller gave the claim something that cannot work: an empty run id, a shard index outside
 * `[0, shardCount)`, a `maxBoards` that is not a whole number, an invalid clock reading, a lease
 * token that is not a uuid. Thrown BEFORE a connection is taken. A `RangeError`, like the policy
 * validators of `pipeline/scheduling` and `pipeline/core`.
 */
export class InvalidClaimInputError extends RangeError {
  constructor(message: string) {
    super(`claim: ${message}`);
    this.name = 'InvalidClaimInputError';
  }
}

/** The database returned a row the claim cannot read (an unknown tier, an id past 2^53): a schema drift, never a runtime condition of the feed. */
export class ClaimRowError extends Error {
  constructor(message: string) {
    super(`claim: ${message}`);
    this.name = 'ClaimRowError';
  }
}
