import { formatFuseAge } from '../Fuse';
import type { CompanyStatus, CoverageCompany } from './types';
import {
  COMPANY_GROUP_LABELS,
  COMPANY_GROUP_ORDER,
  COMPANY_STATUS_LABELS,
} from './types';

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

export interface CoverageGroup {
  status: CompanyStatus;
  label: string;
  companies: CoverageCompany[];
}

/** Groups in the fixed order: Unreachable, Checking, Checked in the last 8 hours. */
export function groupCoverageCompanies(
  companies: readonly CoverageCompany[],
): CoverageGroup[] {
  return COMPANY_GROUP_ORDER.map((status) => ({
    status,
    label: COMPANY_GROUP_LABELS[status],
    companies: companies.filter((company) => company.status === status),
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

/** "2 h ago", or "Not yet" when the board has never had a healthy fetch. */
export function formatCoverageAge(hours: number | null | undefined): string {
  if (typeof hours !== 'number' || !Number.isFinite(hours)) return 'Not yet';
  return `${formatFuseAge(hours)} ago`;
}

/** Last-checked cell: "2 h ago · every 15 min" (C7: cadence shown as text). */
export function formatCoverageChecked(company: CoverageCompany): string {
  const age = formatCoverageAge(company.checkedAgeHours);
  const cadence = formatCadence(company.cadence);
  return cadence ? `${age} · ${cadence}` : age;
}

export function coverageWebsiteHref(website: string): string {
  const trimmed = website.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
