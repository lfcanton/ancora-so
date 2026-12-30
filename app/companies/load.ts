/**
 * Server-side loader for the Companies page (row W8). Reads only through the
 * public `lib/data` entry point (`getCompanies`, `getResults`, principle 6).
 * No clock read here: `now` arrives from `requestNow()` at the route.
 *
 * Scope: the proxy only rewrites `/` for the region bucket (and nothing for
 * `/companies`), so no URL scope convention exists for this path in R1; the
 * page reads the worldwide scope (`{ fields: [], roles: [] }`, every live
 * field) and the mapper/counts follow that scope.
 */
import {
  getCompanies,
  getResults,
  type ReadOptions,
  type ResultRowWithReceipt,
} from '@/lib/data';
import type { Scope } from '@/lib/scope';
import {
  toCoverage,
  toMillis,
  type CoverageCompanyInput,
  type CoverageRoleInput,
  type TimeInput,
} from '@/lib/companies/toCoverage';
import type { CoverageCompany } from '@/components/product/CoverageList/types';

export type CompaniesViewStatus = 'ready' | 'empty' | 'unavailable';

export interface CompaniesView {
  status: CompaniesViewStatus;
  companies: CoverageCompany[];
  /** Request time the server rendered with (ISO); the client anchors here. */
  serverNow: string;
}

export interface LoadCompaniesOptions {
  now: TimeInput;
  scope?: Scope;
  /** Test seam matching lib/data's source option. */
  source?: ReadOptions['source'];
}

/** R1 worldwide scope: every live field, no role narrowing. */
export function worldwideScope(): Scope {
  return { fields: [], roles: [] };
}

function isoNow(now: TimeInput): string {
  const ms = toMillis(now);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

/** Fail-closed Companies view when the snapshot core cannot load (no stale numbers). */
export function unavailableCompaniesView(now: TimeInput): CompaniesView {
  return { status: 'unavailable', companies: [], serverNow: isoNow(now) };
}

function rolesByCompanyFromRows(
  rows: readonly ResultRowWithReceipt[],
): Map<string, CoverageRoleInput[]> {
  const grouped = new Map<string, CoverageRoleInput[]>();
  for (const row of rows) {
    let list = grouped.get(row.company_id);
    if (!list) {
      list = [];
      grouped.set(row.company_id, list);
    }
    list.push({
      id: row.id,
      title: row.title,
      href: row.href,
      locations: row.locations,
      workMode: row.work_mode,
      remoteFrom: row.remote_from,
      remoteCountries: row.remote_countries,
      placeCountries: row.place_countries,
      level: row.level,
    });
  }
  return grouped;
}

/**
 * Load the Companies view for `now`. `error` and `unavailable` results fail
 * closed to an honest unavailable state with no companies and no stale
 * numbers (principle 1).
 */
export function loadCompaniesView(
  options: LoadCompaniesOptions,
): CompaniesView {
  const scope = options.scope ?? worldwideScope();
  const serverNow = isoNow(options.now);
  const readOptions: ReadOptions = {
    now: options.now,
    ...(options.source !== undefined ? { source: options.source } : {}),
  };
  const companiesResult = getCompanies({ ...readOptions, scope });
  if (companiesResult.status !== 'ok') {
    return { status: 'unavailable', companies: [], serverNow };
  }
  const resultsResult = getResults({ scope }, readOptions);
  if (resultsResult.status !== 'ok') {
    return { status: 'unavailable', companies: [], serverNow };
  }
  const rolesByCompany = rolesByCompanyFromRows(resultsResult.data.rows);
  const companies = toCoverage(
    companiesResult.data.companies as unknown as readonly CoverageCompanyInput[],
    { now: options.now, rolesByCompany },
  );
  return {
    status: companies.length === 0 ? 'empty' : 'ready',
    companies,
    serverNow,
  };
}
