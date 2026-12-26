// Row D28c: the mapping of a Breezy HR posting to a RawPosting (decision 6). Tables of cases in data; no request, no clock (the observation instant is an argument).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { cleanTitle, normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema } from '../../core/rawPosting.ts';
import { validatePostings } from '../../core/validate.ts';
import { classifyEmployment } from '../../fields/employment.ts';
import { classifyFields } from '../../fields/classify.ts';
import { buildPlaceIndex } from '../../fields/places/index.ts';
import { parseCitiesTsv } from '../../fields/places/parse.ts';
import { MapCounts, mapRow, sourceLabel } from '../../snapshot/mapping.ts';
import { PLACES, POLICY, cutRow } from '../../snapshot/testing/rows.ts';
import { parseFeed, type BreezyLocation, type BreezyPosting } from './parse.ts';
import { BREEZY_SOURCE, countryOf, locationTexts, placeText, postedAtOf, REGION_WORDS, toRawPosting, workplaceOf } from './posting.ts';
import { HOST, locationOf, postingOf, STREET_CANARY } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
function read(text: string, host: string = HOST): readonly BreezyPosting[] {
  const parsed = parseFeed(text, host);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value.postings;
}
const feedOf = (postings: readonly unknown[]): string => JSON.stringify(postings);
/** The observation instant of the mapping tests: the capture day, after every real published_date (the latest is 2026-12-23). */
const OBSERVED = new Date('2026-12-26T10:00:00.000Z');
const map = (spec: Parameters<typeof postingOf>[1] = {}, observedAt: Date = OBSERVED) => toRawPosting(read(feedOf([postingOf(1, spec)]))[0] as BreezyPosting, observedAt);
const real = read(fixture('real-list.json'), 'mapon.breezy.hr');

describe('the 17 real postings: what the pipeline gets, field by field', () => {
  const base = {
    source: 'breezy',
    locationsRaw: [],
    employmentTypeRaw: 'Full-Time',
    salaryRaw: null,
    salary: null,
    departmentRaw: null,
    teamRaw: null,
    descriptionText: '',
    requisitionId: null,
    listed: true,
  };
  const EXPECTED: readonly { readonly index: number; readonly externalId: string; readonly url: string; readonly titleRaw: string; readonly locationRaw: string | null; readonly workplaceRaw: string | null; readonly posted: string; readonly revision: string }[] = [
    {
      index: 0,
      externalId: '11ae0295dd26',
      url: 'https://mapon.breezy.hr/p/11ae0295dd26-autoelektrikis-e',
      titleRaw: 'Autoelektriķis/-e',
      locationRaw: 'Saurieši, Latvia',
      workplaceRaw: null,
      posted: '2026-11-09T14:55:54.303Z',
      revision: 'br1:5k:033c4a8325da59ad',
    },
    {
      index: 6,
      externalId: '5094cdefc51a',
      url: 'https://mapon.breezy.hr/p/5094cdefc51a-client-support-specialist-english-speaking-klientu-atbalsta-specialists-e',
      titleRaw: 'Client Support Specialist - English speaking | Klientu atbalsta speciālists/-e',
      locationRaw: 'Rīga, Latvia',
      workplaceRaw: 'remote',
      posted: '2026-12-08T15:57:09.709Z',
      revision: 'br1:8o:4153781702ae8f04',
    },
    {
      index: 9,
      externalId: '54826e17daea',
      url: 'https://mapon.breezy.hr/p/54826e17daea-head-of-sales-development-new-markets-remote-eu',
      titleRaw: 'Head of Sales Development & New Markets | remote (EU)',
      locationRaw: null,
      workplaceRaw: 'remote',
      posted: '2026-12-22T11:50:33.623Z',
      revision: 'br1:78:eb5d2f9701d885ae',
    },
    {
      index: 4,
      externalId: '05dec8ab1097',
      url: 'https://mapon.breezy.hr/p/05dec8ab1097-b2b-sales-executive-galway-ireland',
      titleRaw: 'B2B Sales Executive | Galway, Ireland',
      locationRaw: 'Galway, Ireland',
      workplaceRaw: null,
      posted: '2026-12-22T11:48:02.830Z',
      revision: 'br1:6k:142add5d5b93a19a',
    },
  ];
  test.each(EXPECTED.map((expected) => [expected.titleRaw, expected] as const))('%s: the whole RawPosting', (_title, expected) => {
    const raw = toRawPosting(real[expected.index] as BreezyPosting, OBSERVED);
    expect(raw).toEqual({
      ...base,
      externalId: expected.externalId,
      url: expected.url,
      applyUrl: expected.url,
      titleRaw: expected.titleRaw,
      titleClean: cleanTitle(expected.titleRaw, expected.locationRaw === null ? [] : [expected.locationRaw]),
      locationRaw: expected.locationRaw,
      workplaceRaw: expected.workplaceRaw,
      postedAt: { value: new Date(expected.posted), precision: 'exact' },
      revision: expected.revision,
    });
    expect(raw.source).toBe(BREEZY_SOURCE);
    expect(raw.descriptionText).toBe('');
    expect(() => rawPostingSchema.parse(raw)).not.toThrow();
  });

  test('all 17: externalId, url = applyUrl, titleRaw verbatim, descriptionText empty, salary and salaryRaw null, employment label Full-Time, department null, team and requisition null', () => {
    const raws = real.map((posting) => toRawPosting(posting, OBSERVED));
    expect(raws).toHaveLength(17);
    expect(raws.map((posting) => posting.externalId)).toEqual(real.map((posting) => posting.id));
    for (const [index, posting] of raws.entries()) {
      expect(posting.source).toBe('breezy');
      expect(posting.url).toBe(real[index]?.url);
      expect(posting.applyUrl).toBe(real[index]?.url);
      expect(posting.titleRaw).toBe(real[index]?.name);
      expect(posting.descriptionText).toBe('');
      expect(posting.salary).toBeNull();
      expect(posting.salaryRaw).toBeNull();
      expect(posting.employmentTypeRaw).toBe('Full-Time');
      expect(posting.departmentRaw).toBeNull();
      expect(posting.teamRaw).toBeNull();
      expect(posting.requisitionId).toBeNull();
      expect(posting.locationsRaw).toEqual([]);
      expect(posting.listed).toBe(true);
      expect(posting.revision).toMatch(/^br1:[0-9a-z]+:[0-9a-f]{16}$/);
    }
  });

  test('salary is ALWAYS null even when the feed gives salary text, and the text is nowhere in the output (never parsed or stored)', () => {
    const raws = real.map((posting) => toRawPosting(posting, OBSERVED));
    const serialized = JSON.stringify(raws);
    for (const salary of ['€2,400+ / month', 'kr27,000+ / month', 'kr40,000 / month', '€3,500 / month', '€4,500 – €6,000 / month', 'kr250 / hour']) {
      expect(serialized, salary).not.toContain(salary);
    }
    expect(serialized).not.toContain('€');
    const withText = map({ salary: '€3,500 / month' });
    expect(withText.salary).toBeNull();
    expect(withText.salaryRaw).toBeNull();
    expect(JSON.stringify(withText)).not.toContain('€3,500');
  });

  test('the three Worldwide postings: locationRaw null, locationsRaw [], workplaceRaw remote; the region word is never stored as a country', () => {
    for (const id of ['54826e17daea', 'ab9ce803e441', 'c5a6f9ff352f']) {
      const index = real.findIndex((posting) => posting.id === id);
      const raw = toRawPosting(real[index] as BreezyPosting, OBSERVED);
      expect(raw.locationRaw, id).toBeNull();
      expect(raw.locationsRaw, id).toEqual([]);
      expect(raw.workplaceRaw, id).toBe('remote');
      expect(JSON.stringify(raw), id).not.toContain('Worldwide');
      const normalized = normalizePosting(raw);
      expect(normalized.locationRaw, id).toBeNull();
      expect(normalized.locationsRaw, id).toEqual([]);
    }
  });

  test('Rīga (a city with is_remote true) keeps its city and country and reads remote; every city-with-remote posting does the same', () => {
    const riga = toRawPosting(real[6] as BreezyPosting, OBSERVED);
    expect(riga).toMatchObject({ locationRaw: 'Rīga, Latvia', locationsRaw: [], workplaceRaw: 'remote' });
    expect(JSON.stringify(riga)).not.toContain('Rīga, Latvia, Latvia');
    for (const index of [6, 7, 8, 11, 14]) {
      const raw = toRawPosting(real[index] as BreezyPosting, OBSERVED);
      expect(raw.locationRaw, real[index]?.id).not.toBeNull();
      expect(raw.locationRaw, real[index]?.id).not.toContain('Worldwide');
      expect(raw.workplaceRaw, real[index]?.id).toBe('remote');
    }
  });

  test('streetAddress and postal data never reach any output (the real custom strings and components, and a synthetic canary)', () => {
    const raws = real.map((posting) => toRawPosting(posting, OBSERVED));
    const serialized = JSON.stringify([real, raws, raws.map(normalizePosting)]);
    for (const word of ['streetAddress', 'Example Street', 'Example Street', 'Example Street', 'Street', 'Street', 'Street', 'Carrer d\'Street', 'isOtherSelected', 'components']) {
      expect(serialized, word).not.toContain(word);
    }
    const generated = map({ location: locationOf(1, { streetAddress: { custom: STREET_CANARY } }) });
    expect(JSON.stringify([generated, normalizePosting(generated)])).not.toContain(STREET_CANARY);
    expect(JSON.stringify(generated)).not.toContain('streetAddress');
  });

  test('cleanTitle over the real titles (REPORTED, not fixed): the shared cleaner strips a trailing location after "|" when it matches the posting own place; the rest is unchanged', () => {
    const changed = real
      .map((posting) => ({ raw: posting.name, clean: toRawPosting(posting, OBSERVED).titleClean }))
      .filter((entry) => entry.raw !== entry.clean);
    expect(changed.map((entry) => entry.clean)).toEqual([
      'B2B Sales Development Representative',
      'B2B Sales Development Representative',
      'B2B Sales Executive',
      'B2B Sales Executive',
      'B2B Sales Executive',
      'Holistic Account Manager',
      'Holistic Account Manager',
      'Operations Specialist',
    ]);
    expect(real.map((posting) => posting.name).filter((name) => !name.includes(' | ')).length).toBeGreaterThan(0);
  });
});

describe('location rules: city + country, one when only one is known, Worldwide never a country, street/postal never read', () => {
  const place = (city: string | null, country: string | null) => placeText({ id: null, city, country, primary: true, isRemote: null });
  test.each([
    ['a city and a country', 'Saurieši', 'Latvia', 'Saurieši, Latvia'],
    ['Rīga and Latvia', 'Rīga', 'Latvia', 'Rīga, Latvia'],
    ['a city alone', 'Rīga', null, 'Rīga'],
    ['a country alone', null, 'Latvia', 'Latvia'],
    ['Worldwide and no city: no place at all (a region word, never a country)', null, 'Worldwide', null],
    ['worldwide in another case', null, 'WORLDWIDE', null],
    ['Global and Anywhere (the other whole-world words)', null, 'Global', null],
    ['Anywhere and no city', null, 'Anywhere', null],
    ['a city with the country Worldwide: the city alone', 'Rīga', 'Worldwide', 'Rīga'],
    ['an empty country', 'Rīga', '  ', 'Rīga'],
    ['nothing at all', null, null, null],
    ['country equals city (said once)', 'Singapore', 'Singapore', 'Singapore'],
    ['white space around the parts', ' Rīga ', ' Latvia ', 'Rīga, Latvia'],
  ] as const)('%s', (_name, city, country, expected) => {
    expect(place(city, country)).toBe(expected);
  });

  test('countryOf: blank, Worldwide, Global, Globally and Anywhere are null; a real country is kept trimmed; case-insensitive for the region words', () => {
    const loc = (country: string | null): BreezyLocation => ({ id: null, city: null, country, primary: true, isRemote: false });
    for (const word of ['Worldwide', 'worldwide', ' WORLDWIDE ', 'Global', 'globally', 'Anywhere', '', '   ']) expect(countryOf(loc(word)), word).toBeNull();
    expect(countryOf(loc(' Latvia '))).toBe('Latvia');
    expect(REGION_WORDS).toEqual(['worldwide', 'global', 'globally', 'anywhere']);
  });

  test('locationTexts: distinct non-null place texts in order (repeats dropped, blanks dropped)', () => {
    const locations: BreezyLocation[] = [
      { id: '1', city: 'Rīga', country: 'Latvia', primary: true, isRemote: false },
      { id: '2', city: 'Rīga', country: 'Latvia', primary: false, isRemote: true },
      { id: '3', city: null, country: 'Worldwide', primary: false, isRemote: true },
      { id: '4', city: null, country: 'Estonia', primary: false, isRemote: false },
    ];
    expect(locationTexts(locations)).toEqual(['Rīga, Latvia', 'Estonia']);
  });

  test('the country fixtures: Worldwide, empty and missing', () => {
    const worldwide = read(fixture('synthetic-country-worldwide.json'))[0] as BreezyPosting;
    expect(toRawPosting(worldwide, OBSERVED)).toMatchObject({ locationRaw: null, locationsRaw: [], workplaceRaw: 'remote' });
    const empty = read(fixture('synthetic-country-empty.json'))[0] as BreezyPosting;
    expect(toRawPosting(empty, OBSERVED)).toMatchObject({ locationRaw: 'Rīga', locationsRaw: [], workplaceRaw: null });
    const missing = read(fixture('synthetic-country-missing.json'))[0] as BreezyPosting;
    expect(toRawPosting(missing, OBSERVED)).toMatchObject({ locationRaw: 'Rīga', locationsRaw: [], workplaceRaw: null });
  });

  test('locations empty falls back to the location object; two locations give locationRaw = the first and locationsRaw = both in order', () => {
    const fallback = read(fixture('synthetic-locations-empty.json'))[0] as BreezyPosting;
    expect(toRawPosting(fallback, OBSERVED)).toMatchObject({ locationRaw: 'Saurieši, Latvia', locationsRaw: [], workplaceRaw: null });
    const two = read(fixture('synthetic-locations-two.json'))[0] as BreezyPosting;
    expect(toRawPosting(two, OBSERVED)).toMatchObject({
      locationRaw: 'Saurieši, Latvia',
      locationsRaw: ['Saurieši, Latvia', 'Tallinn, Estonia'],
      workplaceRaw: null,
    });
  });

  test('the primary location decides workplaceRaw: is_remote true on a secondary location is not enough; no primary is null', () => {
    const loc = (primary: boolean, isRemote: unknown): BreezyLocation => ({ id: null, city: 'Rīga', country: 'Latvia', primary, isRemote: isRemote as boolean | null });
    expect(workplaceOf([loc(true, true), loc(false, false)])).toBe('remote');
    expect(workplaceOf([loc(true, false), loc(false, true)])).toBeNull();
    expect(workplaceOf([loc(false, true)])).toBeNull();
    expect(workplaceOf([])).toBeNull();
  });
});

describe('workplaceRaw: remote ONLY when is_remote is the boolean true on the primary location (decision 6)', () => {
  const withRemote = (value: unknown) => {
    const location = locationOf(1, { is_remote: value });
    return map({ location, locations: [location] });
  };
  test('true, false, null and a string', () => {
    expect(withRemote(true).workplaceRaw).toBe('remote');
    expect(withRemote(false).workplaceRaw).toBeNull();
    expect(withRemote(null).workplaceRaw).toBeNull();
    expect(withRemote('true').workplaceRaw).toBeNull();
    expect(withRemote(1).workplaceRaw).toBeNull();
    expect(read(fixture('synthetic-is-remote-true.json'))[0] && toRawPosting(read(fixture('synthetic-is-remote-true.json'))[0] as BreezyPosting, OBSERVED).workplaceRaw).toBe('remote');
    expect(toRawPosting(read(fixture('synthetic-is-remote-false.json'))[0] as BreezyPosting, OBSERVED).workplaceRaw).toBeNull();
    expect(toRawPosting(read(fixture('synthetic-is-remote-null.json'))[0] as BreezyPosting, OBSERVED).workplaceRaw).toBeNull();
    expect(toRawPosting(read(fixture('synthetic-is-remote-string.json'))[0] as BreezyPosting, OBSERVED).workplaceRaw).toBeNull();
  });

  test('never derived from the title text "remote (EU)" when the field says false', () => {
    const location = locationOf(1, { is_remote: false });
    const posting = map({ name: 'Role | remote (EU)', location, locations: [location] });
    expect(posting.titleRaw).toBe('Role | remote (EU)');
    expect(posting.workplaceRaw).toBeNull();
  });
});

describe('employmentTypeRaw: type.name when a non-blank string, else null', () => {
  test('the real fullTime / Full-Time: the vendor label Full-Time is mapped (not the id), and the D10b table reads it as full_time', () => {
    const posting = read(fixture('real-list.json'), 'mapon.breezy.hr')[0] as BreezyPosting;
    expect(posting.typeId).toBe('fullTime');
    expect(posting.typeName).toBe('Full-Time');
    expect(toRawPosting(posting, OBSERVED).employmentTypeRaw).toBe('Full-Time');
    expect(classifyEmployment('Full-Time', 'Role').fact).toMatchObject({ value: 'full_time', source: 'structured' });
    // The id alone is never mapped: a posting whose type.name is blank reads no employment type, even with type.id fullTime.
    expect(toRawPosting(read(fixture('synthetic-blank-type.json'))[0] as BreezyPosting, OBSERVED).employmentTypeRaw).toBeNull();
    expect(map({ type: null }).employmentTypeRaw).toBeNull();
    expect(map({ type: { id: 'fullTime' } }).employmentTypeRaw).toBeNull();
    expect(map({ type: { id: 'fullTime', name: ' Contract ' } }).employmentTypeRaw).toBe(' Contract ');
  });

  test('a label the table does not know is no signal, never a guess', () => {
    expect(classifyEmployment('Fixed Term Whatever', 'Role').fact).toBeNull();
  });
});

describe('departmentRaw, teamRaw, requisitionId and the constant fields', () => {
  test('department is the feed string (blank or null is null); team and requisition are null', () => {
    expect(map({ department: 'Operations' }).departmentRaw).toBe('Operations');
    expect(map({ department: '   ' }).departmentRaw).toBeNull();
    expect(map({ department: null }).departmentRaw).toBeNull();
    expect(toRawPosting(read(fixture('synthetic-department-filled.json'))[0] as BreezyPosting, OBSERVED)).toMatchObject({ departmentRaw: 'Operations', teamRaw: null, requisitionId: null });
    expect(map()).toMatchObject({ teamRaw: null, requisitionId: null, salary: null, salaryRaw: null, locationsRaw: [], listed: true });
  });

  test('the revision is the stamp of the list item, never null', () => {
    const posting = read(feedOf([postingOf(1)]))[0] as BreezyPosting;
    expect(toRawPosting(posting, OBSERVED).revision).toBe(posting.revision);
    expect(posting.revision).toMatch(/^br1:/);
  });
});

describe('postedAt: published_date as an exact instant only when real and not later than the observation day plus one day', () => {
  test.each([
    { file: 'synthetic-published-date-future.json', expected: null },
    { file: 'synthetic-published-date-blank.json', expected: null },
    { file: 'synthetic-published-date-malformed.json', expected: null },
    { file: 'synthetic-published-date-relative.json', expected: null },
  ])('$file: $expected', ({ file, expected }) => {
    const posting = read(fixture(file))[0] as BreezyPosting;
    expect(toRawPosting(posting, OBSERVED).postedAt).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: new Date(expected), precision: 'exact' });
  });

  test.each([
    { text: '2026-12-26T10:00:00.000Z', observed: '2026-12-26T10:00:00.000Z', expected: '2026-12-26T10:00:00.000Z' },
    { text: '2026-12-26T23:59:59.999Z', observed: '2026-12-26T10:00:00.000Z', expected: '2026-12-26T23:59:59.999Z' },
    { text: '2026-12-27T00:00:00.000Z', observed: '2026-12-26T10:00:00.000Z', expected: '2026-12-27T00:00:00.000Z' },
    { text: '2026-12-28T00:00:00.000Z', observed: '2026-12-26T10:00:00.000Z', expected: null },
    { text: '2026-12-26T10:00:00+02:00', observed: '2026-12-26T10:00:00.000Z', expected: '2026-12-26T08:00:00.000Z' },
    { text: '2026-12-26T10:00:00.123456Z', observed: '2026-12-26T10:00:00.000Z', expected: '2026-12-26T10:00:00.123Z' },
    { text: '2024-02-29T00:00:00Z', observed: '2026-12-26T10:00:00.000Z', expected: '2024-02-29T00:00:00.000Z' },
    { text: '2026-02-29T00:00:00Z', observed: '2026-12-26T10:00:00.000Z', expected: null },
    { text: '1969-12-31T23:59:59Z', observed: '2026-12-26T10:00:00.000Z', expected: null },
    { text: '2026-12-26', observed: '2026-12-26T10:00:00.000Z', expected: null },
    { text: '2026-12-26T10:00:00', observed: '2026-12-26T10:00:00.000Z', expected: null },
    { text: '2026-12-26 10:00:00Z', observed: '2026-12-26T10:00:00.000Z', expected: null },
    { text: '', observed: '2026-12-26T10:00:00.000Z', expected: null },
  ])('$text read at $observed is $expected', ({ text, observed, expected }) => {
    expect(postedAtOf(text, new Date(observed))).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: new Date(expected), precision: 'exact' });
  });

  test('no text is no date, and an observation instant that is not a real instant trusts nothing', () => {
    expect(postedAtOf(null, OBSERVED)).toEqual({ value: null, precision: 'unknown' });
    expect(postedAtOf('2026-12-20T00:00:00Z', new Date(Number.NaN))).toEqual({ value: null, precision: 'unknown' });
  });
});

describe('descriptionText: always empty, and how the validator, normalizePosting and the snapshot treat an empty description', () => {
  test('the feed has no description; descriptionText is "" and never invented from the title, department or any other field', () => {
    const posting = map({ name: 'Senior Product Designer', department: 'Operations', salary: '€3,000 / month' });
    expect(posting.descriptionText).toBe('');
    expect(JSON.stringify(posting)).not.toContain('Senior Product Designer.</');
  });

  test('validatePostings accepts the empty description; normalizePosting gives descExcerpt null and descHash null (the core "no description" state); the revision is kept', () => {
    const raw = toRawPosting(real[0] as BreezyPosting, OBSERVED);
    expect(raw.descriptionText).toBe('');
    const validated = validatePostings([raw], { source: 'breezy' }, []);
    expect(validated.ok).toBe(true);
    const normalized = normalizePosting(raw);
    expect(normalized.descExcerpt).toBeNull();
    expect(normalized.descHash).toBeNull();
    expect(normalized.atsRevision).toBe(raw.revision);
    expect(normalized.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(normalized.url).toBe(raw.url);
  });

  test('the snapshot never reads description: its cut row has no description field, the rules classifier ignores it, and an empty-description posting maps and publishes with summary null', () => {
    const row = cutRow({ source: 'breezy', title: 'Senior Product Designer', summary: null });
    expect(Object.keys(row).filter((key) => /desc/i.test(key))).toEqual([]);
    const counts = new MapCounts();
    const mapped = mapRow(row, { policy: POLICY, places: PLACES, counts });
    expect(mapped.kind).toBe('published');
    if (mapped.kind !== 'published') return;
    expect(mapped.result.source).toBe('Breezy');
    expect(mapped.detail.summary).toBeNull();
    expect(mapped.detail.allow_summary).toBe(false);
    expect(sourceLabel('breezy')).toBe('Breezy');
  });
});

describe('what the shared field rules make of the real postings (REPORTED, not fixed: the corpus is 17 postings of one tenant, none in scope)', () => {
  const places = buildPlaceIndex(parseCitiesTsv(readFileSync(new URL('../../fields/places/cities.tsv', import.meta.url), 'utf8')));
  const fieldsOf = (posting: BreezyPosting) => {
    const raw = toRawPosting(posting, OBSERVED);
    return classifyFields({ titleRaw: raw.titleRaw, locationRaw: raw.locationRaw, locationsRaw: raw.locationsRaw, workplaceRaw: raw.workplaceRaw, employmentTypeRaw: raw.employmentTypeRaw, salary: raw.salary }, places);
  };

  test('the three Worldwide postings: remote from the structured field, no country and no city (the region word is not a country)', () => {
    for (const id of ['54826e17daea', 'ab9ce803e441', 'c5a6f9ff352f']) {
      const fields = fieldsOf(real.find((posting) => posting.id === id) as BreezyPosting);
      expect(fields.workMode, id).toEqual({ value: 'remote', confidence: 0.95, source: 'structured' });
      expect(fields.countries, id).toEqual([]);
      expect(fields.cityIds, id).toEqual([]);
    }
  });

  test('Rīga (remote with a city): remote from the structured field, country LV and the city resolved', () => {
    const fields = fieldsOf(real[6] as BreezyPosting);
    expect(fields.workMode).toEqual({ value: 'remote', confidence: 0.95, source: 'structured' });
    expect(fields.countries).toEqual(['LV']);
    expect(fields.locations[0]).toMatchObject({ city: 'Rīga', countryCode: 'LV' });
    expect(fields.locations[0]?.cityId).not.toBeNull();
  });

  test('all 17 are full time from the structured label', () => {
    for (const posting of real) expect(fieldsOf(posting).employmentType).toMatchObject({ value: 'full_time', source: 'structured' });
  });
});
