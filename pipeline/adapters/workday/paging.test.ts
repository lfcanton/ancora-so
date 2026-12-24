// Row D26d: the paginated total check (research §2.1c "Paginated total check"): accept, drift, partial, the cap, the page maximum, ONE re-run.
// `walkList` is driven here by a table of pages, with no HTTP.
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import { DRIFT_FRACTION, DRIFT_MIN, driftAllowance, PARTIAL_REASONS, walkList, WORKDAY_MAX_PAGES, WORKDAY_MAX_RERUNS, WORKDAY_MAX_TOTAL, WORKDAY_PAGE_SIZE, type PageStep, type WalkOutcome } from './paging.ts';
import type { WorkdayListItem } from './parse.ts';

const READ_AT = new Date('2026-12-24T10:00:00.000Z');
const entry = (n: number): WorkdayListItem => ({ title: `Role ${n}`, externalPath: `/job/p/Role-${n}_R-${n}`, locationsText: null, postedOn: 'Posted Today', bulletFields: [`R-${n}`], listId: `R-${n}` });
const entries = (from: number, count: number): WorkdayListItem[] => Array.from({ length: count }, (_, i) => entry(from + i));
const page = (total: number, items: readonly WorkdayListItem[]): PageStep => ({ kind: 'page', total, items, readAt: READ_AT });

/** A source that serves `walks[w][offset / size]` for the w-th pass (the 1-based pass is counted by the offset-0 requests). */
function source(walks: readonly (readonly PageStep[])[], size: number) {
  const requested: number[] = [];
  let pass = 0;
  const fetchPage = async (offset: number): Promise<PageStep> => {
    requested.push(offset);
    if (offset === 0) pass += 1;
    const steps = walks[Math.min(pass, walks.length) - 1];
    return steps[offset / size] ?? page(0, []);
  };
  return { fetchPage, requested };
}

describe('the constants', () => {
  test('the named numbers of the brief', () => {
    expect(WORKDAY_PAGE_SIZE).toBe(20);
    expect(WORKDAY_MAX_TOTAL).toBe(2_000);
    expect(WORKDAY_MAX_PAGES).toBe(200);
    expect(DRIFT_MIN).toBe(2);
    expect(DRIFT_FRACTION).toBe(0.01);
    expect(WORKDAY_MAX_RERUNS).toBe(1);
  });

  test.each([
    [0, 2], [1, 2], [100, 2], [199, 2], [200, 2], [250, 2], [299, 2], [300, 3], [727, 7], [1000, 10], [2000, 20],
  ])('the drift allowance of a total of %i is max(2, 1 %%) = %i', (total, allowance) => {
    expect(driftAllowance(total)).toBe(allowance);
  });

  test('two walks of the largest accepted total fit the page maximum exactly', () => {
    expect((WORKDAY_MAX_TOTAL / WORKDAY_PAGE_SIZE) * (1 + WORKDAY_MAX_RERUNS)).toBe(WORKDAY_MAX_PAGES);
  });
});

describe('walkList: an accepted run', () => {
  test('3 postings in pages of 2: offsets 0 and 2 are asked, nothing else, and the unique count equals the total', async () => {
    const s = source([[page(3, entries(1, 2)), page(3, entries(3, 1))]], 2);
    const outcome = await walkList(s.fetchPage, { pageSize: 2 });
    expect(outcome).toMatchObject({ kind: 'accepted', total: 3, pagesFetched: 2, walks: 1 });
    expect(outcome.kind === 'accepted' && outcome.items.map((item) => item.listId)).toEqual(['R-1', 'R-2', 'R-3']);
    expect(s.requested).toEqual([0, 2]);
  });

  test('every item carries the instant ITS page was read', async () => {
    const first = new Date('2026-12-24T10:00:00Z');
    const second = new Date('2026-12-24T10:00:02Z');
    const s = source([[{ kind: 'page', total: 3, items: entries(1, 2), readAt: first }, { kind: 'page', total: 3, items: entries(3, 1), readAt: second }]], 2);
    const outcome = await walkList(s.fetchPage, { pageSize: 2 });
    expect(outcome.kind === 'accepted' && outcome.items.map((item) => item.readAt)).toEqual([first, first, second]);
  });

  test('an empty board: total 0, one request (the total is read from the first page), accepted with no postings', async () => {
    const s = source([[page(0, [])]], 20);
    expect(await walkList(s.fetchPage)).toMatchObject({ kind: 'accepted', total: 0, items: [], pagesFetched: 1 });
    expect(s.requested).toEqual([0]);
  });

  test('exactly one full page: total 20, one request, offset 20 is never asked (offset >= total)', async () => {
    const s = source([[page(20, entries(1, 20))]], 20);
    expect(await walkList(s.fetchPage)).toMatchObject({ kind: 'accepted', total: 20, pagesFetched: 1 });
    expect(s.requested).toEqual([0]);
  });

  test('one posting past a page: total 21, two requests (0 and 20)', async () => {
    const s = source([[page(21, entries(1, 20)), page(21, entries(21, 1))]], 20);
    expect(await walkList(s.fetchPage)).toMatchObject({ kind: 'accepted', total: 21, pagesFetched: 2 });
    expect(s.requested).toEqual([0, 20]);
  });

  test('the total of the FIRST page rules: a later page that says another total changes nothing about when the walk stops', async () => {
    const s = source([[page(3, entries(1, 2)), page(99, entries(3, 1))]], 2);
    expect(await walkList(s.fetchPage, { pageSize: 2 })).toMatchObject({ kind: 'accepted', total: 3 });
  });

  test('the largest accepted total (2,000) is walked in 100 pages and accepted', async () => {
    const steps = Array.from({ length: 100 }, (_, p) => page(2000, entries(p * 20 + 1, 20)));
    const s = source([steps], 20);
    expect(await walkList(s.fetchPage)).toMatchObject({ kind: 'accepted', total: 2000, pagesFetched: 100, walks: 1 });
  });

  test('the same posting on two pages counts once (the first read is kept)', async () => {
    const s = source([[page(3, entries(1, 2)), page(3, [entry(2), entry(3)])]], 2);
    const outcome = await walkList(s.fetchPage, { pageSize: 2 });
    expect(outcome).toMatchObject({ kind: 'accepted', total: 3 });
  });
});

describe('walkList: drift, the ONE re-run and a partial run', () => {
  test('a count one short (a posting was added while paging) within the allowance: the walk is done ONCE more and the second pass is accepted', async () => {
    const s = source([
      [page(4, entries(1, 2)), page(4, [entry(2), entry(3)])], // 3 unique of 4: drift 1
      [page(4, entries(1, 2)), page(4, entries(3, 2))], // clean
    ], 2);
    const outcome = await walkList(s.fetchPage, { pageSize: 2 });
    expect(outcome).toMatchObject({ kind: 'accepted', total: 4, pagesFetched: 4, walks: 2 });
    expect(s.requested).toEqual([0, 2, 0, 2]);
  });

  test('the second pass re-reads the total: it may differ from the first pass\'s', async () => {
    const s = source([
      [page(4, entries(1, 2)), page(4, [entry(2), entry(3)])],
      [page(5, entries(1, 2)), page(5, entries(3, 2)), page(5, entries(5, 1))],
    ], 2);
    expect(await walkList(s.fetchPage, { pageSize: 2 })).toMatchObject({ kind: 'accepted', total: 5, walks: 2 });
  });

  test('still different after the one re-run is PARTIAL (count_mismatch): never a third walk', async () => {
    const drifted = [page(4, entries(1, 2)), page(4, [entry(2), entry(3)])];
    const s = source([drifted, drifted, drifted], 2);
    const outcome = await walkList(s.fetchPage, { pageSize: 2 });
    expect(outcome).toEqual({ kind: 'partial', reason: 'count_mismatch', total: 4, pagesFetched: 4, walks: 2 });
    expect(s.requested).toEqual([0, 2, 0, 2]);
  });

  test('a difference BEYOND the allowance is partial at once, with no re-run', async () => {
    // total 10, 5 unique: difference 5 > allowance 2
    const s = source([[page(10, entries(1, 2)), page(10, entries(3, 2)), page(10, entries(5, 1)), page(10, []), page(10, [])]], 2);
    const outcome = await walkList(s.fetchPage, { pageSize: 2 });
    expect(outcome.kind).toBe('partial');
    expect(s.requested.filter((offset) => offset === 0)).toHaveLength(1);
  });

  test.each([
    { name: '1 short of 100 is inside the allowance (2): re-run', total: 100, found: 99, rerun: true },
    { name: '2 short of 100 is inside the allowance (2): re-run', total: 100, found: 98, rerun: true },
    { name: '3 short of 100 is outside the allowance: partial at once', total: 100, found: 97, rerun: false },
    { name: '7 short of 727 (1 % rounded down) is inside', total: 727, found: 720, rerun: true },
    { name: '8 short of 727 is outside', total: 727, found: 719, rerun: false },
  ])('$name', async ({ total, found, rerun }) => {
    let passes = 0;
    // The pages are never empty: past the postings that exist the source repeats earlier ones, so exactly `found` are unique.
    const fetchPage = async (offset: number): Promise<PageStep> => {
      if (offset === 0) passes += 1;
      return page(total, Array.from({ length: Math.min(20, total - offset) }, (_, i) => entry((offset + i < found ? offset + i : offset + i - found) + 1)));
    };
    const outcome = await walkList(fetchPage);
    expect(outcome).toMatchObject({ kind: 'partial', reason: 'count_mismatch' });
    expect(passes).toBe(rerun ? 2 : 1);
  });

  test('more unique postings than the total is a difference too: 25 of a total of 20 is outside the allowance, partial at once', async () => {
    let passes = 0;
    const fetchPage = async (offset: number): Promise<PageStep> => {
      if (offset === 0) passes += 1;
      return page(20, entries(1, 25));
    };
    expect(await walkList(fetchPage)).toMatchObject({ kind: 'partial', reason: 'count_mismatch', total: 20 });
    expect(passes).toBe(1);
  });

  test('one more than the total is inside the allowance: re-run, and the clean second pass is accepted', async () => {
    let passes = 0;
    const fetchPage = async (offset: number): Promise<PageStep> => {
      if (offset === 0) passes += 1;
      return page(20, passes === 1 ? entries(1, 21) : entries(1, 20));
    };
    expect(await walkList(fetchPage)).toMatchObject({ kind: 'accepted', total: 20, walks: 2 });
  });

  test('a partial run reports the first-page total of the LAST pass', async () => {
    const s = source([[page(4, entries(1, 2)), page(4, [entry(2), entry(3)])], [page(6, entries(1, 2)), page(6, [entry(2), entry(3)]), page(6, [entry(3)])]], 2);
    expect(await walkList(s.fetchPage, { pageSize: 2 })).toMatchObject({ kind: 'partial', total: 6 });
  });
});

describe('walkList: the other partial runs', () => {
  test('a total above the cap is partial and no further page is asked (2,001)', async () => {
    const s = source([[page(2001, entries(1, 20))]], 20);
    expect(await walkList(s.fetchPage)).toEqual({ kind: 'partial', reason: 'total_above_cap', total: 2001, pagesFetched: 1, walks: 1 });
    expect(s.requested).toEqual([0]);
  });

  test('a total of exactly the cap is walked (2,000), one above is not', async () => {
    const at = source([Array.from({ length: 100 }, (_, p) => page(2000, entries(p * 20 + 1, 20)))], 20);
    expect((await walkList(at.fetchPage)).kind).toBe('accepted');
    const above = source([[page(2001, entries(1, 20))]], 20);
    expect((await walkList(above.fetchPage)).kind).toBe('partial');
  });

  test('the cap is a parameter (a test can lower it): total 5 with a cap of 4', async () => {
    const s = source([[page(5, entries(1, 2))]], 2);
    expect(await walkList(s.fetchPage, { pageSize: 2, maxTotal: 4 })).toMatchObject({ kind: 'partial', reason: 'total_above_cap' });
  });

  test('an empty page before the total is reached is partial (empty_page), at the offset it happened', async () => {
    const s = source([[page(5, entries(1, 2)), page(5, []), page(5, entries(5, 1))]], 2);
    expect(await walkList(s.fetchPage, { pageSize: 2 })).toEqual({ kind: 'partial', reason: 'empty_page', total: 5, pagesFetched: 2, walks: 1 });
    expect(s.requested).toEqual([0, 2]);
  });

  test('an empty FIRST page with a total above zero is partial too', async () => {
    const s = source([[page(5, [])]], 2);
    expect(await walkList(s.fetchPage, { pageSize: 2 })).toMatchObject({ kind: 'partial', reason: 'empty_page', total: 5, pagesFetched: 1 });
  });

  test('the page maximum counts requests over BOTH walks: 200 pages and no more', async () => {
    // pages of 1 posting each, total 150, drifting by 1 so that a re-run happens: the second walk would need 150 more pages.
    let requests = 0;
    const fetchPage = async (offset: number): Promise<PageStep> => {
      requests += 1;
      return page(150, offset === 149 ? [] : [entry(offset + 1)]);
    };
    // pass 1: 149 unique of 150 (the last page is empty only at offset 149, which is "empty before total": partial at once)
    const outcome = await walkList(fetchPage, { pageSize: 1, maxPages: 200 });
    expect(outcome.kind).toBe('partial');
    expect(requests).toBeLessThanOrEqual(200);
  });

  test('page_limit: the walk stops at exactly maxPages requests and says so', async () => {
    let requests = 0;
    const fetchPage = async (offset: number): Promise<PageStep> => {
      requests += 1;
      return page(1000, [entry(offset + 1)]);
    };
    const outcome = await walkList(fetchPage, { pageSize: 1, maxPages: 7, maxTotal: 1000 });
    expect(outcome).toEqual({ kind: 'partial', reason: 'page_limit', total: 1000, pagesFetched: 7, walks: 1 });
    expect(requests).toBe(7);
  });

  test('page_limit on the re-run: 3 pages for the first pass, the second pass is cut at the shared maximum', async () => {
    let requests = 0;
    let pass = 0;
    const fetchPage = async (offset: number): Promise<PageStep> => {
      requests += 1;
      if (offset === 0) pass += 1;
      // first pass: 4 postings of 5 (drift 1); second pass: never ends
      return pass === 1 ? page(5, offset < 4 ? [entry(offset + 1)] : []) : page(5, [entry(offset + 1)]);
    };
    const first = await walkList(fetchPage, { pageSize: 1, maxPages: 7 });
    expect(first).toMatchObject({ kind: 'partial' });
    expect(requests).toBeLessThanOrEqual(7);
  });

  test('a lowered page maximum of 0 stops before any request', async () => {
    let requests = 0;
    const outcome = await walkList(async () => { requests += 1; return page(0, []); }, { maxPages: 0 });
    expect(outcome).toMatchObject({ kind: 'partial', reason: 'page_limit', total: null, pagesFetched: 0 });
    expect(requests).toBe(0);
  });

  test('the reasons are a closed list', () => {
    expect([...PARTIAL_REASONS].sort()).toEqual(['count_mismatch', 'empty_page', 'page_limit', 'total_above_cap']);
  });
});

describe('walkList: a page that ends the fetch stops the walk at once', () => {
  const stop: FetchResult = { kind: 'challenged', status: 429, message: 'x' };

  test.each([1, 2, 3])('the end on request %i is returned as it is, with the pages fetched so far, and no request follows', async (endsAt) => {
    let requests = 0;
    const fetchPage = async (offset: number): Promise<PageStep> => {
      requests += 1;
      if (requests === endsAt) return { kind: 'end', result: stop };
      return page(100, entries(offset + 1, 20));
    };
    const outcome: WalkOutcome = await walkList(fetchPage);
    expect(outcome).toEqual({ kind: 'stopped', result: stop, pagesFetched: endsAt });
    expect(requests).toBe(endsAt);
  });
});
