/**
 * Test builders for the commit (D5b): feeds, observations and the whole `CommitInput`, built the
 * way D15a will build it (the REAL `classifyFetch` and `normalizePosting`, never a hand-made
 * classification). Pure and deterministic: every instant is a fixed value, ids come from counters.
 * Family-neutral: titles are marketing titles (J17). No `pg` and no `vitest` here.
 */
import type { BoardRef, FetchResult, UnchangedPosting } from '../../core/adapter.ts';
import { classifyFetch } from '../../core/classifyFetch.ts';
import { makePosting, parsedBody } from '../../core/fixtures/postings.ts';
import { normalizePosting, type NormalizedPosting, type RawPostingInput } from '../../core/normalize.ts';
import { DEFAULT_POLICY } from '../../core/policy.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { DEFAULT_SCHEDULE_POLICY, type SchedulePolicy } from '../../scheduling/policy.ts';
import type { CommitInput, FenceClock } from '../types.ts';

export const HOUR = 3_600_000;
export const T0 = new Date('2026-12-22T10:00:00.000Z');
export const at = (hours: number): Date => new Date(T0.getTime() + hours * HOUR);

/** A deterministic uuid for counter `n` (poll ids and lease tokens). */
export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const HOST = 'boards.example.com';

/** Raw postings numbered `from` to `to` (inclusive). */
export function rawRange(from: number, to: number, overrides: Partial<RawPostingInput> = {}): RawPosting[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => makePosting(from + index, overrides));
}

/**
 * A complete, parsed 200. `unchanged` (D7a) are the listed postings that travel as presence only; the
 * feed's total defaults to full plus unchanged, which is what an index-then-detail feed reports.
 */
export function ok(postings: readonly RawPosting[], total: number | null = postings.length, unchanged: readonly UnchangedPosting[] = []): FetchResult {
  return {
    kind: 'ok',
    status: 200,
    body: parsedBody(postings.length, { postings, unchanged, pagination: { totalReported: total === null ? null : total === postings.length ? postings.length + unchanged.length : total } }),
  };
}

/** `unchanged` entries for postings numbered `from` to `to`, at the stamp `revision` (default r1). */
export function unchangedRange(from: number, to: number, revision = 'r1'): UnchangedPosting[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => ({ externalId: `job-${from + index}`, revision }));
}

export function httpError(status: number, extra: { retryAfterRaw?: string | null; definitiveNotFound?: boolean } = {}): FetchResult {
  return { kind: 'http_error', status, retryAfterRaw: extra.retryAfterRaw ?? null, definitiveNotFound: extra.definitiveNotFound ?? false };
}

/** A stamped result for poll `n` at `observedAt` (what `observe(ctx, result)` returns). */
export function observationOf(poll: number, observedAt: Date, result: FetchResult): { pollId: string; observedAt: Date; result: FetchResult } {
  return { pollId: uuid(poll), observedAt, result };
}

export interface Scenario {
  readonly boardId?: number;
  readonly result: FetchResult;
  /** The postings the body carries, normalised; defaults to the ones of an `ok` result. */
  readonly raw?: readonly RawPosting[];
  readonly lastJobCount?: number | null;
  readonly consecutiveFailures?: number;
  readonly poll: number;
  readonly observedAt: Date;
  readonly startedAt?: Date;
  readonly leaseOwner?: string;
  readonly leaseToken?: string;
  readonly possiblyInScopeSeen?: boolean;
  readonly schedulePolicy?: SchedulePolicy;
  readonly releaseLease?: boolean;
  readonly fenceClock?: FenceClock;
  readonly runId?: string | null;
  /** Index-then-detail entries (D7a); defaults to the ones of an `ok` result's body. Passed on even when the classification has no count (AC-F3). */
  readonly unchanged?: readonly UnchangedPosting[];
}

export const LEASE_OWNER = 'run-1';
export const LEASE_TOKEN = uuid(9000);

/** The whole input of one commit, classified with the policy of the schedule policy (the one-policy rule). */
export function buildCommitInput(scenario: Scenario): CommitInput {
  const boardId = scenario.boardId ?? 1;
  const schedulePolicy = scenario.schedulePolicy ?? DEFAULT_SCHEDULE_POLICY;
  const board: BoardRef = {
    id: boardId,
    ats: 'toy',
    host: HOST,
    slug: 'acme',
    lastJobCount: scenario.lastJobCount ?? null,
    consecutiveFailures: scenario.consecutiveFailures ?? 0,
  };
  const observation = observationOf(scenario.poll, scenario.observedAt, scenario.result);
  const classification = classifyFetch(observation, board, schedulePolicy.fetch);
  const raw = scenario.raw ?? (scenario.result.kind === 'ok' && scenario.result.body.kind === 'parsed' ? scenario.result.body.postings : []);
  const postings: NormalizedPosting[] = classification.count === null ? [] : raw.map(normalizePosting);
  const fromBody = scenario.result.kind === 'ok' && scenario.result.body.kind === 'parsed' ? scenario.result.body.unchanged : [];
  const unchanged = scenario.unchanged ?? fromBody;
  return {
    boardId,
    runId: scenario.runId === undefined ? 'run-1' : scenario.runId,
    startedAt: scenario.startedAt ?? scenario.observedAt,
    observation,
    classification,
    postings,
    ...(unchanged.length === 0 ? {} : { unchanged }),
    possiblyInScopeSeen: scenario.possiblyInScopeSeen ?? false,
    lease: { owner: scenario.leaseOwner ?? LEASE_OWNER, token: scenario.leaseToken ?? LEASE_TOKEN },
    schedulePolicy,
    fetchPolicy: schedulePolicy.fetch,
    ...(scenario.releaseLease === undefined ? {} : { releaseLease: scenario.releaseLease }),
    ...(scenario.fenceClock === undefined ? {} : { fenceClock: scenario.fenceClock }),
  };
}

export { DEFAULT_POLICY, DEFAULT_SCHEDULE_POLICY };
