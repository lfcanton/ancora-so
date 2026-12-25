/**
 * The Workable adapter (D26a): index-then-detail over the widget API of a company's public careers page (research §2.1d, S3f: Unclear, low risk, eligible; J134).
 * Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check, the robots gate, the permits, the breaker, the retries, the byte
 * cap and the timeout; none of that is repeated here. The guarded fetch keeps NO cookie jar and sends none: the detail answer sets cookies, and they are ignored.
 *
 * ONE request fetches the list (`GET https://apply.workable.com/api/v1/widget/accounts/{slug}`, called directly: the documented `www.workable.com/api/accounts/{slug}` only
 * redirects there). The list has ONE ROW PER LOCATION; `parseList` merges the rows of one `shortcode` into one job. Then, for each DISTINCT job that is new or whose stored
 * revision differs (`ctx.known`: the content stamp of the list entry, `jobStamp` in `parse.ts`; the feed has no updated date), ONE more request fetches its detail
 * (`GET .../api/v2/accounts/{slug}/jobs/{shortcode}`, a secondary-documented route with one live sample: its stability is UNVERIFIED), one at a time, in list order. A job at
 * the stored revision is reported as presence only (`unchanged`): no request, no content. A change the LIST shows moves the stamp; an EDIT of the description alone cannot be seen (backlog 244a).
 *
 * FIRST-RUN CONVERGENCE (J128 d, the Workday mechanism, `../workday/slice.ts`): at most `MAX_DETAILS_PER_RUN` details per run, and at most what the time left holds
 * (`detailSliceSize`, `ctx.timeLeftMs`); a run that owes more is `details.deferred > 0`: the classifier answers `failed` / `details_deferred`, the commit saves what was
 * fetched in `seen_only` mode and the next run finds those jobs in `known`. A board of 300 jobs converges in 3 runs and stays invisible until its first healthy receipt.
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - LIST, a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large, robots_blocked, robots_refresh_failed) is returned as is; a non-2xx
 *   response is `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a 404 answered by the list URL itself, a complete body of at most
 *   `PROBE_BODY_LIMIT` characters, and the evidence of `notFound.ts`; 403, 410 and the rest are false); a 2xx that is not JSON is `ok` with `malformed`, JSON of the wrong
 *   shape is `ok` with `schema_changed`.
 * - DETAIL, a terminal result is returned as the whole result; a 429, or a 503 with a `Retry-After` header, is returned at once as `http_error` (the board waits, the host is
 *   parked); a 2xx that is not JSON or has the wrong shape is `malformed` or `schema_changed`; ANY OTHER non-2xx (a 404 included, whatever its body: WEAK evidence for the
 *   posting, never a board-level not-found) stops the loop and returns the postings built so far with `details.succeeded < details.required`, which the classifier answers
 *   `failed` (`details_failed`) and which commits nothing but the fetch row (AC-F3).
 *
 * NO REDIRECT IS FOLLOWED (D26a-1, as Workday's D26d-2): a 3xx answer of the list or of a detail is an `http_error` (`unexpected_status`), never a second request, so the adapter can never read another path or another
 * account's list as this board's.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the board's `ats`, its `host` and a slug that could change the URL path.
 */
import type { Adapter, BoardRef, BodyOutcome, FetchContext, FetchResult, UnchangedPosting } from '../../core/adapter.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { detailSliceSize, noTimeForAnother, timeIsOver, widenedGapMs } from '../workday/slice.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseDetail, parseList, type WorkableJob } from './parse.ts';
import { toRawPosting, WORKABLE_SOURCE } from './posting.ts';

/** The only host of the widget API (`apply.workable.com`): it is shared by every company, so permits, robots and parking key on it. */
export const WORKABLE_HOST = 'apply.workable.com';

/**
 * What a board slug may look like: a lower-case letter or digit at both ends, letters, digits, `_` and `-` between, 1 to 64 characters. A CONSERVATIVE GUESS: the real shape of a
 * Workable account slug is UNVERIFIED (one sample, `airhelp`; secondary sources say `deelhq` for Deel). The slug goes into the URL through `encodeURIComponent` as well.
 */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;

/**
 * The body cap for every Workable request (list and detail): 8 MiB, 1.6 times the etiquette default (5 MiB). How it was chosen: the captured list of 6 rows (2 jobs) is 5,315 bytes, 2.3 KB of
 * which is the company's own HTML text (once per body), so a row costs about 0.5 KB and 8 MiB hold about 16,000 rows; the list has no description, so a board of 300 jobs in 450 rows is
 * about 230 KB and the default cap would do. The cap is raised a little only because the list repeats the location per row and a board with many cities is the one case that grows
 * (the largest body any adapter has met is Lever's 6.2 MB, with descriptions); a detail (6.7 KB captured, a 300 KB description is the test case) is far below it. A body above it is
 * `body_too_large`, a failure (class `failed`). BACKLOG: no large real board has been measured; the first live run must.
 */
export const WORKABLE_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/**
 * The most details one run fetches (J128 d, the Workday reasoning applied to this feed). Workday: a run must fit the 15-minute shard, so 300 details at its enforced 2 s gap are about 10
 * minutes. Workable states no gap and no `Crawl-delay`, and the cost model assumes about 1 s a request (`ASSUMED_REQUEST_MS`), so the same arithmetic gives 5 minutes for 300, but two
 * facts argue for fewer: the rate limit of the detail route is UNVERIFIED (secondary sources say Workable answers 429 quickly), and `MIN_USEFUL_SLICE_MS` (3 minutes, `runner/cost`)
 * minus the 20 s margin holds about 160 details, so with 100 a never-fetched board ALWAYS fits the slice the planner may give it and is never cut by the slice end. A typical board has
 * fewer than 100 jobs and converges in one run; a board of 300 jobs converges in 3, 15 minutes apart (`deferredDetailsRetryMs`). A run that owes no more than this is untouched.
 */
export const MAX_DETAILS_PER_RUN = 100;

/** UNMEASURED ASSUMPTION, the cost model's own: one detail request takes about 1 s. It sizes the slice from the time left (`detailSliceSize`) and the polite stop (`noTimeForAnother`). */
export const ASSUMED_DETAIL_REQUEST_MS = 1_000;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/json' } };

/** The list URL of a board and the detail URL of one job. Exported so a later freshness method asks the very URL the adapter asks. */
export const workableBoardUrl = (slug: string): string => `https://${WORKABLE_HOST}/api/v1/widget/accounts/${encodeURIComponent(slug)}`;
export const workableJobUrl = (slug: string, shortcode: string): string => `https://${WORKABLE_HOST}/api/v2/accounts/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(shortcode)}`;

type Ok = Extract<FetchResult, { kind: 'ok' }>;

function assertBoard(board: BoardRef): void {
  if (board.ats !== WORKABLE_SOURCE) throw new TypeError(`the Workable adapter was given a board of ats "${board.ats}"`);
  if (board.host !== WORKABLE_HOST) throw new TypeError(`the Workable adapter was given the host "${board.host}", not ${WORKABLE_HOST}`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Workable adapter was given a board slug that is not 1 to 64 lower-case letters, digits, "_" or "-" (not starting or ending with "_" or "-")');
}

function httpError(response: Response, definitiveNotFound: boolean): FetchResult {
  return { kind: 'http_error', status: response.status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound };
}

const bodyOf = (status: number, body: BodyOutcome): Ok => ({ kind: 'ok', status, body });

export function createWorkableAdapter(deps: GuardDeps): Adapter {
  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const listUrl = workableBoardUrl(board.slug);

    // 1. The list: one request.
    const listResult = await guardedFetch(ctx, board, listUrl, REQUEST_INIT, deps, { maxResponseBytes: WORKABLE_MAX_RESPONSE_BYTES, redirect: 'none' });
    if (listResult.kind !== 'response') return listResult;
    const listResponse = listResult.response;
    const listStatus = listResponse.status;
    if (listStatus < 200 || listStatus > 299) {
      let definitive = false;
      if (listStatus === 404) {
        // The 404 is the board's own only when (a) the answer comes from the list URL we asked for (a redirect is never followed: `redirect: 'none'`), (b) the whole body fits the
        // probe cap (a longer body is not read by halves) and (c) the headers carry the origin evidence of `notFound.ts`. The body is decoded from the raw bytes with `ignoreBOM`,
        // because `Response.text()` would strip a leading BOM and a BOM-prefixed body is not the feed's.
        const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await listResponse.arrayBuffer());
        const bodyText = body.length <= PROBE_BODY_LIMIT && listResult.finalUrl === listUrl ? body : null;
        definitive = isDefinitiveNotFound({ status: listStatus, contentType: listResponse.headers.get('content-type'), bodyText, headers: listResponse.headers });
      }
      return httpError(listResponse, definitive);
    }
    const parsedList = parseList(await listResponse.text());
    if (parsedList.kind !== 'ok') return bodyOf(listStatus, parsedList);
    const { jobs } = parsedList.value;

    // 2. Unchanged or owed: the stored revision (the content stamp of the list) decides, by exact string equality, never a guess.
    const unchanged: UnchangedPosting[] = [];
    const owed: WorkableJob[] = [];
    for (const job of jobs) {
      if (ctx.known?.get(job.shortcode) === job.revision) unchanged.push({ externalId: job.shortcode, revision: job.revision });
      else owed.push(job);
    }

    // 3. The details, one at a time, in list order: at most `MAX_DETAILS_PER_RUN` AND at most what the time left holds (the Workday mechanism). The jobs left are DEFERRED.
    let gapMs = ASSUMED_DETAIL_REQUEST_MS;
    const allowed = detailSliceSize({ timeLeftMs: ctx.timeLeftMs?.(), gapMs, max: MAX_DETAILS_PER_RUN });
    const slice = owed.slice(0, allowed);
    const postings: RawPosting[] = [];
    let outOfTime = false;
    for (const job of slice) {
      if (ctx.signal.aborted) return { kind: 'aborted' };
      // D15c-1: no time left (0 included: the end of a slice, the lease or the budget) is a STOP, never "the deadline will abort it": no new request starts, and what was fetched is returned as deferred.
      if (noTimeForAnother(ctx.timeLeftMs?.(), gapMs)) {
        outOfTime = true;
        break;
      }
      const askedAt = ctx.now().getTime();
      const detailResult = await guardedFetch(ctx, board, workableJobUrl(board.slug, job.shortcode), REQUEST_INIT, deps, { maxResponseBytes: WORKABLE_MAX_RESPONSE_BYTES, redirect: 'none' });
      gapMs = widenedGapMs(gapMs, ctx.now().getTime() - askedAt); // D27d: a Crawl-delay or a slow host (no list walk shows it here) sizes the rest of the loop from the first detail on
      if (detailResult.kind !== 'response') {
        // The request in flight at the end of the time (it timed out, or a retry was refused because the slice is over) is a polite stop too, with what was fetched. The board's own signal is live then.
        if ((detailResult.kind === 'aborted' || detailResult.kind === 'transport_error') && !ctx.signal.aborted && timeIsOver(ctx.timeLeftMs?.())) {
          outOfTime = true;
          break;
        }
        return detailResult;
      }
      const response = detailResult.response;
      const status = response.status;
      if (status >= 200 && status <= 299) {
        const parsed = parseDetail(await response.text(), job.shortcode);
        if (parsed.kind !== 'ok') return bodyOf(status, parsed);
        postings.push(toRawPosting(job, parsed.value, ctx.now()));
        continue;
      }
      // D26a-1: a 3xx is never followed (`redirect: 'none'`), so no request can reach a path or an account the adapter did not ask for: it is `unexpected_status`, like Workday's.
      if (status === 429 || (status === 503 && response.headers.get('retry-after') !== null) || (status >= 300 && status <= 399)) return httpError(response, false);
      break; // any other failure: stop politely, report what we have; the classifier says details_failed
    }
    // A run that stopped for time asked for what it fetched: the rest is deferred, not failed (the classifier answers `details_deferred`, the commit saves it `seen_only`).
    const attempted = outOfTime ? postings.length : slice.length;

    return bodyOf(listStatus, {
      kind: 'parsed',
      postings,
      unchanged,
      pagination: { pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 },
      details: { required: attempted, succeeded: postings.length, deferred: owed.length - attempted },
    });
  }

  return { source: WORKABLE_SOURCE, fetchBoard, isDefinitiveNotFound };
}
