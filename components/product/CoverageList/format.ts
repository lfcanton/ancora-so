import { isVerifiedAhead } from '../../../lib/freshness';
import { formatFuseAge } from '../Fuse';
import type { CompanyStatus, CoverageCompany } from './types';
import {
  COMPANY_GROUP_LABELS,
  COMPANY_GROUP_ORDER,
  COMPANY_STATUS_LABELS,
} from './types';

/** C7 signed 8 h window; a board is fresh strictly under 8 h. */
export const COVERAGE_ACTIVE_WINDOW_HOURS = 8;

function validAge(hours: unknown): hours is number {
  return typeof hours === 'number' && Number.isFinite(hours) && hours >= 0;
}

/** Lowercase and strip diacritics, so "diseño" matches "diseno" (AC-R8). */
export function normalizeCompanyText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function filterCoverageCompanies(
  companies: readonly CoverageCompany[],
  query: string | null | undefined,
): CoverageCompany[] {
  const needle = normalizeCompanyText((query ?? '').trim());
  if (!needle) return [...companies];
  return companies.filter((company) =>
    normalizeCompanyText(company.name).includes(needle),
  );
}

/**
 * Age in hours at the page's anchored `now` (milliseconds), or null when
 * unknown. With a finite `now` and `checkedAt`, the age is derived from the
 * timestamp; before hydration (or in catalog stories) the supplied
 * `checkedAgeHours` is kept. Nothing here reads the wall clock.
 */
export function coverageAgeHours(
  company: Pick<CoverageCompany, 'checkedAgeHours' | 'checkedAt'>,
  nowMs?: number | null,
): number | null {
  if (
    typeof company.checkedAt === 'string' &&
    company.checkedAt.trim() !== '' &&
    typeof nowMs === 'number' &&
    Number.isFinite(nowMs)
  ) {
    const checkedMs = Date.parse(company.checkedAt);
    if (Number.isFinite(checkedMs)) {
      // Backlog 124: more than five minutes ahead reads as not stated.
      if (isVerifiedAhead(company.checkedAt, nowMs)) return null;
      return Math.max(0, (nowMs - checkedMs) / 3_600_000);
    }
  }
  return validAge(company.checkedAgeHours) ? company.checkedAgeHours : null;
}

/** Polite count helper for the Companies live region ("1 company", "4 companies"). */
export function formatCompanyCount(count: number): string {
  return `${count} ${count === 1 ? 'company' : 'companies'}`;
}

/**
 * Backlog 82 (a): derive the displayed status/group from status and age
 * together. An "active" company with a null or >= 8 h age is never shown
 * under "Checked in the last 8 hours" (it becomes Unreachable); a checking
 * company with a null age (candidate boards only) stays Checking.
 */
export function deriveCoverageStatus(
  company: Pick<CoverageCompany, 'status' | 'checkedAgeHours' | 'checkedAt'>,
  nowMs?: number | null,
): CompanyStatus {
  const age = coverageAgeHours(company, nowMs);
  if (company.status === 'checking') {
    return age !== null && age >= COVERAGE_ACTIVE_WINDOW_HOURS
      ? 'unreachable'
      : 'checking';
  }
  if (company.status === 'active') {
    return age !== null && age < COVERAGE_ACTIVE_WINDOW_HOURS
      ? 'active'
      : 'unreachable';
  }
  return 'unreachable';
}

export interface CoverageGroup {
  status: CompanyStatus;
  label: string;
  companies: CoverageCompany[];
}

/**
 * Groups in the fixed order: Unreachable, Checking, Checked in the last 8
 * hours. Each company is grouped by the derived status (backlog 82 a).
 */
export function groupCoverageCompanies(
  companies: readonly CoverageCompany[],
  nowMs?: number | null,
): CoverageGroup[] {
  const withStatus = companies.map((company) => ({
    ...company,
    status: deriveCoverageStatus(company, nowMs),
  }));
  return COMPANY_GROUP_ORDER.map((status) => ({
    status,
    label: COMPANY_GROUP_LABELS[status],
    companies: withStatus.filter((company) => company.status === status),
  })).filter((group) => group.companies.length > 0);
}

export function coverageStatusLabel(status: CompanyStatus): string {
  return COMPANY_STATUS_LABELS[status];
}

export function coverageOpenRoles(company: CoverageCompany): number {
  return company.openRoles ?? company.roles?.length ?? 0;
}

/** Formats a cadence value as the text phrase "every {cadence}". */
export function formatCadence(cadence: string | null | undefined): string {
  const trimmed = cadence?.trim();
  if (!trimmed) return '';
  return /^every\b/i.test(trimmed) ? trimmed : `every ${trimmed}`;
}

/** "2 h ago", an absolute UTC fallback, or "Not yet" when never fetched. */
export function formatCoverageAge(
  hours: number | null | undefined,
  fallback?: string | null,
): string {
  if (typeof hours === 'number' && Number.isFinite(hours)) {
    return `${formatFuseAge(hours)} ago`;
  }
  if (typeof fallback === 'string' && fallback.trim() !== '') {
    return fallback;
  }
  return 'Not yet';
}

/** Neutral absolute UTC label for SSR before the anchored clock hydrates. */
export function coverageCheckedFallbackLabel(
  checkedAt: string | null | undefined,
): string | undefined {
  if (typeof checkedAt !== 'string' || checkedAt.trim() === '') return undefined;
  const ms = Date.parse(checkedAt);
  if (!Number.isFinite(ms)) return undefined;
  const formatted = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(new Date(ms));
  return `${formatted} UTC`;
}

export interface CoverageCheckedOptions {
  hours?: number | null;
  /** Absolute UTC fallback used instead of a relative age (SSR, W4a style). */
  fallback?: string | null;
}

/** Last-checked cell: "2 h ago · every 15 min" (C7: cadence shown as text). */
export function formatCoverageChecked(
  company: CoverageCompany,
  options?: CoverageCheckedOptions,
): string {
  const hours =
    options === undefined
      ? validAge(company.checkedAgeHours)
        ? company.checkedAgeHours
        : null
      : options.hours ?? null;
  const fallback = options === undefined ? undefined : options.fallback;
  const age = formatCoverageAge(hours, fallback);
  const cadence = formatCadence(company.cadence);
  return cadence ? `${age} · ${cadence}` : age;
}

export function coverageWebsiteHref(website: string): string {
  const trimmed = website.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
