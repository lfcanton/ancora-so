/**
 * The ONE etiquette policy (architecture §4.7 "Etiquette", contracts C2, D3a): every number the
 * per-host limiter, the circuit breaker and the guarded request helper use is a named field
 * here. Nothing is a magic number elsewhere in `pipeline/etiquette`.
 *
 * Jitter is never drawn here: `jitterRatio` is only the largest extension (0.2 = up to +20 %);
 * the draw in [0, 1] is injected into the code that waits (`deps.jitter`), so a test can pin it.
 */
import { isWholeMillisecondSeconds, secondsToMsCeil } from './millis.ts';

/** Sent on every request (§4.7: a generic User-Agent naming the site and its /about URL). */
export const USER_AGENT = 'ancora/1.0 (+https://ancora.so/about)';

/** The robots.txt product token (D3b matches `User-agent:` groups against it). */
export const ROBOTS_PRODUCT_TOKEN = 'ancora';

/** The most characters a `robots_cache.body` holds (a check constraint of migration 0004). */
export const ROBOTS_BODY_COLUMN_LIMIT = 524_288;

export interface EtiquettePolicy {
  /** At most this many LIVE permits per host (§4.7: 4). */
  readonly maxPermitsPerHost: number;
  /** A permit older than this is dead: frees the slot of a crashed process. Longer than `requestTimeoutMs`. */
  readonly permitTtlMs: number;
  /** Base poll step while a host is full (never a busy loop). */
  readonly permitPollMs: number;
  /** The largest proportional extension jitter may add to a poll step or a retry delay. */
  readonly jitterRatio: number;
  /** One request, headers to last body byte (§4.7: 20 s). */
  readonly requestTimeoutMs: number;
  /** Retries within ONE request (§4.7: 2). */
  readonly maxRetries: number;
  /** Delay before retry 1, 2, ... (1 s then 3 s); one entry per allowed retry. */
  readonly retryDelaysMs: readonly number[];
  /** Consecutive failed requests on a host that open the breaker. */
  readonly breakerFailureThreshold: number;
  /** How long an open breaker skips the host before one half-open probe. */
  readonly breakerCooldownMs: number;
  /** Same-host `https` redirects `guardedFetch` follows, each a full request; any other 3xx is the final response. */
  readonly maxRedirects: number;
  /** The most response bytes `guardedFetch` buffers for one request (5 MiB); more is `body_too_large`. */
  readonly maxResponseBytes: number;
  /** How long a robots.txt answer (rules, or "none" for a 4xx) is cached (§4.7: 24 h). */
  readonly robotsTtlMs: number;
  /** After a failed robots.txt refresh the host is not asked again, in this process, for this long. */
  readonly robotsFailureBackoffMs: number;
  /** RFC 9309 §2.5: at least 500 KiB are parsed; the rest is ignored. Also the robots request's byte cap. */
  readonly maxRobotsBytes: number;
  /**
   * A `Crawl-delay` above this many seconds is capped to it, never an error (J103 O2, row D7c);
   * 0 turns the honouring off. PRECISION: a whole number of milliseconds (a multiple of 0.001)
   * (machine error only is forgiven) and at most 3600 (one hour: a longer wait overflows the 2^31 ms timer);
   * `makeEtiquettePolicy` rejects anything else.
   * It also bounds one limiter sleep, so a clock correction cannot stretch a wait past it.
   *
   * What the spacing means (D7c-1): the instants permits are GRANTED, by the permit store, read
   * after its host lock. The latency from a grant to the `fetch` call (milliseconds) and the
   * agreement between the clocks of two processes (every shard uses the same injected clock
   * source, the runner's wall clock in production) are accepted and not corrected.
   */
  readonly crawlDelayMaxSeconds: number;
}

export const DEFAULT_ETIQUETTE: EtiquettePolicy = Object.freeze({
  maxPermitsPerHost: 4,
  permitTtlMs: 60_000,
  permitPollMs: 250,
  jitterRatio: 0.2,
  requestTimeoutMs: 20_000,
  maxRetries: 2,
  retryDelaysMs: Object.freeze([1_000, 3_000]) as readonly number[],
  breakerFailureThreshold: 5,
  breakerCooldownMs: 15 * 60_000,
  maxRedirects: 3,
  maxResponseBytes: 5 * 1024 * 1024,
  robotsTtlMs: 24 * 3_600_000,
  robotsFailureBackoffMs: 5 * 60_000,
  maxRobotsBytes: 500 * 1024,
  crawlDelayMaxSeconds: 30,
});

/** The largest `crawlDelayMaxSeconds` a policy accepts: one hour (3.6e6 ms, plus up to 100 % jitter, is far inside the 2^31 ms timer range). */
export const CRAWL_DELAY_MAX_SECONDS_LIMIT = 3_600;
/** The longest ONE sleep any timer is asked for: Node's timer limit (2^31 - 1 ms); a longer delay fires after 1 ms. */
export const MAX_SLEEP_MS = 2 ** 31 - 1;

function assertNumber(name: string, value: number, min: number, max = Number.POSITIVE_INFINITY): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`etiquette.${name} must be a finite number in [${min}, ${max}], got ${value}`);
  }
}

/** The one place an etiquette policy is built and checked. Throws RangeError on a nonsensical value. */
export function makeEtiquettePolicy(overrides: Partial<EtiquettePolicy> = {}): EtiquettePolicy {
  const policy: EtiquettePolicy = { ...DEFAULT_ETIQUETTE, ...overrides };
  for (const [name, min] of [
    ['maxPermitsPerHost', 1],
    ['permitTtlMs', 1],
    ['permitPollMs', 1],
    ['requestTimeoutMs', 1],
    ['breakerFailureThreshold', 1],
    ['breakerCooldownMs', 1],
    ['maxResponseBytes', 1],
    ['robotsTtlMs', 1],
    ['robotsFailureBackoffMs', 1],
    ['maxRobotsBytes', 1],
  ] as const) {
    assertNumber(name, policy[name], min);
    if (!Number.isInteger(policy[name])) throw new RangeError(`etiquette.${name} must be an integer, got ${policy[name]}`);
  }
  // The cache table stores the raw body and caps it at 524288 characters (`robots_cache`, migration 0004).
  assertNumber('maxRobotsBytes', policy.maxRobotsBytes, 1, ROBOTS_BODY_COLUMN_LIMIT);
  assertNumber('jitterRatio', policy.jitterRatio, 0, 1);
  // At most one hour: a longer wait (with jitter) could pass Node's 2^31 ms timer limit, past which the timer fires at 1 ms.
  assertNumber('crawlDelayMaxSeconds', policy.crawlDelayMaxSeconds, 0, CRAWL_DELAY_MAX_SECONDS_LIMIT);
  if (!isWholeMillisecondSeconds(policy.crawlDelayMaxSeconds) || !Number.isSafeInteger(Math.round(policy.crawlDelayMaxSeconds * 1000))) {
    throw new RangeError(`etiquette.crawlDelayMaxSeconds must be a whole number of milliseconds (a multiple of 0.001) that is a safe integer, got ${policy.crawlDelayMaxSeconds}`);
  }
  assertNumber('maxRedirects', policy.maxRedirects, 0);
  if (!Number.isInteger(policy.maxRedirects)) throw new RangeError(`etiquette.maxRedirects must be an integer, got ${policy.maxRedirects}`);
  assertNumber('maxRetries', policy.maxRetries, 0);
  if (!Number.isInteger(policy.maxRetries)) throw new RangeError(`etiquette.maxRetries must be an integer, got ${policy.maxRetries}`);
  if (policy.retryDelaysMs.length < policy.maxRetries) {
    throw new RangeError('etiquette.retryDelaysMs needs one delay for every allowed retry');
  }
  policy.retryDelaysMs.forEach((delay, index) => assertNumber(`retryDelaysMs[${index}]`, delay, 0));
  // A permit must outlive the request that holds it, or a slow request would free its own slot.
  if (policy.permitTtlMs <= policy.requestTimeoutMs) {
    throw new RangeError('etiquette.permitTtlMs must be longer than requestTimeoutMs');
  }
  return Object.freeze({ ...policy, retryDelaysMs: Object.freeze([...policy.retryDelaysMs]) });
}

/** `base` extended by up to `jitterRatio` using one injected draw in [0, 1]; only ever lengthens. */
export function jittered(baseMs: number, draw: number, policy: EtiquettePolicy): number {
  const fraction = Number.isFinite(draw) ? Math.min(1, Math.max(0, draw)) : 0;
  return Math.round(baseMs * (1 + policy.jitterRatio * fraction));
}

/** The cap on a `Crawl-delay` gap, in whole milliseconds (0: honouring is off). Exact: the policy validates it as a multiple of 0.001. */
export function crawlCapMs(policy: EtiquettePolicy): number {
  return Math.round(policy.crawlDelayMaxSeconds * 1000);
}

/**
 * The gap, in whole milliseconds, a robots `Crawl-delay` of `seconds` asks for: `min(seconds,
 * crawlDelayMaxSeconds)` converted UP to the next millisecond (a spacing is a minimum: `1.0004`
 * is 1001, `0.5` is 500, `0.0001` is 1, `29.9999` is 30000, `30` is 30000; a floating-point
 * error such as `1.001 * 1000` is not a reason to add one), or `undefined` for "no gap" (no
 * delay stated, 0, negative, not a number or not finite, or the cap is 0). A positive delay
 * never rounds down to nothing, and the result never exceeds `crawlCapMs(policy)`.
 */
export function crawlGapMs(seconds: number | undefined, policy: EtiquettePolicy): number | undefined {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  const cap = crawlCapMs(policy);
  if (cap <= 0) return undefined;
  return Math.min(secondsToMsCeil(seconds), cap);
}
