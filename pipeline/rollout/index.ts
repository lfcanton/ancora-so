/** The version rollout of the rules classifications (row D10c, contract C6): see `sweep.ts`, `validate.ts` and `activate.ts`. */
export { LOCK_TIMEOUT_MS, MAX_WAIVER_REASON, activateVersion, checkEvidence, waiverReasonProblem, rollbackVersion, setFieldPolicy, type ActivationEvidence, type CheckedEvidence, type StagingWaiver, type ActivationResult, type FieldPolicyResult, type RollbackResult } from './activate.ts';
export { COMPARISON_SET_SQL, visiblePostingIdsSql } from './candidateSql.ts';
export { ROLLOUT_ERROR_CODES, RolloutError, type RolloutErrorCode } from './errors.ts';
export { FIELD_POLICY_FIELDS, isFieldPolicyField, type FieldPolicyField } from './fieldPolicy.ts';
export { rulesMapper, type Mapper } from './mapper.ts';
export { DEFAULT_BATCH_SIZE, MAX_BATCH_RETRIES, MAX_COMPLETION_PASSES, sweepVersion, type SweepCounts, type SweepOptions, type SweepOutcome, type SweepProgress, type SweepResult, type SweepScope } from './sweep.ts';
export { activeWaiver, classifyEvidence, type ActiveWaiver, type EvidenceKind, type WaiverState } from './status.ts';
export { toClassification, type ClassificationRow, type Mapped, type NegativeRow, type RolloutPosting } from './toClassification.ts';
export { BOOTSTRAP_VERSION, MAX_VISIBLE_DELTA, type RolloutClient } from './types.ts';
export { buildReport, validateVersion, type DeltaRule, type ValidationReport } from './validate.ts';
export { FIELD_RULES_VERSION, ROLE_RULES_VERSION, RULES_VERSION } from './version.ts';
