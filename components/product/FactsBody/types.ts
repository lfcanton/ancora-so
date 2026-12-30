export type FactsHeadingLevel = 'h1' | 'h2';

export type FactsWorkMode = 'onsite' | 'hybrid' | 'remote';

export const REPORT_STATES = [
  'idle',
  'sending',
  'sent',
  'limited',
  'error',
  'unavailable',
] as const;
export type ReportState = (typeof REPORT_STATES)[number];

export interface JobLocation {
  city: string;
  country?: string;
  region?: string;
  /** True for the location that matches the active filters; it goes first in ActionsRow. */
  matched?: boolean;
}

export interface JobReceipt {
  /** Hours since the last healthy check are derived from minutes; null needs checkedFallback. */
  checkedAgeMinutes: number | null;
  /** Absolute time label for the SSR fallback (for example "Dec 20, 10:42"). */
  checkedFallback?: string;
}

export interface JobSummary {
  text: string;
  /** Shown only when the model marked it at or above the confidence threshold (AC-Q4). */
  confident: boolean;
}

export interface JobExperience {
  min: number;
  max?: number | null;
}

export interface JobBasics {
  level?: string | null;
  workMode?: FactsWorkMode | null;
  remoteFrom?: string | null;
  /** ISO alpha-2 remote-eligibility countries (C1 amendment `ca`). */
  remoteCountries?: readonly string[] | null;
  /** ISO alpha-2 country-only place codes (LOC2, J207 O2). */
  placeCountries?: readonly string[] | null;
  /** Already formatted for display, for example "€75k–90k / year". */
  salary?: string | null;
  /** Display date, for example "Dec 18". */
  posted?: string | null;
  /** Display date; shown only when it differs from posted (R14). */
  firstSeen?: string | null;
}

export interface JobFromPosting {
  keySkills?: readonly string[] | null;
  experience?: JobExperience | null;
  reportsTo?: string | null;
  portfolio?: string | null;
  interviews?: string | null;
  equity?: string | null;
  /** Display label, for example "Jan 1 · in 12 days". Omitted entirely when not given. */
  applyBy?: string | null;
  languages?: readonly string[] | null;
  visa?: string | null;
  relocation?: string | null;
  workingHours?: string | null;
  tools?: readonly string[] | null;
  employment?: string | null;
  team?: string | null;
}

export interface JobRoleLink {
  id: string;
  title: string;
  /** Defaults to `#job-${id}` (an in-place peek link in the prototype). */
  href?: string;
}

export interface JobCompany {
  name: string;
  logo: string | null;
  website?: string | null;
  industry?: string | null;
  founded?: number | string | null;
  headquarters?: string | null;
  size?: string | null;
  sizeYear?: number | string | null;
  country?: string | null;
  hiringSystem?: string | null;
  /** Other open roles for this company from the visible set only. */
  otherRoles?: readonly JobRoleLink[];
}

export interface SimilarRole {
  id: string;
  title: string;
  company: string;
  location?: string | null;
  logo?: string | null;
  level?: string | null;
  href: string;
}

export interface JobClosed {
  /** Display date, for example "Dec 17". */
  closedOn: string;
  similarRoles?: readonly SimilarRole[];
}

export interface JobFacts {
  id: string;
  title: string;
  company: JobCompany;
  locations: readonly JobLocation[];
  receipt: JobReceipt;
  /** Source terms allow a derived summary (R6); false hides any summary. */
  allowSummary?: boolean;
  summary?: JobSummary | null;
  focusTags?: readonly string[] | null;
  basics?: JobBasics | null;
  fromPosting?: JobFromPosting | null;
  closed?: JobClosed | null;
}
