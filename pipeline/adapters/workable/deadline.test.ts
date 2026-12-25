// Row D27d (backlog 244e): the Workable detail loop learns what a detail really costs from the first one, as the Workday loop does. The list is ONE request, so nothing in it shows a stated Crawl-delay or a slow host;
// the loop starts from the cost model's assumed second a request and widens it from the first detail on, so it stops politely before a request the deadline would refuse. Fake clock, fake fetch whose details take
// `detailMs` of FAKE time (the wait for a stated gap included), the REAL classifier. The cases are data.
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import { DETAILS_DEFERRED_MARKER } from '../../core/classifyFetch.ts';
import { MAX_DETAILS_PER_RUN } from './adapter.ts';
import { generatedBoard, rig } from './testing/support.ts';

const SECOND = 1_000;
type Ok = Extract<FetchResult, { kind: 'ok' }>;
const parsed = (result: FetchResult) => {
  const body = (result as Ok).body;
  if (body.kind !== 'parsed') throw new Error('not parsed');
  return body;
};

/** A run with `leftMs` to its deadline on a board of `count` jobs whose every detail takes `detailMs` of fake time. */
function run(count: number, leftMs: number, detailMs: number) {
  const { routes } = generatedBoard(count);
  const base = rig({ routes });
  const start = base.clock.now().getTime();
  let detailsAsked = 0;
  const r = rig({
    routes,
    timeLeftMs: (clock) => Math.max(0, start + leftMs - clock.now().getTime()),
  });
  const inner = r.ctx.fetch;
  (r.ctx as { fetch: typeof inner }).fetch = async (input, init) => {
    if (String(input).includes('/jobs/')) {
      detailsAsked += 1;
      r.clock.advance(detailMs);
    }
    return inner(input, init);
  };
  return { r, asked: () => detailsAsked, elapsed: () => r.clock.now().getTime() - start };
}

describe('a Workable board: the cost of a detail is learned from the first one', () => {
  // [detail takes, time left, details saved]: with the assumed 1 s the slice would hold (left - 20) details; a stated Crawl-delay of 5 s or a slow host holds far fewer, and the loop stops BEFORE the request that would not fit.
  const TABLE: readonly { readonly detailMs: number; readonly leftMs: number; readonly saved: number }[] = [
    { detailMs: 1 * SECOND, leftMs: 60 * SECOND, saved: 40 }, // the assumed second: (60 - 20) / 1
    { detailMs: 5 * SECOND, leftMs: 60 * SECOND, saved: 8 }, // Crawl-delay 5: the first detail shows it; the 8th starts with 25 s left (the margin and one gap), the 9th would not
    { detailMs: 25 * SECOND, leftMs: 60 * SECOND, saved: 1 }, // a slow host: one detail, then 35 s left < 20 s + 25 s: stop
    { detailMs: 30 * SECOND, leftMs: 40 * SECOND, saved: 1 }, // the first detail is asked (nothing says it will be slow), it takes 30 s, the next does not fit
    { detailMs: 5 * SECOND, leftMs: 20 * SECOND, saved: 0 }, // under the margin and the assumed gap: not one request is sent, ZERO details
    { detailMs: 2 * SECOND, leftMs: 600 * SECOND, saved: MAX_DETAILS_PER_RUN }, // the cap is reached first
  ];

  test.each(TABLE.map((row) => [`a detail takes ${row.detailMs / SECOND} s, ${row.leftMs / SECOND} s left`, row] as const))('%s', async (_name, row) => {
    const { r, asked, elapsed } = run(150, row.leftMs, row.detailMs);
    const { result, classification } = await r.poll();
    expect(result.kind).toBe('ok'); // a polite stop, never `aborted`
    expect(parsed(result).details).toEqual({ required: row.saved, succeeded: row.saved, deferred: 150 - row.saved });
    expect(asked()).toBe(row.saved);
    expect(elapsed()).toBeLessThanOrEqual(row.leftMs); // never past the time it was given
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(classification.detail.startsWith(`${DETAILS_DEFERRED_MARKER} added=${row.saved} owed=${150 - row.saved} `)).toBe(true);
    if (row.saved === 0) expect(classification.detail).toContain('0 added this run: no progress');
  });
});
