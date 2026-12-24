/**
 * `selectDueBoards` (D4, architecture §4.4 "Sharding", contracts C2 "Shard budget", AC-P7): the
 * tier scheduler with FAIR carry-over of overdue work. PURE: `now` is an argument, the order is a
 * total order on the input, nothing is random.
 *
 * What it does NOT do (declared, not built here): claim a lease or shard by `hash(board_id) mod N`
 * (D6 does that in SQL and mirrors `DUE_ORDER`), issue `scheduled_polls` and poll ids (D6/D15a),
 * prioritise rechecks (D18). Boards that are due but do not fit the run keep their `next_due_at`
 * untouched, so they are due, and later and later in ratio, at the next run (first inside their class, D15b-3): that is the carry-over.
 *
 * Due (all of): the tier is not `gone`; the board is not leased (`leaseUntil` null or not after
 * `now`); and either `nextDueAt <= now`, or the board was never scheduled (`nextDueAt` null AND
 * `lastFetchAt` null: due now). A PARKED board (D4 decision 3: a candidate out of retries) has
 * `nextDueAt` null and `lastFetchAt` set and is never due: the pair is the marker, no new column.
 *
 * Order (`DUE_ORDER`, D15b-3): CLASS RANK first (`CLASS_RANK`: `active` 0, `watching` and `dormant` 1, `candidate` 2), then overdue ratio descending, then tier priority, then older
 * `nextDueAt`, then lower `id`. A board of a lower class number is ALWAYS taken before one of a higher number: a candidate never outranks an active board, and a board of the
 * watching and dormant class never outranks an active one, however old it is (before D15b-3 the ratio came first, and a never-scheduled candidate's ratio grows by 1 per day while
 * an active board's grows by 1 per 2 h, so a candidate A days old outranked every active board less than 2A hours overdue: with a backlog of candidates three days old the active
 * boards went past the 8 h visibility window). WITHIN a class the ratio is `(now - nextDueAt) / cadence of the board's tier`, so a weekly board one day late (ratio 0.14) never
 * outranks a 2 h board four hours late (ratio 2) of the same class, and a waiting board's ratio only grows. A never-scheduled board counts as the oldest `nextDueAt`, and its ratio is
 * `max(1, (now - createdAt) / cadence of the CANDIDATE tier)` (whatever tier it is in: a board that was never fetched is a candidate in all but name). THERE IS NO QUOTA: the class
 * only decides who goes FIRST. With spare capacity every class is claimed in the same run; under permanent overload the candidates wait, which is the intended behaviour (the boards
 * that show postings come first). `pipeline/claim` mirrors the same rule in SQL.
 */
import { DEFAULT_SCHEDULE_POLICY, type CadenceTier, type SchedulePolicy } from './policy.ts';
import type { DueCandidate } from './types.ts';

/** Tie-break between boards of the same class with the same ratio: the tier closest to the product first (active shows jobs). */
export const TIER_PRIORITY = ['active', 'watching', 'candidate', 'dormant'] as const satisfies readonly CadenceTier[];

/**
 * The class of a board in the due order (D15b-3): the lower number is taken first, whatever the overdue ratio. `watching` and `dormant` share class 1 (the ratio and then the tier
 * priority order them); a candidate is last. Keyed by `CadenceTier`, so a new tier cannot be left out. `pipeline/claim/dueSql.ts` builds its `CASE` from this table.
 */
export const CLASS_RANK = { active: 0, watching: 1, dormant: 1, candidate: 2 } as const satisfies Record<CadenceTier, number>;

/**
 * The ordering as DATA, for D6 to mirror in SQL and for a later test to compare against it. Each
 * entry is one `ORDER BY` term, most significant first. `selectDueBoards` is built from exactly
 * these keys (a test asserts the comparator table and this list name the same keys).
 */
export const DUE_ORDER = [
  { key: 'class_rank', direction: 'asc', definition: 'CLASS_RANK[tier]: active 0, watching and dormant 1, candidate 2 (D15b-3): a lower class is always first' },
  {
    key: 'overdue_ratio',
    direction: 'desc',
    definition:
      '(now - next_due_at) / cadence_ms(tier); a never-scheduled board (next_due_at and last_fetch_at both null) is max(1, (now - created_at) / cadence_ms(candidate))',
  },
  { key: 'tier_priority', direction: 'asc', definition: 'index of the tier in TIER_PRIORITY' },
  { key: 'next_due_at', direction: 'asc', definition: 'older first; null (never scheduled) sorts before every date' },
  { key: 'id', direction: 'asc', definition: 'lower id first' },
] as const;
export type DueOrderKey = (typeof DUE_ORDER)[number]['key'];

export interface DueLimits {
  /** The most boards one run takes (the shard budget, §4.4). Whole number, 0 or more. */
  readonly maxBoards: number;
}

export interface DueSelection {
  /** Taken now, in `DUE_ORDER`. */
  readonly selected: readonly DueCandidate[];
  /** Due but beyond `maxBoards`, in `DUE_ORDER`. They keep their `next_due_at` and go first next run. */
  readonly carriedOver: readonly DueCandidate[];
}

const neverScheduled = (board: DueCandidate): boolean => board.nextDueAt === null && board.lastFetchAt === null;

/** Is the board due at `now`? See the file comment for the rule. */
export function isDue(board: DueCandidate, now: Date): boolean {
  if (board.tier === 'gone') return false;
  if (board.leaseUntil !== null && board.leaseUntil.getTime() > now.getTime()) return false;
  if (board.nextDueAt === null) return board.lastFetchAt === null;
  return board.nextDueAt.getTime() <= now.getTime();
}

/**
 * How late the board is, in cadences of its own tier: 0 on time, 1 one full cadence late. A
 * never-scheduled board has no due time, so its lateness is its age since `createdAt` in cadences
 * of the CANDIDATE tier (D6 decision 3, whatever its own tier), and never less than 1 (it is due
 * now): `max(1, (now - createdAt) / cadenceMs.candidate)`.
 */
export function overdueRatio(board: DueCandidate, now: Date, policy: SchedulePolicy = DEFAULT_SCHEDULE_POLICY): number {
  if (board.tier === 'gone') return 0;
  if (neverScheduled(board)) return Math.max(1, (now.getTime() - board.createdAt.getTime()) / policy.cadenceMs.candidate);
  if (board.nextDueAt === null) return 0;
  return (now.getTime() - board.nextDueAt.getTime()) / policy.cadenceMs[board.tier];
}

interface Ranked {
  readonly board: DueCandidate;
  readonly rank: number;
  readonly ratio: number;
  readonly priority: number;
  readonly dueMs: number;
}

const COMPARE: Readonly<Record<DueOrderKey, (a: Ranked, b: Ranked) => number>> = {
  class_rank: (a, b) => a.rank - b.rank,
  overdue_ratio: (a, b) => b.ratio - a.ratio,
  tier_priority: (a, b) => a.priority - b.priority,
  next_due_at: (a, b) => (a.dueMs === b.dueMs ? 0 : a.dueMs < b.dueMs ? -1 : 1),
  id: (a, b) => a.board.id - b.board.id,
};

function compare(a: Ranked, b: Ranked): number {
  for (const { key } of DUE_ORDER) {
    const order = COMPARE[key](a, b);
    if (order !== 0) return order;
  }
  return 0;
}

/**
 * The boards due at `now`, the first `limits.maxBoards` of them selected and the rest carried
 * over. The input is never changed; equal inputs (in any order) give the same output. Throws
 * RangeError on an invalid `now` or a `maxBoards` that is not a whole number of at least 0.
 */
export function selectDueBoards(
  boards: readonly DueCandidate[],
  now: Date,
  limits: DueLimits,
  policy: SchedulePolicy = DEFAULT_SCHEDULE_POLICY,
): DueSelection {
  if (!Number.isFinite(now.getTime())) throw new RangeError('now must be a valid Date');
  if (!Number.isInteger(limits.maxBoards) || limits.maxBoards < 0) {
    throw new RangeError(`limits.maxBoards must be a whole number of at least 0, got ${limits.maxBoards}`);
  }
  const ranked: Ranked[] = boards
    .filter((board) => isDue(board, now))
    .map((board) => ({
      board,
      rank: CLASS_RANK[board.tier as CadenceTier],
      ratio: overdueRatio(board, now, policy),
      priority: TIER_PRIORITY.indexOf(board.tier as CadenceTier),
      dueMs: board.nextDueAt === null ? Number.NEGATIVE_INFINITY : board.nextDueAt.getTime(),
    }))
    .sort(compare);
  const ordered = ranked.map((item) => item.board);
  return { selected: ordered.slice(0, limits.maxBoards), carriedOver: ordered.slice(limits.maxBoards) };
}
