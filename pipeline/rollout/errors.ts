/** The typed refusals of the rollout (row D10c). Each is thrown BEFORE anything is written: a refused call leaves the database as it was. */
export const ROLLOUT_ERROR_CODES = [
  'already_active', // the candidate is the active version: a no-op is an error, not a success
  'stale_baseline', // the pointer is not the label the caller validated against (another switch won the race)
  'bootstrap_label', // the bootstrap label '0' is no version
  'incomplete_coverage', // an open posting has no answer of the candidate for its current hash
  'duplicate_outcome', // a posting has a current answer in BOTH tables of the version
  'empty_comparison_set', // there is nothing eligible to validate a delta against (a fresh database, every board stale)
  'delta_too_large', // the visible count moves by more than 5 %
  'missing_evidence', // no passing held-out evaluation
  'evidence_mismatch', // the evidence names another version than the candidate
  'not_live', // a rollback target that was never live (no earlier activation row)
  'busy', // a table lock was not granted within the lock timeout: nothing was written
  'label_mismatch', // a sweep asked to write a label that is not its mapper's own
  'unknown_field', // a field policy outside the closed list
  'batch_failed', // a sweep batch failed after its retries (deadlock or serialization failure)
  'invalid_argument',
] as const;
export type RolloutErrorCode = (typeof ROLLOUT_ERROR_CODES)[number];

export class RolloutError extends Error {
  readonly code: RolloutErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(code: RolloutErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'RolloutError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}
