/**
 * The board UPDATE of the commit (D5b decision 5): the D4 patch plus the derived suspect cache,
 * written by ONE parameterised statement built from the allow-list in `columns.ts` (never from the
 * names of the keys a patch carries). The meta keys of the patch (`reason`, `report`,
 * `parkedReason`) go into the result, not into SQL; an unknown key throws. Pure: no `pg`, no clock.
 */
import { PATCH_META_KEYS as BOARD_META_KEYS, type BoardPatch } from '../scheduling/types.ts';
import { BOARD_COLUMN_KEYS, BOARD_COLUMNS, BOARD_PATCH_COLUMNS, type BoardColumnKey } from './columns.ts';
import { toParam, type Statement } from './postingWrites.ts';

/** What the run summary needs of a board patch (decision 6): never a column. */
export interface BoardPatchMeta {
  readonly reason?: BoardPatch['reason'];
  readonly report?: true;
  readonly parkedReason?: BoardPatch['parkedReason'];
  /** D27b: the fleet guard held this observation (the board did not become `gone`). */
  readonly heldByFleetGuard?: true;
  readonly fleetHoldNote?: string;
}

export type BoardColumns = { [K in BoardColumnKey]?: unknown };

const META = new Set<string>(BOARD_META_KEYS);
const PATCH_COLUMN_SET = new Set<string>(Object.keys(BOARD_PATCH_COLUMNS));

/** Splits a D4 patch into its allow-listed columns and its meta fields. Throws on any other key. */
export function splitBoardPatch(patch: BoardPatch): { columns: BoardColumns; meta: BoardPatchMeta } {
  for (const key of Object.keys(patch)) {
    if (!PATCH_COLUMN_SET.has(key) && !META.has(key)) throw new RangeError(`the board patch carries an unknown key "${key}"`);
  }
  const columns: Record<string, unknown> = {};
  for (const key of Object.keys(BOARD_PATCH_COLUMNS)) {
    if (key in patch && (patch as Record<string, unknown>)[key] !== undefined) columns[key] = (patch as Record<string, unknown>)[key];
  }
  const meta: { -readonly [K in keyof BoardPatchMeta]?: BoardPatchMeta[K] } = {};
  if (patch.reason !== undefined) meta.reason = patch.reason;
  if (patch.report !== undefined) meta.report = patch.report;
  if (patch.parkedReason !== undefined) meta.parkedReason = patch.parkedReason;
  if (patch.heldByFleetGuard !== undefined) meta.heldByFleetGuard = patch.heldByFleetGuard;
  if (patch.fleetHoldNote !== undefined) meta.fleetHoldNote = patch.fleetHoldNote;
  return { columns, meta };
}

/** `UPDATE boards SET … WHERE id = $1`, or null when there is nothing to write. */
export function buildBoardUpdate(boardId: number, columns: BoardColumns): Statement | null {
  const keys = BOARD_COLUMN_KEYS.filter((key) => key in columns && columns[key] !== undefined);
  if (keys.length === 0) return null;
  const assignments = keys.map((key, index) => `${BOARD_COLUMNS[key]} = $${index + 2}`);
  return { text: `UPDATE boards SET ${assignments.join(', ')} WHERE id = $1`, values: [boardId, ...keys.map((key) => toParam(columns[key]))] };
}

const sameValue = (a: unknown, b: unknown): boolean => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

/**
 * The suspect cache columns (`suspect_streak`, `suspect_since`) that differ from what the board
 * row holds now, so an observation that changes nothing writes nothing (empty patch, no UPDATE).
 */
export function suspectCacheColumns(
  current: { readonly suspectStreak: number; readonly suspectSince: Date | null },
  next: { readonly streak: number; readonly suspectSince: Date | null },
): BoardColumns {
  const columns: BoardColumns = {};
  if (!sameValue(current.suspectStreak, next.streak)) columns.suspectStreak = next.streak;
  if (!sameValue(current.suspectSince, next.suspectSince)) columns.suspectSince = next.suspectSince;
  return columns;
}
