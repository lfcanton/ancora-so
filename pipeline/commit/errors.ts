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
