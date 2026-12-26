// Row D26b: the mapping of a Teamtailor item to a RawPosting (decision 5). Tables of cases in data; no request, no clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { readFileSync as readText } from 'node:fs';
import { classifyFields } from '../../fields/classify.ts';
import { buildPlaceIndex } from '../../fields/places/index.ts';
import { parseCitiesTsv } from '../../fields/places/parse.ts';
import { workModeDetail } from '../../fields/workMode.ts';
import { cleanTitle } from '../../core/normalize.ts';
import { rawPostingSchema } from '../../core/rawPosting.ts';
import { parsePage, type TeamtailorItem, type TeamtailorLocation } from './parse.ts';
import { locationText, locationTexts, TEAMTAILOR_SOURCE, toRawPosting, WORKPLACE_WORDS, workplaceOf } from './posting.ts';
import { HOST, itemXml, pageOfItems } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function items(text: string): readonly TeamtailorItem[] {
  const parsed = parsePage(text, HOST);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value.items;
}
/** The observation instant of the mapping tests: after every `pubDate` of the real capture (the latest is 2026-12-22). */
const OBSERVED = new Date('2026-12-26T10:00:00.000Z');
const real = items(fixture('real-feed.xml'));
const map = (spec = {}) => toRawPosting(items(pageOfItems([itemXml(1, spec)]))[0], OBSERVED);

const SIX = ['Amsterdam, Netherlands', 'Barcelona, Spain', 'Berlin, Germany', 'Bonn, Germany', 'London, United Kingdom', 'Oslo, Norway'];
const SIX_HYBRID = ['Amsterdam, Netherlands', 'Barcelona, Spain', 'Oslo, Norway', 'London, United Kingdom', 'Berlin, Germany', 'Bonn, Germany'];

describe('the 7 real items, the whole RawPosting each (what the pipeline gets, field by field)', () => {
  const base = { source: 'teamtailor', employmentTypeRaw: null, salaryRaw: null, salary: null, teamRaw: null, requisitionId: null, listed: true, revision: null };
  const EXPECTED = [
    { externalId: '82546f09-6291-4192-bf2d-56ee67f982c6', url: 'https://bakkenbaeck.teamtailor.com/jobs/8933753-ai-product-manager', titleRaw: 'AI Product Manager', locationRaw: SIX[0], locationsRaw: SIX, workplaceRaw: null, departmentRaw: 'Product Management', posted: '2026-12-22T10:16:33.000Z' },
    { externalId: '798727e6-9e59-4da5-a7d3-bde582595e20', url: 'https://bakkenbaeck.teamtailor.com/jobs/7818607-freelance-senior-digital-designer', titleRaw: 'Freelance — Senior Digital Designer', locationRaw: null, locationsRaw: [], workplaceRaw: 'remote', departmentRaw: 'Brand', posted: '2026-05-29T07:58:48.000Z' },
    { externalId: '0b80340a-1cce-43ba-8124-fcea40d95431', url: 'https://bakkenbaeck.teamtailor.com/jobs/7088886-freelance-product-designers', titleRaw: 'Freelance  — Product Designers', locationRaw: null, locationsRaw: [], workplaceRaw: 'remote', departmentRaw: 'Product', posted: '2026-01-21T12:26:55.000Z' },
    { externalId: '663e11e4-e66c-4302-b706-c5d503853aa0', url: 'https://bakkenbaeck.teamtailor.com/jobs/7088126-freelance-strategists-and-copywriters', titleRaw: 'Freelance — Strategists and Copywriters', locationRaw: null, locationsRaw: [], workplaceRaw: 'remote', departmentRaw: 'Brand', posted: '2026-01-21T10:54:18.000Z' },
    { externalId: '95244296-dd17-4589-85e8-1959fda359a8', url: 'https://bakkenbaeck.teamtailor.com/jobs/7080319-freelance-product-managers', titleRaw: 'Freelance — Product Managers', locationRaw: null, locationsRaw: [], workplaceRaw: 'remote', departmentRaw: 'Product', posted: '2026-01-20T09:25:55.000Z' },
    { externalId: '1439142b-09df-46b8-a1f2-3e17005508bf', url: 'https://bakkenbaeck.teamtailor.com/jobs/6694484-lead-product-designer', titleRaw: 'Lead Product Designer', locationRaw: SIX_HYBRID[0], locationsRaw: SIX_HYBRID, workplaceRaw: 'hybrid', departmentRaw: 'Product', posted: '2025-10-31T12:32:36.000Z' },
    { externalId: '4807a9aa-0bdf-4140-9b79-be65eb5ea33e', url: 'https://bakkenbaeck.teamtailor.com/jobs/6395676-senior-brand-designer', titleRaw: 'Senior Brand Designer', locationRaw: SIX_HYBRID[0], locationsRaw: SIX_HYBRID, workplaceRaw: 'hybrid', departmentRaw: 'Brand', posted: '2025-09-03T12:38:35.000Z' },
  ];

  test.each(EXPECTED.map((expected, index) => [expected.titleRaw, expected, index] as const))('%s', (_title, expected, index) => {
    const { posted, ...fields } = expected;
    const posting = toRawPosting(real[index], OBSERVED);
    expect(posting).toEqual({
      ...base,
      ...fields,
      applyUrl: expected.url,
      titleClean: cleanTitle(expected.titleRaw, [expected.locationRaw, ...expected.locationsRaw]),
      descriptionText: real[index].descriptionText,
      postedAt: { value: new Date(posted), precision: 'exact' },
    });
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
    expect(posting.source).toBe(TEAMTAILOR_SOURCE);
  });

  test('the guid is the identity, NOT the number in the link: the two are different values and the link\'s number is never read', () => {
    for (const posting of real.map((item) => toRawPosting(item, OBSERVED))) {
      expect(posting.externalId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(posting.url).toMatch(/\/jobs\/\d+-/);
      expect(posting.externalId).not.toContain(/\d{7}/.exec(posting.url)?.[0] as string);
    }
  });

  test('url and applyUrl are the same link (the feed has one URL per job; the apply form is on that page)', () => {
    for (const posting of real.map((item) => toRawPosting(item, OBSERVED))) expect(posting.applyUrl).toBe(posting.url);
  });

  test('the posted date is exact (the feed gives an instant with an offset), never a day it does not have', () => {
    for (const posting of real.map((item) => toRawPosting(item, OBSERVED))) {
      expect(posting.postedAt.precision).toBe('exact');
      expect(posting.postedAt.value).toBeInstanceOf(Date);
    }
  });

  test('the descriptions read as text, nothing is stored of the markup', () => {
    const postings = real.map((item) => toRawPosting(item, OBSERVED));
    expect(postings.map((posting) => posting.descriptionText.length)).toEqual([268, 269, 269, 269, 270, 268, 280]);
    for (const posting of postings) {
      expect(posting.descriptionText.length).toBeLessThanOrEqual(100_000);
      expect(posting.descriptionText).not.toMatch(/<\/?[a-z][^>]*>/i);
    }
  });
});

describe('workplaceOf: remoteStatus to the words pipeline/fields understands', () => {
  const CASES: [string, string | null, string | null][] = [
    ['fully', 'fully', 'remote'],
    ['hybrid', 'hybrid', 'hybrid'],
    ['none: "no remote option set" is NOT "on site" (D26b-3): not stated', 'none', null],
    ['NONE in capitals', 'NONE', null],
    ['upper case', 'FULLY', 'remote'],
    ['white space around', ' hybrid ', 'hybrid'],
    ['absent', null, null],
    ['an unverified value (temporary)', 'temporary', null],
    ['the remote word itself (not the vendor\'s)', 'remote', null],
    ['an empty string', '', null],
    ['a prototype key', 'constructor', null],
    ['a prototype key (toString)', 'toString', null],
  ];
  test.each(CASES)('%s', (_name, status, expected) => {
    expect(workplaceOf(status)).toBe(expected);
  });

  test('the table is data: two vendor words (`none` is deliberately absent)', () => {
    expect(WORKPLACE_WORDS).toEqual({ fully: 'remote', hybrid: 'hybrid' });
  });

  test('every word the adapter emits is read by the work-mode rules as the mode it stands for (confidence 0.95, structured)', () => {
    for (const [word, mode] of [['remote', 'remote'], ['hybrid', 'hybrid']] as const) {
      const detail = workModeDetail({ titleRaw: 'Designer', locationRaw: null, locationsRaw: [], workplaceRaw: word });
      expect(detail.fact, word).toMatchObject({ value: mode, source: 'structured' });
      expect(detail.rules).toContain('workmode.structured');
    }
  });

  test('"fully" is NOT a word the rules know (that is why it is mapped): sent as it is, it is "unknown", no signal', () => {
    const detail = workModeDetail({ titleRaw: 'Designer', locationRaw: null, locationsRaw: [], workplaceRaw: 'fully' });
    expect(detail.fact).toBeNull();
    expect(detail.rules).toContain('workmode.structured.unknown');
  });

  test('an item with no remoteStatus has no work mode from the feed (null), and the title may still say it', () => {
    expect(map({ remoteStatus: null }).workplaceRaw).toBeNull();
    expect(map({ remoteStatus: 'temporary' }).workplaceRaw).toBeNull();
  });
});

describe('locationText: the city (or the name), then the country, blanks dropped, nothing added', () => {
  const L = (city: string | null, country: string | null, name: string | null = null): TeamtailorLocation => ({ name, address: null, zip: null, city, country });
  const CASES: [string, TeamtailorLocation, string | null][] = [
    ['city and country', L('Amsterdam', 'Netherlands', 'Amsterdam'), 'Amsterdam, Netherlands'],
    ['the name is not used when there is a city', L('Amsterdam', 'Netherlands', 'Head office'), 'Amsterdam, Netherlands'],
    ['no city: the name stands in', L(null, 'Norway', 'Oslo office'), 'Oslo office, Norway'],
    ['a name only', L(null, null, 'Head office'), 'Head office'],
    ['a country only', L(null, 'Germany'), 'Germany'],
    ['a city only', L('Lisbon', null), 'Lisbon'],
    ['city equal to country (said once)', L('Luxembourg', 'Luxembourg'), 'Luxembourg'],
    ['nothing at all', L(null, null), null],
    ['an address and a zip alone are not a place (no invention)', { name: null, address: 'Korte Prinsengracht 42', zip: '1013 GT', city: null, country: null }, null],
  ];
  test.each(CASES)('%s', (_name, location, expected) => {
    expect(locationText(location)).toBe(expected);
  });

  test('locationTexts: in order, distinct, a location with no text dropped', () => {
    expect(locationTexts([L('Oslo', 'Norway'), L(null, null), L('Oslo', 'Norway'), L('Berlin', 'Germany')])).toEqual(['Oslo, Norway', 'Berlin, Germany']);
    expect(locationTexts([])).toEqual([]);
  });
});

describe('the locations of one item: locationRaw is the first, locationsRaw all of them only when there is MORE than one', () => {
  test.each([
    ['none (fully remote)', fixture('synthetic-locations-none.xml'), null, []],
    ['one', fixture('synthetic-locations-one.xml'), 'Amsterdam, Netherlands', []],
    ['three', fixture('synthetic-locations-three.xml'), 'Amsterdam, Netherlands', ['Amsterdam, Netherlands', 'Oslo, Norway', 'Berlin, Germany']],
    ['only a country', fixture('synthetic-locations-country-only.xml'), 'Germany', []],
    ['only a name', fixture('synthetic-locations-name-only.xml'), 'Head office', []],
  ])('%s', (_name, body, first, all) => {
    const posting = toRawPosting(items(body)[0], OBSERVED);
    expect(posting.locationRaw).toBe(first);
    expect(posting.locationsRaw).toEqual(all);
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('two locations that read the same are one place (the first occurrence is kept)', () => {
    const posting = map({ locations: [{ city: 'Oslo', country: 'Norway' }, { name: 'Oslo 2', city: 'Oslo', country: 'Norway' }] });
    expect(posting.locationRaw).toBe('Oslo, Norway');
    expect(posting.locationsRaw).toEqual([]);
  });
});

describe('the fields the feed does not have are null, and a blank department is null', () => {
  test('employment type, team (tt:role is NOT read), salary, requisition id and revision', () => {
    const posting = map({ role: 'Designer' });
    expect(posting).toMatchObject({ employmentTypeRaw: null, teamRaw: null, salaryRaw: null, salary: null, requisitionId: null, revision: null, listed: true });
  });

  test('a salary in the description is never parsed', () => {
    const posting = map({ description: '&lt;p&gt;Salary: €60,000 - €80,000 a year&lt;/p&gt;' });
    expect(posting.salary).toBeNull();
    expect(posting.salaryRaw).toBeNull();
    expect(posting.descriptionText).toContain('€60,000');
  });

  test.each([
    ['a department', 'Product', 'Product'],
    ['a department with spaces inside', 'Product  Design', 'Product  Design'],
    ['blank', ' ', null],
    ['empty', '', null],
    ['absent', null, null],
  ])('%s', (_name, department, expected) => {
    expect(map({ department }).departmentRaw).toBe(expected);
  });

  test('the title is verbatim, titleClean is the shared cleaner over the title and the locations', () => {
    const posting = map({ title: '  Product Designer (m/f/d) - Amsterdam  ', locations: [{ city: 'Amsterdam', country: 'Netherlands' }] });
    expect(posting.titleRaw).toBe('  Product Designer (m/f/d) - Amsterdam  ');
    expect(posting.titleClean).toBe('Product Designer');
  });
});

describe('what the shared rules make of the 7 real postings (REPORTED, not fixed: the corpus is 7 items of one tenant)', () => {
  const places = buildPlaceIndex(parseCitiesTsv(readText(new URL('../../fields/places/cities.tsv', import.meta.url), 'utf8')));
  const fieldsOf = (index: number) => {
    const posting = toRawPosting(real[index], OBSERVED);
    return classifyFields({ titleRaw: posting.titleRaw, locationRaw: posting.locationRaw, locationsRaw: posting.locationsRaw, workplaceRaw: posting.workplaceRaw, employmentTypeRaw: posting.employmentTypeRaw, salary: posting.salary }, places);
  };

  test('work mode comes from the feed (structured, 0.95) for the 6 that state it: 4 remote, 2 hybrid; the `none` job states none (null: Not stated, D26b-3)', () => {
    expect(real.map((_item, index) => fieldsOf(index).workMode)).toEqual([
      null,
      ...Array(4).fill({ value: 'remote', confidence: 0.95, source: 'structured' }),
      { value: 'hybrid', confidence: 0.95, source: 'structured' },
      { value: 'hybrid', confidence: 0.95, source: 'structured' },
    ]);
  });

  test('the 4 fully remote jobs have no location, so no country and NO remote region: remote, allowed region not stated (a gap of the feed, nothing is invented)', () => {
    for (const index of [1, 2, 3, 4]) {
      const fields = fieldsOf(index);
      expect(fields.countries).toEqual([]);
      expect(fields.remote).toEqual({ regions: [], countries: [] });
    }
  });

  test('the 3 jobs with offices read their countries from the six city-and-country texts', () => {
    for (const index of [0, 5, 6]) expect([...fieldsOf(index).countries].sort()).toEqual(['DE', 'ES', 'GB', 'NL', 'NO']);
  });

  test('cleanTitle over the 7 real titles changes only a double space (the corpus is too small to say more: no gender marker, no trailing location)', () => {
    const changed = real.map((item) => toRawPosting(item, OBSERVED)).filter((posting) => posting.titleClean !== posting.titleRaw).map((posting) => [posting.titleRaw, posting.titleClean]);
    expect(changed).toEqual([['Freelance  — Product Designers', 'Freelance — Product Designers']]);
  });
});

describe('D26b-3: `none` is "not stated", so the title and the location speak (a structured value would have beaten them)', () => {
  const places = buildPlaceIndex(parseCitiesTsv(readText(new URL('../../fields/places/cities.tsv', import.meta.url), 'utf8')));
  const fieldsOfTitle = (title: string, remoteStatus: string | null) => {
    const posting = toRawPosting(items(pageOfItems([itemXml(1, { title, remoteStatus, locations: [{ city: 'Amsterdam', country: 'Netherlands' }] })]))[0], OBSERVED);
    return { posting, fields: classifyFields({ titleRaw: posting.titleRaw, locationRaw: posting.locationRaw, locationsRaw: posting.locationsRaw, workplaceRaw: posting.workplaceRaw, employmentTypeRaw: null, salary: null }, places) };
  };

  test('a `none` item whose title ends in "(Remote)" is classified remote by the TITLE rule (0.9), not forced to on-site by the feed', () => {
    const { posting, fields } = fieldsOfTitle('Product Designer (Remote)', 'none');
    expect(posting.workplaceRaw).toBeNull();
    expect(fields.workMode).toMatchObject({ value: 'remote', source: 'title' });
    expect(fields.workMode?.confidence).toBeLessThan(0.95);
  });

  test('the same title on a `hybrid` item is hybrid from the feed (a stated value outranks the title): the field is what it says', () => {
    expect(fieldsOfTitle('Product Designer (Remote)', 'hybrid').fields.workMode).toMatchObject({ value: 'hybrid', source: 'structured' });
  });

  test('a `none` item with no marker anywhere has no work mode (Not stated), never on-site', () => {
    expect(fieldsOfTitle('Product Designer', 'none').fields.workMode).toBeNull();
  });
});

// Row D27c (backlog 251 f, checked here for Teamtailor): a `pubDate` later than the observation day plus one day is no date, the item is still mapped.
describe('a pubDate in the future (row D27c)', () => {
  const posted = (pubDate: string, observed: Date = OBSERVED) => toRawPosting(items(pageOfItems([itemXml(1, { pubDate })]))[0], observed).postedAt;

  test('today, yesterday and tomorrow (the allowance) keep their instant, as exact', () => {
    expect(posted('Sat, 26 Dec 2026 08:00:00 +0000')).toEqual({ value: new Date('2026-12-26T08:00:00.000Z'), precision: 'exact' });
    expect(posted('Fri, 25 Dec 2026 08:00:00 +0000')).toEqual({ value: new Date('2026-12-25T08:00:00.000Z'), precision: 'exact' });
    expect(posted('Sun, 27 Dec 2026 23:00:00 +0000')).toEqual({ value: new Date('2026-12-27T23:00:00.000Z'), precision: 'exact' });
  });

  test('the day after tomorrow, a month ahead and the end of year 9999 are no date: unknown, and the posting is otherwise whole', () => {
    for (const pubDate of ['Mon, 28 Dec 2026 00:00:00 +0000', 'Tue, 26 Jan 2027 10:00:00 +0000', 'Fri, 31 Dec 9999 23:59:59 +0000']) {
      expect(posted(pubDate)).toEqual({ value: null, precision: 'unknown' });
    }
    const whole = toRawPosting(items(pageOfItems([itemXml(1, { pubDate: 'Fri, 31 Dec 9999 23:59:59 +0000' })]))[0], OBSERVED);
    expect(whole.titleRaw).toBeTruthy();
    expect(rawPostingSchema.safeParse(whole).success).toBe(true);
  });

  test('the rule reads the observation instant it is given', () => {
    expect(posted('Sat, 26 Dec 2026 08:00:00 +0000', new Date('2026-12-24T23:59:59.999Z'))).toEqual({ value: null, precision: 'unknown' });
    expect(posted('Sat, 26 Dec 2026 08:00:00 +0000', new Date('2026-12-25T00:00:00.000Z')).value).toEqual(new Date('2026-12-26T08:00:00.000Z'));
  });
});
