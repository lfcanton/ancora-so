/**
 * The lease ledger of one run (row D15a, fix round D15a-1): every claimed token stays PENDING until its release is CONFIRMED. A release is confirmed when `releaseLease`
 * ran (the token cleared the lease, or the lease was no longer ours: both mean "this run owes nothing on it") or when the commit released it inside its own transaction.
 * A release that THREW stays pending, and the final cleanup (`releaseRunLeases`, token-fenced, exempt from the shard budget) retries every pending token; whatever is
 * still pending after it is returned to the summary (`leasesUnreleased`): its lease then expires by itself (30 minutes) and the board is claimable again.
 */
import { releaseLease, releaseRunLeases } from '../claim/releaseLease.ts';
import type { ClaimedBoard } from '../claim/types.ts';
import type { LeaseLedger, RunnerPool } from './types.ts';

export const CLEANUP_ATTEMPTS = 2;

export interface LedgerOptions {
  /** Keep a lease the run no longer needs until the final cleanup (D15b: a board is claimed ONCE per run). Default: release it at once, as D15a did. */
  readonly hold?: boolean;
}

export function createLeaseLedger(pool: RunnerPool, claimed: readonly ClaimedBoard[], options: LedgerOptions = {}): LeaseLedger {
  const pending = new Map<string, ClaimedBoard>(claimed.map((board) => [board.lease.token, board]));
  return {
    add(boards) {
      for (const board of boards) pending.set(board.lease.token, board);
    },
    async release(board) {
      if (options.hold === true) return pending.has(board.lease.token); // still pending: `cleanup` frees it, with every other, in ONE statement
      try {
        await releaseLease(pool, { boardId: board.id, token: board.lease.token });
        pending.delete(board.lease.token);
        return true;
      } catch {
        return false; // stays pending: the final cleanup retries it
      }
    },
    committed(board) {
      pending.delete(board.lease.token);
    },
    pending: () => [...pending.values()],
    async cleanup(runId) {
      for (let attempt = 0; attempt < CLEANUP_ATTEMPTS && pending.size > 0; attempt += 1) {
        try {
          await releaseRunLeases(pool, { runId, tokens: [...pending.keys()] });
          pending.clear();
        } catch {
          // still pending: the next attempt, then the summary
        }
      }
      return [...pending.values()];
    },
  };
}
