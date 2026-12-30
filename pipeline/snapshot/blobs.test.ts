// Row D14a, part A: the pure builders of the generation files. Receipts (4g), tombstones and known ids (4h), companies and health (4i), the manifest and the order of every list.
import { describe, expect, test } from 'vitest';
import { facetsForRows } from '../../lib/data/query.ts';
import { RECEIPT_TTL_MS, createManifestSchema, resultsBlobSchema, type KnownIdEntry } from '../../lib/data/schema.ts';
import { TAXONOMY_REVISION } from '../../lib/taxonomy.ts';
import { DEFAULT_SCHEDULE_POLICY, makeSchedulePolicy } from '../scheduling/policy.ts';
import {
  KNOWN_IDS_MAX,
  buildCompanies,
  buildHealth,
  buildKnownIds,
  buildManifest,
  buildReceipts,
  buildResultsBlob,
  buildTombstones,
  cadenceText,
  catalogForPublished,
  compareIds,
  detailPath,
  generationPath,
} from './blobs.ts';
import { canonicalJson } from './canonical.ts';
import type { DepartedPosting } from './types.ts';
import { MapCounts, mapRow } from './mapping.ts';
import { AMSTERDAM, BERLIN, CUT_AT, LONDON, PLACES, POLICY, cutRow } from './testing/rows.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const mapped = (row = cutRow()) => {
  const out = mapRow(row, { policy: POLICY, places: PLACES, counts: new MapCounts() });
  if (out.kind !== 'published') throw new Error(out.reason);
  return out.result;
};
const rowsOf = () => [
  mapped(cutRow({ postingId: '9', boardId: '10', title: 'Product Designer', atsPostedAt: '2026-12-22T00:00:00.000Z' })),
  mapped(cutRow({ postingId: '10', boardId: '10', title: 'Researcher', role: 'research', seniority: null, atsPostedAt: '2026-12-23T00:00:00.000Z', cityIds: [LONDON], countries: ['GB'] })),
  mapped(cutRow({ postingId: '11', boardId: '11', companyId: '6', companyName: 'Beta', companyIndustry: null, atsPostedAt: null, cityIds: [AMSTERDAM], countries: ['NL'], employmentType: null, workMode: 'remote', remoteRegions: ['worldwide'], fieldMeta: { ...cutRow().fieldMeta, remote_regions: { confidence: 0.85 } } })),
];

describe('ids and paths', () => {
  test('ids compare as numbers (shorter first), paths are fixed', () => {
    expect(['10', '9', '100', '2'].sort(compareIds)).toEqual(['2', '9', '10', '100']);
    expect(generationPath(7, 'results.json')).toBe('g7/results.json');
    expect(detailPath('12', 'ab')).toBe('d/12/ab.json');
  });
});

describe('results blob', () => {
  const input = () => ({ rows: rowsOf(), boardOf: new Map([['9', '10'], ['10', '10'], ['11', '11']]), receiptBoards: ['11', '10'], cutAtMs: Date.parse(CUT_AT) });

  test('rows are in the web order (posted or first seen, newest first, then id), the facets are the web\'s own pass, the receipts index maps every member', () => {
    const blob = buildResultsBlob(input());
    expect(blob.rows.map((row) => row.id)).toEqual(['10', '9', '11']);
    expect(blob.facets).toEqual(facetsForRows(blob.rows, catalogForPublished(blob.rows), Date.parse(CUT_AT)));
    expect(blob.facets.total).toBe(3);
    expect(blob.receipts_index).toEqual({ boards: ['10', '11'], members: { '10': '10', '11': '11', '9': '10' } });
    expect(resultsBlobSchema.safeParse(blob).success).toBe(true);
  });

  test('the same rows in another order give byte-equal output', () => {
    const a = input();
    const b = { ...a, rows: [...a.rows].reverse(), receiptBoards: [...a.receiptBoards].reverse() };
    expect(canonicalJson(buildResultsBlob(a))).toBe(canonicalJson(buildResultsBlob(b)));
  });

  test('the catalog lists only what the rows use, in a fixed order, with Not stated last, and keeps every live role', () => {
    const catalog = catalogForPublished(rowsOf());
    expect(catalog.levels.map((option) => option.value)).toEqual(['Senior', 'Not stated']);
    expect(catalog.types.map((option) => option.value)).toEqual(['Full-time', 'Not stated']);
    expect(catalog.industries.map((option) => option.value)).toEqual(['Software & SaaS', 'Not stated']);
    expect(catalog.countries.map((option) => [option.value, option.label, option.region])).toEqual([
      ['DE', 'Germany', 'Europe'],
      ['NL', 'Netherlands', 'Europe'],
      ['GB', 'United Kingdom', 'Europe'],
    ]);
    expect(catalog.cities.map((option) => option.value)).toEqual(['Amsterdam', 'Berlin', 'London']);
    expect(catalog.remoteFrom.map((option) => option.value)).toEqual(['Anywhere']);
    expect(catalog.sources.map((option) => option.value)).toEqual(['Greenhouse']);
    expect(catalog.roles.length).toBeGreaterThanOrEqual(8);
  });

  test('a card that holds members of two companies is a defect, not data (C4)', () => {
    const rows = [mapped(cutRow({ postingId: '1', clusterKey: 'c1' })), mapped(cutRow({ postingId: '2', clusterKey: 'c1', companyId: '6', companyName: 'Beta' }))];
    expect(() => buildResultsBlob({ rows, boardOf: new Map([['1', '10'], ['2', '11']]), receiptBoards: ['10', '11'], cutAtMs: Date.parse(CUT_AT) })).toThrow(/two companies/);
  });

  test('a member without a board is a defect, not data', () => {
    expect(() => buildResultsBlob({ ...input(), boardOf: new Map() })).toThrow(/no board/);
  });
});

describe('receipts (4g)', () => {
  test('verified_at is the last healthy fetch, expires_at exactly 8 h later; a board that was never healthy has none; members stay empty', () => {
    const receipts = buildReceipts([
      { id: '11', lastHealthyFetchAt: '2026-12-24T09:30:00.000Z' },
      { id: '10', lastHealthyFetchAt: '2026-12-24T04:00:00.123Z' },
      { id: '12', lastHealthyFetchAt: null },
    ]);
    expect(receipts).toEqual({
      boards: {
        '10': { verified_at: '2026-12-24T04:00:00.123Z', expires_at: '2026-12-24T12:00:00.123Z' },
        '11': { verified_at: '2026-12-24T09:30:00.000Z', expires_at: '2026-12-24T17:30:00.000Z' },
      },
      members: {},
    });
    expect(Date.parse(receipts.boards['10']!.expires_at) - Date.parse(receipts.boards['10']!.verified_at)).toBe(RECEIPT_TTL_MS);
  });
});

describe('companies and cadence (4i)', () => {
  test('cadence text is the nominal cadence of the tier from the scheduling policy; a candidate and a gone board have none', () => {
    expect(cadenceText('active')).toBe('2 h');
    expect(cadenceText('watching')).toBe('1 d');
    expect(cadenceText('dormant')).toBe('7 d');
    expect(cadenceText('candidate')).toBeNull();
    expect(cadenceText('gone')).toBeNull();
    expect(cadenceText('active', makeSchedulePolicy({ cadenceMs: { active: 90 * 60_000 } }))).toBe('1.5 h');
    expect(DEFAULT_SCHEDULE_POLICY.cadenceMs.active).toBe(2 * HOUR);
  });

  test('companies and their boards are in id order; what the database lacks is null', () => {
    const blob = buildCompanies(
      [
        { id: '12', name: 'B', logoPath: null, country: null, industry: null, founded: null, hq: null, sizeBand: null, website: null },
        { id: '5', name: 'A', logoPath: 'logos/a.png', country: 'DE', industry: 'Fintech', founded: 2010, hq: 'Berlin', sizeBand: '51-200', website: 'a.example' },
      ],
      [
        { id: '30', companyId: '5', ats: 'lever', tier: 'watching', lastHealthyFetchAt: null },
        { id: '4', companyId: '5', ats: 'greenhouse', tier: 'active', lastHealthyFetchAt: '2026-12-24T10:00:00.000Z' },
      ],
    );
    expect(blob.companies.map((company) => company.id)).toEqual(['5', '12']);
    expect(blob.companies[0]).toMatchObject({ country_name: 'Germany', headquarters: 'Berlin', size: '51-200', size_year: null, boards: [{ id: '4', cadence: '2 h' }, { id: '30', cadence: '1 d' }] });
    expect(blob.companies[1]).toMatchObject({ country: null, country_name: null, website: null, founded: null, boards: [] });
  });
});

describe('tombstones (4h)', () => {
  const closed = (id: string, closedAt: string, role = 'product', companyId = '5') => ({ id, companyId, companyName: 'Acme', title: `Title ${id}`, role, closedAt });

  test('similar ids are the published members of the same company and role, ascending as numbers, at most 5; entries newest first; a published id is never a tombstone', () => {
    const published = Array.from({ length: 7 }, (_, index) => mapped(cutRow({ postingId: String(20 + index * 10 - (index === 6 ? 5 : 0)) })));
    const blob = buildTombstones([closed('1', '2026-12-20T00:00:00.000Z'), closed('2', '2026-12-23T00:00:00.000Z', 'research'), closed('20', '2026-12-22T00:00:00.000Z')], published);
    expect(blob.entries.map((entry) => entry.id)).toEqual(['2', '1']);
    expect(blob.entries[1]?.similar_ids).toEqual(['20', '30', '40', '50', '60']);
    expect(blob.entries[0]?.similar_ids).toEqual([]);
  });
});

describe('the bounded known-ID index (4h)', () => {
  const entry = (id: string, leftAt: string, state: 'unavailable' | 'closed' = 'unavailable'): KnownIdEntry =>
    state === 'closed' ? { id, state, left_at: leftAt, closed_at: leftAt, last_checked_at: null } : { id, state, left_at: leftAt, closed_at: null, last_checked_at: null };
  const input = (over = {}) => ({ previousIds: [] as string[], previousEntries: [] as KnownIdEntry[], publishedIds: new Set<string>(), departed: new Map<string, DepartedPosting>(), cutAt: CUT_AT, ...over });
  const open = (id: string): DepartedPosting => ({ id, lifecycle: 'open', closedAt: null, lastHealthyFetchAt: '2026-12-24T01:00:00.000Z' });
  const shut = (id: string, closedAt: string): DepartedPosting => ({ id, lifecycle: 'closed', closedAt, lastHealthyFetchAt: '2026-12-24T01:00:00.000Z' });

  test('an id that left the results is unavailable (left now, with the board\'s last check) or closed (left when it closed); one still published is never listed; no previous generation is empty', () => {
    expect(buildKnownIds(input())).toMatchObject({ entries: [], overCap: 0 });
    const known = buildKnownIds(
      input({
        previousIds: ['1', '2', '3'],
        publishedIds: new Set(['3']),
        departed: new Map([['1', open('1')], ['2', shut('2', '2026-12-24T08:00:00.000Z')], ['3', open('3')]]),
      }),
    );
    expect(known.entries).toEqual([
      { id: '2', state: 'closed', left_at: '2026-12-24T08:00:00.000Z', closed_at: '2026-12-24T08:00:00.000Z', last_checked_at: null },
      { id: '1', state: 'unavailable', left_at: CUT_AT, closed_at: null, last_checked_at: '2026-12-24T01:00:00.000Z' },
    ]);
    expect(createManifestSchema().safeParse({ generation: 1, cut_at: CUT_AT, taxonomy_revision: TAXONOMY_REVISION, pointer: manifestPointer(), known_ids: known.entries }).success).toBe(true);
  });

  test('an id already in the previous index stays until 7 days after it left, keeps its left_at, and turns closed when the posting closed meanwhile', () => {
    const old = entry('5', new Date(Date.parse(CUT_AT) - 3 * DAY).toISOString());
    const expired = entry('6', new Date(Date.parse(CUT_AT) - 7 * DAY - 1).toISOString());
    const known = buildKnownIds(input({ previousEntries: [old, expired, entry('7', CUT_AT)], departed: new Map([['5', open('5')], ['6', open('6')], ['7', shut('7', '2026-12-24T11:00:00.000Z')]]) }));
    expect(known.entries.map((item) => [item.id, item.state, item.left_at])).toEqual([
      ['5', 'unavailable', old.left_at],
      ['7', 'closed', '2026-12-24T11:00:00.000Z'],
    ]);
  });

  test('an id the database no longer knows is left out and counted; a closed posting older than 7 days is out of the window', () => {
    const known = buildKnownIds(input({ previousIds: ['1', '2'], departed: new Map([['2', shut('2', '2026-12-10T00:00:00.000Z')]]) }));
    expect(known).toMatchObject({ entries: [], unresolved: 1 });
  });

  test('over the cap the oldest left_at drop first and are counted', () => {
    const ids = Array.from({ length: 7 }, (_, index) => String(index + 1));
    const departed = new Map(ids.map((id) => [id, shut(id, new Date(Date.parse(CUT_AT) - (10 - Number(id)) * HOUR).toISOString())]));
    const known = buildKnownIds(input({ previousIds: ids, departed, cap: 5 }));
    expect(known.overCap).toBe(2);
    expect(known.entries.map((item) => item.id)).toEqual(['3', '4', '5', '6', '7']);
    expect(KNOWN_IDS_MAX).toBe(5000);
  });
});

function manifestPointer() {
  const asset = (name: string) => ({ path: `g1/${name}`, sha256: 'a'.repeat(64) });
  return { results: asset('results.json'), receipts: asset('receipts.json'), companies: asset('companies.json'), tombstones: asset('tombstones.json'), health: asset('health.json'), details_prefix: 'd/' };
}

describe('health (4i)', () => {
  test('one record per source in order; the counters no stored data supports are 0 and recovery_signal is false', () => {
    const health = buildHealth([
      { source: 'lever', boardsActive: 1, boardsHealthy: 0, oldestActiveReceiptAt: '2026-12-23T00:00:00.000Z', count429: 3, robotsBlocked: 1 },
      { source: 'ashby', boardsActive: 0, boardsHealthy: 0, oldestActiveReceiptAt: null, count429: 0, robotsBlocked: 0 },
    ]);
    expect(Object.keys(health.sources)).toEqual(['ashby', 'lever']);
    expect(health.sources.lever).toEqual({ boards_active: 1, boards_healthy: 0, oldest_active_receipt_at: '2026-12-23T00:00:00.000Z', count_429: 3, robots_blocked: 1, schema_errors: 0, stale_removals: 0, recovery_signal: false });
  });
});

describe('manifest (candidate)', () => {
  test('points at the generation files by path and the SHA-256 of their bytes, carries the taxonomy revision and the details prefix, and parses', () => {
    const hashes = { results: 'a'.repeat(64), receipts: 'b'.repeat(64), companies: 'c'.repeat(64), tombstones: 'd'.repeat(64), health: 'e'.repeat(64) };
    const manifest = buildManifest({ g: 4, cutAt: CUT_AT, hashes, knownIds: [] });
    expect(manifest.pointer.results).toEqual({ path: 'g4/results.json', sha256: 'a'.repeat(64) });
    expect(manifest.pointer.health.path).toBe('g4/health.json');
    expect(manifest).toMatchObject({ generation: 4, cut_at: CUT_AT, taxonomy_revision: TAXONOMY_REVISION, pointer: { details_prefix: 'd/' } });
    expect(() => buildManifest({ g: 4, cutAt: CUT_AT, hashes: { ...hashes, results: 'nothex' }, knownIds: [] })).toThrow(/manifest/);
  });
});

describe('determinism of the pure part', () => {
  test('mapping the same rows twice and building every blob twice gives equal canonical bytes', () => {
    const build = () => {
      const rows = rowsOf();
      return canonicalJson({
        results: buildResultsBlob({ rows, boardOf: new Map(rows.map((row) => [row.id, row.id === '11' ? '11' : '10'])), receiptBoards: ['10', '11'], cutAtMs: Date.parse(CUT_AT) }),
        receipts: buildReceipts([{ id: '10', lastHealthyFetchAt: '2026-12-24T10:00:00.000Z' }]),
        tombstones: buildTombstones([], rows),
      });
    };
    expect(build()).toBe(build());
    void BERLIN;
  });
});

describe('D14c: the country catalog is the countries of the cities AND of the remote eligibility lists', () => {
  const remoteOnly = (postingId: string, remoteCountries: string[], extra = {}) =>
    mapped(cutRow({ postingId, boardId: postingId, cityIds: null, countries: null, workMode: 'remote', remoteCountries, fieldMeta: { ...cutRow().fieldMeta, remote_countries: { confidence: 0.9 } }, ...extra }));

  test('a country that only appears on remote-only roles is an option, with its region, label and a count from the rows', () => {
    const rows = [...rowsOf(), remoteOnly('20', ['PT']), remoteOnly('21', ['FR', 'PT']), remoteOnly('22', ['US'])];
    const catalog = catalogForPublished(rows);
    expect(catalog.countries.map((option) => [option.value, option.label, option.region])).toEqual([
      ['FR', 'France', 'Europe'],
      ['DE', 'Germany', 'Europe'],
      ['NL', 'Netherlands', 'Europe'],
      ['PT', 'Portugal', 'Europe'],
      ['GB', 'United Kingdom', 'Europe'],
      ['US', 'United States', 'North America'],
    ]);
    const blob = buildResultsBlob({ rows, boardOf: new Map(rows.map((row) => [row.id, row.id === '9' || row.id === '10' ? '10' : row.id])), receiptBoards: [...new Set(rows.map((row) => (row.id === '9' || row.id === '10' ? '10' : row.id)))], cutAtMs: Date.parse(CUT_AT) });
    expect(Object.fromEntries(blob.facets.countries.map((option) => [option.value, option.count]))).toEqual({ DE: 1, FR: 1, GB: 1, NL: 1, PT: 2, US: 1 });
    expect(resultsBlobSchema.safeParse(blob).success).toBe(true);
  });

  test('a country in both lists is one option, an unknown code falls back to the code, one with no bucket is region "all", and the order does not depend on the input order', () => {
    const rows = [mapped(cutRow({ postingId: '1', boardId: '1', workMode: 'remote', remoteCountries: ['DE'], fieldMeta: { ...cutRow().fieldMeta, remote_countries: { confidence: 0.9 } } })), remoteOnly('2', ['AQ'])];
    const catalog = catalogForPublished(rows);
    expect(catalog.countries.map((option) => option.value)).toEqual(['AQ', 'DE']);
    expect(catalog.countries.find((option) => option.value === 'AQ')?.region).toBe('all');
    expect(catalogForPublished([...rows].reverse())).toEqual(catalog);
  });

  test('a catalog without any remote list is what it was (the cities only)', () => {
    expect(catalogForPublished(rowsOf()).countries.map((option) => option.value)).toEqual(['DE', 'NL', 'GB']);
  });
});

describe('LOC2: the country catalog includes country-only place countries', () => {
  const countryOnly = (postingId: string, countries: string[], extra = {}) =>
    mapped(cutRow({ postingId, boardId: postingId, cityIds: null, countries, ...extra }));

  test('a country that only appears on country-only roles is an option, with its region, label and a count from the rows', () => {
    const rows = [...rowsOf(), countryOnly('30', ['PL']), countryOnly('31', ['CA', 'US'], { workMode: 'hybrid' }), countryOnly('32', ['PL', 'DE'])];
    const catalog = catalogForPublished(rows);
    expect(catalog.countries.map((option) => [option.value, option.label, option.region])).toEqual([
      ['CA', 'Canada', 'North America'],
      ['DE', 'Germany', 'Europe'],
      ['NL', 'Netherlands', 'Europe'],
      ['PL', 'Poland', 'Europe'],
      ['GB', 'United Kingdom', 'Europe'],
      ['US', 'United States', 'North America'],
    ]);
    const blob = buildResultsBlob({
      rows,
      boardOf: new Map(rows.map((row) => [row.id, row.id === '9' || row.id === '10' ? '10' : row.id])),
      receiptBoards: [...new Set(rows.map((row) => (row.id === '9' || row.id === '10' ? '10' : row.id)))],
      cutAtMs: Date.parse(CUT_AT),
    });
    expect(Object.fromEntries(blob.facets.countries.map((option) => [option.value, option.count]))).toEqual({ CA: 1, DE: 2, GB: 1, NL: 1, PL: 2, US: 1 });
    expect(blob.facets.regions.find((option) => option.value === 'North America')?.count).toBe(2);
    expect(blob.facets.regions.find((option) => option.value === 'Europe')?.count).toBe(5);
    expect(resultsBlobSchema.safeParse(blob).success).toBe(true);
  });

  test('a country-only role with a country in no region bucket is still a country option and matches no specific region', () => {
    const rows = [...rowsOf(), countryOnly('40', ['AQ'])];
    const catalog = catalogForPublished(rows);
    expect(catalog.countries.find((option) => option.value === 'AQ')?.region).toBe('all');
    const blob = buildResultsBlob({
      rows,
      boardOf: new Map(rows.map((row) => [row.id, row.id === '9' || row.id === '10' ? '10' : row.id])),
      receiptBoards: [...new Set(rows.map((row) => (row.id === '9' || row.id === '10' ? '10' : row.id)))],
      cutAtMs: Date.parse(CUT_AT),
    });
    expect(blob.facets.regions.find((option) => option.value === 'Europe')?.count).toBe(3);
    expect(blob.facets.regions.find((option) => option.value === 'all')?.count).toBe(4);
  });
});
