/**
 * Web data interface (W1): the only module the web uses to read postings.
 *
 * Every function takes the current time explicitly (`now`), is pure for a
 * given (source, now, query) and enforces the 8 h receipt expiry at request
 * time (C1 "Expiry, everywhere"): expired members are excluded from rows,
 * counts, facets, company role totals and similar roles. The fixture source
 * is swapped for the Blob reader in W10 without changing this API.
 */
import { allRolesFilters, type FilterFacets, type FilterState } from '../filters';
import type { Scope } from '../scope';
import { TAXONOMY, type Taxonomy } from '../taxonomy';
import { FIXTURE_SOURCE } from './fixture';
import { isFixtureSource } from './snapshot/adapters';
import { isVerifiedAhead } from '../freshness';
import {
  activeRowsAt,
  ageHours,
  ageMinutes,
  catalogFromFacets,
  catalogForRows,
  compareResultRows,
  configuredRoleCatalog,
  matchesEffectiveScope,
  resolveEffectiveScope,
  selectRows,
} from './query';
import {
  KNOWN_ID_TTL_MS,
  applyUrlSchema,
  isoDateTimeSchema,
  type CompanyBoard,
  type CompanyEntry,
  type DetailBlob,
  type ResultRow,
  type TombstoneEntry,
} from './schema';
import type { SnapshotSource } from './source';

export type TimeInput = string | number | Date;

export interface ReadOptions {
  now: TimeInput;
  /**
   * Injection seam for tests and the snapshot reader: defaults to the
   * production fixture source and the production taxonomy.
   */
  source?: SnapshotSource;
  taxonomy?: Taxonomy;
}

export interface ResultsQuery {
  /** Filter state from lib/filters; defaults to the worldwide all-roles view. */
  filters?: FilterState;
  /** Remaining free-text query over title and company. */
  q?: string;
  /**
   * Field scope (`{fields: [], roles: []}` or absent = all live fields).
   * When present it wins and `filters.roles` must be empty or equal to
   * `scope.roles`; a mismatch is an error result.
   */
  scope?: Scope;
}

export interface ResultRowWithReceipt extends ResultRow {
  board_id: string;
  verified_at: string;
  expires_at: string;
  /** Minutes since verified_at at the requested now; derived, never stored. */
  checked_age_minutes: number | null;
}

export interface ResultsPayload {
  generation: number;
  cut_at: string;
  rows: ResultRowWithReceipt[];
  facets: FilterFacets;
  /** Earliest expires_at among all active members, for cache lifetime bounds. */
  earliest_expires_at: string | null;
}

export interface JobReceiptView {
  verified_at: string;
  expires_at: string;
  checked_age_minutes: number | null;
}

export interface JobPayload {
  job: DetailBlob;
  company: CompanyEntry | null;
  receipt: JobReceiptView;
}

export type CompanyStatus = 'active' | 'checking' | 'unreachable';

export interface CompanyBoardView extends CompanyBoard {
  verified_at: string | null;
  expires_at: string | null;
  checked_age_hours: number | null;
}

export interface CompanyView extends Omit<CompanyEntry, 'boards'> {
  boards: CompanyBoardView[];
  /** C7 signed 8 h roll-up: active, checking (candidates only) or unreachable. */
  status: CompanyStatus;
  /** Newest healthy fetch among all its approved boards (C7). */
  checked_at: string | null;
  verified_at: string | null;
  expires_at: string | null;
  checked_age_hours: number | null;
  open_roles: number;
  roles: ResultRowWithReceipt[];
}

export interface CompaniesPayload {
  generation: number;
  cut_at: string;
  companies: CompanyView[];
}

export type UnavailableReason =
  | 'expired'
  | 'known_unavailable'
  | 'missing_asset';

export interface OkResult<T> {
  status: 'ok';
  data: T;
}

export interface UnavailableResult {
  status: 'unavailable';
  reason: UnavailableReason;
  /** Last healthy check for the unavailable state ("Last checked … ago"). */
  last_checked_at: string | null;
  verified_at: string | null;
  expires_at: string | null;
  checked_age_minutes: number | null;
  /**
   * Posting title when the member row or detail blob is still known to the
   * generation (W5: used only to build its canonical facts-page redirect).
   * Absent for known-ID index entries that left the view.
   */
  title?: string;
}

export interface ClosedResult {
  status: 'closed';
  tombstone: TombstoneEntry;
  /** Present on getJob closed results, filtered to unexpired rows at now. */
  similar_roles?: ResultRowWithReceipt[];
}

export interface NotFoundResult {
  status: 'notFound';
}

export interface ErrorResult {
  status: 'error';
  message: string;
}

export type DataResult<T> =
  | OkResult<T>
  | UnavailableResult
  | ClosedResult
  | NotFoundResult
  | ErrorResult;

const NOW_CUT_TOLERANCE_MS = 5 * 60 * 1000;
const KNOWN_ID_TTL_DAYS_MS = KNOWN_ID_TTL_MS;

function toMillis(now: TimeInput): number | null {
  if (typeof now === 'number') {
    return Number.isFinite(now) ? now : null;
  }
  if (now instanceof Date) {
    const ms = now.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof now === 'string') {
    // Same strict ISO date-time check the snapshot schema uses (W1-3).
    if (!isoDateTimeSchema.safeParse(now).success) return null;
    const ms = Date.parse(now);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function nowMillis(
  options: { now: TimeInput } | undefined,
  source: SnapshotSource,
): number | null {
  if (!options || options.now === undefined) return null;
  const ms = toMillis(options.now);
  if (ms === null) return null;
  const cutMs = Date.parse(source.manifest.cut_at);
  if (!Number.isFinite(cutMs)) return null;
  // An implausible now (before the snapshot cut) must never look fresh.
  if (ms < cutMs - NOW_CUT_TOLERANCE_MS) return null;
  return ms;
}

function defaultReadSource(): SnapshotSource {
  // In live mode every caller must pass the per-request pinned source; never
  // silently fall back to the fictional fixture (principle 1, fail closed).
  if (!isFixtureSource()) {
    throw new Error('live snapshot source requires a pinned snapshot per request');
  }
  return FIXTURE_SOURCE;
}

/**
 * Resolve the pinned source and taxonomy and fail closed when the manifest's
 * taxonomy revision differs from the active taxonomy (C1 GC-3).
 */
function readContext(options: {
  taxonomy?: Taxonomy;
  source?: SnapshotSource;
} | undefined): { source: SnapshotSource; taxonomy: Taxonomy; revisionMismatch: Error | null } {
  const source = options?.source ?? defaultReadSource();
  const taxonomy = options?.taxonomy ?? TAXONOMY;
  const mismatch =
    source.manifest.taxonomy_revision !== taxonomy.revision
      ? new Error(
          `Taxonomy revision mismatch: manifest has "${source.manifest.taxonomy_revision}" but the active taxonomy is "${taxonomy.revision}"`,
        )
      : null;
  return { source, taxonomy, revisionMismatch: mismatch };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function isOutsideKnownIdWindow(leftAt: string, nowMs: number): boolean {
  const leftMs = Date.parse(leftAt);
  if (!Number.isFinite(leftMs)) return true;
  return nowMs - leftMs > KNOWN_ID_TTL_DAYS_MS;
}

function errorResult(error: unknown): ErrorResult {
  const message =
    error instanceof Error && error.message ? error.message : 'Data error';
  return { status: 'error', message };
}

/**
 * True when a member receipt is expired at `now`: expired from exactly 8 h
 * inclusive (`now >= expires_at`). A missing or invalid receipt fails closed.
 */
export function isExpired(
  member:
    | { expires_at: string; verified_at?: string | null }
    | null
    | undefined,
  now: TimeInput,
): boolean {
  if (!member) return true;
  const nowMs = toMillis(now);
  if (nowMs === null) return true;
  const expiresMs = Date.parse(member.expires_at);
  if (!Number.isFinite(expiresMs)) return true;
  if (
    typeof member.verified_at === 'string' &&
    isVerifiedAhead(member.verified_at, nowMs)
  ) {
    return true;
  }
  return nowMs >= expiresMs;
}

function memberReceipt(
  id: string,
  source: SnapshotSource,
): { verified_at: string; expires_at: string; board_id: string } | null {
  const boardId = source.results.receipts_index.members[id];
  if (!boardId) return null;
  const member = source.receipts.members[id] ?? source.receipts.boards[boardId];
  if (!member) return null;
  return {
    board_id: boardId,
    verified_at: member.verified_at,
    expires_at: member.expires_at,
  };
}

function activeRowsWithReceipts(
  source: SnapshotSource,
  nowMs: number,
): ResultRowWithReceipt[] {
  const active = activeRowsAt(
    source.results.rows,
    source.results.receipts_index.members,
    source.receipts,
    nowMs,
  );
  const rows: ResultRowWithReceipt[] = [];
  for (const row of active) {
    const receipt = memberReceipt(row.id, source);
    if (!receipt) continue;
    rows.push({
      ...row,
      board_id: receipt.board_id,
      verified_at: receipt.verified_at,
      expires_at: receipt.expires_at,
      checked_age_minutes: ageMinutes(receipt.verified_at, nowMs),
    });
  }
  return rows;
}

function closedFromTombstone(entry: TombstoneEntry): ClosedResult {
  return { status: 'closed', tombstone: entry };
}

export function getResults(
  query: ResultsQuery,
  options: ReadOptions,
): DataResult<ResultsPayload> {
  try {
    const { source, taxonomy, revisionMismatch } = readContext(options);
    const nowMs = nowMillis(options, source);
    if (nowMs === null) return errorResult(new Error('Invalid now'));
    if (revisionMismatch) return errorResult(revisionMismatch);
    const active = activeRowsWithReceipts(source, nowMs);
    const activeRows = active;
    const configured = configuredRoleCatalog(taxonomy);
    const catalog = {
      ...catalogForRows(catalogFromFacets(source.results.facets), activeRows),
      fields: configured.fields,
      roles: configured.roles,
    };
    const freshnessById: Record<string, number> = {};
    for (const row of active) {
      freshnessById[row.id] = Date.parse(row.expires_at);
    }
    const selection = selectRows(
      activeRows,
      query.filters ?? allRolesFilters(),
      query.q ?? '',
      nowMs,
      catalog,
      { scope: query.scope, taxonomy, freshnessById },
    );
    const enrichedById = new Map(active.map((row) => [row.id, row]));
    const rows = selection.rows
      .map((row) => enrichedById.get(row.id))
      .filter((row): row is ResultRowWithReceipt => row !== undefined);
    // Cache bound covers every active member in the generation, even ones the
    // filter or search excluded (facets still count them).
    let earliest: string | null = null;
    for (const row of active) {
      if (
        earliest === null ||
        Date.parse(row.expires_at) < Date.parse(earliest)
      ) {
        earliest = row.expires_at;
      }
    }
    return {
      status: 'ok',
      data: clone({
        generation: source.manifest.generation,
        cut_at: source.manifest.cut_at,
        rows,
        facets: selection.facets,
        earliest_expires_at: earliest,
      }),
    };
  } catch (error) {
    return errorResult(error);
  }
}

function similarRolesFor(
  tombstone: TombstoneEntry,
  source: SnapshotSource,
  nowMs: number,
): ResultRowWithReceipt[] {
  const active = activeRowsWithReceipts(source, nowMs);
  const byId = new Map(active.map((row) => [row.id, row]));
  return tombstone.similar_ids
    .map((id) => byId.get(id))
    .filter((row): row is ResultRowWithReceipt => row !== undefined);
}

export function getJob(
  id: string,
  options: ReadOptions,
): DataResult<JobPayload> {
  try {
    const { source, revisionMismatch } = readContext(options);
    const nowMs = nowMillis(options, source);
    if (nowMs === null) return errorResult(new Error('Invalid now'));
    if (revisionMismatch) return errorResult(revisionMismatch);

    const row = source.results.rows.find((item) => item.id === id);
    if (row) {
      const receipt = memberReceipt(id, source);
      if (!receipt) {
        return {
          status: 'unavailable',
          reason: 'missing_asset',
          last_checked_at: null,
          verified_at: null,
          expires_at: null,
          checked_age_minutes: null,
          title: row.title,
        };
      }
      if (isVerifiedAhead(receipt.verified_at, nowMs)) {
        // Backlog 124 / W11-2: a future receipt is not a real check time, so
        // the unavailable state shows no time at all.
        return {
          status: 'unavailable',
          reason: 'expired',
          last_checked_at: null,
          verified_at: null,
          expires_at: null,
          checked_age_minutes: null,
          title: row.title,
        };
      }
      if (isExpired(receipt, nowMs)) {
        return {
          status: 'unavailable',
          reason: 'expired',
          last_checked_at: receipt.verified_at,
          verified_at: receipt.verified_at,
          expires_at: receipt.expires_at,
          checked_age_minutes: ageMinutes(receipt.verified_at, nowMs),
          title: row.title,
        };
      }
      const detail = source.details[id];
      if (!detail) {
        return {
          status: 'unavailable',
          reason: 'missing_asset',
          last_checked_at: receipt.verified_at,
          verified_at: receipt.verified_at,
          expires_at: receipt.expires_at,
          checked_age_minutes: ageMinutes(receipt.verified_at, nowMs),
          title: row.title,
        };
      }
      const company =
        source.companies.companies.find(
          (entry) => entry.id === detail.company_id,
        ) ?? null;
      return {
        status: 'ok',
        data: clone({
          job: detail,
          company,
          receipt: {
            verified_at: receipt.verified_at,
            expires_at: receipt.expires_at,
            checked_age_minutes: ageMinutes(receipt.verified_at, nowMs),
          },
        }),
      };
    }

    // Not in the snapshot: confirmed closure (tombstone) beats the known index.
    const tombstone = source.tombstones.entries.find(
      (entry) => entry.id === id,
    );
    if (tombstone) {
      if (isOutsideKnownIdWindow(tombstone.closed_at, nowMs)) {
        return { status: 'notFound' };
      }
      return {
        status: 'closed',
        tombstone: clone(tombstone),
        similar_roles: clone(similarRolesFor(tombstone, source, nowMs)),
      };
    }

    const known = source.manifest.known_ids.find((entry) => entry.id === id);
    if (known && !isOutsideKnownIdWindow(known.left_at, nowMs)) {
      if (known.state === 'closed') {
        const closedEntry = source.tombstones.entries.find(
          (entry) => entry.id === id,
        );
        if (closedEntry) {
          return closedFromTombstone(closedEntry);
        }
        return {
          status: 'unavailable',
          reason: 'missing_asset',
          last_checked_at: known.last_checked_at,
          verified_at: null,
          expires_at: null,
          checked_age_minutes: known.last_checked_at
            ? ageMinutes(known.last_checked_at, nowMs)
            : null,
        };
      }
      return {
        status: 'unavailable',
        reason: 'known_unavailable',
        last_checked_at: known.last_checked_at,
        verified_at: null,
        expires_at: null,
        checked_age_minutes: known.last_checked_at
          ? ageMinutes(known.last_checked_at, nowMs)
          : null,
      };
    }

    return { status: 'notFound' };
  } catch (error) {
    return errorResult(error);
  }
}

export function getCompanies(options: {
  now: TimeInput;
  scope?: Scope;
  taxonomy?: Taxonomy;
  source?: SnapshotSource;
}): DataResult<CompaniesPayload> {
  try {
    const { source, taxonomy, revisionMismatch } = readContext(options);
    const nowMs = nowMillis(options, source);
    if (nowMs === null) return errorResult(new Error('Invalid now'));
    if (revisionMismatch) return errorResult(revisionMismatch);
    const effective = resolveEffectiveScope([], options.scope, taxonomy);
    const active = activeRowsWithReceipts(source, nowMs);
    // One row per distinct card per company, scoped and representative by the
    // freshest passing member (ties by id); open_roles is that card count.
    const cardRowsByCompany = new Map<
      string,
      Map<string, ResultRowWithReceipt>
    >();
    for (const row of active) {
      if (!matchesEffectiveScope(row, effective, taxonomy)) continue;
      let cards = cardRowsByCompany.get(row.company_id);
      if (!cards) {
        cards = new Map();
        cardRowsByCompany.set(row.company_id, cards);
      }
      const current = cards.get(row.card_id);
      const fresh = Date.parse(row.expires_at);
      if (
        current === undefined ||
        fresh > Date.parse(current.expires_at) ||
        (fresh === Date.parse(current.expires_at) && row.id < current.id)
      ) {
        cards.set(row.card_id, row);
      }
    }
    const rolesByCompany = new Map<string, ResultRowWithReceipt[]>();
    for (const [companyId, cards] of cardRowsByCompany) {
      rolesByCompany.set(
        companyId,
        [...cards.values()].sort(compareResultRows),
      );
    }

    const companies: CompanyView[] = source.companies.companies.map(
      (company) => {
        const boardStates = company.boards.map((board) => {
          const receipt = source.receipts.boards[board.id];
          const age = receipt ? ageHours(receipt.verified_at, nowMs) : null;
          // Backlog 124: a verified_at more than five minutes ahead is not
          // stated: no fresh board, no age, Unreachable.
          const validReceipt = receipt !== undefined && age !== null && Number.isFinite(age);
          const view: CompanyBoardView = {
            ...board,
            verified_at: validReceipt ? receipt.verified_at : null,
            expires_at: validReceipt ? receipt.expires_at : null,
            checked_age_hours: validReceipt ? age : null,
          };
          return {
            view,
            tier: board.tier,
            receipt: validReceipt ? receipt : undefined,
            fresh: validReceipt && !isExpired(receipt, nowMs),
          };
        });
        const approved = boardStates.filter(
          (state) => state.tier !== 'candidate' && state.tier !== 'gone',
        );
        const status = deriveCompanyStatus(boardStates);
        let newestVerifiedAt: string | null = null;
        let newestExpiresAt: string | null = null;
        for (const state of approved) {
          const receipt = state.receipt;
          if (!receipt) continue;
          if (
            newestVerifiedAt === null ||
            Date.parse(receipt.verified_at) > Date.parse(newestVerifiedAt)
          ) {
            newestVerifiedAt = receipt.verified_at;
            newestExpiresAt = receipt.expires_at;
          }
        }
        const roles = rolesByCompany.get(company.id) ?? [];
        return {
          ...company,
          boards: boardStates.map((state) => state.view),
          status,
          checked_at: newestVerifiedAt,
          verified_at: newestVerifiedAt,
          expires_at: newestExpiresAt,
          checked_age_hours: newestVerifiedAt
            ? (() => {
                const age = ageHours(newestVerifiedAt, nowMs);
                return Number.isFinite(age) ? age : null;
              })()
            : null,
          open_roles: roles.length,
          roles,
        };
      },
    );

    return {
      status: 'ok',
      data: clone({
        generation: source.manifest.generation,
        cut_at: source.manifest.cut_at,
        companies,
      }),
    };
  } catch (error) {
    return errorResult(error);
  }
}

export function getTombstone(
  id: string,
  options: ReadOptions,
): DataResult<TombstoneEntry> {
  try {
    const { source, revisionMismatch } = readContext(options);
    const nowMs = nowMillis(options, source);
    if (nowMs === null) return errorResult(new Error('Invalid now'));
    if (revisionMismatch) return errorResult(revisionMismatch);
    const tombstone = source.tombstones.entries.find(
      (entry) => entry.id === id,
    );
    if (!tombstone) return { status: 'notFound' };
    if (isOutsideKnownIdWindow(tombstone.closed_at, nowMs)) {
      return { status: 'notFound' };
    }
    return { status: 'closed', tombstone: clone(tombstone) };
  } catch (error) {
    return errorResult(error);
  }
}

export interface ResolveOutPayload {
  url: string;
  location_index: number;
  company: string;
  /** Field of the job's role, derived from the taxonomy (GC-3). */
  field: string;
}

/**
 * C1 click-out resolver: resolves a location index against the pinned
 * snapshot's detail blob with the same expiry and 7-day known-ID rules as
 * getJob. Never guesses a URL.
 */
export function resolveOut(
  id: string,
  loc: unknown,
  options: ReadOptions,
): DataResult<ResolveOutPayload> {
  try {
    const { source, revisionMismatch } = readContext(options);
    const nowMs = nowMillis(options, source);
    if (nowMs === null) return errorResult(new Error('Invalid now'));
    if (revisionMismatch) return errorResult(revisionMismatch);
    const hasLoc = loc !== undefined;
    if (
      hasLoc &&
      (typeof loc !== 'number' || !Number.isInteger(loc) || loc < 0)
    ) {
      return { status: 'notFound' };
    }
    const locIndex = hasLoc ? (loc as number) : 0;

    const row = source.results.rows.find((item) => item.id === id);
    if (row) {
      const detail = source.details[id];
      // An index out of range (including any loc on a posting with no
      // location) is notFound even when the member has expired.
      if (hasLoc && detail && locIndex >= detail.locations.length) {
        return { status: 'notFound' };
      }
      const receipt = memberReceipt(id, source);
      if (!receipt) {
        return {
          status: 'unavailable',
          reason: 'missing_asset',
          last_checked_at: null,
          verified_at: null,
          expires_at: null,
          checked_age_minutes: null,
        };
      }
      if (isVerifiedAhead(receipt.verified_at, nowMs)) {
        return {
          status: 'unavailable',
          reason: 'expired',
          last_checked_at: null,
          verified_at: null,
          expires_at: null,
          checked_age_minutes: null,
        };
      }
      if (isExpired(receipt, nowMs)) {
        return {
          status: 'unavailable',
          reason: 'expired',
          last_checked_at: receipt.verified_at,
          verified_at: receipt.verified_at,
          expires_at: receipt.expires_at,
          checked_age_minutes: ageMinutes(receipt.verified_at, nowMs),
        };
      }
      if (!detail) {
        return {
          status: 'unavailable',
          reason: 'missing_asset',
          last_checked_at: receipt.verified_at,
          verified_at: receipt.verified_at,
          expires_at: receipt.expires_at,
          checked_age_minutes: ageMinutes(receipt.verified_at, nowMs),
        };
      }
      const applyUrl = applyUrlSchema.safeParse(detail.apply_url);
      if (!applyUrl.success) {
        return errorResult(new Error('Invalid apply_url'));
      }
      return {
        status: 'ok',
        data: {
          url: applyUrl.data,
          location_index: locIndex,
          company: row.company,
          field: detail.field,
        },
      };
    }

    const tombstone = source.tombstones.entries.find(
      (entry) => entry.id === id,
    );
    if (tombstone) {
      if (isOutsideKnownIdWindow(tombstone.closed_at, nowMs)) {
        return { status: 'notFound' };
      }
      return { status: 'closed', tombstone: clone(tombstone) };
    }

    const known = source.manifest.known_ids.find((entry) => entry.id === id);
    if (known && !isOutsideKnownIdWindow(known.left_at, nowMs)) {
      if (known.state === 'closed') {
        const closedEntry = source.tombstones.entries.find(
          (entry) => entry.id === id,
        );
        if (closedEntry) {
          if (isOutsideKnownIdWindow(closedEntry.closed_at, nowMs)) {
            return { status: 'notFound' };
          }
          return closedFromTombstone(clone(closedEntry));
        }
        return {
          status: 'unavailable',
          reason: 'missing_asset',
          last_checked_at: known.last_checked_at,
          verified_at: null,
          expires_at: null,
          checked_age_minutes: known.last_checked_at
            ? ageMinutes(known.last_checked_at, nowMs)
            : null,
        };
      }
      return {
        status: 'unavailable',
        reason: 'known_unavailable',
        last_checked_at: known.last_checked_at,
        verified_at: null,
        expires_at: null,
        checked_age_minutes: known.last_checked_at
          ? ageMinutes(known.last_checked_at, nowMs)
          : null,
      };
    }

    return { status: 'notFound' };
  } catch (error) {
    return errorResult(error);
  }
}

/**
 * C7 coverage status: active when any approved board is fresh; checking only
 * when the company's only boards are candidates; otherwise unreachable
 * (stale approved boards, no boards, or gone boards only).
 */
export function deriveCompanyStatus(
  boards: ReadonlyArray<{
    tier: CompanyBoard['tier'];
    fresh: boolean;
  }>,
): CompanyStatus {
  const approved = boards.filter(
    (board) => board.tier !== 'candidate' && board.tier !== 'gone',
  );
  if (approved.some((board) => board.fresh)) return 'active';
  if (approved.length > 0) return 'unreachable';
  const hasCandidate = boards.some((board) => board.tier === 'candidate');
  const hasGone = boards.some((board) => board.tier === 'gone');
  if (hasCandidate && !hasGone) return 'checking';
  return 'unreachable';
}

export { requestNow } from './source';
