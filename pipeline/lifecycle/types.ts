/**
 * Shapes of the posting lifecycle machine (D5a). `PostingState` and `PostingPatch` use EXACTLY the
 * `postings` column names and types of `db/schema/postings.ts` (camel-cased as Drizzle does);
 * `parity.test.ts` proves it against `getTableColumns(postings)`. Nothing here imports `pg`.
 */
import { LIFECYCLES } from '../../db/schema/postings.ts';

export { LIFECYCLES };
export type Lifecycle = (typeof LIFECYCLES)[number];

/**
 * The miss counts, named in ONE place (architecture §4.2, AC-F1): one healthy miss moves an open
 * posting to `missing`; the second consecutive healthy miss closes it.
 */
export const MISSES_TO_MISSING = 1;
export const MISSES_TO_CLOSED = 2;

/**
 * What the machine reads of a stored posting: the lifecycle columns and nothing else (it never
 * looks at the title, the classification or the description). `externalId` is the only match key
 * (C4): a repost with a changed id is a different posting.
 */
export interface PostingState {
  readonly id: number;
  readonly externalId: string;
  readonly lifecycle: Lifecycle;
  readonly missCount: number;
  readonly closedAt: Date | null;
  readonly firstSeenAt: Date;
  readonly lastSeenAt: Date;
}

/** What one validated body says about one posting (`RawPosting.externalId` and `listed`). */
export interface SeenPosting {
  readonly externalId: string;
  /** False for an entry the feed marks as not publicly listed (J103): it counts as ABSENT. */
  readonly listed: boolean;
}

/** The `postings` columns a patch may set; the single list behind both the type and the parity test. */
export const PATCH_COLUMN_KEYS = ['lifecycle', 'missCount', 'closedAt', 'lastSeenAt'] as const satisfies readonly (keyof PostingState)[];
export type PatchColumnKey = (typeof PATCH_COLUMN_KEYS)[number];

/** Not columns: instructions the persister (D5b) reads next to the columns. */
export const PATCH_META_KEYS = ['clearDescription', 'descriptionNeeded'] as const;

/**
 * What changes on the `postings` row, and nothing else: a column whose new value equals the
 * current one is not in the patch (`firstSeenAt` never is). `clearDescription: true` is carried by
 * the patch that CLOSES a posting: D5b sets `desc_excerpt` and `desc_hash` to NULL in the same
 * statement (architecture §4.2; the `postings_closed_excerpt_check` CHECK). `descriptionNeeded:
 * true` is carried by the patch that REOPENS a posting from `closed` (never from `missing`): the
 * posting lost `desc_excerpt` and `desc_hash` when it closed, so D5b must refill both from the
 * feed even when `input_hash` is unchanged, and an index-then-detail adapter must fetch the detail
 * of such a posting (see the header of `plan.ts`). Neither meta key is a column: D5b strips them
 * before it writes the patch.
 */
export type PostingPatch = {
  readonly [K in PatchColumnKey]?: PostingState[K];
} & {
  readonly clearDescription?: true;
  readonly descriptionNeeded?: true;
};

export interface PostingUpdate {
  readonly id: number;
  readonly externalId: string;
  /** Never empty: a posting with nothing to change is not listed. */
  readonly patch: PostingPatch;
}

/** A posting the board lists that the store does not know: D5b inserts it (and upserts its fields). */
export interface PostingInsert {
  readonly externalId: string;
  readonly lifecycle: 'open';
  readonly missCount: 0;
  readonly closedAt: null;
  readonly firstSeenAt: Date;
  readonly lastSeenAt: Date;
}

export const EVENT_KINDS = ['opened', 'missing', 'closed', 'reopened'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

interface EventBase {
  readonly externalId: string;
  /** The lifecycle before this observation; null for a posting that did not exist. */
  readonly previous: Lifecycle | null;
  readonly next: Lifecycle;
  readonly observedAt: Date;
}

/**
 * Every lifecycle change of one observation, for D5b to log (there is no event table in D5a).
 * `reopened` also carries what the posting had been: its `closedAt` (null when it was only
 * `missing`) and `awayMs`, the time from the last time it was seen to this observation.
 */
export type LifecycleEvent =
  | (EventBase & { readonly kind: 'opened'; readonly previous: null; readonly next: 'open' })
  | (EventBase & { readonly kind: 'missing'; readonly previous: 'open'; readonly next: 'missing' })
  | (EventBase & { readonly kind: 'closed'; readonly previous: 'missing'; readonly next: 'closed' })
  | (EventBase & {
      readonly kind: 'reopened';
      readonly previous: 'missing' | 'closed';
      readonly next: 'open';
      readonly previousClosedAt: Date | null;
      readonly awayMs: number;
    });

/** How an observation may touch lifecycle (see `lifecycleMode`). */
export const LIFECYCLE_MODES = ['full', 'seen_only', 'none'] as const;
export type LifecycleMode = (typeof LIFECYCLE_MODES)[number];

export type EventCounts = { readonly [K in EventKind]: number };

/** What `planLifecycle` returns: D5b applies it inside its one transaction, per board. */
export interface LifecyclePlan {
  readonly mode: LifecycleMode;
  readonly observedAt: Date;
  /** In the order of `existing`. */
  readonly updates: readonly PostingUpdate[];
  /** In the order of `seen`. */
  readonly inserts: readonly PostingInsert[];
  readonly events: readonly LifecycleEvent[];
  /** For the run summary. */
  readonly counts: EventCounts;
}
