import { describe, expect, test } from 'vitest';
import { DEFAULT_ETIQUETTE, jittered, makeEtiquettePolicy, ROBOTS_PRODUCT_TOKEN, USER_AGENT, type EtiquettePolicy } from './policy.ts';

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
  ])('rejects %s', (_name, overrides) => {
    expect(() => makeEtiquettePolicy(overrides as Partial<EtiquettePolicy>)).toThrow(RangeError);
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
