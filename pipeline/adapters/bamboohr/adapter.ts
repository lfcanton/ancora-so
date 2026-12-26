/**
 * The BambooHR adapter (D28b, J145 O3, the J124 conditions): index-then-detail over a company's public careers JSON, for the CURATED tenants of `tenants.json` ONLY (W-AC1). Research §2.1e "BambooHR (S3j-2)":
 * terms Unclear, MEDIUM risk (the founder accepted it in J145). Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check, the robots gate, the permits, the breaker, the retries,
 * the byte cap and the timeout; none of that is repeated here. The guarded fetch keeps NO cookie jar and sends none. What this file adds, and why:
 *
 * 1. OPT-IN (W-AC1). The board's slug must be an entry of `tenants.json`; anything else THROWS (a data error, not a board failure): no discovery, no crawl, no guessing of a slug. Board mapping:
 *    `boards.ats = 'bamboohr'`, `slug = {tenant}`, `host = {tenant}.bamboohr.com`.
 * 2. THE TENANT'S OWN ROBOTS FILE (W-AC2). `guardedFetch` asks the tenant's robots.txt about EACH url it fetches (`/careers/list` and every `/careers/{id}/detail`, so a file that disallows `/careers/` blocks
 *    the whole run): a block is `robots_blocked`, never zero jobs. No separate site-path question is needed: both paths live under `/careers/`.
 * 3. A CHALLENGE IS "NOT CHECKED" (W-AC3). The shared D26d handling, as is (`../workday/challenge.ts`): a `cf-mitigated` answer, a 403 or an HTML page where JSON was asked for stops the fetch at the FIRST such
 *    answer (no retry, nothing solved), parks the host for `challengeHoldMs` (24 h) through the permit store, and returns `challenged`: the classifier answers `failed` / `host_challenged`, the board is never
 *    healthy and never empty.
 * 4. NO REDIRECT IS FOLLOWED (`redirect: 'none'`, as Workday's D26d-2): the list of a tenant that does not exist AND of a tenant whose careers page is switched off answers `302` to `https://www.bamboohr.com`
 *    (research §2.1e: a wrong slug and a switched-off page look the same). That is `http_error` with status 302 (the classifier: `failed` / `unexpected_status`, "unexpected status 302", on the ladder): "feed
 *    off or tenant unknown, NOT CHECKED", never zero jobs, never proof the tenant is gone, never a second request. The breaker and the fleet guard (D27b) handle a run of them.
 * 5. POLITE RATE. One request at a time per host, at least `MIN_REQUEST_GAP_MS` (2 s: above the D3 floor of 1 s; BambooHR states no `Crawl-delay`) between the STARTS of two requests, passed to `guardedFetch` as
 *    `minGapMs` (the permit store keeps it across shards and processes); the larger of this and a robots `Crawl-delay` applies. The host is per company, so no other board shares the gap.
 *
 * Requests: LIST `GET https://{slug}.bamboohr.com/careers/list` (no query, no paging seen); DETAIL `GET https://{slug}.bamboohr.com/careers/{id}/detail` only for postings NOT in `ctx.known` at the same list stamp
 * (`listStamp`, `parse.ts`); a known one at the same stamp travels as presence only (`unchanged`): no request, no content. An EDIT of a description alone cannot be seen (backlog, as 251 b for Workable).
 *
 * FIRST-RUN CONVERGENCE (J128 d, the Workday mechanism, `../workday/slice.ts`, as Workable's): at most `MAX_DETAILS_PER_RUN` details per run AND at most what the time left holds (`detailSliceSize`); a run that owes
 * more is `details.deferred > 0`: the classifier answers `failed` / `details_deferred`, the commit saves what was fetched in `seen_only` mode and the next run finds those postings in `known`.
 *
 * Outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large, robots_blocked, robots_refresh_failed) is returned as is;
 * - a challenge is `challenged` (above); a 2xx that is not 200 is `http_error` at the shared guard (never parsed);
 * - LIST non-2xx (a 3xx and a 404 included): `http_error` with the raw `Retry-After` and `definitiveNotFound: false` ALWAYS (`notFound.ts`: the body of a list answer is never read);
 * - a 200 that is not `application/json` (exact media-type token, `charset` UTF-8 or absent), whose bytes are not valid UTF-8 or whose text is not JSON is `ok` with `malformed`; JSON of the wrong shape (not an object,
 *   no `meta.totalCount`, no `result` array, more than `MAX_POSTINGS`, an item without an id or a name, a repeated id, a detail without `result.jobOpening`, a status or a description) is `ok` with `schema_changed`;
 * - a list whose `meta.totalCount` is not the number of its unique ids is a PARTIAL run: `pagination.complete = false` and nothing else (the classifier says `pagination_incomplete`), never healthy, nothing stored;
 * - DETAIL: a 429, a 503 with a `Retry-After` and a 3xx are returned at once as `http_error` (the host is parked for the first two; a redirect is `unexpected_status`); a 404 that is the vendor's own "no such id" answer
 *   (`isDefinitiveJobNotFound`: the exact URL asked for, `application/json`, a complete body whose `type` is `not_found`) means that posting was removed between list and detail: it is NOT BUILT this run, counted
 *   in `skippedByAdapter`, and the loop goes on (not a board failure); ANY OTHER non-2xx (a 404 of another shape, a 410, a 500 ...) stops the loop and returns what was built with `details.succeeded <
 *   details.required`, which the classifier answers `failed` (`details_failed`) and which commits nothing but the fetch row (AC-F3). A detail whose `jobOpeningStatus` is not `Open` is NOT BUILT either (principle 1),
 *   and counted in `skippedByAdapter`.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the board's `ats`, a slug that could change the host or is one of the vendor's own labels, a host that is not
 * `{slug}.bamboohr.com`, and a slug that is not in `tenants.json`.
 */
import { DEFAULT_POLICY } from '../../core/policy.ts';
import type { Adapter, BoardRef, BodyOutcome, FetchContext, FetchResult, UnchangedPosting } from '../../core/adapter.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { challengeSign } from '../workday/challenge.ts';
import { isJsonContentType } from '../workday/contentType.ts';
import { detailSliceSize, noTimeForAnother, timeIsOver, widenedGapMs } from '../workday/slice.ts';
import { isDefinitiveJobNotFound, isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseDetail, parseList, type BambooHrListItem, type ParseResult } from './parse.ts';
import { isOpen, toRawPosting } from './posting.ts';
import { BAMBOOHR_SOURCE, bamboohrHost, findTenant, SLUG_PATTERN } from './tenants.ts';

/**
 * The least time between the starts of two requests to a tenant host: 2 s (research §2.1e: "at least 2 s between requests"; the D3 floor is 1 s and BambooHR states no `Crawl-delay`). Passed to `guardedFetch` as
 * `minGapMs`, which asks the permit store for the gap on every attempt; a robots `Crawl-delay` above it wins, one below it does not lower it.
 */
export const MIN_REQUEST_GAP_MS = 2_000;

/**
 * The most details one run fetches (J128 d, the Workday reasoning at this feed's pace). At the enforced 2 s gap 75 details are 150 s; the planner's minimum slice (`MIN_USEFUL_SLICE_MS`, 3 minutes) minus the 20 s
 * polite-stop margin holds floor(160 s / 2 s) = 80 of them, and the robots.txt read and the list take two requests before the first detail, so with 75 a never-fetched board ALWAYS fits the slice the planner may
 * give it and is never cut by the slice end (a test pins the inequality). A typical board has fewer than 75 postings and converges in one run; a board of 300 converges in 4 runs, 15 minutes apart
 * (`deferredDetailsRetryMs`). A run that owes no more than this is untouched (list order, nothing deferred).
 */
export const MAX_DETAILS_PER_RUN = 75;

/**
 * The body cap for every BambooHR request (list and detail): 2 MiB, 0.4 times the etiquette default (5 MiB). How it was chosen: the captured list is 714 bytes for 2 items (about 0.4 KB an item, no description), so
 * the most postings the adapter reads (`MAX_POSTINGS`, 1,000) are about 0.4 MB, five times under the cap; a captured detail is 20,500 and 25,480 bytes (a description of about 6 kB and the application form of
 * about 13 kB, which is read and dropped), so the cap holds 80 times a captured detail (a 300 KB description is the test case). A body above it is `body_too_large`, a failure (class `failed`), never a truncated
 * read. BACKLOG: no large real board and no tenant with a long application form was measured; the first live run must.
 */
export const BAMBOOHR_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const REQUEST_INIT: RequestInit = { method: 'GET', headers: { accept: 'application/json' } };

/** The list URL of a board and the detail URL of one posting. Exported so a freshness method asks the very URL the adapter asks. The slug is a DNS label (`SLUG_PATTERN`, checked before any URL is built); the id goes through `encodeURIComponent`. */
export const bamboohrListUrl = (slug: string): string => `https://${bamboohrHost(slug)}/careers/list`;
export const bamboohrDetailUrl = (slug: string, id: string): string => `https://${bamboohrHost(slug)}/careers/${encodeURIComponent(id)}/detail`;

type Ok = Extract<FetchResult, { kind: 'ok' }>;

function assertBoard(board: BoardRef): void {
  if (board.ats !== BAMBOOHR_SOURCE) throw new TypeError(`the BambooHR adapter was given a board of ats "${board.ats}"`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the BambooHR adapter was given a board slug that is not a lower-case DNS label (1 to 63 letters, digits or "-", not starting or ending with "-") or is one of the vendor\'s own labels');
  if (board.host !== bamboohrHost(board.slug)) throw new TypeError(`the BambooHR adapter was given the host "${board.host}", not ${bamboohrHost(board.slug)}`);
  if (findTenant(board.slug) === undefined) {
    throw new TypeError('the BambooHR adapter was given a tenant that is not in tenants.json: a tenant is verified by hand and added to the file, never by code');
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

/** What one request came to: the body of a 200 JSON answer, a result that ends the fetch, a posting that is gone, or a failed detail the caller may stop politely on. */
type Sent =
  | { readonly kind: 'text'; readonly status: number; readonly text: string }
  | { readonly kind: 'end'; readonly result: FetchResult }
  | { readonly kind: 'gone'; readonly status: number }
  | { readonly kind: 'soft'; readonly status: number };

export function createBambooHrAdapter(deps: GuardDeps): Adapter {
  const holdMs = (deps.fetchPolicy ?? DEFAULT_POLICY).challengeHoldMs;

  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const listUrl = bamboohrListUrl(board.slug);

    /** A challenge: park the host for the hold NOW and report it. The classifier asks the runner to park it again. */
    async function challenged(status: number, message: string): Promise<FetchResult> {
      await ctx.permits.park(board.host, new Date(ctx.now().getTime() + holdMs)).catch(() => undefined);
      return { kind: 'challenged', status, message };
    }

    async function send(url: string, role: 'list' | 'detail'): Promise<Sent> {
      // `redirect: 'none'` (as Workday's D26d-2): a 3xx is never followed, so no request can reach a host or a path outside the curated tenant file.
      const guarded = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { minGapMs: MIN_REQUEST_GAP_MS, maxResponseBytes: BAMBOOHR_MAX_RESPONSE_BYTES, redirect: 'none' });
      if (guarded.kind !== 'response') return { kind: 'end', result: guarded };
      const { response } = guarded;
      const { status } = response;
      const header = (name: string) => response.headers.get(name);

      if (status === 200) {
        // The bytes are decoded STRICTLY: invalid UTF-8 is a damaged body (`malformed`), never text with replacement characters in a title. A leading BOM is consumed by the decoder (it is not part of the JSON).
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
      if (role === 'list') return { kind: 'end', result: { kind: 'http_error', status, retryAfterRaw, definitiveNotFound: false } }; // never definitive (`notFound.ts`); the body is not read
      if (status === 429 || (status === 503 && retryAfterRaw !== null) || (status >= 300 && status <= 399)) {
        return { kind: 'end', result: { kind: 'http_error', status, retryAfterRaw, definitiveNotFound: false } }; // a redirect is `unexpected_status`, never followed
      }
      if (status === 404) {
        // The vendor's own "no such id" answer, and only that: the URL we asked for (no redirect was followed), a body that is complete (at most `PROBE_BODY_LIMIT` characters, decoded from the raw bytes with `ignoreBOM`
        // because `Response.text()` would strip a leading BOM and a BOM-prefixed body is not the feed's), and its media type and `type` (`notFound.ts`).
        const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
        const bodyText = body.length <= PROBE_BODY_LIMIT && guarded.finalUrl === url ? body : null;
        if (isDefinitiveJobNotFound({ status, contentType: header('content-type'), bodyText, headers: response.headers })) return { kind: 'gone', status };
      }
      return { kind: 'soft', status };
    }

    // 1. The list: one request.
    const sentList = await send(listUrl, 'list');
    if (sentList.kind === 'end') return sentList.result;
    if (sentList.kind !== 'text') return { kind: 'http_error', status: sentList.status, retryAfterRaw: null, definitiveNotFound: false }; // not reached: a list never answers `gone` or `soft`
    const listStatus = sentList.status;
    const parsedList = parseList(sentList.text);
    if (parsedList.kind !== 'ok') return fromProblem(listStatus, parsedList);
    const { items, total } = parsedList.value;
    if (total !== items.length) {
      // `meta.totalCount` is not the number of the list's unique ids: the list is not whole (or not what we think). A PARTIAL run: nothing is returned (the classifier fails it before it reads a posting) and it can never close or hide one.
      return {
        kind: 'ok',
        status: listStatus,
        body: { kind: 'parsed', postings: [], unchanged: [], pagination: { pagesFetched: 1, totalReported: total, complete: false, skippedByAdapter: 0 }, details: { required: 0, succeeded: 0 } },
      };
    }

    // 2. Unchanged or owed: the stored list stamp decides (exact string equality), never a guess.
    const unchanged: UnchangedPosting[] = [];
    const owed: BambooHrListItem[] = [];
    for (const item of items) {
      if (ctx.known?.get(item.id) === item.revision) unchanged.push({ externalId: item.id, revision: item.revision });
      else owed.push(item);
    }

    // 3. The details, one at a time, in list order: at most `MAX_DETAILS_PER_RUN` AND at most what the time left holds (the Workday mechanism). The postings left are DEFERRED.
    let gapMs = MIN_REQUEST_GAP_MS;
    const allowed = detailSliceSize({ timeLeftMs: ctx.timeLeftMs?.(), gapMs, max: MAX_DETAILS_PER_RUN });
    const slice = owed.slice(0, allowed);
    const postings: RawPosting[] = [];
    let skipped = 0; // details that answered fine and were NOT built: a posting that is not open, a posting that is gone
    let outOfTime = false;
    for (const item of slice) {
      if (ctx.signal.aborted) return { kind: 'aborted' };
      // D15c-1: no time left (0 included: the end of a slice, the lease or the budget) is a STOP, never "the deadline will abort it": no new request starts, and what was fetched is returned as deferred.
      if (noTimeForAnother(ctx.timeLeftMs?.(), gapMs)) {
        outOfTime = true;
        break;
      }
      const askedAt = ctx.now().getTime();
      const sent = await send(bamboohrDetailUrl(board.slug, item.id), 'detail');
      gapMs = widenedGapMs(gapMs, ctx.now().getTime() - askedAt); // D27d: what a detail really costs (a Crawl-delay the list did not show, a slow host) sizes the rest of the loop
      if (sent.kind === 'end') {
        // The request in flight at the end of the time (it timed out, or a retry was refused because the slice is over) is a polite stop too, with what was fetched. The board's own signal is live then.
        if ((sent.result.kind === 'aborted' || sent.result.kind === 'transport_error') && !ctx.signal.aborted && timeIsOver(ctx.timeLeftMs?.())) {
          outOfTime = true;
          break;
        }
        return sent.result;
      }
      if (sent.kind === 'gone') {
        skipped += 1; // removed between list and detail: not built, not a board failure
        continue;
      }
      if (sent.kind === 'soft') break; // any other failure: stop politely, report what we have; the classifier says details_failed
      const parsed = parseDetail(sent.text);
      if (parsed.kind !== 'ok') return fromProblem(sent.status, parsed);
      if (!isOpen(parsed.value.status)) {
        skipped += 1; // principle 1: a posting that is not open is never shown (UNVERIFIED: no closed posting was captured)
        continue;
      }
      postings.push(toRawPosting(board.slug, item, parsed.value, ctx.now()));
    }
    // A run that stopped for time asked for what it fetched: the rest is deferred, not failed (the classifier answers `details_deferred`, the commit saves it `seen_only`).
    const fetched = postings.length + skipped;
    const attempted = outOfTime ? fetched : slice.length;

    return {
      kind: 'ok',
      status: listStatus,
      body: {
        kind: 'parsed',
        postings,
        unchanged,
        pagination: { pagesFetched: 1, totalReported: total, complete: true, skippedByAdapter: skipped },
        details: { required: attempted, succeeded: fetched, deferred: owed.length - attempted },
      },
    };
  }

  return { source: BAMBOOHR_SOURCE, fetchBoard, isDefinitiveNotFound };
}
