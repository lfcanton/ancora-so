/**
 * The Workday adapter (D26d, J124 O1): index-then-detail over a tenant's public career-site JSON, for the CURATED tenants of `tenants.json` ONLY
 * (W-AC1). Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check, the robots gate, the permits, the
 * breaker, the retries, the byte cap and the timeout; none of that is repeated here. What this file adds, and why:
 *
 * 1. OPT-IN (W-AC1). The board's `(host, slug)` must be an entry of `tenants.json`; anything else THROWS (a data error, not a board failure): no
 *    discovery, no crawl, no guessing of `wdN` or the site. Board mapping: `boards.ats = 'workday'`, `host = {tenant}.wd{N}.myworkdayjobs.com`, `slug = {site}`.
 * 2. OUR OWN ROBOTS CHECK (W-AC2). `guardedFetch` asks the tenant's robots.txt about each URL (so `/wday/cxs/` is covered); before the first request
 *    the adapter also asks about the site's own path `/{site}/` (`robots.ts`). A block is `robots_blocked`, never zero jobs.
 * 3. A CHALLENGE IS "NOT CHECKED" (W-AC3). A `cf-mitigated` answer, a 403 or HTML where JSON was asked for stops the fetch at the FIRST such answer
 *    (no retry, nothing solved), parks the host for `challengeHoldMs` (24 h) through the permit store the other adapters use, and returns
 *    `challenged`: the classifier answers `failed` / `host_challenged`, the board is never healthy and never empty, and its postings leave the
 *    visible set after the freshness limit by the existing view.
 * 4. RELATIVE DATES (W-AC4). The list's `postedOn` is kept verbatim with the instant its page was read (`postedRaw`); `postedAt` stays unknown.
 * 5. POLITE RATE. One request at a time per host (the permit gap), at least `MIN_REQUEST_GAP_MS` (2 s: above the D3 floor of 1 s, and Workday states no
 *    `Crawl-delay`) between the STARTS of two requests, across shards and processes; the larger of this and a robots `Crawl-delay` applies.
 *
 * Requests: LIST `POST https://{host}/wday/cxs/{tenant}/{site}/jobs` with `{"appliedFacets":{},"limit":20,"offset":N,"searchText":""}`, paged and checked by
 * `walkList` (`paging.ts`); DETAIL `GET https://{host}/wday/cxs/{tenant}/{site}{externalPath}` only for postings NOT in `ctx.known` at the same list stamp
 * (`listStamp`, the content of the list entry without its relative date); a known one at the same stamp travels as presence only (`unchanged`).
 *
 * Outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large, robots_blocked, robots_refresh_failed) is returned as is;
 * - a challenge is `challenged` (above); a 2xx that is not 200 is `http_error` at the shared guard (never parsed);
 * - LIST non-2xx: `http_error` with the raw `Retry-After` and `definitiveNotFound: false` ALWAYS (`notFound.ts`, D26d-4); a 3xx is never followed (`redirect: 'none'`, D26d-2) and is `unexpected_status`;
 * - a 200 that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed` (a missing or null `jobPostings` included: never an empty board);
 * - an incomplete or inconsistent walk is a PARTIAL run: `pagination.complete = false` and nothing else (the classifier says `pagination_incomplete`);
 * - DETAIL: a 429, or a 503 with a `Retry-After`, is returned at once as `http_error` (the host is parked); any other failure (a 404 included: the posting
 *   vanished between list and detail, never a board-level not-found) stops the loop and returns what was built with `details.succeeded < details.required`.
 */
import { DEFAULT_POLICY } from '../../core/policy.ts';
import type { Adapter, BoardRef, BodyOutcome, FetchContext, FetchResult, UnchangedPosting } from '../../core/adapter.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { challengeSign } from './challenge.ts';
import { isJsonContentType } from './contentType.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { walkList, WORKDAY_PAGE_SIZE, type PageStep } from './paging.ts';
import { listStamp, parseDetail, parseListPage, type ParseResult } from './parse.ts';
import { externalIdOf, toRawPosting, WORKDAY_SOURCE } from './posting.ts';
import { siteRobotsStop } from './robots.ts';
import { detailSliceSize, noTimeForAnother, observedGapMs, timeIsOver, widenedGapMs } from './slice.ts';
import { findTenant, SITE_PATTERN, TENANT_HOST_PATTERN, tenantOf } from './tenants.ts';

/**
 * The least time between the starts of two requests to a tenant host: 2 s (research §2.1c "Polite rate"; the D3 floor is 1 s, and Workday
 * states no `Crawl-delay`). It is passed to `guardedFetch` as `minGapMs`, which asks the permit store for the gap on every attempt.
 */
export const MIN_REQUEST_GAP_MS = 2_000;

/**
 * The most details one run fetches (D26d-3). At 2 s per request a 727-posting tenant needs 37 list pages and 727 details, 25 minutes, and the shard budget is
 * 15: the run would be aborted, nothing would be committed, `known` would stay empty and the next run would repeat the same requests for ever. So a run asks for
 * at most this many details (300 details and 37 pages are about 11 minutes), in a stable order (by `externalPath`), and says how many it left (`details.deferred`):
 * the classifier answers `failed` / `details_deferred`, the commit saves what was fetched in `seen_only` mode (never a miss, a close, a hide, a reopen or a
 * receipt), and the next run finds those postings in `known` and fetches the next slice. The run with nothing left to defer is a normal complete run.
 * A run that owes no more than this is untouched (list order, nothing deferred).
 */
export const MAX_DETAILS_PER_RUN = 300;

export interface WorkdayAdapterOptions {
  /** The `limit` asked for and the offset step. Default `WORKDAY_PAGE_SIZE` (20, the one value seen live); a smaller one is for tests. Never above 20 (a larger limit is UNVERIFIED). */
  readonly pageSize?: number;
}

type Ok = Extract<FetchResult, { kind: 'ok' }>;

/** The site's CXS base and the detail URL of one posting (`externalPath` is checked by the caller). Exported so the freshness sample (row D22) asks the very URL the adapter asks. */
export const workdayBase = (host: string, slug: string): string => `https://${host}/wday/cxs/${tenantOf(host)}/${slug}`;
export const workdayDetailUrl = (host: string, slug: string, externalPath: string): string => `${workdayBase(host, slug)}${externalPath}`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== WORKDAY_SOURCE) throw new TypeError(`the Workday adapter was given a board of ats "${board.ats}"`);
  if (!TENANT_HOST_PATTERN.test(board.host)) throw new TypeError('the Workday adapter was given a host that is not {tenant}.wd{N}.myworkdayjobs.com');
  if (!SITE_PATTERN.test(board.slug)) throw new TypeError('the Workday adapter was given a site slug that is not 1 to 100 letters, digits, "_" or "-"');
  if (findTenant(board.host, board.slug) === undefined) {
    throw new TypeError('the Workday adapter was given a tenant that is not in tenants.json: a tenant is verified by hand and added to the file, never by code');
  }
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/** The text of `bytes` when they are valid UTF-8 (a leading BOM consumed), else null. */
function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return null;
  }
}

const bodyOutcome = (status: number, body: Extract<BodyOutcome, { kind: 'malformed' | 'schema_changed' }>): Ok => ({ kind: 'ok', status, body });

const fromProblem = (status: number, parsed: Exclude<ParseResult<unknown>, { kind: 'ok' }>): Ok => bodyOutcome(status, parsed);

/** What one request came to: the body of a 200 JSON answer, a result that ends the fetch, or a failed detail the caller may stop politely on. */
type Sent =
  | { readonly kind: 'text'; readonly status: number; readonly text: string }
  | { readonly kind: 'end'; readonly result: FetchResult }
  | { readonly kind: 'soft'; readonly status: number };

export function createWorkdayAdapter(deps: GuardDeps, options: WorkdayAdapterOptions = {}): Adapter {
  const pageSize = options.pageSize ?? WORKDAY_PAGE_SIZE;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > WORKDAY_PAGE_SIZE) {
    throw new RangeError(`the Workday page size must be a whole number from 1 to ${WORKDAY_PAGE_SIZE}`);
  }
  const holdMs = (deps.fetchPolicy ?? DEFAULT_POLICY).challengeHoldMs;

  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const base = workdayBase(board.host, board.slug);
    const listUrl = `${base}/jobs`;

    /** A challenge: park the host for the hold NOW (this run's other boards of the host stop too) and report it. The classifier asks the runner to park it again. */
    async function challenged(status: number, message: string): Promise<FetchResult> {
      await ctx.permits.park(board.host, new Date(ctx.now().getTime() + holdMs)).catch(() => undefined);
      return { kind: 'challenged', status, message };
    }

    async function send(url: string, init: RequestInit, role: 'list' | 'detail'): Promise<Sent> {
      // `redirect: 'none'` (D26d-2): a 3xx is never followed, so no request can reach a site or path outside the curated tenant file.
      const guarded = await guardedFetch(ctx, board, url, init, deps, { minGapMs: MIN_REQUEST_GAP_MS, redirect: 'none' });
      if (guarded.kind !== 'response') return { kind: 'end', result: guarded };
      const { response } = guarded;
      const { status } = response;
      const header = (name: string) => response.headers.get(name);

      if (status === 200) {
        // The bytes are decoded STRICTLY: invalid UTF-8 is a damaged body (`malformed`), never text with replacement characters in a title.
        // A leading BOM is consumed by the decoder (it is not part of the JSON).
        const text = decodeUtf8(new Uint8Array(await response.arrayBuffer()));
        const sign = challengeSign({ status, header, bodyText: text });
        if (sign !== null) return { kind: 'end', result: await challenged(status, sign) };
        if (!isJsonContentType(header('content-type'))) return { kind: 'end', result: bodyOutcome(status, { kind: 'malformed', message: 'the answer is not application/json' }) };
        if (text === null) return { kind: 'end', result: bodyOutcome(status, { kind: 'malformed', message: 'the body is not valid UTF-8' }) };
        return { kind: 'text', status, text };
      }

      const sign = challengeSign({ status, header, bodyText: null });
      if (sign !== null) return { kind: 'end', result: await challenged(status, sign) };
      const retryAfterRaw = header('retry-after');
      if (role === 'detail') {
        if (status === 429 || (status === 503 && retryAfterRaw !== null) || (status >= 300 && status <= 399)) {
          return { kind: 'end', result: { kind: 'http_error', status, retryAfterRaw, definitiveNotFound: false } }; // a redirect is `unexpected_status`, never followed
        }
        return { kind: 'soft', status };
      }
      // D26d-4: Workday never reports a definitive not-found (`notFound.ts`), so the 404 or 422 body is not even read.
      const definitive = isDefinitiveNotFound({ status, contentType: header('content-type'), bodyText: null });
      return { kind: 'end', result: { kind: 'http_error', status, retryAfterRaw, definitiveNotFound: definitive } };
    }

    /** The result of a request that ended because the time is over (D15c-1), the board's own signal still live: a stop, not a failure. */
    const stoppedForTime = (result: FetchResult): boolean => (result.kind === 'aborted' || result.kind === 'transport_error') && !ctx.signal.aborted && timeIsOver(ctx.timeLeftMs?.());

    // 1. Our own robots question about the site's path (the cxs path is asked by guardedFetch for each request).
    const stopped = await siteRobotsStop(ctx, board);
    if (stopped !== null) return stopped;

    // 2. The list, paged and checked against its own total.
    let listStatus = 200;
    const listStartedAt = ctx.now().getTime();
    const walked = await walkList(
      async (offset): Promise<PageStep> => {
        // D15c-1: no new list page starts when the time is over (the end of a slice included): the walk stops and the run is deferred, instead of running on to the shard budget.
        if (timeIsOver(ctx.timeLeftMs?.(), MIN_REQUEST_GAP_MS)) return { kind: 'out_of_time' };
        const body = JSON.stringify({ appliedFacets: {}, limit: pageSize, offset, searchText: '' });
        const sent = await send(listUrl, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body }, 'list');
        if (sent.kind === 'end') return stoppedForTime(sent.result) ? { kind: 'out_of_time' } : { kind: 'end', result: sent.result };
        if (sent.kind === 'soft') return { kind: 'end', result: { kind: 'http_error', status: sent.status, retryAfterRaw: null, definitiveNotFound: false } };
        listStatus = sent.status;
        const parsed = parseListPage(sent.text);
        if (parsed.kind !== 'ok') return { kind: 'end', result: fromProblem(sent.status, parsed) };
        return { kind: 'page', total: parsed.value.total, items: parsed.value.items, readAt: ctx.now() };
      },
      { pageSize },
    );
    if (walked.kind === 'stopped') return walked.result;
    if (walked.kind === 'out_of_time') {
      // The slice ended inside the list walk: nothing was fetched that can be saved (a list that is not whole is not a list). The run says so as DEFERRED, not as a failed pagination: `details_deferred` keeps the
      // failure count where it is, the board is looked at again after the short wait, and nothing is closed or hidden (`seen_only`, no receipt). `totalReported` is null: it is not known, and so is the number of details owed: `deferred: 1` is only a floor (`deferredIsFloor`, D27d), the run saved nothing and says so (no progress).
      return {
        kind: 'ok',
        status: listStatus,
        body: { kind: 'parsed', postings: [], unchanged: [], pagination: { pagesFetched: walked.pagesFetched, totalReported: null, complete: true, skippedByAdapter: 0 }, details: { required: 0, succeeded: 0, deferred: 1, deferredIsFloor: true } },
      };
    }
    if (walked.kind === 'partial') {
      // A PARTIAL run: nothing is returned (the classifier fails it before it reads a posting), and it can never close or hide one.
      return {
        kind: 'ok',
        status: listStatus,
        body: { kind: 'parsed', postings: [], unchanged: [], pagination: { pagesFetched: walked.pagesFetched, totalReported: walked.total, complete: false, skippedByAdapter: 0 }, details: { required: 0, succeeded: 0 } },
      };
    }

    // 3. Unchanged or owed: the stored list stamp decides (exact string equality), never a guess.
    const unchanged: UnchangedPosting[] = [];
    const owed = [];
    for (const item of walked.items) {
      const stamp = listStamp(item);
      if (item.listId !== null && ctx.known?.get(item.listId) === stamp) unchanged.push({ externalId: item.listId, revision: stamp });
      else owed.push(item);
    }

    // 4. The details, one at a time, at most `MAX_DETAILS_PER_RUN` AND at most what the time left holds (D15b): the first slice by `externalPath` when more are owed than fit.
    // The gap is the larger of ours and the one the list walk showed (a tenant that states `Crawl-delay: 3`), so a late or slow run saves a smaller slice instead of being aborted.
    let gapMs = observedGapMs(ctx.now().getTime() - listStartedAt, walked.pagesFetched, MIN_REQUEST_GAP_MS);
    const allowed = detailSliceSize({ timeLeftMs: ctx.timeLeftMs?.(), gapMs, max: MAX_DETAILS_PER_RUN });
    const slice = owed.length <= allowed ? owed : [...owed].sort((a, b) => (a.externalPath < b.externalPath ? -1 : a.externalPath > b.externalPath ? 1 : 0)).slice(0, allowed);
    const postings: RawPosting[] = [];
    let outOfTime = false;
    for (const item of slice) {
      if (ctx.signal.aborted) return { kind: 'aborted' };
      // The gap may have been larger than the walk showed: stop politely when the next request no longer fits, and let the next run take the rest.
      if (noTimeForAnother(ctx.timeLeftMs?.(), gapMs)) {
        outOfTime = true;
        break;
      }
      const askedAt = ctx.now().getTime();
      const sent = await send(`${base}${item.externalPath}`, { method: 'GET', headers: { accept: 'application/json' } }, 'detail');
      gapMs = widenedGapMs(gapMs, ctx.now().getTime() - askedAt); // D27d: what a detail really costs (a Crawl-delay the list did not show, a slow host) sizes the rest of the loop
      if (sent.kind === 'end') {
        if (stoppedForTime(sent.result)) {
          outOfTime = true; // the request in flight at the end of the time timed out, or a retry was refused: a polite stop with what was fetched
          break;
        }
        return sent.result;
      }
      if (sent.kind === 'soft') break; // stop politely, report what we have; the classifier says details_failed
      const parsed = parseDetail(sent.text);
      if (parsed.kind !== 'ok') return fromProblem(sent.status, parsed);
      const detail = parsed.value;
      const bullet = item.bulletFields[0];
      if (bullet !== undefined && bullet.trim() !== '' && detail.jobReqId !== null && detail.jobReqId !== bullet) {
        return bodyOutcome(sent.status, { kind: 'schema_changed', message: 'the detail answered another requisition id than the list entry' });
      }
      const externalId = externalIdOf(item, detail);
      if (externalId === null) return bodyOutcome(sent.status, { kind: 'schema_changed', message: 'a posting has no requisition id (no jobReqId, no bulletFields entry, none in externalPath)' });
      postings.push(toRawPosting(board.host, board.slug, item, detail, externalId, item.readAt));
    }
    // A run that stopped for time asked for what it fetched: the rest is deferred, not failed (the classifier answers `details_deferred`, the commit saves it `seen_only`).
    const attempted = outOfTime ? postings.length : slice.length;

    return {
      kind: 'ok',
      status: listStatus,
      body: {
        kind: 'parsed',
        postings,
        unchanged,
        pagination: { pagesFetched: walked.pagesFetched, totalReported: walked.total, complete: true, skippedByAdapter: 0 },
        details: { required: attempted, succeeded: postings.length, deferred: owed.length - attempted },
      },
    };
  }

  return { source: WORKDAY_SOURCE, fetchBoard, isDefinitiveNotFound };
}
