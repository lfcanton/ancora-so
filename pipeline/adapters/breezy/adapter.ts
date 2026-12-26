/**
 * The Breezy HR adapter (D28c, J145 O3, the J124 conditions): ONE request per poll over a company's public careers JSON, for the CURATED tenants of `tenants.json` ONLY
 * (W-AC1). Research §2.1e "Breezy (S3j-3)": terms Unclear, MEDIUM risk (the founder accepted it in J145 O3). Every request goes through `guardedFetch`
 * (`pipeline/etiquette`), which owns the host check, the robots gate, the permits, the breaker, the retries, the byte cap, the timeout and `Crawl-delay`; none of that
 * is repeated here. The guarded fetch keeps NO cookie jar and sends none. What this file adds, and why:
 *
 * 1. OPT-IN (W-AC1). The board's slug must be an entry of `tenants.json`; anything else THROWS (a data error, not a board failure): no discovery, no crawl, no guessing
 *    of a slug. Board mapping: `boards.ats = 'breezy'`, `slug = {tenant}`, `host = {tenant}.breezy.hr`.
 * 2. THE TENANT'S OWN ROBOTS FILE (W-AC2). `guardedFetch` asks the tenant's robots.txt about the one URL it fetches (`/json`): a file that disallows `/json` (or
 *    everything) yields `robots_blocked`, never zero jobs. No separate robots check is needed.
 * 3. A CHALLENGE IS "NOT CHECKED" (W-AC3). The shared D26d handling, as is (`../workday/challenge.ts`): a `cf-mitigated` answer, a 403 or an HTML page where JSON was
 *    asked for stops the fetch at the FIRST such answer (no retry, nothing solved), parks the host for `challengeHoldMs` (24 h) through the permit store, and returns
 *    `challenged`: the classifier answers `failed` / `host_challenged`, the board is never healthy and never empty.
 * 4. NO REDIRECT IS FOLLOWED (`redirect: 'none'`): a 3xx is handed back as `http_error` with `definitiveNotFound: false` (the classifier: `failed` /
 *    `unexpected_status`, one request only), never a second path, never a second host, never zero jobs and never proof the tenant is gone.
 * 5. POLITE RATE. At least `MIN_REQUEST_GAP_MS` (2 s: above the D3 floor of 1 s; Breezy states no `Crawl-delay`) between the STARTS of two requests to the host, passed to
 *    `guardedFetch` as `minGapMs` (the permit store keeps it across shards and processes); the larger of this and a robots `Crawl-delay` applies. The host is per
 *    company, so no other board shares the gap.
 *
 * Request: `GET https://{slug}.breezy.hr/json` (no query, no locale, no filter; the slug goes through `encodeURIComponent`). The body is a bare JSON array of postings
 * with NO description, so every poll is a full list and there is no detail step.
 *
 * Outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large, robots_blocked, robots_refresh_failed) is returned as is;
 * - a challenge is `challenged` (above); a 2xx that is not 200 is `http_error` at the shared guard (never parsed);
 * - a non-200 that is not a challenge: `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a 404 answered by the requested URL itself,
 *   with `text/html`, `server: envoy` and a complete body of at most `PROBE_BODY_LIMIT` BYTES carrying Breezy's own title once in its one `<title>`;
 *   `notFound.ts`). 403, 410, 429, 5xx, a 3xx and a missing mark are false;
 * - a 200 that is not `application/json` (exact media-type token, `charset` UTF-8 or absent), whose bytes are not valid UTF-8 or whose text is not JSON is `ok` with
 *   `malformed`; JSON of the wrong shape (not an array, more than `MAX_POSTINGS` postings, a posting without an id, a name or an own-host `/p/` url, a repeated id, a
 *   wrong field type) is `ok` with `schema_changed`;
 * - otherwise `ok` with every posting built, `unchanged: []` and `details: { required: 0, succeeded: 0 }`. An empty array is a valid empty board: the classifier judges
 *   it (the suspect rule).
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the board's `ats`, a slug that could change the host or is one of the
 * vendor's own labels, a host that is not `{slug}.breezy.hr`, and a slug that is not in `tenants.json`.
 */
import { DEFAULT_POLICY } from '../../core/policy.ts';
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isContentTypeOf } from '../personio/contentType.ts';
import { challengeSign } from '../workday/challenge.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseFeed, type BreezyFeed, type ParseResult } from './parse.ts';
import { toRawPosting } from './posting.ts';
import { BREEZY_DOMAIN, BREEZY_SOURCE, breezyHost, findTenant, SLUG_PATTERN } from './tenants.ts';

export { BREEZY_SOURCE } from './tenants.ts';

/**
 * The least time between the starts of two requests to a tenant host: 2 s (research §2.1e / the J124 conditions: "at least 2 s between requests"; the D3 floor is
 * 1 s and Breezy states no `Crawl-delay`). Passed to `guardedFetch` as `minGapMs`, which asks the permit store for the gap on every attempt; a robots `Crawl-delay`
 * above it wins, one below it does not lower it.
 */
export const MIN_REQUEST_GAP_MS = 2_000;

/**
 * The body cap for the Breezy request: 2 MiB, 0.4 times the etiquette default (5 MiB). How it was chosen: the captured 17-posting list is 17,705 bytes, about 1.04 KB
 * a posting (no description), so the most postings the adapter reads (`MAX_POSTINGS`, 1,000) are about 1.04 MB: 2 MiB leaves almost twice the room at the cap count.
 * A body above it is `body_too_large`, a failure (class `failed`), never a truncated read. BACKLOG: no large real board was measured; the first live run must.
 */
export const BREEZY_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** The media type the feed may answer with: the captured one. Exact token, `charset` (when there is one) UTF-8 (`personio/contentType.ts`, reused). */
export const FEED_MEDIA_TYPES: readonly string[] = ['application/json'];

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/json' } };

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/** The text of `bytes` when they are valid UTF-8 (a leading BOM consumed), else null. */
function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return null;
  }
}

/** The feed URL of a board. Exported so a freshness method or a test asks the very URL the adapter asks. The slug goes through `encodeURIComponent` (the slug pattern already forbids anything it would change). */
export const breezyFeedUrl = (slug: string): string => `https://${encodeURIComponent(slug)}.${BREEZY_DOMAIN}/json`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== BREEZY_SOURCE) throw new TypeError(`the Breezy adapter was given a board of ats "${board.ats}"`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Breezy adapter was given a board slug that is not a lower-case DNS label (1 to 63 letters, digits or "-", not starting or ending with "-") or is one of the vendor\'s own labels');
  if (board.host !== breezyHost(board.slug)) throw new TypeError(`the Breezy adapter was given the host "${board.host}", not ${breezyHost(board.slug)}`);
  if (findTenant(board.slug) === undefined) {
    throw new TypeError('the Breezy adapter was given a tenant that is not in tenants.json: a tenant is verified by hand and added to the file, never by code');
  }
}

export function createBreezyAdapter(deps: GuardDeps): Adapter {
  const holdMs = (deps.fetchPolicy ?? DEFAULT_POLICY).challengeHoldMs;

  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const url = breezyFeedUrl(board.slug);

    const result = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { minGapMs: MIN_REQUEST_GAP_MS, maxResponseBytes: BREEZY_MAX_RESPONSE_BYTES, redirect: 'none' });
    if (result.kind !== 'response') return result;
    const { response, finalUrl } = result;
    const status = response.status;
    const header = (name: string) => response.headers.get(name);

    /** A challenge: park the host for the hold NOW and report it. The classifier asks the runner to park it again. */
    async function challenged(code: number, message: string): Promise<FetchResult> {
      await ctx.permits.park(board.host, new Date(ctx.now().getTime() + holdMs)).catch(() => undefined);
      return { kind: 'challenged', status: code, message };
    }

    if (status === 200) {
      // The bytes are decoded STRICTLY: invalid UTF-8 is a damaged body (`malformed`), never text with replacement characters in a title. A leading BOM is consumed by the decoder (it is not part of the JSON).
      const text = decodeUtf8(new Uint8Array(await response.arrayBuffer()));
      const sign = challengeSign({ status, header, bodyText: text });
      if (sign !== null) return challenged(status, sign);
      if (!isContentTypeOf(header('content-type'), FEED_MEDIA_TYPES)) {
        return { kind: 'ok', status, body: { kind: 'malformed', message: 'the answer is not application/json' } };
      }
      if (text === null) return { kind: 'ok', status, body: { kind: 'malformed', message: 'the body is not valid UTF-8' } };
      const parsed: ParseResult<BreezyFeed> = parseFeed(text, board.host);
      if (parsed.kind !== 'ok') return { kind: 'ok', status, body: parsed };

      const observedAt = ctx.now();
      return {
        kind: 'ok',
        status,
        body: {
          kind: 'parsed',
          postings: parsed.value.postings.map((posting) => toRawPosting(posting, observedAt)),
          unchanged: [],
          pagination: { pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 },
          details: { required: 0, succeeded: 0 },
        },
      };
    }

    const sign = challengeSign({ status, header, bodyText: null });
    if (sign !== null) return challenged(status, sign);
    const retryAfterRaw = header('retry-after');
    let definitive = false;
    if (status === 404) {
      // The 404 is the board's own only when (a) the answer comes from the URL we asked for (a redirect is never followed), (b) the whole body fits the probe cap in BYTES
      // (a longer body is not read by halves) and (c) it carries the evidence of `notFound.ts`. The body is decoded from the raw bytes with `ignoreBOM`, so the text handed over is exactly the bytes' text.
      const bytes = new Uint8Array(await response.arrayBuffer());
      const bodyText = bytes.byteLength <= PROBE_BODY_LIMIT && finalUrl === url ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) : null;
      definitive = isDefinitiveNotFound({ status, contentType: header('content-type'), bodyText, headers: response.headers });
    }
    return { kind: 'http_error', status, retryAfterRaw, definitiveNotFound: definitive };
  }

  return { source: BREEZY_SOURCE, fetchBoard, isDefinitiveNotFound };
}
