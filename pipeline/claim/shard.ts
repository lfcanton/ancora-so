/**
 * Sharding (D6, architecture §4.4): `shard = ((board_id * 2654435761) mod 4294967296) mod shardCount`,
 * a Knuth multiplicative hash of the id. Stable across machines and Postgres versions, no
 * extension. `shardOf` is the pure TypeScript twin of `shardExpressionSql`; a database test runs
 * both on thousands of ids and they must agree.
 *
 * Caveat, measured not assumed: the multiplier is odd, so the low bits of `id * K` are the low
 * bits of `id`. For a `shardCount` that is a power of two the shard is therefore a permutation of
 * `id mod shardCount`: sequential ids spread perfectly, but a population whose ids are all
 * multiples of N lands in one shard. A prime `shardCount` (7) uses the mixed high bits as well.
 */
import { assertBoardId } from './boardId.ts';
import { InvalidClaimInputError } from './errors.ts';

export const SHARD_MULTIPLIER = 2654435761;
export const SHARD_MODULUS = 4294967296;

const BIG_MULTIPLIER = BigInt(SHARD_MULTIPLIER);
const BIG_MODULUS = BigInt(SHARD_MODULUS);

/** The shard (0 to `shardCount - 1`) of a board id. Throws on an id outside the claim's domain (`boardId.ts`: 1 to 2^53 − 1) or a `shardCount` below 1. */
export function shardOf(boardId: number, shardCount: number): number {
  assertBoardId(boardId);
  if (!Number.isInteger(shardCount) || shardCount < 1) throw new InvalidClaimInputError(`shardCount must be a whole number of at least 1, got ${shardCount}`);
  return Number(((BigInt(boardId) * BIG_MULTIPLIER) % BIG_MODULUS) % BigInt(shardCount));
}

const COLUMN = /^[a-z_]+(\.[a-z_]+)?$/;
const PLACEHOLDER = /^\$[1-9][0-9]*$/;

/**
 * The SQL twin: `numeric` arithmetic, so an id near the bigint limit cannot overflow. Both
 * arguments are FIXED text from the caller's own code (a column and a `$n` placeholder), checked
 * here, never a value.
 */
export function shardExpressionSql(idColumn: string, shardCountPlaceholder: string): string {
  if (!COLUMN.test(idColumn)) throw new InvalidClaimInputError(`not a column name: ${idColumn}`);
  if (!PLACEHOLDER.test(shardCountPlaceholder)) throw new InvalidClaimInputError(`not a placeholder: ${shardCountPlaceholder}`);
  return `mod(mod(${idColumn}::numeric * ${SHARD_MULTIPLIER}, ${SHARD_MODULUS}), ${shardCountPlaceholder}::numeric)`;
}
