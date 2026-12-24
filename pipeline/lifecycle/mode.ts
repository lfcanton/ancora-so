/**
 * Which part of the lifecycle machine one observation may run (AC-F3, contracts C2). PURE.
 *
 * - `full`: a healthy body (`applyMisses`), or a suspect one that D5b accepted (3 comparable
 *   observations over 6 h): postings are inserted, refreshed, reopened AND missed.
 * - `seen_only` (D5a-3, stricter than `full`): a suspect body that is not accepted. It may be a
 *   stale cache or a partial outage, so the machine trusts it only to ADD information about
 *   postings that are already open: unknown ids are inserted, and an `open` posting it lists gets
 *   its `lastSeenAt` refreshed (miss count stays 0). It never reopens a `missing` or `closed`
 *   posting (they stay exactly as they are until a `full` observation sees them), and never
 *   misses or closes anything.
 * - `seen_only` also runs for a CAPPED run (`failed` / `details_deferred`, D26d-3): the list was complete and the details it asked for arrived, but more are owed to a
 *   later run. The saved postings are inserted and the open ones refreshed; nothing is missed, closed, hidden or reopened, and the receipt does not move.
 * - `none`: everything else (failed, not_found, defer, blocked, aborted): lifecycle never
 *   changes, not even `lastSeenAt`.
 */
import type { FetchClassification } from '../core/classifyFetch.ts';
import type { LifecycleMode } from './types.ts';

export function lifecycleMode(
  classification: Pick<FetchClassification, 'outcome' | 'applyMisses'> & { readonly reason?: FetchClassification['reason'] },
  acceptedSuspect: boolean,
): LifecycleMode {
  if (classification.applyMisses) return 'full';
  if (classification.outcome === 'failed' && classification.reason === 'details_deferred') return 'seen_only';
  // `acceptedSuspect` counts only on a suspect outcome: it can never turn a failure into a miss.
  if (classification.outcome === 'suspect') return acceptedSuspect ? 'full' : 'seen_only';
  return 'none';
}
