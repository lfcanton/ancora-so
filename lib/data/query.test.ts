import { describe, expect, test } from 'vitest';
import { allRolesFilters } from '../filters';
import { regionFromCountry } from '../region';
import { fieldOfRole, type Taxonomy } from '../taxonomy';
import {
  THREE_FIELD_TAXONOMY,
  withFieldStatus,
} from '../../tests/fixtures/taxonomy';
import {
  activeRowsAt,
  configuredRoleCatalog,
  facetsForRows,
  type CountryOptionDef,
  type FacetCatalog,
  type OptionDef,
} from './query';
import {
  companyBlobSchema,
  createDetailBlobSchema,
  createManifestSchema,
  createResultRowSchema,
  createResultsBlobSchema,
  healthRecordSchema,
  receiptsSchema,
  tombstoneBlobSchema,
  type DetailBlob,
  type ResultRow,
} from './schema';
import type { SnapshotSource } from './source';
import {
  getCompanies,
  getJob,
  getResults,
  resolveOut,
  type DataResult,
} from './index';

const NOW_ISO = '2026-12-20T12:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

interface MemberSpec {
  id: string;
  card_id?: string;
  role: string;
  field?: string;
  company_id?: string;
  company?: string;
  title?: string;
  locations?: Array<{
    city: string;
    country: string;
    region: ResultRow['locations'][number]['region'];
  }>;
  work_mode?: ResultRow['work_mode'];
  remote_from?: string | null;
  remote_countries?: string[];
  place_countries?: string[];
  level?: string | null;
  salary?: ResultRow['salary'];
  employment?: string | null;
  industry?: string | null;
  source?: string;
  posted_at?: string | null;
  verifiedHoursAgo?: number;
}

const BERLIN = [
  { city: 'Berlin', country: 'DE', region: 'Europe' as const },
];
const PARIS = [{ city: 'Paris', country: 'FR', region: 'Europe' as const }];
const MADRID = [{ city: 'Madrid', country: 'ES', region: 'Europe' as const }];
const VALENCIA = [
  { city: 'Valencia', country: 'ES', region: 'Europe' as const },
];
const OSLO = [{ city: 'Oslo', country: 'NO', region: 'Europe' as const }];

function uniqueOptionDefs(values: readonly string[]): OptionDef[] {
  return [...new Set(values)].map((value) => ({ value, label: value }));
}

function buildTestCatalog(
  rows: readonly ResultRow[],
  taxonomy: Taxonomy,
): FacetCatalog {
  const configured = configuredRoleCatalog(taxonomy);
  const countries: CountryOptionDef[] = [];
  const seenCountries = new Set<string>();
  for (const row of rows) {
    for (const location of row.locations) {
      if (seenCountries.has(location.country)) continue;
      seenCountries.add(location.country);
      countries.push({
        value: location.country,
        label: location.country,
        region: location.region,
      });
    }
    for (const code of row.remote_countries) {
      if (seenCountries.has(code)) continue;
      seenCountries.add(code);
      countries.push({
        value: code,
        label: code,
        region: regionFromCountry(code),
      });
    }
    for (const code of row.place_countries) {
      if (seenCountries.has(code)) continue;
      seenCountries.add(code);
      countries.push({
        value: code,
        label: code,
        region: regionFromCountry(code),
      });
    }
  }
  return {
    fields: configured.fields,
    roles: configured.roles,
    levels: uniqueOptionDefs(
      rows.map((row) => row.level ?? 'Not stated'),
    ),
    remoteFrom: uniqueOptionDefs(
      rows
        .filter((row) => row.work_mode === 'remote')
        .map((row) => row.remote_from ?? 'Not stated'),
    ),
    countries,
    cities: uniqueOptionDefs(
      rows.flatMap((row) => row.locations.map((location) => location.city)),
    ),
    industries: uniqueOptionDefs(
      rows.map((row) => row.industry ?? 'Not stated'),
    ),
    types: uniqueOptionDefs(rows.map((row) => row.employment ?? 'Not stated')),
    sources: uniqueOptionDefs(rows.map((row) => row.source)),
  };
}

function buildTestSource(
  taxonomy: Taxonomy,
  specs: readonly MemberSpec[],
): SnapshotSource {
  const cutAt = iso(NOW_MS - 30 * 60 * 1000);
  const cutMs = Date.parse(cutAt);
  const rowSchema = createResultRowSchema(taxonomy);
  const detailSchema = createDetailBlobSchema(taxonomy);

  const rows: ResultRow[] = specs.map((spec) => {
    const field =
      spec.field ?? fieldOfRole(spec.role, taxonomy)?.key ?? 'missing-field';
    const companyId = spec.company_id ?? 'c1';
    return rowSchema.parse({
      id: spec.id,
      card_id: spec.card_id ?? `card-${spec.id}`,
      company_id: companyId,
      company: spec.company ?? `Company ${companyId}`,
      logo: null,
      title: spec.title ?? `Role ${spec.id}`,
      role: spec.role,
      field,
      level: spec.level === undefined ? 'Senior' : spec.level,
      work_mode: spec.work_mode === undefined ? 'hybrid' : spec.work_mode,
      remote_from: spec.remote_from ?? null,
      remote_countries: spec.remote_countries ?? [],
      place_countries: spec.place_countries ?? [],
      locations: spec.locations ?? BERLIN,
      salary: spec.salary ?? null,
      salary_text: null,
      employment: spec.employment ?? 'Full-time',
      industry: spec.industry ?? 'Software & SaaS',
      source: spec.source ?? 'Greenhouse',
      posted_at: spec.posted_at ?? iso(NOW_MS - 2 * DAY_MS),
      first_seen_at: spec.posted_at ?? iso(NOW_MS - 2 * DAY_MS),
      href: `/jobs/${spec.id}`,
    });
  });

  const receiptsMembers: Record<
    string,
    { verified_at: string; expires_at: string }
  > = {};
  const receiptsBoards: Record<
    string,
    { verified_at: string; expires_at: string }
  > = {};
  const memberBoards: Record<string, string> = {};
  const companyIds = [...new Set(specs.map((spec) => spec.company_id ?? 'c1'))];
  for (const companyId of companyIds) {
    const verifiedMs = NOW_MS - HOUR_MS;
    receiptsBoards[`board-${companyId}`] = {
      verified_at: iso(verifiedMs),
      expires_at: iso(verifiedMs + 8 * HOUR_MS),
    };
  }
  for (const spec of specs) {
    const hours = spec.verifiedHoursAgo ?? 1;
    const verifiedMs = NOW_MS - hours * HOUR_MS;
    receiptsMembers[spec.id] = {
      verified_at: iso(verifiedMs),
      expires_at: iso(verifiedMs + 8 * HOUR_MS),
    };
    memberBoards[spec.id] = `board-${spec.company_id ?? 'c1'}`;
  }
  const receipts = receiptsSchema.parse({
    boards: receiptsBoards,
    members: receiptsMembers,
  });
  const receiptsIndex = {
    boards: Object.keys(receiptsBoards),
    members: memberBoards,
  };
  const catalog = buildTestCatalog(rows, taxonomy);
  const visibleAtCut = activeRowsAt(
    rows,
    receiptsIndex.members,
    receipts,
    cutMs,
  );
  const facets = facetsForRows(visibleAtCut, catalog, cutMs, { taxonomy });
  const results = createResultsBlobSchema(taxonomy).parse({
    rows,
    facets,
    receipts_index: receiptsIndex,
  });

  const details: Record<string, DetailBlob> = {};
  for (const row of rows) {
    const companyId = row.company_id;
    const slug = companyId.replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'co';
    details[row.id] = detailSchema.parse({
      id: row.id,
      company_id: companyId,
      title: row.title,
      role: row.role,
      field: row.field,
      level: row.level,
      work_mode: row.work_mode,
      remote_from: row.remote_from,
      remote_countries: [...row.remote_countries],
      place_countries: [...row.place_countries],
      apply_url: `https://careers.${slug}.example/jobs/${row.id}`,
      locations: row.locations.map((location, index) => ({
        ...location,
        loc_key: `${row.id}:loc${index}`,
      })),
      salary: row.salary,
      posted_at: row.posted_at,
      posted_source: 'posted',
      first_seen_at: row.first_seen_at,
      employment: row.employment,
      department: null,
      source: row.source,
      experience: null,
      languages: null,
      visa: null,
      relocation: null,
      tools: null,
      remote_hours: null,
      summary: null,
      summary_confident: false,
      allow_summary: true,
      focus_tags: null,
      key_skills: null,
      reports_to: null,
      portfolio: null,
      interview_process: null,
      equity: null,
      apply_by: null,
    });
  }

  const companies = companyBlobSchema.parse({
    companies: companyIds.map((companyId) => {
      const spec = specs.find(
        (item) => (item.company_id ?? 'c1') === companyId,
      );
      const slug =
        companyId.replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'co';
      return {
        id: companyId,
        name: spec?.company ?? `Company ${companyId}`,
        logo: null,
        country: 'DE',
        country_name: 'Germany',
        website: `${slug}.example`,
        industry: spec?.industry ?? 'Software & SaaS',
        founded: null,
        headquarters: null,
        size: null,
        size_year: null,
        boards: [
          {
            id: `board-${companyId}`,
            ats: spec?.source ?? 'Greenhouse',
            tier: 'active',
            cadence: '2 h',
          },
        ],
      };
    }),
  });

  const tombstones = tombstoneBlobSchema.parse({ entries: [] });
  const health = healthRecordSchema.parse({ sources: {} });
  const manifest = createManifestSchema(taxonomy).parse({
    generation: 1,
    cut_at: cutAt,
    taxonomy_revision: taxonomy.revision,
    pointer: {
      results: { path: 'g/1/results.json', sha256: '0'.repeat(64) },
      receipts: { path: 'g/1/receipts.json', sha256: '0'.repeat(64) },
      companies: { path: 'g/1/companies.json', sha256: '0'.repeat(64) },
      tombstones: { path: 'g/1/tombstones.json', sha256: '0'.repeat(64) },
      health: { path: 'g/1/health.json', sha256: '0'.repeat(64) },
      details_prefix: 'g/1/d/',
    },
    known_ids: [],
  });

  return { manifest, results, receipts, details, companies, tombstones, health };
}

function expectOk<T>(result: DataResult<T>): T {
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') {
    throw new Error(`Expected ok result, got ${result.status}`);
  }
  return result.data;
}

function facetCount(
  options: ReadonlyArray<{ value: string; count: number }>,
  value: string,
): number {
  const option = options.find((item) => item.value === value);
  if (!option) throw new Error(`Missing facet option ${value}`);
  return option.count;
}

function facetOption(
  options: ReadonlyArray<{ value: string; count: number }>,
  value: string,
): { value: string; count: number } | undefined {
  return options.find((item) => item.value === value);
}

describe('W1b distinct-card facets and taxonomy catalog (injected 3-field taxonomy)', () => {
  const specs: MemberSpec[] = [
    {
      id: 'm1',
      card_id: 'card-c1',
      role: 'product',
      company_id: 'c1',
      title: 'Role m1',
      salary: { min: 50000, max: 60000, cur: 'EUR', per: 'year' },
    },
    {
      id: 'm2',
      card_id: 'card-c1',
      role: 'product',
      company_id: 'c1',
      title: 'Role m2',
      salary: { min: 50000, max: 60000, cur: 'EUR', per: 'year' },
    },
    {
      id: 'm3',
      card_id: 'card-c2',
      role: 'uxui',
      company_id: 'c2',
      locations: PARIS,
      source: 'Lever',
      work_mode: 'remote',
      remote_from: 'Europe',
      level: 'Mid',
      employment: 'Contract',
    },
    {
      id: 'm4',
      card_id: 'card-c3',
      role: 'growth',
      company_id: 'c3',
      locations: MADRID,
      source: 'Greenhouse',
    },
    {
      // The only engineering member expired: the field and role options stay
      // configured with count 0; its source option is removed (W1-9).
      id: 'm5',
      card_id: 'card-c5',
      role: 'frontend',
      company_id: 'c5',
      locations: OSLO,
      source: 'Ashby',
      verifiedHoursAgo: 9,
    },
  ];
  const source = buildTestSource(THREE_FIELD_TAXONOMY, specs);

  test('counts distinct cards once in the list, every facet, field and role counts', () => {
    const data = expectOk(
      getResults({}, { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY }),
    );
    expect(data.rows.map((row) => row.card_id)).toEqual([
      'card-c1',
      'card-c2',
      'card-c3',
    ]);
    expect(data.facets.total).toBe(3);
    // Tie on freshness: m1 and m2 share a receipt, smaller id wins.
    expect(
      data.rows.find((row) => row.card_id === 'card-c1')?.id,
    ).toBe('m1');
    expect(facetCount(data.facets.fields, 'design')).toBe(2);
    expect(facetCount(data.facets.fields, 'marketing')).toBe(1);
    expect(facetCount(data.facets.roles, 'product')).toBe(1);
    expect(facetCount(data.facets.roles, 'uxui')).toBe(1);
    expect(facetCount(data.facets.roles, 'growth')).toBe(1);
    // Every facet group projects distinct cards: card-c1 has two passing
    // members and is counted once in each option group below.
    expect(facetCount(data.facets.levels, 'Senior')).toBe(2);
    expect(facetCount(data.facets.modes, 'hybrid')).toBe(2);
    expect(facetCount(data.facets.modes, 'remote')).toBe(1);
    expect(facetCount(data.facets.remoteFrom, 'Europe')).toBe(1);
    expect(facetCount(data.facets.countries, 'DE')).toBe(1);
    expect(facetCount(data.facets.countries, 'FR')).toBe(1);
    expect(facetCount(data.facets.countries, 'ES')).toBe(1);
    expect(facetCount(data.facets.cities, 'Berlin')).toBe(1);
    expect(facetCount(data.facets.cities, 'Paris')).toBe(1);
    expect(facetCount(data.facets.cities, 'Madrid')).toBe(1);
    expect(facetCount(data.facets.industries, 'Software & SaaS')).toBe(3);
    expect(facetCount(data.facets.types, 'Full-time')).toBe(2);
    expect(facetCount(data.facets.types, 'Contract')).toBe(1);
    // Greenhouse has m1 + m2 on card-c1 plus m4; distinct cards = 2.
    expect(facetCount(data.facets.sources, 'Greenhouse')).toBe(2);
    expect(facetCount(data.facets.sources, 'Lever')).toBe(1);
    expect(facetCount(data.facets.regions, 'Europe')).toBe(3);
    expect(facetCount(data.facets.regions, 'all')).toBe(3);
    expect(facetCount(data.facets.posted, '3d')).toBe(3);
    expect(facetCount(data.facets.posted, 'any')).toBe(3);
    expect(data.facets.salary).toBe(1);
  });

  test('filters and text pick the representative among passing members only', () => {
    const text = expectOk(
      getResults({ q: 'm2' }, { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY }),
    );
    expect(text.rows).toHaveLength(1);
    expect(text.rows[0].card_id).toBe('card-c1');
    expect(text.rows[0].id).toBe('m2');

    const berlin = expectOk(
      getResults(
        {
          filters: { ...allRolesFilters(), cities: ['Berlin'] },
        },
        { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY },
      ),
    );
    expect(berlin.rows).toHaveLength(1);
    expect(berlin.rows[0].card_id).toBe('card-c1');
    expect(berlin.rows[0].id).toBe('m1');
  });

  test('zero-count configured role and field options stay; expired-only other options are removed', () => {
    const data = expectOk(
      getResults({}, { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY }),
    );
    expect(facetOption(data.facets.fields, 'engineering')).toEqual({
      value: 'engineering',
      label: 'Engineering',
      count: 0,
    });
    expect(data.facets.fields.map((option) => option.value)).toEqual([
      'design',
      'marketing',
      'engineering',
    ]);
    expect(facetOption(data.facets.roles, 'frontend')).toEqual({
      value: 'frontend',
      label: 'Frontend',
      count: 0,
    });
    expect(facetOption(data.facets.roles, 'ops')?.count).toBe(0);
    expect(data.facets.roles.map((option) => option.value)).toEqual(
      configuredRoleCatalog(THREE_FIELD_TAXONOMY).roles.map(
        (option) => option.value,
      ),
    );
    // The expired member's source/city options are gone (W1-9).
    expect(facetOption(data.facets.sources, 'Ashby')).toBeUndefined();
    expect(facetOption(data.facets.cities, 'Oslo')).toBeUndefined();
  });

  test('field count is whole field, role count ignores sibling picks, options outside scope count', () => {
    const productScope = { fields: ['design'], roles: ['product'] };
    const data = expectOk(
      getResults(
        { scope: productScope },
        { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY },
      ),
    );
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0].card_id).toBe('card-c1');
    expect(data.facets.total).toBe(1);
    // Design whole counts card-c2 (uxui) too; product counts only card-c1.
    expect(facetCount(data.facets.fields, 'design')).toBe(2);
    expect(facetCount(data.facets.roles, 'product')).toBe(1);
    expect(facetCount(data.facets.roles, 'uxui')).toBe(1);
    expect(facetCount(data.facets.roles, 'ops')).toBe(0);
    // Options outside the current scope are still counted.
    expect(facetCount(data.facets.fields, 'marketing')).toBe(1);
    expect(facetCount(data.facets.fields, 'engineering')).toBe(0);
    expect(facetCount(data.facets.roles, 'growth')).toBe(1);
    expect(facetCount(data.facets.roles, 'frontend')).toBe(0);
    // Other facets apply the scope: only card-c1 is in the product subset.
    expect(facetCount(data.facets.sources, 'Greenhouse')).toBe(1);
    expect(facetCount(data.facets.sources, 'Lever')).toBe(0);
    expect(facetCount(data.facets.cities, 'Berlin')).toBe(1);
    expect(facetCount(data.facets.cities, 'Paris')).toBe(0);

    const uxuiScope = { fields: ['design'], roles: ['uxui'] };
    const uxui = expectOk(
      getResults(
        { scope: uxuiScope },
        { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY },
      ),
    );
    expect(uxui.rows.map((row) => row.card_id)).toEqual(['card-c2']);
    // Role counts ignore the picked sibling: product still has its own card.
    expect(facetCount(uxui.facets.roles, 'product')).toBe(1);
    expect(facetCount(uxui.facets.roles, 'uxui')).toBe(1);
    expect(facetCount(uxui.facets.fields, 'design')).toBe(2);

    const marketingScope = { fields: ['marketing'], roles: [] };
    const marketing = expectOk(
      getResults(
        { scope: marketingScope },
        { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY },
      ),
    );
    expect(marketing.rows.map((row) => row.card_id)).toEqual(['card-c3']);
    expect(facetCount(marketing.facets.fields, 'design')).toBe(2);
    expect(facetCount(marketing.facets.roles, 'product')).toBe(1);
    expect(facetCount(marketing.facets.fields, 'marketing')).toBe(1);
    expect(facetCount(marketing.facets.roles, 'growth')).toBe(1);
  });

  test('a later field is allowed in data but never in the live catalog or list', () => {
    const laterTaxonomy = withFieldStatus(
      THREE_FIELD_TAXONOMY,
      'marketing',
      'later',
    );
    const data = expectOk(
      getResults({}, { now: NOW_ISO, source, taxonomy: laterTaxonomy }),
    );
    expect(data.rows.map((row) => row.card_id)).toEqual(['card-c1', 'card-c2']);
    expect(data.facets.fields.map((option) => option.value)).toEqual([
      'design',
      'engineering',
    ]);
    expect(facetOption(data.facets.roles, 'growth')).toBeUndefined();
    expect(facetOption(data.facets.roles, 'brand')).toBeUndefined();
    expect(facetOption(data.facets.fields, 'marketing')).toBeUndefined();
    expect(facetCount(data.facets.roles, 'product')).toBe(1);
  });

  test('earliest_expires_at includes a card whose only fresh member is outside the filter and only contributes to facets', () => {
    const earliestSource = buildTestSource(THREE_FIELD_TAXONOMY, [
      {
        id: 'expired-member',
        card_id: 'card-ca',
        role: 'product',
        locations: VALENCIA,
        verifiedHoursAgo: 9,
      },
      {
        id: 'fresh-outside-filter',
        card_id: 'card-ca',
        role: 'product',
        locations: VALENCIA,
        verifiedHoursAgo: 5,
      },
      {
        id: 'berlin-member',
        card_id: 'card-cb',
        role: 'uxui',
        locations: BERLIN,
        verifiedHoursAgo: 0.5,
      },
    ]);
    const data = expectOk(
      getResults(
        {
          filters: { ...allRolesFilters(), cities: ['Berlin'] },
        },
        { now: NOW_ISO, source: earliestSource, taxonomy: THREE_FIELD_TAXONOMY },
      ),
    );
    expect(data.rows.map((row) => row.card_id)).toEqual(['card-cb']);
    // The fresh member of card-ca (Valencia) is outside the city filter and
    // only contributes to the disjunctive cities facet.
    expect(data.facets.total).toBe(1);
    expect(facetCount(data.facets.cities, 'Valencia')).toBe(1);
    expect(facetCount(data.facets.cities, 'Berlin')).toBe(1);
    const expectedEarliest = iso(NOW_MS + 3 * HOUR_MS);
    expect(data.earliest_expires_at).toBe(expectedEarliest);
    expect(earliestSource.receipts.members['fresh-outside-filter'].expires_at).toBe(
      expectedEarliest,
    );
  });

  test('determinism, immutability and multi-field field exposure on reads and companies scope', () => {
    const multiSource = buildTestSource(THREE_FIELD_TAXONOMY, [
      {
        id: 'design-1',
        card_id: 'card-d1',
        role: 'product',
        company_id: 'c1',
        company: 'Alpha',
      },
      {
        id: 'design-2',
        card_id: 'card-d1',
        role: 'product',
        company_id: 'c1',
        company: 'Alpha',
      },
      {
        id: 'growth-1',
        card_id: 'card-g1',
        role: 'growth',
        company_id: 'c1',
        company: 'Alpha',
        locations: MADRID,
      },
      {
        id: 'frontend-1',
        card_id: 'card-f1',
        role: 'frontend',
        company_id: 'c2',
        company: 'Beta',
        locations: PARIS,
      },
    ]);
    const options = {
      now: NOW_ISO,
      source: multiSource,
      taxonomy: THREE_FIELD_TAXONOMY,
    };
    const first = getResults(
      { scope: { fields: ['design', 'marketing'], roles: ['growth'] } },
      options,
    );
    const second = getResults(
      { scope: { fields: ['design', 'marketing'], roles: ['growth'] } },
      options,
    );
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    const data = expectOk(first);
    expect(data.rows.map((row) => row.card_id)).toEqual(['card-d1', 'card-g1']);
    expect(data.rows.find((row) => row.card_id === 'card-d1')?.id).toBe(
      'design-1',
    );
    for (const row of data.rows) {
      expect(row.field).toBe(row.role === 'growth' ? 'marketing' : 'design');
    }

    const job = expectOk(getJob('growth-1', options));
    expect(job.job.field).toBe('marketing');
    const out = resolveOut('growth-1', 0, options);
    expect(out.status).toBe('ok');
    if (out.status === 'ok') expect(out.data.field).toBe('marketing');

    const companies = expectOk(getCompanies(options));
    const alpha = companies.companies.find((company) => company.id === 'c1');
    const beta = companies.companies.find((company) => company.id === 'c2');
    expect(alpha?.open_roles).toBe(2);
    expect(alpha?.roles.map((role) => role.id).sort()).toEqual([
      'design-1',
      'growth-1',
    ]);
    expect(beta?.open_roles).toBe(1);
    expect(beta?.roles[0].field).toBe('engineering');

    const scoped = expectOk(
      getCompanies({
        ...options,
        scope: { fields: ['marketing'], roles: [] },
      }),
    );
    expect(
      scoped.companies.find((company) => company.id === 'c1')?.open_roles,
    ).toBe(1);
    expect(
      scoped.companies
        .find((company) => company.id === 'c1')
        ?.roles.map((role) => role.field),
    ).toEqual(['marketing']);
    expect(
      scoped.companies.find((company) => company.id === 'c2')?.open_roles,
    ).toBe(0);
  });

  test('an invalid scope field or role is an error result', () => {
    const badField = getResults(
      {
        scope: { fields: ['unknown'], roles: [] },
      },
      { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY },
    );
    expect(badField.status).toBe('error');
    const badRole = getResults(
      {
        scope: { fields: [], roles: ['unknown'] },
      },
      { now: NOW_ISO, source, taxonomy: THREE_FIELD_TAXONOMY },
    );
    expect(badRole.status).toBe('error');
  });
});

describe('remote-only postings: country filter, remote-open-to, facets and sort (decision 5)', () => {
  const specs: MemberSpec[] = [
    {
      id: 'r-countries',
      card_id: 'card-r1',
      role: 'product',
      title: 'Remote across Germany and France',
      work_mode: 'remote',
      locations: [],
      remote_from: null,
      remote_countries: ['DE', 'FR'],
    },
    {
      id: 'r-region',
      card_id: 'card-r2',
      role: 'product',
      title: 'Remote in Europe',
      work_mode: 'remote',
      locations: [],
      remote_from: 'Europe',
    },
    {
      id: 'r-none',
      card_id: 'card-r3',
      role: 'uxui',
      title: 'Remote not stated',
      work_mode: 'remote',
      locations: [],
      remote_from: null,
    },
    {
      id: 'r-city',
      card_id: 'card-r4',
      role: 'uxui',
      title: 'Berlin hybrid role',
      work_mode: 'hybrid',
      locations: BERLIN,
    },
  ];
  const source = buildTestSource(THREE_FIELD_TAXONOMY, specs);
  const options = {
    now: NOW_ISO,
    source,
    taxonomy: THREE_FIELD_TAXONOMY,
  };

  test('the country filter matches locations[].country OR remote_countries', () => {
    const germany = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), countries: ['DE'] } },
        options,
      ),
    );
    expect(germany.rows.map((row) => row.id).sort()).toEqual([
      'r-city',
      'r-countries',
    ]);
    const france = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), countries: ['FR'] } },
        options,
      ),
    );
    expect(france.rows.map((row) => row.id)).toEqual(['r-countries']);
    // Country facet counts follow the same predicate, distinct by card.
    const all = expectOk(getResults({}, options));
    expect(facetCount(all.facets.countries, 'DE')).toBe(2);
    expect(facetCount(all.facets.countries, 'FR')).toBe(1);
    expect(facetOption(all.facets.cities, 'Berlin')?.count).toBe(1);
  });

  test('Remote open to uses remote_from only; neither reads Not stated; facets match', () => {
    const europe = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), remoteFrom: ['Europe'] } },
        options,
      ),
    );
    expect(europe.rows.map((row) => row.id)).toEqual(['r-region']);
    const notStated = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), remoteFrom: ['Not stated'] } },
        options,
      ),
    );
    expect(notStated.rows.map((row) => row.id).sort()).toEqual([
      'r-countries',
      'r-none',
    ]);
    const all = expectOk(getResults({}, options));
    expect(facetCount(all.facets.remoteFrom, 'Europe')).toBe(1);
    expect(facetCount(all.facets.remoteFrom, 'Not stated')).toBe(2);
  });

  test('sorting, city filters and text search treat empty locations as no city and never crash', () => {
    const all = expectOk(getResults({}, options));
    expect(all.rows).toHaveLength(4);
    const cities = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), cities: ['Berlin'] } },
        options,
      ),
    );
    expect(cities.rows.map((row) => row.id)).toEqual(['r-city']);
    const text = expectOk(getResults({ q: 'not stated' }, options));
    expect(text.rows.map((row) => row.id)).toEqual(['r-none']);
    expect(facetOption(all.facets.cities, 'Berlin')?.count).toBe(1);
  });
});

describe('country-only postings: country filter, region filter and facets (LOC2, J207 O2)', () => {
  const specs: MemberSpec[] = [
    {
      id: 'c-poland',
      card_id: 'card-c1',
      role: 'product',
      title: 'Product Designer, Poland',
      work_mode: null,
      locations: [],
      place_countries: ['PL'],
    },
    {
      id: 'c-us-canada',
      card_id: 'card-c2',
      role: 'product',
      title: 'Designer, US or Canada',
      work_mode: 'hybrid',
      locations: [],
      place_countries: ['CA', 'US'],
    },
    {
      id: 'c-two-members',
      card_id: 'card-c3',
      role: 'uxui',
      title: 'Designer, Europe',
      work_mode: null,
      locations: [],
      place_countries: ['DE', 'PL'],
    },
    {
      id: 'c-two-members',
      card_id: 'card-c3',
      role: 'uxui',
      title: 'Designer, Europe',
      work_mode: null,
      locations: [],
      place_countries: ['DE', 'PL'],
    },
    {
      id: 'c-city',
      card_id: 'card-c4',
      role: 'uxui',
      title: 'Berlin hybrid role',
      work_mode: 'hybrid',
      locations: BERLIN,
    },
  ];
  // Two distinct members in one card: the facet must count the card once.
  const uniqueSpecs = specs.filter(
    (spec, index) => specs.findIndex((item) => item.id === spec.id) === index,
  );
  const distinctMembers = [
    ...uniqueSpecs,
    { ...specs[2], id: 'c-two-members-b', card_id: 'card-c3' },
  ];
  const source = buildTestSource(THREE_FIELD_TAXONOMY, distinctMembers);
  const options = {
    now: NOW_ISO,
    source,
    taxonomy: THREE_FIELD_TAXONOMY,
  };

  test('the country filter matches locations[].country, remote_countries and place_countries; the facet includes country-only options and counts each card once', () => {
    const poland = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), countries: ['PL'] } },
        options,
      ),
    );
    expect(poland.rows.map((row) => row.id).sort()).toEqual([
      'c-poland',
      'c-two-members',
    ]);
    const canada = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), countries: ['CA'] } },
        options,
      ),
    );
    expect(canada.rows.map((row) => row.id)).toEqual(['c-us-canada']);

    const all = expectOk(getResults({}, options));
    expect(facetCount(all.facets.countries, 'PL')).toBe(2);
    expect(facetCount(all.facets.countries, 'DE')).toBe(2);
    expect(facetCount(all.facets.countries, 'CA')).toBe(1);
    expect(facetCount(all.facets.countries, 'US')).toBe(1);
    expect(all.facets.countries.map((option) => option.value)).toEqual(
      expect.arrayContaining(['CA', 'DE', 'PL', 'US']),
    );
    // The country facet list is restricted to countries present in rows.
    expect(facetOption(all.facets.countries, 'FR')).toBeUndefined();
  });

  test('the region filter matches a country-only role through the region of each of its countries', () => {
    const northAmerica = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), region: 'North America' } },
        options,
      ),
    );
    expect(northAmerica.rows.map((row) => row.id)).toEqual(['c-us-canada']);

    const europe = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), region: 'Europe' } },
        options,
      ),
    );
    expect(europe.rows.map((row) => row.id).sort()).toEqual([
      'c-city',
      'c-poland',
      'c-two-members',
    ]);
    expect(facetCount(europe.facets.regions, 'North America')).toBe(1);
    expect(facetCount(europe.facets.regions, 'Europe')).toBe(3);
  });

  test('the city facet is untouched by country-only rows', () => {
    const all = expectOk(getResults({}, options));
    expect(facetOption(all.facets.cities, 'Berlin')?.count).toBe(1);
    expect(all.facets.cities.map((option) => option.value)).toEqual(['Berlin']);
    const cities = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), cities: ['Berlin'] } },
        options,
      ),
    );
    expect(cities.rows.map((row) => row.id)).toEqual(['c-city']);
  });
});
