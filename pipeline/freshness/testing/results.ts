/** Hand-made freshness results for the tests of the summary, the Markdown, the validator and the report (row D22). Test support only. */
import { FRESHNESS_SCHEMA, type FreshnessResult, type Method, type PostingResult, type Reason, type VerdictKind } from '../types.ts';

export const GENERATED_AT = '2026-12-22T10:30:00.000Z';

export interface Spec {
  readonly ats?: string;
  readonly verdict: VerdictKind;
  readonly reason?: Reason;
  readonly method?: Method;
  readonly boardId?: number;
  readonly lastSeenAt?: string;
  readonly boardLastHealthyAt?: string;
}

const METHOD_OF: Record<string, Method> = { greenhouse: 'single_job', workday: 'single_job', lever: 'board_list', ashby: 'board_list', recruitee: 'board_list', personio: 'board_list' };

export function postingResult(id: number, spec: Spec): PostingResult {
  const ats = spec.ats ?? 'greenhouse';
  return {
    postingId: id,
    boardId: spec.boardId ?? id,
    ats,
    host: ats === 'greenhouse' ? 'boards-api.greenhouse.io' : `${ats}.example.com`,
    slug: `board${spec.boardId ?? id}`,
    externalId: `${6_000_000 + id}`,
    applyHost: 'jobs.example.com',
    method: spec.method ?? METHOD_OF[ats] ?? 'none',
    verdict: spec.verdict,
    reason: spec.verdict === 'unverifiable' ? (spec.reason ?? 'network') : null,
    lastSeenAt: spec.lastSeenAt ?? '2026-12-22T08:30:00.000Z',
    boardLastHealthyAt: spec.boardLastHealthyAt ?? '2026-12-22T09:50:00.000Z',
  };
}

/** `counts`: how many of each verdict (and the reason of the unverifiable ones). Posting ids run from 1. */
export function resultOf(specs: readonly Spec[], overrides: Partial<FreshnessResult> = {}): FreshnessResult {
  const postings = specs.map((spec, index) => postingResult(index + 1, spec));
  return {
    schema: FRESHNESS_SCHEMA,
    generatedAt: GENERATED_AT,
    finishedAt: '2026-12-22T10:34:00.000Z',
    week: '2026-W52',
    seed: '2026-W52',
    sampleSize: 50,
    visibleCount: Math.max(postings.length, 120),
    sampledAll: false,
    budgetMs: 600_000,
    budgetExhausted: false,
    checkRequests: postings.length,
    networkRequests: postings.length + 4,
    postings,
    ...overrides,
  };
}

export const repeat = (n: number, spec: Spec): Spec[] => Array.from({ length: n }, () => spec);

/** A 50-posting result: `open` open, `closed` closed, the rest unverifiable (`network`). */
export function fifty(open: number, closed: number, overrides: Partial<FreshnessResult> = {}): FreshnessResult {
  return resultOf([...repeat(open, { verdict: 'open' }), ...repeat(closed, { verdict: 'closed' }), ...repeat(50 - open - closed, { verdict: 'unverifiable', reason: 'network' })], overrides);
}
