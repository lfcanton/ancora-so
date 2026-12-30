import { performance } from 'node:perf_hooks';
import { describe, expect, test } from 'vitest';
import { REGIONS } from '../filters';
import { fieldOfRole } from '../taxonomy';
import { BENCHMARK_TAXONOMY } from '../../tests/fixtures/taxonomy';
import { configuredRoleCatalog } from './query';
import {
  companyBlobSchema,
  createManifestSchema,
  createResultsBlobSchema,
  healthRecordSchema,
  receiptsSchema,
  tombstoneBlobSchema,
  type ResultRow,
} from './schema';
import { getResults } from './index';

const NOW_ISO = '2026-12-20T12:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const HOUR_MS = 60 * 60 * 1000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** Deterministic LCG so the benchmark data is identical across runs. */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function buildBenchmarkSource() {
  const random = makeRandom(20261220);
  const taxonomy = BENCHMARK_TAXONOMY;
  const roles = configuredRoleCatalog(taxonomy).roles;
  const cities: Array<{
    city: string;
    country: string;
    region: ResultRow['locations'][number]['region'];
  }> = [
    { city: 'Berlin', country: 'DE', region: 'Europe' },
    { city: 'London', country: 'GB', region: 'Europe' },
    { city: 'Paris', country: 'FR', region: 'Europe' },
    { city: 'Madrid', country: 'ES', region: 'Europe' },
    { city: 'Amsterdam', country: 'NL', region: 'Europe' },
    { city: 'Stockholm', country: 'SE', region: 'Europe' },
    { city: 'Warsaw', country: 'PL', region: 'Europe' },
    { city: 'Lisbon', country: 'PT', region: 'Europe' },
    { city: 'New York', country: 'US', region: 'North America' },
    { city: 'San Francisco', country: 'US', region: 'North America' },
    { city: 'Toronto', country: 'CA', region: 'North America' },
    { city: 'Sydney', country: 'AU', region: 'Asia-Pacific' },
    { city: 'Singapore', country: 'SG', region: 'Asia-Pacific' },
    { city: 'Dubai', country: 'AE', region: 'Middle East & Africa' },
    { city: 'São Paulo', country: 'BR', region: 'Latin America' },
  ];
  const levels = ['Junior', 'Mid', 'Senior', 'Staff', 'Principal', 'Manager', 'Head', 'Director+', null];
  const modes = ['remote', 'hybrid', 'onsite', null] as const;
  const remoteFrom = ['Anywhere', 'Europe', 'North America', 'Asia-Pacific'];
  const industries = [
    'Health',
    'Fintech',
    'Software & SaaS',
    'Mobility',
    'Logistics',
    'Banking & insurance',
    'AI & data',
    'Energy',
    'Education',
    'Travel',
  ];
  const employment = ['Full-time', 'Part-time', 'Contract', 'Internship'];
  const sources = ['Greenhouse', 'Ashby', 'Lever', 'Personio', 'Workday', 'Teamtailor', 'Recruitee', 'Workable'];
  const companies = Array.from({ length: 200 }, (_, index) => ({
    id: `c${index + 1}`,
    name: `Company ${index + 1}`,
  }));

  // 2,400 cards: 600 multi-member cards (2 members each = 1,200) plus 1,800
  // single-member cards = 3,000 members; 25% of cards are multi-member.
  const rows: ResultRow[] = [];
  const receiptMembers: Record<string, { verified_at: string; expires_at: string }> = {};
  const receiptBoards: Record<string, { verified_at: string; expires_at: string }> = {};
  const memberBoards: Record<string, string> = {};
  let memberIndex = 0;
  let cardIndex = 0;
  const addMember = (
    cardId: string,
    cardCompany?: { id: string; name: string },
  ) => {
    memberIndex += 1;
    const id = `m${memberIndex}`;
    const role = roles[Math.floor(random() * roles.length)];
    const field = fieldOfRole(role.value, taxonomy)?.key ?? 'design';
    const company =
      cardCompany ?? companies[Math.floor(random() * companies.length)];
    const location = cities[Math.floor(random() * cities.length)];
    const mode = modes[Math.floor(random() * modes.length)];
    const roleName = role.value;
    const titleSuffix = role.label;
    const postedDaysAgo = random() * 20;
    const salaryMin = 40000 + Math.floor(random() * 120) * 1000;
    const withSalary = random() < 0.65;
    const postedMs = NOW_MS - postedDaysAgo * 24 * HOUR_MS;
    const firstSeenMs = NOW_MS - (postedDaysAgo + random() * 2) * 24 * HOUR_MS;
    rows.push({
      id,
      card_id: cardId,
      company_id: company.id,
      company: company.name,
      logo: null,
      title: `${titleSuffix} ${memberIndex}`,
      role: roleName,
      field,
      level: levels[Math.floor(random() * levels.length)],
      work_mode: mode,
      remote_from: mode === 'remote' ? remoteFrom[Math.floor(random() * remoteFrom.length)] : null,
      remote_countries: [],
      place_countries: [],
      locations: [location],
      salary: withSalary
        ? { min: salaryMin, max: salaryMin + 10000, cur: 'EUR', per: 'year' }
        : null,
      salary_text: withSalary ? `€${Math.round(salaryMin / 1000)}k–${Math.round((salaryMin + 10000) / 1000)}k / year` : null,
      employment: employment[Math.floor(random() * employment.length)],
      industry: industries[Math.floor(random() * industries.length)],
      source: sources[Math.floor(random() * sources.length)],
      posted_at: iso(postedMs),
      first_seen_at: iso(firstSeenMs),
      href: `/jobs/${id}-${titleSuffix.toLowerCase().replace(/\s+/g, '-')}`,
    });
    receiptMembers[id] = {
      verified_at: iso(NOW_MS - HOUR_MS),
      expires_at: iso(NOW_MS + 7 * HOUR_MS),
    };
    const boardId = `board-${company.id}`;
    memberBoards[id] = boardId;
    receiptBoards[boardId] = {
      verified_at: iso(NOW_MS - HOUR_MS),
      expires_at: iso(NOW_MS + 7 * HOUR_MS),
    };
  };
  for (let index = 0; index < 600; index += 1) {
    cardIndex += 1;
    const cardId = `card-${cardIndex}`;
    const cardCompany = companies[Math.floor(random() * companies.length)];
    addMember(cardId, cardCompany);
    addMember(cardId, cardCompany);
  }
  for (let index = 0; index < 1800; index += 1) {
    cardIndex += 1;
    addMember(`card-${cardIndex}`);
  }

  const configured = configuredRoleCatalog(taxonomy);
  const option = (value: string, label = value) => ({ value, label, count: 0 });
  const countryRegion = new Map<string, ResultRow['locations'][number]['region']>();
  for (const location of cities) countryRegion.set(location.country, location.region);
  const facets = {
    total: 0,
    fields: configured.fields.map((item) => ({ ...item, count: 0 })),
    roles: configured.roles.map((item) => ({ ...item, count: 0 })),
    levels: levels.filter((level): level is string => level !== null).concat('Not stated').map((value) => option(value)),
    modes: [option('remote', 'Remote'), option('hybrid', 'Hybrid'), option('onsite', 'On-site'), option('none', 'Not stated')],
    remoteFrom: remoteFrom.concat('Not stated').map((value) => option(value)),
    countries: [...new Set(cities.map((location) => location.country))].map((code) => ({
      value: code,
      label: code,
      count: 0,
      region: countryRegion.get(code) ?? 'Europe',
    })),
    cities: [...new Set(cities.map((location) => location.city))].map((value) => option(value)),
    industries: industries.concat('Not stated').map((value) => option(value)),
    types: employment.concat('Not stated').map((value) => option(value)),
    sources: sources.map((value) => option(value)),
    regions: [
      ...REGIONS.map((region) => option(region)),
      option('all', 'Worldwide'),
    ],
    posted: [
      { value: '24h', label: 'Last 24 h', count: 0 },
      { value: '3d', label: 'Last 3 d', count: 0 },
      { value: '7d', label: 'Last 7 d', count: 0 },
      { value: '30d', label: 'Last 30 d', count: 0 },
      { value: 'any', label: 'Any time', count: 0 },
    ],
    salary: 0,
  };
  const results = createResultsBlobSchema(taxonomy).parse({
    rows,
    facets,
    receipts_index: {
      boards: Object.keys(receiptBoards),
      members: memberBoards,
    },
  });
  const receipts = receiptsSchema.parse({
    boards: receiptBoards,
    members: receiptMembers,
  });
  const companiesBlob = companyBlobSchema.parse({
    companies: companies.map((company) => ({
      id: company.id,
      name: company.name,
      logo: null,
      country: 'DE',
      country_name: 'Germany',
      website: `${company.id}.example`,
      industry: 'Software & SaaS',
      founded: null,
      headquarters: null,
      size: null,
      size_year: null,
      boards: [
        {
          id: `board-${company.id}`,
          ats: 'Greenhouse',
          tier: 'active',
          cadence: '2 h',
        },
      ],
    })),
  });
  const tombstones = tombstoneBlobSchema.parse({ entries: [] });
  const health = healthRecordSchema.parse({ sources: {} });
  const cutAt = iso(NOW_MS - 30 * 60 * 1000);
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
  return {
    manifest,
    results,
    receipts,
    details: {},
    companies: companiesBlob,
    tombstones,
    health,
  };
}

describe('W1b benchmark (logs only, never fails on time)', () => {
  test('3,000 members, 3 fields x 8 roles, ~25% multi-member cards, 10+ facets', () => {
    const source = buildBenchmarkSource();
    const memberRows = source.results.rows;
    expect(memberRows).toHaveLength(3000);
    const cardCounts = new Map<string, number>();
    for (const row of memberRows) {
      cardCounts.set(row.card_id, (cardCounts.get(row.card_id) ?? 0) + 1);
    }
    const cardIds = new Set(cardCounts.keys());
    expect(cardIds.size).toBe(2400);
    const multiMemberCards = new Set(
      [...cardCounts.entries()]
        .filter(([, count]) => count > 1)
        .map(([cardId]) => cardId),
    );
    expect(multiMemberCards.size).toBe(600);
    expect(multiMemberCards.size / cardIds.size).toBe(0.25);

    const rowBytes = Buffer.byteLength(JSON.stringify(memberRows), 'utf8');
    const withoutNewFields = memberRows.map((row) => {
      const rest: Record<string, unknown> = { ...row };
      delete rest.card_id;
      delete rest.field;
      return rest;
    });
    const rowBytesWithoutNewFields = Buffer.byteLength(
      JSON.stringify(withoutNewFields),
      'utf8',
    );
    const bytesPerMemberRow = rowBytes / memberRows.length;
    const addedBytesPerRow =
      (rowBytes - rowBytesWithoutNewFields) / memberRows.length;
    const blobBytes = Buffer.byteLength(JSON.stringify(source.results), 'utf8');

    const options = {
      now: NOW_ISO,
      source,
      taxonomy: BENCHMARK_TAXONOMY,
    };
    const coldStart = performance.now();
    const cold = getResults({}, options);
    const coldMs = performance.now() - coldStart;
    expect(cold.status).toBe('ok');
    if (cold.status !== 'ok') return;
    expect(cold.data.rows).toHaveLength(2400);
    expect(cold.data.facets.total).toBe(2400);
    expect(cold.data.facets.fields).toHaveLength(3);
    expect(cold.data.facets.roles).toHaveLength(24);
    const returnedRowBytes = Buffer.byteLength(
      JSON.stringify(cold.data.rows),
      'utf8',
    );

    const warmIterations = 20;
    const warmStart = performance.now();
    for (let index = 0; index < warmIterations; index += 1) {
      const result = getResults({}, options);
      expect(result.status).toBe('ok');
    }
    const warmTotalMs = performance.now() - warmStart;
    const warmAverageMs = warmTotalMs / warmIterations;

    console.log(
      [
        '[W1b benchmark]',
        `members=${memberRows.length} cards=${cardIds.size} multiMemberCards=${multiMemberCards.size} (${((multiMemberCards.size / cardIds.size) * 100).toFixed(0)}%)`,
        `bytes/member row (JSON, card_id+field)=${bytesPerMemberRow.toFixed(1)}`,
        `added bytes/member row from card_id+field=${addedBytesPerRow.toFixed(1)}`,
        `bytes/card row returned=${(returnedRowBytes / cold.data.rows.length).toFixed(1)}`,
        `results blob bytes=${blobBytes}`,
        `cold getResults=${coldMs.toFixed(1)} ms`,
        `warm getResults avg (${warmIterations} calls)=${warmAverageMs.toFixed(1)} ms`,
      ].join('\n'),
    );
  });
});
