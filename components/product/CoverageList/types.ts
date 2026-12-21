/**
 * Coverage types (AC-K15, AC-C1, C7).
 *
 * The status and last-checked age are computed upstream from all approved
 * boards per C7: Active when any approved board had a healthy fetch in the
 * last 8 hours, Checking when its only boards are candidates, Unreachable
 * when no approved board had a healthy fetch for more than 8 hours. The age
 * is the newest healthy fetch among all approved boards. Cadence is shown as
 * text only (the cadence-aware status proposal is parked).
 */

export const COMPANY_STATUSES = ['unreachable', 'checking', 'active'] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const COMPANY_GROUP_ORDER: readonly CompanyStatus[] = [
  'unreachable',
  'checking',
  'active',
];

export const COMPANY_STATUS_LABELS: Readonly<Record<CompanyStatus, string>> = {
  unreachable: 'Unreachable',
  checking: 'Checking',
  active: 'Active',
};

export const COMPANY_GROUP_LABELS: Readonly<Record<CompanyStatus, string>> = {
  unreachable: 'Unreachable',
  checking: 'Checking',
  active: 'Checked in the last 8 hours',
};

export interface CompanyRole {
  id: string;
  title: string;
  /** Link target in the visible roles list; defaults to `#job-${id}`. */
  href?: string;
  /** Optional meta line under the title, for example "Berlin · Senior". */
  subtitle?: string | null;
}

export interface CoverageCompany {
  id: string;
  name: string;
  /** Logo URL served from our storage; null or missing falls back to initials (AC-K26). */
  logo?: string | null;
  status: CompanyStatus;
  hiringSystem?: string | null;
  /** Display country name, for example "Germany". */
  country?: string | null;
  /** Visible open design roles; defaults to `roles.length` when omitted. */
  openRoles?: number;
  /** Open roles from the visible set, shown in the company panel (AC-K15). */
  roles?: readonly CompanyRole[];
  /** Hours since the newest healthy fetch among all approved boards (C7). */
  checkedAgeHours?: number | null;
  /**
   * ISO time of the newest healthy fetch among all approved boards (C7).
   * When present with the page's anchored `now`, relative ages are derived
   * from it; before hydration the UI prints a neutral absolute UTC time.
   */
  checkedAt?: string | null;
  /** Board cadence, for example "15 min" (rendered "every 15 min") or "every 15 min". */
  cadence?: string | null;
  website?: string | null;
  industry?: string | null;
  founded?: number | string | null;
  headquarters?: string | null;
  size?: string | null;
  sizeYear?: number | string | null;
}
