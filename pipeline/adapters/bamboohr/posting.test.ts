// Row D28b: the mapping of a BambooHR posting (its list item plus its detail) to a RawPosting (decision 7). Tables of cases in data; no request, no clock (the observation instant is an argument).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { cleanTitle } from '../../core/normalize.ts';
import { rawPostingSchema } from '../../core/rawPosting.ts';
import { parseDetail, parseList, type BambooHrDetail, type BambooHrListItem } from './parse.ts';
import { isOpen, OPEN_STATUS, placeText, postedDay, postingUrl, resolveUrl, toRawPosting } from './posting.ts';
import { BAMBOOHR_SOURCE } from './tenants.ts';
import { detailOf, listItem, listOf } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function okValue<T>(result: { kind: string; value?: T; message?: string }): T {
  if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}: ${result.message}`);
  return result.value as T;
}

/** The observation instant of the mapping tests: the day of the capture, after every date of the real details (the latest `datePosted` is 2026-12-18). */
const OBSERVED = new Date('2026-12-25T10:00:00.000Z');
const SLUG = 'avolution';

const realItems = okValue(parseList(fixture('real-list.json'))).items;
const realDetail56 = okValue(parseDetail(fixture('real-detail-56.json')));
const realDetail59 = okValue(parseDetail(fixture('real-detail-59.json')));

/** An item and a detail from the generators, each with changes. */
function build(itemChange: Record<string, unknown> = {}, openingChange: Record<string, unknown> = {}): { item: BambooHrListItem; detail: BambooHrDetail } {
  const raw = listItem(1, itemChange);
  const item = okValue(parseList(JSON.stringify(listOf([raw])))).items[0];
  const detail = okValue(parseDetail(JSON.stringify(detailOf(raw, openingChange))));
  return { item, detail };
}
const map = (itemChange: Record<string, unknown> = {}, openingChange: Record<string, unknown> = {}, observedAt: Date = OBSERVED) => {
  const { item, detail } = build(itemChange, openingChange);
  return toRawPosting(SLUG, item, detail, observedAt);
};

describe('the two real postings, the whole RawPosting', () => {
  test('posting 56 (the place only in atsLocation: McLean, United States), every field', () => {
    const posting = toRawPosting(SLUG, realItems[0], realDetail56, OBSERVED);
    expect(posting).toEqual({
      source: 'bamboohr',
      externalId: '56',
      url: 'https://avolution.bamboohr.com/careers/56',
      applyUrl: 'https://avolution.bamboohr.com/careers/56',
      titleRaw: 'Enterprise Customer Success Manager (US)',
      titleClean: cleanTitle('Enterprise Customer Success Manager (US)', ['McLean, United States']),
      locationRaw: 'McLean, United States',
      locationsRaw: [],
      workplaceRaw: null,
      employmentTypeRaw: 'Full Time',
      salaryRaw: null,
      salary: null,
      departmentRaw: 'Customer Success',
      teamRaw: null,
      descriptionText: realDetail56.descriptionText,
      postedAt: { value: new Date('2026-10-22T00:00:00.000Z'), precision: 'day' },
      requisitionId: null,
      listed: true,
      revision: realItems[0].revision,
    });
  });

  test('posting 59 (the place only in location: London, United Kingdom), every field', () => {
    const posting = toRawPosting(SLUG, realItems[1], realDetail59, OBSERVED);
    expect(posting).toEqual({
      source: 'bamboohr',
      externalId: '59',
      url: 'https://avolution.bamboohr.com/careers/59',
      applyUrl: 'https://avolution.bamboohr.com/careers/59',
      titleRaw: 'Financial Controller',
      titleClean: cleanTitle('Financial Controller', ['London, United Kingdom']),
      locationRaw: 'London, United Kingdom',
      locationsRaw: [],
      workplaceRaw: null,
      employmentTypeRaw: 'Full Time',
      salaryRaw: null,
      salary: null,
      departmentRaw: 'Finance',
      teamRaw: null,
      descriptionText: realDetail59.descriptionText,
      postedAt: { value: new Date('2026-12-18T00:00:00.000Z'), precision: 'day' },
      requisitionId: null,
      listed: true,
      revision: realItems[1].revision,
    });
  });

  test('both pass the core schema, and the source is bamboohr', () => {
    expect(BAMBOOHR_SOURCE).toBe('bamboohr');
    for (const [item, detail] of [[realItems[0], realDetail56], [realItems[1], realDetail59]] as const) {
      expect(() => rawPostingSchema.parse(toRawPosting(SLUG, item, detail, OBSERVED))).not.toThrow();
    }
  });

  test('cleanTitle run over the two real titles changes neither (REPORTED, not fixed: two titles say nothing about the cleaner; neither is a design role)', () => {
    for (const [item, detail, place] of [[realItems[0], realDetail56, 'McLean, United States'], [realItems[1], realDetail59, 'London, United Kingdom']] as const) {
      const posting = toRawPosting(SLUG, item, detail, OBSERVED);
      expect(posting.titleClean).toBe(posting.titleRaw);
      expect(cleanTitle(posting.titleRaw, [place])).toBe(posting.titleRaw);
    }
  });
});

describe('the application form, the compensation and the experience are never read (decision 7)', () => {
  test('a detail carrying canaries in formFields and minimumExperience, and a filled compensation, leaves none of them in the posting', () => {
    const { item } = build();
    const canary = okValue(parseDetail(fixture('synthetic-detail-form-canary.json')));
    const posting = toRawPosting(SLUG, item, canary, OBSERVED);
    const text = JSON.stringify(posting);
    for (const word of ['CANARY-FORM-FIELD-7f3a', 'CANARY-FORM-VALUE-91c2', 'CANARY-MIN-EXPERIENCE-5d8e', 'formFields', 'minimumExperience']) expect(text, word).not.toContain(word);
    const filled = okValue(parseDetail(fixture('synthetic-detail-compensation-filled.json')));
    expect(toRawPosting(SLUG, item, filled, OBSERVED)).toMatchObject({ salary: null, salaryRaw: null });
  });

  test('the real details: no form label reaches any field of the posting', () => {
    const text = JSON.stringify([toRawPosting(SLUG, realItems[0], realDetail56, OBSERVED), toRawPosting(SLUG, realItems[1], realDetail59, OBSERVED)]);
    for (const word of ['isRequired', 'First Name', 'streetAddress', 'formFields']) expect(text, word).not.toContain(word);
  });

  test('the salary is ALWAYS null (the filled shape of compensation was never seen: UNVERIFIED), whatever the detail says', () => {
    for (const compensation of [null, '', '50000-70000 USD', { min: 1, max: 2, currency: 'EUR' }, 7]) {
      expect(map({}, { compensation })).toMatchObject({ salary: null, salaryRaw: null });
    }
  });
});

describe('the URL (rule share or built)', () => {
  const CASES: readonly { readonly name: string; readonly share: string | null; readonly rule: 'share' | 'built' }[] = [
    { name: 'the real share URL', share: 'https://avolution.bamboohr.com/careers/56', rule: 'share' },
    { name: 'the host in upper case (a URL host is case-insensitive)', share: 'https://AVOLUTION.bamboohr.com/careers/56', rule: 'share' },
    { name: 'the default port written out', share: 'https://avolution.bamboohr.com:443/careers/56', rule: 'share' },
    { name: 'null', share: null, rule: 'built' },
    { name: 'another tenant', share: 'https://other-tenant.bamboohr.com/careers/56', rule: 'built' },
    { name: 'another host', share: 'https://evil.example.com/careers/56', rule: 'built' },
    { name: 'a look-alike host', share: 'https://avolution.bamboohr.com.evil.example/careers/56', rule: 'built' },
    { name: 'a user name in front of the host', share: 'https://avolution.bamboohr.com@evil.example/careers/56', rule: 'built' },
    { name: 'credentials', share: 'https://user:pw@avolution.bamboohr.com/careers/56', rule: 'built' },
    { name: 'another id', share: 'https://avolution.bamboohr.com/careers/99', rule: 'built' },
    { name: 'an id that only ends the same', share: 'https://avolution.bamboohr.com/careers/156', rule: 'built' },
    { name: 'http', share: 'http://avolution.bamboohr.com/careers/56', rule: 'built' },
    { name: 'a query', share: 'https://avolution.bamboohr.com/careers/56?source=feed', rule: 'built' },
    { name: 'a fragment', share: 'https://avolution.bamboohr.com/careers/56#apply', rule: 'built' },
    { name: 'a port', share: 'https://avolution.bamboohr.com:8443/careers/56', rule: 'built' },
    { name: 'another path', share: 'https://avolution.bamboohr.com/jobs/56', rule: 'built' },
    { name: 'a deeper path', share: 'https://avolution.bamboohr.com/en/careers/56', rule: 'built' },
    { name: 'a path past the id', share: 'https://avolution.bamboohr.com/careers/56/apply', rule: 'built' },
    { name: 'a trailing slash', share: 'https://avolution.bamboohr.com/careers/56/', rule: 'built' },
    { name: 'text that is not a URL', share: 'not a url', rule: 'built' },
    { name: 'an empty string', share: '', rule: 'built' },
    { name: 'a javascript URL', share: 'javascript:alert(1)', rule: 'built' },
  ];

  test.each(CASES)('$name: the $rule rule', ({ share, rule }) => {
    const resolved = resolveUrl(SLUG, '56', share);
    expect(resolved.rule).toBe(rule);
    expect(resolved.url).toBe('https://avolution.bamboohr.com/careers/56'); // both rules give the same text, and never another host
  });

  test('the built URL is made of the slug and the id alone, the id through encodeURIComponent', () => {
    expect(postingUrl('avolution', '56')).toBe('https://avolution.bamboohr.com/careers/56');
    expect(postingUrl('avolution', '../x?y#z')).toBe('https://avolution.bamboohr.com/careers/..%2Fx%3Fy%23z');
    expect(new URL(resolveUrl(SLUG, '../x?y#z', 'https://evil.example/x').url).host).toBe('avolution.bamboohr.com');
  });

  test.each(['synthetic-detail-share-other-tenant.json', 'synthetic-detail-share-other-host.json', 'synthetic-detail-share-other-id.json', 'synthetic-detail-share-http.json', 'synthetic-detail-share-query.json', 'synthetic-detail-share-null.json'])('%s: the posting links to its own page', (name) => {
    const { item } = build();
    const raw56 = realItems[0];
    const detail = okValue(parseDetail(fixture(name)));
    const posting = toRawPosting(SLUG, raw56, detail, OBSERVED);
    expect(posting.url).toBe('https://avolution.bamboohr.com/careers/56');
    expect(posting.applyUrl).toBe(posting.url);
    void item;
  });
});

describe('the title', () => {
  test('the detail\'s name verbatim; the list\'s only when the detail has none', () => {
    expect(map({ jobOpeningName: 'List name' }, { jobOpeningName: 'Detail name  ' }).titleRaw).toBe('Detail name  ');
    expect(map({ jobOpeningName: 'List name' }, { jobOpeningName: null }).titleRaw).toBe('List name');
    expect(map({ jobOpeningName: 'List name' }, { jobOpeningName: '  ' }).titleRaw).toBe('List name');
    const { detail } = build();
    expect(toRawPosting(SLUG, build({ jobOpeningName: 'List name' }).item, { ...detail, name: null }, OBSERVED).titleRaw).toBe('List name');
  });
});

describe('the place (decision 7): city plus country when both are known, else the one that is known, from ONE object, never invented', () => {
  const place = (change: Partial<Parameters<typeof placeText>[0]>) => placeText({ city: null, addressCountry: null, atsCity: null, atsCountry: null, ...change });

  const CASES: readonly { readonly name: string; readonly input: Partial<Parameters<typeof placeText>[0]>; readonly expected: string | null }[] = [
    { name: 'location: city and addressCountry (the real posting 59)', input: { city: 'London', addressCountry: 'United Kingdom' }, expected: 'London, United Kingdom' },
    { name: 'atsLocation: city and country (the real posting 56)', input: { atsCity: 'McLean', atsCountry: 'United States' }, expected: 'McLean, United States' },
    { name: 'a country only, in addressCountry', input: { addressCountry: 'Germany' }, expected: 'Germany' },
    { name: 'a country only, in atsLocation.country', input: { atsCountry: 'Germany' }, expected: 'Germany' },
    { name: 'a city only, in location', input: { city: 'Berlin' }, expected: 'Berlin' },
    { name: 'a city only, in atsLocation', input: { atsCity: 'Berlin' }, expected: 'Berlin' },
    { name: 'neither', input: {}, expected: null },
    { name: 'blanks are nothing', input: { city: '  ', addressCountry: '', atsCity: ' ', atsCountry: '\t' }, expected: null },
    { name: 'both objects complete: the first (location) wins', input: { city: 'London', addressCountry: 'United Kingdom', atsCity: 'McLean', atsCountry: 'United States' }, expected: 'London, United Kingdom' },
    { name: 'location has only a city, atsLocation has both: the pair that is whole wins (never a city of one object with a country of the other)', input: { city: 'Paris', atsCity: 'McLean', atsCountry: 'United States' }, expected: 'McLean, United States' },
    { name: 'a city in location and a country in atsLocation are NEVER joined: the first object that has one part, alone', input: { city: 'Paris', atsCountry: 'United States' }, expected: 'Paris' },
    { name: 'a country in location and a city in atsLocation are never joined either', input: { addressCountry: 'France', atsCity: 'McLean' }, expected: 'France' },
    { name: 'a part equal to the one before it is dropped', input: { city: 'Singapore', addressCountry: 'Singapore' }, expected: 'Singapore' },
    { name: 'white space around the parts is trimmed', input: { city: ' London ', addressCountry: ' United Kingdom\n' }, expected: 'London, United Kingdom' },
  ];

  test.each(CASES)('$name', ({ input, expected }) => {
    expect(place(input)).toBe(expected);
  });

  test('through the mapping: the detail fixtures with the place missing, in one object, split across the two, and alone', () => {
    const { item } = build();
    const place = (name: string) => toRawPosting(SLUG, item, okValue(parseDetail(fixture(name))), OBSERVED).locationRaw;
    expect(place('synthetic-detail-place-neither.json')).toBeNull();
    expect(place('synthetic-detail-place-city-only.json')).toBe('McLean');
    expect(place('synthetic-detail-place-country-only.json')).toBe('United States');
    expect(place('synthetic-detail-place-objects-null.json')).toBeNull();
    expect(place('synthetic-detail-place-split-across-objects.json')).toBe('Paris');
    expect(toRawPosting(SLUG, item, okValue(parseDetail(fixture('synthetic-detail-place-neither.json'))), OBSERVED).locationsRaw).toEqual([]);
  });

  test('the state, the postal code and the list\'s own place are not stored: locationRaw is built from the detail\'s city and country alone (the place parser reads "McLean, United States" without a state)', () => {
    const posting = map({ location: { city: 'Hamburg', state: 'Hamburg' } }, { location: { city: 'Berlin', state: 'Brandenburg', postalCode: '10115', addressCountry: 'Germany' } });
    expect(posting.locationRaw).toBe('Berlin, Germany');
    expect(JSON.stringify(posting)).not.toMatch(/Brandenburg|10115|Hamburg/);
  });

  test('a detail with neither place gives no location even when the list has one (the place is the detail\'s: nothing is borrowed from the list)', () => {
    expect(map({ location: { city: 'Hamburg', state: 'Hamburg' } }, { location: { city: null, state: null, postalCode: null, addressCountry: null } }).locationRaw).toBeNull();
  });
});

describe('workplaceRaw: remote ONLY when the list says isRemote is the boolean true (decision 7)', () => {
  test.each([
    { name: 'true', value: true, expected: 'remote' },
    { name: 'false (not remote, NEVER "on site")', value: false, expected: null },
    { name: 'null', value: null, expected: null },
    { name: 'the string "true"', value: 'true', expected: null },
    { name: 'the string "1"', value: '1', expected: null },
    { name: 'the number 1', value: 1, expected: null },
    { name: 'an object', value: { remote: true }, expected: null },
  ])('isRemote $name: $expected', ({ value, expected }) => {
    expect(map({ isRemote: value }).workplaceRaw).toBe(expected);
  });

  test('locationType is never turned into a work mode, whatever it says', () => {
    for (const locationType of ['1', '2', '3', 'remote', 'Remote', 'hybrid', 1, 2, null]) expect(map({ locationType }).workplaceRaw, String(locationType)).toBeNull();
    expect(map({ locationType: '1' }, { locationType: '1' }).workplaceRaw).toBeNull();
  });
});

describe('employmentTypeRaw: employmentType when it is a non-blank string, else the vendor\'s label (decision 7)', () => {
  test.each([
    { name: 'only the label (the real shape)', item: { employmentType: null, employmentStatusLabel: 'Full Time' }, opening: {}, expected: 'Full Time' },
    { name: 'employmentType set: it wins over the label', item: { employmentType: 'Contract', employmentStatusLabel: 'Full Time' }, opening: {}, expected: 'Contract' },
    { name: 'employmentType blank: the label', item: { employmentType: '  ', employmentStatusLabel: 'Part Time' }, opening: {}, expected: 'Part Time' },
    { name: 'no label in the list: the detail\'s', item: { employmentType: null, employmentStatusLabel: null }, opening: { employmentStatusLabel: 'Temporary' }, expected: 'Temporary' },
    { name: 'a blank label in the list: the detail\'s', item: { employmentType: null, employmentStatusLabel: ' ' }, opening: { employmentStatusLabel: 'Temporary' }, expected: 'Temporary' },
    { name: 'the list\'s label wins over the detail\'s', item: { employmentType: null, employmentStatusLabel: 'Full Time' }, opening: { employmentStatusLabel: 'Temporary' }, expected: 'Full Time' },
    { name: 'none anywhere', item: { employmentType: null, employmentStatusLabel: null }, opening: { employmentStatusLabel: null }, expected: null },
  ])('$name: $expected', ({ item, opening, expected }) => {
    expect(map(item, opening).employmentTypeRaw).toBe(expected);
  });
});

describe('departmentRaw and the constant fields', () => {
  test('the list\'s departmentLabel; the detail\'s only when the list\'s is blank; blank is null', () => {
    expect(map({ departmentLabel: 'Design' }, { departmentLabel: 'Other' }).departmentRaw).toBe('Design');
    expect(map({ departmentLabel: null }, { departmentLabel: 'Other' }).departmentRaw).toBe('Other');
    expect(map({ departmentLabel: '  ' }, { departmentLabel: '' }).departmentRaw).toBeNull();
    expect(map({ departmentLabel: null }, { departmentLabel: null }).departmentRaw).toBeNull();
  });

  test('teamRaw, requisitionId, salary, locationsRaw and listed are fixed', () => {
    expect(map()).toMatchObject({ teamRaw: null, requisitionId: null, salaryRaw: null, salary: null, locationsRaw: [], listed: true });
  });

  test('the revision is the stamp of the LIST item, never null', () => {
    const { item, detail } = build();
    expect(toRawPosting(SLUG, item, detail, OBSERVED).revision).toBe(item.revision);
    expect(item.revision).toMatch(/^b1:/);
  });
});

describe('postedAt: the detail\'s datePosted as a DAY, only when real and not past the observation day plus one day', () => {
  const FILES: readonly { readonly file: string; readonly expected: string | null }[] = [
    { file: 'real-detail-56.json', expected: '2026-10-22' },
    { file: 'real-detail-59.json', expected: '2026-12-18' },
    { file: 'synthetic-detail-date-tomorrow.json', expected: '2026-12-26' }, // the day after the observation day: inside the allowance
    { file: 'synthetic-detail-date-day-after-tomorrow.json', expected: null },
    { file: 'synthetic-detail-date-future.json', expected: null },
    { file: 'synthetic-detail-date-blank.json', expected: null },
    { file: 'synthetic-detail-date-malformed.json', expected: null },
    { file: 'synthetic-detail-date-impossible.json', expected: null },
    { file: 'synthetic-detail-date-instant.json', expected: null },
    { file: 'synthetic-detail-date-null.json', expected: null },
  ];

  test.each(FILES)('$file: $expected', ({ file, expected }) => {
    const { item } = build();
    const posting = toRawPosting(SLUG, item, okValue(parseDetail(fixture(file))), OBSERVED);
    expect(posting.postedAt).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: new Date(`${expected}T00:00:00.000Z`), precision: 'day' });
  });

  test.each([
    { text: '2026-12-25', observed: '2026-12-25T23:59:59.000Z', expected: '2026-12-25T00:00:00.000Z' },
    { text: '2026-12-26', observed: '2026-12-25T00:00:00.000Z', expected: '2026-12-26T00:00:00.000Z' },
    { text: '2026-12-27', observed: '2026-12-25T23:59:59.999Z', expected: null },
    { text: '2024-02-29', observed: '2026-12-25T10:00:00.000Z', expected: '2024-02-29T00:00:00.000Z' }, // a leap day
    { text: '2026-02-29', observed: '2026-12-25T10:00:00.000Z', expected: null },
    { text: '1969-12-31', observed: '2026-12-25T10:00:00.000Z', expected: null }, // the core accepts no instant before 1970
    { text: '2026-13-01', observed: '2026-12-25T10:00:00.000Z', expected: null },
    { text: ' 2026-12-01', observed: '2026-12-25T10:00:00.000Z', expected: null },
    { text: '2026-1-1', observed: '2026-12-25T10:00:00.000Z', expected: null },
    { text: '9999-12-31', observed: '2026-12-25T10:00:00.000Z', expected: null },
  ])('postedDay($text) read at $observed is $expected', ({ text, observed, expected }) => {
    expect(postedDay(text, new Date(observed))).toEqual(expected === null ? null : new Date(expected));
  });

  test('no text is no date, and an observation instant that is not a real instant trusts nothing', () => {
    expect(postedDay(null, OBSERVED)).toBeNull();
    expect(postedDay('2026-12-01', new Date(Number.NaN))).toBeNull();
  });
});

describe('the description', () => {
  test('a markup-only body is the empty text, and a posting with it is still a posting', () => {
    const { item } = build();
    const posting = toRawPosting(SLUG, item, okValue(parseDetail(fixture('synthetic-detail-description-markup-only.json'))), OBSERVED);
    expect(posting.descriptionText).toBe('');
    expect(() => rawPostingSchema.parse(posting)).not.toThrow();
  });

  test('a 300 KB description is cut to the shared 100,000 characters and the posting is still valid', () => {
    const posting = map({}, { description: `<p>${'word '.repeat(60_000)}</p>` });
    expect(posting.descriptionText.length).toBeLessThanOrEqual(100_000);
    expect(posting.descriptionText.length).toBeGreaterThan(99_000);
    expect(() => rawPostingSchema.parse(posting)).not.toThrow();
  });

  test('HTML becomes text: tags are gone and the words are kept', () => {
    const posting = map({}, { description: '<p>One <b>two</b></p><ul><li>three</li></ul>' });
    expect(posting.descriptionText).not.toContain('<');
    expect(posting.descriptionText).toMatch(/One two/);
    expect(posting.descriptionText).toMatch(/three/);
  });
});

describe('open or not (principle 1)', () => {
  test('only the status "open" without case is open; the mapping is for an open posting', () => {
    expect(OPEN_STATUS).toBe('open');
    expect(isOpen('Open')).toBe(true);
    expect(isOpen('Closed')).toBe(false);
  });
});
