// Row D8a: the pure parser (every schema rule of the Lead's decision 2) on the real captures and on
// synthetic failures. Messages name a path and an index and never a value.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseBoard } from './parse.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const realBoard = JSON.parse(fixture('real-postings.json')) as Record<string, unknown>[];

/** The first real posting with `change` applied to a deep copy, as a one-posting board. */
function oneWith(change: (posting: Record<string, unknown>) => void): string {
  const copy = JSON.parse(JSON.stringify(realBoard[0])) as Record<string, unknown>;
  change(copy);
  return JSON.stringify([copy]);
}
const DESCRIPTION_FIELDS = ['description', 'descriptionPlain', 'opening', 'openingPlain', 'additional', 'additionalPlain', 'descriptionBody', 'descriptionBodyPlain'] as const;
const categoriesOf = (posting: Record<string, unknown>) => posting.categories as Record<string, unknown>;

describe('parseBoard: the real capture', () => {
  test('4 postings, every field read', () => {
    const parsed = parseBoard(fixture('real-postings.json'));
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.value).toHaveLength(4);
    const first = parsed.value[0];
    expect(first).toMatchObject({
      id: '6ed76ce8-4156-4b60-b120-403538bd66cd',
      title: 'Administrative Business Partner',
      hostedUrl: 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
      applyUrl: 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply',
      createdAt: new Date(1786469891368),
      location: 'Singapore, Singapore',
      allLocations: ['Singapore, Singapore'],
      team: 'Administrative',
      department: null,
      commitment: 'Full-time',
      workplaceType: 'hybrid',
    });
    expect(first.lists).toHaveLength(2);
    expect(first.lists[0].text).toBe('Administrative Business Partner (Foundry)');
    expect(first.descriptionPlain).toContain('A World-Changing Company');
    expect(first.additionalPlain).not.toBeNull();
  });

  test('the title is verbatim', () => {
    const parsed = parseBoard(fixture('real-postings.json'));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value.map((posting) => posting.title)).toEqual(realBoard.map((posting) => posting.text));
  });

  test('the empty board is valid', () => {
    expect(parseBoard(fixture('synthetic-empty.json'))).toEqual({ kind: 'ok', value: [] });
  });

  test('unknown keys are ignored: a field Lever adds must not fail the board', () => {
    const parsed = parseBoard(oneWith((posting) => {
      posting.somethingNew = { a: 1 };
      posting.salaryRange = { currency: 'EUR', min: 1, max: 2, interval: 'per-year-salary' };
      categoriesOf(posting).level = 'senior';
    }));
    expect(parsed.kind).toBe('ok');
  });
});

type Case = readonly [name: string, body: string, kind: 'malformed' | 'schema_changed', message: RegExp];

const FAILURES: readonly Case[] = [
  ['not JSON: an HTML page', fixture('synthetic-html-200.html'), 'malformed', /not valid JSON/],
  ['not JSON: a truncated body', fixture('synthetic-truncated.json'), 'malformed', /not valid JSON/],
  ['not JSON: an empty body', '', 'malformed', /not valid JSON/],
  ['the root is an object', fixture('synthetic-schema-object-root.json'), 'schema_changed', /body is not an array/],
  ['{"ok":false,...} under a 200 is a schema change, not a not-found', fixture('synthetic-schema-ok-false-200.json'), 'schema_changed', /body is not an array/],
  ['the root is null', 'null', 'schema_changed', /body is not an array/],
  ['the root is a string', '"[]"', 'schema_changed', /body is not an array/],
  ['an entry that is a string', '["x"]', 'schema_changed', /^postings\[0\] is not an object$/],
  ['an entry that is an array', '[[]]', 'schema_changed', /^postings\[0\] is not an object$/],
  ['an entry that is null', '[null]', 'schema_changed', /^postings\[0\] is not an object$/],
  ['a posting without id', fixture('synthetic-schema-posting-without-id.json'), 'schema_changed', /^postings\[0\]\.id is not a non-blank string$/],
  ['an id that is a number', oneWith((p) => (p.id = 5)), 'schema_changed', /\.id is not a non-blank string/],
  ['an id that is blank', oneWith((p) => (p.id = '  ')), 'schema_changed', /\.id is not a non-blank string/],
  ['no text', oneWith((p) => delete p.text), 'schema_changed', /\.text is not a non-blank string/],
  ['a text that is blank', oneWith((p) => (p.text = ' \t')), 'schema_changed', /\.text is not a non-blank string/],
  ['a text that is a number', oneWith((p) => (p.text = 7)), 'schema_changed', /\.text is not a non-blank string/],
  ['no hostedUrl', oneWith((p) => delete p.hostedUrl), 'schema_changed', /\.hostedUrl is not a string/],
  ['a hostedUrl that is null', oneWith((p) => (p.hostedUrl = null)), 'schema_changed', /\.hostedUrl is not a string/],
  ['no applyUrl', oneWith((p) => delete p.applyUrl), 'schema_changed', /\.applyUrl is not a string/],
  ['an applyUrl that is an object', oneWith((p) => (p.applyUrl = {})), 'schema_changed', /\.applyUrl is not a string/],
  ['no createdAt', oneWith((p) => delete p.createdAt), 'schema_changed', /\.createdAt is not a non-negative integer/],
  ['createdAt as a string', fixture('synthetic-schema-created-at-string.json'), 'schema_changed', /^postings\[0\]\.createdAt is not a non-negative integer$/],
  ['createdAt as a float', fixture('synthetic-schema-created-at-float.json'), 'schema_changed', /^postings\[0\]\.createdAt is not a non-negative integer$/],
  ['createdAt negative', oneWith((p) => (p.createdAt = -1)), 'schema_changed', /\.createdAt is not a non-negative integer/],
  ['createdAt null', oneWith((p) => (p.createdAt = null)), 'schema_changed', /\.createdAt is not a non-negative integer/],
  ['createdAt past the range of a date (8.64e15 + 1)', oneWith((p) => (p.createdAt = 8_640_000_000_000_001)), 'schema_changed', /\.createdAt is not a date/],
  ['createdAt that is infinite (1e999 in JSON)', '[{"id":"a","text":"t","hostedUrl":"u","applyUrl":"u","createdAt":1e999,"categories":{}}]', 'schema_changed', /\.createdAt is not a non-negative integer/],
  ['no categories', oneWith((p) => delete p.categories), 'schema_changed', /\.categories is not an object/],
  ['categories as an array', oneWith((p) => (p.categories = [])), 'schema_changed', /\.categories is not an object/],
  ['categories as null', oneWith((p) => (p.categories = null)), 'schema_changed', /\.categories is not an object/],
  ['categories.location as a number', oneWith((p) => (categoriesOf(p).location = 1)), 'schema_changed', /\.categories\.location is not a string/],
  ['categories.team as an array', oneWith((p) => (categoriesOf(p).team = ['x'])), 'schema_changed', /\.categories\.team is not a string/],
  ['categories.commitment as an object', oneWith((p) => (categoriesOf(p).commitment = {})), 'schema_changed', /\.categories\.commitment is not a string/],
  ['categories.department as a boolean', oneWith((p) => (categoriesOf(p).department = true)), 'schema_changed', /\.categories\.department is not a string/],
  ['categories.allLocations as a string', oneWith((p) => (categoriesOf(p).allLocations = 'Berlin')), 'schema_changed', /\.categories\.allLocations is not an array/],
  ['categories.allLocations with a number inside', oneWith((p) => (categoriesOf(p).allLocations = ['a', 2])), 'schema_changed', /\.categories\.allLocations\[1\] is not a string/],
  ['workplaceType as a number', oneWith((p) => (p.workplaceType = 1)), 'schema_changed', /\.workplaceType is not a string/],
  ...['description', 'descriptionPlain', 'opening', 'openingPlain', 'additional', 'additionalPlain', 'descriptionBody', 'descriptionBodyPlain'].map(
    (field): Case => [`${field} as a number`, oneWith((p) => (p[field] = 3)), 'schema_changed', new RegExp(`\\.${field} is not a string`)],
  ),
  ['lists not an array', fixture('synthetic-schema-lists-not-array.json'), 'schema_changed', /^postings\[0\]\.lists is not an array$/],
  ['a list that is a string', oneWith((p) => (p.lists = ['x'])), 'schema_changed', /\.lists\[0\] is not an object/],
  ['a list text that is a number', oneWith((p) => (p.lists = [{ text: 1, content: '<li>a</li>' }])), 'schema_changed', /\.lists\[0\]\.text is not a string/],
  ['a list content that is an array', oneWith((p) => (p.lists = [{ text: 'a', content: [] }])), 'schema_changed', /\.lists\[0\]\.content is not a string/],
  // D8a-2: absent is fine, null is a feed change (a null must never read as an erased description).
  ['categories.allLocations null', oneWith((p) => (categoriesOf(p).allLocations = null)), 'schema_changed', /^postings\[0\]\.categories\.allLocations is not an array$/],
  ['categories.allLocations with a null inside', oneWith((p) => (categoriesOf(p).allLocations = ['a', null])), 'schema_changed', /^postings\[0\]\.categories\.allLocations\[1\] is not a string$/],
  ['lists null', oneWith((p) => (p.lists = null)), 'schema_changed', /^postings\[0\]\.lists is not an array$/],
  ['a null list item', oneWith((p) => (p.lists = [{ text: 'a', content: '<li>a</li>' }, null])), 'schema_changed', /^postings\[0\]\.lists\[1\] is not an object$/],
  ['a list text that is null', oneWith((p) => (p.lists = [{ text: null, content: '<li>a</li>' }])), 'schema_changed', /^postings\[0\]\.lists\[0\]\.text is not a string$/],
  ['a list content that is null', oneWith((p) => (p.lists = [{ text: 'a' }, { text: 'b', content: null }])), 'schema_changed', /^postings\[0\]\.lists\[1\]\.content is not a string$/],
  // D8a-4: a date Postgres cannot store is a feed change, named by path.
  ['createdAt at the first millisecond of year 10000', oneWith((p) => (p.createdAt = 253_402_300_800_000)), 'schema_changed', /^postings\[0\]\.createdAt is not a date up to the end of year 9999$/],
  ['createdAt at the largest JavaScript date (8.64e15)', oneWith((p) => (p.createdAt = 8_640_000_000_000_000)), 'schema_changed', /^postings\[0\]\.createdAt is not a date up to the end of year 9999$/],
  ['a repeated id', fixture('synthetic-schema-duplicate-id.json'), 'schema_changed', /^postings\[1\]\.id repeats an earlier posting$/],
];

describe('parseBoard: no description at all (D8b-1)', () => {
  const NONE: ReadonlyArray<readonly [string, (posting: Record<string, unknown>) => void]> = [
    ['no text field and no lists', (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), delete p.lists)],
    ['every text field null and no lists', (p) => (DESCRIPTION_FIELDS.forEach((key) => (p[key] = null)), delete p.lists)],
    ['every text field absent and lists empty', (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), (p.lists = []))],
    ['every text field absent and a list with neither text nor content', (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), (p.lists = [{}]))],
    ['every text field absent and lists of empty objects', (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), (p.lists = [{}, {}]))],
  ];
  test.each(NONE)('%s is schema_changed, naming the posting by index and no value', (_name, change) => {
    const parsed = parseBoard(oneWith(change));
    expect(parsed.kind).toBe('schema_changed');
    if (parsed.kind === 'ok') return;
    expect(parsed.message).toMatch(/^postings\[0\] has no description \(none of description, descriptionPlain, opening, openingPlain, descriptionBody, descriptionBodyPlain, additional, additionalPlain is a string/);
  });

  test('the second posting without a description names index 1', () => {
    const first = JSON.parse(JSON.stringify(realBoard[0])) as Record<string, unknown>;
    const second = JSON.parse(JSON.stringify(realBoard[1])) as Record<string, unknown>;
    first.id = 'a';
    second.id = 'b';
    DESCRIPTION_FIELDS.forEach((key) => delete second[key]);
    delete second.lists;
    expect(parseBoard(JSON.stringify([first, second]))).toMatchObject({ kind: 'schema_changed', message: expect.stringMatching(/^postings\[1\] has no description/) });
  });
});

describe('parseBoard: the failures', () => {
  test.each(FAILURES)('%s', (_name, body, kind, message) => {
    const parsed = parseBoard(body);
    expect(parsed.kind).toBe(kind);
    if (parsed.kind === 'ok') return;
    expect(parsed.message).toMatch(message);
  });

  test('a message names a path and never a value (a hostile value stays out of it)', () => {
    const hostile = 'SECRET-VALUE-<script>';
    const body = oneWith((p) => {
      p.hostedUrl = hostile;
      p.text = hostile;
      categoriesOf(p).location = 5;
      p.createdAt = hostile;
    });
    const parsed = parseBoard(body);
    expect(parsed.kind).toBe('schema_changed');
    if (parsed.kind === 'ok') return;
    expect(parsed.message).not.toContain('SECRET');
    expect(parsed.message).toMatch(/^postings\[0\]\./);
  });

  test('the first problem wins, in posting order', () => {
    const first = JSON.parse(JSON.stringify(realBoard[0])) as Record<string, unknown>;
    const second = JSON.parse(JSON.stringify(realBoard[1])) as Record<string, unknown>;
    first.id = 'a';
    second.id = 'b';
    delete second.text;
    const parsed = parseBoard(JSON.stringify([first, second]));
    expect(parsed).toMatchObject({ kind: 'schema_changed', message: 'postings[1].text is not a non-blank string' });
  });
});

describe('parseBoard: what is allowed to be absent or null', () => {
  const OPTIONAL: ReadonlyArray<readonly [string, (posting: Record<string, unknown>) => void]> = [
    ['no workplaceType', (p) => delete p.workplaceType],
    ['workplaceType null', (p) => (p.workplaceType = null)],
    ['no categories.location', (p) => delete categoriesOf(p).location],
    ['categories.location null', (p) => (categoriesOf(p).location = null)],
    ['no categories.team', (p) => delete categoriesOf(p).team],
    ['categories.team null', (p) => (categoriesOf(p).team = null)],
    ['no categories.commitment', (p) => delete categoriesOf(p).commitment],
    ['categories.department null', (p) => (categoriesOf(p).department = null)],
    ['categories.department a string', (p) => (categoriesOf(p).department = 'Marketing')],
    ['no categories.allLocations', (p) => delete categoriesOf(p).allLocations],
    ['categories.allLocations empty', (p) => (categoriesOf(p).allLocations = [])],
    ['an empty categories object', (p) => (p.categories = {})],
    ['no lists', (p) => delete p.lists],
    ['lists empty', (p) => (p.lists = [])],
    ['a list with neither text nor content', (p) => (p.lists = [{}])],
    // D8b-1: the description parts may all be missing only while a list still says something (the posting has a description).
    ['no text field at all, but the lists carry text', (p) => DESCRIPTION_FIELDS.forEach((key) => delete p[key])],
    ['every text field null, but the lists carry text', (p) => DESCRIPTION_FIELDS.forEach((key) => (p[key] = null))],
    ['no text field, a list with a heading only', (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), (p.lists = [{ text: 'Requirements' }]))],
    ['no text field, a list with content only', (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), (p.lists = [{ content: '<li>a</li>' }]))],
    ['no text field, a list with an empty heading (a confirmed empty part)', (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), (p.lists = [{ text: '' }]))],
    ...DESCRIPTION_FIELDS.map((field): [string, (posting: Record<string, unknown>) => void] => [
      `only ${field} as an empty string, nothing else (a confirmed empty description)`,
      (p) => (DESCRIPTION_FIELDS.forEach((key) => delete p[key]), delete p.lists, (p[field] = '')),
    ]),
    ['createdAt 0 (the epoch)', (p) => (p.createdAt = 0)],
    ['createdAt as the last millisecond of year 9999', (p) => (p.createdAt = 253_402_300_799_999)],
    ['an integer written as 1.0', (p) => (p.createdAt = JSON.parse('1786469891368.0'))],
  ];

  test.each(OPTIONAL)('%s is valid', (_name, change) => {
    expect(parseBoard(oneWith(change)).kind).toBe('ok');
  });

  test('absent and null read as null; a blank string is kept as the feed wrote it (the mapping decides)', () => {
    const absent = parseBoard(oneWith((p) => ((p.categories = { location: '  ' }), delete p.workplaceType, delete p.lists)));
    if (absent.kind !== 'ok') throw new Error('expected ok');
    expect(absent.value[0]).toMatchObject({ location: '  ', team: null, department: null, commitment: null, workplaceType: null, allLocations: [], lists: [] });
  });

  test('a posting count is not capped by the parser: 5,000 postings parse', () => {
    const many = Array.from({ length: 5_000 }, (_, i) => ({ ...realBoard[0], id: `id-${i}` }));
    const parsed = parseBoard(JSON.stringify(many));
    expect(parsed.kind === 'ok' && parsed.value.length).toBe(5_000);
  });
});
