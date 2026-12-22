/**
 * Test doubles for the lifecycle machine (D5a): a stored posting with the usual defaults, an
 * in-memory "persister" that applies a plan the way D5b will (one patch per posting, the
 * description columns cleared when the patch says so) and the `postings` CHECKs written as a
 * function. Pure and deterministic: every date is a fixed value, nothing reads a clock.
 */
import { DESC_EXCERPT_MAX } from '../../db/schema/postings.ts';
import type { LifecyclePlan, PostingState } from './types.ts';

export const FIRST_SEEN = new Date('2026-12-01T00:00:00.000Z');

/** A stored posting: the lifecycle columns plus the two description columns the closing rule touches. */
export interface StoredPosting extends PostingState {
  readonly descExcerpt: string | null;
  readonly descHash: string | null;
  /** Carried only to prove the machine ignores it (AC-F1: whatever the classification status). */
  readonly classificationStatus?: string;
}

export function fakePosting(externalId: string, overrides: Partial<StoredPosting> = {}): StoredPosting {
  const id = Number(externalId.replace(/\D/g, '')) || 1;
  return {
    id,
    externalId,
    lifecycle: 'open',
    missCount: 0,
    closedAt: null,
    firstSeenAt: FIRST_SEEN,
    lastSeenAt: FIRST_SEEN,
    descExcerpt: 'An excerpt of the description.',
    descHash: 'a'.repeat(64),
    ...overrides,
  };
}

/**
 * What D5b does with a plan, in memory: patches by id, inserts get the next ids, a patch that
 * carries `clearDescription` nulls the excerpt and the hash. Returns the new store, in id order.
 */
export function applyPlan(store: readonly StoredPosting[], plan: LifecyclePlan): StoredPosting[] {
  const patches = new Map(plan.updates.map((update) => [update.id, update.patch]));
  const next = store.map((posting) => {
    const patch = patches.get(posting.id);
    if (patch === undefined) return posting;
    // The meta keys are instructions, not columns: `descriptionNeeded` is D5b's refill, not modelled here.
    const { clearDescription, ...withMeta } = patch;
    const columns: Partial<PostingState> = { ...withMeta };
    delete (columns as { descriptionNeeded?: true }).descriptionNeeded;
    return { ...posting, ...columns, ...(clearDescription === true ? { descExcerpt: null, descHash: null } : {}) };
  });
  let nextId = store.reduce((max, posting) => Math.max(max, posting.id), 0) + 1;
  for (const insert of plan.inserts) {
    next.push({ ...insert, id: nextId++, descExcerpt: 'A fresh excerpt.', descHash: 'b'.repeat(64) });
  }
  return next;
}

/** The CHECKs of `db/schema/postings.ts` that concern lifecycle, as problems found (empty when all hold). */
export function checkViolations(posting: StoredPosting): string[] {
  const problems: string[] = [];
  if (!['open', 'missing', 'closed'].includes(posting.lifecycle)) problems.push('postings_lifecycle_check');
  if (!Number.isInteger(posting.missCount) || posting.missCount < 0) problems.push('postings_miss_count_check');
  if ((posting.lifecycle === 'closed') !== (posting.closedAt !== null)) problems.push('postings_closed_at_check');
  if (posting.lifecycle === 'closed' && posting.descExcerpt !== null) problems.push('postings_closed_excerpt_check');
  if (posting.descExcerpt !== null && posting.descExcerpt.length > DESC_EXCERPT_MAX) problems.push('postings_desc_excerpt_length_check');
  return problems;
}
