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
