/**
 * Shapes of the snapshot builder (row D14a). No `pg` import: a connection is the small structural interface a `pg.Pool` client satisfies (the convention of the
 * commit, the claim, the rollout and the runner).
 */
import type { GuardableClient } from '../core/checkout.ts';
import type { SchedulePolicy } from '../scheduling/policy.ts';

/** One row of `visible_postings` as the cut reads it: ids are decimal text (a `bigint` never becomes a number), instants are ISO text in UTC with milliseconds. */
export interface CutRow {
  readonly postingId: string;
  readonly boardId: string;
  readonly companyId: string;
  readonly policyVersion: string;
  readonly title: string;
  readonly url: string;
  readonly applyUrl: string | null;
  readonly department: string | null;
  readonly atsPostedAt: string | null;
  readonly firstSeenAt: string;
  readonly clusterKey: string | null;
  readonly source: string;
  readonly allowSummary: boolean;
  readonly companyName: string;
  readonly companyLogoPath: string | null;
  readonly companyIndustry: string | null;
  readonly verifiedAt: string;
  readonly expiresAt: string;
  readonly roleFamily: string;
  readonly role: string;
  readonly seniority: string | null;
  readonly employmentType: string | null;
  readonly workMode: string | null;
  readonly remoteRegions: readonly string[] | null;
  readonly remoteCountries: readonly string[] | null;
  readonly countries: readonly string[] | null;
  readonly cityIds: readonly number[] | null;
  readonly salaryMin: number | null;
  readonly salaryMax: number | null;
  readonly salaryCurrency: string | null;
  readonly salaryPeriod: string | null;
  readonly experienceMin: number | null;
  readonly experienceMax: number | null;
  readonly languages: readonly string[] | null;
  readonly visa: string;
  readonly relocation: string;
  readonly tools: readonly string[] | null;
  readonly remoteHours: string | null;
  readonly keySkills: readonly string[] | null;
  readonly reportsTo: string | null;
  readonly portfolio: string;
  readonly interviewProcess: string | null;
  readonly equity: string;
  readonly applyBy: string | null;
  readonly summary: string | null;
  readonly focusTags: readonly string[] | null;
  readonly fieldMeta: Readonly<Record<string, unknown>>;
}

/** The active policy row as the cut read it. `activatedAt` is the database's text of the instant (microseconds), compared by the version fence. */
export interface CutPolicy {
  readonly label: string;
  readonly fieldPolicy: Readonly<Record<string, unknown>>;
  readonly activatedAt: string;
  /** The newest `policy_activations.activated_at` as text (null when the audit table is empty): part of the fence. */
  readonly lastActivationAt: string | null;
}

/** A city of `geo_cities`. */
export interface CutPlace {
  readonly name: string;
  readonly country: string;
}

export interface CutBoard {
  readonly id: string;
  readonly companyId: string;
  readonly ats: string;
  readonly tier: string;
  readonly lastHealthyFetchAt: string | null;
}

export interface CutCompany {
  readonly id: string;
  readonly name: string;
  readonly logoPath: string | null;
  readonly country: string | null;
  readonly industry: string | null;
  readonly founded: number | null;
  readonly hq: string | null;
  readonly sizeBand: string | null;
  readonly website: string | null;
}

/** A closed posting of the last 7 days that was eligible while open (classified at the active version, current hash, enabled role, confidence floor). */
export interface ClosedPosting {
  readonly id: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly title: string;
  /** The role of a posting that was classified when it closed (group b) or comes from the carried index (group a); null when unknown (no similar roles then). */
  readonly role: string | null;
  readonly closedAt: string;
}

/** What the cut knows about an id that left the previous generation. */
export interface DepartedPosting {
  readonly id: string;
  readonly lifecycle: string;
  readonly closedAt: string | null;
  readonly lastHealthyFetchAt: string | null;
}

/** The health aggregates of one source (`boards.ats`), counted by SQL over `boards` and the last 24 hours of `fetches`. */
export interface HealthSource {
  readonly source: string;
  readonly boardsActive: number;
  readonly boardsHealthy: number;
  readonly oldestActiveReceiptAt: string | null;
  readonly count429: number;
  readonly robotsBlocked: number;
}

/** A connection of a pool. */
export interface SnapshotConn extends GuardableClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  release(destroy?: boolean): void;
}
/** What the builder takes of the database: connections. A `pg.Pool` satisfies it. */
export interface SnapshotDb {
  connect(): Promise<SnapshotConn>;
}

/** The generated files, by logical name. */
export const GENERATION_FILES = ['results', 'receipts', 'companies', 'tombstones', 'health'] as const;
export type GenerationFile = (typeof GENERATION_FILES)[number];

/** Counts only: no URL, no title, no company name, no id. */
export interface BuildReport {
  readonly g: number;
  readonly cutAt: string;
  readonly activeLabel: string;
  /** Rows of `visible_postings` at the cut. `postings + sum(heldOut)` equals it. */
  readonly viewRows: number;
  /** Published members (rows of the results blob). */
  readonly postings: number;
  /** Distinct `card_id`s of the published members. */
  readonly cards: number;
  readonly detailsWritten: number;
  readonly detailsReused: number;
  readonly bytesWritten: number;
  /** Calls of `store.put`, the detail blobs included. */
  readonly writes: number;
  readonly statements: number;
  readonly durationsMs: Readonly<Record<string, number>>;
  readonly heldOut: Readonly<Record<string, number>>;
  readonly dropped: Readonly<Record<string, number>>;
  readonly mapped: {
    readonly remoteFromUnmapped: Readonly<Record<string, number>>;
    readonly applyUrlCanonicalised: number;
    readonly applyFallbackToUrl: number;
    /** Published country-only postings (no city, not remote, place_countries non-empty). */
    readonly countryOnly: number;
  };
  readonly unknownCounts: Readonly<Record<string, number>>;
  /** Bytes and SHA-256 of each generation file (`g{N}/…`), the candidate manifest included. */
  readonly files: Readonly<Record<string, { readonly bytes: number; readonly sha256: string }>>;
  /** Rows of the view and published members, per source (`boards.ats`). */
  readonly perSource: Readonly<Record<string, { readonly view: number; readonly published: number }>>;
  readonly knownIds: number;
  readonly tombstones: number;
  readonly previousGeneration: number | null;
  /** The policy identity of the cut (D14a-2): what D14b compares under the policy-row lock when it advances the pointer. */
  readonly policy: { readonly activeLabel: string; readonly activatedAt: string; readonly lastActivationAt: string | null; readonly fieldPolicyDigest: string };
}

export interface BuildHooks {
  /** Called after each batch of the keyset read has been mapped and its detail blobs stored (test seam: sample memory, move the pointer). */
  afterBatch?(info: { batch: number; rows: number }): void | Promise<void>;
  /** Called at the end of a phase of the build (`previous`, `assembled`, `staged`): a test seam to sample memory or to move the world between two steps. */
  phase?(name: 'previous' | 'assembled' | 'staged'): void | Promise<void>;
}

export interface BuildOptions {
  /** Rows per keyset batch (default 2,000). */
  readonly batchSize?: number;
  readonly schedulePolicy?: SchedulePolicy;
  /** The most tombstones of a generation (default 20,000). Group (a), the previously published ones, is never cut by it. */
  readonly tombstonesMax?: number;
}

export const SNAPSHOT_ERROR_CODES = [
  'no_active_policy', // the pointer holds the bootstrap label: nothing was ever activated
  'ttl_mismatch', // `visibility_settings.board_max_age` is not RECEIPT_TTL_MS: the contract and the database disagree
  'policy_moved', // the active label or its activation instant changed while the generation was built (C6): never publish
  'invalid_blob', // a generated blob failed its schema (a defect of the builder, never data)
  'invariant', // published + held out is not the view count, or another count the contract needs did not add up
  'store_failed', // the store refused a write
] as const;
export type SnapshotErrorCode = (typeof SNAPSHOT_ERROR_CODES)[number];

export class SnapshotError extends Error {
  readonly code: SnapshotErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(code: SnapshotErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'SnapshotError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

/** A sorted, bounded counter: counts by key, at most `cap` distinct keys (the rest is `other`), output keys in code point order. */
export class Tally {
  private readonly map = new Map<string, number>();
  private readonly cap: number;
  constructor(cap = 64) {
    this.cap = cap;
  }
  add(key: string, by = 1): void {
    if (this.map.has(key)) this.map.set(key, (this.map.get(key) ?? 0) + by);
    else if (this.map.size < this.cap) this.map.set(key, by);
    else this.map.set('other', (this.map.get('other') ?? 0) + by);
  }
  get(key: string): number {
    return this.map.get(key) ?? 0;
  }
  total(): number {
    let sum = 0;
    for (const value of this.map.values()) sum += value;
    return sum;
  }
  toRecord(): Record<string, number> {
    return Object.fromEntries([...this.map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
}
