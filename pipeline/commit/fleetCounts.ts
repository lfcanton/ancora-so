/**
 * The fleet counts of one source (row D27b), gathered by the commit inside its own transaction by ONE statement, and ONLY for a definitive not-found that would take the board to `gone`
 * (`needsFleetCounts`): no other outcome, and no healthy commit, runs it. The rule that reads them is pure (`pipeline/scheduling/fleetGuard.ts`).
 *
 * The statement reads `boards` only (never `postings`) through `boards_ats_host_slug_uq`, whose leading column is `ats`: it visits the boards of ONE source. `liveBoards` is every board of the source
 * that is not `gone` (tiers active, watching, dormant, candidate), the source switch ignored (see `fleetGuard.ts`); `notFoundBoards` is those in a not-found streak younger than the hold maximum that were looked at in the window (`fleetGuard.ts` says why it is not "first sighting within 48 h"),
 * the board under observation excluded from the filter and added once (`+ 1`), so it counts whether or not its own first sighting is still inside the window.
 */
import { FLEET_HOLD_MAX_MS, FLEET_WINDOW_MS, type FleetCounts } from '../scheduling/fleetGuard.ts';

export const FLEET_COUNTS_SQL = `
SELECT count(*)::int AS live,
       (count(*) FILTER (WHERE id <> $2 AND not_found_count >= 1 AND last_fetch_at >= $3::timestamptz AND first_not_found_at > $4::timestamptz))::int + 1 AS not_found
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
  if (row === undefined || !Number.isSafeInteger(live) || !Number.isSafeInteger(notFound) || live < 1 || notFound < 1) throw new RangeError('the fleet counts are not counts');
  return { source: board.ats, notFoundBoards: notFound, liveBoards: live };
}
