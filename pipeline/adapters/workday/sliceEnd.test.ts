// Row D15c fix round (Checker D15c-1) for Workday: the end of a slice is a STOP for the list walk and for the details. Before the fix the list walk never read the time (a tenant whose list is longer than
// its slice overran it), and a passed slice end (`timeLeftMs` 0) read as "the deadline will abort" for the details.
import { describe, expect, test } from 'vitest';
import type { FetchContext, FetchLike, FetchResult } from '../../core/adapter.ts';
import { generatedTenant, rig, type Rig } from './testing/support.ts';

const START = '2026-12-22T10:00:00.000Z';
const SECOND = 1_000;
type Ok = Extract<FetchResult, { kind: 'ok' }>;
const parsed = (result: FetchResult) => {
  const body = (result as Ok).body;
  if (body.kind !== 'parsed') throw new Error('not parsed');
  return body;
};

function run(count: number, endAfterMs: number, wrap?: (inner: FetchLike, now: () => number, end: number) => FetchLike) {
  const t = generatedTenant(count);
  const end = new Date(START).getTime() + endAfterMs;
  const starts: { method: string; at: number }[] = [];
  let clockNow = (): number => new Date(START).getTime();
  const r: Rig = rig({
    list: t.list,
    details: t.details,
    realPermits: true,
    robotsText: 'User-agent: *\nAllow: /\n',
    timeLeftMs: (clock) => {
      clockNow = () => clock.now().getTime();
      return Math.max(0, end - clock.now().getTime());
    },
    fetch: async (input, init) => {
      const now = clockNow();
      starts.push({ method: (init?.method ?? 'GET').toUpperCase(), at: now });
      const inner: FetchLike = (url, i) => r.fetcher.fetch(url, i);
      return (wrap === undefined ? inner : wrap(inner, clockNow, end))(input, init);
    },
    now: START,
  });
  return { r, end, starts, ctx: r.ctx as FetchContext };
}

describe('the end of the slice stops a Workday board', () => {
  test('LIST WALK: a tenant of 727 postings (37 pages, 2 s apart) with a slice that ends at 40 s: the walk stops at the end, no list page starts after it, nothing is lost: the whole tenant is deferred', async () => {
    const { r, end, starts } = run(727, 40 * SECOND);
    const { result, classification } = await r.poll();
    expect(starts.filter((request) => request.at >= end), 'requests that STARTED at or after the end of the slice').toEqual([]);
    expect(r.fetcher.lists().length).toBeGreaterThan(5);
    expect(r.fetcher.lists().length).toBeLessThan(37);
    expect(r.fetcher.details()).toHaveLength(0);
    const body = parsed(result);
    expect(body.postings).toEqual([]);
    expect(body.details?.deferred ?? 0).toBeGreaterThan(0);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false }); // never `pagination_incomplete`: no failure count, no park, no close
    expect(r.clock.now().getTime() - end).toBeLessThanOrEqual(20 * SECOND);
  });

  test('DETAILS: 120 postings, the slice ends at 60 s, a request that starts with more than the margin left takes 40 s and ends past the end: no request starts after the end, the details already fetched are saved as deferred', async () => {
    let slow = false;
    const { r, end, starts } = run(120, 60 * SECOND, (inner, now, limit) => async (url, init) => {
      if (!slow && init?.method !== 'POST' && limit - now() <= 26 * SECOND && limit - now() > 22 * SECOND) {
        slow = true;
        r.clock.advance(40 * SECOND); // takes the request past the end of the slice
      }
      return inner(url, init);
    });
    const { result, classification } = await r.poll();
    expect(slow).toBe(true);
    expect(starts.filter((request) => request.at >= end)).toEqual([]);
    const body = parsed(result);
    expect(body.postings.length).toBeGreaterThan(0);
    expect(body.postings.length).toBeLessThan(120);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(r.clock.now().getTime() - end).toBeLessThanOrEqual(20 * SECOND);
  });
});
