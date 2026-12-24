/** The ONE place the runner's options are built and checked (row D15a). Throws `RangeError` on a nonsensical value, like `makeSchedulePolicy` and `makeClaimPolicy`. */
import { CLASSIFICATION_DRAIN_LIMIT, CLUSTER_DRAIN_LIMIT, COMMIT_MARGIN_MS, DEFAULT_MAX_WAVES, DEFAULT_WORKERS, MAX_CANDIDATE_VERSIONS, MAX_SHARD_BUDGET_MS, MAX_WAVES_LIMIT, MAX_WORKERS, MIN_FETCH_WINDOW_MS, REQUEST_BUDGET_MS, SHARD_BUDGET_MS, UNCHANGED_RETRIES } from './constants.ts';
import type { RunnerOptions } from './types.ts';

export const DEFAULT_RUNNER_OPTIONS: RunnerOptions = Object.freeze({
  workers: DEFAULT_WORKERS,
  shardBudgetMs: SHARD_BUDGET_MS,
  minFetchWindowMs: MIN_FETCH_WINDOW_MS,
  commitMarginMs: COMMIT_MARGIN_MS,
  requestBudgetMs: REQUEST_BUDGET_MS,
  classificationDrainLimit: CLASSIFICATION_DRAIN_LIMIT,
  unchangedRetries: UNCHANGED_RETRIES,
  maxCandidateVersions: MAX_CANDIDATE_VERSIONS,
  clusterDrainLimit: CLUSTER_DRAIN_LIMIT,
  maxWaves: DEFAULT_MAX_WAVES,
});

function assertInteger(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`runner option ${name} must be an integer in [${min}, ${max}], got ${String(value)}`);
}

export function makeRunnerOptions(overrides: Partial<RunnerOptions> = {}): RunnerOptions {
  const options: RunnerOptions = { ...DEFAULT_RUNNER_OPTIONS, ...overrides };
  assertInteger('workers', options.workers, 1, MAX_WORKERS);
  assertInteger('shardBudgetMs', options.shardBudgetMs, 1, MAX_SHARD_BUDGET_MS);
  assertInteger('minFetchWindowMs', options.minFetchWindowMs, 0, MAX_SHARD_BUDGET_MS * 4);
  assertInteger('commitMarginMs', options.commitMarginMs, 0, MAX_SHARD_BUDGET_MS);
  assertInteger('requestBudgetMs', options.requestBudgetMs, 1, MAX_SHARD_BUDGET_MS);
  assertInteger('classificationDrainLimit', options.classificationDrainLimit, 0, 1000);
  assertInteger('unchangedRetries', options.unchangedRetries, 0, 3);
  assertInteger('maxCandidateVersions', options.maxCandidateVersions, 0, 8);
  assertInteger('clusterDrainLimit', options.clusterDrainLimit, 0, 1000);
  assertInteger('maxWaves', options.maxWaves, 1, MAX_WAVES_LIMIT);
  if (options.sweepBatchSize !== undefined) assertInteger('sweepBatchSize', options.sweepBatchSize, 1, 5000);
  return Object.freeze(options);
}
