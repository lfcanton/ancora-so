/**
 * Pure coverage mapper (row W8, AC-K15, AC-C1, C7, backlog 82).
 *
 * Fixture company entries from `getCompanies` become the `CoverageCompany`
 * view model that `CoverageList` and `CompanyPanel` render. No React, DOM,
 * clock or `next/*`: `now` arrives explicitly. Status follows the signed C7
 * rule (active when any approved board had a healthy fetch in the last 8 h,
 * checking when the company's only boards are candidates, unreachable when
 * no approved board is fresh for more than/equal 8 h); cadence is text only
 * and the parked cadence-aware status is not implemented.
 */
import { clampedAgeMs, isVerifiedAhead } from '../freshness';
import { canonicalJobPath } from '../job-page/slug';
import { placeText } from '../place';
import type {
  CompanyStatus,
  CompanyRole,
  CoverageCompany,
} from '../../components/product/CoverageList/types';

export type TimeInput = string | number | Date;

/** C7 signed window: a board healthy fetch is fresh for strictly under 8 h. */
export const COVERAGE_ACTIVE_WINDOW_HOURS = 8;

const HOUR_MS = 60 * 60 * 1000;
const WINDOW_MS = COVERAGE_ACTIVE_WINDOW_HOURS * HOUR_MS;
export const DEFAULT_MAX_COVERAGE_ROLES = 5;

export interface CoverageBoardInput {
  id?: string;
  ats?: string | null;
  tier: string;
  cadence?: string | null;
  verified_at?: string | null;
  expires_at?: string | null;
  checked_age_hours?: number | null;
}

export interface CoverageRoleLocationInput {
  city?: string | null;
  country?: string | null;
  region?: string | null;
}

export interface CoverageRoleInput {
  id: string;
  title: string;
  href?: string | null;
  locations?: readonly CoverageRoleLocationInput[];
  workMode?: string | null;
  remoteFrom?: string | null;
  remoteCountries?: readonly string[] | null;
  placeCountries?: readonly string[] | null;
  level?: string | null;
}

/** Structural mirror of `CompanyView` (lib/data): no lib/data import here. */
export interface CoverageCompanyInput {
  id: string;
  name: string;
  logo?: string | null;
  country?: string | null;
  country_name?: string | null;
  website?: string | null;
  industry?: string | null;
  founded?: number | string | null;
  headquarters?: string | null;
  size?: string | null;
  size_year?: number | string | null;
  boards?: readonly CoverageBoardInput[];
  open_roles?: number | null;
  roles?: readonly CoverageRoleInput[];
  status?: string | null;
  checked_at?: string | null;
  checked_age_hours?: number | null;
}

export interface ToCoverageOptions {
  now: TimeInput;
  /**
   * Visible roles from `getResults` scoped to the page, keyed by company id.
   * When omitted the company's own `roles` list is used. At most the first 5
   * are attached to the panel; the total stays the `getCompanies` count.
   */
  rolesByCompany?:
    | ReadonlyMap<string, readonly CoverageRoleInput[]>
    | Readonly<Record<string, readonly CoverageRoleInput[]>>;
  maxRoles?: number;
}

export function toMillis(now: TimeInput): number {
  if (typeof now === 'number') return Number.isFinite(now) ? now : NaN;
  if (now instanceof Date) {
    const ms = now.getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }
  if (typeof now === 'string') {
    const ms = Date.parse(now);
    return Number.isFinite(ms) ? ms : NaN;
  }
  return NaN;
}

function isValidAge(hours: unknown): hours is number {
  return typeof hours === 'number' && Number.isFinite(hours) && hours >= 0;
}

export function isApprovedBoard(board: Pick<CoverageBoardInput, 'tier'>): boolean {
  return board.tier !== 'candidate' && board.tier !== 'gone';
}

/** Verified time of a board in ms, or null when it was never fetched. */
function boardVerifiedMs(
  board: CoverageBoardInput,
  nowMs: number,
): number | null {
  if (typeof board.verified_at === 'string' && board.verified_at.trim() !== '') {
    const ms = Date.parse(board.verified_at);
    if (Number.isFinite(ms)) {
      // Backlog 124: more than five minutes ahead is not stated.
      if (isVerifiedAhead(board.verified_at, nowMs)) return null;
      return ms;
    }
  }
  if (isValidAge(board.checked_age_hours) && Number.isFinite(nowMs)) {
    return nowMs - board.checked_age_hours * HOUR_MS;
  }
  return null;
}

function boardFresh(
  board: CoverageBoardInput,
  verifiedMs: number | null,
  nowMs: number,
): boolean {
  if (verifiedMs === null || !Number.isFinite(nowMs)) return false;
  if (typeof board.expires_at === 'string' && board.expires_at.trim() !== '') {
    const expiresMs = Date.parse(board.expires_at);
    if (Number.isFinite(expiresMs)) return nowMs < expiresMs;
  }
  const age = clampedAgeMs(new Date(verifiedMs).toISOString(), nowMs);
  return age !== null && age < WINDOW_MS;
}

export interface CoverageDerivation {
  status: CompanyStatus;
  checkedAt: string | null;
  checkedAgeHours: number | null;
  cadence: string | null;
  hiringSystem: string | null;
}

/**
 * Derive status, last healthy check and cadence text from the company's
 * boards at `now`. Active needs an approved board fetched under 8 h ago;
 * at exactly 8 h the receipt is expired (C1 `>= expires_at`), so the company
 * is Unreachable unless another approved board is fresher.
 */
export function deriveCoverageFromBoards(
  company: Pick<
    CoverageCompanyInput,
    'boards' | 'status' | 'checked_at' | 'checked_age_hours'
  >,
  now: TimeInput,
): CoverageDerivation {
  const nowMs = toMillis(now);
  const boards = company.boards ?? [];

  if (boards.length === 0) {
    // Defensive fallback for entries without boards (never the fixture path):
    // keep an age/status pair mutually consistent.
    const rawFallbackMs =
      typeof company.checked_at === 'string'
        ? Date.parse(company.checked_at)
        : isValidAge(company.checked_age_hours) && Number.isFinite(nowMs)
          ? nowMs - company.checked_age_hours * HOUR_MS
          : NaN;
    const fallbackMs =
      Number.isFinite(rawFallbackMs) &&
      typeof company.checked_at === 'string' &&
      isVerifiedAhead(company.checked_at, nowMs)
        ? NaN
        : rawFallbackMs;
    const age =
      Number.isFinite(fallbackMs) && Number.isFinite(nowMs)
        ? Math.max(0, (nowMs - fallbackMs) / HOUR_MS)
        : isValidAge(company.checked_age_hours)
          ? company.checked_age_hours
          : null;
    const status: CompanyStatus =
      company.status === 'checking'
        ? age === null || age < COVERAGE_ACTIVE_WINDOW_HOURS
          ? 'checking'
          : 'unreachable'
        : company.status === 'active'
          ? age !== null && age < COVERAGE_ACTIVE_WINDOW_HOURS
            ? 'active'
            : 'unreachable'
          : 'unreachable';
    return {
      status,
      checkedAt:
        typeof company.checked_at === 'string' &&
        company.checked_at !== '' &&
        Number.isFinite(fallbackMs)
          ? company.checked_at
          : Number.isFinite(fallbackMs)
            ? new Date(fallbackMs).toISOString()
            : null,
      checkedAgeHours: age,
      cadence: null,
      hiringSystem: null,
    };
  }

  const approved = boards.filter(isApprovedBoard);
  const hasCandidate = boards.some((board) => board.tier === 'candidate');
  const hasGone = boards.some((board) => board.tier === 'gone');

  let newestApprovedMs: number | null = null;
  let newestApprovedBoard: CoverageBoardInput | null = null;
  let hasFreshApproved = false;
  for (const board of approved) {
    const verifiedMs = boardVerifiedMs(board, nowMs);
    if (verifiedMs === null) continue;
    if (newestApprovedMs === null || verifiedMs > newestApprovedMs) {
      newestApprovedMs = verifiedMs;
      newestApprovedBoard = board;
    }
    if (boardFresh(board, verifiedMs, nowMs)) hasFreshApproved = true;
  }

  const status: CompanyStatus = hasFreshApproved
    ? 'active'
    : approved.length > 0
      ? 'unreachable'
      : hasCandidate && !hasGone
        ? 'checking'
        : 'unreachable';

  const checkedAgeHours =
    newestApprovedMs !== null && Number.isFinite(nowMs)
      ? Math.max(0, (nowMs - newestApprovedMs) / HOUR_MS)
      : null;
  const checkedAt =
    newestApprovedMs !== null
      ? new Date(newestApprovedMs).toISOString()
      : null;

  // Cadence is shown as text (C7): the newest healthy approved board, else
  // the first board that states one.
  const cadenceBoard =
    newestApprovedBoard ??
    approved.find((board) => Boolean(board.cadence?.trim())) ??
    boards.find((board) => Boolean(board.cadence?.trim())) ??
    boards[0];
  const cadence =
    typeof cadenceBoard?.cadence === 'string' &&
    cadenceBoard.cadence.trim() !== ''
      ? cadenceBoard.cadence.trim()
      : null;

  const hiringSystem =
    boards.find((board) => typeof board.ats === 'string' && board.ats.trim() !== '')
      ?.ats?.trim() ?? null;

  return { status, checkedAt, checkedAgeHours, cadence, hiringSystem };
}

function normalizeRoles(
  company: CoverageCompanyInput,
  rolesByCompany: ToCoverageOptions['rolesByCompany'],
): readonly CoverageRoleInput[] {
  if (rolesByCompany !== undefined) {
    if (rolesByCompany instanceof Map) {
      const fromMap = rolesByCompany.get(company.id);
      if (fromMap !== undefined) return fromMap;
    } else {
      const fromRecord = (
        rolesByCompany as Readonly<Record<string, readonly CoverageRoleInput[]>>
      )[company.id];
      if (fromRecord !== undefined) return fromRecord;
    }
  }
  return company.roles ?? [];
}

function toCompanyRole(role: CoverageRoleInput): CompanyRole {
  const href =
    typeof role.href === 'string' && role.href.trim() !== ''
      ? role.href
      : canonicalJobPath(role.id, role.title);
  const cityNames = (role.locations ?? [])
    .map((location) =>
      typeof location.city === 'string' ? location.city.trim() : '',
    )
    .filter(Boolean);
  const place = placeText(
    {
      cities: cityNames,
      workMode: role.workMode,
      remoteFrom: role.remoteFrom,
      remoteCountries: role.remoteCountries,
      placeCountries: role.placeCountries,
    },
    { maxCities: 2 },
  );
  const level =
    typeof role.level === 'string' && role.level.trim() !== ''
      ? role.level.trim()
      : null;
  const subtitleParts = [place, level].filter(
    (part): part is string => Boolean(part),
  );
  return {
    id: role.id,
    title: role.title,
    href,
    ...(subtitleParts.length > 0 ? { subtitle: subtitleParts.join(' · ') } : {}),
  };
}

function presentText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function presentScalar(value: number | string | null | undefined): number | string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return null;
}

/** Map one company entry to the CoverageList/CompanyPanel view model. */
export function toCoverageCompany(
  company: CoverageCompanyInput,
  options: ToCoverageOptions,
): CoverageCompany {
  const derivation = deriveCoverageFromBoards(company, options.now);
  const maxRoles = options.maxRoles ?? DEFAULT_MAX_COVERAGE_ROLES;
  const sourceRoles = normalizeRoles(company, options.rolesByCompany);
  const roles = sourceRoles.slice(0, maxRoles).map(toCompanyRole);
  const openRoles =
    typeof company.open_roles === 'number' &&
    Number.isFinite(company.open_roles) &&
    company.open_roles >= 0
      ? company.open_roles
      : sourceRoles.length;

  return {
    id: company.id,
    name: company.name,
    logo: company.logo ?? null,
    status: derivation.status,
    hiringSystem: derivation.hiringSystem,
    country: company.country_name ?? company.country ?? null,
    openRoles,
    roles,
    checkedAgeHours: derivation.checkedAgeHours,
    checkedAt: derivation.checkedAt,
    cadence: derivation.cadence,
    website: company.website ?? null,
    industry: presentText(company.industry),
    founded: presentScalar(company.founded),
    headquarters: presentText(company.headquarters),
    size: presentText(company.size),
    sizeYear: presentScalar(company.size_year),
  };
}

/** Map every company entry, preserving order. */
export function toCoverage(
  companies: readonly CoverageCompanyInput[],
  options: ToCoverageOptions,
): CoverageCompany[] {
  return companies.map((company) => toCoverageCompany(company, options));
}
