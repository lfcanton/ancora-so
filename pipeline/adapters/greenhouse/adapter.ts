/**
 * The Greenhouse adapter (D7b): index-then-detail (architecture §4.4, contracts C2 amendments ae
 * to ag, backlog 185). Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns
 * the host check, the robots gate, the permits, the breaker, the retries, the byte cap and the
 * timeout; none of that is repeated here.
 *
 * ONE request fetches the index (`GET boards-api.greenhouse.io/v1/boards/{slug}/jobs`, never
 * `?content=true`: that is 1.77 MB for a 152-job board and would fail a big one at the 5 MiB cap).
 * Then, for each listed job whose `updated_at` differs from the stored revision (`ctx.known`), ONE
 * more request fetches its detail, one at a time, in index order (concurrency is a later
 * optimisation, backlog). A job at the stored revision is reported as presence only (`unchanged`):
 * no request, no content, nothing a reader could mistake for a description.
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - INDEX, a terminal `guardedFetch` result (aborted, host_unavailable, transport_error,
 *   body_too_large, robots_blocked, robots_refresh_failed) is returned as is; a non-2xx response is
 *   `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a 404 answered by the
 *   index URL itself, with a complete body of at most `PROBE_BODY_LIMIT` characters that is the API's JSON); a 2xx that is not JSON is `ok`
 *   with `malformed`, JSON of the wrong shape is `ok` with `schema_changed`.
 * - DETAIL, a terminal result is returned as the whole result; a 429, or a 503 with a `Retry-After`
 *   header, is returned at once as `http_error` (the board waits, C2); a 2xx that is not JSON or
 *   has the wrong shape is `malformed` or `schema_changed`; ANY OTHER non-2xx (a 404 included: the
 *   job vanished between index and detail, which is never a board-level not-found) stops the loop
 *   and returns the postings built so far with `details.succeeded < details.required`, which the
 *   classifier answers `failed` (`details_failed`) and which commits nothing but the fetch row.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the
 * board's `ats`, its `host` and a slug that could change the URL path.
 */
import type { Adapter, BoardRef, BodyOutcome, FetchContext, FetchResult, UnchangedPosting } from '../../core/adapter.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseDetail, parseIndex, type GreenhouseJob } from './parse.ts';
import { GREENHOUSE_SOURCE, toRawPosting } from './posting.ts';

export const GREENHOUSE_HOST = 'boards-api.greenhouse.io';
/** What a board slug may look like (the path segment is also `encodeURIComponent`-ed). */
export const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/json' } };

/** The Job Board API URL of a board (`.../jobs` is its index) and of one job's detail. Exported so the freshness sample (row D22) asks the very URL the adapter asks. */
export const greenhouseBoardBase = (slug: string): string => `https://${GREENHOUSE_HOST}/v1/boards/${encodeURIComponent(slug)}`;
export const greenhouseJobUrl = (slug: string, jobId: string): string => `${greenhouseBoardBase(slug)}/jobs/${encodeURIComponent(jobId)}`;

/**
 * D15b (backlog 244e): the time kept clear of the deadline before another detail is asked for: one request budget (the guard's 20 s timeout). A first poll of a very large board
 * (hundreds of details, one at a time) that would run past the lease or the shard budget stops POLITELY here and defers the rest to the next run (`details.deferred`: the commit saves
 * what was fetched in `seen_only` mode and the next run finds those jobs in `known`), instead of being aborted with nothing saved and repeating the same requests for ever.
 */
export const DETAIL_TIME_MARGIN_MS = 20_000;

type Ok = Extract<FetchResult, { kind: 'ok' }>;

function assertBoard(board: BoardRef): void {
  if (board.ats !== GREENHOUSE_SOURCE) throw new TypeError(`the Greenhouse adapter was given a board of ats "${board.ats}"`);
  if (board.host !== GREENHOUSE_HOST) throw new TypeError(`the Greenhouse adapter was given the host "${board.host}", not ${GREENHOUSE_HOST}`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Greenhouse adapter was given a board slug that is not 1 to 100 letters, digits, "_" or "-"');
}

function httpError(response: Response, definitiveNotFound: boolean): FetchResult {
  return { kind: 'http_error', status: response.status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound };
}

const bodyOf = (status: number, body: BodyOutcome): Ok => ({ kind: 'ok', status, body });

export function createGreenhouseAdapter(deps: GuardDeps): Adapter {
  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const indexUrl = `${greenhouseBoardBase(board.slug)}/jobs`;

    // 1. The index: one request.
    const indexResult = await guardedFetch(ctx, board, indexUrl, REQUEST_INIT, deps);
    if (indexResult.kind !== 'response') return indexResult;
    const indexResponse = indexResult.response;
    const indexStatus = indexResponse.status;
    if (indexStatus < 200 || indexStatus > 299) {
      let definitive = false;
      if (indexStatus === 404 || indexStatus === 410) {
        // D7b-1: the 404 is the board's own only when (a) the answer comes from the index URL we asked for (a same-host
        // redirect to another path, a job detail for one, never counts) and (b) the whole body fits the probe cap and is
        // the JSON: a longer body is not read by halves.
        const body = await indexResponse.text();
        const wholeBody = body.length <= PROBE_BODY_LIMIT;
        const bodyText = wholeBody && indexResult.finalUrl === indexUrl ? body : null;
        definitive = isDefinitiveNotFound({ status: indexStatus, contentType: indexResponse.headers.get('content-type'), bodyText });
      }
      return httpError(indexResponse, definitive);
    }
    const parsedIndex = parseIndex(await indexResponse.text());
    if (parsedIndex.kind !== 'ok') return bodyOf(indexStatus, parsedIndex);
    const { jobs, total } = parsedIndex.value;

    // 2. Unchanged or owed: the stored revision decides (exact string equality), never a guess.
    const unchanged: UnchangedPosting[] = [];
    const owed: GreenhouseJob[] = [];
    for (const job of jobs) {
      if (ctx.known?.get(String(job.id)) === job.updatedAt) unchanged.push({ externalId: String(job.id), revision: job.updatedAt });
      else owed.push(job);
    }

    // 3. The details, one at a time, in index order.
    const postings: RawPosting[] = [];
    let outOfTime = false;
    for (const job of owed) {
      if (ctx.signal.aborted) return { kind: 'aborted' };
      // D15c-1: no time left (0 included: the end of a slice, the lease or the budget) is a STOP, never "the deadline will abort it": no new request starts, and what was fetched is returned as deferred.
      const left = ctx.timeLeftMs?.();
      if (left !== undefined && left < DETAIL_TIME_MARGIN_MS) {
        outOfTime = true;
        break;
      }
      const detailResult = await guardedFetch(ctx, board, greenhouseJobUrl(board.slug, String(job.id)), REQUEST_INIT, deps);
      if (detailResult.kind !== 'response') {
        // The request in flight at the end of the time (it timed out, or a retry was refused because the slice is over) is a polite stop too, with what was fetched. The board's own signal is live then.
        if ((detailResult.kind === 'aborted' || detailResult.kind === 'transport_error') && !ctx.signal.aborted && ctx.timeLeftMs !== undefined && ctx.timeLeftMs() <= 0) {
          outOfTime = true;
          break;
        }
        return detailResult;
      }
      const response = detailResult.response;
      const status = response.status;
      if (status >= 200 && status <= 299) {
        const parsed = parseDetail(await response.text());
        if (parsed.kind !== 'ok') return bodyOf(indexStatus, parsed);
        if (parsed.value.id !== job.id) {
          return bodyOf(indexStatus, { kind: 'schema_changed', message: `the detail of job ${job.id} answered another job id` });
        }
        postings.push(toRawPosting(parsed.value, ctx.now()));
        continue;
      }
      if (status === 429 || (status === 503 && response.headers.get('retry-after') !== null)) return httpError(response, false);
      break; // any other failure: stop politely, report what we have; the classifier says details_failed
    }

    return bodyOf(indexStatus, {
      kind: 'parsed',
      postings,
      unchanged,
      pagination: { pagesFetched: 1, totalReported: total, complete: true, skippedByAdapter: 0 },
      details: outOfTime ? { required: postings.length, succeeded: postings.length, deferred: owed.length - postings.length } : { required: owed.length, succeeded: postings.length },
    });
  }

  return { source: GREENHOUSE_SOURCE, fetchBoard, isDefinitiveNotFound };
}
