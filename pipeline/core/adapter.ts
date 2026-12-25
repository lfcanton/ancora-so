/**
 * The adapter interface (D2). INTERFACES AND TYPES ONLY: the adapters themselves are D7 and
 * later; the per-host limiter that implements `HostPermits` is `pipeline/etiquette` (D3a) and
 * the robots cache that implements `RobotsGate` is D3b (`pipeline/etiquette/robots`). Nothing here touches the network, a
 * clock or randomness: everything arrives through `FetchContext`.
 */
import type { RawPosting } from './rawPosting.ts';

/** What an adapter needs to know about the board it fetches (a row of `boards`). */
export interface BoardRef {
  readonly id: number | string;
  /** Source key, equals `RawPosting.source` and `Adapter.source`. */
  readonly ats: string;
  /** The host we request: permits, robots and rate limits are per host (C2). */
  readonly host: string;
  readonly slug: string;
  /** The last ACCEPTED count of listed postings, null before the first healthy fetch (C2 suspect rule). */
  readonly lastJobCount: number | null;
  /** Failures in a row BEFORE this fetch; picks the step of the 2 h / 6 h / 24 h ladder. */
  readonly consecutiveFailures: number;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface PermitHandle {
  /** Idempotent: releasing a handle twice, or after `park` released it, is a no-op. Never rejects. */
  release(): Promise<void>;
}

/** What one `acquire` may ask for besides a permit. */
export interface AcquireOptions {
  /**
   * `Crawl-delay` (row D7c): the permit this call takes also reserves the host for this many
   * milliseconds, so no request to `host`, from any shard or process, STARTS sooner. Absent, 0,
   * negative or not finite: no gap. A gap set earlier by anyone makes this call wait for it.
   */
  readonly minGapMs?: number;
  /**
   * Take a permit even while a gap is live, and set none (D7c-2): only the robots.txt request
   * asks for it (one request per host per 24 h, it must never starve behind feed requests). A
   * park and the permit limit still apply.
   */
  readonly ignoreGap?: boolean;
}

/** `pipeline/etiquette` implements this on top of the Postgres `host_permits` table (at most 4 per host). */
export interface HostPermits {
  /**
   * Resolves when a permit for `host` is held (and, with `options.minGapMs`, the host's gap is
   * set). Rejects with an `AbortError` when `signal` aborts first, and with `HostParkedError`
   * (`pipeline/etiquette`) when the host is parked. An abort takes nothing.
   */
  acquire(host: string, signal: AbortSignal, options?: AcquireOptions): Promise<PermitHandle>;
  /**
   * C2 (429, and a 503 with a valid `Retry-After`): the host is parked for the whole window and
   * this process's in-flight permits for it are released. Only ever extends an existing park.
   */
  park(host: string, until: Date): Promise<void>;
}

/**
 * `detail` is a human sentence for the run summary. `crawlDelaySeconds` is set when the host's
 * robots.txt states a `Crawl-delay` for us, as stated (`guardedFetch` honours it, capped at
 * `crawlDelayMaxSeconds`, as the gap between request starts: J103 O2, row D7c).
 */
export type RobotsDecision =
  | { readonly kind: 'allowed'; readonly crawlDelaySeconds?: number; readonly detail?: string }
  /** robots.txt now disallows our path (C2: blocked). */
  | { readonly kind: 'disallowed'; readonly crawlDelaySeconds?: number; readonly detail?: string }
  /** The refresh failed and the cached rules are expired (C2: defer). */
  | { readonly kind: 'refresh_failed_expired'; readonly detail?: string }
  /** The caller's signal aborted before there was an answer. Never thrown: a typed result. */
  | { readonly kind: 'aborted' };

/** D3b implements this with the 24 h robots cache (`pipeline/etiquette/robots/gate.ts`). */
export interface RobotsGate {
  check(url: string, signal: AbortSignal): Promise<RobotsDecision>;
}

export interface FetchContext {
  /**
   * The poll this fetch belongs to (C3). Issued by the scheduler and persisted before dispatch;
   * a retry of the same poll reuses it. The core never generates one.
   */
  readonly pollId: string;
  readonly fetch: FetchLike;
  readonly now: () => Date;
  readonly signal: AbortSignal;
  readonly permits: HostPermits;
  readonly robots: RobotsGate;
  /**
   * Index-then-detail only (architecture §4.4): the board's stored postings that an adapter may
   * report as unchanged, as external id to the stored `postings.ats_revision`. It holds ONLY
   * postings that are not `closed` and have a revision (`loadKnownPostings` in `pipeline/commit`
   * builds it), so a posting that closed and returns is never in it and is fetched in full (its
   * description was deleted when it closed). Adapters that do not do index-then-detail ignore it.
   * Absent means "nothing is known": every listed posting is fetched in full.
   */
  readonly known?: ReadonlyMap<string, string>;
  /**
   * D15b (backlog 244e): how much time this poll still has, in milliseconds, on the clock that decides it: the nearer of the board's request deadline (its lease minus the commit
   * margin) and the end of the shard budget. A FUNCTION, read when the adapter needs it (a number would be stale by the time the details start); never negative. Absent means "no
   * deadline known" (a test, or a caller that bounds the poll only by `signal`): the adapter then uses its own cap alone. An adapter whose work grows with the feed (the details of an
   * index-then-detail feed) sizes what it asks for from this, so a late or slow run converges instead of being aborted with nothing saved.
   */
  readonly timeLeftMs?: () => number;
}

/**
 * A posting the feed listed whose revision stamp equals the stored one (`FetchContext.known`).
 * It travels as PRESENCE ONLY: no title, no description, nothing a reader could mistake for content.
 * The commit counts it as present (the miss rule, `last_seen_at`, a reopen from `missing`) and
 * writes no content for it; it verifies inside its transaction that the stored row is still there,
 * not closed and at this revision (`UnchangedMismatchError` otherwise).
 */
export interface UnchangedPosting {
  readonly externalId: string;
  /** The feed's stamp, verbatim; equal to the stored `postings.ats_revision`. */
  readonly revision: string;
}

export interface Pagination {
  readonly pagesFetched: number;
  /** The total the feed itself reports (Workday, SmartRecruiters), null when it reports none. */
  readonly totalReported: number | null;
  /** False when any page failed or the walk stopped early (architecture §4.3: failed). */
  readonly complete: boolean;
  /** Postings the feed counted in its total that the adapter deliberately did not return. */
  readonly skippedByAdapter: number;
}

/** Index-then-detail (architecture §4.4): details owed for new or changed revisions (never for an unchanged one). */
export interface DetailsStatus {
  readonly required: number;
  readonly succeeded: number;
  /**
   * D26d-3: details the adapter owed but DELIBERATELY did not fetch in this run (a per-run cap, so a first run of a big tenant fits the shard budget). They are
   * neither failed (`required` and `succeeded` count only the ones attempted) nor present: the classifier answers `failed` / `details_deferred`, the run is
   * committed in `seen_only` mode (it saves what it fetched, never misses, closes, hides or reopens, never advances the receipt) and the next run finds the
   * saved postings in `known`. Absent means 0. Counts for the feed's total like `skippedByAdapter`.
   */
  readonly deferred?: number;
  /**
   * D27d: `deferred` is only a FLOOR, not a count: the run ended inside the list walk (the slice or the budget ran out before the list was whole), so how many details are owed is not known. The classifier
   * says so ("at least"), and the run summary and the weekly report never print it as a number of postings. Absent or false: `deferred` is the exact number owed.
   */
  readonly deferredIsFloor?: boolean;
}

export type BodyOutcome =
  | {
      readonly kind: 'parsed';
      /** Every posting the feed returned. `listed: false` ones count for the total, not for presence. */
      readonly postings: readonly RawPosting[];
      /**
       * Listed postings the adapter did not fetch in full because their revision equals the stored
       * one: presence only (`UnchangedPosting`). They count as listed for the count and the feed's
       * total, and are never in `postings`. `[]` for a feed that is not index-then-detail.
       */
      readonly unchanged: readonly UnchangedPosting[];
      readonly pagination: Pagination;
      readonly details: DetailsStatus;
    }
  /** The body is not the format the adapter expects (not JSON, not XML, truncated). */
  | { readonly kind: 'malformed'; readonly message: string }
  /** The body parses but its shape is not the one the adapter knows (a schema change). */
  | { readonly kind: 'schema_changed'; readonly message: string };

/**
 * What one fetch of one board produced. The classifier consumes this and nothing else.
 *
 * `aborted` (C2 amendment e): `ctx.signal` aborted (the shard budget or a caller). It is a typed
 * result, never a thrown `AbortError` and never a `transport_error`. A request that timed out on
 * its own timer is a `timeout`, not `aborted`.
 *
 * `host_unavailable` (D3a): the host is parked (a 429 or 503 window, set by any shard) or its
 * circuit breaker is open. It is the host's state, not the board's: nothing about the board changed.
 */
export type FetchResult =
  | { readonly kind: 'ok'; readonly status: number; readonly body: BodyOutcome }
  | {
      readonly kind: 'http_error';
      readonly status: number;
      /** The raw `Retry-After` header; the classifier parses it against the observation time. */
      readonly retryAfterRaw: string | null;
      /** `Adapter.isDefinitiveNotFound` for this response; only read for 404 and 410, and for a 422 (D26d: Workday answers a wrong tenant with one). */
      readonly definitiveNotFound: boolean;
    }
  | { readonly kind: 'transport_error'; readonly error: 'network' | 'timeout'; readonly message: string }
  /** D3b: the body is larger than `maxResponseBytes`; it was cut off, never buffered whole. Class `failed`. */
  | { readonly kind: 'body_too_large'; readonly limitBytes: number }
  | { readonly kind: 'robots_blocked' }
  | { readonly kind: 'robots_refresh_failed' }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'host_unavailable'; readonly reason: 'parked' | 'breaker_open'; readonly until: Date }
  /**
   * D26d (Workday, W-AC3): the host answered with a bot challenge, or with something that is not what was asked for (a
   * Cloudflare `429` carrying `cf-mitigated`, a `403`, an HTML page where JSON is expected). The adapter stopped at the
   * first such answer: it never retries, solves or works around it. `status` is the HTTP status as received, `message`
   * names the sign (never a body). The classifier answers `failed` / `host_challenged`, parks the HOST for
   * `FetchPolicy.challengeHoldMs` (24 h) and the board reads "not checked": never healthy, never an empty feed, never
   * a not-found.
   */
  | { readonly kind: 'challenged'; readonly status: number; readonly message: string };

/** One logical poll's result, stamped. `observedAt` is `ctx.now()` taken when the result was complete. */
export interface FetchObservation {
  readonly pollId: string;
  readonly observedAt: Date;
  readonly result: FetchResult;
}

export function observe(ctx: Pick<FetchContext, 'pollId' | 'now'>, result: FetchResult): FetchObservation {
  return { pollId: ctx.pollId, observedAt: ctx.now(), result };
}

/** What a per-adapter predicate may look at to recognise the ATS's own "no such board" answer. */
export interface NotFoundProbe {
  readonly status: number;
  readonly contentType: string | null;
  /** The body text when it could be read (capped by the adapter), else null. */
  readonly bodyText: string | null;
  /**
   * The response headers, when the caller has them. An adapter whose rule needs ORIGIN evidence (a header only the
   * ATS itself sets, D8b) reads it here; absent means the caller had none, and such a rule then answers false.
   * Lever and Greenhouse do not read it.
   */
  readonly headers?: { get(name: string): string | null };
}

export interface Adapter {
  readonly source: string;
  /**
   * Fetches one board. Never throws an `AbortError`: when `ctx.signal` aborts, at any point
   * (a permit wait, the request, a body read, a retry sleep), it returns `{ kind: 'aborted' }`.
   * Requests go through `guardedFetch` (`pipeline/etiquette`), which holds the permit, the
   * breaker, the User-Agent, the timeout and the retries, and returns `aborted` itself.
   */
  fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult>;
  /**
   * True when a 404 or 410 is this ATS's definitive board-level "no such board" shape, as
   * opposed to a generic 404 (a proxy, a wrong path). Only a definitive one counts toward
   * `gone` (C2). Conservative default for an adapter that cannot tell: return false.
   */
  isDefinitiveNotFound(probe: NotFoundProbe): boolean;
}
