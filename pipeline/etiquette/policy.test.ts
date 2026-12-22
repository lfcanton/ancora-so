import { describe, expect, test } from 'vitest';
import { crawlCapMs, crawlGapMs, DEFAULT_ETIQUETTE, jittered, makeEtiquettePolicy, ROBOTS_PRODUCT_TOKEN, USER_AGENT, type EtiquettePolicy } from './policy.ts';

describe('the etiquette policy (architecture §4.7)', () => {
  test('the defaults are the §4.7 numbers, in one frozen object', () => {
    expect(DEFAULT_ETIQUETTE).toMatchObject({
      maxPermitsPerHost: 4,
      permitTtlMs: 60_000,
      requestTimeoutMs: 20_000,
      maxRetries: 2,
      retryDelaysMs: [1_000, 3_000],
      breakerFailureThreshold: 5,
      breakerCooldownMs: 15 * 60_000,
      maxRedirects: 3,
      maxResponseBytes: 5 * 1024 * 1024,
      robotsTtlMs: 24 * 3_600_000,
      robotsFailureBackoffMs: 5 * 60_000,
      maxRobotsBytes: 500 * 1024,
      crawlDelayMaxSeconds: 30,
    });
    expect(Object.isFrozen(DEFAULT_ETIQUETTE)).toBe(true);
    expect(Object.isFrozen(DEFAULT_ETIQUETTE.retryDelaysMs)).toBe(true);
    expect(Object.isFrozen(makeEtiquettePolicy())).toBe(true);
    expect(Object.isFrozen(makeEtiquettePolicy().retryDelaysMs)).toBe(true);
  });

  test('the permit outlives the request that holds it', () => {
    expect(DEFAULT_ETIQUETTE.permitTtlMs).toBeGreaterThan(DEFAULT_ETIQUETTE.requestTimeoutMs);
  });

  test('the User-Agent names the site and its /about page; the robots token is the product name', () => {
    expect(USER_AGENT).toBe('ancora/1.0 (+https://ancora.so/about)');
    expect(ROBOTS_PRODUCT_TOKEN).toBe('ancora');
    expect(USER_AGENT.startsWith(ROBOTS_PRODUCT_TOKEN)).toBe(true);
  });

  test('overrides are merged and checked', () => {
    expect(makeEtiquettePolicy({ maxPermitsPerHost: 2, breakerFailureThreshold: 3 })).toMatchObject({ maxPermitsPerHost: 2, breakerFailureThreshold: 3, requestTimeoutMs: 20_000 });
  });

  test.each([
    ['maxPermitsPerHost 0', { maxPermitsPerHost: 0 }],
    ['maxPermitsPerHost 2.5', { maxPermitsPerHost: 2.5 }],
    ['permitTtlMs NaN', { permitTtlMs: Number.NaN }],
    ['permitPollMs 0', { permitPollMs: 0 }],
    ['jitterRatio above 1', { jitterRatio: 1.5 }],
    ['jitterRatio negative', { jitterRatio: -0.1 }],
    ['requestTimeoutMs Infinity', { requestTimeoutMs: Number.POSITIVE_INFINITY }],
    ['maxRetries negative', { maxRetries: -1 }],
    ['maxRetries 1.5', { maxRetries: 1.5 }],
    ['maxRetries 3 with two delays', { maxRetries: 3 }],
    ['a negative retry delay', { retryDelaysMs: [-1, 3_000] }],
    ['breakerFailureThreshold 0', { breakerFailureThreshold: 0 }],
    ['breakerCooldownMs 0', { breakerCooldownMs: 0 }],
    ['maxRedirects negative', { maxRedirects: -1 }],
    ['maxRedirects 1.5', { maxRedirects: 1.5 }],
    ['maxResponseBytes 0', { maxResponseBytes: 0 }],
    ['maxResponseBytes 1.5', { maxResponseBytes: 1.5 }],
    ['robotsTtlMs 0', { robotsTtlMs: 0 }],
    ['robotsFailureBackoffMs NaN', { robotsFailureBackoffMs: Number.NaN }],
    ['maxRobotsBytes 0', { maxRobotsBytes: 0 }],
    ['maxRobotsBytes above what the cache column holds', { maxRobotsBytes: 524_289 }],
    ['a permit TTL not longer than the timeout', { permitTtlMs: 20_000 }],
    ['a timeout longer than the permit TTL', { requestTimeoutMs: 90_000 }],
    ['crawlDelayMaxSeconds negative', { crawlDelayMaxSeconds: -1 }],
    ['crawlDelayMaxSeconds NaN', { crawlDelayMaxSeconds: Number.NaN }],
    ['crawlDelayMaxSeconds Infinity', { crawlDelayMaxSeconds: Number.POSITIVE_INFINITY }],
    // D7c-5 and D7c-6c: a whole number of milliseconds whose value is a safe integer.
    ['crawlDelayMaxSeconds 0.0005 (half a millisecond)', { crawlDelayMaxSeconds: 0.0005 }],
    ['crawlDelayMaxSeconds 1.0004 (a fraction of a millisecond)', { crawlDelayMaxSeconds: 1.0004 }],
    ['crawlDelayMaxSeconds 1e-9', { crawlDelayMaxSeconds: 1e-9 }],
    ['crawlDelayMaxSeconds 1e300 (its milliseconds are not a safe integer)', { crawlDelayMaxSeconds: 1e300 }],
    ['crawlDelayMaxSeconds Number.MAX_VALUE (its milliseconds overflow)', { crawlDelayMaxSeconds: Number.MAX_VALUE }],
    ['crawlDelayMaxSeconds 1e13 (above the safe integer range in ms)', { crawlDelayMaxSeconds: 1e13 }],
    // D7c-5 (round 2): a real fraction of a millisecond is not machine noise, however small.
    ['crawlDelayMaxSeconds 0.0000000005 (5e-7 ms)', { crawlDelayMaxSeconds: 0.0000000005 }],
    ['crawlDelayMaxSeconds 1.0000000005 (1000.0000005 ms)', { crawlDelayMaxSeconds: 1.0000000005 }],
    ['crawlDelayMaxSeconds 30.0000000005', { crawlDelayMaxSeconds: 30.0000000005 }],
    // D7c-6 (round 2): at most one hour, so one wait never overflows Node's 2^31 ms timer.
    ['crawlDelayMaxSeconds 3600.001 (just above one hour)', { crawlDelayMaxSeconds: 3_600.001 }],
    ['crawlDelayMaxSeconds 86400 (a day)', { crawlDelayMaxSeconds: 86_400 }],
    ['crawlDelayMaxSeconds 3000000 (the timer-overflow probe)', { crawlDelayMaxSeconds: 3_000_000 }],
  ])('rejects %s', (_name, overrides) => {
    expect(() => makeEtiquettePolicy(overrides as Partial<EtiquettePolicy>)).toThrow(RangeError);
  });

  test.each([0, 0.001, 0.25, 1.5, 30, 1.001, 3600])('accepts a crawlDelayMaxSeconds of %s (0 turns honouring off, otherwise a multiple of 0.001)', (seconds) => {
    expect(makeEtiquettePolicy({ crawlDelayMaxSeconds: seconds }).crawlDelayMaxSeconds).toBe(seconds);
  });

  test('zero redirects is allowed (every 3xx is then the final response)', () => {
    expect(makeEtiquettePolicy({ maxRedirects: 0 }).maxRedirects).toBe(0);
  });

  test('zero retries is allowed (the delays list may then be empty)', () => {
    expect(makeEtiquettePolicy({ maxRetries: 0, retryDelaysMs: [] }).maxRetries).toBe(0);
  });

  test.each([
    [1_000, 0, 1_000],
    [1_000, 0.5, 1_100],
    [1_000, 1, 1_200],
    [3_000, 1, 3_600],
    [250, 1, 300],
    [1_000, -3, 1_000],
    [1_000, 7, 1_200],
    [1_000, Number.NaN, 1_000],
  ])('jitter of %s ms with a draw of %s gives %s ms (only ever longer, at most +20 %%)', (base, draw, expected) => {
    expect(jittered(base, draw, DEFAULT_ETIQUETTE)).toBe(expected);
  });
});

describe('the gap a Crawl-delay asks for (row D7c, J103 O2)', () => {
  const policy = makeEtiquettePolicy();
  test.each([
    ['no delay stated', undefined, undefined],
    ['0', 0, undefined],
    ['negative', -1, undefined],
    ['minus zero', -0, undefined],
    ['NaN', Number.NaN, undefined],
    ['Infinity', Number.POSITIVE_INFINITY, undefined],
    ['-Infinity', Number.NEGATIVE_INFINITY, undefined],
    ['1 s', 1, 1_000],
    ['0.5 s, to the millisecond', 0.5, 500],
    ['0.001 s', 0.001, 1],
    ['0.0004 s still never rounds down to nothing', 0.0004, 1],
    ['1.1 s: no floating-point noise', 1.1, 1_100],
    ['0.1 s: no floating-point noise', 0.1, 100],
    ['30 s, exactly the cap', 30, 30_000],
    ['30.5 s, just above the cap', 30.5, 30_000],
    ['120 s, capped', 120, 30_000],
    ['a huge finite delay, capped', 1e12, 30_000],
    // D7c-5: every seconds-to-milliseconds conversion rounds UP.
    ['1.0004 s is 1001 ms, never 1000 (the stated minimum is 1000.4 ms)', 1.0004, 1_001],
    ['0.0001 s is 1 ms, never 0', 0.0001, 1],
    ['29.9999 s is 30000 ms (29999.9 rounded up)', 29.9999, 30_000],
    ['1.001 s is 1001 ms: floating-point noise (1000.9999999999999) is not a fraction', 1.001, 1_001],
    ['0.07 s is 70 ms: floating-point noise (70.00000000000001) is not a fraction', 0.07, 70],
    ['2.0005 s is 2001 ms', 2.0005, 2_001],
    ['Number.MAX_VALUE is capped', Number.MAX_VALUE, 30_000],
    ['the smallest positive number is 1 ms', Number.MIN_VALUE, 1],
    // D7c-5 (round 2): only machine error is absorbed; a real fraction of a millisecond rounds up.
    ['1.0000000005 s is 1001 ms (1000.0000005 is a real fraction)', 1.0000000005, 1_001],
    ['1.000000001 s is 1001 ms', 1.000000001, 1_001],
    ['0.0000000005 s is 1 ms, never 0', 0.0000000005, 1],
    ['2.0000000005 s is 2001 ms', 2.0000000005, 2_001],
    ['1.1 s stays 1100 ms (noise only)', 1.1, 1_100],
    ['0.3 s stays 300 ms (noise only: 300.00000000000006)', 0.3, 300],
    ['29.999 s stays 29999 ms (noise only)', 29.999, 29_999],
  ])('%s gives %s', (_name, seconds, expected) => {
    expect(crawlGapMs(seconds, policy)).toBe(expected);
  });

  test.each([
    ['0.001', 1, 5, 1],
    ['0.25', 250, 5, 250],
    ['1.5', 1_500, 5, 1_500],
    ['30', 30_000, 120, 30_000],
    ['0.007: floating-point noise in the cap is not a fraction', 7, 1, 7],
    ['1.001', 1_001, 5, 1_001],
  ])('a cap of %s s is %s ms and caps a longer delay at exactly that (D7c-5)', (cap, capMs, delay, expected) => {
    const capped = makeEtiquettePolicy({ crawlDelayMaxSeconds: Number(cap.split(':')[0]) });
    expect(crawlCapMs(capped)).toBe(capMs);
    expect(crawlGapMs(delay, capped)).toBe(expected);
    expect(crawlGapMs(1e9, capped)).toBe(capMs);
  });

  test('the cap is the policy\'s, and a cap of 0 turns honouring off', () => {
    expect(crawlGapMs(120, makeEtiquettePolicy({ crawlDelayMaxSeconds: 2 }))).toBe(2_000);
    expect(crawlGapMs(1, makeEtiquettePolicy({ crawlDelayMaxSeconds: 2 }))).toBe(1_000);
    expect(crawlGapMs(1, makeEtiquettePolicy({ crawlDelayMaxSeconds: 0 }))).toBeUndefined();
    expect(crawlGapMs(1, makeEtiquettePolicy({ crawlDelayMaxSeconds: 0.25 }))).toBe(250);
  });
});
