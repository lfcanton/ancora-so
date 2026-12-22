/**
 * The posting lifecycle machine (D5a, architecture §4.2, AC-F1, AC-F3, AC-F4). PURE: no network,
 * no database, no clock, no randomness. Time is `observedAt`, an injected value.
 *
 *   open ──healthy miss──▶ missing ──healthy miss──▶ closed
 *    ▲ ◀────seen again──────┘                          │
 *    └──────────────seen again (reopened, same id)─────┘
 *
 * BOUNDARY with later rows (declared, not built here): D5b applies the plan in one transaction
 * per board, together with the observation key and the receipt, and upserts the posting fields
 * (title, location, `input_hash`, the description excerpt: a REOPENED posting that had closed has
 * lost its excerpt, so D5b refills it from the feed: the patch of a reopen from `closed` carries
 * `descriptionNeeded: true`, so D5b refills `desc_excerpt` and `desc_hash` even when `input_hash`
 * is unchanged, and an index-then-detail adapter (Greenhouse `updated_at`, Workday "new jobs
 * only", §4.4) must fetch the detail of such a posting when it reappears in the index, not only
 * of brand-new ids). Suspect acceptance (3 comparable
 * observations over 6 h) is D5b's verdict and arrives as `acceptedSuspect` in `lifecycleMode`.
 * The 90-day purge of closed postings is D19: this machine never deletes anything. Matching is by
 * `externalId` alone (C4): a repost with a changed id is a NEW posting, a reopen keeps the id.
 *
 * Modes (decision 1, D5a-3). `full` runs everything. `seen_only` (a suspect body that is not
 * accepted: possibly a stale cache or a partial outage) only inserts unknown ids and refreshes
 * `lastSeenAt` of postings that are currently `open`: a `missing` or `closed` posting that the body
 * lists is left exactly as it is until a `full` observation sees it, and nothing is missed or
 * closed. `none` changes nothing.
 *
 * Time (decisions 7, D5a-1). An observation older than `max(lastSeenAt, closedAt)` of a posting is
 * a no-op for it. A MISS (`open → missing`, `missing → closed`) applies only when `observedAt` is
 * STRICTLY later than that: two conflicting observations at the same instant never close anything.
 *
 * Idempotency: a replay of the same observation (same feed, same `observedAt`) is an empty plan
 * for every present posting (only the columns that differ are in a patch) and for every closed
 * one. The one thing the machine cannot see is that a MISS was already applied: no column stores
 * the time of the last miss, so a replay of an absent-posting observation would apply the next
 * miss. D5b's observation key (C3: `fetches.poll_id` is unique, conflict means already applied)
 * is what makes the commit idempotent.
 */
import {
  MISSES_TO_CLOSED,
  MISSES_TO_MISSING,
  LIFECYCLES,
  type EventCounts,
  type LifecycleEvent,
  type LifecycleMode,
  type LifecyclePlan,
  type PostingInsert,
  type PostingPatch,
  type PostingState,
  type PostingUpdate,
  type SeenPosting,
} from './types.ts';

const sameTime = (a: Date | null, b: Date | null): boolean => (a === null || b === null ? a === b : a.getTime() === b.getTime());

function emptyCounts(): { -readonly [K in keyof EventCounts]: number } {
  return { opened: 0, missing: 0, closed: 0, reopened: 0 };
}

/** The ids the body lists, as a map to `listed`; a duplicate id is a bug upstream and throws, named. */
function presenceOf(seen: readonly SeenPosting[]): Map<string, boolean> {
  const presence = new Map<string, boolean>();
  for (const entry of seen) {
    if (presence.has(entry.externalId)) throw new RangeError(`duplicate externalId in seen: ${entry.externalId}`);
    presence.set(entry.externalId, entry.listed);
  }
  return presence;
}

const DATE_FIELDS = ['firstSeenAt', 'lastSeenAt', 'closedAt'] as const;

/**
 * The stored postings of ONE board by id; a duplicate is a bug upstream (the table is unique per
 * board) and throws, and so does an unknown lifecycle or a date that is not a valid `Date`
 * (`closedAt` only when present: it is null for open and missing postings).
 */
function checkExisting(existing: readonly PostingState[]): void {
  const ids = new Set<string>();
  for (const posting of existing) {
    if (ids.has(posting.externalId)) throw new RangeError(`duplicate externalId in existing: ${posting.externalId}`);
    ids.add(posting.externalId);
    for (const field of DATE_FIELDS) {
      const value: unknown = posting[field];
      if (field === 'closedAt' && (value === null || value === undefined)) continue;
      if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`invalid Date in ${field} of posting ${posting.externalId} (id ${posting.id})`);
      }
    }
    if (!(LIFECYCLES as readonly string[]).includes(posting.lifecycle)) {
      throw new RangeError(`unknown lifecycle "${posting.lifecycle}" for ${posting.externalId}`);
    }
  }
}

/**
 * Plans what one observation does to the postings of one board.
 *
 * - `existing`: every stored posting of the board, closed ones included (so a closed one can reopen).
 * - `seen`: the validated body's `{ externalId, listed }` (D2 guarantees unique ids; this does not trust it).
 * - `mode`: from `lifecycleMode(classification, acceptedSuspect)`.
 * - `observedAt`: when the observation was made (the time of the fetch, not of the commit).
 *
 * A posting is PRESENT when its id is in `seen` AND `listed` is true; an unlisted entry is absent
 * and never inserted (J103). Throws `RangeError` for an invalid `observedAt` and for a duplicate id.
 */
export function planLifecycle(
  existing: readonly PostingState[],
  seen: readonly SeenPosting[],
  mode: LifecycleMode,
  observedAt: Date,
): LifecyclePlan {
  if (!(observedAt instanceof Date) || !Number.isFinite(observedAt.getTime())) {
    throw new RangeError('observedAt must be a valid Date');
  }
  const presence = presenceOf(seen);
  checkExisting(existing);

  const updates: PostingUpdate[] = [];
  const inserts: PostingInsert[] = [];
  const events: LifecycleEvent[] = [];
  const counts = emptyCounts();
  const done = (): LifecyclePlan => ({ mode, observedAt, updates, inserts, events, counts });
  if (mode === 'none') return done();

  const observed = observedAt.getTime();
  for (const posting of existing) {
    // An observation older than what the store already knows never moves a posting backwards: it
    // is a replay of the past, and must not reopen or close anything newer (`closedAt` counts: a
    // closed posting is newer than its last sighting).
    const known = Math.max(posting.lastSeenAt.getTime(), posting.closedAt?.getTime() ?? Number.NEGATIVE_INFINITY);
    if (observed < known) continue;

    const patch: { -readonly [K in keyof PostingPatch]: PostingPatch[K] } = {};
    const listed = presence.get(posting.externalId) === true;
    // `seen_only` (D5a-3): a body we do not fully trust may only refresh a posting that is open now.
    if (mode === 'seen_only' && posting.lifecycle !== 'open') continue;
    if (listed) {
      // Seen (AC-F4): back to open with the SAME id, no misses, `firstSeenAt` untouched.
      if (posting.lifecycle !== 'open') patch.lifecycle = 'open';
      if (posting.lifecycle === 'closed') patch.descriptionNeeded = true;
      if (posting.missCount !== 0) patch.missCount = 0;
      if (posting.closedAt !== null) patch.closedAt = null;
      if (!sameTime(posting.lastSeenAt, observedAt)) patch.lastSeenAt = observedAt;
      if (posting.lifecycle !== 'open') {
        events.push({
          kind: 'reopened',
          externalId: posting.externalId,
          previous: posting.lifecycle,
          next: 'open',
          observedAt,
          previousClosedAt: posting.closedAt,
          awayMs: observed - posting.lastSeenAt.getTime(),
        });
        counts.reopened += 1;
      }
    } else if (mode === 'full' && observed > known) {
      // Absent (AC-F1): ONE miss per observation, whatever the classification status says, and only
      // from an observation strictly later than the last sighting and the closure (D5a-1).
      if (posting.lifecycle === 'open') {
        patch.lifecycle = 'missing';
        patch.missCount = MISSES_TO_MISSING;
        events.push({ kind: 'missing', externalId: posting.externalId, previous: 'open', next: 'missing', observedAt });
        counts.missing += 1;
      } else if (posting.lifecycle === 'missing') {
        patch.lifecycle = 'closed';
        patch.missCount = MISSES_TO_CLOSED;
        patch.closedAt = observedAt;
        patch.clearDescription = true;
        events.push({ kind: 'closed', externalId: posting.externalId, previous: 'missing', next: 'closed', observedAt });
        counts.closed += 1;
      }
      // closed and absent: nothing changes (never deleted here: D19 purges after 90 days).
    }
    if (Object.keys(patch).length > 0) updates.push({ id: posting.id, externalId: posting.externalId, patch });
  }

  // New ids: only a LISTED entry that the store does not know (an unlisted one is never inserted).
  const storedIds = new Set(existing.map((posting) => posting.externalId));
  for (const [externalId, listed] of presence) {
    if (!listed || storedIds.has(externalId)) continue;
    inserts.push({ externalId, lifecycle: 'open', missCount: 0, closedAt: null, firstSeenAt: observedAt, lastSeenAt: observedAt });
    events.push({ kind: 'opened', externalId, previous: null, next: 'open', observedAt });
    counts.opened += 1;
  }
  return done();
}

/** True when the plan changes nothing (a replay, a mode of `none`, an empty observation in `seen_only`). */
export function isEmptyPlan(plan: LifecyclePlan): boolean {
  return plan.updates.length === 0 && plan.inserts.length === 0 && plan.events.length === 0;
}
