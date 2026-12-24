/**
 * Test support of the snapshot builder (row D14a): a valid `visible_postings` row, the three places it uses and a policy. Pure data, no I/O.
 */
import type { CutPlace, CutPolicy, CutRow } from '../types.ts';

export const CUT_AT = '2026-12-24T12:00:00.000Z';

export const BERLIN = 2950159;
export const LONDON = 2643743;
export const NEW_YORK = 5128581;
export const AMSTERDAM = 2759794;

export const PLACES: ReadonlyMap<number, CutPlace> = new Map<number, CutPlace>([
  [BERLIN, { name: 'Berlin', country: 'DE' }],
  [LONDON, { name: 'London', country: 'GB' }],
  [NEW_YORK, { name: 'New York City', country: 'US' }],
  [AMSTERDAM, { name: 'Amsterdam', country: 'NL' }],
  [1, { name: 'Nowhere Base', country: 'AQ' }],
]);

export const POLICY: CutPolicy = { label: 'rules-test', fieldPolicy: {}, activatedAt: '2026-12-24 10:00:00+00', lastActivationAt: null };

const meta = (confidence: number) => ({ source: 'rule', confidence, via: 'structured', rules: [] });

/** A visible row that maps to a published posting: Berlin, hybrid, 75k to 90k euro a year, senior, full time. Any member may be overridden. */
export function cutRow(overrides: Partial<CutRow> = {}): CutRow {
  return {
    postingId: '1',
    boardId: '10',
    companyId: '5',
    policyVersion: 'rules-test',
    title: 'Senior Product Designer',
    url: 'https://boards.example.com/acme/jobs/1',
    applyUrl: 'https://boards.example.com/acme/jobs/1/apply',
    department: 'Product',
    atsPostedAt: '2026-12-20T09:00:00.000Z',
    firstSeenAt: '2026-12-19T08:00:00.000Z',
    clusterKey: null,
    source: 'greenhouse',
    allowSummary: false,
    companyName: 'Acme',
    companyLogoPath: null,
    companyIndustry: 'Software & SaaS',
    verifiedAt: '2026-12-24T10:00:00.000Z',
    expiresAt: '2026-12-24T18:00:00.000Z',
    roleFamily: 'design',
    role: 'product',
    seniority: 'senior',
    employmentType: 'full_time',
    workMode: 'hybrid',
    remoteRegions: null,
    remoteCountries: null,
    countries: ['DE'],
    cityIds: [BERLIN],
    salaryMin: 75000,
    salaryMax: 90000,
    salaryCurrency: 'EUR',
    salaryPeriod: 'year',
    experienceMin: null,
    experienceMax: null,
    languages: null,
    visa: 'not_stated',
    relocation: 'not_stated',
    tools: null,
    remoteHours: null,
    keySkills: null,
    reportsTo: null,
    portfolio: 'not_stated',
    interviewProcess: null,
    equity: 'not_stated',
    applyBy: null,
    summary: null,
    focusTags: null,
    fieldMeta: {
      role: meta(0.95),
      seniority: meta(0.9),
      track: meta(0.9),
      employment_type: meta(0.95),
      work_mode: meta(0.95),
      countries: meta(0.85),
      city_ids: meta(0.85),
      salary: meta(0.95),
    },
    ...overrides,
  };
}

/** A row's `field_meta` with the same confidence for every field the rules write. */
export function metaAll(confidence: number): Record<string, unknown> {
  return Object.fromEntries(['seniority', 'track', 'employment_type', 'work_mode', 'remote_regions', 'remote_countries', 'countries', 'city_ids', 'salary'].map((key) => [key, meta(confidence)]));
}
