// Row D26a: the pure parser of the Workable widget API (D26a-3 and D26a-4). Tables of cases in data; no request, no clock, no randomness.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { jobStamp, parseDay, parseDetail, parseList, STAMP_VERSION, type ParseResult, type WorkableDetail, type WorkableList } from './parse.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const REAL_LIST = fixture('real-list.json');
const REAL_DETAIL = fixture('real-detail.json');
const real = (name: string): Record<string, unknown> => JSON.parse(fixture(name)) as Record<string, unknown>;

function ok<T>(result: ParseResult<T>): T {
  if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}: ${result.message}`);
  return result.value;
}

const realRow = (index = 0): Record<string, unknown> => (real('real-list.json').jobs as Record<string, unknown>[])[index];
const listWith = (rows: unknown[]): string => JSON.stringify({ name: 'x', description: '', jobs: rows });
const detailWith = (extra: Record<string, unknown>, remove: string[] = []): string => {
  const detail = { ...real('real-detail.json'), ...extra };
  for (const key of remove) delete detail[key];
  return JSON.stringify(detail);
};

describe('the real list (6 rows, 2 distinct jobs)', () => {
  const list = ok(parseList(REAL_LIST));

  test('6 rows are 2 jobs; the job in one place keeps its place, the job in 5 cities has all 5, none hidden', () => {
    expect(list.rows).toBe(6);
    expect(list.jobs.map((job) => [job.shortcode, job.rows, job.locations.length, job.hiddenDropped])).toEqual([
      ['42280F3F66', 1, 1, 0],
      ['7522F59670', 5, 5, 0],
    ]);
  });

  test('the first job, field by field', () => {
    expect(list.jobs[0]).toEqual({
      shortcode: '42280F3F66',
      title: 'Chief of Staff to the CEO',
      url: 'https://apply.workable.com/j/42280F3F66',
      applicationUrl: 'https://apply.workable.com/j/42280F3F66/apply',
      publishedOn: '2026-09-29',
      revision: expect.stringMatching(/^k1:[0-9a-z]+:[0-9a-f]{16}$/),
      employmentType: 'Full-time',
      department: 'Management',
      code: null,
      telecommuting: false,
      locations: [{ city: 'Barcelona', region: 'Catalonia', country: 'Spain', countryCode: 'ES' }],
      rows: 1,
      hiddenDropped: 0,
    });
  });

  test('the second job: blank employment type, null department and an empty code are null; the 5 places keep the feed\'s order', () => {
    const job = list.jobs[1];
    expect(job).toMatchObject({ title: 'Future opportunities at AirHelp', publishedOn: '2026-05-12', employmentType: null, department: null, code: null, telecommuting: false });
    expect(job.locations.map((place) => place.city)).toEqual(['Warsaw', 'Kraków', 'Gdańsk', 'Barcelona', 'Berlin']);
    expect(job.locations.map((place) => place.countryCode)).toEqual(['PL', 'PL', 'PL', 'ES', 'DE']);
  });
});

describe('grouping the rows of one shortcode (D26a-3)', () => {
  test('a repeated place counts once and a hidden place is dropped and counted: 5 rows, 3 places, 1 hidden', () => {
    const list = ok(parseList(fixture('synthetic-list-group-of-five.json')));
    expect(list.rows).toBe(6);
    expect(list.jobs.map((job) => [job.shortcode, job.rows, job.locations.map((place) => place.city), job.hiddenDropped])).toEqual([
      ['S0000G0005', 5, ['Paris', 'Lyon', 'Lille'], 1],
      ['S0000S0001', 1, ['Madrid'], 0],
    ]);
  });

  test('the SMALLEST non-blank employment type, department and code of the rows win (a fixed pick: the order of the rows never changes it)', () => {
    const rows = [
      { ...realRow(1), employment_type: '', department: null, code: '' },
      { ...realRow(1), employment_type: 'Part-time', department: 'Ops', code: 'REQ-7', telecommuting: true },
      { ...realRow(1), employment_type: 'Full-time', department: 'Other', code: 'REQ-8' },
    ];
    const job = ok(parseList(listWith(rows))).jobs[0];
    expect(job).toMatchObject({ employmentType: 'Full-time', department: 'Ops', code: 'REQ-7', telecommuting: false, rows: 3 });
    expect(ok(parseList(listWith([...rows].reverse()))).jobs[0]).toMatchObject({ employmentType: 'Full-time', department: 'Ops', code: 'REQ-7' });
  });

  const DISAGREE: [string, Record<string, unknown>, string][] = [
    ['title', { title: 'Another title' }, 'title'],
    ['url', { url: 'https://apply.workable.com/j/other' }, 'url'],
    ['application_url', { application_url: 'https://apply.workable.com/j/other/apply' }, 'application_url'],
    ['published_on', { published_on: '2026-01-01' }, 'published_on'],
  ];
  test.each(DISAGREE)('rows that disagree on %s are schema_changed and name the shortcode, never the values', (_name, change, field) => {
    const result = parseList(listWith([realRow(0), { ...realRow(0), ...change }]));
    expect(result.kind).toBe('schema_changed');
    const message = (result as { message: string }).message;
    expect(message).toContain('42280F3F66');
    expect(message).toContain(field);
    for (const value of Object.values(change)) expect(message).not.toContain(String(value));
  });

  test('the fixture files of a disagreement', () => {
    expect(parseList(fixture('synthetic-list-title-disagrees.json'))).toMatchObject({ kind: 'schema_changed', message: expect.stringContaining('S0000D0002') });
    expect(parseList(fixture('synthetic-list-published-on-disagrees.json'))).toMatchObject({ kind: 'schema_changed', message: expect.stringContaining('S0000D0003') });
  });

  test('a long shortcode is cut in the message', () => {
    const long = 'X'.repeat(500);
    const result = parseList(listWith([{ ...realRow(0), shortcode: long }, { ...realRow(0), shortcode: long, title: 'B' }])) as { message: string };
    expect(result.message.length).toBeLessThan(200);
  });

  test('the same title in different cases or with other spaces is a disagreement (verbatim comparison)', () => {
    expect(parseList(listWith([realRow(0), { ...realRow(0), title: 'chief of staff to the ceo' }])).kind).toBe('schema_changed');
    expect(parseList(listWith([realRow(0), { ...realRow(0), title: 'Chief of Staff to the CEO ' }])).kind).toBe('schema_changed');
  });
});

describe('the list schema (D26a-3)', () => {
  const FILES: [string, string][] = [
    ['an array root', 'synthetic-schema-array-root.json'],
    ['jobs: null', 'synthetic-schema-jobs-null.json'],
    ['a row without shortcode', 'synthetic-schema-row-without-shortcode.json'],
    ['locations: null', 'synthetic-schema-locations-null.json'],
    ['published_on as an impossible day', 'synthetic-schema-published-on-invalid.json'],
    ['published_on as an ISO date-time', 'synthetic-schema-published-on-iso.json'],
  ];
  test.each(FILES)('%s is schema_changed', (_name, file) => {
    expect(parseList(fixture(file)).kind).toBe('schema_changed');
  });

  const ROWS: [string, Record<string, unknown>][] = [
    ['shortcode blank', { shortcode: '  ' }],
    ['shortcode a number', { shortcode: 42280 }],
    ['title blank', { title: '' }],
    ['title null', { title: null }],
    ['title a number', { title: 7 }],
    ['url missing', { url: undefined }],
    ['url null', { url: null }],
    ['application_url a number', { application_url: 1 }],
    ['application_url missing', { application_url: undefined }],
    ['locations an object', { locations: {} }],
    ['locations a string', { locations: 'Berlin' }],
    ['a location that is a string', { locations: ['Berlin'] }],
    ['a location that is null', { locations: [null] }],
    ['a location city that is a number', { locations: [{ city: 5 }] }],
    ['a location region that is a boolean', { locations: [{ region: true }] }],
    ['a location country that is an object', { locations: [{ country: {} }] }],
    ['a location countryCode that is a number', { locations: [{ countryCode: 1 }] }],
    ['hidden a string', { locations: [{ city: 'Berlin', hidden: 'false' }] }],
    ['hidden null', { locations: [{ city: 'Berlin', hidden: null }] }],
    ['telecommuting a string', { telecommuting: 'false' }],
    ['telecommuting a number', { telecommuting: 0 }],
    ['employment_type a number', { employment_type: 1 }],
    ['department an array', { department: ['Product'] }],
    ['published_on a number', { published_on: 20260929 }],
    ['created_at an object', { created_at: {} }],
  ];
  test.each(ROWS)('a row with %s is schema_changed and names its path', (_name, change) => {
    const result = parseList(listWith([{ ...realRow(0), ...change }]));
    expect(result.kind).toBe('schema_changed');
    expect((result as { message: string }).message).toContain('jobs[0]');
  });

  test('the root and the rows: not an object, not an array', () => {
    for (const body of ['null', '7', '"jobs"', 'true', '[]', '{}', '{"jobs":{}}', '{"jobs":"x"}', '{"jobs":[null]}', '{"jobs":[[]]}', '{"jobs":["x"]}']) {
      expect(parseList(body).kind, body).toBe('schema_changed');
    }
  });

  test('tolerated: unknown keys, null or absent scalars, an empty `hidden`, `locations` absent, a blank published_on, `code` of another type', () => {
    const row = { ...realRow(0), brand_new_key: { nested: [1] }, employment_type: null, department: undefined, created_at: null, telecommuting: null, code: 12, locations: [{ city: 'Berlin' }] };
    const job = ok(parseList(listWith([row]))).jobs[0];
    expect(job).toMatchObject({ employmentType: null, department: null, code: null, telecommuting: null, locations: [{ city: 'Berlin', region: null, country: null, countryCode: null }] });
    expect(ok(parseList(fixture('synthetic-list-no-locations.json'))).jobs[0].locations).toEqual([]);
    expect(ok(parseList(fixture('synthetic-list-blank-published-on.json'))).jobs[0].publishedOn).toBeNull();
  });

  test('an EMPTY jobs array is a valid empty board (the classifier judges it, not the parser)', () => {
    expect(ok(parseList(fixture('synthetic-list-empty.json')))).toEqual({ jobs: [], rows: 0 });
    expect(ok(parseList('{"jobs":[]}'))).toEqual({ jobs: [], rows: 0 });
  });

  test('not JSON is malformed, whatever it looks like', () => {
    for (const body of ['', 'Not Found', fixture('synthetic-html-200.html'), fixture('synthetic-challenge-200.html'), fixture('synthetic-truncated.json'), '{"jobs":[', '\uFEFF{"jobs":[]}']) {
      expect(parseList(body).kind, body.slice(0, 20)).toBe('malformed');
    }
  });

  test('a message never quotes a value of the feed', () => {
    const secret = 'SECRET-VALUE-9f3c';
    for (const row of [{ ...realRow(0), shortcode: secret, title: 7 }, { ...realRow(0), url: { x: secret } }, { ...realRow(0), locations: [{ city: { x: secret } }] }]) {
      const result = parseList(listWith([row])) as { kind: string; message: string };
      expect(result.kind).toBe('schema_changed');
      expect(result.message).not.toContain(secret);
    }
  });
});

describe('published_on is a real calendar day from 1970 to 9999', () => {
  const DAYS: [string, string | null][] = [
    ['2026-09-29', '2026-09-29T00:00:00.000Z'],
    ['1970-01-01', '1970-01-01T00:00:00.000Z'],
    ['9999-12-31', '9999-12-31T00:00:00.000Z'],
    ['2028-02-29', '2028-02-29T00:00:00.000Z'],
    ['2026-02-29', null],
    ['2026-02-30', null],
    ['2026-04-31', null],
    ['2026-13-01', null],
    ['2026-00-10', null],
    ['2026-01-00', null],
    ['1969-12-31', null],
    ['0001-01-01', null],
    ['10000-01-01', null],
    ['2026-9-29', null],
    ['2026/09/29', null],
    ['29-09-2026', null],
    ['2026-09-29T00:00:00Z', null],
    ['2026-09-29 ', null],
    [' 2026-09-29', null],
    ['', null],
  ];
  test.each(DAYS)('%s', (text, expected) => {
    expect(parseDay(text)?.toISOString() ?? null).toBe(expected);
  });
});

describe('the real detail', () => {
  const detail = ok(parseDetail(REAL_DETAIL, '42280F3F66'));

  test('the facts the mapping reads', () => {
    expect(detail).toMatchObject({ shortcode: '42280F3F66', title: 'Chief of Staff to the CEO', state: 'published', isInternal: false, workplace: 'on_site', type: 'full', departments: ['Management'] });
  });

  test('the description is the description then the requirements; the empty benefits add nothing', () => {
    expect(detail.descriptionText.startsWith('We are hiring a Chief of Staff to partner directly with our CEO')).toBe(true);
    expect(detail.descriptionText).toContain('8-12+ years of structured problem-solving');
    expect(detail.descriptionText.indexOf('8-12+ years of structured problem-solving')).toBeGreaterThan(detail.descriptionText.indexOf('We are hiring a Chief of Staff'));
    expect(detail.descriptionText).not.toContain('<');
    expect(detail.descriptionText).not.toContain('&nbsp;');
    const description = (real('real-detail.json').description as string).length;
    expect(description).toBe(298);
    expect(detail.descriptionText.length).toBe(557);
  });
});

describe('the detail schema (D26a-4)', () => {
  type Case = [string, string, string]; // name, body, message fragment
  const CASES: Case[] = [
    ['a mismatching shortcode', fixture('synthetic-detail-shortcode-mismatch.json'), 'another shortcode'],
    ['a blank title', fixture('synthetic-detail-title-blank.json'), 'detail.title'],
    ['no state', fixture('synthetic-detail-state-missing.json'), 'detail.state'],
    ['state a number', detailWith({ state: 1 }), 'detail.state'],
    ['isInternal missing', detailWith({}, ['isInternal']), 'detail.isInternal'],
    ['isInternal a string', detailWith({ isInternal: 'false' }), 'detail.isInternal'],
    ['a blank shortcode', detailWith({ shortcode: ' ' }), 'detail.shortcode'],
    ['no shortcode', detailWith({}, ['shortcode']), 'detail.shortcode'],
    ['all three description parts absent', fixture('synthetic-detail-all-parts-absent.json'), 'all absent or null'],
    ['all three description parts null', detailWith({ description: null, requirements: null, benefits: null }), 'all absent or null'],
    ['description a number', detailWith({ description: 5 }), 'detail.description'],
    ['requirements an array', detailWith({ requirements: [] }), 'detail.requirements'],
    ['benefits an object', detailWith({ benefits: {} }), 'detail.benefits'],
    ['department a string', fixture('synthetic-detail-department-string.json'), 'detail.department'],
    ['a department member that is a number', detailWith({ department: [1] }), 'detail.department[0]'],
    ['a department member that is null', detailWith({ department: [null] }), 'detail.department[0]'],
    ['a description of NUL only', detailWith({ description: '\u0000\u0000', requirements: null, benefits: null }), 'detail.description'],
    ['a description of U+FFFD only', detailWith({ description: '<p>�</p>', requirements: null, benefits: null }), 'detail.description'],
  ];
  test.each(CASES)('%s is schema_changed', (_name, body, fragment) => {
    const result = parseDetail(body, '42280F3F66');
    expect(result.kind).toBe('schema_changed');
    expect((result as { message: string }).message).toContain(fragment);
  });

  test('the shortcode that was asked for decides, not the first one found', () => {
    expect(parseDetail(REAL_DETAIL, '7522F59670').kind).toBe('schema_changed');
    expect(parseDetail(REAL_DETAIL, '42280f3f66').kind).toBe('schema_changed'); // exact, case included
  });

  test('not an object, not JSON', () => {
    for (const body of ['null', '[]', '7', '"x"']) expect(parseDetail(body, 'A').kind, body).toBe('schema_changed');
    for (const body of ['', 'Job not found', '<html></html>', REAL_DETAIL.slice(0, 500)]) expect(parseDetail(body, 'A').kind, body.slice(0, 20)).toBe('malformed');
  });

  const description = (body: string): string => ok<WorkableDetail>(parseDetail(body, '42280F3F66')).descriptionText;
  test('an explicit empty description is a confirmed empty one, never absent', () => {
    expect(description(fixture('synthetic-detail-description-empty-string.json'))).toBe('');
    expect(description(detailWith({ description: '<p> </p>', requirements: '', benefits: null }))).toBe('');
  });

  test('each part that has text is kept, in the order description, requirements, benefits, joined by a blank line; blank and absent parts add nothing', () => {
    expect(description(detailWith({ description: '<p>One</p>', requirements: '<p>Two</p>', benefits: '<p>Three</p>' }))).toBe('One\n\nTwo\n\nThree');
    expect(description(detailWith({ description: null, requirements: '<p>Two</p>', benefits: null }))).toBe('Two');
    expect(description(fixture('synthetic-detail-only-benefits.json'))).toBe('Free lunch.');
    expect(description(detailWith({ description: '', requirements: '<p>Two</p>', benefits: '  ' }))).toBe('Two');
  });

  test('identical parts are NOT merged (the brief joins what is there)', () => {
    expect(description(detailWith({ description: '<p>Same</p>', requirements: '<p>Same</p>', benefits: null }))).toBe('Same\n\nSame');
  });

  test('an unusable part next to a usable one is dropped, never stored as a replacement character', () => {
    expect(description(detailWith({ description: '<p>�</p>', requirements: '<p>Two</p>', benefits: null }))).toBe('Two');
    expect(description(detailWith({ description: '<p>One\u0000</p>', requirements: null, benefits: null }))).toBe('One');
  });

  test('the description is cut at the shared 100,000 characters', () => {
    expect(description(detailWith({ description: `<p>${'x'.repeat(300_000)}</p>`, requirements: null, benefits: null })).length).toBe(100_000);
  });

  test('workplace and type are verbatim when text, null otherwise; any type of value is tolerated', () => {
    const read = (extra: Record<string, unknown>, remove: string[] = []): WorkableDetail => ok(parseDetail(detailWith(extra, remove), '42280F3F66'));
    expect(ok(parseDetail(fixture('synthetic-detail-workplace-remote.json'), '42280F3F66')).workplace).toBe('remote');
    expect(ok(parseDetail(fixture('synthetic-detail-workplace-hybrid.json'), '42280F3F66')).workplace).toBe('hybrid');
    expect(ok(parseDetail(fixture('synthetic-detail-workplace-unknown.json'), '42280F3F66')).workplace).toBe('distributed_first');
    expect(read({ workplace: '  ' }).workplace).toBeNull();
    expect(read({ workplace: 7, type: {} })).toMatchObject({ workplace: null, type: null });
    expect(read({}, ['workplace', 'type', 'remote'])).toMatchObject({ workplace: null, type: null });
    expect(read({ remote: 'maybe' }).workplace).toBe('on_site');
  });

  test('department: absent or null is none; blank names are dropped; order kept', () => {
    const read = (extra: Record<string, unknown>, remove: string[] = []) => ok(parseDetail(detailWith(extra, remove), '42280F3F66')).departments;
    expect(read({ department: null })).toEqual([]);
    expect(read({}, ['department'])).toEqual([]);
    expect(read({ department: ['Product', ' ', 'Design Ops'] })).toEqual(['Product', 'Design Ops']);
  });

  test('draft, internal: parsed as they are (the mapping decides what they mean)', () => {
    expect(ok(parseDetail(fixture('synthetic-detail-draft.json'), '42280F3F66')).state).toBe('draft');
    expect(ok(parseDetail(fixture('synthetic-detail-internal.json'), '42280F3F66')).isInternal).toBe(true);
  });
});

describe('a list is read in linear time', () => {
  test('5,000 rows of one job in 5,000 places', () => {
    const rows = Array.from({ length: 5_000 }, (_, i) => ({ ...realRow(1), locations: [{ city: `City ${i}`, region: 'R', country: 'C', countryCode: 'XX', hidden: false }] }));
    const list = ok<WorkableList>(parseList(listWith(rows)));
    expect(list.jobs).toHaveLength(1);
    expect(list.jobs[0].locations).toHaveLength(5_000);
  });
});

describe('the revision: a never-null content stamp of the list (D26a-2)', () => {
  const one = (change: Record<string, unknown> = {}, remove: string[] = []) => {
    const row = { ...realRow(0), ...change };
    for (const key of remove) delete row[key];
    return ok(parseList(listWith([row]))).jobs[0];
  };
  const base = one().revision;
  const place = (city: string, extra: Record<string, unknown> = {}) => ({ country: 'Spain', countryCode: 'ES', city, region: 'Catalonia', hidden: false, ...extra });

  test('versioned, short, never blank, and the one the job carries', () => {
    expect(STAMP_VERSION).toBe('k1');
    expect(base).toMatch(/^k1:[0-9a-z]+:[0-9a-f]{16}$/);
    expect(base.length).toBeLessThanOrEqual(40); // the column allows 256 (postings_ats_revision_check)
    expect(jobStamp(one())).toBe(base);
  });

  test('the stamp of the whole real list: two distinct jobs, two distinct stamps, stable', () => {
    const jobs = ok(parseList(REAL_LIST)).jobs;
    expect(new Set(jobs.map((job) => job.revision)).size).toBe(2);
    expect(ok(parseList(REAL_LIST)).jobs.map((job) => job.revision)).toEqual(jobs.map((job) => job.revision));
  });

  const CHANGES: [string, Record<string, unknown>][] = [
    ['shortcode', { shortcode: 'ABCDEF0123' }],
    ['title', { title: 'Chief of Staff' }],
    ['url', { url: 'https://apply.workable.com/j/other' }],
    ['application_url', { application_url: 'https://apply.workable.com/j/other/apply' }],
    ['published_on', { published_on: '2026-10-01' }],
    ['published_on removed', { published_on: null }],
    ['employment_type', { employment_type: 'Part-time' }],
    ['department', { department: 'Ops' }],
    ['code', { code: 'REQ-1' }],
    ['a place changed', { locations: [place('Madrid')] }],
    ['a place added', { locations: [place('Barcelona'), place('Madrid')] }],
    ['a place removed', { locations: [] }],
    ['a place country code', { locations: [place('Barcelona', { countryCode: 'FR' })] }],
    ['a hidden place made visible', { locations: [place('Barcelona'), place('Madrid', { hidden: false })] }],
  ];
  test.each(CHANGES)('a change of %s changes the stamp', (_name, change) => {
    expect(one(change).revision).not.toBe(base);
  });

  const SAME: [string, Record<string, unknown>][] = [
    ['telecommuting', { telecommuting: true }],
    ['created_at', { created_at: '2020-01-01' }],
    ['the row\'s own city, state and country', { city: 'Elsewhere', state: 'X', country: 'Y' }],
    ['education, experience, function, industry', { education: 'BSc', experience: '5y', function: 'F', industry: 'I' }],
    ['shortlink', { shortlink: 'https://apply.workable.com/j/zzz' }],
    ['an unknown key', { brand_new_key: 1 }],
    ['a hidden place appearing', { locations: [place('Barcelona'), place('Madrid', { hidden: true })] }],
  ];
  test.each(SAME)('a change of %s does NOT change the stamp (it is not what the list says about the job)', (_name, change) => {
    expect(one(change).revision).toBe(base);
  });

  test('a blank department, employment type or code is the same whether it is null, empty or spaces', () => {
    expect(one({ department: '', employment_type: '  ', code: ' ' }).revision).toBe(one({ department: null, employment_type: null, code: null }).revision);
  });

  test('a missing published_on gives a valid stamp, different from the one with a date, and the same as an empty one', () => {
    const without = one({}, ['published_on']).revision;
    expect(without).toMatch(/^k1:/);
    expect(without).not.toBe(base);
    expect(one({ published_on: null }).revision).toBe(without);
    expect(one({ published_on: '' }).revision).toBe(without);
  });

  test('order independent: the rows of a job and the places of a job in any order give one stamp', () => {
    const rows = ok(parseList(fixture('synthetic-list-group-of-five.json')));
    const raw = (JSON.parse(fixture('synthetic-list-group-of-five.json')) as { jobs: Record<string, unknown>[] }).jobs.filter((row) => row.shortcode === 'S0000G0005');
    const reversed = ok(parseList(listWith([...raw].reverse()))).jobs[0];
    const rotated = ok(parseList(listWith([...raw.slice(2), ...raw.slice(0, 2)]))).jobs[0];
    expect(reversed.revision).toBe(rows.jobs[0].revision);
    expect(rotated.revision).toBe(rows.jobs[0].revision);
    // one row with the same places in another order
    const manyPlaces = [place('A'), place('B'), place('C')];
    expect(one({ locations: manyPlaces }).revision).toBe(one({ locations: [manyPlaces[2], manyPlaces[0], manyPlaces[1]] }).revision);
    // rows that disagree on the employment type, department or code: the pick is fixed, so the order is not seen
    const disagreeing = [{ ...realRow(1), employment_type: 'B', department: 'Y', code: '2' }, { ...realRow(1), employment_type: 'A', department: 'Z', code: '1' }];
    expect(ok(parseList(listWith(disagreeing))).jobs[0].revision).toBe(ok(parseList(listWith([...disagreeing].reverse()))).jobs[0].revision);
  });

  test('a repeated place counts once; the same rows twice are the same job', () => {
    expect(one({ locations: [place('A'), place('A')] }).revision).toBe(one({ locations: [place('A')] }).revision);
  });

  test('the fields cannot run into each other: a title ending where the url begins is not the same content', () => {
    expect(one({ title: 'ab', url: 'c' }).revision).not.toBe(one({ title: 'a', url: 'bc' }).revision);
  });
});
