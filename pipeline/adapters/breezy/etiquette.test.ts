// Row D28c, the J124 conditions: W-AC2 (the tenant's own robots.txt decides the request), W-AC3 (a challenged host reads "not checked") and the polite pace (at least 2 s
// between requests to the host). The REAL robots gate, the REAL limiter over a memory permit store and a fake clock; no timer, no network. `breezy.test.ts` covers the
// answers and fixtures.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { observe } from '../../core/adapter.ts';
import { classifyFetch } from '../../core/classifyFetch.ts';
import { makePolicy } from '../../core/policy.ts';
import { fakeRobots, type FakeRoute } from '../../core/fakes.ts';
import { makeEtiquettePolicy, ROBOTS_PRODUCT_TOKEN } from '../../etiquette/policy.ts';
import { MIN_REQUEST_GAP_MS } from './adapter.ts';
import { challenge429, FEED_URL, HOST, rig, ROBOTS_URL, status, text } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const HOUR = 3_600_000;
const NOW = new Date('2026-12-26T10:00:00.000Z');
const realFeed = () => text(fixture('real-list.json'));

// ---------------------------------------------------------------------------------------------------------------------------------
// W-AC2: the tenant's own robots.txt, through the existing per-host gate
// ---------------------------------------------------------------------------------------------------------------------------------
describe('W-AC2: the tenant\'s own robots.txt decides (the REAL gate, host-pinned, 24 h cache)', () => {
  test.each([
    { name: 'the real file of the tenant (User-Agent *, an empty Disallow: everything allowed)', robots: fixture('real-robots.txt'), outcome: 'healthy', requests: 1 },
    { name: 'a file that disallows only another path', robots: 'User-agent: *\nDisallow: /jobs/\nDisallow: /admin/\n', outcome: 'healthy', requests: 1 },
    { name: 'a file that allows /json explicitly', robots: 'User-agent: *\nDisallow: /\nAllow: /json\n', outcome: 'healthy', requests: 1 },
    { name: 'a file that disallows /json', robots: 'User-agent: *\nDisallow: /json\n', outcome: 'blocked', requests: 0 },
    { name: 'a file that disallows everything', robots: 'User-agent: *\nDisallow: /\n', outcome: 'blocked', requests: 0 },
    { name: 'a file that disallows our own product token', robots: `User-agent: ${ROBOTS_PRODUCT_TOKEN}\nDisallow: /\n`, outcome: 'blocked', requests: 0 },
    { name: 'a file that disallows /j (a prefix of /json)', robots: 'User-agent: *\nDisallow: /j\n', outcome: 'blocked', requests: 0 },
  ])('$name: $outcome', async ({ robots, outcome, requests }) => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, robotsText: robots });
    const { result, classification } = await r.poll();
    expect(classification.outcome).toBe(outcome);
    expect(r.fetcher.calls).toHaveLength(requests);
    if (outcome === 'blocked') {
      // a robots block is `robots_blocked`, NEVER zero jobs: the typed block, not an empty board
      expect(result).toEqual({ kind: 'robots_blocked' });
      expect(classification).toMatchObject({ reason: 'robots_disallowed', suppressPostings: true, applyMisses: false, receiptAdvance: false, count: null });
    } else {
      expect(classification).toMatchObject({ reason: 'healthy', count: 17 });
    }
  });

  test('a tenant file that disallows /json for another agent only does not block us', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, robotsText: 'User-agent: somebot\nDisallow: /json\n\nUser-agent: *\nDisallow: /admin\n' });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy', count: 17 });
  });

  test('the tenant file is read ONCE for a whole run (the 24 h cache) and never asked about another host', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, robotsText: fixture('real-robots.txt') });
    await r.poll();
    await r.poll();
    expect(r.robotsFetches()).toBe(1);
  });

  test('the robots gate is asked about the exact feed URL', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: { [FEED_URL]: realFeed() }, robots });
    await r.poll();
    expect(robots.checked).toEqual([FEED_URL]);
    expect(ROBOTS_URL).toBe('https://mapon.breezy.hr/robots.txt');
  });

  test('a disallowed URL asks nothing else: no feed request and no permit', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, robots: fakeRobots({ kind: 'disallowed' }) });
    const { result } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(r.fetcher.calls).toEqual([]);
    expect(r.permits.acquired).toEqual([]);
  });

  test('a robots file that cannot be refreshed and has expired is a deferral, never zero jobs', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, robots: fakeRobots({ kind: 'refresh_failed_expired' }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_refresh_failed' });
    expect(classification).toMatchObject({ outcome: 'defer', reason: 'robots_refresh_failed' });
    expect(r.fetcher.calls).toEqual([]);
  });

  test('the robots.txt URL itself is never fetched by the adapter (the gate does it, once per host per day)', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, robotsText: fixture('real-robots.txt') });
    await r.poll();
    expect(r.fetcher.calls).not.toContain(ROBOTS_URL);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// W-AC3: the challenge stops the fetch, holds the host for 24 h and never reads as zero jobs
// ---------------------------------------------------------------------------------------------------------------------------------
describe('W-AC3: a challenged host reads "not checked", never zero jobs', () => {
  test('a challenge at the first request stops the fetch there: one request, no retry', async () => {
    const r = rig({ routes: { [FEED_URL]: challenge429() } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'challenged', status: 429 });
    expect(r.fetcher.calls).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged', count: null, receiptAdvance: false, applyMisses: false });
  });

  test.each([
    { name: 'a 403', route: status(403) },
    { name: 'HTML under 200', route: { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>Just a moment</html>' } as FakeRoute },
    { name: '429 + cf-mitigated', route: challenge429() },
    { name: 'an EMPTY cf-mitigated header on a 429', route: { status: 429, headers: { 'cf-mitigated': '' }, body: '' } as FakeRoute },
  ])('$name is a challenge (it holds the host)', async ({ route }) => {
    const r = rig({ routes: { [FEED_URL]: route } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'challenged' });
    expect(r.fetcher.calls).toHaveLength(1);
    expect(r.permits.parked.at(-1)).toEqual({ host: HOST, until: new Date(NOW.getTime() + 24 * HOUR) });
  });

  test('the host is parked for 24 h, through the same permit store as every other park', async () => {
    const r = rig({ routes: { [FEED_URL]: challenge429() } });
    await r.poll();
    expect(r.permits.parked.at(-1)).toEqual({ host: HOST, until: new Date(NOW.getTime() + 24 * HOUR) });
    expect(r.permits.parked.every((park) => park.host === HOST)).toBe(true);
  });

  test('the hold is the policy\'s: a fetchPolicy with another challengeHoldMs changes it (36 h here), and the classifier agrees', async () => {
    const fetchPolicy = makePolicy({ challengeHoldMs: 36 * HOUR });
    const r = rig({ routes: { [FEED_URL]: challenge429() }, fetchPolicy });
    const result = await r.adapter.fetchBoard(r.board, r.ctx);
    expect(result).toMatchObject({ kind: 'challenged' });
    expect(r.permits.parked.at(-1)).toEqual({ host: HOST, until: new Date(NOW.getTime() + 36 * HOUR) });
    expect(classifyFetch(observe(r.ctx, result), r.board, fetchPolicy).parkHost).toEqual({ host: HOST, until: new Date(NOW.getTime() + 36 * HOUR) });
  });

  test('the classification of a challenge: failed, host_challenged, the host held 24 h, the board retried after 24 h, nothing counted toward gone, not suppressed', async () => {
    const r = rig({ routes: { [FEED_URL]: challenge429() }, board: { consecutiveFailures: 1, lastJobCount: 40 } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({
      outcome: 'failed',
      reason: 'host_challenged',
      parkHost: { host: HOST, until: new Date(NOW.getTime() + 24 * HOUR) },
      notFoundCountsTowardGone: false,
      resetsNotFoundCount: false,
      suppressPostings: false,
      comparable: null,
    });
    expect(classification.retry).toEqual({ kind: 'retry_after', afterMs: 24 * HOUR, until: new Date(NOW.getTime() + 24 * HOUR) });
    expect(classification.detail).toContain('not checked');
  });

  test('with the REAL permit store: a poll inside the 24 h makes NO request (a defer, host_parked until the end of the hold), and one after it asks again', async () => {
    const r = rig({ realPermits: true, routes: { [FEED_URL]: [challenge429(), realFeed()] } });
    const first = await r.poll();
    expect(first.result).toMatchObject({ kind: 'challenged' });
    expect(r.fetcher.calls).toHaveLength(1);

    r.clock.advance(23 * HOUR);
    const inside = await r.poll();
    expect(r.fetcher.calls).toHaveLength(1); // nothing was requested
    expect(inside.result).toMatchObject({ kind: 'host_unavailable', reason: 'parked' });
    expect(inside.classification).toMatchObject({ outcome: 'defer', reason: 'host_parked' });
    expect((inside.result as { until: Date }).until).toEqual(new Date(NOW.getTime() + 24 * HOUR));

    r.clock.advance(HOUR + 1);
    const after = await r.poll();
    expect(after.classification).toMatchObject({ outcome: 'healthy', count: 17 });
  });

  test('a challenge is never a retry within the run: the same board polled three times in a row asks the host once', async () => {
    const r = rig({ realPermits: true, routes: { [FEED_URL]: challenge429() } });
    await r.poll();
    await r.poll();
    await r.poll();
    expect(r.fetcher.calls).toHaveLength(1);
  });

  test('another host is not held by this one\'s hold (the park is per host)', async () => {
    const r = rig({ realPermits: true, routes: { [FEED_URL]: challenge429() } });
    await r.poll();
    expect(await r.store.parkedUntil('other.breezy.hr', r.clock.now())).toBeNull();
    expect(await r.store.parkedUntil(HOST, r.clock.now())).toEqual(new Date(NOW.getTime() + 24 * HOUR));
  });

  test('a failing park does not turn the challenge into something else (the classifier asks the runner to park again)', async () => {
    const r = rig({ routes: { [FEED_URL]: status(403) } });
    const failing = { ...r.ctx, permits: { acquire: r.ctx.permits.acquire, park: async () => { throw new Error('store down'); } } };
    await expect(r.adapter.fetchBoard(r.board, failing)).resolves.toMatchObject({ kind: 'challenged', status: 403 });
  });

  test('a redirect, a 404 and a 500 are not challenges: the host is not held for 24 h by them', async () => {
    for (const route of [status(302, { location: `https://${HOST}/elsewhere` }), status(404), status(500)]) {
      const r = rig({ routes: { [FEED_URL]: route } });
      await r.poll();
      expect(r.permits.parked, String(route.status)).toEqual([]);
    }
  });

  test('a 429 WITHOUT cf-mitigated is the ordinary rate limit, not a 24 h challenge hold', async () => {
    const r = rig({ routes: { [FEED_URL]: status(429) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 429, retryAfterRaw: null });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'rate_limited_no_retry_after' });
    expect(r.permits.parked.every((park) => park.until.getTime() < NOW.getTime() + 24 * HOUR)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Polite rate: at least 2 s between the starts of two requests to the host, across polls
// ---------------------------------------------------------------------------------------------------------------------------------
describe('the pace: at least 2 s between the starts of two requests to the host (the larger of the permit gap and 2 s)', () => {
  test('the gap is 2,000 ms and every request asks the permit store for it', async () => {
    expect(MIN_REQUEST_GAP_MS).toBe(2_000);
    const r = rig({ routes: { [FEED_URL]: realFeed() } });
    await r.poll();
    expect(r.permits.options).toHaveLength(1);
    expect(r.permits.options.every((options) => options?.minGapMs === 2_000)).toBe(true);
  });

  test('with the REAL limiter and a fake clock: two polls of the board START exactly 2 s apart (no sleeping: the fake sleeper moves the clock)', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, realPermits: true });
    const { classification } = await r.poll();
    expect(classification.outcome).toBe('healthy');
    const second = await r.poll();
    expect(second.classification.outcome).toBe('healthy');
    expect(r.starts).toHaveLength(2);
    expect(r.starts[1]! - r.starts[0]!).toBe(2_000);
  });

  test('a robots Crawl-delay above 2 s wins (the LARGER of the two applies): 5 s', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, realPermits: true, robotsText: 'User-agent: *\nAllow: /\nCrawl-delay: 5\n' });
    await r.poll();
    await r.poll();
    expect(r.starts).toHaveLength(2);
    expect(r.starts[1]! - r.starts[0]!).toBe(5_000);
  });

  test('a robots Crawl-delay below 2 s does not lower it: 1 s asks for 2 s', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, realPermits: true, robotsText: 'User-agent: *\nAllow: /\nCrawl-delay: 1\n' });
    await r.poll();
    await r.poll();
    expect(r.starts).toHaveLength(2);
    expect(r.starts[1]! - r.starts[0]!).toBe(2_000);
  });

  test('a board over any number of polls: every request keeps the gap (three polls, 2 s apart)', async () => {
    const r = rig({ routes: { [FEED_URL]: realFeed() }, realPermits: true });
    await r.poll();
    await r.poll();
    await r.poll();
    expect(r.starts).toHaveLength(3);
    expect(r.starts.slice(1).every((at, index) => at - r.starts[index]! >= 2_000)).toBe(true);
    expect(r.starts.slice(1).map((at, index) => at - r.starts[index]!)).toEqual([2_000, 2_000]);
  });

  test('the limiter policy is the real etiquette policy (2 s gap is far inside the 30 s cap)', () => {
    expect(MIN_REQUEST_GAP_MS).toBeLessThan(makeEtiquettePolicy().crawlDelayMaxSeconds * 1_000);
  });
});
