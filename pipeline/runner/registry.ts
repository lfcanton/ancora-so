/**
 * The adapter registry, in data (row D15a): `boards.ats` to the adapter that fetches it. One row per source; adding a source is adding a row (and its factory) here.
 * A board whose `ats` is not a key of the registry the runner is given is a typed skip, never an error and never a fetch (`runBoard`).
 */
import type { Adapter } from '../core/adapter.ts';
import type { GuardDeps } from '../etiquette/guardedFetch.ts';
import { createAshbyAdapter, ASHBY_HOST, ASHBY_SOURCE, SLUG_PATTERN as ASHBY_SLUG_PATTERN } from '../adapters/ashby/index.ts';
import { createGreenhouseAdapter, GREENHOUSE_HOST, GREENHOUSE_SOURCE, SLUG_PATTERN as GREENHOUSE_SLUG_PATTERN } from '../adapters/greenhouse/index.ts';
import { createLeverAdapter, LEVER_HOSTS, LEVER_SOURCE, SLUG_PATTERN as LEVER_SLUG_PATTERN } from '../adapters/lever/index.ts';
import { createPersonioAdapter, PERSONIO_DOMAINS, PERSONIO_SOURCE, personioHost, SLUG_PATTERN as PERSONIO_SLUG_PATTERN } from '../adapters/personio/index.ts';
import { createRecruiteeAdapter, RECRUITEE_SOURCE, recruiteeHost, SLUG_PATTERN as RECRUITEE_SLUG_PATTERN } from '../adapters/recruitee/index.ts';
import { createWorkdayAdapter, SITE_PATTERN as WORKDAY_SITE_PATTERN, TENANTS as WORKDAY_TENANT_LIST, WORKDAY_SOURCE } from '../adapters/workday/index.ts';
import { createWorkableAdapter, SLUG_PATTERN as WORKABLE_SLUG_PATTERN, WORKABLE_HOST, WORKABLE_SOURCE } from '../adapters/workable/index.ts';
import { createTeamtailorAdapter, SLUG_PATTERN as TEAMTAILOR_SLUG_PATTERN, TEAMTAILOR_SOURCE, teamtailorHost } from '../adapters/teamtailor/index.ts';
import { createPinpointAdapter, SLUG_PATTERN as PINPOINT_SLUG_PATTERN, PINPOINT_SOURCE, pinpointHost } from '../adapters/pinpoint/index.ts';
import { BAMBOOHR_SOURCE, bamboohrHost, createBambooHrAdapter, SLUG_PATTERN as BAMBOOHR_SLUG_PATTERN } from '../adapters/bamboohr/index.ts';
import { BREEZY_SOURCE, breezyHost, createBreezyAdapter, SLUG_PATTERN as BREEZY_SLUG_PATTERN } from '../adapters/breezy/index.ts';
import type { AdapterEntry } from './types.ts';

interface AdapterRow {
  readonly ats: string;
  readonly create: (deps: GuardDeps) => Adapter;
  /**
   * Greenhouse, Workday, Workable and BambooHR fetch the list and then the detail of the postings that are new or changed (architecture §4.4); the others return everything in their (first) request, Teamtailor's in one request per page of 100.
   * Workday MUST be `true` (D26d-8): without `known` every run would fetch the same first slice of details for ever and a big tenant would never converge (D26d-3).
   */
  readonly indexThenDetail: boolean;
  /** The slug shape the adapter itself accepts (D18: the seed import validates a slug against it, never against a copy). Workday's slug is the career SITE name. */
  readonly slugPattern: RegExp;
  /** The hosts the adapter accepts for a slug, the first one the default (D18: the seed import derives and checks a board's host from this). Workday: the hosts of the curated tenants that list the site (the adapter refuses any other). */
  readonly hostsFor: (slug: string) => readonly string[];
}

export const ADAPTER_ROWS: readonly AdapterRow[] = Object.freeze([
  { ats: GREENHOUSE_SOURCE, create: createGreenhouseAdapter, indexThenDetail: true, slugPattern: GREENHOUSE_SLUG_PATTERN, hostsFor: () => [GREENHOUSE_HOST] },
  { ats: LEVER_SOURCE, create: createLeverAdapter, indexThenDetail: false, slugPattern: LEVER_SLUG_PATTERN, hostsFor: () => LEVER_HOSTS },
  { ats: ASHBY_SOURCE, create: createAshbyAdapter, indexThenDetail: false, slugPattern: ASHBY_SLUG_PATTERN, hostsFor: () => [ASHBY_HOST] },
  { ats: RECRUITEE_SOURCE, create: createRecruiteeAdapter, indexThenDetail: false, slugPattern: RECRUITEE_SLUG_PATTERN, hostsFor: (slug: string) => [recruiteeHost(slug)] },
  { ats: PERSONIO_SOURCE, create: createPersonioAdapter, indexThenDetail: false, slugPattern: PERSONIO_SLUG_PATTERN, hostsFor: (slug: string) => PERSONIO_DOMAINS.map((domain) => personioHost(slug, domain)) },
  {
    ats: WORKDAY_SOURCE,
    create: (deps) => createWorkdayAdapter(deps),
    indexThenDetail: true,
    slugPattern: WORKDAY_SITE_PATTERN,
    hostsFor: (slug: string) => WORKDAY_TENANT_LIST.filter((tenant) => tenant.site === slug).map((tenant) => tenant.host),
  },
  // D26a: the index is one request, the detail one per new job (its revision is the list's `published_on`); the first run converges over several runs like Workday's (`MAX_DETAILS_PER_RUN`).
  { ats: WORKABLE_SOURCE, create: createWorkableAdapter, indexThenDetail: true, slugPattern: WORKABLE_SLUG_PATTERN, hostsFor: () => [WORKABLE_HOST] },
  // D26b: the feed is paged (100 items a page, at most 30 pages) and every page carries its descriptions: no detail step, no revision, so NOT index-then-detail. The host is per company.
  { ats: TEAMTAILOR_SOURCE, create: createTeamtailorAdapter, indexThenDetail: false, slugPattern: TEAMTAILOR_SLUG_PATTERN, hostsFor: (slug: string) => [teamtailorHost(slug)] },
  // D28a: ONE request returns the whole board with every description (the feed has no paging, no detail route and no change stamp), so NOT index-then-detail. The host is per company (`{company}.pinpointhq.com`), and the vendor's own labels (`www`, `developers` ...) are no slug.
  { ats: PINPOINT_SOURCE, create: createPinpointAdapter, indexThenDetail: false, slugPattern: PINPOINT_SLUG_PATTERN, hostsFor: (slug: string) => (PINPOINT_SLUG_PATTERN.test(slug) ? [pinpointHost(slug)] : []) },
  // D28b: the list is one request, the detail one per new or changed posting (its revision is the content stamp of the list item); the first run converges over several runs like Workable's (`MAX_DETAILS_PER_RUN`).
  // The host is per company (`{company}.bamboohr.com`); the adapter fetches only the curated tenants of `tenants.json` and throws for any other slug (W-AC1), and the vendor's own labels (`www`, `api` ...) are no slug.
  { ats: BAMBOOHR_SOURCE, create: createBambooHrAdapter, indexThenDetail: true, slugPattern: BAMBOOHR_SLUG_PATTERN, hostsFor: (slug: string) => (BAMBOOHR_SLUG_PATTERN.test(slug) ? [bamboohrHost(slug)] : []) },
  // D28c: ONE request returns the whole list (no description, no detail route and no change stamp), so NOT index-then-detail. The host is per company (`{company}.breezy.hr`),
  // the adapter fetches only the curated tenants of `tenants.json` and throws for any other slug (W-AC1), and the vendor's own labels (`www`, `api` ...) are no slug.
  { ats: BREEZY_SOURCE, create: createBreezyAdapter, indexThenDetail: false, slugPattern: BREEZY_SLUG_PATTERN, hostsFor: (slug: string) => (BREEZY_SLUG_PATTERN.test(slug) ? [breezyHost(slug)] : []) },
]);

/** The eleven adapters on one `GuardDeps` (one breaker, one policy, one sleep). */
export function createAdapterRegistry(guard: GuardDeps): Record<string, AdapterEntry> {
  const registry: Record<string, AdapterEntry> = {};
  for (const row of ADAPTER_ROWS) registry[row.ats] = { adapter: row.create(guard), indexThenDetail: row.indexThenDetail };
  return registry;
}
