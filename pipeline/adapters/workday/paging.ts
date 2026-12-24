/**
 * The paginated total check of the Workday list (D26d, research §2.1c "Paginated total check"; the D7a/D8c rule "gone needs complete runs").
 * PURE apart from the injected page source: `walkList` takes `fetchPage(offset)` (the adapter's POST, or a table in a test), pages by `offset`
 * 0, 20, 40... until `offset >= total` (`total` is re-read from the FIRST page of every walk), and decides:
 *
 * - ACCEPTED: the number of UNIQUE `externalPath` equals `total`;
 * - a difference within `driftAllowance(total)` = max(2, 1 % of total) is read as postings that changed while we paged (an added posting
 *   shifts the others by one): the walk is done ONCE MORE from offset 0 in the same fetch, and still different is PARTIAL;
 * - a bigger difference is PARTIAL at once (something structural: a result cap, a short page), no second walk;
 * - PARTIAL also when `total` is above `WORKDAY_MAX_TOTAL` (the result cap of a big tenant is UNVERIFIED: about 2,000 or 10,000 by secondary
 *   sources; facet splitting is not built), when a page is empty before `total` is reached, and when the walk would need more than
 *   `WORKDAY_MAX_PAGES` pages (counted over both walks).
 * A partial run NEVER closes or hides a posting: the adapter reports it as an incomplete pagination (`failed`, `pagination_incomplete`: nothing
 * is committed but the fetch row, no miss is applied, the receipt is not renewed). Nothing here knows what a posting is about.
 */
import type { FetchResult } from '../../core/adapter.ts';
import type { WorkdayListItem } from './parse.ts';

/** The page size we ask for (`limit`): 20 is the one value seen live; anything above is UNVERIFIED (secondary sources say 400 or an empty list). */
export const WORKDAY_PAGE_SIZE = 20;
/** The largest `total` we walk: a bigger tenant is PARTIAL. UNVERIFIED cap of the endpoint (about 2,000 by one source, 10,000 by another). */
export const WORKDAY_MAX_TOTAL = 2_000;
/** The hard maximum of list pages per fetch, over both walks: 2 x 100 pages of 20 is two walks of the largest accepted total. */
export const WORKDAY_MAX_PAGES = 200;
/** The drift allowance is at least this many postings... */
export const DRIFT_MIN = 2;
/** ...or this fraction of `total`, whichever is larger (rounded down). */
export const DRIFT_FRACTION = 0.01;
/** Walks after the first one when the count differs within the drift allowance. */
export const WORKDAY_MAX_RERUNS = 1;

/** How many postings may differ between `total` and what we collected before the difference is read as postings that changed mid-run. */
export function driftAllowance(total: number): number {
  return Math.max(DRIFT_MIN, Math.floor(total * DRIFT_FRACTION));
}

export const PARTIAL_REASONS = ['total_above_cap', 'empty_page', 'page_limit', 'count_mismatch'] as const;
export type PartialReason = (typeof PARTIAL_REASONS)[number];

export interface ReadItem extends WorkdayListItem {
  /** The instant the list page that carried this posting was read: what its `postedOn` phrase is relative to. */
  readonly readAt: Date;
}

export type PageStep =
  | { readonly kind: 'page'; readonly total: number; readonly items: readonly WorkdayListItem[]; readonly readAt: Date }
  /** Anything that ends the fetch (a terminal result, an HTTP error, a challenge, a malformed or changed body). */
  | { readonly kind: 'end'; readonly result: FetchResult }
  /** D15c-1: there is no time left for another page (the end of a slice, the lease or the budget): the walk stops, and nothing it read is a result. */
  | { readonly kind: 'out_of_time' };

export type WalkOutcome =
  | { readonly kind: 'accepted'; readonly total: number; readonly items: readonly ReadItem[]; readonly pagesFetched: number; readonly walks: number }
  | { readonly kind: 'partial'; readonly reason: PartialReason; readonly total: number | null; readonly pagesFetched: number; readonly walks: number }
  | { readonly kind: 'stopped'; readonly result: FetchResult; readonly pagesFetched: number }
  /** The walk ran out of time before it had the whole list: not a partial list (that is a failure), a list the run did not finish. The adapter defers everything. */
  | { readonly kind: 'out_of_time'; readonly pagesFetched: number };

export interface WalkOptions {
  readonly pageSize?: number;
  readonly maxTotal?: number;
  readonly maxPages?: number;
}

export async function walkList(fetchPage: (offset: number) => Promise<PageStep>, options: WalkOptions = {}): Promise<WalkOutcome> {
  const pageSize = options.pageSize ?? WORKDAY_PAGE_SIZE;
  const maxTotal = options.maxTotal ?? WORKDAY_MAX_TOTAL;
  const maxPages = options.maxPages ?? WORKDAY_MAX_PAGES;
  let pagesFetched = 0;

  for (let walk = 1; walk <= 1 + WORKDAY_MAX_RERUNS; walk += 1) {
    const found = new Map<string, ReadItem>();
    let total = 0;
    for (let offset = 0; offset === 0 || offset < total; offset += pageSize) {
      if (pagesFetched >= maxPages) return { kind: 'partial', reason: 'page_limit', total: offset === 0 ? null : total, pagesFetched, walks: walk };
      const step = await fetchPage(offset);
      if (step.kind === 'out_of_time') return { kind: 'out_of_time', pagesFetched };
      pagesFetched += 1;
      if (step.kind === 'end') return { kind: 'stopped', result: step.result, pagesFetched };
      if (offset === 0) {
        total = step.total; // re-read from the first page of every walk
        if (total > maxTotal) return { kind: 'partial', reason: 'total_above_cap', total, pagesFetched, walks: walk };
      }
      if (step.items.length === 0 && offset < total) return { kind: 'partial', reason: 'empty_page', total, pagesFetched, walks: walk };
      for (const item of step.items) if (!found.has(item.externalPath)) found.set(item.externalPath, { ...item, readAt: step.readAt });
    }
    if (found.size === total) return { kind: 'accepted', total, items: [...found.values()], pagesFetched, walks: walk };
    const withinDrift = Math.abs(found.size - total) <= driftAllowance(total);
    if (!withinDrift || walk > WORKDAY_MAX_RERUNS) return { kind: 'partial', reason: 'count_mismatch', total, pagesFetched, walks: walk };
  }
  /* c8 ignore next: the loop above always returns (the last walk cannot re-run) */
  return { kind: 'partial', reason: 'count_mismatch', total: null, pagesFetched, walks: 1 + WORKDAY_MAX_RERUNS };
}
