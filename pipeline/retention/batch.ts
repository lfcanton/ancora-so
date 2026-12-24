/**
 * The batch loop of every rule (row D19): one TRANSACTION per batch, `lock_timeout` and `statement_timeout` set for that transaction only (`set_config(..., true)`: a
 * pooler hands the next statement to another session, and the setting must not outlive the batch), between batches the abort signal, the budget and `maxBatches` are
 * checked, and nothing is held across them (no lock, no open transaction, no sleep, no network call).
 *
 * A lock that is not granted in `lockTimeoutMs` (SQLSTATE 55P03) is NOT an error: the rule stops with `stopped: 'busy'`, what it committed stays and the next run retries.
 * Any other failure (a deadlock 40P01 included: the lock order of each rule is built so that none can happen) ends the rule with `error: { code }`.
 */
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_LOCK_TIMEOUT_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_BATCHES,
  DEFAULT_REPLAY_WINDOW_MS,
  DEFAULT_STATEMENT_TIMEOUT_MS,
  MAX_BATCH_SIZE,
  MAX_MAX_BATCHES,
  REMAINING_CAP,
} from './constants.ts';
import type { PurgeClient, PurgeOptions, RuleResult, StopReason } from './types.ts';

export const LOCK_NOT_AVAILABLE = '55P03';

export interface Context {
  readonly client: PurgeClient;
  readonly now: () => Date;
  readonly batchSize: number;
  readonly maxBatches: number;
  readonly maxAttempts: number;
  readonly lockTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly timer: () => number;
  readonly deadlineAt: number | null;
  readonly replayWindowMs: number;
  readonly options: PurgeOptions;
}

function integer(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

/** Validates the options once. Throws `RangeError` naming the option. */
export function resolve(options: PurgeOptions): Context {
  const timer = options.timer ?? (() => performance.now());
  const policy = options.claimPolicy;
  const replayWindowMs = policy === undefined ? DEFAULT_REPLAY_WINDOW_MS : integer('claimPolicy', policy.pollReuseWindowMs + policy.leaseMs, 1, Number.MAX_SAFE_INTEGER);
  return {
    client: options.client,
    now: options.now,
    batchSize: integer('batchSize', options.batchSize ?? DEFAULT_BATCH_SIZE, 1, MAX_BATCH_SIZE),
    maxBatches: integer('maxBatches', options.maxBatches ?? DEFAULT_MAX_BATCHES, 1, MAX_MAX_BATCHES),
    maxAttempts: integer('maxAttempts', options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS, 1, 1_000_000),
    lockTimeoutMs: integer('lockTimeoutMs', options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS, 1, 60_000),
    statementTimeoutMs: integer('statementTimeoutMs', options.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS, 100, 600_000),
    timer,
    deadlineAt: options.deadlineAt ?? (options.budgetMs === undefined ? null : timer() + integer('budgetMs', options.budgetMs, 1, 24 * 3_600_000)),
    replayWindowMs,
    options,
  };
}

export const LIMITS_SQL = `SELECT set_config('lock_timeout', $1::text, true), set_config('statement_timeout', $2::text, true)`;

/** The SQLSTATE of a pg error, else the error's name. Never the message (it may carry a row's values). */
export function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code !== '') return code;
  return error instanceof Error ? error.name : 'unknown';
}

/** What one batch did: `picked` rows locked, `count` rows changed, `drained` when nothing more is owed that this run may take, `skippedBoards` boards newly left for the next run. */
export interface BatchStep {
  readonly picked: number;
  readonly count: number;
  readonly drained: boolean;
  readonly skippedBoards?: number;
}

export async function transaction<T>(context: Context, body: () => Promise<T>): Promise<T> {
  const { client } = context;
  await client.query('BEGIN');
  try {
    await client.query(LIMITS_SQL, [`${context.lockTimeoutMs}ms`, `${context.statementTimeoutMs}ms`]);
    const result = await body();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export interface RuleSpec {
  readonly name: string;
  /** `deleted` or `nulled`: which count the result carries. */
  readonly counts: 'deleted' | 'nulled';
  /** The batch body, inside the batch's transaction. */
  readonly step: (context: Context, cutoff: Date) => Promise<BatchStep>;
  /** The age of the rule, in ms before `now` (already max'ed with the replay window where it applies). */
  readonly ageMs: (context: Context) => number;
  /** SQL that counts what is still owed: `$1` the cutoff, `$2` the cap; returns one row `n`. */
  readonly remainingSql: string;
}

export async function runRule(spec: RuleSpec, options: PurgeOptions): Promise<RuleResult> {
  const context = resolve(options);
  const started = context.timer();
  const cutoff = new Date(context.now().getTime() - spec.ageMs(context));
  let total = 0;
  let batches = 0;
  let attempts = 0;
  let skippedBoards = 0;
  let stopped: StopReason | undefined;
  let error: { code: string } | undefined;
  try {
    for (;;) {
      if (options.signal?.aborted === true) stopped = 'aborted';
      else if (context.deadlineAt !== null && context.timer() >= context.deadlineAt) stopped = 'deadline';
      else if (batches >= context.maxBatches) stopped = 'maxBatches';
      else if (attempts >= context.maxAttempts) stopped = 'maxAttempts';
      if (stopped !== undefined) break;
      attempts += 1;
      const step = await transaction(context, () => spec.step(context, cutoff));
      skippedBoards += step.skippedBoards ?? 0;
      if (step.picked > 0) {
        batches += 1;
        total += step.count;
        await options.onBatch?.({ rule: spec.name, batch: batches, count: step.count });
      }
      if (step.drained) break;
    }
  } catch (caught) {
    const code = codeOf(caught);
    if (code === LOCK_NOT_AVAILABLE) stopped = 'busy';
    else error = { code };
  }
  let remaining: number | undefined;
  try {
    remaining = Number((await context.client.query(spec.remainingSql, [cutoff.toISOString(), REMAINING_CAP + 1])).rows[0]?.n);
  } catch {
    remaining = undefined;
  }
  return {
    ...(spec.counts === 'deleted' ? { deleted: total } : { nulled: total }),
    batches,
    durationMs: Math.round(context.timer() - started),
    ...(remaining === undefined || !Number.isFinite(remaining) ? {} : { remaining: Math.min(remaining, REMAINING_CAP) }),
    ...(remaining !== undefined && remaining > REMAINING_CAP ? { remainingCapped: true as const } : {}),
    ...(skippedBoards === 0 ? {} : { skippedBoards }),
    ...(stopped === undefined ? {} : { stopped }),
    ...(error === undefined ? {} : { error }),
  };
}
