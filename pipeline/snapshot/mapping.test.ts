// Row D14a, part A: the pure mapping of one visible row to the snapshot blobs. Decisions 4 (a) to (j) of `docs/briefs/row-d14a.md`, each with the case that proves it.
import { describe, expect, test } from 'vitest';
import { LEVEL_SECTIONS, REGIONS } from '../../lib/filters/index.ts';
import { SAMPLE_DATA } from '../../lib/data/fixtures/sample.ts';
import { createDetailBlobSchema, createResultRowSchema, detailBlobSchema, resultRowSchema } from '../../lib/data/schema.ts';
import { TAXONOMY } from '../../lib/taxonomy.ts';
import { REMOTE_REGIONS, SENIORITIES, EMPLOYMENT_TYPES } from '../fields/types.ts';
import {
  EMPLOYMENT_LABELS,
  LEVEL_LABELS,
  MapCounts,
  REMOTE_REGION_LABELS,
  SOURCE_LABELS,
  applyUrlOf,
  cardIdOf,
  fieldOn,
  mapRow,
  remoteFromOf,
  resolveRow,
  sourceLabel,
  toDetailBlob,
  toResultRow,
} from './mapping.ts';
import type { CutPolicy } from './types.ts';
import { AMSTERDAM, BERLIN, LONDON, NEW_YORK, PLACES, POLICY, cutRow, metaAll } from './testing/rows.ts';

const ctx = (overrides: Partial<CutPolicy> = {}) => ({ policy: { ...POLICY, ...overrides }, places: PLACES, counts: new MapCounts() });
const published = (row = cutRow(), c = ctx()) => {
  const mapped = mapRow(row, c);
  if (mapped.kind !== 'published') throw new Error(`held: ${mapped.reason}`);
  return mapped;
};

describe('the vocabulary tables are the web\'s (4d)', () => {
  test('every rules value has an entry, and every label is one the web filters know', () => {
    expect(Object.keys(LEVEL_LABELS).sort()).toEqual([...SENIORITIES].sort());
    expect(Object.keys(EMPLOYMENT_LABELS).sort()).toEqual([...EMPLOYMENT_TYPES].sort());
    const webLevels = LEVEL_SECTIONS.flatMap((section) => [...section.levels]);
    expect(Object.values(LEVEL_LABELS).sort()).toEqual([...webLevels].sort());
    expect(Object.values(EMPLOYMENT_LABELS).sort()).toEqual(SAMPLE_DATA.employmentTypes.filter((type) => type !== 'Not stated').sort());
  });

  test('every remote region key of a bucket names a real bucket, and `eu`, `emea`, `americas` and `worldwide` are not buckets', () => {
    for (const [key, label] of Object.entries(REMOTE_REGION_LABELS)) {
      expect(REMOTE_REGIONS).toContain(key);
      expect(REGIONS).toContain(label);
    }
    expect(Object.keys(REMOTE_REGION_LABELS).sort()).toEqual(['asia-pacific', 'europe', 'latin-america', 'middle-east-africa', 'north-america']);
    expect(Object.keys(SOURCE_LABELS)).toEqual(expect.arrayContaining(['greenhouse', 'lever', 'ashby', 'recruitee', 'personio']));
    expect(sourceLabel('workable')).toBe('Workable');
  });
});

describe('a published posting (4f, 4g)', () => {
  test('maps every fact, validates against both strict schemas and carries the click-out data only in the detail', () => {
    const { result, detail } = published();
    expect(result).toMatchObject({
      id: '1',
      card_id: 'u1',
      company_id: '5',
      company: 'Acme',
      title: 'Senior Product Designer',
      role: 'product',
      field: 'design',
      level: 'Senior',
      work_mode: 'hybrid',
      remote_from: null,
      salary: { min: 75000, max: 90000, cur: 'EUR', per: 'year' },
      salary_text: '€75k–90k / year',
      employment: 'Full-time',
      industry: 'Software & SaaS',
      source: 'Greenhouse',
      posted_at: '2026-12-20T09:00:00.000Z',
      first_seen_at: '2026-12-19T08:00:00.000Z',
      href: '/jobs/1-senior-product-designer',
      locations: [{ city: 'Berlin', country: 'DE', region: 'Europe' }],
    });
    expect(resultRowSchema.safeParse(result).success).toBe(true);
    expect(detailBlobSchema.safeParse(detail).success).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/apply_url|loc_key|https:/);
    expect(detail.apply_url).toBe('https://boards.example.com/acme/jobs/1/apply');
    expect(detail.locations[0]).not.toHaveProperty('apply_url');
    expect(detail.locations[0]?.loc_key).toMatch(/^1:[0-9a-f]{12}$/);
    expect(detail).toMatchObject({ posted_source: 'posted', department: 'Product', summary: null, summary_confident: false, allow_summary: false, experience: null, visa: null });
  });

  test('card_id is the cluster key, else u plus the posting id (exactly the SQL of countCards, D9b-5)', () => {
    expect(cardIdOf({ clusterKey: 'c7', postingId: '12' })).toBe('c7');
    expect(cardIdOf({ clusterKey: null, postingId: '12' })).toBe('u12');
    expect(published(cutRow({ clusterKey: 'c7', postingId: '12' })).result.card_id).toBe('c7');
  });

  test('a posting without a posted date reads first_seen, never a guessed date', () => {
    const { result, detail } = published(cutRow({ atsPostedAt: null }));
    expect(result.posted_at).toBeNull();
    expect(detail.posted_source).toBe('first_seen');
  });

  test('the two projections do not share state with the row', () => {
    const mapped = resolveRow(cutRow(), ctx());
    if (mapped.kind !== 'ok') throw new Error('held');
    const a = toDetailBlob(mapped.posting);
    a.locations[0]!.city = 'Changed';
    expect(toDetailBlob(mapped.posting).locations[0]?.city).toBe('Berlin');
    expect(toResultRow(mapped.posting).locations[0]).not.toHaveProperty('apply_url');
  });
});

describe('money (4a)', () => {
  test('a max-only pay is "Not stated": salary and salary_text null, counted', () => {
    const c = ctx();
    const { result } = published(cutRow({ salaryMin: null, salaryMax: 90000 }), c);
    expect(result.salary).toBeNull();
    expect(result.salary_text).toBeNull();
    expect(c.counts.dropped.get('salaryMaxOnly')).toBe(1);
  });

  test('a pay without a currency or a period is dropped and counted; a pay with only min is kept with max null', () => {
    const c = ctx();
    expect(published(cutRow({ salaryCurrency: null }), c).result.salary).toBeNull();
    expect(published(cutRow({ salaryPeriod: null }), c).result.salary).toBeNull();
    expect(c.counts.dropped.get('salaryIncomplete')).toBe(2);
    const min = published(cutRow({ salaryMax: null }), c).result;
    expect(min.salary).toEqual({ min: 75000, max: null, cur: 'EUR', per: 'year' });
    expect(min.salary_text).toBe('€75k / year');
  });

  test('the five periods of the schema pass through; salary_text is the web formatter\'s text (a week and an hour included)', () => {
    for (const period of ['year', 'month', 'week', 'day', 'hour']) {
      expect(published(cutRow({ salaryPeriod: period })).result.salary?.per).toBe(period);
    }
    expect(published(cutRow({ salaryMin: 45, salaryMax: 60, salaryCurrency: 'GBP', salaryPeriod: 'hour' })).result.salary_text).toBe('£45–60 / hour');
  });
});

describe('locations (4b)', () => {
  test('locations come in the order of the classification, each with its own key and the posting\'s link', () => {
    const { result, detail } = published(cutRow({ cityIds: [LONDON, BERLIN, NEW_YORK], countries: ['GB', 'DE', 'US'] }));
    expect(result.locations.map((location) => [location.city, location.country, location.region])).toEqual([
      ['London', 'GB', 'Europe'],
      ['Berlin', 'DE', 'Europe'],
      ['New York City', 'US', 'North America'],
    ]);
    expect(new Set(detail.locations.map((location) => location.loc_key)).size).toBe(3);
    expect(detail.apply_url).toBe('https://boards.example.com/acme/jobs/1/apply');
    expect(detail.locations.every((location) => !('apply_url' in location))).toBe(true);
  });

  test('LOC2a (J207 O2): a country-only posting without a remote work mode publishes with its sorted unique countries and no locations', () => {
    const cases: [Record<string, unknown>, string[]][] = [
      [{ cityIds: null, countries: ['PL'], workMode: null }, ['PL']],
      [{ cityIds: null, countries: ['US', 'CA', 'US'], workMode: 'onsite' }, ['CA', 'US']],
      [{ cityIds: null, countries: ['DE'], workMode: 'hybrid' }, ['DE']],
    ];
    for (const [overrides, expected] of cases) {
      const c = ctx();
      const { result, detail } = published(cutRow(overrides), c);
      expect(result).toMatchObject({ locations: [], place_countries: expected });
      expect(detail).toMatchObject({ locations: [], place_countries: expected });
      expect(c.counts.heldOut.get('noLocation')).toBe(0);
    }
  });

  test('a no-country posting without a published remote work mode has no representable location: held out, counted, never guessed', () => {
    for (const row of [cutRow({ cityIds: null, countries: null }), cutRow({ cityIds: [999_999_999], countries: null, workMode: 'onsite' }), cutRow({ cityIds: null, countries: ['de'], workMode: null }), cutRow({ cityIds: null, countries: ['DEU'], workMode: 'hybrid' })]) {
      const c = ctx();
      expect(mapRow(row, c)).toEqual({ kind: 'held', reason: 'noLocation' });
      expect(c.counts.heldOut.get('noLocation')).toBe(1);
      expect(c.counts.countryOnly).toBe(0);
      expect(Object.keys(c.counts.dropped.toRecord()).filter((key) => key.includes('work_mode'))).toEqual([]); // a held-out posting leaves no count of its work mode (the early read is a scratch read)
    }
  });

  test('D14c (J144 O1): a REMOTE posting with no resolvable city is published with no location; nothing is invented, and nothing is counted as held out', () => {
    for (const row of [cutRow({ cityIds: null, countries: ['DE'], workMode: 'remote' }), cutRow({ cityIds: [999_999_999], countries: ['DE'], workMode: 'remote' }), cutRow({ cityIds: null, countries: null, workMode: 'remote' })]) {
      const c = ctx();
      const { result, detail } = published(row, c);
      expect(result).toMatchObject({ work_mode: 'remote', locations: [], remote_from: null, remote_countries: [] });
      expect(detail).toMatchObject({ work_mode: 'remote', locations: [], apply_url: 'https://boards.example.com/acme/jobs/1/apply' });
      expect(c.counts.heldOut.get('noLocation')).toBe(0);
    }
  });

  test('a city of a country with no region bucket is dropped and counted; the posting stays if another city is valid', () => {
    const c = ctx();
    const { result } = published(cutRow({ cityIds: [1, AMSTERDAM], countries: ['AQ', 'NL'] }), c);
    expect(result.locations.map((location) => location.city)).toEqual(['Amsterdam']);
    expect(c.counts.dropped.get('countryNoBucket')).toBe(1);
    expect(published(cutRow({ cityIds: null, countries: ['AQ'] })).result).toMatchObject({ locations: [], place_countries: ['AQ'], work_mode: 'hybrid' }); // country with no region bucket still publishes from text (LOC2)
    expect(mapRow(cutRow({ cityIds: [1], countries: ['AQ'] }), ctx())).toEqual({ kind: 'held', reason: 'noLocation' }); // city ids present but no bucket: not country-only (M1)
    expect(published(cutRow({ cityIds: [1], countries: ['AQ'], workMode: 'remote' })).result).toMatchObject({ locations: [], place_countries: [] }); // remote: published with none
  });

  test('the same city twice is one location', () => {
    const c = ctx();
    expect(published(cutRow({ cityIds: [BERLIN, BERLIN] }), c).result.locations).toHaveLength(1);
    expect(c.counts.dropped.get('duplicateLocation')).toBe(1);
  });

  test('an apply link that fails the schema falls back to the page; both failing holds the posting out; a link that only needs its canonical form is canonicalised', () => {
    const c = ctx();
    expect(applyUrlOf({ applyUrl: 'http://x.example/a', url: 'https://x.example/page/1' }, c.counts)).toBe('https://x.example/page/1');
    expect(c.counts.applyFallbackToUrl).toBe(1);
    expect(applyUrlOf({ applyUrl: null, url: 'https://x.example/page/2' }, c.counts)).toBe('https://x.example/page/2');
    expect(applyUrlOf({ applyUrl: 'https://Example.COM/Jobs/1', url: 'http://nope' }, c.counts)).toBe('https://example.com/Jobs/1');
    expect(c.counts.applyUrlCanonicalised).toBe(1);
    expect(applyUrlOf({ applyUrl: 'javascript:alert(1)', url: 'ftp://x' }, c.counts)).toBeNull();
    expect(applyUrlOf({ applyUrl: 'https://user:pw@x.example/a', url: 'https://u:p@x.example/b' }, c.counts)).toBeNull();
    // a space is the one thing `new URL` repairs (it writes %20): that is the canonical form of the same address
    expect(applyUrlOf({ applyUrl: null, url: 'https://x.example/a b' }, c.counts)).toBe('https://x.example/a%20b');
    const held = ctx();
    expect(mapRow(cutRow({ applyUrl: 'http://x', url: 'mailto:a@b' }), held)).toEqual({ kind: 'held', reason: 'noApplyUrl' });
    expect(held.counts.heldOut.get('noApplyUrl')).toBe(1);
  });
});

describe('remote from (4c): only an exact match', () => {
  const remote = (regions: string[] | null, countries: string[] | null) => remoteFromOf({ remoteRegions: regions, remoteCountries: countries }, new MapCounts());

  test('worldwide is Anywhere; one bucket is its name; one country is the catalog name', () => {
    expect(remote(['worldwide'], null)).toBe('Anywhere');
    expect(remote(['europe'], null)).toBe('Europe');
    expect(remote(['north-america'], null)).toBe('North America');
    expect(remote(['latin-america'], null)).toBe('Latin America');
    expect(remote(['asia-pacific'], null)).toBe('Asia-Pacific');
    expect(remote(['middle-east-africa'], null)).toBe('Middle East & Africa');
    expect(remote(null, ['NL'])).toBe('Netherlands');
    expect(remote(null, ['GB'])).toBe('United Kingdom');
  });

  test('a wider or mixed claim is null and counted by key: eu, emea, americas, several, a bucket and a country', () => {
    const counts = new MapCounts();
    for (const [regions, countries] of [[['eu'], null], [['emea'], null], [['americas'], null], [['europe', 'north-america'], null], [['europe'], ['NL']], [null, ['NL', 'DE']], [null, ['ZZ']]] as const) {
      expect(remoteFromOf({ remoteRegions: regions === null ? null : [...regions], remoteCountries: countries === null ? null : [...countries] }, counts)).toBeNull();
    }
    expect(counts.remoteFromUnmapped.toRecord()).toEqual({ americas: 1, emea: 1, eu: 1, 'europe+country:NL': 1, 'europe+north-america': 1, 'country:DE+country:NL': 1, 'country:ZZ': 1 });
    expect(remote(null, null)).toBeNull();
    expect(remote([], [])).toBeNull();
  });

  test('only a remote posting shows it; both remote fields must be on and confident', () => {
    const base = { remoteRegions: ['europe'], remoteCountries: null, workMode: 'remote', fieldMeta: { ...metaAll(0.9) } };
    expect(published(cutRow(base)).result.remote_from).toBe('Europe');
    expect(published(cutRow({ ...base, workMode: 'hybrid' })).result.remote_from).toBeNull();
    expect(published(cutRow({ ...base, fieldMeta: { ...metaAll(0.9), remote_regions: { confidence: 0.5 } } })).result.remote_from).toBeNull();
    expect(published(cutRow(base), ctx({ fieldPolicy: { remote_regions: false } })).result.remote_from).toBeNull();
    expect(published(cutRow({ ...base, remoteRegions: null, remoteCountries: ['NL'] })).result.remote_from).toBe('Netherlands');
  });
});

describe('level and employment (4d): a table, never a pass-through', () => {
  test('every rules value maps to its web label', () => {
    for (const [key, label] of Object.entries(LEVEL_LABELS)) expect(published(cutRow({ seniority: key })).result.level).toBe(label);
    for (const [key, label] of Object.entries(EMPLOYMENT_LABELS)) expect(published(cutRow({ employmentType: key })).result.employment).toBe(label);
  });

  test('a value outside the table is null and counted, never shown', () => {
    const c = ctx();
    const { result } = published(cutRow({ seniority: 'Mid-Senior', employmentType: 'temp' }), c);
    expect(result.level).toBeNull();
    expect(result.employment).toBeNull();
    expect(c.counts.unknown.toRecord()).toEqual({ 'employment.temp': 1, 'level.Mid-Senior': 1 });
  });
});

describe('policy and confidence (4e, C6)', () => {
  test('a flag that is false, or not a boolean, turns the field off; an absent flag leaves a rules field on; summary is off until it is true', () => {
    expect(fieldOn({ ...POLICY, fieldPolicy: { salary: false } }, 'salary')).toBe(false);
    expect(fieldOn({ ...POLICY, fieldPolicy: { salary: 'yes' } }, 'salary')).toBe(false);
    expect(fieldOn({ ...POLICY, fieldPolicy: { salary: true } }, 'salary')).toBe(true);
    expect(fieldOn(POLICY, 'salary')).toBe(true);
    expect(fieldOn(POLICY, 'summary', false)).toBe(false);
    expect(fieldOn({ ...POLICY, fieldPolicy: { summary: true } }, 'summary', false)).toBe(true);
  });

  test('each rules field disappears from BOTH blobs when its flag is off, and is counted', () => {
    const cases: [string, (blob: ReturnType<typeof published>) => unknown][] = [
      ['seniority', ({ result }) => result.level],
      ['employment_type', ({ result }) => result.employment],
      ['work_mode', ({ result }) => result.work_mode],
      ['salary', ({ result, detail }) => [result.salary, result.salary_text, detail.salary]],
    ];
    for (const [key, read] of cases) {
      const c = ctx({ fieldPolicy: { [key]: false } });
      const blob = published(cutRow(), c);
      expect(JSON.stringify(read(blob)), key).toMatch(/^(null|\[null,null,null\])$/);
      expect(c.counts.dropped.get(`policyOff.${key}`), key).toBe(1);
      expect(published(cutRow(), ctx()).result).not.toEqual(blob.result);
    }
  });

  test('a field whose location flags are off leaves no location, so the posting is held out (a remote one is published with none)', () => {
    for (const key of ['city_ids', 'countries']) {
      const c = ctx({ fieldPolicy: { [key]: false } });
      expect(mapRow(cutRow(), c)).toEqual({ kind: 'held', reason: 'noLocation' });
      expect(c.counts.countryOnly).toBe(0);
      expect(published(cutRow({ workMode: 'remote' }), ctx({ fieldPolicy: { [key]: false } })).result).toMatchObject({ locations: [], place_countries: [] });
    }
  });

  test('a stored confidence below 0.8, or none, hides the value (the floor is inclusive)', () => {
    const c = ctx();
    const location = { countries: { confidence: 0.85 }, city_ids: { confidence: 0.85 } };
    expect(published(cutRow({ fieldMeta: { ...metaAll(0.79), ...location } }), c).result).toMatchObject({ level: null, employment: null, work_mode: null, salary: null });
    expect(c.counts.dropped.get('lowConfidence.seniority')).toBe(1);
    expect(published(cutRow({ fieldMeta: metaAll(0.8), cityIds: [BERLIN] })).result).toMatchObject({ level: 'Senior', salary_text: '€75k–90k / year' });
    const missing = ctx();
    expect(published(cutRow({ fieldMeta: { ...metaAll(0.9), seniority: undefined } as never }), missing).result.level).toBeNull();
    // no field_meta at all: no value can be verified, the location included, so the posting is held out
    expect(mapRow(cutRow({ fieldMeta: [] as never }), ctx())).toEqual({ kind: 'held', reason: 'noLocation' });
  });

  test('summary: null unless the policy is on, the source allows it, the text exists and its confidence is at least 0.8; summary_confident mirrors that', () => {
    const row = (overrides = {}) => cutRow({ summary: 'A short summary.', allowSummary: true, fieldMeta: { ...metaAll(0.9), summary: { source: 'model', confidence: 0.9 } }, ...overrides });
    expect(published(row()).detail).toMatchObject({ summary: null, summary_confident: false, allow_summary: false });
    const on = { fieldPolicy: { summary: true } };
    expect(published(row(), ctx(on)).detail).toMatchObject({ summary: 'A short summary.', summary_confident: true, allow_summary: true });
    expect(published(row({ allowSummary: false }), ctx(on)).detail).toMatchObject({ summary: null, allow_summary: false });
    expect(published(row({ fieldMeta: { ...metaAll(0.9), summary: { confidence: 0.7 } } }), ctx(on)).detail).toMatchObject({ summary: null, summary_confident: false, allow_summary: true });
    expect(published(row({ summary: '   ' }), ctx(on)).detail.summary).toBeNull();
  });

  test('model-written facts are null until a model writes them with a confident field_meta entry', () => {
    const row = cutRow({ languages: ['English'], tools: ['Figma'], visa: 'sponsors', experienceMin: 3, experienceMax: 5, remoteHours: 'CET overlap' });
    expect(published(row).detail).toMatchObject({ languages: null, tools: null, visa: null, experience: null, remote_hours: null });
    const confident = cutRow({ ...row, fieldMeta: { ...metaAll(0.9), languages: { confidence: 0.9 }, tools: { confidence: 0.9 }, visa: { confidence: 0.85 }, experience: { confidence: 0.9 }, remote_hours: { confidence: 0.9 } } });
    expect(published(confident).detail).toMatchObject({ languages: ['English'], tools: ['Figma'], visa: 'Sponsors visas', experience: { min: 3, max: 5 }, remote_hours: 'CET overlap' });
  });
});

describe('taxonomy (4j)', () => {
  test('a role outside the taxonomy, or in another family than its field, is held out and counted', () => {
    const c = ctx();
    expect(mapRow(cutRow({ role: 'nonsense' }), c)).toEqual({ kind: 'held', reason: 'taxonomy' });
    expect(mapRow(cutRow({ roleFamily: 'marketing' }), c)).toEqual({ kind: 'held', reason: 'taxonomy' });
    expect(c.counts.heldOut.get('taxonomy')).toBe(2);
  });

  test('every role of the production taxonomy maps and validates', () => {
    for (const role of TAXONOMY.roles) {
      const { result, detail } = published(cutRow({ role: role.key, roleFamily: role.field }));
      expect(createResultRowSchema().safeParse(result).success).toBe(true);
      expect(createDetailBlobSchema().safeParse(detail).success).toBe(true);
      expect(result.field).toBe(role.field);
    }
  });

  test('the held-out reasons the contract names always appear in the counts, with zero', () => {
    expect(new MapCounts().heldOut.toRecord()).toEqual({ noApplyUrl: 0, noLocation: 0, receiptAhead: 0, schema: 0, taxonomy: 0 });
  });

  test('a posting whose blobs fail the strict schema is held out as `schema`, never thrown and never published', () => {
    const c = ctx();
    expect(mapRow(cutRow({ title: '' }), c)).toEqual({ kind: 'held', reason: 'schema' });
    expect(mapRow(cutRow({ companyName: '' }), c)).toEqual({ kind: 'held', reason: 'schema' });
    expect(c.counts.heldOut.get('schema')).toBe(2);
  });

  test('the mapping is deterministic: the same row and policy give equal blobs', () => {
    expect(published(cutRow({ cityIds: [LONDON, BERLIN] }))).toEqual(published(cutRow({ cityIds: [LONDON, BERLIN] })));
  });
});

// Row LOC2a (J207 O2, contract amendment "Country-only places"): the country-only decision, its projections and its counter.
describe('LOC2a: country-only places', () => {
  test('countries ["PL"] with no city publishes with place_countries ["PL"] in both blobs and no locations', () => {
    const c = ctx();
    const { result, detail } = published(cutRow({ cityIds: null, countries: ['PL'], workMode: null }), c);
    expect(result).toMatchObject({ work_mode: null, locations: [], place_countries: ['PL'], remote_countries: [], remote_from: null });
    expect(detail).toMatchObject({ work_mode: null, locations: [], place_countries: ['PL'] });
    expect(c.counts.countryOnly).toBe(1);
    expect(c.counts.heldOut.get('noLocation')).toBe(0);
    expect(resultRowSchema.safeParse(result).success).toBe(true);
    expect(detailBlobSchema.safeParse(detail).success).toBe(true);
  });

  test('countries ["CA", "US"] (input unsorted and repeated) are sorted ascending and unique', () => {
    const { result, detail } = published(cutRow({ cityIds: null, countries: ['US', 'CA', 'US'], workMode: 'onsite' }));
    expect(result.place_countries).toEqual(['CA', 'US']);
    expect(detail.place_countries).toEqual(['CA', 'US']);
    expect(result.work_mode).toBe('onsite');
  });

  test('no countries and not remote is held as noLocation and not counted as country-only', () => {
    for (const row of [cutRow({ cityIds: null, countries: null }), cutRow({ cityIds: null, countries: [], workMode: 'onsite' }), cutRow({ cityIds: null, countries: ['nope'], workMode: 'hybrid' })]) {
      const c = ctx();
      expect(mapRow(row, c)).toEqual({ kind: 'held', reason: 'noLocation' });
      expect(c.counts.heldOut.get('noLocation')).toBe(1);
      expect(c.counts.countryOnly).toBe(0);
    }
  });

  test('unresolved city ids are not rescued by countries: held as noLocation', () => {
    for (const row of [cutRow({ cityIds: [999_999_999], countries: ['DE'], workMode: 'onsite' }), cutRow({ cityIds: [999_999_999], countries: ['PL'], workMode: null })]) {
      const c = ctx();
      expect(mapRow(row, c)).toEqual({ kind: 'held', reason: 'noLocation' });
      expect(c.counts.heldOut.get('noLocation')).toBe(1);
      expect(c.counts.countryOnly).toBe(0);
    }
  });

  test('with city ids present, city_ids off and countries on, a non-remote row is held as noLocation', () => {
    for (const mode of ['hybrid', 'onsite', null] as const) {
      const c = ctx({ fieldPolicy: { city_ids: false } });
      expect(mapRow(cutRow({ cityIds: [BERLIN], countries: ['DE'], workMode: mode }), c), String(mode)).toEqual({ kind: 'held', reason: 'noLocation' });
      expect(c.counts.heldOut.get('noLocation')).toBe(1);
      expect(c.counts.countryOnly).toBe(0);
    }
  });

  test('a remote row keeps W14: locations [], remote_countries as before, place_countries []', () => {
    const c = ctx();
    const { result, detail } = published(cutRow({ cityIds: null, countries: ['DE'], workMode: 'remote', remoteCountries: ['PT'], fieldMeta: { ...metaAll(0.9), remote_countries: { confidence: 0.9 } } }), c);
    expect(result).toMatchObject({ work_mode: 'remote', locations: [], remote_countries: ['PT'], remote_from: 'Portugal', place_countries: [] });
    expect(detail).toMatchObject({ work_mode: 'remote', locations: [], remote_countries: ['PT'], remote_from: 'Portugal', place_countries: [] });
    expect(c.counts.countryOnly).toBe(0);
    const withCity = published(cutRow({ cityIds: [BERLIN], countries: ['DE'], workMode: 'remote' }));
    expect(withCity.result).toMatchObject({ work_mode: 'remote', locations: [{ city: 'Berlin', country: 'DE', region: 'Europe' }], place_countries: [] });
  });

  test('a row with a city never gets place_countries, even when its countries list is present', () => {
    for (const row of [cutRow({ cityIds: [BERLIN], countries: ['DE'] }), cutRow({ cityIds: [LONDON, BERLIN], countries: ['GB', 'DE'], workMode: 'onsite' })]) {
      const { result, detail } = published(row);
      expect(result.locations.length).toBeGreaterThan(0);
      expect(result.place_countries).toEqual([]);
      expect(detail.place_countries).toEqual([]);
    }
  });

  test('the countries field off by policy or below the confidence floor is held as noLocation', () => {
    const off = ctx({ fieldPolicy: { countries: false } });
    expect(mapRow(cutRow({ cityIds: null, countries: ['PL'], workMode: null }), off)).toEqual({ kind: 'held', reason: 'noLocation' });
    expect(off.counts.dropped.get('policyOff.countries')).toBe(1);
    expect(off.counts.countryOnly).toBe(0);
    const low = ctx();
    const row = cutRow({ cityIds: null, countries: ['PL'], workMode: null, fieldMeta: { ...metaAll(0.9), countries: { confidence: 0.79, source: 'rule', via: 'structured', rules: [] } } });
    expect(mapRow(row, low)).toEqual({ kind: 'held', reason: 'noLocation' });
    expect(low.counts.dropped.get('lowConfidence.countries')).toBe(1);
    expect(low.counts.countryOnly).toBe(0);
    const missing = ctx();
    expect(mapRow(cutRow({ cityIds: null, countries: ['PL'], workMode: null, fieldMeta: { ...metaAll(0.9), countries: undefined } as never }), missing)).toEqual({ kind: 'held', reason: 'noLocation' });
    expect(missing.counts.dropped.get('lowConfidence.countries')).toBe(1);
  });

  test('mapped.countryOnly defaults to 0 and counts each published country-only posting, not city, remote or held rows', () => {
    const c = ctx();
    expect(c.counts.countryOnly).toBe(0);
    published(cutRow({ postingId: '1', cityIds: null, countries: ['PL'], workMode: null }), c);
    published(cutRow({ postingId: '2', cityIds: null, countries: ['CA', 'US'], workMode: 'onsite' }), c);
    expect(c.counts.countryOnly).toBe(2);
    published(cutRow({ postingId: '3' }), c);
    published(cutRow({ postingId: '4', cityIds: null, countries: null, workMode: 'remote' }), c);
    expect(mapRow(cutRow({ postingId: '5', cityIds: null, countries: null }), c)).toEqual({ kind: 'held', reason: 'noLocation' });
    expect(mapRow(cutRow({ postingId: '6', cityIds: null, countries: ['PL'], workMode: null, applyUrl: 'http://x', url: 'mailto:a@b' }), c)).toEqual({ kind: 'held', reason: 'noApplyUrl' });
    expect(c.counts.countryOnly).toBe(2);
  });
});

// Row D14c (J144 O1, C1 amendment `ca`): the full matrix of the location decision. The expectations come from a small oracle written from the decision itself, not from the code.
describe('D14c: the publish decision for a posting with or without a city, over the full matrix', () => {
  type Mode = 'remote' | 'hybrid' | 'onsite' | null;
  const MODES: Mode[] = ['remote', 'hybrid', 'onsite', null];
  const CITIES = { resolved: { cityIds: [BERLIN], countries: ['DE'] }, none: { cityIds: null, countries: null } } as const;
  const COUNTRIES = { none: null, one: ['PT'], several: ['PT', 'FR'] } as const;
  const REGIONS_CASES = { none: null, one: ['europe'], mixed: ['europe', 'north-america'] } as const;
  /** Which fields are switched off by `field_policy`, and which have a stored confidence under 0.8. */
  const POLICIES = { on: {}, workModeOff: { work_mode: false }, remoteFieldsOff: { remote_regions: false, remote_countries: false } } as const;
  const CONFIDENCES = { high: {}, workModeLow: { work_mode: { source: 'rule', confidence: 0.79 } }, remoteFieldsLow: { remote_regions: { source: 'rule', confidence: 0.79 }, remote_countries: { source: 'rule', confidence: 0.79 } } } as const;

  interface Case {
    name: string;
    mode: Mode;
    city: keyof typeof CITIES;
    countries: keyof typeof COUNTRIES;
    regions: keyof typeof REGIONS_CASES;
    policy: keyof typeof POLICIES;
    confidence: keyof typeof CONFIDENCES;
  }
  const cases: Case[] = [];
  for (const mode of MODES)
    for (const city of Object.keys(CITIES) as (keyof typeof CITIES)[])
      for (const countries of Object.keys(COUNTRIES) as (keyof typeof COUNTRIES)[])
        for (const regions of Object.keys(REGIONS_CASES) as (keyof typeof REGIONS_CASES)[])
          for (const policy of Object.keys(POLICIES) as (keyof typeof POLICIES)[])
            for (const confidence of Object.keys(CONFIDENCES) as (keyof typeof CONFIDENCES)[])
              cases.push({ name: `${mode}/${city}/countries:${countries}/regions:${regions}/${policy}/${confidence}`, mode, city, countries, regions, policy, confidence });

  const oracle = (c: Case) => {
    const hasCity = c.city === 'resolved';
    const modeShown = c.mode !== null && c.policy !== 'workModeOff' && c.confidence !== 'workModeLow';
    const remoteShown = modeShown && c.mode === 'remote';
    const remoteFieldsOk = c.policy !== 'remoteFieldsOff' && c.confidence !== 'remoteFieldsLow';
    const countryList = COUNTRIES[c.countries] === null ? [] : [...COUNTRIES[c.countries]!].sort();
    const regionList = REGIONS_CASES[c.regions] === null ? [] : [...REGIONS_CASES[c.regions]!];
    // the two remote fields are shown together or not at all, only for a published remote mode (an absent field needs no flag)
    const hasAny = countryList.length > 0 || regionList.length > 0;
    const shown = remoteShown && remoteFieldsOk;
    const bothOk = shown || (remoteShown && !hasAny);
    let remoteFrom: string | null = null;
    if (shown && regionList.length === 1 && countryList.length === 0) remoteFrom = 'Europe';
    if (shown && regionList.length === 0 && countryList.length === 1) remoteFrom = 'Portugal';
    return {
      published: hasCity || remoteShown,
      work_mode: modeShown ? c.mode : null,
      locations: hasCity ? [{ city: 'Berlin', country: 'DE', region: 'Europe' }] : [],
      remote_countries: shown ? countryList : [],
      remote_from: remoteFrom,
      bothOk,
    };
  };

  const rowOf = (c: Case) =>
    cutRow({
      ...CITIES[c.city],
      workMode: c.mode,
      remoteCountries: COUNTRIES[c.countries] === null ? null : [...COUNTRIES[c.countries]!],
      remoteRegions: REGIONS_CASES[c.regions] === null ? null : [...REGIONS_CASES[c.regions]!],
      fieldMeta: { ...metaAll(0.9), ...CONFIDENCES[c.confidence] },
    });

  test(`the matrix has every combination (${cases.length} cases)`, () => {
    expect(cases).toHaveLength(4 * 2 * 3 * 3 * 3 * 3);
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
  });

  test.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const expected = oracle(c);
    const counts = new MapCounts();
    const mapped = mapRow(rowOf(c), { policy: { ...POLICY, fieldPolicy: POLICIES[c.policy] }, places: PLACES, counts });
    if (!expected.published) {
      expect(mapped).toEqual({ kind: 'held', reason: 'noLocation' });
      expect(counts.heldOut.get('noLocation')).toBe(1);
      return;
    }
    if (mapped.kind !== 'published') throw new Error(`held: ${mapped.reason}`);
    expect(counts.heldOut.get('noLocation')).toBe(0);
    const { result, detail } = mapped;
    expect(result.work_mode).toBe(expected.work_mode);
    expect(result.locations).toEqual(expected.locations);
    expect(result.remote_countries).toEqual(expected.remote_countries);
    expect(result.remote_from).toBe(expected.remote_from);
    expect(detail).toMatchObject({ work_mode: expected.work_mode, remote_from: expected.remote_from, remote_countries: expected.remote_countries, apply_url: 'https://boards.example.com/acme/jobs/1/apply' });
    expect(detail.locations.map(({ city, country, region }) => ({ city, country, region }))).toEqual(expected.locations);
    expect(detail.locations.every((location) => /^1:[0-9a-f]{12}$/.test(location.loc_key))).toBe(true);
    if (expected.locations.length === 0) expect(detail.locations).toEqual([]); // no location, no loc_key
    // the real schemas of lib/data accept both blobs, and no location only ever goes with a published remote mode
    expect(createResultRowSchema().safeParse(result).success).toBe(true);
    expect(createDetailBlobSchema().safeParse(detail).success).toBe(true);
    if (result.locations.length === 0) expect(result.work_mode).toBe('remote');
    // a remote country list or a remote-from is never shown for a work mode that is not a published remote
    if (result.work_mode !== 'remote') expect([result.remote_from, result.remote_countries]).toEqual([null, []]);
  });

  test('the schema itself refuses what the mapping must never produce: no location with a work mode that is not remote', () => {
    const { result, detail } = published(cutRow({ workMode: 'remote', cityIds: null, countries: null }));
    for (const mode of ['hybrid', 'onsite', null] as const) {
      expect(createResultRowSchema().safeParse({ ...result, work_mode: mode }).success, String(mode)).toBe(false);
      expect(createDetailBlobSchema().safeParse({ ...detail, work_mode: mode }).success, String(mode)).toBe(false);
    }
  });

  test('a remote posting with no city keeps "Not stated": no region is invented from the company or the host', () => {
    const { result } = published(cutRow({ cityIds: null, countries: null, workMode: 'remote', remoteRegions: null, remoteCountries: null }));
    expect(result).toMatchObject({ remote_from: null, remote_countries: [], locations: [] });
  });

  test('the early read of the work mode only decides: a held-out posting counts nothing of it, a published one counts it once', () => {
    const held = ctx({ fieldPolicy: { work_mode: false } });
    expect(mapRow(cutRow({ cityIds: null, countries: null, workMode: 'remote' }), held)).toEqual({ kind: 'held', reason: 'noLocation' });
    expect(held.counts.dropped.toRecord()).toEqual({});
    const unknown = ctx();
    expect(mapRow(cutRow({ cityIds: null, countries: null, workMode: 'sabbatical' }), unknown)).toEqual({ kind: 'held', reason: 'noLocation' });
    expect(unknown.counts.unknown.toRecord()).toEqual({});
    const off = ctx({ fieldPolicy: { work_mode: false } });
    published(cutRow(), off);
    expect(off.counts.dropped.get('policyOff.work_mode')).toBe(1);
  });
});
