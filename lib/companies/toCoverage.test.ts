import { describe, expect, test } from 'vitest';
import { getCompanies, getResults } from '../data';
import { FIXTURE_NOW } from '../data/fixture';
import { resolveRoute } from '../filters/url';
import { regionFromCountry } from '../region';
import {
  coverageAgeHours,
  deriveCoverageStatus,
  formatCoverageChecked,
} from '../../components/product/CoverageList/format';
import {
  deriveCoverageFromBoards,
  toCoverage,
  toCoverageCompany,
  type CoverageCompanyInput,
} from './toCoverage';

function company(
  overrides: Partial<CoverageCompanyInput> = {},
): CoverageCompanyInput {
  return {
    id: 'co-test',
    name: 'Test Co',
    logo: null,
    country: 'DE',
    country_name: 'Germany',
    website: 'test.example',
    industry: 'Health',
    founded: 2016,
    headquarters: 'Berlin',
    size: '51–200',
    size_year: 2025,
    boards: [
      {
        id: 'co-test:greenhouse',
        ats: 'Greenhouse',
        tier: 'active',
        cadence: '15 min',
        verified_at: '2026-12-20T12:00:00.000Z',
        expires_at: '2026-12-20T20:00:00.000Z',
      },
    ],
    open_roles: 0,
    roles: [],
    ...overrides,
  };
}

describe('toCoverage status and age (C7, 8 h boundary)', () => {
  test('active board at 7:59 is Active; at exactly 8:00 it is Unreachable (expired >= 8 h)', () => {
    const sevenFiftyNine = toCoverageCompany(company(), {
      now: '2026-12-20T19:59:00.000Z',
    });
    expect(sevenFiftyNine.status).toBe('active');
    expect(sevenFiftyNine.checkedAt).toBe('2026-12-20T12:00:00.000Z');
    expect(sevenFiftyNine.checkedAgeHours).toBeCloseTo(7 + 59 / 60, 5);
    expect(sevenFiftyNine.cadence).toBe('15 min');

    const eight = toCoverageCompany(company(), {
      now: '2026-12-20T20:00:00.000Z',
    });
    expect(eight.status).toBe('unreachable');
    expect(eight.checkedAgeHours).toBe(8);
    expect(eight.checkedAt).toBe('2026-12-20T12:00:00.000Z');

    const after = toCoverageCompany(company(), {
      now: '2026-12-20T20:01:00.000Z',
    });
    expect(after.status).toBe('unreachable');
    expect(after.checkedAgeHours).toBeGreaterThan(8);
  });

  test('newest healthy fetch among all approved boards wins; a stale approved board stays Unreachable', () => {
    const mapped = toCoverageCompany(
      company({
        boards: [
          {
            ats: 'Greenhouse',
            tier: 'active',
            cadence: '1 h',
            verified_at: '2026-12-20T19:00:00.000Z',
            expires_at: '2026-12-21T03:00:00.000Z',
          },
          {
            ats: 'Lever',
            tier: 'active',
            cadence: '2 h',
            verified_at: '2026-12-20T10:00:00.000Z',
            expires_at: '2026-12-20T18:00:00.000Z',
          },
        ],
      }),
      { now: '2026-12-20T20:00:00.000Z' },
    );
    expect(mapped.status).toBe('active');
    expect(mapped.checkedAt).toBe('2026-12-20T19:00:00.000Z');
    expect(mapped.checkedAgeHours).toBeCloseTo(1, 5);
    expect(mapped.cadence).toBe('1 h');
  });

  test('candidate-only boards with a null age are Checking; gone boards without candidates are Unreachable', () => {
    const checking = toCoverageCompany(
      company({
        boards: [
          {
            ats: 'Recruitee',
            tier: 'candidate',
            cadence: null,
            verified_at: null,
            expires_at: null,
            checked_age_hours: null,
          },
        ],
        open_roles: 0,
      }),
      { now: FIXTURE_NOW },
    );
    expect(checking.status).toBe('checking');
    expect(checking.checkedAgeHours).toBeNull();
    expect(checking.checkedAt).toBeNull();
    expect(checking.cadence).toBeNull();

    const gone = toCoverageCompany(
      company({
        boards: [
          {
            ats: 'Recruitee',
            tier: 'gone',
            cadence: null,
            verified_at: null,
          },
        ],
      }),
      { now: FIXTURE_NOW },
    );
    expect(gone.status).toBe('unreachable');
  });

  test('never-fetched approved-approved company has a null age and is Unreachable', () => {
    const mapped = toCoverageCompany(
      company({
        boards: [
          {
            ats: 'Workday',
            tier: 'active',
            cadence: '1 h',
            verified_at: null,
            checked_age_hours: null,
          },
        ],
      }),
      { now: FIXTURE_NOW },
    );
    expect(mapped.status).toBe('unreachable');
    expect(mapped.checkedAgeHours).toBeNull();
    expect(mapped.checkedAt).toBeNull();
  });

  test('backlog 124: verified_at up to +5 min stays fresh with age 0; +6 min and +1 day read as not stated', () => {
    const nowMs = Date.parse('2026-12-20T12:00:00.000Z');
    const at = (minutes: number) =>
      new Date(nowMs + minutes * 60 * 1000).toISOString();
    const board = (minutes: number) =>
      company({
        boards: [
          {
            ats: 'Greenhouse',
            tier: 'active',
            cadence: '15 min',
            verified_at: at(minutes),
          },
        ],
      });

    const four = toCoverageCompany(board(4), { now: nowMs });
    expect(four.status).toBe('active');
    expect(four.checkedAgeHours).toBe(0);
    expect(deriveCoverageFromBoards(board(4), nowMs).status).toBe('active');

    for (const minutes of [6, 24 * 60]) {
      const mapped = toCoverageCompany(board(minutes), { now: nowMs });
      expect(mapped.status, `+${minutes} min`).toBe('unreachable');
      expect(mapped.checkedAgeHours, `+${minutes} min`).toBeNull();
      expect(mapped.checkedAt, `+${minutes} min`).toBeNull();
      expect(deriveCoverageFromBoards(board(minutes), nowMs).status).toBe(
        'unreachable',
      );
      expect(formatCoverageChecked(mapped)).not.toMatch(/1 min/);
    }

    const baseCompany = {
      id: 'future',
      name: 'Future Co',
      status: 'active' as const,
      checkedAgeHours: 0,
    };
    const sixUi = {
      ...baseCompany,
      checkedAt: at(6),
    };
    expect(coverageAgeHours(sixUi, nowMs)).toBeNull();
    expect(deriveCoverageStatus(sixUi, nowMs)).toBe('unreachable');
    const fourUi = { ...baseCompany, checkedAt: at(4) };
    expect(coverageAgeHours(fourUi, nowMs)).toBe(0);
    expect(deriveCoverageStatus(fourUi, nowMs)).toBe('active');
  });

  test('cadence is shown as text only ("checked {age} ago · every {cadence}")', () => {
    const mapped = toCoverageCompany(company(), {
      now: '2026-12-20T13:00:00.000Z',
    });
    expect(formatCoverageChecked(mapped)).toBe('1 h ago · every 15 min');
    const noCadence = toCoverageCompany(
      company({
        boards: [
          {
            ats: 'Greenhouse',
            tier: 'active',
            cadence: null,
            verified_at: '2026-12-20T12:00:00.000Z',
          },
        ],
      }),
      { now: '2026-12-20T13:00:00.000Z' },
    );
    expect(formatCoverageChecked(noCadence)).toBe('1 h ago');
  });

  test('deriveCoverageFromBoards mirrors the C7 derivation for a board list', () => {
    const active = company();
    const checking = company({
      boards: [
        { ats: 'Recruitee', tier: 'candidate', cadence: null, verified_at: null },
      ],
    });
    expect(deriveCoverageFromBoards(active, '2026-12-20T19:59:00.000Z').status).toBe(
      'active',
    );
    expect(deriveCoverageFromBoards(active, '2026-12-20T20:00:00.000Z').status).toBe(
      'unreachable',
    );
    expect(deriveCoverageFromBoards(checking, FIXTURE_NOW).status).toBe(
      'checking',
    );
  });
});

describe('toCoverage fixture mapping and roles', () => {
  test('maps all 20 fixture companies with C7 statuses, last check and totals', () => {
    const data = getCompanies({ now: FIXTURE_NOW });
    expect(data.status).toBe('ok');
    if (data.status !== 'ok') return;
    const mapped = toCoverage(data.data.companies, { now: FIXTURE_NOW });
    expect(mapped).toHaveLength(20);
    expect(mapped.find((item) => item.id === 'c1')?.status).toBe('active');
    expect(mapped.find((item) => item.id === 'c17')?.status).toBe('unreachable');
    expect(mapped.find((item) => item.id === 'c17')?.hiringSystem).toBe(
      'Teamtailor',
    );
    expect(mapped.find((item) => item.id === 'c17')?.country).toBe('Denmark');
    expect(mapped.find((item) => item.id === 'c17')?.checkedAt).toBe(
      data.data.companies.find((item) => item.id === 'c17')?.checked_at,
    );
    const checking = mapped.find((item) => item.id === 'c18');
    expect(checking?.status).toBe('checking');
    expect(checking?.checkedAt).toBeNull();
    expect(checking?.checkedAgeHours).toBeNull();
    // c20 sits on the 8 h boundary at FIXTURE_NOW: expired, not active.
    expect(mapped.find((item) => item.id === 'c20')?.status).toBe('unreachable');
    for (const item of mapped) {
      const source = data.data.companies.find((entry) => entry.id === item.id);
      expect(item.openRoles).toBe(source?.open_roles);
      expect(typeof item.website === 'string' || item.website === null).toBe(true);
    }
  });

  test('scope counts come from getCompanies; panel roles are capped at 5 with facts-page hrefs', () => {
    const all = getCompanies({ now: FIXTURE_NOW });
    const scoped = getCompanies({
      now: FIXTURE_NOW,
      scope: { fields: ['design'], roles: ['product'] },
    });
    expect(all.status).toBe('ok');
    expect(scoped.status).toBe('ok');
    if (all.status !== 'ok' || scoped.status !== 'ok') return;
    const allMapped = toCoverage(all.data.companies, { now: FIXTURE_NOW });
    const scopedMapped = toCoverage(scoped.data.companies, {
      now: FIXTURE_NOW,
    });
    const allTotal = allMapped.reduce((sum, item) => sum + item.openRoles!, 0);
    const scopedTotal = scopedMapped.reduce(
      (sum, item) => sum + item.openRoles!,
      0,
    );
    expect(scopedTotal).toBeLessThan(allTotal);
    for (const item of scopedMapped) {
      const source = scoped.data.companies.find((entry) => entry.id === item.id);
      expect(item.openRoles).toBe(source?.open_roles);
    }

    const roles = getResults(
      { scope: { fields: ['design'], roles: ['product'] } },
      { now: FIXTURE_NOW },
    );
    expect(roles.status).toBe('ok');
    if (roles.status !== 'ok') return;
    const rolesByCompany = new Map(
      roles.data.rows.map((row) => [
        row.company_id,
        roles.data.rows.filter((entry) => entry.company_id === row.company_id),
      ]),
    );
    const slim = new Map(
      Array.from(rolesByCompany.entries()).map(([companyId, rows]) => [
        companyId,
        rows.map((row) => ({
          id: row.id,
          title: row.title,
          href: row.href,
          locations: row.locations,
          level: row.level,
        })),
      ]),
    );
    const mapped = toCoverage(scoped.data.companies, {
      now: FIXTURE_NOW,
      rolesByCompany: slim,
    });
    for (const item of mapped) {
      expect(item.roles?.length ?? 0).toBeLessThanOrEqual(5);
      for (const role of item.roles ?? []) {
        expect(role.href).toMatch(/^\/jobs\//);
        expect(role.title.length).toBeGreaterThan(0);
      }
      const expected = slim.get(item.id)?.length ?? 0;
      expect(item.roles?.length ?? 0).toBe(Math.min(5, expected));
    }

    const many = toCoverageCompany(
      company({
        open_roles: 7,
        roles: Array.from({ length: 7 }, (_, index) => ({
          id: `p${index + 1}`,
          title: `Designer ${index + 1}`,
          locations: [{ city: 'Berlin' }],
          level: 'Senior',
        })),
      }),
      { now: '2026-12-20T13:00:00.000Z' },
    );
    expect(many.openRoles).toBe(7);
    expect(many.roles).toHaveLength(5);
    expect(many.roles?.[0]).toMatchObject({
      id: 'p1',
      title: 'Designer 1',
      subtitle: 'Berlin · Senior',
    });
    expect(many.roles?.[0].href).toBe('/jobs/p1-designer-1');

    const countryOnly = toCoverageCompany(
      company({
        open_roles: 2,
        roles: [
          {
            id: 'c1',
            title: 'Designer, Poland',
            locations: [],
            workMode: null,
            placeCountries: ['PL'],
            level: 'Mid',
          },
          {
            id: 'c2',
            title: 'Designer, North America',
            locations: [],
            workMode: 'hybrid',
            placeCountries: ['US', 'CA'],
            level: 'Senior',
          },
        ],
      }),
      { now: '2026-12-20T13:00:00.000Z' },
    );
    expect(countryOnly.roles?.[0].subtitle).toBe('Poland · Mid');
    expect(countryOnly.roles?.[1].subtitle).toBe('United States, Canada · Senior');
  });

  test('the Roles page search query for each fixture company name lists exactly that company’s visible roles for any visitor region', () => {
    const companies = getCompanies({ now: FIXTURE_NOW });
    expect(companies.status).toBe('ok');
    if (companies.status !== 'ok') return;
    const withRoles = companies.data.companies.filter(
      (item) => item.open_roles > 0,
    );
    expect(withRoles.length).toBeGreaterThan(0);
    // US and German visitors get non-default region buckets from the proxy
    // (`lib/region.ts`); `region=all` must still list every role.
    const visitorRegions = [regionFromCountry('US'), regionFromCountry('DE')];
    expect(visitorRegions).toEqual(['North America', 'Europe']);
    let narrowedDiffers = false;
    for (const visitorRegion of visitorRegions) {
      for (const company of withRoles) {
        const route = resolveRoute({
          pathname: '/',
          params: { q: company.name, region: 'all' },
          regionFromLocation: visitorRegion,
        });
        expect(route.status).toBe('ok');
        expect(route.canonical.pathname).toBe('/');
        expect(route.region).toBe('all');
        expect(route.hasExplicitRegion).toBe(true);
        expect(route.q).toBe(company.name);
        const results = getResults(
          { scope: route.scope, filters: route.filters, q: route.q },
          { now: FIXTURE_NOW },
        );
        expect(results.status, company.name).toBe('ok');
        if (results.status !== 'ok') continue;
        const listedIds = results.data.rows.map((row) => row.id).sort();
        const expectedIds = company.roles.map((row) => row.id).sort();
        expect(results.data.rows, company.name).toHaveLength(
          company.roles.length,
        );
        expect(listedIds, company.name).toEqual(expectedIds);
        for (const row of results.data.rows) {
          expect(row.company_id, company.name).toBe(company.id);
        }

        const narrowed = resolveRoute({
          pathname: '/',
          params: { q: company.name },
          regionFromLocation: visitorRegion,
        });
        expect(narrowed.region).toBe(visitorRegion);
        expect(narrowed.hasExplicitRegion).toBe(false);
        const narrowedResults = getResults(
          { scope: narrowed.scope, filters: narrowed.filters, q: narrowed.q },
          { now: FIXTURE_NOW },
        );
        expect(narrowedResults.status, company.name).toBe('ok');
        if (narrowedResults.status !== 'ok') continue;
        if (narrowedResults.data.rows.length !== company.roles.length) {
          narrowedDiffers = true;
        }
      }
    }
    // Without `region=all`, the visitor's region narrows at least one fixture
    // company's roles, so the guard above is real.
    expect(narrowedDiffers).toBe(true);
  });
});
