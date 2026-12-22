/**
 * Test doubles for the scheduling rows (D4): a board row and a scheduler candidate with the usual
 * defaults. Pure and deterministic: every date is a fixed value, nothing reads a clock.
 */
import type { BoardRef } from '../core/adapter.ts';
import type { BoardState, DueCandidate } from './types.ts';

export const BOARD_CREATED_AT = new Date('2026-01-01T00:00:00.000Z');

export function fakeBoardState(overrides: Partial<BoardState> = {}): BoardState {
  return {
    id: 1,
    tier: 'active',
    nextDueAt: null,
    lastFetchAt: null,
    lastHealthyFetchAt: null,
    lastJobCount: null,
    consecutiveFailures: 0,
    notFoundCount: 0,
    firstNotFoundAt: null,
    lastInScopeSeenAt: null,
    blockedByRobots: false,
    cadenceSeconds: null,
    createdAt: BOARD_CREATED_AT,
    ...overrides,
  };
}

export function fakeDueCandidate(overrides: Partial<DueCandidate> = {}): DueCandidate {
  return { id: 1, tier: 'active', nextDueAt: null, lastFetchAt: null, leaseUntil: null, createdAt: BOARD_CREATED_AT, ...overrides };
}

/** The `BoardRef` the classifier reads, from a board row (the same two fields it looks at). */
export function boardRefOf(board: BoardState): BoardRef {
  return {
    id: board.id,
    ats: 'toy',
    host: 'boards.example.com',
    slug: 'acme',
    lastJobCount: board.lastJobCount,
    consecutiveFailures: board.consecutiveFailures,
  };
}
