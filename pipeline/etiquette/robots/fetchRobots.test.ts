/**
 * `createRobotsFetcher` over a fake `fetch`: what it hands the gate, in particular the `truncated`
 * flag (D3b-1): set exactly when the stream cap cut the body, so the gate can drop the partial line.
 */
import { describe, expect, test } from 'vitest';
import { fakeClock, fakeFetch, type FakeRoute } from '../../core/fakes.ts';
import { createHostBreaker } from '../breaker.ts';
import { createHostPermits } from '../limiter.ts';
import { createMemoryPermitStore } from '../memoryPermitStore.ts';
import { makeEtiquettePolicy } from '../policy.ts';
import { autoSleeper, sequentialIds, timeoutControl } from '../testing/helpers.ts';
import { createRobotsFetcher } from './fetchRobots.ts';
import { createMemoryRobotsCacheStore } from './cacheStore.ts';
import { createRobotsGate } from './gate.ts';
import { makePolicy } from '../../core/policy.ts';

const HOST = 'boards.example.com';
const CAP = 512_000;

function fetcherFor(route: FakeRoute) {
  const clock = fakeClock();
  const policy = makeEtiquettePolicy();
  const sleeper = autoSleeper(clock);
  const permits = createHostPermits({ store: createMemoryPermitStore(), now: clock.now, sleep: sleeper, newRequestId: sequentialIds('p'), policy });
  const breaker = createHostBreaker({ now: clock.now, policy });
  const fetch = fakeFetch({ [`https://${HOST}/robots.txt`]: route });
  const guard = { breaker, policy, sleep: sleeper, timeoutSignal: timeoutControl().timeoutSignal };
  return createRobotsFetcher({ fetch, permits, now: clock.now, guard });
}

describe('createRobotsFetcher: the truncated flag', () => {
  test('a body under the cap comes back whole and not truncated', async () => {
    const result = await fetcherFor({ body: 'User-agent: *\nDisallow: /x\n' })(HOST, new AbortController().signal);
    expect(result).toEqual({ kind: 'response', status: 200, body: 'User-agent: *\nDisallow: /x\n', truncated: false });
  });

  test('a body of exactly the cap is whole and not truncated', async () => {
    const body = `${'#'.repeat(CAP - 1)}\n`;
    const result = await fetcherFor({ body })(HOST, new AbortController().signal);
    expect(result).toMatchObject({ kind: 'response', status: 200, truncated: false });
    expect(result.kind === 'response' && result.body.length).toBe(CAP);
  });

  test('a body over the cap is cut at the cap and flagged truncated', async () => {
    const body = `${'#'.repeat(CAP - 1)}\nDisallow: /late\n`;
    const result = await fetcherFor({ body })(HOST, new AbortController().signal);
    expect(result).toMatchObject({ kind: 'response', status: 200, truncated: true });
    expect(result.kind === 'response' && result.body.length).toBe(CAP);
  });

  test('a non-2xx answer is not truncated', async () => {
    expect(await fetcherFor({ status: 404 })(HOST, new AbortController().signal)).toMatchObject({ kind: 'response', status: 404, truncated: false });
  });
});

describe('D26d-1: a robots.txt answer carrying cf-mitigated is a challenge: the host is held 24 h and the file is "not checked"', () => {
  const HOUR = 3_600_000;
  const URL_OF = `https://${HOST}/robots.txt`;
  const CHALLENGE: FakeRoute = { status: 429, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' }, body: '<html>Just a moment...</html>' };

  function rig(routes: FakeRoute | readonly FakeRoute[], fetchPolicy?: ReturnType<typeof makePolicy>) {
    const clock = fakeClock();
    const policy = makeEtiquettePolicy();
    const sleeper = autoSleeper(clock);
    const store = createMemoryPermitStore();
    const permits = createHostPermits({ store, now: clock.now, sleep: sleeper, newRequestId: sequentialIds('p'), policy });
    const breaker = createHostBreaker({ now: clock.now, policy });
    const fetch = fakeFetch({ [URL_OF]: routes });
    const guard = { breaker, policy, sleep: sleeper, timeoutSignal: timeoutControl().timeoutSignal, ...(fetchPolicy === undefined ? {} : { fetchPolicy }) };
    const fetcher = createRobotsFetcher({ fetch, permits, now: clock.now, guard });
    return { clock, store, fetch, fetcher, policy };
  }

  test.each([
    { name: '429 with cf-mitigated: challenge', route: CHALLENGE },
    { name: '429 with another value', route: { ...CHALLENGE, headers: { 'cf-mitigated': 'block' } } },
    { name: 'an EMPTY cf-mitigated header (present, any value)', route: { ...CHALLENGE, headers: { 'cf-mitigated': '' } } },
    { name: 'a 403', route: { ...CHALLENGE, status: 403 } },
    { name: 'a 503', route: { ...CHALLENGE, status: 503 } },
    { name: 'a 200 whose body would parse as robots (a mitigation is a mitigation: never an allow-all)', route: { status: 200, headers: { 'cf-mitigated': 'challenge' }, body: 'User-agent: *\nAllow: /\n' } },
    { name: 'a 404', route: { status: 404, headers: { 'cf-mitigated': 'challenge' } } },
  ])('$name: failed, and the host is parked for 24 h', async ({ route }) => {
    const r = rig(route);
    const result = await r.fetcher(HOST, new AbortController().signal);
    expect(result.kind).toBe('failed');
    expect(result.kind === 'failed' && result.reason).toContain('cf-mitigated');
    expect(await r.store.parkedUntil(HOST, r.clock.now())).toEqual(new Date(r.clock.now().getTime() + 24 * HOUR));
  });

  test('the hold is the policy\'s challengeHoldMs (36 h here)', async () => {
    const r = rig(CHALLENGE, makePolicy({ challengeHoldMs: 36 * HOUR }));
    await r.fetcher(HOST, new AbortController().signal);
    expect(await r.store.parkedUntil(HOST, r.clock.now())).toEqual(new Date(r.clock.now().getTime() + 36 * HOUR));
  });

  test('an answer WITHOUT cf-mitigated is unchanged: a 429 only gets the guard\'s own park (60 s), a 200 is a response', async () => {
    const limited = rig({ status: 429, headers: { 'retry-after': '300' } });
    expect(await limited.fetcher(HOST, new AbortController().signal)).toMatchObject({ kind: 'response', status: 429 });
    expect(await limited.store.parkedUntil(HOST, limited.clock.now())).toEqual(new Date(limited.clock.now().getTime() + 300_000));
    const fine = rig({ body: 'User-agent: *\nAllow: /\n' });
    expect(await fine.fetcher(HOST, new AbortController().signal)).toMatchObject({ kind: 'response', status: 200 });
    expect(await fine.store.parkedUntil(HOST, fine.clock.now())).toBeNull();
  });

  test('through the REAL gate and the permit store: after the challenge a check at +15 min, +1 h and +23 h sends NO new robots request (not one every 15 minutes); at +24 h it asks again', async () => {
    const r = rig([CHALLENGE, { body: 'User-agent: *\nAllow: /\n' }]);
    const gate = createRobotsGate({ store: createMemoryRobotsCacheStore(), fetchRobots: r.fetcher, now: r.clock.now, policy: r.policy });
    const url = `https://${HOST}/jobs`;
    const decide = async () => (await gate.check(url, new AbortController().signal)).kind;
    expect(await decide()).toBe('refresh_failed_expired'); // "not checked": never an allow
    expect(r.fetch.calls).toHaveLength(1);
    for (const minutes of [15, 15, 15, 30]) {
      r.clock.advance(minutes * 60_000);
      expect(await decide()).toBe('refresh_failed_expired');
    }
    r.clock.advance(23 * HOUR - 75 * 60_000); // the clock now reads +23 h
    expect(await decide()).toBe('refresh_failed_expired');
    expect(r.fetch.calls).toHaveLength(1); // one request in 23 hours
    r.clock.advance(HOUR + 1_000);
    expect(await decide()).toBe('allowed'); // the hold is over: asked again, and this time answered
    expect(r.fetch.calls).toHaveLength(2);
  });
});
