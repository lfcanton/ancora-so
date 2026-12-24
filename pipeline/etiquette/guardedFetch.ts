/**
 * `guardedFetch`: THE one call an adapter makes for a request (architecture §4.7 "Etiquette",
 * contracts C2 amendments e and f). For every URL it fetches, in this order:
 *
 *   host check (a programmer error throws) -> abort check -> robots gate -> per attempt: abort
 *   check -> breaker peek (read-only) -> permit acquire (and gap) -> breaker check AT DISPATCH
 *   (it takes the half-open probe; an open breaker releases the permit and answers
 *   `host_unavailable`) -> `fetch` (manual redirects, User-Agent, a signal that is `ctx.signal`
 *   OR the 20 s timeout) -> capped body read -> permit release (finally) -> breaker record ->
 *   retry rules. A same-host `https` redirect is a new URL: the whole sequence
 *   again.
 *
 * It returns `{ kind: 'response' }` for any final HTTP status except a 2xx other than 200 (the adapter keeps
 * its own `http_error` mapping, and its own 404 predicate; a 206, 203, 204... comes back as an `http_error`
 * result, never as a body: see D8a-3 below), or a terminal `FetchResult`: `aborted`,
 * `host_unavailable` (parked or breaker open), `transport_error` (network or timeout),
 * `body_too_large`, `robots_blocked` and `robots_refresh_failed`. It never throws an
 * `AbortError`: an abort at any point (robots wait, permit wait, request and body read, retry
 * sleep) is `aborted`, and a request that timed out on its own timer, or that `fetch` itself
 * reports as a `TimeoutError`, is a `timeout`, told apart by `ctx.signal.aborted`.
 *
 * THE HOST IS CHECKED (backlog 170). Permits, breaker, parks and robots all key on `board.host`:
 * a URL on another host would escape every one of them, so `new URL(url).hostname !== board.host`
 * throws `HostMismatchError` (a bug in the caller, not a condition). Redirects are NEVER
 * followed by `fetch` itself (`redirect: 'manual'`): `guardedFetch` follows at most
 * `policy.maxRedirects` (3) hops, and only to an `https` URL on the same host and port, each hop
 * a full request (robots, breaker, permit). Any other 3xx, a cross-host one included, is handed
 * back as the final response (the adapter maps it to `http_error`; the classifier: `unexpected_status`).
 *
 * THE BODY IS READ INSIDE THE PERMIT AND THE TIMEOUT, AND IT IS CAPPED (backlog 169). It is read
 * as a stream and cut at `maxResponseBytes` (default `policy.maxResponseBytes`, 5 MiB): a longer
 * body is `body_too_large`, never buffered whole (`oversize: 'truncate'` hands back the first
 * bytes instead, flagged `truncated`: what the robots.txt request wants). The returned `Response`
 * is a buffered copy (status, headers and bytes; `finalUrl` is the URL of the last request), so a
 * slow body cannot hold more than 4 connections to a host and cannot outlive the 20 s timeout.
 *
 * `Crawl-delay` IS HONOURED (J103 O2, row D7c). When the robots gate answers `allowed` with a
 * `crawlDelaySeconds`, every attempt of that URL (a retry and a redirect hop each count, each is a
 * request) asks the permit store for a gap of `min(delay, policy.crawlDelayMaxSeconds)` seconds:
 * no request STARTS to the host sooner than that after the last one, across shards and processes.
 * A delay of 0, a negative or a non-finite one sets no gap. Seconds become whole milliseconds
 * rounded UP (`1.0004` is 1001 ms; `crawlGapMs`). The robots.txt request itself (`skipRobots`)
 * IGNORES a live gap and sets none (D7c-2: one request per host per 24 h, it must never starve
 * behind feed requests); it still takes a permit and still respects a park and the permit limit.
 * An open breaker, seen by the early `peek`, takes no permit and no gap; one that opens while
 * the attempt waits is decided at dispatch (D7c-3): the permit comes back, the gap stays (bounded
 * by the cap).
 *
 * Retries (within one request): at most `policy.maxRetries` (2), after 1 s then 3 s plus injected
 * jitter, ONLY for a transport error, a timeout, a 502, a 504 and a 503 without a valid
 * `Retry-After`. Never a 429, never a 503 with `Retry-After`, never another 4xx or 5xx, never an
 * oversize body, never after an abort, never a response carrying `cf-mitigated` (a bot challenge, D26d). Each retry takes a fresh permit and consults the breaker
 * again; a breaker that opened meanwhile ends the request as `host_unavailable`.
 *
 * A final 429, or a 503 with a valid `Retry-After`, parks the HOST for the header window (same
 * `parseRetryAfter`, floored at `minRateLimitWaitMs`, never capped, also when it exceeds
 * `parkAfterMs`) and still hands the response back: the adapter returns `http_error` with
 * `retryAfterRaw`. A 429 with no usable header parks the host for the floor only; the
 * classifier's own `parkHost` (the ladder step) extends it later (a park only ever extends).
 */
import type { AcquireOptions, BoardRef, FetchContext, FetchResult, PermitHandle } from '../core/adapter.ts';
import { DEFAULT_POLICY, type FetchPolicy } from '../core/policy.ts';
import { parseRetryAfter } from '../core/retryAfter.ts';
import type { BreakerCheck, BreakerRecord, HostBreaker } from './breaker.ts';
import { HostMismatchError, HostParkedError, isAbortError, SliceEndedError } from './errors.ts';
import type { Sleep } from './limiter.ts';
import { crawlCapMs, crawlGapMs, jittered, USER_AGENT, type EtiquettePolicy } from './policy.ts';

export interface GuardDeps {
  readonly breaker: HostBreaker;
  readonly policy: EtiquettePolicy;
  readonly sleep: Sleep;
  /** A signal that aborts after `ms` (`AbortSignal.timeout` in production, a controllable one in a test). */
  readonly timeoutSignal: (ms: number) => AbortSignal;
  /** A draw in [0, 1] for the retry jitter; default 0. */
  readonly jitter?: () => number;
  /** Only `minRateLimitWaitMs` and `maxDelayMs` are read (the 429 floor and the Date clamp). */
  readonly fetchPolicy?: FetchPolicy;
}

/** What differs for one call; every field is optional and the defaults are an adapter's. */
export interface GuardOptions {
  /** Skip the robots gate for this call. Only the robots.txt request itself sets it (no recursion). */
  readonly skipRobots?: boolean;
  /** The body byte cap; default `policy.maxResponseBytes`. */
  readonly maxResponseBytes?: number;
  /** A body above the cap is `body_too_large` (default) or is cut there and handed back flagged `truncated`. */
  readonly oversize?: 'fail' | 'truncate';
  /**
   * The adapter's OWN minimum spacing between the starts of two requests to the host, in milliseconds (row D26d: Workday asks
   * for 2 s, above the D3 floor, and states no `Crawl-delay`). It is the permit store's gap, exactly like a robots `Crawl-delay`:
   * a request STARTS no sooner than this after the last one, across shards and processes. When the host's robots.txt also states a
   * `Crawl-delay` the LARGER of the two applies. It is bounded by the same cap as any gap (`crawlDelayMaxSeconds`, 30 s by default;
   * the permit store refuses a larger gap), and a policy with that cap at 0 turns every gap off. Absent, not finite or not
   * positive: no gap of its own. Ignored for the robots.txt request itself (`skipRobots`), like every gap.
   */
  readonly minGapMs?: number;
  /**
   * What to do with a 3xx answer (D26d-2). `follow` (the default, what every adapter did before) follows at most `policy.maxRedirects` same-host `https`
   * redirects, each a full request. `none` follows NOTHING: the 3xx is handed back as the final response (the adapter maps it to `http_error`, the classifier
   * to `unexpected_status`), so a request can never reach a path the adapter did not ask for. Workday sets it: a redirect could land on a site that is not in
   * its curated tenant file and whose robots.txt rules were never asked about.
   */
  readonly redirect?: 'follow' | 'none';
}

/** The gap the adapter's option asks for, in whole milliseconds and within the policy's cap, or undefined for none. */
function adapterGapMs(value: number | undefined, policy: EtiquettePolicy): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return undefined;
  const cap = crawlCapMs(policy);
  return cap <= 0 ? undefined : Math.min(Math.ceil(value), cap);
}

export type GuardedResult =
  | {
      readonly kind: 'response';
      /** A buffered copy: safe to read after the permit is gone. */
      readonly response: Response;
      /** The URL of the last request (after any same-host redirect). */
      readonly finalUrl: string;
      /** Retries used by this request, redirect hops included. */
      readonly retries: number;
      /** The body was longer than the cap and was cut there (`oversize: 'truncate'` only). */
      readonly truncated: boolean;
    }
  | Extract<
      FetchResult,
      { kind: 'aborted' | 'host_unavailable' | 'transport_error' | 'body_too_large' | 'robots_blocked' | 'robots_refresh_failed' | 'http_error' }
    >;

/** Statuses a `Response` cannot be built with a body for. */
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
/** The redirects `guardedFetch` may follow (a Location header is also needed). */
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

type Attempt =
  | { readonly t: 'response'; readonly response: Response; readonly finalUrl: string; readonly retryable: boolean; readonly truncated: boolean }
  | { readonly t: 'transport'; readonly error: 'network' | 'timeout'; readonly message: string }
  | { readonly t: 'too_large'; readonly limitBytes: number }
  | { readonly t: 'done'; readonly result: Extract<FetchResult, { kind: 'aborted' | 'host_unavailable' }> };

const ABORTED: Attempt = { t: 'done', result: { kind: 'aborted' } };

/** A `TimeoutError` out of `fetch` itself (a runtime's own timer), as opposed to our timeout signal. */
function isTimeoutError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'TimeoutError';
}

interface BodyRead {
  readonly bytes: Uint8Array | null;
  readonly truncated: boolean;
  readonly tooLarge: boolean;
}

/** Reads `response` as a stream, never holding more than `limit` bytes. */
async function readCapped(response: Response, limit: number, mode: 'fail' | 'truncate'): Promise<BodyRead> {
  if (NULL_BODY_STATUS.has(response.status)) return { bytes: null, truncated: false, tooLarge: false };
  const body = response.body;
  if (body === null) return { bytes: new Uint8Array(0), truncated: false, tooLarge: false };
  const declared = Number(response.headers.get('content-length'));
  if (mode === 'fail' && Number.isFinite(declared) && declared > limit) {
    await body.cancel().catch(() => undefined);
    return { bytes: null, truncated: false, tooLarge: true };
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = limit - total;
    if (value.byteLength > room) {
      await reader.cancel().catch(() => undefined);
      if (mode === 'fail') return { bytes: null, truncated: false, tooLarge: true };
      chunks.push(value.subarray(0, room));
      total = limit;
      return { bytes: join(chunks, total), truncated: true, tooLarge: false };
    }
    chunks.push(value);
    total += value.byteLength;
  }
  return { bytes: join(chunks, total), truncated: false, tooLarge: false };
}

function join(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** The URL and request to follow a redirect `response` with, or null when it is not one we follow. */
function followTarget(
  response: Response,
  from: string,
  init: RequestInit | undefined,
  boardHost: string,
): { readonly url: string; readonly init: RequestInit | undefined } | null {
  if (!REDIRECT_STATUS.has(response.status)) return null;
  const location = response.headers.get('location');
  if (location === null || location.trim() === '') return null;
  let target: URL;
  let origin: URL;
  try {
    origin = new URL(from);
    target = new URL(location, origin);
  } catch {
    return null;
  }
  if (target.protocol !== 'https:' || target.hostname !== boardHost || target.host !== origin.host) return null;
  if (target.username !== '' || target.password !== '') return null;
  target.hash = '';
  const method = (init?.method ?? 'GET').toUpperCase();
  // 303 always becomes a GET; 301 and 302 turn a POST into one (the browsers' rule). 307 and 308 repeat the request.
  const toGet = response.status === 303 ? method !== 'GET' && method !== 'HEAD' : (response.status === 301 || response.status === 302) && method === 'POST';
  if (!toGet) return { url: target.href, init };
  const rest: RequestInit = { ...init, method: 'GET' };
  delete rest.body;
  return { url: target.href, init: rest };
}

export async function guardedFetch(
  ctx: FetchContext,
  board: BoardRef,
  url: string,
  init: RequestInit | undefined,
  deps: GuardDeps,
  options: GuardOptions = {},
): Promise<GuardedResult> {
  const { policy } = deps;
  const host = board.host;
  const urlHost = new URL(url).hostname;
  if (urlHost !== host) throw new HostMismatchError(host, urlHost);
  const draw = deps.jitter ?? (() => 0);
  const fetchPolicy = deps.fetchPolicy ?? DEFAULT_POLICY;
  const limit = options.maxResponseBytes ?? policy.maxResponseBytes;
  const oversize = options.oversize ?? 'fail';

  /** What one attempt asks the limiter for: the gap it keeps, or (the robots.txt request) to ignore a live one. */
  const acquireOptions = (minGapMs: number | undefined): AcquireOptions | undefined =>
    options.skipRobots === true ? { ignoreGap: true } : minGapMs === undefined ? undefined : { minGapMs };

  /**
   * One attempt: an early look at the breaker, the permit (and gap), THEN the breaker's verdict at
   * dispatch (D7c-3), the request, the body, the park. The wait for a gap can be long, so the
   * breaker's admission is decided only when the request is about to be sent: a breaker that
   * opened meanwhile releases the permit and answers `host_unavailable` (the gap stays, bounded),
   * and a half-open probe ticket is taken only then, so a ticket never waits in a gap. Every exit
   * that took a ticket gives the breaker its answer.
   */
  async function attempt(target: string, request: RequestInit | undefined, minGapMs: number | undefined): Promise<Attempt> {
    if (ctx.signal.aborted) return ABORTED;
    // A cheap, read-only look first: an open host takes no permit and no gap. It never takes the probe.
    const early = deps.breaker.peek(host);
    if (early.kind === 'open') return { t: 'done', result: { kind: 'host_unavailable', reason: 'breaker_open', until: early.until } };

    // Anything that leaves without a verdict (an abort, a parked host, a throw) is `neutral`:
    // it gives a half-open probe back and counts neither way.
    let verdict: BreakerRecord = 'neutral';
    let check: BreakerCheck | undefined;
    try {
      let permit: PermitHandle;
      try {
        permit = await ctx.permits.acquire(host, ctx.signal, acquireOptions(minGapMs));
      } catch (error) {
        // An abort that landed while the limiter answered "parked" is an abort (backlog 173).
        if (ctx.signal.aborted) return ABORTED;
        if (error instanceof HostParkedError) {
          return { t: 'done', result: { kind: 'host_unavailable', reason: 'parked', until: error.until } };
        }
        if (isAbortError(error)) return ABORTED;
        throw error;
      }
      try {
        // Dispatch: the breaker decides now, after any wait. An abort here takes no ticket.
        if (ctx.signal.aborted) return ABORTED;
        check = deps.breaker.check(host);
        if (check.kind === 'open') return { t: 'done', result: { kind: 'host_unavailable', reason: 'breaker_open', until: check.until } };
        const timeout = deps.timeoutSignal(policy.requestTimeoutMs);
        const headers = new Headers(request?.headers);
        headers.set('user-agent', USER_AGENT);
        let real: Response;
        let read: BodyRead;
        try {
          real = await ctx.fetch(target, { ...request, headers, redirect: 'manual', signal: AbortSignal.any([ctx.signal, timeout]) });
          read = await readCapped(real, limit, oversize);
        } catch (error) {
          if (ctx.signal.aborted) return ABORTED;
          // A dispatch the runner refused because the slice is over (D15c-1) throws a `SliceEndedError` and leaves the board's signal live: THIS request ends as `aborted`, the host is not blamed (no breaker
          // failure) and nothing is retried. A request that timed out on its own timer is never read this way.
          if (error instanceof SliceEndedError) return ABORTED;
          verdict = 'failure';
          if (timeout.aborted || isTimeoutError(error)) return { t: 'transport', error: 'timeout', message: `no complete response within ${policy.requestTimeoutMs} ms` };
          return { t: 'transport', error: 'network', message: error instanceof Error ? error.message : String(error) };
        }

        const status = real.status;
        const retryAfter = parseRetryAfter(real.headers.get('retry-after'), ctx.now());
        const handledByPark = status === 429 || (status === 503 && retryAfter.kind === 'delay');
        if (handledByPark) {
          // The host answered and asked for time: park it for the window (a 429 with no usable
          // header: the floor). It is not a breaker failure.
          const windowMs = retryAfter.kind === 'delay' ? retryAfter.ms : 0;
          const clamped = Math.min(Math.max(windowMs, fetchPolicy.minRateLimitWaitMs), fetchPolicy.maxDelayMs);
          await ctx.permits.park(host, new Date(ctx.now().getTime() + clamped));
        } else {
          verdict = status >= 500 ? 'failure' : 'success';
        }
        // The host answered, so the breaker hears about it even when the body was too big to keep.
        if (read.tooLarge) return { t: 'too_large', limitBytes: limit };
        const response = new Response(read.bytes as BodyInit | null, { status, statusText: real.statusText, headers: real.headers });
        // A response that carries `cf-mitigated` (Cloudflare's own mark of a bot challenge) is NEVER retried, whatever its status: sending the
        // same request again into a challenge is exactly what must not happen (D26d, W-AC3). The adapter sees it and stops.
        const mitigated = real.headers.has('cf-mitigated');
        const retryable = !mitigated && (status === 502 || status === 504 || (status === 503 && !handledByPark));
        return { t: 'response', response, finalUrl: real.url || target, retryable, truncated: read.truncated };
      } finally {
        await permit.release();
      }
    } finally {
      if (check !== undefined && check.kind !== 'open') deps.breaker.record(host, verdict, check);
    }
  }

  /** The robots gate for one URL: the gap its attempts keep (undefined for none), or the result that ends the request. */
  async function robotsStep(target: string): Promise<{ readonly end: GuardedResult } | { readonly minGapMs: number | undefined }> {
    if (options.skipRobots === true) return { minGapMs: undefined };
    if (ctx.signal.aborted) return { end: { kind: 'aborted' } };
    const decision = await ctx.robots.check(target, ctx.signal);
    switch (decision.kind) {
      case 'allowed': {
        const robotsGap = crawlGapMs(decision.crawlDelaySeconds, policy);
        const own = adapterGapMs(options.minGapMs, policy);
        return { minGapMs: robotsGap === undefined ? own : own === undefined ? robotsGap : Math.max(robotsGap, own) };
      }
      case 'disallowed':
        return { end: { kind: 'robots_blocked' } };
      case 'refresh_failed_expired':
        return { end: { kind: 'robots_refresh_failed' } };
      case 'aborted':
        return { end: { kind: 'aborted' } };
    }
  }

  /** One URL: the robots gate, then the attempts and their retries. */
  async function request(target: string, requestInit: RequestInit | undefined, retriesSoFar: number): Promise<GuardedResult> {
    const step = await robotsStep(target);
    if ('end' in step) return step.end;
    const { minGapMs } = step;
    let retries = retriesSoFar;
    for (;;) {
      const outcome = await attempt(target, requestInit, minGapMs);
      if (outcome.t === 'done') return outcome.result;
      if (outcome.t === 'too_large') return { kind: 'body_too_large', limitBytes: outcome.limitBytes };
      const retryable = outcome.t === 'transport' || outcome.retryable;
      if (!retryable || retries - retriesSoFar >= policy.maxRetries) {
        return outcome.t === 'response'
          ? { kind: 'response', response: outcome.response, finalUrl: outcome.finalUrl, retries, truncated: outcome.truncated }
          : { kind: 'transport_error', error: outcome.error, message: outcome.message };
      }
      try {
        await deps.sleep(jittered(policy.retryDelaysMs[retries - retriesSoFar], draw(), policy), ctx.signal);
      } catch (error) {
        if (ctx.signal.aborted) return { kind: 'aborted' };
        throw error;
      }
      retries += 1;
    }
  }

  let current = url;
  let currentInit = init;
  let retries = 0;
  for (let hops = 0; ; hops += 1) {
    const result = await request(current, currentInit, retries);
    if (result.kind !== 'response') return result;
    // D8a-3: only a 200 is a COMPLETE body. Every other 2xx (206 Partial Content above all, but also 201, 202, 203, 204,
    // 205, 207...) is handed back as an `http_error` with its status and no body: the adapters never parse it and the
    // classifier makes it `failed` / `unexpected_status`, so a partial array can never count as the whole board
    // (no miss applied, no receipt advanced). The robots.txt request keeps its own rule (D3b: 2xx is parsed).
    if (options.skipRobots !== true && result.response.status >= 200 && result.response.status <= 299 && result.response.status !== 200) {
      return { kind: 'http_error', status: result.response.status, retryAfterRaw: null, definitiveNotFound: false };
    }
    if (options.redirect === 'none' || hops >= policy.maxRedirects) return result;
    const next = followTarget(result.response, current, currentInit, host);
    if (next === null) return result;
    retries = result.retries;
    current = next.url;
    currentInit = next.init;
  }
}
