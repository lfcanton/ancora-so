/**
 * The adapter interface (D2). INTERFACES AND TYPES ONLY: the adapters themselves are D7 and
 * later, the per-host limiter and robots cache that implement `HostPermits` and `RobotsGate`
 * are D3. Nothing here touches the network, a clock or randomness: everything arrives through
 * `FetchContext`.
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
  release(): void;
}

/** D3 implements this on top of the Postgres `host_permits` table (at most 4 per host). */
export interface HostPermits {
  /** Resolves when a permit for `host` is held; rejects when `signal` aborts first. */
  acquire(host: string, signal: AbortSignal): Promise<PermitHandle>;
  /** C2 (429): the host is parked for the whole `Retry-After` window and in-flight permits are released. */
  park(host: string, until: Date): void;
}

export type RobotsDecision =
  | { readonly kind: 'allowed' }
  /** robots.txt now disallows our path (C2: blocked). */
  | { readonly kind: 'disallowed' }
  /** The refresh failed and the cached rules are expired (C2: defer). */
  | { readonly kind: 'refresh_failed_expired' };

/** D3 implements this with the 24 h robots cache. */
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

/** Index-then-detail (architecture §4.4): details owed for new or changed revisions. */
export interface DetailsStatus {
  readonly required: number;
  readonly succeeded: number;
}

export type BodyOutcome =
  | {
      readonly kind: 'parsed';
      /** Every posting the feed returned. `listed: false` ones count for the total, not for presence. */
      readonly postings: readonly RawPosting[];
      readonly pagination: Pagination;
      readonly details: DetailsStatus;
    }
  /** The body is not the format the adapter expects (not JSON, not XML, truncated). */
  | { readonly kind: 'malformed'; readonly message: string }
  /** The body parses but its shape is not the one the adapter knows (a schema change). */
  | { readonly kind: 'schema_changed'; readonly message: string };

/** What one fetch of one board produced. The classifier consumes this and nothing else. */
export type FetchResult =
  | { readonly kind: 'ok'; readonly status: number; readonly body: BodyOutcome }
  | {
      readonly kind: 'http_error';
      readonly status: number;
      /** The raw `Retry-After` header; the classifier parses it against the observation time. */
      readonly retryAfterRaw: string | null;
      /** `Adapter.isDefinitiveNotFound` for this response; only read for 404 and 410. */
      readonly definitiveNotFound: boolean;
    }
  | { readonly kind: 'transport_error'; readonly error: 'network' | 'timeout'; readonly message: string }
  | { readonly kind: 'robots_blocked' }
  | { readonly kind: 'robots_refresh_failed' };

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
}

export interface Adapter {
  readonly source: string;
  fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult>;
  /**
   * True when a 404 or 410 is this ATS's definitive board-level "no such board" shape, as
   * opposed to a generic 404 (a proxy, a wrong path). Only a definitive one counts toward
   * `gone` (C2). Conservative default for an adapter that cannot tell: return false.
   */
  isDefinitiveNotFound(probe: NotFoundProbe): boolean;
}
