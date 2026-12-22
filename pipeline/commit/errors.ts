/** The typed failures of the commit (D5b). Each one is a caller bug or a missing row, never a runtime condition of the feed. Pure. */

/**
 * The classifier and the board scheduler were given different policies (backlog 183):
 * `applyObservation` reads `policy.fetch.*` where `classifyFetch` read its own, so two policies
 * would diverge silently. The caller passes ONE `SchedulePolicy` and states which `FetchPolicy`
 * it classified with; they must be the same object or equal field by field.
 */
export class PolicyMismatchError extends Error {
  readonly differing: string;
  constructor(differing: string) {
    super(`commitObservation: the policy the observation was classified with differs from schedulePolicy.fetch (${differing})`);
    this.name = 'PolicyMismatchError';
    this.differing = differing;
  }
}

/** The board to commit does not exist (it was deleted after the claim): nothing can be written. */
export class BoardNotFoundError extends Error {
  readonly boardId: number;
  constructor(boardId: number) {
    super(`commitObservation: board ${boardId} does not exist`);
    this.name = 'BoardNotFoundError';
    this.boardId = boardId;
  }
}

/**
 * The input contradicts itself (for example the classification counts 7 listed postings and the
 * body carries 5): applying it could close postings that were never missing, so nothing is written.
 */
export class InconsistentCommitInputError extends Error {
  constructor(message: string) {
    super(`commitObservation: ${message}`);
    this.name = 'InconsistentCommitInputError';
  }
}

export type UnchangedMismatchReason = 'no_stored_row' | 'closed' | 'revision_differs';

/** At most this many ids are named in the message and kept on the error; `total` is the real number. */
export const MAX_MISMATCHES_NAMED = 5;

/**
 * An `unchanged` entry (D7a: a posting the feed listed at the revision the adapter believed was stored)
 * does not match the stored row: there is no row, the row is `closed`, or its `ats_revision` differs.
 * The adapter's belief is wrong (a stale `known` map, another process, a bug), so applying the entry
 * would mean claiming presence for content the store does not have: nothing is written and the
 * observation key is not consumed. Names the first few ids and the reason, NEVER content (no title,
 * no description, no stamp).
 */
export class UnchangedMismatchError extends Error {
  readonly mismatches: readonly { readonly externalId: string; readonly reason: UnchangedMismatchReason }[];
  /** How many entries mismatched, also when `mismatches` is cut at `MAX_MISMATCHES_NAMED`. */
  readonly total: number;
  constructor(mismatches: readonly { readonly externalId: string; readonly reason: UnchangedMismatchReason }[]) {
    const named = mismatches.slice(0, MAX_MISMATCHES_NAMED);
    super(
      `commitObservation: ${mismatches.length} unchanged posting(s) do not match the store: ${named
        .map((entry) => `${entry.externalId} (${entry.reason})`)
        .join(', ')}${mismatches.length > named.length ? ', ...' : ''}`,
    );
    this.name = 'UnchangedMismatchError';
    this.mismatches = named;
    this.total = mismatches.length;
  }
}
