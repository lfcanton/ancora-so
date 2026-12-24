/**
 * The figures of one freshness result (row D22, AC-F5). PURE: a function of the result alone (every age is counted from the sample's own clock, `generatedAt`).
 *
 * The headline is `open / (open + closed)` over the VERIFIED postings, with `verified n of N` beside it. An `unverifiable` posting is in neither term. When fewer than 80 % of the
 * sample could be verified (40 of 50) the headline is `unavailable: too few verified (n of N)`: a percentage of a handful would read as a measurement and is not one (principle 1).
 * The 98 % target is compared in whole numbers (`open * 100 >= 98 * verified`), never through a float.
 */
import { METHODS, MIN_VERIFIED_FRACTION, REASONS, TARGET_OPEN_PERCENT, type FreshnessResult, type Method, type PostingResult, type Reason } from './types.ts';

export type Headline =
  | { readonly state: 'ok'; readonly open: number; readonly closed: number; readonly verified: number; readonly sampled: number; readonly openPercent: number; readonly targetPercent: number; readonly met: boolean }
  | { readonly state: 'unavailable'; readonly reason: string; readonly verified: number; readonly sampled: number };

export interface AtsRow {
  readonly ats: string;
  /** The methods used for this ATS (one in practice; two would mean the table changed between runs). */
  readonly methods: readonly Method[];
  readonly sampled: number;
  readonly verified: number;
  readonly open: number;
  readonly closed: number;
  readonly unverifiable: number;
  readonly byReason: Readonly<Partial<Record<Reason, number>>>;
}

/** A closed posting: the finding a human acts on. */
export interface ClosedFinding {
  readonly postingId: number;
  readonly boardId: number;
  readonly ats: string;
  readonly method: Method;
  readonly host: string;
  readonly slug: string;
  readonly externalId: string;
  /** Seconds from the posting's `last_seen_at` to the sample's clock. */
  readonly lastSeenAgeSeconds: number;
  /** Seconds from the board's `last_healthy_fetch_at` to the sample's clock. */
  readonly boardHealthyAgeSeconds: number;
}

export interface FreshnessSummary {
  readonly sampled: number;
  readonly verified: number;
  readonly open: number;
  readonly closed: number;
  readonly unverifiable: number;
  readonly byReason: Readonly<Partial<Record<Reason, number>>>;
  readonly perAts: readonly AtsRow[];
  readonly headline: Headline;
  readonly closedFindings: readonly ClosedFinding[];
}

/** How many of `sampled` must be verified for a headline: 80 %, rounded up (40 of 50). */
export const requiredVerified = (sampled: number): number => Math.ceil(sampled * MIN_VERIFIED_FRACTION - 1e-9);

export function headlineOf(open: number, closed: number, sampled: number): Headline {
  const verified = open + closed;
  if (sampled === 0) return { state: 'unavailable', reason: 'nothing was sampled: no posting was visible', verified, sampled };
  if (verified < requiredVerified(sampled)) return { state: 'unavailable', reason: `too few verified (${verified} of ${sampled})`, verified, sampled };
  return {
    state: 'ok',
    open,
    closed,
    verified,
    sampled,
    // Cut, never rounded up: a share that misses the target must not print as the target (48 of 49 is 97.9, not 98.0).
    openPercent: Math.floor((open * 1000) / verified) / 10,
    targetPercent: TARGET_OPEN_PERCENT,
    met: open * 100 >= TARGET_OPEN_PERCENT * verified,
  };
}

const bump = (counts: Partial<Record<Reason, number>>, reason: Reason): void => {
  counts[reason] = (counts[reason] ?? 0) + 1;
};
const ageSeconds = (from: string, to: string): number => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));

export function summarise(result: FreshnessResult): FreshnessSummary {
  const byReason: Partial<Record<Reason, number>> = {};
  const rows = new Map<string, { methods: Set<Method>; sampled: number; open: number; closed: number; unverifiable: number; byReason: Partial<Record<Reason, number>> }>();
  const closedFindings: ClosedFinding[] = [];
  for (const posting of result.postings) {
    let row = rows.get(posting.ats);
    if (row === undefined) {
      row = { methods: new Set(), sampled: 0, open: 0, closed: 0, unverifiable: 0, byReason: {} };
      rows.set(posting.ats, row);
    }
    row.methods.add(posting.method);
    row.sampled += 1;
    if (posting.verdict === 'open') row.open += 1;
    else if (posting.verdict === 'closed') {
      row.closed += 1;
      closedFindings.push(closedFinding(posting, result.generatedAt));
    } else {
      row.unverifiable += 1;
      if (posting.reason !== null) {
        bump(row.byReason, posting.reason);
        bump(byReason, posting.reason);
      }
    }
  }
  const perAts: AtsRow[] = [...rows]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([ats, row]) => ({
      ats,
      methods: METHODS.filter((method) => row.methods.has(method)),
      sampled: row.sampled,
      verified: row.open + row.closed,
      open: row.open,
      closed: row.closed,
      unverifiable: row.unverifiable,
      byReason: orderedReasons(row.byReason),
    }));
  const open = perAts.reduce((sum, row) => sum + row.open, 0);
  const closed = perAts.reduce((sum, row) => sum + row.closed, 0);
  const sampled = result.postings.length;
  return {
    sampled,
    verified: open + closed,
    open,
    closed,
    unverifiable: sampled - open - closed,
    byReason: orderedReasons(byReason),
    perAts,
    headline: headlineOf(open, closed, sampled),
    closedFindings: closedFindings.sort((a, b) => b.lastSeenAgeSeconds - a.lastSeenAgeSeconds || a.postingId - b.postingId),
  };
}

/** The reasons in the enum's order, so a table never depends on the order the postings came in. */
function orderedReasons(counts: Partial<Record<Reason, number>>): Partial<Record<Reason, number>> {
  const out: Partial<Record<Reason, number>> = {};
  for (const reason of REASONS) if (counts[reason] !== undefined) out[reason] = counts[reason];
  return out;
}

function closedFinding(posting: PostingResult, generatedAt: string): ClosedFinding {
  return {
    postingId: posting.postingId,
    boardId: posting.boardId,
    ats: posting.ats,
    method: posting.method,
    host: posting.host,
    slug: posting.slug,
    externalId: posting.externalId,
    lastSeenAgeSeconds: ageSeconds(posting.lastSeenAt, generatedAt),
    boardHealthyAgeSeconds: ageSeconds(posting.boardLastHealthyAt, generatedAt),
  };
}
