// Row D28b: the BambooHR list and detail parsers (decision 5) and the list stamp (decision 4). Pure; tables of cases in data; every fixture is named in `fixtures/README.md`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { isOpen, listStamp, MAX_POSTINGS, OPEN_STATUS, parseDetail, parseList, STAMP_VERSION, type BambooHrDetail, type BambooHrListItem } from './parse.ts';
import { detailOf, listItem, listOf } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function okValue<T>(result: { kind: string; value?: T; message?: string }): T {
  if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}: ${result.message}`);
  return result.value as T;
}

describe('the real list (2 postings), field by field', () => {
  const list = okValue(parseList(fixture('real-list.json')));

  test('the total is meta.totalCount and the items are the two postings in the feed\'s order', () => {
    expect(list.total).toBe(2);
    expect(list.items.map((item) => item.id)).toEqual(['56', '59']);
  });

  test('posting 56: the place only in atsLocation, nothing in location', () => {
    expect(list.items[0]).toEqual({
      id: '56',
      name: 'Enterprise Customer Success Manager (US)',
      departmentId: '18651',
      departmentLabel: 'Customer Success',
      employmentStatusLabel: 'Full Time',
      employmentType: null,
      city: null,
      state: null,
      atsCountry: 'United States',
      atsState: 'Virginia',
      atsProvince: null,
      atsCity: 'McLean',
      isRemote: null,
      locationType: '1',
      revision: list.items[0].revision,
    });
  });

  test('posting 59: the place only in location, atsLocation all null', () => {
    expect(list.items[1]).toEqual({
      id: '59',
      name: 'Financial Controller',
      departmentId: '18649',
      departmentLabel: 'Finance',
      employmentStatusLabel: 'Full Time',
      employmentType: null,
      city: 'London',
      state: 'Greater London',
      atsCountry: null,
      atsState: null,
      atsProvince: null,
      atsCity: null,
      isRemote: null,
      locationType: '2',
      revision: list.items[1].revision,
    });
  });
});

describe('parseList: what is a list, what is malformed and what is a schema change (decision 5)', () => {
  const CASES: readonly { readonly name: string; readonly text: string; readonly kind: 'ok' | 'malformed' | 'schema_changed'; readonly message?: string; readonly items?: number; readonly total?: number }[] = [
    { name: 'the real list', text: fixture('real-list.json'), kind: 'ok', items: 2, total: 2 },
    { name: 'an empty board (totalCount 0, result [])', text: fixture('synthetic-list-empty.json'), kind: 'ok', items: 0, total: 0 },
    { name: 'the same, from the second fixture', text: fixture('synthetic-list-empty-total-0.json'), kind: 'ok', items: 0, total: 0 },
    // the parser reports the total; the ADAPTER compares it with the number of items (a mismatch is incomplete, never healthy)
    { name: 'totalCount 2 with one item (read as it is: the adapter judges the mismatch)', text: fixture('synthetic-list-total-too-high.json'), kind: 'ok', items: 1, total: 2 },
    { name: 'totalCount 1 with two items', text: fixture('synthetic-list-total-too-low.json'), kind: 'ok', items: 2, total: 1 },
    { name: 'truncated JSON', text: fixture('synthetic-list-truncated.json'), kind: 'malformed', message: 'the list body is not valid JSON' },
    { name: 'an HTML page', text: fixture('synthetic-list-html-200.html'), kind: 'malformed', message: 'the list body is not valid JSON' },
    { name: 'an XML document', text: fixture('synthetic-list-xml-200.xml'), kind: 'malformed', message: 'the list body is not valid JSON' },
    { name: 'an empty body', text: '', kind: 'malformed', message: 'the list body is not valid JSON' },
    { name: 'a bare array: never zero jobs', text: fixture('synthetic-list-bare-array.json'), kind: 'schema_changed', message: 'the list body is not an object' },
    { name: 'JSON null', text: 'null', kind: 'schema_changed', message: 'the list body is not an object' },
    { name: 'a JSON string', text: '"[]"', kind: 'schema_changed', message: 'the list body is not an object' },
    { name: 'no meta', text: fixture('synthetic-list-no-meta.json'), kind: 'schema_changed', message: 'the list body has no meta object' },
    { name: 'meta an array', text: JSON.stringify({ meta: [], result: [] }), kind: 'schema_changed', message: 'the list body has no meta object' },
    { name: 'totalCount a string', text: fixture('synthetic-list-total-string.json'), kind: 'schema_changed', message: 'meta.totalCount is not a non-negative integer' },
    { name: 'totalCount negative', text: fixture('synthetic-list-total-negative.json'), kind: 'schema_changed', message: 'meta.totalCount is not a non-negative integer' },
    { name: 'totalCount a fraction', text: fixture('synthetic-list-total-fraction.json'), kind: 'schema_changed', message: 'meta.totalCount is not a non-negative integer' },
    { name: 'totalCount absent', text: JSON.stringify({ meta: {}, result: [] }), kind: 'schema_changed', message: 'meta.totalCount is not a non-negative integer' },
    { name: 'no result', text: fixture('synthetic-list-no-result.json'), kind: 'schema_changed', message: 'the list body has no result array' },
    { name: 'result null', text: fixture('synthetic-list-result-null.json'), kind: 'schema_changed', message: 'the list body has no result array' },
    { name: 'result an object', text: JSON.stringify({ meta: { totalCount: 0 }, result: {} }), kind: 'schema_changed', message: 'the list body has no result array' },
    { name: 'an item that is not an object', text: JSON.stringify({ meta: { totalCount: 1 }, result: ['56'] }), kind: 'schema_changed', message: 'result[0] is not an object' },
    { name: 'a repeated id', text: fixture('synthetic-list-duplicate-id.json'), kind: 'schema_changed', message: 'result[1].id repeats the id of an earlier posting' },
    { name: 'an item with no id', text: fixture('synthetic-list-missing-id.json'), kind: 'schema_changed', message: 'result[1].id is not a non-blank string' },
    { name: 'a numeric id', text: fixture('synthetic-list-numeric-id.json'), kind: 'schema_changed', message: 'result[1].id is not a non-blank string' },
    { name: 'a blank id', text: fixture('synthetic-list-blank-id.json'), kind: 'schema_changed', message: 'result[1].id is not a non-blank string' },
    { name: 'an id of .. (would normalise the detail path)', text: JSON.stringify(listOf([listItem(1, { id: '..' })])), kind: 'schema_changed', message: 'result[0].id is not an id of letters, digits, "_" or "-"' },
    { name: 'an id with a slash', text: JSON.stringify(listOf([listItem(1, { id: 'a/b' })])), kind: 'schema_changed', message: 'result[0].id is not an id of letters, digits, "_" or "-"' },
    { name: 'ids of letters, digits, "_" and "-" are accepted (12 hex and numeric real shapes included)', text: JSON.stringify(listOf([listItem(1, { id: '11ae0295dd26' }), listItem(2, { id: 'a_B-9' }), listItem(3, { id: '56' })])), kind: 'ok', items: 3, total: 3 },
    { name: 'an item with no name', text: fixture('synthetic-list-missing-name.json'), kind: 'schema_changed', message: 'result[1].jobOpeningName is not a non-blank string' },
    { name: 'a blank name', text: fixture('synthetic-list-blank-name.json'), kind: 'schema_changed', message: 'result[1].jobOpeningName is not a non-blank string' },
    { name: 'departmentLabel a number', text: JSON.stringify(listOf([listItem(1, { departmentLabel: 7 })])), kind: 'schema_changed', message: 'result[0].departmentLabel is not a string' },
    { name: 'employmentStatusLabel an object', text: JSON.stringify(listOf([listItem(1, { employmentStatusLabel: {} })])), kind: 'schema_changed', message: 'result[0].employmentStatusLabel is not a string' },
    { name: 'employmentType a number', text: JSON.stringify(listOf([listItem(1, { employmentType: 3 })])), kind: 'schema_changed', message: 'result[0].employmentType is not a string' },
    { name: 'location a string', text: JSON.stringify(listOf([listItem(1, { location: 'Berlin' })])), kind: 'schema_changed', message: 'result[0].location is not an object' },
    { name: 'location.city a number', text: JSON.stringify(listOf([listItem(1, { location: { city: 5, state: null } })])), kind: 'schema_changed', message: 'result[0].location.city is not a string' },
    { name: 'atsLocation an array', text: JSON.stringify(listOf([listItem(1, { atsLocation: [] })])), kind: 'schema_changed', message: 'result[0].atsLocation is not an object' },
    { name: 'atsLocation.country a boolean', text: JSON.stringify(listOf([listItem(1, { atsLocation: { country: true } })])), kind: 'schema_changed', message: 'result[0].atsLocation.country is not a string' },
    { name: 'location and atsLocation null or absent are fine', text: JSON.stringify(listOf([{ id: '1', jobOpeningName: 'Role', location: null }])), kind: 'ok', items: 1, total: 1 },
    { name: 'unknown extra keys are ignored on purpose', text: JSON.stringify({ meta: { totalCount: 1, page: 1 }, result: [listItem(1, { somethingNew: { a: 1 } })], extra: true }), kind: 'ok', items: 1, total: 1 },
  ];

  test.each(CASES)('$name', ({ text, kind, message, items, total }) => {
    const result = parseList(text);
    expect(result.kind).toBe(kind);
    if (result.kind === 'ok') {
      expect(result.value.items).toHaveLength(items as number);
      expect(result.value.total).toBe(total);
    } else {
      expect(result.message).toBe(message);
    }
  });

  test('a message names the path and never quotes a value of the feed', () => {
    for (const bad of [{ departmentLabel: 'CANARY-7f3a' as unknown as number }, { location: 'CANARY-7f3a' }, { id: { x: 'CANARY-7f3a' } }, { jobOpeningName: ['CANARY-7f3a'] }]) {
      const result = parseList(JSON.stringify(listOf([listItem(1, bad)])));
      if (result.kind === 'ok') continue; // a string where a string is wanted is fine
      expect(result.message, JSON.stringify(bad)).not.toContain('CANARY');
    }
  });
});

describe('MAX_POSTINGS: a list over the cap is a schema change, never healthy and never stored', () => {
  const items = (count: number) => Array.from({ length: count }, (_, i) => listItem(i + 1));

  test('the cap is 1,000', () => {
    expect(MAX_POSTINGS).toBe(1_000);
  });

  test('a list of exactly MAX_POSTINGS is read; one more is schema_changed and the message gives the two numbers', () => {
    expect(okValue(parseList(JSON.stringify(listOf(items(MAX_POSTINGS))))).items).toHaveLength(MAX_POSTINGS);
    const over = parseList(JSON.stringify(listOf(items(MAX_POSTINGS + 1))));
    expect(over).toEqual({ kind: 'schema_changed', message: 'the result array holds 1001 postings, more than the 1000 this adapter reads' });
  });

  test('the cap is checked before any item is read (an invalid item past the cap changes nothing)', () => {
    const body = JSON.stringify({ meta: { totalCount: 5_000 }, result: [...items(MAX_POSTINGS), 'not an object'] });
    expect(parseList(body)).toMatchObject({ kind: 'schema_changed', message: expect.stringContaining('1001 postings') });
  });
});

describe('isRemote, locationType, departmentId and employmentType as read from the list (decision 7)', () => {
  const one = (change: Record<string, unknown>): BambooHrListItem => okValue(parseList(JSON.stringify(listOf([listItem(1, change)])))).items[0];

  test.each([
    { name: 'true', value: true, expected: true },
    { name: 'false', value: false, expected: false },
    { name: 'null', value: null, expected: null },
    { name: 'a string "true" (UNVERIFIED: never read as true)', value: 'true', expected: null },
    { name: 'the number 1', value: 1, expected: null },
    { name: 'an object', value: {}, expected: null },
    { name: 'an array', value: [true], expected: null },
  ])('isRemote $name is $expected', ({ value, expected }) => {
    expect(one({ isRemote: value }).isRemote).toBe(expected);
  });

  test('isRemote absent is null', () => {
    const item = { ...listItem(1) };
    delete item.isRemote;
    expect(okValue(parseList(JSON.stringify(listOf([item])))).items[0].isRemote).toBeNull();
  });

  test.each([
    { value: '1', expected: '1' },
    { value: '2', expected: '2' },
    { value: 1, expected: '1' },
    { value: null, expected: null },
    { value: '', expected: null },
    { value: '  ', expected: null },
    { value: true, expected: null },
    { value: {}, expected: null },
  ])('locationType $value is $expected', ({ value, expected }) => {
    expect(one({ locationType: value }).locationType).toBe(expected);
  });

  test('departmentId is text, from a string or a number', () => {
    expect(one({ departmentId: '18651' }).departmentId).toBe('18651');
    expect(one({ departmentId: 18651 }).departmentId).toBe('18651');
    expect(one({ departmentId: null }).departmentId).toBeNull();
  });

  test('employmentType: a non-blank string is kept verbatim, a blank one is null', () => {
    expect(one({ employmentType: 'Contract' }).employmentType).toBe('Contract');
    expect(one({ employmentType: '   ' }).employmentType).toBeNull();
    expect(one({ employmentType: '' }).employmentType).toBeNull();
    expect(one({ employmentType: null }).employmentType).toBeNull();
  });
});

describe('the list stamp (decision 4): ats_revision, never null, one field at a time', () => {
  const base = okValue(parseList(JSON.stringify(listOf([listItem(1)])))).items[0];
  const stampOf = (change: Record<string, unknown>): string => okValue(parseList(JSON.stringify(listOf([listItem(1, change)])))).items[0].revision;

  test('the stamp is versioned, short and never blank', () => {
    expect(STAMP_VERSION).toBe('b1');
    expect(base.revision).toMatch(/^b1:[0-9a-z]+:[0-9a-f]{16}$/);
    expect(base.revision.length).toBeGreaterThanOrEqual(3);
    expect(base.revision.length).toBeLessThanOrEqual(40);
    expect(base.revision).toBe(listStamp(base));
  });

  test('the same item is the same stamp; the stamp does not depend on the order of the items or on their neighbours', () => {
    expect(stampOf({})).toBe(base.revision);
    const two = okValue(parseList(JSON.stringify(listOf([listItem(2), listItem(1)])))).items;
    expect(two.find((item) => item.id === '101')?.revision).toBe(base.revision);
  });

  test('the two real postings have these stamps (pinned: a change here orphans every stored revision)', () => {
    const list = okValue(parseList(fixture('real-list.json')));
    expect(list.items.map((item) => item.revision)).toEqual(PINNED_REAL_STAMPS);
  });

  // The 14 stamped fields. A change in each of them flips the stamp.
  const STAMPED: readonly { readonly field: string; readonly change: Record<string, unknown> }[] = [
    { field: 'id', change: { id: '777' } },
    { field: 'jobOpeningName', change: { jobOpeningName: 'Another title' } },
    { field: 'departmentId', change: { departmentId: '99999' } },
    { field: 'departmentLabel', change: { departmentLabel: 'Design' } },
    { field: 'employmentStatusLabel', change: { employmentStatusLabel: 'Part Time' } },
    { field: 'employmentType', change: { employmentType: 'Contract' } },
    { field: 'location.city', change: { location: { city: 'Hamburg', state: 'Berlin' } } },
    { field: 'location.state', change: { location: { city: 'Berlin', state: 'Hamburg' } } },
    { field: 'atsLocation.country', change: { atsLocation: { country: 'Germany', state: null, province: null, city: null } } },
    { field: 'atsLocation.state', change: { atsLocation: { country: null, state: 'Bavaria', province: null, city: null } } },
    { field: 'atsLocation.province', change: { atsLocation: { country: null, state: null, province: 'Ontario', city: null } } },
    { field: 'atsLocation.city', change: { atsLocation: { country: null, state: null, province: null, city: 'Munich' } } },
    { field: 'isRemote true', change: { isRemote: true } },
    { field: 'isRemote false', change: { isRemote: false } },
    { field: 'locationType', change: { locationType: '3' } },
  ];

  test.each(STAMPED)('a change in $field changes the stamp', ({ change }) => {
    expect(stampOf(change)).not.toBe(base.revision);
  });

  test('the stamps of all the single changes are pairwise different (no two fields collapse into one)', () => {
    const stamps = STAMPED.map(({ change }) => stampOf(change));
    expect(new Set([...stamps, base.revision]).size).toBe(STAMPED.length + 1);
  });

  test('null, absent and a blank text stamp alike (they all read "not stated")', () => {
    expect(stampOf({ departmentLabel: null })).toBe(stampOf({ departmentLabel: '  ' }));
    expect(stampOf({ employmentType: null })).toBe(stampOf({ employmentType: '' }));
    expect(stampOf({ isRemote: null })).toBe(stampOf({ isRemote: 'true' })); // any value but a boolean is "not stated"
  });

  test('a change in a field the list shows but the stamp does not cover leaves it unchanged (unstamped: an unknown key, a postal code)', () => {
    expect(stampOf({ somethingNew: 'x', jobCategoryId: '7', postedHint: '2026-01-01' })).toBe(base.revision);
    expect(stampOf({ location: { city: 'Berlin', state: 'Berlin', postalCode: '10115' } })).toBe(base.revision);
  });

  test('every field is joined as JSON, so no two different items collide by sliding text across a boundary', () => {
    expect(stampOf({ departmentLabel: 'a', employmentStatusLabel: 'bc' })).not.toBe(stampOf({ departmentLabel: 'ab', employmentStatusLabel: 'c' }));
    expect(stampOf({ departmentLabel: 'a"', employmentStatusLabel: 'b' })).not.toBe(stampOf({ departmentLabel: 'a', employmentStatusLabel: '"b' }));
  });
});

/** The stamps of the two real postings, computed once from the real list and written here. */
const PINNED_REAL_STAMPS: readonly string[] = ['b1:3z:fa3608a5bd60c86d', 'b1:2z:dedd4e12a18dc058'];

describe('the real details, field by field', () => {
  test('posting 56: the country only in atsLocation', () => {
    const detail = okValue(parseDetail(fixture('real-detail-56.json')));
    expect(detail).toMatchObject({
      status: 'Open',
      name: 'Enterprise Customer Success Manager (US)',
      shareUrl: 'https://avolution.bamboohr.com/careers/56',
      departmentLabel: 'Customer Success',
      employmentStatusLabel: 'Full Time',
      city: null,
      addressCountry: null,
      atsCity: 'McLean',
      atsCountry: 'United States',
      datePosted: '2026-10-22',
    });
    expect(detail.descriptionText).toContain('Avolution builds ABACUS');
    expect(detail.descriptionText).not.toContain('<');
  });

  test('posting 59: the country only in location.addressCountry', () => {
    const detail = okValue(parseDetail(fixture('real-detail-59.json')));
    expect(detail).toMatchObject({
      status: 'Open',
      name: 'Financial Controller',
      shareUrl: 'https://avolution.bamboohr.com/careers/59',
      departmentLabel: 'Finance',
      employmentStatusLabel: 'Full Time',
      city: 'London',
      addressCountry: 'United Kingdom',
      atsCity: null,
      atsCountry: null,
      datePosted: '2026-12-18',
    });
    expect(detail.descriptionText.length).toBeGreaterThan(1_000);
  });

  test('the application form is never read: nothing of it reaches the parsed detail, and the form of a real detail is not in it', () => {
    const real56 = fixture('real-detail-56.json');
    expect(real56).toContain('"formFields"');
    const text = JSON.stringify(okValue(parseDetail(real56)));
    for (const formWord of ['formFields', 'isRequired', 'First Name', 'streetAddress']) expect(text, formWord).not.toContain(formWord);
    const canary = JSON.stringify(okValue(parseDetail(fixture('synthetic-detail-form-canary.json'))));
    for (const word of ['CANARY-FORM-FIELD-7f3a', 'CANARY-FORM-VALUE-91c2', 'CANARY-MIN-EXPERIENCE-5d8e']) expect(canary, word).not.toContain(word);
  });
});

describe('parseDetail: what is a detail, what is malformed and what is a schema change (decision 5)', () => {
  const CASES: readonly { readonly name: string; readonly text: string; readonly kind: 'ok' | 'malformed' | 'schema_changed'; readonly message?: string; readonly check?: (value: BambooHrDetail) => void }[] = [
    { name: 'truncated JSON', text: fixture('real-detail-56.json').slice(0, 900), kind: 'malformed', message: 'the detail body is not valid JSON' },
    { name: 'an HTML page', text: fixture('synthetic-list-html-200.html'), kind: 'malformed', message: 'the detail body is not valid JSON' },
    { name: 'the vendor\'s 404 body is not a detail', text: fixture('real-detail-404.json'), kind: 'schema_changed', message: 'the detail body has no result object' },
    { name: 'a bare array', text: fixture('synthetic-detail-bare-array.json'), kind: 'schema_changed', message: 'the detail body is not an object' },
    { name: 'JSON null', text: 'null', kind: 'schema_changed', message: 'the detail body is not an object' },
    { name: 'no result', text: fixture('synthetic-detail-no-result.json'), kind: 'schema_changed', message: 'the detail body has no result object' },
    { name: 'no jobOpening', text: fixture('synthetic-detail-no-job-opening.json'), kind: 'schema_changed', message: 'result.jobOpening is not an object' },
    { name: 'jobOpening an array', text: JSON.stringify({ result: { jobOpening: [] } }), kind: 'schema_changed', message: 'result.jobOpening is not an object' },
    { name: 'no status', text: fixture('synthetic-detail-status-missing.json'), kind: 'schema_changed', message: 'result.jobOpening.jobOpeningStatus is not a non-blank string' },
    { name: 'a blank status', text: fixture('synthetic-detail-status-blank.json'), kind: 'schema_changed', message: 'result.jobOpening.jobOpeningStatus is not a non-blank string' },
    { name: 'a numeric status', text: JSON.stringify(detailOf(listItem(1), { jobOpeningStatus: 1 })), kind: 'schema_changed', message: 'result.jobOpening.jobOpeningStatus is not a non-blank string' },
    { name: 'a description that is null', text: fixture('synthetic-detail-description-null.json'), kind: 'schema_changed', message: 'result.jobOpening.description is not a string' },
    { name: 'no description key', text: fixture('synthetic-detail-description-absent.json'), kind: 'schema_changed', message: 'result.jobOpening.description is not a string' },
    { name: 'a description that is only NUL and U+FFFD', text: fixture('synthetic-detail-description-unusable.json'), kind: 'schema_changed', message: 'result.jobOpening.description has text but none of it is usable (only NUL, lone surrogates or U+FFFD)' },
    { name: 'location a string', text: fixture('synthetic-detail-location-string.json'), kind: 'schema_changed', message: 'result.jobOpening.location is not an object' },
    { name: 'departmentLabel a number', text: fixture('synthetic-detail-department-number.json'), kind: 'schema_changed', message: 'result.jobOpening.departmentLabel is not a string' },
    { name: 'jobOpeningName a number', text: JSON.stringify(detailOf(listItem(1), { jobOpeningName: 5 })), kind: 'schema_changed', message: 'result.jobOpening.jobOpeningName is not a string' },
    { name: 'atsLocation.city a number', text: JSON.stringify(detailOf(listItem(1), { atsLocation: { city: 5 } })), kind: 'schema_changed', message: 'result.jobOpening.atsLocation.city is not a string' },
    { name: 'a markup-only description is a confirmed empty one', text: fixture('synthetic-detail-description-markup-only.json'), kind: 'ok', check: (value) => expect(value.descriptionText).toBe('') },
    { name: 'an empty-string description is a confirmed empty one', text: fixture('synthetic-detail-description-empty-string.json'), kind: 'ok', check: (value) => expect(value.descriptionText).toBe('') },
    { name: 'a status in upper case is open', text: fixture('synthetic-detail-status-upper-case.json'), kind: 'ok', check: (value) => expect(isOpen(value.status)).toBe(true) },
    { name: 'a closed posting is read as closed (the status only)', text: fixture('synthetic-detail-closed.json'), kind: 'ok', check: (value) => expect(value).toMatchObject({ status: 'Closed', name: null, shareUrl: null, descriptionText: '', datePosted: null }) },
    { name: 'a closed posting with a null description and a null location still parses (it is never built, so the rest is not read)', text: fixture('synthetic-detail-closed-minimal.json'), kind: 'ok', check: (value) => expect(value.status).toBe('closed') },
    { name: 'a null name is no name (the mapping falls back to the list\'s)', text: fixture('synthetic-detail-name-null.json'), kind: 'ok', check: (value) => expect(value.name).toBeNull() },
    { name: 'blank labels are null', text: fixture('synthetic-detail-labels-blank.json'), kind: 'ok', check: (value) => expect(value).toMatchObject({ departmentLabel: null, employmentStatusLabel: null }) },
    { name: 'a filled compensation is never read', text: fixture('synthetic-detail-compensation-filled.json'), kind: 'ok', check: (value) => expect(JSON.stringify(value)).not.toMatch(/50000|70000|USD/) },
    { name: 'the post date of any shape is kept as written (the mapping judges it)', text: fixture('synthetic-detail-date-malformed.json'), kind: 'ok', check: (value) => expect(value.datePosted).toBe('22/10/2026') },
    { name: 'a null post date', text: fixture('synthetic-detail-date-null.json'), kind: 'ok', check: (value) => expect(value.datePosted).toBeNull() },
    { name: 'a post date that is not text is no date', text: JSON.stringify(detailOf(listItem(1), { datePosted: 20261022 })), kind: 'ok', check: (value) => expect(value.datePosted).toBeNull() },
    { name: 'unknown extra keys are ignored on purpose', text: JSON.stringify(detailOf(listItem(1), { somethingNew: { a: 1 } }, { extra: 1 })), kind: 'ok' },
  ];

  test.each(CASES)('$name', ({ text, kind, message, check }) => {
    const result = parseDetail(text);
    expect(result.kind).toBe(kind);
    if (result.kind === 'ok') check?.(result.value);
    else expect(result.message).toBe(message);
  });

  test('a description over 100,000 characters is cut to the shared limit', () => {
    const description = `<p>${'word '.repeat(60_000)}</p>`;
    expect(description.length).toBeGreaterThan(300_000);
    const detail = okValue(parseDetail(JSON.stringify(detailOf(listItem(1), { description }))));
    expect(detail.descriptionText.length).toBeLessThanOrEqual(100_000);
    expect(detail.descriptionText.length).toBeGreaterThan(99_000);
  });

  test('the open status is the word "open" without case and without surrounding white space; every other word is not open', () => {
    expect(OPEN_STATUS).toBe('open');
    for (const status of ['Open', 'open', 'OPEN', ' Open ']) expect(isOpen(status), status).toBe(true);
    for (const status of ['Closed', 'Draft', 'Filled', 'Opened', 'Not open', 'Reopen', '']) expect(isOpen(status), status).toBe(false);
  });

  test('a message never quotes a value of the feed', () => {
    const result = parseDetail(JSON.stringify(detailOf(listItem(1), { departmentLabel: { v: 'CANARY-7f3a' } })));
    expect(result.kind).toBe('schema_changed');
    if (result.kind !== 'ok') expect(result.message).not.toContain('CANARY');
  });
});
