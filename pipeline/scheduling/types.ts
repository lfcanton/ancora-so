/**
 * Shapes of the board tier machine and the scheduler (D4). `BoardState` and `BoardPatch` use
 * EXACTLY the `boards` column names and types of `db/schema/boards.ts` (camel-cased as Drizzle
 * does); `parity.test.ts` proves it against `getTableColumns(boards)`. Nothing here imports `pg`.
 */
import { BOARD_TIERS } from '../../db/schema/boards.ts';
import type { Reason } from '../core/classifyFetch.ts';

export { BOARD_TIERS };
export type BoardTier = (typeof BOARD_TIERS)[number];

/** The columns of `boards` the tier machine reads. A row of the table, minus what it never looks at. */
export interface BoardState {
  readonly id: number;
  readonly tier: BoardTier;
  readonly nextDueAt: Date | null;
  readonly lastFetchAt: Date | null;
  readonly lastHealthyFetchAt: Date | null;
  readonly lastJobCount: number | null;
  readonly consecutiveFailures: number;
  readonly notFoundCount: number;
  readonly firstNotFoundAt: Date | null;
  readonly lastInScopeSeenAt: Date | null;
  readonly blockedByRobots: boolean;
  readonly cadenceSeconds: number | null;
  readonly createdAt: Date;
}

/** The `boards` columns a patch may set; the single list behind both the type and the parity test. */
export const PATCH_COLUMN_KEYS = [
  'tier',
  'nextDueAt',
  'lastFetchAt',
  'lastHealthyFetchAt',
  'lastJobCount',
  'consecutiveFailures',
  'notFoundCount',
  'firstNotFoundAt',
  'lastInScopeSeenAt',
  'blockedByRobots',
  'cadenceSeconds',
] as const satisfies readonly (keyof BoardState)[];
export type PatchColumnKey = (typeof PATCH_COLUMN_KEYS)[number];

/** Why a board was parked (only the tier machine parks a board by itself; a 429 park is `report: true` alone). */
export type ParkedReason = 'candidate_retries_exhausted';

/** Not columns: what the run summary and the persister read next to the columns. */
export const PATCH_META_KEYS = ['report', 'reason', 'parkedReason', 'heldByFleetGuard', 'fleetHoldNote'] as const;

/**
 * What changes on the `boards` row, and nothing else: a column whose new value equals the current
 * one is not in the patch. `{}` (no key at all) means "leave the row alone" (a `gone` board, an
 * aborted fetch). The persister (D5b, D15a) writes the columns in its one transaction.
 */
export type BoardPatch = {
  readonly [K in PatchColumnKey]?: BoardState[K];
} & {
  /** The caller must put this board in the run summary (a parked board, AC-P5). */
  readonly report?: true;
  /** The classifier's reason for the observation, for the run summary. Absent on an empty patch. */
  readonly reason?: Reason;
  /** Set together with `report` when the tier machine itself parked the board. */
  readonly parkedReason?: ParkedReason;
  /** D27b: the fleet guard held this definitive not-found observation (the board did NOT become `gone`). Set together with `fleetHoldNote`. */
  readonly heldByFleetGuard?: true;
  /** D27b: the note the fetch audit row carries when the guard held (counts, the rule, when the hold ends). */
  readonly fleetHoldNote?: string;
};

/** What the caller knows about the observation that the classifier does not (D5b, D10a). */
export interface Signals {
  /** D5b's verdict: this suspect observation completed the acceptance (3 comparable observations over 6 h). */
  readonly acceptedSuspect: boolean;
  /** The classifier (D10a) saw at least one possibly-in-scope title in this observation's postings. */
  readonly possiblyInScopeSeen: boolean;
}

/** What the scheduler needs of a board: a row of `boards` read by D6's claim query (`pipeline/claim` mirrors the due rule and `DUE_ORDER` in SQL). */
export interface DueCandidate {
  readonly id: number;
  readonly tier: BoardTier;
  readonly nextDueAt: Date | null;
  readonly lastFetchAt: Date | null;
  readonly leaseUntil: Date | null;
  /** A never-scheduled board's ratio grows with its age since this (backlog 178). */
  readonly createdAt: Date;
}
