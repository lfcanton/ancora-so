// Row D28c: the pure parse of the Breezy HR list (decision 4) and the list stamp (decision 6). Tables of cases in data; no request, no clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { listStamp, MAX_POSTINGS, parseFeed, parseFeedBytes, STAMP_VERSION, type BreezyPosting } from './parse.ts';
import { boardOf, HOST, idOf, locationOf, postingOf, postingsOf, type PostingSpec } from './testing/support.ts';
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const feedOf = (postings: readonly unknown[]): string => JSON.stringify(postings);

function postingsOfText(textValue: string, host: string = HOST): readonly BreezyPosting[] {
  const parsed = parseFeed(textValue, host);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value.postings;
}

describe('the real list (17 postings of mapon, captured 2026-12-26)', () => {
  const real = postingsOfText(fixture('real-list.json'), 'mapon.breezy.hr');

  test('all 17 postings in feed order, 12-hex ids', () => {
    expect(real).toHaveLength(17);
    expect(real.map((posting) => posting.id)).toEqual([
      '11ae0295dd26', 'e408ab21bd9c', '19e8fa03b9b2', '8fd128215a2c', '05dec8ab1097', '19133d28f0bb', '5094cdefc51a', 'b8a955e50798',
      '3ff9666a04dc', '54826e17daea', '5155374a95dd', '470eff8e55f4', 'ab9ce803e441', '71e752ed5b1e', '861487e277ce', 'c5a6f9ff352f', 'c44f6b542530',
    ]);
    expect(real.every((posting) => /^[0-9a-f]{12}$/.test(posting.id))).toBe(true);
  });

  test('posting 1 (a city, Latvia, not remote): every field the mapping reads', () => {
    expect(real[0]).toEqual({
      id: '11ae0295dd26',
      name: 'Autoelektriķis/-e',
      url: 'https://mapon.breezy.hr/p/11ae0295dd26-autoelektrikis-e',
      publishedDate: '2026-11-09T14:55:54.303Z',
      typeId: 'fullTime',
      typeName: 'Full-Time',
      locations: [{ id: 'ec182433fec8', city: 'Saurieši', country: 'Latvia', primary: true, isRemote: false }],
      department: null,
      salary: '€2,400+ / month',
      revision: real[0].revision,
    });
  });

  test('a Worldwide posting (posting 10): country.name is kept raw here and filtered by the mapping; no city; is_remote true', () => {
    expect(real[9]).toEqual({
      id: '54826e17daea',
      name: 'Head of Sales Development & New Markets | remote (EU)',
      url: 'https://mapon.breezy.hr/p/54826e17daea-head-of-sales-development-new-markets-remote-eu',
      publishedDate: '2026-12-22T11:50:33.623Z',
      typeId: 'fullTime',
      typeName: 'Full-Time',
      locations: [{ id: '541778ed5c5a', city: null, country: 'Worldwide', primary: true, isRemote: true }],
      department: null,
      salary: '€4,500 / month',
      revision: real[9].revision,
    });
  });

  test('the three Worldwide postings carry the region word in country.name, a null city and is_remote true', () => {
    expect(real.filter((posting) => posting.locations[0]?.country === 'Worldwide').map((posting) => posting.id)).toEqual(['54826e17daea', 'ab9ce803e441', 'c5a6f9ff352f']);
    for (const posting of real.filter((candidate) => candidate.locations[0]?.country === 'Worldwide')) {
      expect(posting.locations[0]).toMatchObject({ city: null, country: 'Worldwide', isRemote: true, primary: true });
    }
  });

  test('a city with is_remote true (Rīga) keeps both; a blank department is null (posting 6 has department null)', () => {
    expect(real[6]?.locations[0]).toEqual({ id: '60f312f31712', city: 'Rīga', country: 'Latvia', primary: true, isRemote: true });
    expect(real.every((posting) => posting.department === null)).toBe(true);
    expect(real[5]?.department).toBeNull();
  });

  test('the streetAddress of the real list (custom strings and components) is nowhere in what the parse returns', () => {
    const serialized = JSON.stringify(real);
    for (const word of ['streetAddress', 'Street', 'Street', 'Street', 'Example Street', 'Street', 'Street', 'Street', 'isOther']) {
      expect(serialized, word).not.toContain(word);
    }
  });

  test('company data is not kept (the board own company row is the company); remote_details is not read', () => {
    const serialized = JSON.stringify(real);
    for (const word of ['company', 'friendly_id', 'logo_url', 'isMultipleLocationsEnabled', 'remote_details', 'Hybrid (Some remote']) expect(serialized, word).not.toContain(word);
  });
});

describe('what is not our document (nothing here is "zero jobs")', () => {
  const real = fixture('real-list.json');
  const CASES: [string, string, 'malformed' | 'schema_changed', RegExp][] = [
    ['an HTML page', fixture('synthetic-html-200.html'), 'malformed', /not valid JSON/],
    ['an XML document', fixture('synthetic-xml-200.xml'), 'malformed', /not valid JSON/],
    ['truncated JSON', fixture('synthetic-truncated.json'), 'malformed', /not valid JSON/],
    ['an empty body', '', 'malformed', /not valid JSON/],
    ['white space only', '  \n ', 'malformed', /not valid JSON/],
    ['the plain text "Not Found"', 'Not Found', 'malformed', /not valid JSON/],
    ['an object root', fixture('synthetic-object-root.json'), 'schema_changed', /body is not an array/],
    ['a JSON string root', fixture('synthetic-string-root.json'), 'schema_changed', /body is not an array/],
    ['null', fixture('synthetic-null.json'), 'schema_changed', /body is not an array/],
    ['a number', '3', 'schema_changed', /body is not an array/],
    ['true', 'true', 'schema_changed', /body is not an array/],
    ['an item that is not an object', '["x"]', 'schema_changed', /^postings\[0\] is not an object/],
    ['an item that is null', '[null]', 'schema_changed', /^postings\[0\] is not an object/],
    ['an item that is an array', '[[]]', 'schema_changed', /^postings\[0\] is not an object/],
    ['missing id', fixture('synthetic-missing-id.json'), 'schema_changed', /^postings\[0\]\.id is not a non-blank string/],
    ['blank id', feedOf([postingOf(1, { id: '  ' })]), 'schema_changed', /^postings\[0\]\.id is not a non-blank string/],
    ['numeric id', feedOf([postingOf(1, { id: 7 })]), 'schema_changed', /^postings\[0\]\.id is not a non-blank string/],
    ['id with ..', feedOf([postingOf(1, { id: '..' })]), 'schema_changed', /^postings\[0\]\.id is not an id of letters, digits, "_" or "-"/],
    ['id with a slash', feedOf([postingOf(1, { id: 'a/b' })]), 'schema_changed', /^postings\[0\]\.id is not an id of letters, digits, "_" or "-"/],
    ['duplicate id', fixture('synthetic-duplicate-id.json'), 'schema_changed', /^postings\[1\]\.id repeats the id of an earlier posting/],
    ['missing name', fixture('synthetic-missing-name.json'), 'schema_changed', /^postings\[0\]\.name is not a non-blank string/],
    ['blank name', feedOf([postingOf(1, { name: '   ' })]), 'schema_changed', /^postings\[0\]\.name is not a non-blank string/],
    ['missing url', feedOf([postingOf(1, { omit: ['url'] })]), 'schema_changed', /^postings\[0\]\.url is not a string/],
    ['a url on another host', fixture('synthetic-url-other-host.json'), 'schema_changed', /^postings\[0\]\.url is not an https URL on the board's own host/],
    ['a url on another tenant', feedOf([postingOf(1, { url: `https://other.breezy.hr/p/${idOf(1)}-role-1` })]), 'schema_changed', /^postings\[0\]\.url is not an https URL on the board's own host/],
    ['a url over http', feedOf([postingOf(1, { url: `http://${HOST}/p/${idOf(1)}-role-1` })]), 'schema_changed', /^postings\[0\]\.url is not an https URL/],
    ['a url whose path does not start /p/', feedOf([postingOf(1, { url: `https://${HOST}/jobs/${idOf(1)}` })]), 'schema_changed', /^postings\[0\]\.url is not a \/p\/ posting path/],
    ['a department that is a number', feedOf([postingOf(1, { department: 7 })]), 'schema_changed', /^postings\[0\]\.department is not a string/],
    ['a salary that is an object', feedOf([postingOf(1, { salary: {} })]), 'schema_changed', /^postings\[0\]\.salary is not a string/],
    ['a type that is a string', feedOf([postingOf(1, { type: 'fullTime' })]), 'schema_changed', /^postings\[0\]\.type is not an object/],
    ['a type.id that is a number', feedOf([postingOf(1, { type: { id: 7, name: 'Full-Time' } })]), 'schema_changed', /^postings\[0\]\.type\.id is not a string/],
    ['a type.name that is a number', feedOf([postingOf(1, { type: { id: 'fullTime', name: 7 } })]), 'schema_changed', /^postings\[0\]\.type\.name is not a string/],
    ['locations that is an object', feedOf([postingOf(1, { locations: {} })]), 'schema_changed', /^postings\[0\]\.locations is not an array/],
    ['a locations entry that is a string', feedOf([postingOf(1, { locations: ['Rīga'] })]), 'schema_changed', /^postings\[0\]\.locations\[0\] is not an object/],
    ['a location that is a string', feedOf([postingOf(1, { location: 'Rīga', locations: null })]), 'schema_changed', /^postings\[0\]\.location is not an object/],
    ['location.city a number', feedOf([postingOf(1, { location: locationOf(1, { city: 7 }), locations: null })]), 'schema_changed', /^postings\[0\]\.location\.city is not a string/],
    ['location.country a string', feedOf([postingOf(1, { location: locationOf(1, { country: 'Latvia' }), locations: null })]), 'schema_changed', /^postings\[0\]\.location\.country is not an object/],
    ['location.country.name a number', feedOf([postingOf(1, { location: locationOf(1, { country: { name: 7 } }), locations: null })]), 'schema_changed', /^postings\[0\]\.location\.country\.name is not a string/],
    ['the second posting is the bad one (the index is named)', JSON.stringify([JSON.parse(real)[0], { ...JSON.parse(real)[1], name: '' }]), 'schema_changed', /^postings\[1\]\.name is not a non-blank string/],
  ];
  test.each(CASES)('%s', (_name, body, kind, message) => {
    const parsed = parseFeed(body, 'mapon.breezy.hr');
    expect(parsed.kind).toBe(kind);
    expect((parsed as { message: string }).message).toMatch(message);
  });

  test('a message names a path and never quotes a value (a hostile id, name, url and fields are not repeated)', () => {
    const SECRET = 'SECRET-VALUE-9f3a';
    for (const body of [
      feedOf([postingOf(1, { id: SECRET }), postingOf(2, { id: SECRET })]),
      feedOf([postingOf(1, { url: `https://evil.example/${SECRET}` })]),
      feedOf([postingOf(1, { name: SECRET, type: { id: 'fullTime', name: 7 } })]),
      feedOf([postingOf(1, { location: locationOf(1, { city: { [SECRET]: 1 } }) })]),
      feedOf([postingOf(1, { salary: { [SECRET]: 1 } })]),
    ]) {
      const parsed = parseFeed(body, HOST);
      expect(parsed.kind).toBe('schema_changed');
      expect(JSON.stringify(parsed)).not.toContain(SECRET);
    }
  });
});

describe('what is accepted (unknown keys are ignored on purpose, an empty list is a valid empty board)', () => {
  test('`[]` is a valid empty board', () => {
    expect(postingsOfText(fixture('synthetic-empty.json'))).toEqual([]);
  });

  test('posting ids of letters, digits, "_" and "-" are accepted (12 hex and numeric real shapes included)', () => {
    const ids = ['11ae0295dd26', 'a_B-9', '7'];
    expect(postingsOfText(feedOf(ids.map((id) => postingOf(1, { id })))).map((posting) => posting.id)).toEqual(ids);
  });

  test('unknown keys in a posting are ignored on purpose (a field Breezy adds must not fail every board)', () => {
    const [posting] = postingsOfText(feedOf([postingOf(1, { extra: { unknownKey: 'x', meta: { total: 1 } } })]));
    expect(posting?.id).toBe(idOf(1));
    const [withExtra] = postingsOfText(fixture('synthetic-department-filled.json'));
    expect(withExtra?.department).toBe('Operations');
  });

  test('published_date of any shape parses: the mapping decides what is a usable date (future, blank, malformed, relative all parse)', () => {
    for (const name of ['synthetic-published-date-future.json', 'synthetic-published-date-blank.json', 'synthetic-published-date-malformed.json', 'synthetic-published-date-relative.json']) {
      expect(postingsOfText(fixture(name)), name).toHaveLength(1);
    }
    expect(postingsOfText(fixture('synthetic-published-date-blank.json'))[0]?.publishedDate).toBe('');
    expect(postingsOfText(fixture('synthetic-published-date-relative.json'))[0]?.publishedDate).toBe('2 days ago');
    expect(postingsOfText(feedOf([postingOf(1, { published_date: null })]))[0]?.publishedDate).toBeNull();
    expect(postingsOfText(feedOf([postingOf(1, { published_date: 20261220 })]))[0]?.publishedDate).toBeNull();
    expect(postingsOfText(feedOf([postingOf(1, { omit: ['published_date'] })]))[0]?.publishedDate).toBeNull();
  });

  test('is_remote true, false, null and a string: only a boolean is kept; every other value is "not stated" (never a failure)', () => {
    const read = (value: unknown) => postingsOfText(feedOf([postingOf(1, { location: locationOf(1, { is_remote: value }), locations: null })]))[0]?.locations[0]?.isRemote;
    expect(read(true)).toBe(true);
    expect(read(false)).toBe(false);
    expect(read(null)).toBeNull();
    expect(read('true')).toBeNull();
    expect(read(1)).toBeNull();
    expect(read({ remote: true })).toBeNull();
    for (const name of ['synthetic-is-remote-true.json', 'synthetic-is-remote-false.json', 'synthetic-is-remote-null.json', 'synthetic-is-remote-string.json']) {
      expect(postingsOfText(fixture(name)), name).toHaveLength(1);
    }
    expect(postingsOfText(fixture('synthetic-is-remote-true.json'))[0]?.locations[0]?.isRemote).toBe(true);
    expect(postingsOfText(fixture('synthetic-is-remote-false.json'))[0]?.locations[0]?.isRemote).toBe(false);
    expect(postingsOfText(fixture('synthetic-is-remote-null.json'))[0]?.locations[0]?.isRemote).toBeNull();
    expect(postingsOfText(fixture('synthetic-is-remote-string.json'))[0]?.locations[0]?.isRemote).toBeNull();
  });

  test('country.name Worldwide, empty and missing all parse; the mapping filters region words and blanks', () => {
    expect(postingsOfText(fixture('synthetic-country-worldwide.json'))[0]?.locations[0]).toMatchObject({ city: null, country: 'Worldwide' });
    expect(postingsOfText(fixture('synthetic-country-empty.json'))[0]?.locations[0]).toMatchObject({ city: 'Rīga', country: null });
    expect(postingsOfText(fixture('synthetic-country-missing.json'))[0]?.locations[0]).toMatchObject({ city: 'Rīga', country: null });
    const noCountryObject = postingsOfText(feedOf([postingOf(1, { location: { id: 'x', city: 'Rīga', primary: true, is_remote: false }, locations: null })]))[0];
    expect(noCountryObject?.locations[0]?.country).toBeNull();
  });

  test('locations: absent and null fall back to location; empty falls back to location; two items are both kept in order', () => {
    const fallback = postingsOfText(feedOf([postingOf(1, { omit: ['locations'] })]))[0];
    expect(fallback?.locations).toEqual([{ id: (0x500000000000 + 1).toString(16), city: 'Rīga', country: 'Latvia', primary: true, isRemote: false }]);
    const nullList = postingsOfText(feedOf([postingOf(1, { locations: null })]))[0];
    expect(nullList?.locations).toEqual(fallback?.locations);
    const empty = postingsOfText(fixture('synthetic-locations-empty.json'))[0];
    expect(empty?.locations).toEqual([{ id: 'ec182433fec8', city: 'Saurieši', country: 'Latvia', primary: true, isRemote: false }]);
    const two = postingsOfText(fixture('synthetic-locations-two.json'))[0];
    expect(two?.locations.map((location) => [location.city, location.country, location.primary, location.isRemote])).toEqual([
      ['Saurieši', 'Latvia', true, false],
      ['Tallinn', 'Estonia', false, true],
    ]);
    const nothing = postingsOfText(feedOf([postingOf(1, { locations: null, omit: ['location'] })]))[0];
    expect(nothing?.locations).toEqual([]);
    const bothEmpty = postingsOfText(feedOf([postingOf(1, { locations: [], location: null })]))[0];
    expect(bothEmpty?.locations).toEqual([]);
  });

  test('a blank type, a null type and an absent type are all no employment label; the real fullTime/full-Time is kept', () => {
    expect(postingsOfText(fixture('synthetic-blank-type.json'))[0]).toMatchObject({ typeId: 'fullTime', typeName: null });
    expect(postingsOfText(feedOf([postingOf(1, { type: null })]))[0]).toMatchObject({ typeId: null, typeName: null });
    expect(postingsOfText(feedOf([postingOf(1, { omit: ['type'] })]))[0]).toMatchObject({ typeId: null, typeName: null });
    expect(postingsOfText(feedOf([postingOf(1, { type: { id: ' contract ', name: ' Contract ' } })]))[0]).toMatchObject({ typeId: ' contract ', typeName: ' Contract ' });
    expect(postingsOfText(fixture('synthetic-department-filled.json'))[0]).toMatchObject({ department: 'Operations', salary: '€2,400+ / month' });
    const blank = postingsOfText(feedOf([postingOf(1, { department: '   ', salary: '' })]))[0];
    expect(blank).toMatchObject({ department: null, salary: null });
  });

  test('a posting count of exactly MAX_POSTINGS is read, one more is a schema change that names the cap, never a partial read', () => {
    expect(MAX_POSTINGS).toBe(1_000);
    expect(postingsOfText(boardOf(MAX_POSTINGS))).toHaveLength(MAX_POSTINGS);
    const over = parseFeed(boardOf(MAX_POSTINGS + 1), HOST);
    expect(over).toEqual({ kind: 'schema_changed', message: 'the body holds 1001 postings, more than the 1000 this adapter reads' });
  });

  test('the cap is checked before any item is read (an invalid item past the cap changes nothing)', () => {
    expect(parseFeed(JSON.stringify([...postingsOf(MAX_POSTINGS), 'not an object']), HOST)).toMatchObject({ kind: 'schema_changed', message: expect.stringContaining('1001 postings') });
  });

  test('a duplicate id is judged within the list only: two postings with the same name and different ids are two postings', () => {
    expect(postingsOfText(feedOf([postingOf(1, { name: 'Same' }), postingOf(2, { name: 'Same' })])).map((posting) => posting.id)).toEqual([idOf(1), idOf(2)]);
  });
});

describe('the list stamp (decision 6): ats_revision, never null, one field at a time', () => {
  const base = postingsOfText(feedOf([postingOf(1)]))[0] as BreezyPosting;
  const stampWith = (spec: PostingSpec): string => postingsOfText(feedOf([postingOf(1, spec)]))[0]?.revision as string;

  test('the stamp is versioned, short and never blank', () => {
    expect(STAMP_VERSION).toBe('br1');
    expect(base.revision).toMatch(/^br1:[0-9a-z]+:[0-9a-f]{16}$/);
    expect(base.revision.length).toBeGreaterThanOrEqual(3);
    expect(base.revision.length).toBeLessThanOrEqual(40);
    expect(base.revision).toBe(listStamp(base));
  });

  test('the same item is the same stamp; the stamp does not depend on the order of the items or on their neighbours', () => {
    expect(stampWith({})).toBe(base.revision);
    const two = postingsOfText(feedOf([postingOf(2), postingOf(1)]));
    expect(two.find((item) => item.id === idOf(1))?.revision).toBe(base.revision);
  });

  test('the real postings have these stamps (pinned: a change here orphans every stored revision)', () => {
    const real = postingsOfText(fixture('real-list.json'), 'mapon.breezy.hr');
    expect(real[0]?.revision).toBe('br1:5k:033c4a8325da59ad');
    expect(real[9]?.revision).toBe('br1:78:eb5d2f9701d885ae');
    expect(real[16]?.revision).toBe('br1:6p:615ef58151996270');
  });

  // The stamped fields. A change in each of them flips the stamp.
  const STAMPED: readonly { readonly field: string; readonly spec: PostingSpec }[] = [
    { field: 'id', spec: { id: idOf(999) } },
    { field: 'name', spec: { name: 'Another title' } },
    { field: 'url', spec: { url: `https://${HOST}/p/${idOf(1)}-another` } },
    { field: 'published_date', spec: { published_date: '2026-12-21T12:00:00.000Z' } },
    { field: 'type.id', spec: { type: { id: 'contract', name: 'Full-Time' } } },
    { field: 'locations[0].id', spec: { location: locationOf(1, { id: 'ffffffffffff' }), locations: [locationOf(1, { id: 'ffffffffffff' })] } },
    { field: 'locations[0].city', spec: { location: locationOf(1, { city: 'Tallinn' }), locations: [locationOf(1, { city: 'Tallinn' })] } },
    { field: 'locations[0].country', spec: { location: locationOf(1, { country: { name: 'Estonia', id: 'EE' } }), locations: [locationOf(1, { country: { name: 'Estonia', id: 'EE' } })] } },
    { field: 'locations[0].is_remote', spec: { location: locationOf(1, { is_remote: true }), locations: [locationOf(1, { is_remote: true })] } },
    { field: 'department', spec: { department: 'Operations' } },
    { field: 'salary', spec: { salary: '€3,000 / month' } },
  ];

  test.each(STAMPED)('a change in $field changes the stamp', ({ spec }) => {
    expect(stampWith(spec)).not.toBe(base.revision);
  });

  test('the stamps of all the single changes are pairwise different (no two fields collapse into one)', () => {
    const stamps = STAMPED.map(({ spec }) => stampWith(spec));
    expect(new Set([...stamps, base.revision]).size).toBe(STAMPED.length + 1);
  });

  test('the fallback location is the stamped location when locations is absent or empty', () => {
    const location = locationOf(1, { city: 'Tallinn' });
    const viaFallback = stampWith({ location, locations: [] });
    expect(viaFallback).not.toBe(base.revision);
    expect(viaFallback).toBe(stampWith({ location, locations: [location] }));
    expect(stampWith({ omit: ['locations'], location })).toBe(viaFallback);
  });

  test('null, absent and a blank text stamp alike (they all read "not stated")', () => {
    expect(stampWith({ department: null })).toBe(stampWith({ department: '' }));
    expect(stampWith({ salary: null })).toBe(stampWith({ salary: '  ' }));
    expect(stampWith({ type: { id: '', name: 'Full-Time' } })).toBe(stampWith({ type: { name: 'Full-Time' } }));
    expect(stampWith({ type: null })).toBe(stampWith({ omit: ['type'] }));
    expect(stampWith({ location: locationOf(1, { is_remote: null }), locations: [locationOf(1, { is_remote: null })] })).toBe(
      stampWith({ location: locationOf(1, { is_remote: 'true' }), locations: [locationOf(1, { is_remote: 'true' })] }),
    );
  });

  test('a change in a field the list shows but the stamp does not cover leaves it unchanged (unstamped: type.name, friendly_id, company, location.name/primary/streetAddress, remote_details, an unknown key)', () => {
    expect(stampWith({ type: { id: 'fullTime', name: 'Part-Time' } })).toBe(base.revision);
    expect(stampWith({ extra: { friendly_id: 'another-friendly-id' } })).toBe(base.revision);
    expect(stampWith({ extra: { company: { name: 'Other', logo_url: null, friendly_id: 'other', isMultipleLocationsEnabled: false } } })).toBe(base.revision);
    expect(stampWith({ extra: { remote_details: { value: 'hybrid', label: 'Hybrid' } } })).toBe(base.revision);
    expect(stampWith({ extra: { somethingNew: 'x' } })).toBe(base.revision);
    expect(stampWith({ location: locationOf(1, { name: 'Another name', primary: false, streetAddress: { custom: 'X' } }), locations: [locationOf(1, { name: 'Another name', primary: false, streetAddress: { custom: 'X' } })] })).toBe(base.revision);
  });

  test('every field is joined as JSON, so no two different items collide by sliding text across a boundary', () => {
    expect(stampWith({ department: 'a', salary: 'bc' })).not.toBe(stampWith({ department: 'ab', salary: 'c' }));
    expect(stampWith({ department: 'a"', salary: 'b' })).not.toBe(stampWith({ department: 'a', salary: '"b' }));
  });
});

describe('the bytes: strict UTF-8, one byte order mark', () => {
  const encoder = new TextEncoder();
  const body = boardOf(1);

  test('valid UTF-8 (a 4-byte emoji and an accented title)', () => {
    const parsed = parseFeedBytes(encoder.encode(feedOf([postingOf(1, { name: 'Diseñador 👋' })])), HOST);
    expect(parsed.kind === 'ok' && parsed.value.postings[0]?.name).toBe('Diseñador 👋');
  });

  test('bytes that are not valid UTF-8 are malformed (never a replacement character), with no value in the message', () => {
    const bytes = new Uint8Array([...encoder.encode('[{"name":"K'), 0xf6, ...encoder.encode('ln"}]')]);
    expect(parseFeedBytes(bytes, HOST)).toEqual({ kind: 'malformed', message: 'the body is not valid UTF-8' });
  });

  test('one leading byte order mark is stripped, two are not JSON', () => {
    const bom = [0xef, 0xbb, 0xbf];
    expect(parseFeedBytes(new Uint8Array([...bom, ...encoder.encode(body)]), HOST).kind).toBe('ok');
    expect(parseFeedBytes(new Uint8Array([...bom, ...bom, ...encoder.encode(body)]), HOST).kind).toBe('malformed');
  });

  test('an ArrayBuffer and a Uint8Array read the same', () => {
    const bytes = encoder.encode(body);
    expect(parseFeedBytes(bytes.buffer as ArrayBuffer, HOST)).toEqual(parseFeedBytes(bytes, HOST));
  });
});

describe('generated boards', () => {
  test('postings keep the list order, every field of each is read from its own object', () => {
    const read = postingsOfText(boardOf(5));
    expect(read.map((posting) => posting.name)).toEqual(['Role 1', 'Role 2', 'Role 3', 'Role 4', 'Role 5']);
    expect(read.map((posting) => posting.salary)).toEqual(Array(5).fill('€2,000 / month'));
  });

  test('a host other than the board\'s fails every posting\'s url (the host is the one passed in, never read from the feed)', () => {
    const parsed = parseFeed(boardOf(1), 'other.breezy.hr');
    expect(parsed).toMatchObject({ kind: 'schema_changed', message: expect.stringMatching(/^postings\[0\]\.url is not an https URL on the board's own host/) });
  });
});

