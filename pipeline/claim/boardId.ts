/**
 * The board-id domain of the claim (D6-4). Pure.
 *
 * The claim path handles exactly ONE domain: the POSITIVE SAFE INTEGERS, `1 … 2^53 − 1`, which is
 * what the `boards.id` identity column produces and what a JavaScript `number` holds exactly. A
 * row outside it (`bigint` admits −1, 0 and values up to 2^63 − 1) is never selected by the claim
 * SQL, never aborts a batch, and is refused with a typed error by `shardOf` and `releaseLease`
 * before any statement. The column itself does not forbid such ids.
 *
 * TODO (a future migration, not part of D6): `ALTER TABLE boards ADD CONSTRAINT boards_id_positive
 * CHECK (id > 0)`, and a second one for the upper bound if an import ever writes explicit ids. Until
 * then this domain is enforced here, at the one place that reads the ids.
 */
import { InvalidClaimInputError } from './errors.ts';

/** The smallest id of the domain. */
export const BOARD_ID_MIN = 1;
/** The largest id of the domain: `2^53 − 1`, the largest integer a JavaScript number holds exactly. */
export const BOARD_ID_MAX = Number.MAX_SAFE_INTEGER;

/** Is `value` a board id of the claim's domain? */
export function isBoardId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= BOARD_ID_MIN && value <= BOARD_ID_MAX;
}

/** Throws `InvalidClaimInputError` unless `value` is in the domain. */
export function assertBoardId(value: unknown, what = 'boardId'): asserts value is number {
  if (!isBoardId(value)) {
    throw new InvalidClaimInputError(`${what} must be a positive safe integer (${BOARD_ID_MIN} to ${BOARD_ID_MAX}), got ${String(value)}`);
  }
}

/** The SQL predicate of the domain on a column (a fixed column name from the caller's own code). Numbers come from the constants above. */
export function boardIdDomainSql(column: string): string {
  if (!/^[a-z_]+(\.[a-z_]+)?$/.test(column)) throw new InvalidClaimInputError(`not a column name: ${column}`);
  return `${column} BETWEEN ${BOARD_ID_MIN} AND ${BOARD_ID_MAX}`;
}
