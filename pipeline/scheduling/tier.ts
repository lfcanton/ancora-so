/**
 * The board tier machine (D4, architecture §4.1, AC-P6) and the `gone` rule (C2). PURE: the time
 * of the observation is an argument, nothing here reads a clock.
 *
 * ```
 * candidate --healthy--> watching --possibly-in-scope title--> active
 *                          |                                    |
 *                          +--- no in-scope title 180 d --> dormant <--- no in-scope role 180 d
 * dormant --possibly-in-scope title--> active
 * any tier --2 definitive not-found, >= 24 h apart--> gone (terminal here; a human reinstates)
 * ```
 *
 * DEVIATION FROM THE DIAGRAM (the Lead's call, D4 decision 1): architecture §4.1 draws an arrow
 * "any job appears" from `dormant` back to `watching`. It is NOT implemented. A dormant board
 * lists irrelevant jobs all the time, so the arrow would bounce it between `dormant` and
 * `watching` on every fetch; dormant here means "no in-scope role for 180 d", whatever else the
 * board lists, and only an in-scope sighting leaves it (straight to `active`).
 *
 * Only a healthy observation (or an accepted suspect one) moves a tier; failures, defers and
 * suspect observations never do. Nothing here knows what a title is about: the caller (D10a)
 * supplies `possiblyInScopeSeen`.
 */
import type { FetchClassification } from '../core/classifyFetch.ts';
import type { SchedulePolicy } from './policy.ts';
import type { BoardState, BoardTier, Signals } from './types.ts';

/**
 * Is this observation healthy as far as the tier, the failure count, the receipt and the cadence
 * are concerned? A healthy outcome, or a suspect one that D5b accepted. `acceptedSuspect` is
 * honoured only on a `suspect` outcome: on any other outcome it is ignored.
 */
export function countsAsHealthy(classification: FetchClassification, signals: Signals): boolean {
  return classification.outcome === 'healthy' || (classification.outcome === 'suspect' && signals.acceptedSuspect);
}

export interface TierDecision {
  readonly tier: BoardTier;
  /** Set only when an in-scope title was seen in this observation; nothing else ever sets it. */
  readonly lastInScopeSeenAt: Date | null;
}

/** Milliseconds since the board's last in-scope sighting (its creation when it never had one). */
function sinceInScope(board: BoardState, observedAt: Date): number {
  const anchor = board.lastInScopeSeenAt ?? board.createdAt;
  return observedAt.getTime() - anchor.getTime();
}

/**
 * The tier after a HEALTHY observation (see `countsAsHealthy`). The 180 d window is strict:
 * exactly 180 d since the last sighting stays, 180 d plus one millisecond goes dormant.
 * `lastInScopeSeenAt` null (a board placed in a tier by hand) falls back to `createdAt`.
 */
export function decideTier(board: BoardState, possiblyInScopeSeen: boolean, observedAt: Date, policy: SchedulePolicy): TierDecision {
  const seen = possiblyInScopeSeen ? observedAt : null;
  switch (board.tier) {
    case 'gone':
      return { tier: 'gone', lastInScopeSeenAt: null };
    case 'candidate':
      return { tier: possiblyInScopeSeen ? 'active' : 'watching', lastInScopeSeenAt: seen };
    case 'dormant':
      return { tier: possiblyInScopeSeen ? 'active' : 'dormant', lastInScopeSeenAt: seen };
    case 'watching':
    case 'active': {
      if (possiblyInScopeSeen) return { tier: 'active', lastInScopeSeenAt: seen };
      return { tier: sinceInScope(board, observedAt) > policy.inScopeWindowMs ? 'dormant' : board.tier, lastInScopeSeenAt: null };
    }
  }
}

export interface NotFoundDecision {
  /** This observation counted toward `gone`. False for one that arrived too early (it is ignored). */
  readonly counted: boolean;
  readonly gone: boolean;
  readonly notFoundCount: number;
  readonly firstNotFoundAt: Date;
  /** When to look again; null once the board is `gone`. */
  readonly nextDueAt: Date | null;
}

/**
 * A DEFINITIVE not-found observation (`notFoundCountsTowardGone`). The first one starts the count
 * and the clock. The n-th counts only when it arrives at least (n - 1) spacings after the first
 * (for the C2 default of two observations: 24 h apart); one that arrives earlier is ignored, the
 * count does not move and the next look is the earliest moment a counting observation can
 * happen. When the count reaches `notFoundGoneObservations` the board is `gone` and never
 * fetched again. An unconfirmed 404 or 410 never reaches this function.
 */
export function decideNotFound(board: BoardState, observedAt: Date, policy: SchedulePolicy): NotFoundDecision {
  const { notFoundGoneObservations: needed, notFoundGoneSpacingMs: spacing } = policy.fetch;
  const started = board.notFoundCount > 0 && board.firstNotFoundAt !== null;
  const first = started ? (board.firstNotFoundAt as Date) : observedAt;
  const countedSoFar = started ? board.notFoundCount : 0;
  if (started) {
    const earliest = first.getTime() + countedSoFar * spacing;
    if (observedAt.getTime() < earliest) {
      return { counted: false, gone: false, notFoundCount: board.notFoundCount, firstNotFoundAt: first, nextDueAt: new Date(earliest) };
    }
  }
  const notFoundCount = countedSoFar + 1;
  const gone = notFoundCount >= needed;
  return {
    counted: true,
    gone,
    notFoundCount,
    firstNotFoundAt: first,
    nextDueAt: gone ? null : new Date(observedAt.getTime() + spacing),
  };
}
