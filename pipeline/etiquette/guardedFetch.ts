/**
 * `guardedFetch`: THE one call an adapter makes for a request (architecture §4.7 "Etiquette",
 * contracts C2 amendments e and f). Per attempt, in this order:
 *
 *   abort check -> circuit breaker -> permit acquire -> `fetch` (redirect follow, User-Agent,
 *   a signal that is `ctx.signal` OR the 20 s timeout) -> body read -> permit release (finally)
 *   -> breaker record -> retry rules.
 *
 * It returns `{ kind: 'response' }` for ANY final HTTP status (the adapter keeps its own
 * `http_error` mapping, and its own 404 predicate), or a terminal `FetchResult`: `aborted`,
 * `host_unavailable` (parked or breaker open) and `transport_error` (network or timeout).
 * It never throws an `AbortError`: an abort at any of the three points (permit wait, request
 * and body read, retry sleep) is `aborted`, and a request that timed out on its own timer is a
 * `timeout`, told apart by `ctx.signal.aborted`.
 *
 * THE BODY IS READ INSIDE THE PERMIT AND THE TIMEOUT. The returned `Response` is a buffered copy
 * (status, headers and bytes; `finalUrl` carries the URL after redirects), so a slow body cannot
 * hold more than 4 connections to a host and cannot outlive the 20 s timeout.
 *
 * Retries (within one request): at most `policy.maxRetries` (2), after 1 s then 3 s plus injected
 * jitter, ONLY for a transport error, a timeout, a 502, a 504 and a 503 without a valid
 * `Retry-After`. Never a 429, never a 503 with `Retry-After`, never another 4xx or 5xx, never
 * after an abort. Each retry takes a fresh permit and consults the breaker again; a breaker that
 * opened meanwhile ends the request as `host_unavailable`.
 *
 * A final 429, or a 503 with a valid `Retry-After`, parks the HOST for the header window (same
 * `parseRetryAfter`, floored at `minRateLimitWaitMs`, never capped, also when it exceeds
 * `parkAfterMs`) and still hands the response back: the adapter returns `http_error` with
 * `retryAfterRaw`. A 429 with no usable header parks the host for the floor only; the
 * classifier's own `parkHost` (the ladder step) extends it later (a park only ever extends).
 */
import type { BoardRef, FetchContext, FetchResult, PermitHandle } from '../core/adapter.ts';
import { DEFAULT_POLICY, type FetchPolicy } from '../core/policy.ts';
import { parseRetryAfter } from '../core/retryAfter.ts';
import type { BreakerRecord, HostBreaker } from './breaker.ts';
import { HostParkedError, isAbortError } from './errors.ts';
import type { Sleep } from './limiter.ts';
import { jittered, USER_AGENT, type EtiquettePolicy } from './policy.ts';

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

export type GuardedResult =
  | {
      readonly kind: 'response';
      /** A buffered copy: safe to read after the permit is gone. */
      readonly response: Response;
      /** The URL after redirects (`response.url` of the real response). */
      readonly finalUrl: string;
      /** Retries used by this request (0, 1 or 2). */
      readonly retries: number;
    }
  | Extract<FetchResult, { kind: 'aborted' | 'host_unavailable' | 'transport_error' }>;

/** Statuses a `Response` cannot be built with a body for. */
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

type Attempt =
  | { readonly t: 'response'; readonly response: Response; readonly finalUrl: string; readonly retryable: boolean }
  | { readonly t: 'transport'; readonly error: 'network' | 'timeout'; readonly message: string }
  | { readonly t: 'done'; readonly result: Extract<FetchResult, { kind: 'aborted' | 'host_unavailable' }> };

const ABORTED: Attempt = { t: 'done', result: { kind: 'aborted' } };

export async function guardedFetch(
  ctx: FetchContext,
  board: BoardRef,
  url: string,
  init: RequestInit | undefined,
  deps: GuardDeps,
): Promise<GuardedResult> {
  const { policy } = deps;
  const host = board.host;
  const draw = deps.jitter ?? (() => 0);
  const fetchPolicy = deps.fetchPolicy ?? DEFAULT_POLICY;

  /** One attempt: breaker, permit, request, body, park. Every exit gives the breaker its answer. */
  async function attempt(): Promise<Attempt> {
    if (ctx.signal.aborted) return ABORTED;
    const check = deps.breaker.check(host);
    if (check.kind === 'open') return { t: 'done', result: { kind: 'host_unavailable', reason: 'breaker_open', until: check.until } };

    // Anything that leaves without a verdict (an abort, a parked host, a throw) is `neutral`:
    // it gives a half-open probe back and counts neither way.
    let verdict: BreakerRecord = 'neutral';
    try {
      let permit: PermitHandle;
      try {
        permit = await ctx.permits.acquire(host, ctx.signal);
      } catch (error) {
        if (error instanceof HostParkedError) {
          return { t: 'done', result: { kind: 'host_unavailable', reason: 'parked', until: error.until } };
        }
        if (ctx.signal.aborted || isAbortError(error)) return ABORTED;
        throw error;
      }
      try {
        const timeout = deps.timeoutSignal(policy.requestTimeoutMs);
        const headers = new Headers(init?.headers);
        headers.set('user-agent', USER_AGENT);
        let real: Response;
        let bytes: ArrayBuffer | null;
        try {
          real = await ctx.fetch(url, { ...init, headers, redirect: 'follow', signal: AbortSignal.any([ctx.signal, timeout]) });
          bytes = NULL_BODY_STATUS.has(real.status) ? null : await real.arrayBuffer();
        } catch (error) {
          if (ctx.signal.aborted) return ABORTED;
          verdict = 'failure';
          if (timeout.aborted) return { t: 'transport', error: 'timeout', message: `no complete response within ${policy.requestTimeoutMs} ms` };
          return { t: 'transport', error: 'network', message: error instanceof Error ? error.message : String(error) };
        }

        const status = real.status;
        const response = new Response(bytes, { status, statusText: real.statusText, headers: real.headers });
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
        const retryable = status === 502 || status === 504 || (status === 503 && !handledByPark);
        return { t: 'response', response, finalUrl: real.url || url, retryable };
      } finally {
        await permit.release();
      }
    } finally {
      deps.breaker.record(host, verdict);
    }
  }

  let retries = 0;
  for (;;) {
    const outcome = await attempt();
    if (outcome.t === 'done') return outcome.result;
    const retryable = outcome.t === 'transport' || outcome.retryable;
    if (!retryable || retries >= policy.maxRetries) {
      return outcome.t === 'response'
        ? { kind: 'response', response: outcome.response, finalUrl: outcome.finalUrl, retries }
        : { kind: 'transport_error', error: outcome.error, message: outcome.message };
    }
    try {
      await deps.sleep(jittered(policy.retryDelaysMs[retries], draw(), policy), ctx.signal);
    } catch (error) {
      if (ctx.signal.aborted) return { kind: 'aborted' };
      throw error;
    }
    retries += 1;
  }
}
