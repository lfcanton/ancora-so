/**
 * The fleet counts of one source (row D27b), gathered by the commit inside its own transaction by ONE statement, and ONLY for a definitive not-found that would take the board to `gone`
 * (`needsFleetCounts`): no other outcome, and no healthy commit, runs it. The rule that reads them is pure (`pipeline/scheduling/fleetGuard.ts`).
 *
 * The statement reads `boards` only (never `postings`) through `boards_ats_host_slug_uq`, whose leading column is `ats`: it visits the boards of ONE source. `liveBoards` is every board of the source
 * that is not `gone` (tiers active, watching, dormant, candidate) AND was once healthy (`last_healthy_fetch_at IS NOT NULL`, the column the claim and the report read as "last healthy fetch"; row D27c: a never-healthy
 * candidate with a wrong slug is no evidence about the vendor), the source switch ignored (see `fleetGuard.ts`); `notFoundBoards` is those in a not-found streak younger than the hold maximum that were looked at in the window
 * (`fleetGuard.ts` says why it is not "first sighting within 48 h"), the board under observation counted once whatever its own streak columns say, but only when it was once healthy itself. When it was NOT, its
 * `notFoundBoards` is handed over as 0: a never-healthy board is never held (it goes `gone` on its counted second observation).
 */
import { FLEET_HOLD_MAX_MS, FLEET_WINDOW_MS, type FleetCounts } from '../scheduling/fleetGuard.ts';

export const FLEET_COUNTS_SQL = `
SELECT count(*) FILTER (WHERE last_healthy_fetch_at IS NOT NULL)::int AS live,
       count(*) FILTER (WHERE last_healthy_fetch_at IS NOT NULL AND (id = $2 OR (not_found_count >= 1 AND last_fetch_at >= $3::timestamptz AND first_not_found_at > $4::timestamptz)))::int AS not_found,
       coalesce(bool_or(id = $2 AND last_healthy_fetch_at IS NOT NULL), false) AS self_once_healthy
  FROM boards
 WHERE ats = $1 AND tier IN ('active', 'watching', 'dormant', 'candidate')`;

type Query = (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

/** The looked-at window starts `FLEET_WINDOW_MS` before the observation, the streak window `FLEET_HOLD_MAX_MS`: elapsed time as timestamps, never a calendar interval. */
export const fleetWindowStart = (observedAt: Date): Date => new Date(observedAt.getTime() - FLEET_WINDOW_MS);
export const fleetStreakStart = (observedAt: Date): Date => new Date(observedAt.getTime() - FLEET_HOLD_MAX_MS);

export async function readFleetCounts(query: Query, board: { readonly id: number; readonly ats: string }, observedAt: Date): Promise<FleetCounts> {
  const result = await query(FLEET_COUNTS_SQL, [board.ats, board.id, fleetWindowStart(observedAt).toISOString(), fleetStreakStart(observedAt).toISOString()]);
  const row = result.rows[0];
  const live = Number(row?.live);
  const notFound = Number(row?.not_found);
  if (row === undefined || !Number.isSafeInteger(live) || !Number.isSafeInteger(notFound) || live < 0 || notFound < 0 || typeof row.self_once_healthy !== 'boolean') throw new RangeError('the fleet counts are not counts');
  // A board that was never healthy is never held: no count of the others is handed to the rule for it.
  return { source: board.ats, notFoundBoards: row.self_once_healthy ? notFound : 0, liveBoards: live };
}
