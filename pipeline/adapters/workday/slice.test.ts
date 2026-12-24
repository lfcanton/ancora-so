// Row D15b (C), backlog 244e: the detail slice is sized from the time the run has left. Fake clock, fake fetch, the REAL limiter (2 s spacing, or a stated Crawl-delay) and the REAL classifier.
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import { MAX_DETAILS_PER_RUN } from './adapter.ts';
import { DETAIL_TIME_MARGIN_MS, detailSliceSize, noTimeForAnother, observedGapMs, timeIsOver } from './slice.ts';
import { generatedTenant, rig, type RigOptions } from './testing/support.ts';

const MINUTE = 60_000;
type Ok = Extract<FetchResult, { kind: 'ok' }>;
const bodyOf = (result: FetchResult) => {
  const body = (result as Ok).body;
  if (body.kind !== 'parsed') throw new Error('not parsed');
  return body;
};

describe('the pure sizing', () => {
  test('no time known: the count cap alone', () => {
    expect(detailSliceSize({ timeLeftMs: undefined, gapMs: 2_000, max: 300 })).toBe(300);
  });

  test('floor((time left - 20 s) / gap), never above the cap, never below 0', () => {
    expect(detailSliceSize({ timeLeftMs: 6 * MINUTE, gapMs: 2_000, max: 300 })).toBe(170);
    expect(detailSliceSize({ timeLeftMs: 15 * MINUTE, gapMs: 2_000, max: 300 })).toBe(300);
    expect(detailSliceSize({ timeLeftMs: 15 * MINUTE, gapMs: 3_000, max: 300 })).toBe(293);
    expect(detailSliceSize({ timeLeftMs: DETAIL_TIME_MARGIN_MS, gapMs: 2_000, max: 300 })).toBe(0);
    expect(detailSliceSize({ timeLeftMs: 5_000, gapMs: 2_000, max: 300 })).toBe(0);
    expect(detailSliceSize({ timeLeftMs: Number.NaN, gapMs: 2_000, max: 300 })).toBe(0);
  });

  test('the spacing the list walk showed: the larger of ours and the observed one; one page shows nothing', () => {
    expect(observedGapMs(72_000, 37, 2_000)).toBe(2_000);
    expect(observedGapMs(108_000, 37, 2_000)).toBe(3_000);
    expect(observedGapMs(0, 1, 2_000)).toBe(2_000);
    expect(observedGapMs(500, 5, 2_000)).toBe(2_000);
  });

  test('"no time for another request" needs the margin and one gap', () => {
    expect(noTimeForAnother(undefined, 2_000)).toBe(false);
    expect(noTimeForAnother(22_000, 2_000)).toBe(false);
    expect(noTimeForAnother(21_999, 2_000)).toBe(true);
    expect(noTimeForAnother(0, 2_000)).toBe(true); // D15c-1: no time left is a STOP (the end of a slice), never "the deadline will abort"
    expect(timeIsOver(0)).toBe(true);
    expect(timeIsOver(1)).toBe(false);
    expect(timeIsOver(2_000, 2_000)).toBe(true); // the gap wait comes after the check: a request that starts needs the gap to fit
    expect(timeIsOver(undefined, 2_000)).toBe(false);
  });
});

/** A run that starts `startLeftMs` before its deadline: the deadline is a fixed instant, the time left is the fake clock's distance to it. */
function run(count: number, startLeftMs: number | undefined, extra: Partial<RigOptions> & { known?: Record<string, string> } = {}) {
  const t = generatedTenant(count);
  const start = new Date(extra.now ?? '2026-12-22T10:00:00.000Z');
  const r = rig({
    list: t.list,
    details: t.details,
    realPermits: true,
    robotsText: 'User-agent: *\nAllow: /\n',
    ...(startLeftMs === undefined ? {} : { timeLeftMs: (clock) => Math.max(0, start.getTime() + startLeftMs - clock.now().getTime()) }),
    ...extra,
    now: start,
  });
  return { r, start };
}

describe('a run that starts late', () => {
  test('6 minutes left: fewer than 300 details, deferred rather than aborted, and the slice is SAVED (a capped run, seen_only)', async () => {
    const { r, start } = run(727, 6 * MINUTE);
    const { result, classification } = await r.poll();
    const body = bodyOf(result);
    // 37 pages took 72 s of the 360: (288 - 20) / 2 = 134 details
    expect(r.fetcher.lists()).toHaveLength(37);
    expect(r.fetcher.details()).toHaveLength(134);
    expect(body.postings).toHaveLength(134);
    expect(body.details).toEqual({ required: 134, succeeded: 134, deferred: 727 - 134 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(r.clock.now().getTime() - start.getTime()).toBeLessThan(6 * MINUTE - DETAIL_TIME_MARGIN_MS + 2_000);
    expect(r.clock.now().getTime() - start.getTime()).toBeLessThan(6 * MINUTE); // inside its time
  });

  test('without the time left the same run asks for 300 details and would not fit: the failure of backlog 244e, kept as the control', async () => {
    const { r, start } = run(727, undefined);
    await r.poll();
    expect(r.fetcher.details()).toHaveLength(MAX_DETAILS_PER_RUN);
    expect(r.clock.now().getTime() - start.getTime()).toBeGreaterThan(6 * MINUTE);
  });

  test('a tenant with at most the slice owed is a normal complete run, in list order', async () => {
    const { r } = run(100, 6 * MINUTE);
    const { classification } = await r.poll();
    expect(r.fetcher.details()).toHaveLength(100);
    expect(classification).toMatchObject({ outcome: 'healthy', receiptAdvance: true });
  });

  test('no time at all (under the margin): no detail request, everything deferred, the list still saved as presence', async () => {
    const { r } = run(50, 10_000);
    const { result, classification } = await r.poll();
    expect(r.fetcher.details()).toHaveLength(0);
    expect(bodyOf(result).details).toEqual({ required: 0, succeeded: 0, deferred: 50 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
  });
});

describe('a tenant that states Crawl-delay: 3 converges', () => {
  /** Runs the tenant to its end like the runner would: each run starts with the 15 minutes of a shard budget and the `known` the earlier runs saved. */
  async function converge(count: number, budgetMs: number, robotsText: string, maxRuns = 10) {
    const known: Record<string, string> = {};
    const runs: { details: number; elapsedMs: number; outcome: string; reason: string }[] = [];
    for (let n = 1; n <= maxRuns; n += 1) {
      const { r, start } = run(count, budgetMs, { known, robotsText, now: new Date(Date.UTC(2026, 11, 22, 10, (n - 1) * 30)) });
      const startedAt = r.clock.now().getTime();
      const { result, classification } = await r.poll();
      for (const posting of bodyOf(result).postings) known[posting.externalId] = posting.revision as string;
      runs.push({ details: r.fetcher.details().length, elapsedMs: r.clock.now().getTime() - startedAt, outcome: classification.outcome, reason: classification.reason });
      void start;
      if (classification.outcome === 'healthy') break;
    }
    return { runs, known };
  }

  test('727 postings, 3 s between requests, a 15-minute budget: every run fits the budget, none is aborted, the third completes', async () => {
    const { runs, known } = await converge(727, 15 * MINUTE, 'User-agent: *\nCrawl-delay: 3\nAllow: /\n');
    for (const one of runs) expect(one.elapsedMs, JSON.stringify(one)).toBeLessThan(15 * MINUTE);
    expect(runs.map((one) => one.reason)).toEqual(['details_deferred', 'details_deferred', 'healthy']);
    expect(runs.map((one) => one.details)).toEqual([257, 257, 213]); // (900 s - the 36 gaps of 3 s of the list - 20 s) / 3 s = 257.3
    expect(Object.keys(known)).toHaveLength(727);
  });

  test('the same tenant at the 2 s default converges in the three runs of D26d-3: 300, 300, 127', async () => {
    const { runs } = await converge(727, 15 * MINUTE, 'User-agent: *\nAllow: /\n');
    expect(runs.map((one) => one.details)).toEqual([300, 300, 127]);
  });

  test('a late start (a second wave with 6 minutes left) converges in more runs, each saving what fitted', async () => {
    const { runs, known } = await converge(300, 6 * MINUTE, 'User-agent: *\nAllow: /\n');
    expect(runs.length).toBeGreaterThan(1);
    expect(runs.at(-1)?.outcome).toBe('healthy');
    for (const one of runs) expect(one.elapsedMs).toBeLessThan(6 * MINUTE);
    expect(Object.keys(known)).toHaveLength(300);
  });
});

describe('a host that is slower than the list showed', () => {
  test('the next detail is not sent when it no longer fits: the run stops politely and defers the rest', async () => {
    const t = generatedTenant(60);
    const start = new Date('2026-12-22T10:00:00.000Z');
    let clockRef: { advance(ms: number): void; now(): Date } | null = null;
    let slow = false;
    const r = rig({
      list: t.list,
      details: t.details,
      realPermits: true,
      robotsText: 'User-agent: *\nAllow: /\n',
      now: start,
      timeLeftMs: (clock) => {
        clockRef = clock;
        return Math.max(0, start.getTime() + 5 * MINUTE - clock.now().getTime());
      },
      fetch: async (input, init) => {
        const url = String(input);
        if (slow && url.includes('/job/')) clockRef?.advance(25_000); // every detail takes 25 s on top of the spacing
        else if (!slow && init?.method === 'POST') slow = true; // the list is fast, the details are not
        return (await import('./testing/support.ts')).fakeWorkday({ list: t.list, details: t.details, now: () => start }).fetch(input, init);
      },
    });
    const { result, classification } = await r.poll();
    const body = bodyOf(result);
    expect(body.postings.length).toBeGreaterThan(0);
    expect(body.postings.length).toBeLessThan(60);
    expect(body.details).toEqual({ required: body.postings.length, succeeded: body.postings.length, deferred: 60 - body.postings.length });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
    expect(r.clock.now().getTime() - start.getTime()).toBeLessThan(5 * MINUTE);
  });
});
