/**
 * Types and constants of the automated freshness sample (row D22, AC-F5). Pure: no import but types, no I/O.
 *
 * What the sample is: once a week, 50 postings drawn from `visible_postings` are checked against the ATS itself, and the share that is still open is reported against a
 * 98 % target. Three verdicts only: `open`, `closed`, `unverifiable`. An `unverifiable` is never counted as open and never as closed (principle 1): the headline is
 * `open / (open + closed)` over the VERIFIED ones, with `verified n of N` beside it.
 *
 * The result file carries no title, no description, no person id and no URL: the board's host and slug, the ATS's own posting id and the host of the apply link.
 */

export const FRESHNESS_SCHEMA = 1;

/** AC-F5: 50 postings. */
export const SAMPLE_SIZE = 50;
/** The human spot checks of AC-F5 (a separate Markdown file, never read back by code). */
export const CHECKLIST_SIZE = 10;
/** AC-F5: at least 98 % open. */
export const TARGET_OPEN_PERCENT = 98;
/** The headline needs at least this share of the sample verified (40 of 50); below it the headline is unavailable. */
export const MIN_VERIFIED_FRACTION = 0.8;
/** Total time of one run; the postings not reached are `unverifiable: budget`. */
export const DEFAULT_BUDGET_MS = 10 * 60_000;
/** The report ignores a sample older than this (and one from another week). */
export const MAX_SAMPLE_AGE_MS = 8 * 24 * 3_600_000;

/** How a posting was checked. `single_job`: the ATS's own single-posting endpoint. `board_list`: one fresh GET of the board's own public list, weaker (see `WEAK_METHOD_SENTENCE`). */
export const METHODS = ['single_job', 'board_list', 'none'] as const;
export type Method = (typeof METHODS)[number];

export const VERDICTS = ['open', 'closed', 'unverifiable'] as const;
export type VerdictKind = (typeof VERDICTS)[number];

/** Why a posting could not be verified. A CLOSED enum: the report counts each, and a new one is a code change. */
export const REASONS = [
  'network',
  'timeout',
  'rate_limited',
  'server_error',
  'challenge',
  'malformed',
  'content_type',
  'wrong_posting',
  'robots_blocked',
  'robots_unavailable',
  'host_unavailable',
  'redirect',
  'too_large',
  'unexpected_status',
  'not_found_unconfirmed',
  'board_gone',
  'empty_list',
  'suspect_list',
  'no_check_url',
  'no_method',
  'aborted',
  'budget',
  'internal',
] as const;
export type Reason = (typeof REASONS)[number];

/** What the Markdown says about the weaker method, in one sentence. */
export const WEAK_METHOD_SENTENCE =
  'A board_list check is weaker than a single_job check: it only asks whether the board\'s own public list still names the posting, so a board that serves a stale cached list can confirm a posting that is already closed.';

/** One drawn posting, as the query layer read it (in memory: `applyUrl` is for the checklist and for Workday's path, and is never written to the result file). */
export interface SampledPosting {
  readonly postingId: number;
  readonly boardId: number;
  readonly ats: string;
  /** The board's host and slug, as stored: the host we request. */
  readonly host: string;
  readonly slug: string;
  /** The ATS's own posting id (`postings.external_id`). */
  readonly externalId: string;
  /** The host of the apply (else source) URL; null when it does not parse. */
  readonly applyHost: string | null;
  /** The public apply link: https only, no credentials, no query string, no fragment, never a LinkedIn host; null when none qualifies. */
  readonly applyUrl: string | null;
  /** ISO instants. */
  readonly lastSeenAt: string;
  readonly boardLastHealthyAt: string;
  /** The board's last ACCEPTED count of listed postings: the suspect rule of a list reads it. */
  readonly boardLastJobCount: number | null;
}

/** One posting's result, as written to the file. */
export interface PostingResult {
  readonly postingId: number;
  readonly boardId: number;
  readonly ats: string;
  readonly host: string;
  readonly slug: string;
  readonly externalId: string;
  readonly applyHost: string | null;
  readonly method: Method;
  readonly verdict: VerdictKind;
  /** Set exactly when the verdict is `unverifiable`. */
  readonly reason: Reason | null;
  readonly lastSeenAt: string;
  readonly boardLastHealthyAt: string;
}

export interface FreshnessResult {
  readonly schema: typeof FRESHNESS_SCHEMA;
  /** The clock of the sample (also the clock of the visibility rule and of every age below), ISO UTC. */
  readonly generatedAt: string;
  readonly finishedAt: string;
  /** The ISO week of `generatedAt`, `YYYY-Www`. */
  readonly week: string;
  readonly seed: string;
  /** The size asked for (50). */
  readonly sampleSize: number;
  /** How many postings were visible when the sample was drawn. */
  readonly visibleCount: number;
  /** True when fewer postings were visible than the sample size: all of them were checked. */
  readonly sampledAll: boolean;
  readonly budgetMs: number;
  readonly budgetExhausted: boolean;
  /** Requests of the checks themselves (one per `single_job` posting, one per `board_list` board). */
  readonly checkRequests: number;
  /** Every request that reached the network, robots.txt files included. */
  readonly networkRequests: number;
  readonly postings: readonly PostingResult[];
}

/** The planned check of one posting (what the dry mode prints): no request is made to build it. */
export interface PlannedCheck {
  readonly postingId: number;
  readonly ats: string;
  readonly boardId: number;
  readonly host: string;
  readonly slug: string;
  readonly method: Method;
  /** For `board_list`: how many sampled postings of the board share its one request. */
  readonly sharedBy: number;
  /** Set when no request can be built (`no_check_url`, `no_method`). */
  readonly reason: Reason | null;
}
