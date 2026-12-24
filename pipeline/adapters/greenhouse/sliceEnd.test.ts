// Row D15c fix round (Checker D15c-1): the end of a slice is a STOP. The Checker's probe: a 750-job Greenhouse candidate whose slice ends at 400 s, 1.5 s a request, ONE slow 502 that arrives when 20.5 s
// are left. Before the fix `timeLeftMs` read 0 from the end of the slice and the adapter read 0 as "the deadline will abort": it fetched on (497 requests after the end). Now: no request STARTS after the
// end, and the board returns what it fetched as `details_deferred` (seen_only: no receipt, never healthy).
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import { generatedBoard, rig, type Rig } from './testing/support.ts';

const START = new Date('2026-12-22T10:00:00.000Z');
const SECOND = 1_000;
type Ok = Extract<FetchResult, { kind: 'ok' }>;
const parsed = (result: FetchResult) => {
  const body = (result as Ok).body;
  if (body.kind !== 'parsed') throw new Error('not parsed');
  return body;
};

describe('the end of the slice stops a Greenhouse board', () => {
  test('750 jobs, the slice ends at 400 s, one 502 that takes 19 s with 20.5 s left: zero requests start after the end, the details are deferred, the board ends within the end plus the request in flight', async () => {
    const { routes } = generatedBoard(750);
    const end = START.getTime() + 400 * SECOND;
    let clock: { advance(ms: number): void; now(): Date } | null = null;
    const startedAt: number[] = [];
    let slowDone = false;
    let retried = false;
    const r: Rig = rig({
      routes,
      timeLeftMs: (c) => {
        clock = c;
        return Math.max(0, end - c.now().getTime());
      },
      fetch: async (input, init) => {
        const left = end - (clock?.now().getTime() ?? 0);
        startedAt.push(clock?.now().getTime() ?? 0);
        if (!slowDone && left <= 22 * SECOND && left > 0) {
          slowDone = true;
          retried = false;
          clock?.advance(19 * SECOND); // the slow answer: a 502 that leaves 1.5 s of the slice, so the guard's retry starts with the slice almost over
          return new Response('bad gateway', { status: 502 });
        }
        clock?.advance(slowDone && !retried ? 3 * SECOND : 1_500); // the retry of the 502 is slow too: it crosses the end of the slice
        if (slowDone) retried = true;
        return r.fetcher(input, init);
      },
    });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(slowDone).toBe(true);
    expect(startedAt.filter((at) => at >= end), 'requests that STARTED at or after the end of the slice').toEqual([]);
    expect(body.postings.length).toBeGreaterThan(100);
    expect(body.postings.length).toBeLessThan(750);
    expect(body.details).toEqual({ required: body.postings.length, succeeded: body.postings.length, deferred: 750 - body.postings.length });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(r.clock.now().getTime() - end).toBeLessThanOrEqual(20 * SECOND); // the request in flight at the end may finish: never more than the margin past it
  });

  test('a request that FAILS after the end (a timeout of the one in flight) is a polite stop with what was fetched, not a lost board', async () => {
    const { routes } = generatedBoard(60);
    const end = START.getTime() + 30 * SECOND;
    let clock: { advance(ms: number): void; now(): Date } | null = null;
    const r: Rig = rig({
      routes,
      timeLeftMs: (c) => {
        clock = c;
        return Math.max(0, end - c.now().getTime());
      },
      fetch: async (input, init) => {
        const now = clock?.now().getTime() ?? 0;
        if (now >= end - 5 * SECOND && now < end) {
          clock?.advance(10 * SECOND); // leaves the slice, answers nothing in time
          throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
        }
        clock?.advance(2 * SECOND);
        return r.fetcher(input, init);
      },
    });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings.length).toBeGreaterThan(0);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
  });
});
