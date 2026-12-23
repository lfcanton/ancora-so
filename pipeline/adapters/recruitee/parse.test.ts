// Row D8c: the pure parser (every schema rule of the Lead's decision 2) on the real capture and on
// synthetic failures. Messages name a path and an index and never a value. Tables of cases in data.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { MAX_TIMESTAMP_MS, parseBoard, parseFeedTimestamp } from './parse.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const realBoard = JSON.parse(fixture('real-board.json')) as { offers: Record<string, unknown>[] };

/** The first real offer with `change` applied to a deep copy, as a one-offer board. */
function oneWith(change: (offer: Record<string, unknown>) => void): string {
  const copy = JSON.parse(JSON.stringify(realBoard.offers[0])) as Record<string, unknown>;
  change(copy);
  return JSON.stringify({ offers: [copy] });
}
const salaryOf = (offer: Record<string, unknown>) => offer.salary as Record<string, unknown>;

describe('parseBoard: the real capture', () => {
  test('6 offers, every field read', () => {
    const parsed = parseBoard(fixture('real-board.json'));
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.value).toHaveLength(6);
    expect(parsed.value[0]).toMatchObject({
      id: 2_548_951,
      title: 'Jurist Corporate Finance / Familiebedrijfsoverdrachten',
      status: 'published',
      careersApplyUrl: expect.stringMatching(/^https:\/\/aaff\.recruitee\.com\/o\/.+\/c\/new$/),
      publishedAt: new Date('2026-03-31T12:18:45.000Z'),
      closeAt: null,
      department: 'Corporate Finance',
      location: 'Eindhoven, Noord-Brabant, Nederland',
      employmentTypeCode: 'fulltime_permanent',
      remote: false,
      hybrid: true,
      onSite: false,
      requirements: null,
      salary: { min: '5086', max: '8476', period: null, currency: 'EUR' },
    });
    expect(parsed.value[0].description).toContain('Werken bij aaff');
    expect(parsed.value[0].locationNames.length).toBeGreaterThanOrEqual(1);
    expect(parsed.value.map((offer) => offer.id)).toEqual([2_548_951, 2_170_673, 1_379_208, 2_835_640, 2_866_971, 1_379_203]);
  });

  test('the ids are numbers in the feed and stay numbers here', () => {
    expect(realBoard.offers.every((offer) => typeof offer.id === 'number')).toBe(true);
  });

  test('the real null department, the real null requirements and the real salary with no period are read as they are', () => {
    const parsed = parseBoard(fixture('real-board.json'));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value[2]).toMatchObject({ department: null, requirements: null, salary: { min: null, max: null, period: null, currency: null } });
    expect(parsed.value[3].salary).toEqual({ min: null, max: '900', period: 'month', currency: 'EUR' });
  });

  test('unknown keys are ignored: translations, tags, anything added tomorrow', () => {
    const parsed = parseBoard(oneWith((offer) => Object.assign(offer, { brand_new_field: { a: 1 }, translations: 5 })));
    expect(parsed.kind).toBe('ok');
  });

  test('an empty board is ok with no offers', () => {
    expect(parseBoard(fixture('synthetic-empty.json'))).toEqual({ kind: 'ok', value: [] });
  });
});

describe('parseBoard: a body that is not the feed', () => {
  test.each([
    ['an empty string', ''],
    ['HTML', fixture('synthetic-html-200.html')],
    ['a truncated JSON', fixture('synthetic-truncated.json')],
    ['plain text', 'Not Found'],
    ['a BOM and nothing else', '\uFEFF'],
  ])('%s is malformed', (_name, body) => {
    expect(parseBoard(body)).toEqual({ kind: 'malformed', message: 'the body is not valid JSON' });
  });
});

describe('parseBoard: the schema rules of decision 2 (one thing wrong each: schema_changed, a path, no value)', () => {
  type Case = readonly [name: string, body: string, message: string];
  const CASES: readonly Case[] = [
    ['an array as the root', fixture('synthetic-schema-array-root.json'), 'the body is not an object'],
    ['a string as the root', '"offers"', 'the body is not an object'],
    ['null as the root', 'null', 'the body is not an object'],
    ['a missing offers key', '{}', 'the body has no offers array'],
    ['offers null', fixture('synthetic-schema-offers-null.json'), 'the body has no offers array'],
    ['offers an object', '{"offers":{}}', 'the body has no offers array'],
    ['an error object under a 200', fixture('synthetic-schema-error-object-200.json'), 'the body has no offers array'],
    ['an offer that is null', '{"offers":[null]}', 'offers[0] is not an object'],
    ['an offer that is an array', '{"offers":[[]]}', 'offers[0] is not an object'],
    ['an offer without id (the second one)', fixture('synthetic-schema-offer-without-id.json'), 'offers[1].id is not a non-negative integer'],
    ['an id that is a string', fixture('synthetic-schema-id-string.json'), 'offers[0].id is not a non-negative integer'],
    ['an id that is null', oneWith((offer) => (offer.id = null)), 'offers[0].id is not a non-negative integer'],
    ['an id with a fraction', oneWith((offer) => (offer.id = 12.5)), 'offers[0].id is not a non-negative integer'],
    ['a negative id', oneWith((offer) => (offer.id = -1)), 'offers[0].id is not a non-negative integer'],
    ['an id past the safe integers', '{"offers":[{"id":9007199254740993,"title":"t","status":"published","careers_url":"","careers_apply_url":"","description":""}]}', 'offers[0].id is not a non-negative integer'],
    ['an id that is not finite (1e999)', '{"offers":[{"id":1e999,"title":"t","status":"published","careers_url":"","careers_apply_url":"","description":""}]}', 'offers[0].id is not a non-negative integer'],
    ['a blank title (the second one)', fixture('synthetic-schema-title-blank.json'), 'offers[1].title is not a non-blank string'],
    ['a title that is a number', oneWith((offer) => (offer.title = 5)), 'offers[0].title is not a non-blank string'],
    ['a missing title', oneWith((offer) => delete offer.title), 'offers[0].title is not a non-blank string'],
    ['careers_url missing', oneWith((offer) => delete offer.careers_url), 'offers[0].careers_url is not a string'],
    ['careers_url null', oneWith((offer) => (offer.careers_url = null)), 'offers[0].careers_url is not a string'],
    ['careers_apply_url missing', oneWith((offer) => delete offer.careers_apply_url), 'offers[0].careers_apply_url is not a string'],
    ['careers_apply_url a number', oneWith((offer) => (offer.careers_apply_url = 1)), 'offers[0].careers_apply_url is not a string'],
    ['status missing', oneWith((offer) => delete offer.status), 'offers[0].status is not a string'],
    ['status null', oneWith((offer) => (offer.status = null)), 'offers[0].status is not a string'],
    ['status a boolean', oneWith((offer) => (offer.status = true)), 'offers[0].status is not a string'],
    ['published_at in ISO form', fixture('synthetic-schema-published-at-iso.json'), 'offers[0].published_at is not a "YYYY-MM-DD HH:MM:SS UTC" timestamp from 1970 to the end of year 9999'],
    ['published_at an impossible date', fixture('synthetic-schema-published-at-invalid-date.json'), 'offers[0].published_at is not a "YYYY-MM-DD HH:MM:SS UTC" timestamp from 1970 to the end of year 9999'],
    ['published_at a number', oneWith((offer) => (offer.published_at = 1_700_000_000)), 'offers[0].published_at is not a string'],
    ['published_at an empty string', oneWith((offer) => (offer.published_at = '')), 'offers[0].published_at is not a "YYYY-MM-DD HH:MM:SS UTC" timestamp from 1970 to the end of year 9999'],
    ['close_at a number', oneWith((offer) => (offer.close_at = 5)), 'offers[0].close_at is not a string'],
    ['close_at an object', oneWith((offer) => (offer.close_at = {})), 'offers[0].close_at is not a string'],
    ['department a number', oneWith((offer) => (offer.department = 5)), 'offers[0].department is not a string'],
    ['location an object', oneWith((offer) => (offer.location = {})), 'offers[0].location is not a string'],
    ['employment_type_code an array', oneWith((offer) => (offer.employment_type_code = ['fulltime'])), 'offers[0].employment_type_code is not a string'],
    ['description a number', oneWith((offer) => (offer.description = 5)), 'offers[0].description is not a string'],
    ['requirements an object', oneWith((offer) => (offer.requirements = {})), 'offers[0].requirements is not a string'],
    ['remote a string', oneWith((offer) => (offer.remote = 'false')), 'offers[0].remote is not a boolean'],
    ['hybrid a number', oneWith((offer) => (offer.hybrid = 1)), 'offers[0].hybrid is not a boolean'],
    ['on_site a string', oneWith((offer) => (offer.on_site = 'yes')), 'offers[0].on_site is not a boolean'],
    ['locations an object', oneWith((offer) => (offer.locations = {})), 'offers[0].locations is not an array'],
    ['locations a string', oneWith((offer) => (offer.locations = 'Eindhoven')), 'offers[0].locations is not an array'],
    ['a null member of locations', oneWith((offer) => (offer.locations = [null])), 'offers[0].locations[0] is not an object'],
    ['a string member of locations', oneWith((offer) => (offer.locations = ['Eindhoven'])), 'offers[0].locations[0] is not an object'],
    ['a location name that is a number', oneWith((offer) => (offer.locations = [{ name: 5 }])), 'offers[0].locations[0].name is not a string'],
    ['salary a string', oneWith((offer) => (offer.salary = '5000')), 'offers[0].salary is not an object'],
    ['salary an array', oneWith((offer) => (offer.salary = [])), 'offers[0].salary is not an object'],
    ['salary min a boolean', oneWith((offer) => (salaryOf(offer).min = true)), 'offers[0].salary.min is not a string or a finite number'],
    ['salary max an object', oneWith((offer) => (salaryOf(offer).max = {})), 'offers[0].salary.max is not a string or a finite number'],
    ['salary max a boolean is a wrong type', oneWith((offer) => (salaryOf(offer).max = true)), 'offers[0].salary.max is not a string or a finite number'],
    ['salary min an object is a wrong type', oneWith((offer) => (salaryOf(offer).min = {})), 'offers[0].salary.min is not a string or a finite number'],
    ['salary period a number', oneWith((offer) => (salaryOf(offer).period = 1)), 'offers[0].salary.period is not a string'],
    ['salary currency an array', oneWith((offer) => (salaryOf(offer).currency = ['EUR'])), 'offers[0].salary.currency is not a string'],
    ['a repeated id (the second offer repeats the first)', fixture('synthetic-schema-duplicate-id.json'), 'offers[1].id repeats an earlier offer'],
  ];

  test.each(CASES)('%s', (_name, body, message) => {
    expect(parseBoard(body)).toEqual({ kind: 'schema_changed', message });
  });

  test('no message quotes a value of the feed', () => {
    for (const [, body, message] of CASES) {
      expect(message).not.toMatch(/Jurist|Eindhoven|2548951|aaff/);
      expect(parseBoard(body).kind).not.toBe('ok');
    }
  });

  test('the first problem wins, in field order, and it is reported once', () => {
    const body = JSON.stringify({ offers: [{ id: 'x', title: '' }] });
    expect(parseBoard(body)).toEqual({ kind: 'schema_changed', message: 'offers[0].id is not a non-negative integer' });
  });
});

describe('parseBoard: what is allowed (tolerant scalars, null places, an id of 0)', () => {
  type Case = readonly [name: string, body: string, check: (offer: Record<string, unknown>) => void];
  const CASES: readonly Case[] = [
    ['published_at absent', oneWith((offer) => delete offer.published_at), (offer) => expect(offer.publishedAt).toBeNull()],
    ['published_at null', oneWith((offer) => (offer.published_at = null)), (offer) => expect(offer.publishedAt).toBeNull()],
    ['close_at absent', oneWith((offer) => delete offer.close_at), (offer) => expect(offer.closeAt).toBeNull()],
    ['close_at a string that is not a timestamp (judged by the mapping, not here)', oneWith((offer) => (offer.close_at = 'soon')), (offer) => expect(offer.closeAt).toBe('soon')],
    ['close_at a valid timestamp is kept as written', oneWith((offer) => (offer.close_at = '2027-01-31 09:00:00 UTC')), (offer) => expect(offer.closeAt).toBe('2027-01-31 09:00:00 UTC')],
    ['department null', oneWith((offer) => (offer.department = null)), (offer) => expect(offer.department).toBeNull()],
    ['department absent', oneWith((offer) => delete offer.department), (offer) => expect(offer.department).toBeNull()],
    ['location null', oneWith((offer) => (offer.location = null)), (offer) => expect(offer.location).toBeNull()],
    ['employment_type_code null', oneWith((offer) => (offer.employment_type_code = null)), (offer) => expect(offer.employmentTypeCode).toBeNull()],
    ['the three booleans absent', oneWith((offer) => (delete offer.remote, delete offer.hybrid, delete offer.on_site)), (offer) => expect([offer.remote, offer.hybrid, offer.onSite]).toEqual([null, null, null])],
    ['the three booleans null', oneWith((offer) => ((offer.remote = null), (offer.hybrid = null), (offer.on_site = null))), (offer) => expect([offer.remote, offer.hybrid, offer.onSite]).toEqual([null, null, null])],
    ['locations absent (no places)', oneWith((offer) => delete offer.locations), (offer) => expect(offer.locationNames).toEqual([])],
    ['locations null (no places: it erases nothing, decision 2)', oneWith((offer) => (offer.locations = null)), (offer) => expect(offer.locationNames).toEqual([])],
    ['locations empty', oneWith((offer) => (offer.locations = [])), (offer) => expect(offer.locationNames).toEqual([])],
    ['a location entry with no name (left out) and one with a null name (left out)', oneWith((offer) => (offer.locations = [{ id: 1 }, { name: null }, { name: 'Breda' }])), (offer) => expect(offer.locationNames).toEqual(['Breda'])],
    ['salary absent', oneWith((offer) => delete offer.salary), (offer) => expect(offer.salary).toBeNull()],
    ['salary null', oneWith((offer) => (offer.salary = null)), (offer) => expect(offer.salary).toBeNull()],
    ['salary with numbers for min and max', oneWith((offer) => Object.assign(salaryOf(offer), { min: 100, max: 200.5 })), (offer) => expect(offer.salary).toMatchObject({ min: 100, max: 200.5 })],
    ['salary with every key absent', oneWith((offer) => (offer.salary = {})), (offer) => expect(offer.salary).toEqual({ min: null, max: null, period: null, currency: null })],
    ['an id of 0', oneWith((offer) => (offer.id = 0)), (offer) => expect(offer.id).toBe(0)],
    ['description absent but requirements a string', oneWith((offer) => (delete offer.description, (offer.requirements = '<p>r</p>'))), (offer) => expect([offer.description, offer.requirements]).toEqual([null, '<p>r</p>'])],
    ['description an empty string (a confirmed empty description)', oneWith((offer) => (offer.description = '')), (offer) => expect(offer.description).toBe('')],
    ['a title with spaces is kept verbatim', oneWith((offer) => (offer.title = '  Padded  ')), (offer) => expect(offer.title).toBe('  Padded  ')],
  ];

  test.each(CASES)('%s', (_name, body, check) => {
    const parsed = parseBoard(body);
    if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(parsed)}`);
    check(parsed.value[0] as unknown as Record<string, unknown>);
  });

  test.each([
    ['min 0.00...0006 (323 zeros: 6e-324) and max 0.00...0004 (323 zeros: 4e-324): both denormals are shape-valid', `{"min":"0.${'0'.repeat(323)}6","max":"0.${'0'.repeat(323)}4","period":"month","currency":"EUR"}`, { min: `0.${'0'.repeat(323)}6`, max: `0.${'0'.repeat(323)}4`, period: 'month', currency: 'EUR' }],
    ['min and max a 400-zero decimal that underflows to 0: still shape-valid at parse', `{"min":"0.${'0'.repeat(400)}6","max":"0.${'0'.repeat(400)}4","period":"month","currency":"EUR"}`, { min: `0.${'0'.repeat(400)}6`, max: `0.${'0'.repeat(400)}4`, period: 'month', currency: 'EUR' }],
    ['min 0.001 is shape-valid at parse (the mapping refuses it as unrepresentable money)', '{"min":"0.001","max":"5","period":"month","currency":"EUR"}', { min: '0.001', max: '5', period: 'month', currency: 'EUR' }],
    ['min 0.01 is shape-valid and representable', '{"min":"0.01","max":"5","period":"month","currency":"EUR"}', { min: '0.01', max: '5', period: 'month', currency: 'EUR' }],
    ['zero as min and max is shape-valid', '{"min":0,"max":0,"period":"month","currency":"EUR"}', { min: 0, max: 0, period: 'month', currency: 'EUR' }],
    ['max 1e309 is a JSON number that parses to Infinity, not a schema change', '{"min":null,"max":1e309,"period":"month","currency":"EUR"}', { min: null, max: Number.POSITIVE_INFINITY, period: 'month', currency: 'EUR' }],
    ['min 1e309 is a JSON number that parses to Infinity, not a schema change', '{"min":1e309,"max":null,"period":"month","currency":"EUR"}', { min: Number.POSITIVE_INFINITY, max: null, period: 'month', currency: 'EUR' }],
  ] as const)('salary shape: %s', (_name, salaryJson, expected) => {
    const raw = `{"offers":[{"id":1,"title":"t","status":"published","careers_url":"","careers_apply_url":"","description":"","salary":${salaryJson}}]}`;
    const parsed = parseBoard(raw);
    if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(parsed)}`);
    expect(parsed.value[0].salary).toEqual(expected);
  });

  test('both description sources absent or null is schema_changed naming the path (D8b-1, D8c-8): an omitted text must never erase a stored one', () => {
    const expected = { kind: 'schema_changed', message: 'offers[0].description and offers[0].requirements are both absent or null' };
    expect(parseBoard(oneWith((offer) => (delete offer.description, delete offer.requirements)))).toEqual(expected);
    expect(parseBoard(oneWith((offer) => ((offer.description = null), (offer.requirements = null))))).toEqual(expected);
    expect(parseBoard(oneWith((offer) => ((offer.description = null), delete offer.requirements)))).toEqual(expected);
    expect(parseBoard(fixture('synthetic-schema-description-absent.json'))).toEqual({ kind: 'schema_changed', message: 'offers[1].description and offers[1].requirements are both absent or null' });
  });

  // D8c-3: a non-blank source with no usable text (only NUL, lone surrogates or U+FFFD) and nothing usable beside it is a
  // feed fault naming the path and index (never an erasure, never a stored U+FFFD); blank sources are a confirmed empty text.
  const unusable = (source: 'description' | 'requirements', index = 0) => ({ kind: 'schema_changed', message: `offers[${index}].${source} has text but none of it is usable (only NUL, lone surrogates or U+FFFD)` });
  const TEXT_CASES: ReadonlyArray<readonly [string, string, unknown]> = [
    ['a surrogate-only description with requirements null', oneWith((offer) => ((offer.description = '\ud800'), (offer.requirements = null))), unusable('description')],
    ['a surrogate-only description with requirements absent', oneWith((offer) => ((offer.description = '<p>\ud83d</p>'), delete offer.requirements)), unusable('description')],
    ['a NUL-only description', oneWith((offer) => ((offer.description = '\u0000'), (offer.requirements = null))), unusable('description')],
    ['a U+FFFD-only description with an empty requirements string', oneWith((offer) => ((offer.description = '\uFFFD'), (offer.requirements = ''))), unusable('description')],
    ['a blank description with surrogate-only requirements: the requirements are named', oneWith((offer) => ((offer.description = '<p> </p>'), (offer.requirements = '\ud800'))), unusable('requirements')],
    ['both unusable: the first is named', oneWith((offer) => ((offer.description = '\u0000'), (offer.requirements = '\ud800'))), unusable('description')],
  ];
  test.each(TEXT_CASES)('%s is schema_changed naming the path (D8c-3)', (_name, body, expected) => {
    expect(parseBoard(body)).toEqual(expected);
  });

  test('the second offer of a board is the one named (index in the path)', () => {
    const body = JSON.stringify({ offers: [realBoard.offers[0], { ...realBoard.offers[1], description: '\ud800', requirements: null }] });
    expect(parseBoard(body)).toEqual(unusable('description', 1));
  });

  const TEXT_OK: ReadonlyArray<readonly [string, string, string]> = [
    ['both blank: a confirmed empty description', oneWith((offer) => ((offer.description = ' \n'), (offer.requirements = '<p> </p>'))), ''],
    ['an empty description and no requirements', oneWith((offer) => ((offer.description = ''), delete offer.requirements)), ''],
    ['a surrogate-only description beside usable requirements: the requirements only', oneWith((offer) => ((offer.description = '\ud800'), (offer.requirements = '<p>R</p>'))), 'R'],
    ['identical description and requirements: once', oneWith((offer) => ((offer.description = '<p>Same</p>'), (offer.requirements = '<div>Same</div>'))), 'Same'],
    ['usable text that holds a repair mark keeps it', oneWith((offer) => ((offer.description = '<p>A\ud800B</p>'), (offer.requirements = null))), 'A\uFFFDB'],
  ];
  test.each(TEXT_OK)('%s', (_name, body, expected) => {
    const parsed = parseBoard(body);
    if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(parsed)}`);
    expect(parsed.value[0].descriptionText).toBe(expected);
  });
});

describe('parseFeedTimestamp: strictly YYYY-MM-DD HH:MM:SS UTC, a valid date and time, 1970 to the end of year 9999', () => {
  const CASES: ReadonlyArray<readonly [string, string, string | null]> = [
    ['a real value', '2026-12-21 13:20:28 UTC', '2026-12-21T13:20:28.000Z'],
    ['the epoch', '1970-01-01 00:00:00 UTC', '1970-01-01T00:00:00.000Z'],
    ['the last second of year 9999', '9999-12-31 23:59:59 UTC', '9999-12-31T23:59:59.000Z'],
    ['29 February of a leap year', '2028-02-29 12:00:00 UTC', '2028-02-29T12:00:00.000Z'],
    ['midnight', '2026-12-22 00:00:00 UTC', '2026-12-22T00:00:00.000Z'],
    ['the last second of a day', '2026-12-22 23:59:59 UTC', '2026-12-22T23:59:59.000Z'],
    ['before the epoch', '1969-12-31 23:59:59 UTC', null],
    ['year 0000', '0000-01-01 00:00:00 UTC', null],
    ['year 10000 (five digits)', '10000-01-01 00:00:00 UTC', null],
    ['29 February of a common year', '2026-02-29 12:00:00 UTC', null],
    ['30 February', '2026-02-30 12:00:00 UTC', null],
    ['31 April', '2026-04-31 12:00:00 UTC', null],
    ['month 13', '2026-13-01 12:00:00 UTC', null],
    ['month 00', '2026-00-10 12:00:00 UTC', null],
    ['day 00', '2026-12-00 12:00:00 UTC', null],
    ['hour 24', '2026-12-22 24:00:00 UTC', null],
    ['minute 60', '2026-12-22 12:60:00 UTC', null],
    ['a leap second', '2026-12-22 12:00:60 UTC', null],
    ['the ISO form with a T and Z', '2026-12-21T13:20:28Z', null],
    ['the ISO form with a T and an offset', '2026-12-21T13:20:28+00:00', null],
    ['no UTC', '2026-12-21 13:20:28', null],
    ['lower-case utc', '2026-12-21 13:20:28 utc', null],
    ['an offset instead of UTC', '2026-12-21 13:20:28 +0100', null],
    ['GMT', '2026-12-21 13:20:28 GMT', null],
    ['milliseconds', '2026-12-21 13:20:28.123 UTC', null],
    ['a date only', '2026-12-21', null],
    ['single digits', '2026-1-2 3:04:05 UTC', null],
    ['two spaces', '2026-12-21  13:20:28 UTC', null],
    ['a leading space', ' 2026-12-21 13:20:28 UTC', null],
    ['a trailing space', '2026-12-21 13:20:28 UTC ', null],
    ['a trailing newline', '2026-12-21 13:20:28 UTC\n', null],
    ['an empty string', '', null],
    ['words', 'tomorrow', null],
  ];

  test.each(CASES)('%s', (_name, value, expected) => {
    expect(parseFeedTimestamp(value)?.toISOString() ?? null).toBe(expected);
  });

  test('the upper bound is the last millisecond of year 9999', () => {
    expect(parseFeedTimestamp('9999-12-31 23:59:59 UTC')?.getTime()).toBeLessThanOrEqual(MAX_TIMESTAMP_MS);
  });
});
