/**
 * State-table tests for the robots gate (architecture §4.7, contracts C2). No real timer and no
 * network: the clock, the cache store, the host's answers and the sleeps are all injected. Two
 * layers: the gate over a scripted `fetchRobots` (every row of the decision table), and the gate
 * wired to the real `createRobotsFetcher` + `guardedFetch` over a fake `fetch` (what really goes
 * out: User-Agent, permit, breaker, timeout, retries, no recursion).
 */
import { describe, expect, test } from 'vitest';
import type { RobotsDecision, RobotsGate } from '../../core/adapter.ts';
import { fakeBoard, fakeClock, fakeContext, fakeFetch, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { createHostBreaker } from '../breaker.ts';
import { guardedFetch } from '../guardedFetch.ts';
import { createHostPermits } from '../limiter.ts';
import { createMemoryPermitStore } from '../memoryPermitStore.ts';
import { makeEtiquettePolicy, USER_AGENT, type EtiquettePolicy } from '../policy.ts';
import { autoSleeper, countingPermits, flush, sequentialIds, timeoutControl } from '../testing/helpers.ts';
import { createMemoryRobotsCacheStore, type RobotsCacheEntry, type RobotsCacheStore } from './cacheStore.ts';
import { createRobotsFetcher, type RobotsFetcher, type RobotsFetchResult } from './fetchRobots.ts';
import { createRobotsGate } from './gate.ts';

const HOST = 'boards.example.com';
const OTHER = 'jobs.example.org';
const DAY = 24 * 3_600_000;
const FIVE_MIN = 5 * 60_000;
const url = (host: string, path = '/v1/boards/acme/jobs') => `https://${host}${path}`;
const ROBOTS = (host: string) => `https://${host}/robots.txt`;
const open = () => new AbortController();

const GREENHOUSE = 'User-agent: *\nDisallow: /embed/\n';
const BLOCK_ALL = 'User-agent: *\nDisallow: /\n';
const ok = (body: string, status = 200, truncated = false): RobotsFetchResult => ({ kind: 'response', status, body, truncated });
const failed = (reason = 'network: ECONNRESET'): RobotsFetchResult => ({ kind: 'failed', reason });

/** A scripted `fetchRobots`: one entry per call (the last repeats), keyed by host; records every call. */
function scripted(script: Record<string, RobotsFetchResult | readonly RobotsFetchResult[]>) {
  const calls: { host: string; signal: AbortSignal }[] = [];
  const fetchRobots: RobotsFetcher = async (host, signal) => {
    const seen = calls.filter((call) => call.host === host).length;
    calls.push({ host, signal });
    const entry = script[host];
    if (entry === undefined) return failed('no script');
    return Array.isArray(entry) ? (entry as readonly RobotsFetchResult[])[Math.min(seen, entry.length - 1)] : (entry as RobotsFetchResult);
  };
  return { fetchRobots, calls, hostCalls: (host: string) => calls.filter((call) => call.host === host).length };
}

function gateOver(fetchRobots: RobotsFetcher, over: { store?: RobotsCacheStore; policy?: Partial<EtiquettePolicy> } = {}) {
  const clock = fakeClock();
  const store = over.store ?? createMemoryRobotsCacheStore();
  const policy = makeEtiquettePolicy(over.policy);
  const gate = createRobotsGate({ store, fetchRobots, now: clock.now, policy });
  return { clock, store, policy, gate, check: (target: string, signal: AbortSignal = open().signal) => gate.check(target, signal) };
}

describe('the robots gate: what each answer from the host means (C2)', () => {
  test('a 2xx is parsed, stored RAW with its status and a 24 h expiry, and decides', async () => {
    const script = scripted({ [HOST]: ok(GREENHOUSE) });
    const { check, store, clock } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(await check(url(HOST, '/embed/job_app'))).toMatchObject({ kind: 'disallowed' });
    expect(script.hostCalls(HOST)).toBe(1);
    expect(await store.get(HOST)).toEqual({ host: HOST, fetchedAt: clock.now(), expiresAt: new Date(clock.now().getTime() + DAY), httpStatus: 200, body: GREENHOUSE });
  });

  test.each([
    [404, 'not found'],
    [410, 'gone'],
    [401, 'unauthorized (RFC 9309 §2.3.1.3: unavailable)'],
    [403, 'forbidden (RFC 9309 §2.3.1.3: unavailable)'],
    [400, 'bad request'],
    [451, 'unavailable for legal reasons'],
  ])('%s (%s): no rules, allow all, cached like a 2xx', async (status) => {
    const script = scripted({ [HOST]: ok('<html>nope</html>', status) });
    const { check, store, clock } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(await check(url(HOST, '/embed/x'))).toEqual({ kind: 'allowed' });
    expect(script.hostCalls(HOST)).toBe(1);
    // The body is NOT kept for a 4xx: it says nothing about rules.
    expect(await store.get(HOST)).toEqual({ host: HOST, fetchedAt: clock.now(), expiresAt: new Date(clock.now().getTime() + DAY), httpStatus: status, body: null });
  });

  test.each([
    ['429', ok('', 429)],
    ['500', ok('', 500)],
    ['502', ok('', 502)],
    ['503', ok('', 503)],
    ['504', ok('', 504)],
    ['a 301 that could not be followed', ok('', 301)],
    ['a 302', ok('', 302)],
    ['a 304', ok('', 304)],
    ['a 1xx', ok('', 199)],
    ['a network error', failed('network: ECONNRESET')],
    ['a timeout', failed('timeout: no complete response within 20000 ms')],
    ['a parked host', failed('host_unavailable (parked)')],
    ['an open breaker', failed('host_unavailable (breaker_open)')],
  ])('%s with no cached rules: refresh_failed_expired, and nothing is stored', async (_name, result) => {
    const script = scripted({ [HOST]: result });
    const { check, store } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(await store.get(HOST)).toBeNull();
  });

  test('an HTML page served with 200 is "rules" with no rules at all: allow all', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok('<!doctype html><html><body>Welcome</body></html>') }).fetchRobots);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
  });

  test('a disallow and an allow on the same host, from one cached file', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok(GREENHOUSE) }).fetchRobots);
    expect(await check(url(HOST, '/v1/boards/stripe/jobs?content=true'))).toEqual({ kind: 'allowed' });
    expect(await check(url(HOST, '/embed/job_app?for=stripe'))).toMatchObject({ kind: 'disallowed' });
  });

  test('Disallow: / blocks everything but /robots.txt itself', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok(BLOCK_ALL) }).fetchRobots);
    expect(await check(url(HOST))).toMatchObject({ kind: 'disallowed' });
    expect(await check(ROBOTS(HOST))).toEqual({ kind: 'allowed' });
  });

  test('the decision for our token beats the * group', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok('User-agent: *\nDisallow: /\n\nUser-agent: Ancora\nDisallow: /private\n') }).fetchRobots);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(await check(url(HOST, '/private/x'))).toMatchObject({ kind: 'disallowed' });
  });

  test('the host is the URL\'s own, lower-cased; the path and query decide, the fragment does not', async () => {
    const script = scripted({ [HOST]: ok('User-agent: *\nDisallow: /search?q=\n') });
    const { check, store } = gateOver(script.fetchRobots);
    expect(await check('https://BOARDS.Example.COM/search?q=cats#top')).toMatchObject({ kind: 'disallowed' });
    expect(await check('https://boards.example.com/search#q=cats')).toEqual({ kind: 'allowed' });
    expect(script.calls.map((call) => call.host)).toEqual([HOST]);
    expect((await store.get(HOST))?.host).toBe(HOST);
  });

  test('a string that is not a URL is a TypeError, not a decision', async () => {
    const script = scripted({});
    const { gate } = gateOver(script.fetchRobots);
    await expect(gate.check('nope', open().signal)).rejects.toBeInstanceOf(TypeError);
    expect(script.calls).toEqual([]);
  });

  test('a NUL in the body is dropped before it is parsed or stored', async () => {
    const { check, store } = gateOver(scripted({ [HOST]: ok('User-agent: *\u0000\nDisallow: /x\u0000y\n') }).fetchRobots);
    expect(await check(url(HOST, '/xy'))).toMatchObject({ kind: 'disallowed' });
    expect((await store.get(HOST))?.body).toBe('User-agent: *\nDisallow: /xy\n');
  });

  test('a body longer than the limit is cut to it (and at a line end) before it is stored', async () => {
    const big = `User-agent: *\nDisallow: /early\n${'# padding\n'.repeat(60_000)}Disallow: /late\n`;
    const { check, store, policy } = gateOver(scripted({ [HOST]: ok(big) }).fetchRobots);
    expect(await check(url(HOST, '/early'))).toMatchObject({ kind: 'disallowed' });
    expect(await check(url(HOST, '/late'))).toEqual({ kind: 'allowed' });
    expect(new TextEncoder().encode((await store.get(HOST))?.body ?? '').length).toBeLessThanOrEqual(policy.maxRobotsBytes);
  });
});

describe('the robots gate: the 24 h cache', () => {
  test('fresh rules answer without a request, any number of times', async () => {
    const script = scripted({ [HOST]: ok(GREENHOUSE) });
    const { check, clock } = gateOver(script.fetchRobots);
    await check(url(HOST));
    for (let n = 0; n < 6; n += 1) {
      clock.advance(3_000_000); // 50 minutes, six times: 5 h
      expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    }
    expect(script.hostCalls(HOST)).toBe(1);
  });

  test('rules in the STORE (another process wrote them) are used: no request', async () => {
    const script = scripted({ [HOST]: ok(BLOCK_ALL) });
    const store = createMemoryRobotsCacheStore();
    const { check, clock } = gateOver(script.fetchRobots, { store });
    await store.put(HOST, { host: HOST, fetchedAt: clock.now(), expiresAt: new Date(clock.now().getTime() + 3_600_000), httpStatus: 200, body: GREENHOUSE });
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(await check(url(HOST, '/embed/x'))).toMatchObject({ kind: 'disallowed' });
    expect(script.calls).toEqual([]);
  });

  test('a 4xx entry (null body) in the store means allow all, with no request', async () => {
    const script = scripted({ [HOST]: ok(BLOCK_ALL) });
    const store = createMemoryRobotsCacheStore();
    const { check, clock } = gateOver(script.fetchRobots, { store });
    await store.put(HOST, { host: HOST, fetchedAt: clock.now(), expiresAt: new Date(clock.now().getTime() + 3_600_000), httpStatus: 404, body: null });
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(script.calls).toEqual([]);
  });

  test.each([
    [DAY - 1, false],
    [DAY, true],
    [DAY + 1, true],
  ])('%s ms after the fetch: a new request is needed = %s (fresh means now < expiresAt)', async (elapsed, requests) => {
    const script = scripted({ [HOST]: ok(GREENHOUSE) });
    const { check, clock } = gateOver(script.fetchRobots);
    await check(url(HOST));
    clock.advance(elapsed);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(requests ? 2 : 1);
  });

  test('the same edges for rules that only the store holds', async () => {
    for (const [elapsed, requests] of [[DAY - 1, 0], [DAY, 1], [DAY + 1, 1]] as const) {
      const script = scripted({ [HOST]: ok(GREENHOUSE) });
      const store = createMemoryRobotsCacheStore();
      const { check, clock } = gateOver(script.fetchRobots, { store });
      await store.put(HOST, { host: HOST, fetchedAt: clock.now(), expiresAt: new Date(clock.now().getTime() + DAY), httpStatus: 200, body: GREENHOUSE });
      clock.advance(elapsed);
      await check(url(HOST));
      expect(script.hostCalls(HOST), `${elapsed} ms`).toBe(requests);
    }
  });

  test('the TTL is policy', async () => {
    const script = scripted({ [HOST]: ok(GREENHOUSE) });
    const { check, clock, store } = gateOver(script.fetchRobots, { policy: { robotsTtlMs: 60_000 } });
    await check(url(HOST));
    expect((await store.get(HOST))?.expiresAt).toEqual(new Date(clock.now().getTime() + 60_000));
    clock.advance(59_999);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(1);
    clock.advance(1);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(2);
  });

  test('a refresh replaces the rules: the new file decides', async () => {
    const script = scripted({ [HOST]: [ok(GREENHOUSE), ok(BLOCK_ALL)] });
    const { check, clock } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    clock.advance(DAY);
    expect(await check(url(HOST))).toMatchObject({ kind: 'disallowed' });
  });

  test('a rule that now disallows our path is reported as disallowed on the next refresh (C2: blocked)', async () => {
    const script = scripted({ [HOST]: [ok(''), ok('User-agent: *\nDisallow: /v1/\n')] });
    const { check, clock } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    clock.advance(DAY);
    expect(await check(url(HOST))).toMatchObject({ kind: 'disallowed' });
  });

  test('two hosts are independent: their own request, their own rules, their own expiry', async () => {
    const script = scripted({ [HOST]: ok(GREENHOUSE), [OTHER]: ok(BLOCK_ALL) });
    const { check, clock } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(await check(url(OTHER))).toMatchObject({ kind: 'disallowed' });
    clock.advance(DAY - 1);
    await check(url(HOST));
    await check(url(OTHER));
    expect(script.hostCalls(HOST)).toBe(1);
    expect(script.hostCalls(OTHER)).toBe(1);
  });

  test('a store that fails to read or write is an exception for the caller, not a decision', async () => {
    const broken: RobotsCacheStore = { get: async () => Promise.reject(new Error('db down')), put: async () => undefined };
    const { gate } = gateOver(scripted({ [HOST]: ok(GREENHOUSE) }).fetchRobots, { store: broken });
    await expect(gate.check(url(HOST), open().signal)).rejects.toThrow('db down');
    const cannotWrite: RobotsCacheStore = { get: async () => null, put: async () => Promise.reject(new Error('read-only')) };
    const second = gateOver(scripted({ [HOST]: ok(GREENHOUSE) }).fetchRobots, { store: cannotWrite });
    await expect(second.gate.check(url(HOST), open().signal)).rejects.toThrow('read-only');
    // And a later check is not stuck behind the failed one.
    await expect(second.gate.check(url(HOST), open().signal)).rejects.toThrow('read-only');
  });

  test('the store is not read again while the rules are fresh in this process', async () => {
    let reads = 0;
    const inner = createMemoryRobotsCacheStore();
    const counting: RobotsCacheStore = { get: (host) => (reads += 1, inner.get(host)), put: (host, entry) => inner.put(host, entry) };
    const { check } = gateOver(scripted({ [HOST]: ok(GREENHOUSE) }).fetchRobots, { store: counting });
    for (let n = 0; n < 5; n += 1) await check(url(HOST));
    expect(reads).toBe(1);
  });
});

describe('the robots gate: a failed refresh with expired rules (no stale-while-error)', () => {
  const expiredEntry = (clock: { now(): Date }): RobotsCacheEntry => ({
    host: HOST,
    fetchedAt: new Date(clock.now().getTime() - DAY - 1_000),
    expiresAt: new Date(clock.now().getTime() - 1_000),
    httpStatus: 200,
    body: GREENHOUSE,
  });

  test('expired rules plus a failed refresh: refresh_failed_expired, the old rules are NOT used', async () => {
    const script = scripted({ [HOST]: failed('HTTP 503') });
    const store = createMemoryRobotsCacheStore();
    const { check, clock } = gateOver(script.fetchRobots, { store });
    await store.put(HOST, expiredEntry(clock));
    // Allowed under the old rules, still deferred: nothing stale is trusted.
    expect(await check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(script.hostCalls(HOST)).toBe(1);
    // The expired entry stays in the store, untouched, for a later refresh to replace.
    expect((await store.get(HOST))?.body).toBe(GREENHOUSE);
  });

  test('the failure is remembered for 5 minutes: the other boards of the host do not ask again', async () => {
    const script = scripted({ [HOST]: failed() });
    const { check, clock } = gateOver(script.fetchRobots);
    for (let n = 0; n < 6; n += 1) expect(await check(url(HOST, `/v1/boards/b${n}/jobs`))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(script.hostCalls(HOST)).toBe(1);
    clock.advance(FIVE_MIN - 1);
    expect(await check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(script.hostCalls(HOST)).toBe(1);
  });

  test('at exactly 5 minutes the next check asks again', async () => {
    const script = scripted({ [HOST]: [failed(), ok(GREENHOUSE)] });
    const { check, clock } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    clock.advance(FIVE_MIN);
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(script.hostCalls(HOST)).toBe(2);
  });

  test('a retry that fails again is remembered for another 5 minutes', async () => {
    const script = scripted({ [HOST]: failed() });
    const { check, clock } = gateOver(script.fetchRobots);
    await check(url(HOST));
    clock.advance(FIVE_MIN);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(2);
    clock.advance(FIVE_MIN - 1);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(2);
    clock.advance(1);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(3);
  });

  test('the backoff is policy', async () => {
    const script = scripted({ [HOST]: failed() });
    const { check, clock } = gateOver(script.fetchRobots, { policy: { robotsFailureBackoffMs: 1_000 } });
    await check(url(HOST));
    clock.advance(999);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(1);
    clock.advance(1);
    await check(url(HOST));
    expect(script.hostCalls(HOST)).toBe(2);
  });

  test('the memory is per host: a failing host does not shield, or block, another', async () => {
    const script = scripted({ [HOST]: failed(), [OTHER]: ok(GREENHOUSE) });
    const { check } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(await check(url(OTHER))).toEqual({ kind: 'allowed' });
    expect(script.hostCalls(OTHER)).toBe(1);
  });

  test('a refresh that succeeds clears the memory: a later expiry fails and asks afresh', async () => {
    const script = scripted({ [HOST]: [failed(), ok(GREENHOUSE), failed()] });
    const { check, clock } = gateOver(script.fetchRobots);
    await check(url(HOST));
    clock.advance(FIVE_MIN);
    await check(url(HOST));
    clock.advance(DAY);
    expect(await check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(script.hostCalls(HOST)).toBe(3);
  });

  test('rules another process stored in the meantime beat the memory of our failure', async () => {
    const script = scripted({ [HOST]: failed() });
    const store = createMemoryRobotsCacheStore();
    const { check, clock } = gateOver(script.fetchRobots, { store });
    expect(await check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    await store.put(HOST, { host: HOST, fetchedAt: clock.now(), expiresAt: new Date(clock.now().getTime() + DAY), httpStatus: 200, body: GREENHOUSE });
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(script.hostCalls(HOST)).toBe(1);
  });

  test('the decision says what failed, for the run summary', async () => {
    const { check } = gateOver(scripted({ [HOST]: failed('timeout: no complete response within 20000 ms') }).fetchRobots);
    const decision = await check(url(HOST));
    expect(decision).toMatchObject({ kind: 'refresh_failed_expired' });
    expect((decision as { detail?: string }).detail).toContain(HOST);
    expect((decision as { detail?: string }).detail).toContain('timeout');
  });
});

describe('the robots gate: Crawl-delay is reported as stated (guardedFetch honours it: J103 O2, row D7c)', () => {
  test('a stated delay rides on the decision, allowed or disallowed, and changes nothing else', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok('User-agent: *\nCrawl-delay: 2\nDisallow: /x\n') }).fetchRobots);
    const allowed = await check(url(HOST, '/y'));
    expect(allowed).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 2 });
    expect((allowed as { detail?: string }).detail).toContain('Crawl-delay: 2');
    const blocked = await check(url(HOST, '/x'));
    expect(blocked).toMatchObject({ kind: 'disallowed', crawlDelaySeconds: 2 });
    expect((blocked as { detail?: string }).detail).toContain('Crawl-delay: 2');
  });

  test('Lever\'s real shape: Allow / and Crawl-delay: 1', async () => {
    const { check } = gateOver(scripted({ 'api.lever.co': ok('User-agent: *\nAllow: /\nCrawl-delay: 1\n') }).fetchRobots);
    expect(await check(url('api.lever.co', '/v0/postings/palantir?mode=json'))).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 1 });
  });

  test('no delay stated: the decision is exactly { kind: "allowed" }', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok(GREENHOUSE) }).fetchRobots);
    expect(await check(url(HOST))).toStrictEqual({ kind: 'allowed' });
  });

  test('the detail says what will be honoured: the stated delay, or the cap when it is above it', async () => {
    const detail = async (body: string, policy: Partial<EtiquettePolicy> = {}) => {
      const { check } = gateOver(scripted({ [HOST]: ok(body) }).fetchRobots, { policy });
      return (await check(url(HOST)) as { detail?: string }).detail;
    };
    expect(await detail('User-agent: *\nCrawl-delay: 1\n')).toBe(`${HOST} states Crawl-delay: 1 s (honoured as 1 s)`);
    expect(await detail('User-agent: *\nCrawl-delay: 0.5\n')).toBe(`${HOST} states Crawl-delay: 0.5 s (honoured as 0.5 s)`);
    expect(await detail('User-agent: *\nCrawl-delay: 30\n')).toBe(`${HOST} states Crawl-delay: 30 s (honoured as 30 s)`);
    expect(await detail('User-agent: *\nCrawl-delay: 120\n')).toBe(`${HOST} states Crawl-delay: 120 s (honoured as 30 s: capped at crawlDelayMaxSeconds 30)`);
    expect(await detail('User-agent: *\nCrawl-delay: 120\n', { crawlDelayMaxSeconds: 2 })).toBe(`${HOST} states Crawl-delay: 120 s (honoured as 2 s: capped at crawlDelayMaxSeconds 2)`);
    // D7c-5: the honoured value is the stated one rounded UP to the millisecond, and the detail says so.
    expect(await detail('User-agent: *\nCrawl-delay: 1.0004\n')).toBe(`${HOST} states Crawl-delay: 1.0004 s (honoured as 1.001 s)`);
    expect(await detail('User-agent: *\nCrawl-delay: 0.0001\n')).toBe(`${HOST} states Crawl-delay: 0.0001 s (honoured as 0.001 s)`);
    expect(await detail('User-agent: *\nCrawl-delay: 29.9999\n')).toBe(`${HOST} states Crawl-delay: 29.9999 s (honoured as 30 s)`);
    expect(await detail('User-agent: *\nCrawl-delay: 0\n')).toContain('Crawl-delay: 0 s (no gap');
    expect(await detail('User-agent: *\nCrawl-delay: 5\n', { crawlDelayMaxSeconds: 0 })).toContain('Crawl-delay: 5 s (no gap');
  });

  test('the stated delay itself is never capped or rounded on the decision: the policy applies it, the gate reports it', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok('User-agent: *\nCrawl-delay: 120\n') }).fetchRobots);
    expect(await check(url(HOST))).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 120 });
  });

  test('the delay survives every path: fresh fetch, in-process memo hit, a store hit in a new gate, and a refresh that changes it', async () => {
    const script = scripted({ [HOST]: [ok('User-agent: *\nCrawl-delay: 2\n'), ok('User-agent: *\nCrawl-delay: 7\n'), ok('User-agent: *\nAllow: /\n')] });
    const { check, clock, store, policy } = gateOver(script.fetchRobots);
    // 1. a fresh fetch.
    expect(await check(url(HOST))).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 2 });
    // 2. the memo (no store read, no request), also for another path of the same host.
    expect(await check(url(HOST, '/other'))).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 2 });
    expect(script.hostCalls(HOST)).toBe(1);
    // 3. a second gate on the same store (another process) reads it from the cache.
    const second = createRobotsGate({ store, fetchRobots: scripted({}).fetchRobots, now: clock.now, policy });
    expect(await second.check(url(HOST), open().signal)).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 2 });
    // 4. 24 h later the refresh states 7: the new value, not the memo's old one.
    clock.advance(DAY);
    expect(await check(url(HOST))).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 7 });
    expect(script.hostCalls(HOST)).toBe(2);
    // 5. a later refresh that no longer states one: exactly { kind: 'allowed' } again.
    clock.advance(DAY);
    expect(await check(url(HOST))).toStrictEqual({ kind: 'allowed' });
  });

  test('a deferred decision (refresh failed, rules expired) carries no delay: stale rules are never used', async () => {
    const script = scripted({ [HOST]: [ok('User-agent: *\nCrawl-delay: 2\n'), failed('timeout: no complete response within 20000 ms')] });
    const { check, clock } = gateOver(script.fetchRobots);
    expect(await check(url(HOST))).toMatchObject({ crawlDelaySeconds: 2 });
    clock.advance(DAY);
    const deferred = await check(url(HOST));
    expect(deferred).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(deferred).not.toHaveProperty('crawlDelaySeconds');
  });

  test('a delay in a group the gate did not pick is not ours (a group with a rule line: backlog 174, the Crawl-delay-only group merge, stays open and is not touched)', async () => {
    const { check } = gateOver(scripted({ [HOST]: ok('User-agent: googlebot\nDisallow: /x\nCrawl-delay: 9\n\nUser-agent: *\nDisallow: /embed/\n') }).fetchRobots);
    expect(await check(url(HOST))).toStrictEqual({ kind: 'allowed' });
  });

  test('a delay from the cache is reported too', async () => {
    const store = createMemoryRobotsCacheStore();
    const { check, clock } = gateOver(scripted({}).fetchRobots, { store });
    await store.put(HOST, { host: HOST, fetchedAt: clock.now(), expiresAt: new Date(clock.now().getTime() + DAY), httpStatus: 200, body: 'User-agent: *\nCrawl-delay: 3\n' });
    expect(await check(url(HOST))).toMatchObject({ kind: 'allowed', crawlDelaySeconds: 3 });
  });
});

describe('the robots gate: one request per host at a time (single flight)', () => {
  /** A fetchRobots the test answers by hand. */
  function manual() {
    const pending: { host: string; signal: AbortSignal; resolve: (result: RobotsFetchResult) => void }[] = [];
    const fetchRobots: RobotsFetcher = (host, signal) =>
      new Promise<RobotsFetchResult>((resolve) => {
        pending.push({ host, signal, resolve });
        signal.addEventListener('abort', () => resolve({ kind: 'aborted' }), { once: true });
      });
    return { fetchRobots, pending };
  }

  test('five concurrent checks for one host make ONE request, and each gets its own path\'s decision', async () => {
    const m = manual();
    const { check } = gateOver(m.fetchRobots);
    const paths = ['/v1/a', '/embed/b', '/v1/c', '/embed/d', '/v1/e'];
    const all = Promise.all(paths.map((path) => check(url(HOST, path))));
    await flush();
    expect(m.pending).toHaveLength(1);
    m.pending[0].resolve(ok(GREENHOUSE));
    expect((await all).map((decision) => decision.kind)).toEqual(['allowed', 'disallowed', 'allowed', 'disallowed', 'allowed']);
    expect(m.pending).toHaveLength(1);
  });

  test('five concurrent checks over the real store and a slow fetch: one request', async () => {
    const script = scripted({ [HOST]: ok(GREENHOUSE) });
    const { check } = gateOver(async (host, signal) => {
      await flush(5);
      return script.fetchRobots(host, signal);
    });
    await Promise.all(Array.from({ length: 5 }, () => check(url(HOST))));
    expect(script.hostCalls(HOST)).toBe(1);
  });

  test('five concurrent checks of a host that fails: one request, five refresh_failed_expired', async () => {
    const m = manual();
    const { check } = gateOver(m.fetchRobots);
    const all = Promise.all(Array.from({ length: 5 }, () => check(url(HOST))));
    await flush();
    m.pending[0].resolve(failed());
    expect((await all).map((d) => d.kind)).toEqual(Array(5).fill('refresh_failed_expired'));
    expect(m.pending).toHaveLength(1);
  });

  test('different hosts run their requests at the same time', async () => {
    const m = manual();
    const { check } = gateOver(m.fetchRobots);
    const both = Promise.all([check(url(HOST)), check(url(OTHER))]);
    await flush();
    expect(m.pending.map((p) => p.host).sort()).toEqual([HOST, OTHER].sort());
    m.pending.forEach((p) => p.resolve(ok('')));
    expect((await both).map((d) => d.kind)).toEqual(['allowed', 'allowed']);
  });

  test('a store failure reaches every waiting caller, and the next check starts a new request', async () => {
    const m = manual();
    let failWrites = true;
    const inner = createMemoryRobotsCacheStore();
    const store: RobotsCacheStore = { get: (h) => inner.get(h), put: async (h, e) => (failWrites ? Promise.reject(new Error('write failed')) : inner.put(h, e)) };
    const { gate } = gateOver(m.fetchRobots, { store });
    const results = [gate.check(url(HOST), open().signal), gate.check(url(HOST), open().signal)];
    const settled = Promise.allSettled(results);
    await flush();
    m.pending[0].resolve(ok(GREENHOUSE));
    expect((await settled).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    failWrites = false;
    const again = gate.check(url(HOST), open().signal);
    await flush();
    expect(m.pending).toHaveLength(2);
    m.pending[1].resolve(ok(GREENHOUSE));
    expect(await again).toEqual({ kind: 'allowed' });
  });

  test('a check that starts while the request is still in the store write joins, not repeats', async () => {
    const m = manual();
    let releaseWrite: () => void = () => undefined;
    const inner = createMemoryRobotsCacheStore();
    const store: RobotsCacheStore = {
      get: (h) => inner.get(h),
      put: async (h, e) => {
        await new Promise<void>((resolve) => {
          releaseWrite = resolve;
        });
        await inner.put(h, e);
      },
    };
    const { check } = gateOver(m.fetchRobots, { store });
    const first = check(url(HOST));
    await flush();
    m.pending[0].resolve(ok(GREENHOUSE));
    await flush();
    const second = check(url(HOST, '/embed/x'));
    await flush();
    releaseWrite();
    expect(await first).toEqual({ kind: 'allowed' });
    expect(await second).toMatchObject({ kind: 'disallowed' });
    expect(m.pending).toHaveLength(1);
  });
});

describe('the robots gate: abort', () => {
  function hanging() {
    const calls: { host: string; signal: AbortSignal }[] = [];
    const fetchRobots: RobotsFetcher = (host, signal) =>
      new Promise<RobotsFetchResult>((resolve) => {
        calls.push({ host, signal });
        signal.addEventListener('abort', () => resolve({ kind: 'aborted' }), { once: true });
      });
    return { fetchRobots, calls };
  }

  test('an already-aborted signal: aborted, with no request and no store read', async () => {
    const script = scripted({ [HOST]: ok(GREENHOUSE) });
    let reads = 0;
    const inner = createMemoryRobotsCacheStore();
    const { check } = gateOver(script.fetchRobots, { store: { get: (h) => (reads += 1, inner.get(h)), put: (h, e) => inner.put(h, e) } });
    const controller = open();
    controller.abort();
    expect(await check(url(HOST), controller.signal)).toEqual({ kind: 'aborted' });
    expect(script.calls).toEqual([]);
    expect(reads).toBe(0);
  });

  test('aborted while waiting for the request: aborted (never a throw), and the request is stopped', async () => {
    const h = hanging();
    const { check } = gateOver(h.fetchRobots);
    const controller = open();
    const pending = check(url(HOST), controller.signal);
    await flush();
    expect(h.calls).toHaveLength(1);
    controller.abort();
    expect(await pending).toEqual({ kind: 'aborted' });
    expect(h.calls[0].signal.aborted).toBe(true);
  });

  test('an abort is not a failure: no failure memory, the next check asks again', async () => {
    const h = hanging();
    const { check } = gateOver(h.fetchRobots);
    const controller = open();
    const pending = check(url(HOST), controller.signal);
    await flush();
    controller.abort();
    await pending;
    const again = open();
    const next = check(url(HOST), again.signal);
    await flush();
    expect(h.calls).toHaveLength(2);
    again.abort();
    expect(await next).toEqual({ kind: 'aborted' });
  });

  test('two callers share a request; one aborts, the other still gets its answer and the request goes on', async () => {
    const pendingResolve: ((r: RobotsFetchResult) => void)[] = [];
    const calls: AbortSignal[] = [];
    const fetchRobots: RobotsFetcher = (_host, signal) =>
      new Promise<RobotsFetchResult>((resolve) => {
        calls.push(signal);
        pendingResolve.push(resolve);
        signal.addEventListener('abort', () => resolve({ kind: 'aborted' }), { once: true });
      });
    const { check } = gateOver(fetchRobots);
    const a = open();
    const first = check(url(HOST), a.signal);
    const second = check(url(HOST, '/embed/x'));
    await flush();
    a.abort();
    expect(await first).toEqual({ kind: 'aborted' });
    expect(calls[0].aborted).toBe(false);
    pendingResolve[0](ok(GREENHOUSE));
    expect(await second).toMatchObject({ kind: 'disallowed' });
    expect(calls).toHaveLength(1);
  });

  test('when every caller aborts the shared request is aborted; a caller that joins it late starts a new one', async () => {
    const calls: { signal: AbortSignal; resolve: (r: RobotsFetchResult) => void }[] = [];
    const fetchRobots: RobotsFetcher = (_host, signal) =>
      new Promise<RobotsFetchResult>((resolve) => {
        calls.push({ signal, resolve });
        signal.addEventListener('abort', () => resolve({ kind: 'aborted' }), { once: true });
      });
    const { check } = gateOver(fetchRobots);
    const a = open();
    const b = open();
    const first = check(url(HOST), a.signal);
    const second = check(url(HOST), b.signal);
    await flush();
    a.abort();
    expect(calls[0].signal.aborted).toBe(false);
    b.abort();
    expect(calls[0].signal.aborted).toBe(true);
    expect(await first).toEqual({ kind: 'aborted' });
    expect(await second).toEqual({ kind: 'aborted' });
    // Someone arrives while the dead request is still unwinding: they are not given its "aborted".
    const late = check(url(HOST));
    await flush();
    expect(calls).toHaveLength(2);
    calls[1].resolve(ok(GREENHOUSE));
    expect(await late).toEqual({ kind: 'allowed' });
  });

  test('an abort that arrives after the request has finished changes nothing: the rules are used', async () => {
    const script = scripted({ [HOST]: ok(GREENHOUSE) });
    const { check } = gateOver(script.fetchRobots);
    const controller = open();
    expect(await check(url(HOST), controller.signal)).toEqual({ kind: 'allowed' });
    controller.abort();
    expect(await check(url(HOST))).toEqual({ kind: 'allowed' });
  });
});

describe('the robots gate over the real robots request (createRobotsFetcher + guardedFetch)', () => {
  function build(routes: Record<string, FakeRoute | readonly FakeRoute[]>, over: { policy?: Partial<EtiquettePolicy>; autoTimeout?: number[] } = {}) {
    const clock = fakeClock();
    const policy = makeEtiquettePolicy(over.policy);
    const permitStore = createMemoryPermitStore();
    const sleeper = autoSleeper(clock);
    const permits = countingPermits(createHostPermits({ store: permitStore, now: clock.now, sleep: sleeper, newRequestId: sequentialIds('p'), policy }));
    const breaker = createHostBreaker({ now: clock.now, policy });
    const fetcher = fakeFetch(routes);
    const timeouts = timeoutControl(over.autoTimeout);
    const guard = { breaker, policy, sleep: sleeper, timeoutSignal: timeouts.timeoutSignal };
    const fetchRobots = createRobotsFetcher({ fetch: fetcher, permits, now: clock.now, guard });
    const store = createMemoryRobotsCacheStore();
    const gate = createRobotsGate({ store, fetchRobots, now: clock.now, policy });
    const checked: string[] = [];
    const watching: RobotsGate = { check: (target, signal) => (checked.push(target), gate.check(target, signal)) };
    const ctx = fakeContext({ clock, fetch: fetcher, permits, robots: watching });
    const run = (host: string, path = '/v1/boards/acme/jobs') => guardedFetch(ctx, fakeBoard({ host }), url(host, path), undefined, guard);
    return { clock, policy, store, sleeper, permits, breaker, fetcher, timeouts, gate, ctx, run, checked, check: (target: string) => gate.check(target, open().signal) };
  }

  const robotsRoute = (host: string, route: FakeRoute | readonly FakeRoute[]) => ({ [ROBOTS(host)]: route });
  const jobs = (host: string, path = '/v1/boards/acme/jobs') => ({ [url(host, path)]: { status: 200, body: '{"jobs":[]}' } as FakeRoute });

  test('the robots request carries the User-Agent, asks for text, never auto-follows, and takes and releases a permit', async () => {
    const s = build({ ...robotsRoute(HOST, { body: GREENHOUSE }), ...jobs(HOST) });
    expect(await s.check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(s.fetcher.calls).toEqual([ROBOTS(HOST)]);
    const init = s.fetcher.inits[0]!;
    expect(init.method).toBe('GET');
    expect(new Headers(init.headers).get('user-agent')).toBe(USER_AGENT);
    expect(new Headers(init.headers).get('accept')).toContain('text/plain');
    expect(init.redirect).toBe('manual');
    expect(init.signal?.aborted).toBe(false);
    expect(s.permits.acquired).toEqual([`${HOST}#1`]);
    expect(s.permits.released).toEqual([`${HOST}#1`]);
    expect(s.permits.outstanding()).toBe(0);
    expect(s.timeouts.requested).toEqual([20_000]);
  });

  test('end to end: an adapter\'s request checks robots first, then fetches; the second one is cached', async () => {
    const s = build({ ...robotsRoute(HOST, { body: GREENHOUSE }), ...jobs(HOST), ...jobs(HOST, '/v1/boards/other/jobs') });
    expect(await s.run(HOST)).toMatchObject({ kind: 'response' });
    expect(await s.run(HOST, '/v1/boards/other/jobs')).toMatchObject({ kind: 'response' });
    expect(s.fetcher.calls).toEqual([ROBOTS(HOST), url(HOST), url(HOST, '/v1/boards/other/jobs')]);
    // No recursion: the gate heard about the two adapter URLs only, never about the robots.txt request.
    expect(s.checked).toEqual([url(HOST), url(HOST, '/v1/boards/other/jobs')]);
  });

  test('end to end: a Disallow on our path is robots_blocked, and only robots.txt was ever requested', async () => {
    const s = build({ ...robotsRoute(HOST, { body: 'User-agent: *\nDisallow: /v1/\n' }), ...jobs(HOST) });
    expect(await s.run(HOST)).toEqual({ kind: 'robots_blocked' });
    expect(s.fetcher.calls).toEqual([ROBOTS(HOST)]);
  });

  test('end to end: a robots.txt that cannot be fetched defers the board, and the second board does not ask again', async () => {
    const s = build({ ...robotsRoute(HOST, { status: 500 }), ...jobs(HOST), ...jobs(HOST, '/v1/boards/two/jobs') }, { policy: { maxRetries: 0, retryDelaysMs: [] } });
    expect(await s.run(HOST)).toEqual({ kind: 'robots_refresh_failed' });
    expect(await s.run(HOST, '/v1/boards/two/jobs')).toEqual({ kind: 'robots_refresh_failed' });
    expect(s.fetcher.calls).toEqual([ROBOTS(HOST)]);
  });

  test('the robots request uses the same retries: a 503 twice then a 200 is a success after 1 s and 3 s', async () => {
    const s = build({ ...robotsRoute(HOST, [{ status: 503 }, { status: 503 }, { body: GREENHOUSE }]), ...jobs(HOST) });
    expect(await s.check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(s.fetcher.calls).toHaveLength(3);
    expect(s.sleeper.calls).toEqual([1_000, 3_000]);
    expect(s.permits.acquired).toHaveLength(3);
    expect(s.permits.outstanding()).toBe(0);
  });

  test.each([
    ['500', { status: 500 }],
    ['503 without Retry-After (retried, then failed)', { status: 503 }],
    ['429 with Retry-After', { status: 429, headers: { 'retry-after': '120' } }],
    ['429 without Retry-After', { status: 429 }],
    ['503 with Retry-After', { status: 503, headers: { 'retry-after': '30' } }],
    ['a network error', { error: new Error('ECONNRESET') }],
    ['a TimeoutError', { error: timeoutError() }],
    ['a redirect to another host', { status: 301, headers: { location: 'https://elsewhere.example.net/robots.txt' } }],
    ['a redirect to http', { status: 301, headers: { location: `http://${HOST}/robots.txt` } }],
    ['a redirect with no Location', { status: 302 }],
  ] as const)('%s: refresh_failed_expired', async (_name, route) => {
    const s = build(robotsRoute(HOST, route));
    expect(await s.check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(await s.store.get(HOST)).toBeNull();
  });

  test('a 429 with Retry-After parks the host (the same etiquette), so robots.txt is not asked again until the park ends', async () => {
    const s = build({ ...robotsRoute(HOST, [{ status: 429, headers: { 'retry-after': '120' } }, { body: GREENHOUSE }]) });
    expect(await s.check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(s.permits.parked).toEqual([{ host: HOST, until: new Date(s.clock.now().getTime() + 120_000) }]);
    // Within the 5 minute memory nobody asks. After it, the host is still parked until 2 minutes were over: it is free again.
    s.clock.advance(FIVE_MIN);
    expect(await s.check(url(HOST))).toEqual({ kind: 'allowed' });
    expect(s.fetcher.calls).toHaveLength(2);
  });

  test('a host that is parked when robots.txt is needed: refresh_failed_expired, with nothing sent', async () => {
    const s = build(robotsRoute(HOST, { body: GREENHOUSE }));
    await s.permits.park(HOST, new Date(s.clock.now().getTime() + 90_000));
    expect(await s.check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(s.fetcher.calls).toEqual([]);
  });

  test('an open breaker: refresh_failed_expired, with nothing sent', async () => {
    const s = build(robotsRoute(HOST, { body: GREENHOUSE }));
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    expect(await s.check(url(HOST))).toMatchObject({ kind: 'refresh_failed_expired' });
    expect(s.fetcher.calls).toEqual([]);
  });

  test('a same-host redirect of robots.txt is followed (up to 3 hops)', async () => {
    const s = build({
      ...robotsRoute(HOST, { status: 301, headers: { location: '/policies/robots.txt' } }),
      [url(HOST, '/policies/robots.txt')]: { body: 'User-agent: *\nDisallow: /embed/\n' },
    });
    expect(await s.check(url(HOST, '/embed/x'))).toMatchObject({ kind: 'disallowed' });
    expect(s.fetcher.calls).toEqual([ROBOTS(HOST), url(HOST, '/policies/robots.txt')]);
  });

  test('a robots.txt of 600 KiB is cut at 500 KiB and used, not failed', async () => {
    const head = 'User-agent: *\nDisallow: /early\n';
    const body = `${head}${'# padding padding padding padding\n'.repeat(18_500)}Disallow: /late\n`;
    expect(body.length).toBeGreaterThan(600 * 1024);
    const s = build(robotsRoute(HOST, { body }));
    expect(await s.check(url(HOST, '/early'))).toMatchObject({ kind: 'disallowed' });
    expect(await s.check(url(HOST, '/late'))).toEqual({ kind: 'allowed' });
    const stored = await s.store.get(HOST);
    expect(new TextEncoder().encode(stored?.body ?? '').length).toBeLessThanOrEqual(500 * 1024);
    expect(stored?.body?.startsWith(head)).toBe(true);
  });

  /** A file of `total` bytes: our `head`, `#` filler lines, then `tail` starting at byte `tailAt`, then filler to `total`. */
  const robotsOfSize = (head: string, tail: string, tailAt: number, total: number) => {
    const filler = (bytes: number) => (bytes <= 0 ? '' : `${'#'.repeat(bytes - 1)}\n`);
    return `${head}${filler(tailAt - head.length)}${tail}${filler(total - tailAt - tail.length)}`;
  };

  test('D3b-1: a cut that falls inside an Allow: line drops that line, so the Disallow before it keeps holding', async () => {
    const head = 'User-agent: *\nDisallow: /v1/\n';
    const cap = 500 * 1024;
    // The 500 KiB cut lands after "Allow: /v1/", inside "Allow: /v1/public-docs".
    const body = robotsOfSize(head, 'Allow: /v1/public-docs\n', cap - 'Allow: /v1/'.length, 600 * 1024);
    expect(new TextEncoder().encode(body).length).toBe(600 * 1024);
    expect(body.slice(0, cap).endsWith('Allow: /v1/')).toBe(true);
    const s = build(robotsRoute(HOST, { body }));
    expect(await s.check(url(HOST, '/v1/secret'))).toMatchObject({ kind: 'disallowed' });
    expect(await s.check(url(HOST, '/v1/public-docs'))).toMatchObject({ kind: 'disallowed' });
    expect(await s.run(HOST, '/v1/secret')).toEqual({ kind: 'robots_blocked' });
    const stored = await s.store.get(HOST);
    expect(stored?.body?.includes('Allow:')).toBe(false);
    expect(stored?.body?.endsWith('\n')).toBe(true);
  });

  test('D3b-1: a cut that lands exactly on a line end keeps that line', async () => {
    const head = 'User-agent: *\nDisallow: /v1/\n';
    const cap = 500 * 1024;
    const allow = 'Allow: /v1/public-docs\n';
    const body = robotsOfSize(head, allow, cap - allow.length, 600 * 1024);
    expect(body.slice(0, cap).endsWith(allow)).toBe(true);
    const s = build(robotsRoute(HOST, { body }));
    expect(await s.check(url(HOST, '/v1/secret'))).toMatchObject({ kind: 'disallowed' });
    expect(await s.check(url(HOST, '/v1/public-docs'))).toEqual({ kind: 'allowed' });
    expect((await s.store.get(HOST))?.body?.endsWith(allow)).toBe(true);
  });

  test('D3b-1: the gate drops the partial line of a body the fetcher flags truncated, and keeps a complete one', async () => {
    const cut = scripted({ [HOST]: ok('User-agent: *\nDisallow: /v1/\nAllow: /v1/', 200, true) });
    const g1 = gateOver(cut.fetchRobots);
    expect(await g1.check(url(HOST, '/v1/secret'))).toMatchObject({ kind: 'disallowed' });
    expect((await g1.store.get(HOST))?.body).toBe('User-agent: *\nDisallow: /v1/\n');
    const whole = scripted({ [HOST]: ok('User-agent: *\nDisallow: /v1/\nAllow: /v1/public-docs\n', 200, true) });
    const g2 = gateOver(whole.fetchRobots);
    expect(await g2.check(url(HOST, '/v1/public-docs'))).toEqual({ kind: 'allowed' });
    // Not flagged: the last line has no newline and is a complete rule; it is kept.
    const plain = scripted({ [HOST]: ok('User-agent: *\nDisallow: /v1/\nAllow: /v1/public-docs') });
    const g3 = gateOver(plain.fetchRobots);
    expect(await g3.check(url(HOST, '/v1/public-docs'))).toEqual({ kind: 'allowed' });
  });

  test('an abort while the robots.txt request is out: aborted, the permit comes back', async () => {
    const s = build(robotsRoute(HOST, { hang: true }));
    const controller = open();
    const pending = s.gate.check(url(HOST), controller.signal);
    await flush();
    expect(s.permits.outstanding()).toBe(1);
    controller.abort();
    expect(await pending).toEqual({ kind: 'aborted' });
    expect(s.permits.outstanding()).toBe(0);
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
  });

  test('five boards of one host at once: one robots.txt request, five permits for the feeds', async () => {
    const routes: Record<string, FakeRoute> = { ...robotsRoute(HOST, { body: GREENHOUSE }) as Record<string, FakeRoute> };
    for (let n = 0; n < 5; n += 1) Object.assign(routes, jobs(HOST, `/v1/boards/b${n}/jobs`));
    const s = build(routes);
    const results = await Promise.all(Array.from({ length: 5 }, (_, n) => s.run(HOST, `/v1/boards/b${n}/jobs`)));
    expect(results.map((r) => r.kind)).toEqual(Array(5).fill('response'));
    expect(s.fetcher.calls.filter((call) => call === ROBOTS(HOST))).toHaveLength(1);
    expect(s.permits.outstanding()).toBe(0);
  });
});

describe('the decisions the gate can return are exactly the four of the interface', () => {
  test('allowed, disallowed, refresh_failed_expired and aborted', async () => {
    const kinds = new Set<RobotsDecision['kind']>();
    const ok1 = gateOver(scripted({ [HOST]: ok(GREENHOUSE) }).fetchRobots);
    kinds.add((await ok1.check(url(HOST))).kind);
    kinds.add((await ok1.check(url(HOST, '/embed/x'))).kind);
    kinds.add((await gateOver(scripted({ [HOST]: failed() }).fetchRobots).check(url(HOST))).kind);
    const gone = open();
    gone.abort();
    kinds.add((await ok1.check(url(HOST), gone.signal)).kind);
    expect([...kinds].sort()).toEqual(['aborted', 'allowed', 'disallowed', 'refresh_failed_expired']);
  });
});
