/**
 * The due rule and the due order of `pipeline/scheduling` (`isDue`, `DUE_ORDER`), written in SQL
 * (D6, decision 3; the class rank is D15b-3). The ORDER BY is BUILT FROM `DUE_ORDER` (one term per key, in its order, in its
 * direction), so the two cannot name different keys; a parity test on a seeded population proves
 * the SQL order equals `selectDueBoards`' order.
 *
 * PRECISION BOUNDARY (known, D6-6): Postgres timestamps have microseconds, JavaScript dates
 * milliseconds. The overdue ratio is therefore computed from WHOLE MILLISECONDS
 * (`floor(epoch * 1000)`), in double precision, exactly the arithmetic of the TypeScript
 * (`(now - due) / cadence`, IEEE division of two integers below 2^53), so equal ratios tie in both
 * and the next keys decide. The parity with `selectDueBoards` is proven for timestamps with
 * millisecond precision, which is what every JavaScript writer produces (a JS `Date`, the claim's
 * own millisecond clock, the commit's timers). A value written by SQL can carry microseconds: the
 * `boards.created_at` DEFAULT does, and so can a manual or imported row. The RATIO rounds such a
 * value down to whole milliseconds (so it still agrees with the TypeScript read of the same row),
 * but the RAW predicates keep the microseconds: the due test (`next_due_at <= now`), the lease test
 * (`lease_until <= now`) and the `next_due_at` tie-break. A sub-millisecond fixture can therefore
 * order differently from the TypeScript (a row 100 µs ahead of `now` is not due in SQL, while the
 * TypeScript reads it as `now`). Nothing in the pipeline writes such values to those three
 * columns; a bulk import must write whole milliseconds there. The due test stays on the raw
 * timestamps so it can use the index.
 *
 * The cadence per tier is NEVER in the SQL text: it is a bound parameter (`$2`..`$5`, one per
 * `CADENCE_TIERS` entry), filled from the `SchedulePolicy` passed in. The tier names in the text
 * come from the fixed `CADENCE_TIERS` / `TIER_PRIORITY` constants. Pure: builds text and values.
 */
import { CADENCE_TIERS, DEFAULT_SCHEDULE_POLICY, type SchedulePolicy } from '../scheduling/policy.ts';
import { CLASS_RANK, DUE_ORDER, TIER_PRIORITY, type DueOrderKey } from '../scheduling/selectDue.ts';
import { sourceEnabledSql } from '../core/sourceEnabledSql.ts';
import { boardIdDomainSql } from './boardId.ts';
import { InvalidClaimInputError } from './errors.ts';
import { shardExpressionSql } from './shard.ts';

/** Placeholder numbers of the due query, fixed so a test can read the text. */
export const DUE_PLACEHOLDERS = {
  now: 1,
  /** `$2` to `$5`: the cadence of `CADENCE_TIERS[0]` to `CADENCE_TIERS[3]` in milliseconds. */
  cadenceFirst: 2,
  shardCount: 2 + CADENCE_TIERS.length,
  shardIndex: 3 + CADENCE_TIERS.length,
  limit: 4 + CADENCE_TIERS.length,
} as const;

const NOW = `$${DUE_PLACEHOLDERS.now}::timestamptz`;
const epochMs = (column: string): string => `floor(extract(epoch FROM ${column}) * 1000)::float8`;

/** `CASE boards.tier WHEN 'candidate' THEN $2::float8 …`: the cadence of the board's own tier, from the parameters. */
const CADENCE_SQL = `CASE boards.tier ${CADENCE_TIERS.map((tier, index) => `WHEN '${tier}' THEN $${DUE_PLACEHOLDERS.cadenceFirst + index}::float8`).join(' ')} ELSE NULL END`;

/** The CANDIDATE cadence, from its parameter: the denominator of a never-scheduled board's ratio, whatever its own tier (D6 decision 3). */
const CANDIDATE_CADENCE_SQL = `$${DUE_PLACEHOLDERS.cadenceFirst + CADENCE_TIERS.indexOf('candidate')}::float8`;

/** `CASE boards.tier WHEN 'active' THEN 0 …`: the index of the tier in `TIER_PRIORITY`. */
const PRIORITY_SQL = `CASE boards.tier ${TIER_PRIORITY.map((tier, index) => `WHEN '${tier}' THEN ${index}`).join(' ')} ELSE ${TIER_PRIORITY.length} END`;

/** `CASE boards.tier WHEN 'active' THEN 0 ...`: the class of the tier in `CLASS_RANK` (D15b-3), built from the table; a tier that is not in it (never due: `gone`) sorts last. */
const CLASS_SQL = `CASE boards.tier ${CADENCE_TIERS.map((tier) => `WHEN '${tier}' THEN ${CLASS_RANK[tier]}`).join(' ')} ELSE ${Math.max(...Object.values(CLASS_RANK)) + 1} END`;

/**
 * `overdueRatio` in SQL: a scheduled board is `(now - next_due_at) / cadence`; a never-scheduled one
 * (`next_due_at` null; the due rule guarantees `last_fetch_at` null too) is
 * `max(1, (now - created_at) / cadence of the CANDIDATE tier)` (backlog 178, decision 3). COALESCE keeps an unknown tier at 0 instead of NULL (NULL sorts FIRST in a DESC order).
 */
const RATIO_SQL = `COALESCE(CASE WHEN boards.next_due_at IS NULL THEN GREATEST(1::float8, (${epochMs(NOW)} - ${epochMs('boards.created_at')}) / ${CANDIDATE_CADENCE_SQL}) ELSE (${epochMs(NOW)} - ${epochMs('boards.next_due_at')}) / (${CADENCE_SQL}) END, 0::float8)`;

const TERM_SQL: Readonly<Record<DueOrderKey, string>> = {
  class_rank: CLASS_SQL,
  overdue_ratio: RATIO_SQL,
  tier_priority: PRIORITY_SQL,
  next_due_at: 'boards.next_due_at',
  id: 'boards.id',
};

export interface DueOrderTerm {
  readonly key: DueOrderKey;
  readonly direction: 'asc' | 'desc';
  readonly sql: string;
}

/** One ORDER BY term per `DUE_ORDER` entry, in its order and direction. A null `next_due_at` sorts first (it is "older than every date"). */
export function dueOrderTerms(): DueOrderTerm[] {
  return DUE_ORDER.map(({ key, direction }) => ({
    key,
    direction,
    sql: `${TERM_SQL[key]} ${direction === 'desc' ? 'DESC' : 'ASC'}${key === 'next_due_at' ? ' NULLS FIRST' : ''}`,
  }));
}

/**
 * The per-source OFF switch (row D27a, `ats_terms.enabled`): a board whose source is switched off is not due, so it is never claimed, never leased, never given a poll, never
 * peeked, never planned or priced and never counted as carry-over. A source with NO `ats_terms` row is enabled (the same default as the view). One indexed lookup on the primary key of a table of a
 * handful of rows. THE ONE PLACE this condition lives for the pipeline: `claimBoards`, `peekDue`, `loadPlanBoards` and `readCarryOver` all build their WHERE from `DUE_WHERE_SQL`.
 */
export const SOURCE_ENABLED_SQL = sourceEnabledSql('boards');

/** The due rule (`isDue`): an id in the claim's domain (`boardId.ts`: out-of-domain rows are never selected and never abort a batch), not gone, its source not switched off, lease free or over, and a due time reached or never scheduled. A parked board (`next_due_at` null, `last_fetch_at` set) is never due. */
export const DUE_WHERE_SQL = [
  boardIdDomainSql('boards.id'),
  `boards.tier <> 'gone'`,
  SOURCE_ENABLED_SQL,
  `(boards.lease_until IS NULL OR boards.lease_until <= ${NOW})`,
  `((boards.next_due_at IS NOT NULL AND boards.next_due_at <= ${NOW}) OR (boards.next_due_at IS NULL AND boards.last_fetch_at IS NULL))`,
].join('\n   AND ');

export interface DueQuery {
  readonly text: string;
  readonly values: unknown[];
}

/**
 * The statement that picks and LOCKS the boards a run takes: due, in this shard, in `DUE_ORDER`,
 * at most `maxBoards`, `FOR UPDATE SKIP LOCKED` (a board another claim or a commit holds is skipped,
 * never waited for). Returns the ids in order.
 */
export function buildDueQuery(args: {
  readonly now: Date;
  readonly shardCount: number;
  readonly shardIndex: number;
  readonly maxBoards: number;
  readonly schedulePolicy?: SchedulePolicy;
}): DueQuery {
  const policy = args.schedulePolicy ?? DEFAULT_SCHEDULE_POLICY;
  if (!Number.isFinite(args.now.getTime())) throw new InvalidClaimInputError('now must be a valid Date');
  const shard = shardExpressionSql('boards.id', `$${DUE_PLACEHOLDERS.shardCount}`);
  const text = [
    'SELECT boards.id::text AS id FROM boards',
    ` WHERE ${DUE_WHERE_SQL}`,
    `   AND ${shard} = $${DUE_PLACEHOLDERS.shardIndex}::numeric`,
    ` ORDER BY ${dueOrderTerms().map((term) => term.sql).join(',\n          ')}`,
    ` LIMIT $${DUE_PLACEHOLDERS.limit}::int`,
    ' FOR UPDATE OF boards SKIP LOCKED',
  ].join('\n');
  const values: unknown[] = [
    args.now.toISOString(),
    ...CADENCE_TIERS.map((tier) => policy.cadenceMs[tier]),
    args.shardCount,
    args.shardIndex,
    args.maxBoards,
  ];
  return { text, values };
}
