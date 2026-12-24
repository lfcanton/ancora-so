/**
 * Releasing leases (D6, contracts C3 "released on clean exit"). Two single statements, each safe
 * to call twice; the `boards_lease_check` (all three lease columns NULL or all three set) holds
 * because the three columns are always written together.
 *
 *  - `releaseLease`: ONE board, only while the lease token is still the caller's. A stale holder
 *    (whose lease expired and was reclaimed under a new token) cannot free a newer holder's lease.
 *  - `releaseRunLeases`: the bulk cleanup of a shard that did not reach all its boards. FENCED BY
 *    TOKEN (D6-1): it clears only rows where `lease_owner = runId AND lease_token = ANY(tokens)`,
 *    the tokens being the ones THIS run's claim returned. The run id alone is not enough: a restarted
 *    job can reuse it, and then its predecessor's cleanup would free the successor's live leases.
 *    D15a passes the tokens of the boards it claimed but did not process (the ones whose commit
 *    did not release the lease itself). An empty list releases nothing, without touching the database.
 *    An expired lease that nobody reclaimed is freed too (harmless): its token is still on the row.
 *
 * The commit releases the lease itself (`releaseLease: true` in D5b); these are for the boards a
 * run claimed but never committed. Board ids are the claim's domain (`boardId.ts`).
 */
import { withClient } from '../core/checkout.ts';
import { assertBoardId } from './boardId.ts';
import { InvalidClaimInputError } from './errors.ts';
import type { ClaimClient, ClaimPool } from './types.ts';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CLEAR = 'lease_owner = NULL, lease_token = NULL, lease_until = NULL';

async function oneStatement(pool: ClaimPool, text: string, values: unknown[]): Promise<number> {
  // A statement that failed leaves the connection usable (no transaction was opened), so it goes back to the pool; one that emitted an `error` (its backend died) is destroyed.
  return withClient<ClaimClient, number>(pool, async (client) => (await client.query(text, values)).rowCount ?? 0);
}

/** Frees the board's lease when `token` is still the one on the row. True when it did, false when the lease was not the caller's (or already free). */
export async function releaseLease(pool: ClaimPool, input: { readonly boardId: number; readonly token: string }): Promise<boolean> {
  assertBoardId(input.boardId);
  if (typeof input.token !== 'string' || !UUID.test(input.token)) throw new InvalidClaimInputError('token must be a uuid');
  return (await oneStatement(pool, `UPDATE boards SET ${CLEAR} WHERE id = $1 AND lease_token = $2::uuid`, [input.boardId, input.token])) === 1;
}

/**
 * Frees the leases `runId` still holds under one of `tokens` (the tokens its own claim returned);
 * returns how many boards it freed. A lease of the same run id under any other token is NOT touched
 * (a restarted job's), and an empty `tokens` list releases nothing and takes no connection.
 */
export async function releaseRunLeases(pool: ClaimPool, input: { readonly runId: string; readonly tokens: readonly string[] }): Promise<number> {
  if (typeof input.runId !== 'string' || input.runId === '') throw new InvalidClaimInputError('runId must be a non-empty string');
  if (!Array.isArray(input.tokens)) throw new InvalidClaimInputError('tokens must be an array of uuids');
  for (const token of input.tokens) if (typeof token !== 'string' || !UUID.test(token)) throw new InvalidClaimInputError('every token must be a uuid');
  if (input.tokens.length === 0) return 0;
  return oneStatement(pool, `UPDATE boards SET ${CLEAR} WHERE lease_owner = $1 AND lease_token = ANY($2::uuid[])`, [input.runId, [...input.tokens]]);
}
