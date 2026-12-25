/**
 * The fleet guard on definitive not-found (row D27b; backlog 213, 216, 251 c, 252 a). PURE: counts in, a verdict out; no I/O, no clock, no randomness.
 *
 * WHY. Six adapters call a board `gone` from a generic 404 plus weak origin evidence. If a vendor moves its API path, EVERY board of that source answers a perfect "definitive not found";
 * two such answers 24 h apart make each board `gone`, which is terminal, so the whole source would vanish silently. One board of a source going away is normal (a company closed its
 * careers page); a QUARTER of a source's live boards going away in the same two days is an event about the source, not about the boards, and it must reach a human before it is terminal.
 *
 * THE RULE. When a definitive not-found observation WOULD take a board to `gone` (the counted second one), and the source's fleet is in the state below, the observation is HELD: the board
 * does not become `gone`, its `notFoundCount` stays one below the threshold, `firstNotFoundAt` is kept, it is looked at again after the normal not-found spacing (24 h), and the decision says so
 * (`heldByFleetGuard`, a note for the fetch audit). The state of the fleet:
 *   `notFoundBoards >= FLEET_MIN`  AND  `notFoundBoards * FLEET_SHARE_DIVISOR >= liveBoards`  (at least three boards, and at least a quarter of the source's live boards).
 * A hold lasts at most `FLEET_HOLD_MAX_MS` from `firstNotFoundAt`: after that the board goes `gone` anyway (a human has had a week of report lines; a source that really left must not hold
 * forever).
 *
 * THE COUNTS (gathered by the commit, in its own transaction, by ONE statement; see `pipeline/commit/fleetCounts.ts`):
 *   `liveBoards`     = the boards of the source in tier `active`, `watching`, `dormant` or `candidate` (not `gone`) that were ONCE HEALTHY (`last_healthy_fetch_at` is set; row D27c), WHETHER OR NOT the
 *                      source is switched on: the switch only decides who is claimed, a commit of a board of a source that was switched off a moment ago is still a commit of that source, and a join to
 *                      `ats_terms` would protect nothing. A board that never answered healthy (a candidate with a wrong slug) is no evidence about the vendor, so it is not counted here or below.
 *   `notFoundBoards` = those among them still in a not-found streak (`not_found_count >= 1`) that began within the hold window (`first_not_found_at` less than `FLEET_HOLD_MAX_MS` ago) and that were
 *                      looked at within the last `FLEET_WINDOW_MS` (`last_fetch_at`), PLUS this board (counted once whatever its own columns say) WHEN IT WAS ONCE HEALTHY ITSELF. A board that was never healthy is
 *                      NEVER held: for it the commit hands over `notFoundBoards` 0, so it goes `gone` on its counted second observation as before this guard existed (row D27c).
 *                      DEVIATION FROM THE BRIEF, REPORTED: the brief says "`first_not_found_at` within the last 48 h". A held board keeps its first sighting (that is the rule), so by that wording the
 *                      fleet would stop being "down" on the third day, every held board would count only itself, and every hold would dissolve after two days instead of lasting the week the rule
 *                      promises. A board that is still being looked at (its `last_fetch_at` is the last 48 h) and whose streak is younger than the hold maximum counts: same answer on the first two
 *                      days, and a hold that holds until it expires.
 * On the recorded numbers: 2 of 100 never holds (below `FLEET_MIN`), 3 of 100 holds only from 12 live boards down (3 * 4 = 12), 3 of 12 holds (a quarter exactly), 3 of 13 does not (below a quarter),
 * a source of one or two boards never holds (below `FLEET_MIN`: a small source is judged board by board), and a source of three boards that all answer holds.
 */
import type { FetchClassification } from '../core/classifyFetch.ts';
import type { SchedulePolicy } from './policy.ts';
import { decideNotFound } from './tier.ts';
import type { BoardState } from './types.ts';

const HOUR_MS = 3_600_000;

/** At least this many boards of the source answered not-found (this one included) before the share is looked at. Fewer than three is never "a fleet". */
export const FLEET_MIN = 3;
/** The share: `notFoundBoards * FLEET_SHARE_DIVISOR >= liveBoards` means at least a quarter of the live boards. */
export const FLEET_SHARE_DIVISOR = 4;
/** A board counts toward the fleet only when it was looked at this recently (two daily looks, with room for a late run) and its streak is younger than `FLEET_HOLD_MAX_MS`. */
export const FLEET_WINDOW_MS = 48 * HOUR_MS;
/** A hold ends this long after `firstNotFoundAt`: the board then goes `gone` whatever the fleet looks like. */
export const FLEET_HOLD_MAX_MS = 7 * 24 * HOUR_MS;

/** What the commit counted for the source of the board under observation. */
export interface FleetCounts {
  readonly source: string;
  /** Once-healthy boards of the source answering not-found within `FLEET_WINDOW_MS`, this board included when it was once healthy itself; 0 when this board was never healthy (it is never held, row D27c). */
  readonly notFoundBoards: number;
  /** Boards of the source in tier `active`, `watching`, `dormant` or `candidate` that were once healthy (`last_healthy_fetch_at` set), this board included when it was once healthy itself. */
  readonly liveBoards: number;
}

/** The fleet is in the state the guard holds for. Pure on the two counts. */
export function fleetIsDown(fleet: FleetCounts): boolean {
  return fleet.notFoundBoards >= FLEET_MIN && fleet.notFoundBoards * FLEET_SHARE_DIVISOR >= fleet.liveBoards;
}

/** True when this observation is a definitive not-found that counts and would take the board to `gone`: the only observation the guard may hold. */
export function reachesGone(board: BoardState, classification: FetchClassification, now: Date, policy: SchedulePolicy): boolean {
  if (board.tier === 'gone' || classification.outcome !== 'not_found' || !classification.notFoundCountsTowardGone) return false;
  return decideNotFound(board, now, policy).gone;
}

/** The hold is still running: strictly less than `FLEET_HOLD_MAX_MS` since the first not-found sighting (a board with no sighting has not been held). */
export function holdStillRuns(firstNotFoundAt: Date | null, now: Date): boolean {
  return firstNotFoundAt !== null && now.getTime() - firstNotFoundAt.getTime() < FLEET_HOLD_MAX_MS;
}

/**
 * Does the commit need the fleet counts for this observation? Only a definitive not-found that would reach `gone` and whose hold has not expired: every other outcome (and the hot path of a healthy commit)
 * never runs the extra statement.
 */
export function needsFleetCounts(board: BoardState, classification: FetchClassification, now: Date, policy: SchedulePolicy): boolean {
  return holdStillRuns(board.firstNotFoundAt, now) && reachesGone(board, classification, now, policy);
}

/** The marker the fetch audit row starts its `error` text with when the guard held the observation (the report finds held boards by it). */
export const FLEET_HOLD_AUDIT_PREFIX = 'fleet_guard_hold:';

/** The note written next to the hold: counts, the rule and when the hold ends. No URL, no id, nothing the source sent. */
export function fleetHoldNote(fleet: FleetCounts, firstNotFoundAt: Date): string {
  const ends = new Date(firstNotFoundAt.getTime() + FLEET_HOLD_MAX_MS).toISOString();
  return `${FLEET_HOLD_AUDIT_PREFIX} ${fleet.notFoundBoards} of ${fleet.liveBoards} live ${fleet.source} boards were in a not-found streak and looked at within 48 h (at least ${FLEET_MIN} and a quarter): gone withheld, looked at again in 24 h, the hold ends ${ends}`;
}

/**
 * The guard's verdict for one observation: held (with the note) or not. `fleet` null means "no counts were gathered" (nothing to hold on); `fleet` given on an observation that does not reach `gone` is
 * ignored.
 */
export function decideFleetHold(
  board: BoardState,
  classification: FetchClassification,
  fleet: FleetCounts | null,
  now: Date,
  policy: SchedulePolicy,
): { readonly held: true; readonly note: string } | { readonly held: false } {
  if (fleet === null || board.firstNotFoundAt === null) return { held: false };
  if (!reachesGone(board, classification, now, policy) || !holdStillRuns(board.firstNotFoundAt, now) || !fleetIsDown(fleet)) return { held: false };
  return { held: true, note: fleetHoldNote(fleet, board.firstNotFoundAt) };
}
