// Row D27d (backlog 244e, 248j): the detail loop is sized by the time a run really has, and a run that can save nothing says so. Fake clock, fake fetch, the REAL limiter (2 s spacing, or a stated
// Crawl-delay) and the REAL classifier; the time left is a function of the fake clock, exactly as the runner gives it (`FetchContext.timeLeftMs`: no new context field). The cases are DATA:
// the Crawl-delay, the time the run starts with, and what must come of it. The first-detail case (a list of one page shows no spacing) is the new part: the gap is widened from the first detail on.
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import { DETAILS_DEFERRED_MARKER } from '../../core/classifyFetch.ts';
import { MAX_DETAILS_PER_RUN } from './adapter.ts';
import { DETAIL_TIME_MARGIN_MS, widenedGapMs } from './slice.ts';
import { generatedTenant, rig, type RigOptions } from './testing/support.ts';

const MINUTE = 60_000;
const SECOND = 1_000;
type Ok = Extract<FetchResult, { kind: 'ok' }>;
const bodyOf = (result: FetchResult) => {
  const body = (result as Ok).body;
  if (body.kind !== 'parsed') throw new Error('not parsed');
  return body;
};

/** A run that starts `leftMs` before its deadline (the deadline is a fixed instant; the time left is the fake clock's distance to it), on a tenant with `crawlDelaySeconds` in its robots.txt. */
function run(count: number, leftMs: number | undefined, crawlDelaySeconds: number | null, extra: Partial<RigOptions> = {}) {
  const t = generatedTenant(count);
  const start = new Date('2026-12-26T10:00:00.000Z');
  const r = rig({
    list: t.list,
    details: t.details,
    realPermits: true,
    robotsText: `User-agent: *\n${crawlDelaySeconds === null ? '' : `Crawl-delay: ${crawlDelaySeconds}\n`}Allow: /\n`,
    ...(leftMs === undefined ? {} : { timeLeftMs: (clock) => Math.max(0, start.getTime() + leftMs - clock.now().getTime()) }),
    ...extra,
    now: start,
  });
  return { r, start, elapsed: () => r.clock.now().getTime() - start.getTime() };
}

describe('the pure widening of the gap', () => {
  test('the larger of the gap so far and what the request took, rounded up; a number that is not a duration changes nothing', () => {
    expect(widenedGapMs(2_000, 1_500)).toBe(2_000);
    expect(widenedGapMs(2_000, 2_000)).toBe(2_000);
    expect(widenedGapMs(2_000, 3_000)).toBe(3_000);
    expect(widenedGapMs(2_000, 25_000.4)).toBe(25_001);
    expect(widenedGapMs(2_000, Number.NaN)).toBe(2_000);
    expect(widenedGapMs(2_000, -5)).toBe(2_000);
  });
});

describe('a tenant of 727 postings: what a run saves for each Crawl-delay and each time left (the list first: 37 pages)', () => {
  // [crawl-delay s, time left, details saved, why it stops]. The list takes 36 gaps; the details take (time left - list - margin) / gap, never above the cap of 300.
  const TABLE: readonly { readonly crawl: number | null; readonly leftMs: number | undefined; readonly details: number; readonly stop: 'cap' | 'deadline' | 'list' }[] = [
    { crawl: null, leftMs: 60 * MINUTE, details: MAX_DETAILS_PER_RUN, stop: 'cap' }, // the cap is reached first: an hour is plenty
    { crawl: null, leftMs: 15 * MINUTE, details: MAX_DETAILS_PER_RUN, stop: 'cap' }, // a whole shard: 37 pages and 300 details are about 11 minutes
    { crawl: null, leftMs: 6 * MINUTE, details: 134, stop: 'deadline' }, // the deadline is reached first: (360 - 72 - 20) / 2
    { crawl: 3, leftMs: 15 * MINUTE, details: 257, stop: 'deadline' }, // (900 - 36 x 3 - 20) / 3
    { crawl: 5, leftMs: 15 * MINUTE, details: 140, stop: 'deadline' }, // (900 - 36 x 5 - 20) / 5
    { crawl: null, leftMs: 100 * SECOND, details: 4, stop: 'deadline' }, // (100 - 72 - 20) / 2: the list takes most of it
    { crawl: null, leftMs: 60 * SECOND, details: 0, stop: 'list' }, // the LIST alone (72 s) is longer than the time left: it stops inside the walk, nothing is saved
    { crawl: null, leftMs: 10 * SECOND, details: 0, stop: 'list' },
    { crawl: 5, leftMs: 170 * SECOND, details: 0, stop: 'list' }, // 36 gaps of 5 s are 180 s: the list does not finish
    { crawl: 5, leftMs: 3 * MINUTE, details: 0, stop: 'deadline' }, // the list just fits and leaves nothing for a detail: the whole tenant is deferred, no request after the list
  ];

  test.each(TABLE.map((row) => [`${row.crawl === null ? 'no Crawl-delay' : `Crawl-delay ${row.crawl} s`}, ${row.leftMs === undefined ? 'no time known' : `${row.leftMs / SECOND} s left`}`, row] as const))('%s', async (_name, row) => {
    const { r, start, elapsed } = run(727, row.leftMs, row.crawl);
    const { result, classification } = await r.poll();
    expect(result.kind).toBe('ok'); // never `aborted`, never an error: a polite stop
    const body = bodyOf(result);
    expect(r.fetcher.details()).toHaveLength(row.details);
    expect(body.postings).toHaveLength(row.details);
    // no run goes past the time it was given, and the last request starts with the margin to spare
    if (row.leftMs !== undefined) expect(elapsed()).toBeLessThanOrEqual(row.leftMs);
    // every one of them saved what it fetched as `details_deferred`, never `healthy`, and says what came of it
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(classification.detail.startsWith(`${DETAILS_DEFERRED_MARKER} added=${row.details} `)).toBe(true);
    if (row.details === 0) expect(classification.detail).toContain('0 added this run: no progress');
    else expect(classification.detail).toContain(`${row.details} added this run`);
    if (row.stop === 'deadline' && row.details === 0) {
      // the list is whole and nothing is left for a detail: every posting is owed, the count is exact
      expect(body.details).toEqual({ required: 0, succeeded: 0, deferred: 727 });
      expect(r.fetcher.lists()).toHaveLength(37);
      expect(classification.detail).toContain('owed=727 ');
    } else if (row.stop === 'list') {
      // the list was cut short: how many details are owed is NOT known, so the run says "at least"
      expect(body.details).toEqual({ required: 0, succeeded: 0, deferred: 1, deferredIsFloor: true });
      expect(r.fetcher.lists().length).toBeLessThan(37);
      expect(classification.detail).toMatch(/owed=1\+ /);
      expect(classification.detail).toContain('at least 1 detail(s)');
    } else {
      expect(r.fetcher.lists()).toHaveLength(37);
      expect(body.details).toEqual({ required: row.details, succeeded: row.details, deferred: 727 - row.details });
      expect(classification.detail).toContain(`owed=${727 - row.details} `);
      if (row.stop === 'cap') expect(row.details).toBe(MAX_DETAILS_PER_RUN);
    }
    void start;
  });

  test('no time known: the cap alone (a context with no `timeLeftMs`)', async () => {
    const { r } = run(727, undefined, null);
    await r.poll();
    expect(r.fetcher.details()).toHaveLength(MAX_DETAILS_PER_RUN);
  });
});

describe('a tenant of three list pages whose Crawl-delay is longer than the time left for even ONE detail', () => {
  test('50 postings, 30 s between requests, 90 s left: the list takes 60 s, 30 s remain, less than the 20 s margin and one gap: ZERO details, everything deferred, the run says there is no progress', async () => {
    const { r, elapsed } = run(50, 90 * SECOND, 30);
    const { result, classification } = await r.poll();
    expect(result.kind).toBe('ok');
    expect(r.fetcher.lists()).toHaveLength(3);
    expect(r.fetcher.details()).toHaveLength(0);
    expect(bodyOf(result).details).toEqual({ required: 0, succeeded: 0, deferred: 50 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(classification.detail).toContain('owed=50 ');
    expect(classification.detail).toContain('0 added this run: no progress');
    expect(elapsed()).toBeLessThanOrEqual(90 * SECOND);
  });

  test('the same tenant with 200 s left saves what fits: (200 - 60 - 20) / 30 = 4 details', async () => {
    const { r } = run(50, 200 * SECOND, 30);
    const { result } = await r.poll();
    expect(r.fetcher.details()).toHaveLength(4);
    expect(bodyOf(result).details).toEqual({ required: 4, succeeded: 4, deferred: 46 });
  });
});

describe('a tenant of one list page: the gap is not shown by the list, it is learned from the first detail', () => {
  // 10 postings: ONE list page, so the walk shows no spacing and the loop starts from the adapter's own 2 s. A Crawl-delay of 30 s makes every detail take 30 s.
  const TABLE: readonly { readonly crawl: number; readonly leftMs: number; readonly details: number }[] = [
    { crawl: 30, leftMs: 10 * SECOND, details: 0 }, // not even one detail fits (under the margin): ZERO details, deferred, no request is sent
    { crawl: 30, leftMs: 60 * SECOND, details: 1 }, // the first detail fits (30 s, 30 s left), the second would not: stop politely with what was fetched, nothing is lost
    { crawl: 30, leftMs: 90 * SECOND, details: 2 },
    { crawl: 5, leftMs: 60 * SECOND, details: 8 }, // five seconds between requests: 8 details in the 40 s that remain after the list and the margin
    { crawl: 5, leftMs: 5 * MINUTE, details: 10 }, // all of them, a normal complete run
  ];

  test.each(TABLE.map((row) => [`Crawl-delay ${row.crawl} s, ${row.leftMs / SECOND} s left`, row] as const))('%s', async (_name, row) => {
    const { r, elapsed } = run(10, row.leftMs, row.crawl);
    const { result, classification } = await r.poll();
    expect(result.kind).toBe('ok');
    expect(r.fetcher.details()).toHaveLength(row.details);
    expect(bodyOf(result).postings).toHaveLength(row.details);
    expect(elapsed()).toBeLessThanOrEqual(row.leftMs);
    if (row.details === 10) expect(classification).toMatchObject({ outcome: 'healthy' });
    else {
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
      expect(classification.detail.startsWith(`${DETAILS_DEFERRED_MARKER} added=${row.details} owed=${10 - row.details} `)).toBe(true);
      if (row.details === 0) expect(classification.detail).toContain('no progress');
    }
  });
});

describe('the abort signal and the margin', () => {
  test('a signal aborted while the details are fetched ends the run as `aborted`: the polite stop is for time, not for a signal', async () => {
    const controller = new AbortController();
    const t = generatedTenant(40);
    const start = new Date('2026-12-26T10:00:00.000Z');
    let detailsAsked = 0;
    const r = rig({
      list: t.list,
      details: t.details,
      realPermits: true,
      robotsText: 'User-agent: *\nAllow: /\n',
      signal: controller.signal,
      timeLeftMs: (clock) => Math.max(0, start.getTime() + 15 * MINUTE - clock.now().getTime()),
      now: start,
    });
    const inner = r.ctx.fetch;
    (r.ctx as { fetch: typeof inner }).fetch = async (input, init) => {
      if (init?.method !== 'POST' && String(input).includes('/job/')) {
        detailsAsked += 1;
        if (detailsAsked === 3) controller.abort();
      }
      return inner(input, init);
    };
    const { result } = await r.poll();
    expect(result.kind).toBe('aborted');
    expect(detailsAsked).toBeLessThanOrEqual(4);
  });

  test('the margin is the guard\'s own request budget, 20 s: the last request is never one the deadline would refuse', () => {
    expect(DETAIL_TIME_MARGIN_MS).toBe(20_000);
  });

  test('a slice that does not fit ONE more request is a zero-progress run, not a failure of the board: the board is looked at again after the short wait', async () => {
    const { r } = run(50, 21 * SECOND, null);
    const { result, classification } = await r.poll();
    expect(r.fetcher.details()).toHaveLength(0);
    expect(bodyOf(result).details).toEqual({ required: 0, succeeded: 0, deferred: 50 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', retry: { kind: 'retry_after', afterMs: 15 * MINUTE } });
    expect(classification.detail).toContain('50 detail(s) deferred to the next run; 0 added this run: no progress');
  });
});
