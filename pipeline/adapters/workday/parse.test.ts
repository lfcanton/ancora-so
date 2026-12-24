// Row D26d: the list and the detail, parsed (every schema rule of the brief, decisions 3 to 5), the safe path, the stable list stamp.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { isSafeExternalPath, LIST_STAMP_VERSION, listStamp, MAX_EXTERNAL_PATH_LENGTH, MAX_PAGE_ITEMS, parseDetail, parseListPage, requisitionFromPath } from './parse.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const item = (overrides: Record<string, unknown> = {}) => ({ title: 'Role', externalPath: '/job/Place/Role_R-1', locationsText: 'Place', postedOn: 'Posted Today', bulletFields: ['R-1'], ...overrides });
const page = (jobPostings: unknown, total: unknown = 1, extra: Record<string, unknown> = {}) => JSON.stringify({ total, jobPostings, ...extra });
const info = (overrides: Record<string, unknown> = {}) => JSON.stringify({ jobPostingInfo: { title: 'Role', jobDescription: '<p>Text</p>', jobReqId: 'R-1', ...overrides } });

describe('parseListPage: the fixtures', () => {
  test('page 1: total 3, two postings with every field, the requisition from bulletFields', () => {
    const parsed = parseListPage(fixture('list-page-1.json'));
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.value.total).toBe(3);
    expect(parsed.value.items).toEqual([
      { title: 'Senior Product Designer', externalPath: '/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001', locationsText: 'Eindhoven, Netherlands', postedOn: 'Posted Today', bulletFields: ['R-100001'], listId: 'R-100001' },
      { title: 'UX Researcher (m/f/d)', externalPath: '/job/Amsterdam-Netherlands/UX-Researcher_R-100002', locationsText: '2 Locations', postedOn: 'Posted Yesterday', bulletFields: ['R-100002'], listId: 'R-100002' },
    ]);
  });

  test('the empty board is total 0 and no postings: a healthy empty board, not an error', () => {
    expect(parseListPage(fixture('list-empty.json'))).toEqual({ kind: 'ok', value: { total: 0, items: [] } });
  });

  test('every postedOn form is kept VERBATIM (the empty one becomes null: not stated)', () => {
    const parsed = parseListPage(fixture('list-posted-forms.json'));
    expect(parsed.kind === 'ok' && parsed.value.items.map((entry) => entry.postedOn)).toEqual([
      'Posted Today', 'Posted Yesterday', 'Posted 3 Days Ago', 'Posted 1 Day Ago', 'Posted 30+ Days Ago', 'posted today', 'Publicado hace 3 días', null,
    ]);
  });

  test('a title with entities stays verbatim (no decoding, no cleaning here)', () => {
    const parsed = parseListPage(fixture('list-title-entities.json'));
    expect(parsed.kind === 'ok' && parsed.value.items[0].title).toBe('Research &amp; Insights Lead &lt;EMEA&gt; — 100% "remote"');
  });
});

describe('parseListPage: the schema rules', () => {
  const schemaCases: readonly { readonly name: string; readonly body: string; readonly message: string }[] = [
    { name: 'an array root', body: '[]', message: 'the list body is not an object' },
    { name: 'a string root', body: '"x"', message: 'the list body is not an object' },
    { name: 'null root', body: 'null', message: 'the list body is not an object' },
    { name: 'a missing jobPostings (never an empty board)', body: fixture('list-missing-jobpostings.json'), message: 'jobPostings is not an array' },
    { name: 'a null jobPostings (never an empty board)', body: fixture('list-null-jobpostings.json'), message: 'jobPostings is not an array' },
    { name: 'jobPostings as an object', body: page({}), message: 'jobPostings is not an array' },
    { name: 'jobPostings as a string', body: page('[]'), message: 'jobPostings is not an array' },
    { name: 'a total as a string', body: fixture('list-total-string.json'), message: 'total is not a non-negative integer' },
    { name: 'a missing total', body: JSON.stringify({ jobPostings: [] }), message: 'total is not a non-negative integer' },
    { name: 'a null total', body: page([], null), message: 'total is not a non-negative integer' },
    { name: 'a negative total', body: page([], -1), message: 'total is not a non-negative integer' },
    { name: 'a fractional total', body: page([], 1.5), message: 'total is not a non-negative integer' },
    { name: 'a total above the safe integers', body: page([], 2 ** 53), message: 'total is not a non-negative integer' },
    { name: 'a total of 1e999 (Infinity)', body: '{"total":1e999,"jobPostings":[]}', message: 'total is not a non-negative integer' },
    { name: 'a posting that is a string', body: page(['x']), message: 'jobPostings[0] is not an object' },
    { name: 'a posting that is null', body: page([null]), message: 'jobPostings[0] is not an object' },
    { name: 'a posting that is an array', body: page([[]]), message: 'jobPostings[0] is not an object' },
    { name: 'a missing title', body: page([item({ title: undefined })]), message: 'jobPostings[0].title is not a non-blank string' },
    { name: 'a blank title', body: page([item({ title: '  \t' })]), message: 'jobPostings[0].title is not a non-blank string' },
    { name: 'a numeric title', body: page([item({ title: 5 })]), message: 'jobPostings[0].title is not a non-blank string' },
    { name: 'a null title', body: page([item({ title: null })]), message: 'jobPostings[0].title is not a non-blank string' },
    { name: 'a missing externalPath', body: page([item({ externalPath: undefined })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'an externalPath that does not start with /', body: page([item({ externalPath: 'job/x_R-1' })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'an externalPath with a query', body: page([item({ externalPath: '/job/x_R-1?a=b' })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'an externalPath with a fragment', body: page([item({ externalPath: '/job/x_R-1#top' })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'a protocol-relative externalPath', body: page([item({ externalPath: '//evil.example/x' })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'an externalPath with a dot segment', body: page([item({ externalPath: '/job/../../x' })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'an externalPath that is too long', body: page([item({ externalPath: `/${'a'.repeat(MAX_EXTERNAL_PATH_LENGTH)}` })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'a numeric externalPath', body: page([item({ externalPath: 5 })]), message: 'jobPostings[0].externalPath is not a safe path' },
    { name: 'a locationsText that is a number', body: page([item({ locationsText: 5 })]), message: 'jobPostings[0].locationsText is not a string' },
    { name: 'a locationsText that is an array', body: page([item({ locationsText: ['a'] })]), message: 'jobPostings[0].locationsText is not a string' },
    { name: 'a postedOn that is a number', body: page([item({ postedOn: 3 })]), message: 'jobPostings[0].postedOn is not a string' },
    { name: 'a postedOn that is an object', body: page([item({ postedOn: {} })]), message: 'jobPostings[0].postedOn is not a string' },
    { name: 'a null bulletFields (an array is array-or-ABSENT)', body: page([item({ bulletFields: null })]), message: 'jobPostings[0].bulletFields is not an array' },
    { name: 'a bulletFields that is a string', body: page([item({ bulletFields: 'R-1' })]), message: 'jobPostings[0].bulletFields is not an array' },
    { name: 'a bulletFields member that is a number', body: page([item({ bulletFields: ['R-1', 2] })]), message: 'jobPostings[0].bulletFields[1] is not a string' },
    { name: 'a bulletFields member that is null', body: page([item({ bulletFields: [null] })]), message: 'jobPostings[0].bulletFields[0] is not a string' },
    { name: 'a duplicate externalPath on a page', body: fixture('list-duplicate-path.json'), message: 'jobPostings[1].externalPath repeats an earlier posting of the page' },
    { name: 'the second posting is the bad one', body: page([item(), item({ externalPath: '/job/y_R-2', title: '' })], 2), message: 'jobPostings[1].title is not a non-blank string' },
    { name: 'more postings than a page may carry', body: page(Array.from({ length: MAX_PAGE_ITEMS + 1 }, (_, i) => item({ externalPath: `/job/p/x_R-${i}` })), 101), message: `jobPostings has more than ${MAX_PAGE_ITEMS} entries` },
  ];

  test.each(schemaCases)('$name is schema_changed, naming the path and no value', ({ body, message }) => {
    expect(parseListPage(body)).toEqual({ kind: 'schema_changed', message });
  });

  test.each(['', '{', '<html>', 'not json', '{"total":1,"jobPostings":[', 'undefined'])('a body that is not JSON (%j) is malformed', (body) => {
    expect(parseListPage(body)).toEqual({ kind: 'malformed', message: 'the list body is not valid JSON' });
  });

  test('absent, null and blank scalars are tolerated and become null; an absent bulletFields is []', () => {
    const parsed = parseListPage(page([item({ locationsText: null, postedOn: '   ', bulletFields: undefined }), item({ externalPath: '/job/p/y_R-2', locationsText: undefined, postedOn: undefined })], 2));
    expect(parsed.kind === 'ok' && parsed.value.items.map((entry) => [entry.locationsText, entry.postedOn, entry.bulletFields])).toEqual([[null, null, []], [null, null, ['R-1']]]);
  });

  test('unknown extra keys, on the page and on a posting, are ignored', () => {
    const parsed = parseListPage(page([item({ somethingNew: { a: 1 } })], 1, { facets: [{ x: 1 }], userAuthenticated: false, brandNew: true }));
    expect(parsed.kind).toBe('ok');
  });

  test('a message never carries a value of the feed', () => {
    const parsed = parseListPage(page([item({ externalPath: '/job/secret-token?x=1' })]));
    expect(parsed.kind === 'schema_changed' && parsed.message).not.toContain('secret-token');
  });

  test('a page of exactly MAX_PAGE_ITEMS postings is accepted', () => {
    const parsed = parseListPage(page(Array.from({ length: MAX_PAGE_ITEMS }, (_, i) => item({ externalPath: `/job/p/x_R-${i}` })), MAX_PAGE_ITEMS));
    expect(parsed.kind).toBe('ok');
  });

  test('the requisition id of the list is bulletFields[0], else the number inside the path, else null', () => {
    const ids = (entry: Record<string, unknown>) => {
      const parsed = parseListPage(page([entry]));
      return parsed.kind === 'ok' ? parsed.value.items[0].listId : parsed.kind;
    };
    expect(ids(item())).toBe('R-1');
    expect(ids(item({ bulletFields: [''], externalPath: '/job/p/Role_R-77' }))).toBe('R-77');
    expect(ids(item({ bulletFields: undefined, externalPath: '/job/p/Role_R-77' }))).toBe('R-77');
    expect(ids(item({ bulletFields: undefined, externalPath: '/job/p/no-number' }))).toBeNull();
  });
});

describe('isSafeExternalPath and requisitionFromPath', () => {
  test.each([
    ['/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001', true],
    ['/job/Zürich/x_1', false], // non-ASCII must be percent-encoded
    ['/job/Z%C3%BCrich/x_1', true],
    ['/job/a/b_c', true],
    ["/job/it's/x_1", true],
    ['/', false],
    ['', false],
    ['/job//x', false],
    ['/job/x/', false],
    ['/job/./x', false],
    ['/job/%2e%2e/x', false],
    ['/job/%2E%2E/x', false],
    ['/job/a%2Fb/x', false],
    ['/job/a%5Cb/x', false],
    ['/job/a\\b', false],
    ['/job/a b', false],
    ['/job/a\tb', false],
    ['/job/a\nb', false],
    ['/job/a\u0000b', false],
    [`/${'a'.repeat(MAX_EXTERNAL_PATH_LENGTH - 1)}`, true],
    [`/${'a'.repeat(MAX_EXTERNAL_PATH_LENGTH)}`, false],
  ])('%j is safe: %s', (path, safe) => {
    expect(isSafeExternalPath(path)).toBe(safe);
  });

  test.each([
    ['/job/Eindhoven/Senior-Product-Designer_R-100001', 'R-100001'],
    ['/job/p/Role_12345', '12345'],
    ['/job/p/Role_A_B_R9', 'R9'],
    ['/job/p/no-underscore', null],
    ['/job/p/Role_', null],
    ['/job/p/Role_-bad', null],
    ['/job/p/Role_R-1/extra', null],
  ])('the number inside %s is %s', (path, expected) => {
    expect(requisitionFromPath(path)).toBe(expected);
  });
});

describe('parseDetail: the fixtures and every rule', () => {
  test('the full detail of §2.1c: facts read, the rest ignored', () => {
    const parsed = parseDetail(fixture('detail-R-100001.json'));
    expect(parsed).toEqual({
      kind: 'ok',
      value: {
        title: 'Senior Product Designer',
        location: 'Eindhoven, Netherlands',
        timeType: 'Full time',
        jobReqId: 'R-100001',
        externalUrl: 'https://philips.wd3.myworkdayjobs.com/en-US/jobs-and-careers/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001',
        locationNames: ['Eindhoven, Netherlands', 'Netherlands'],
        descriptionText: expect.stringContaining('We are hiring a Senior Product Designer'),
      },
    });
  });

  test('the minimal detail has no title and no externalUrl: both null', () => {
    const parsed = parseDetail(fixture('detail-R-100004-minimal.json'));
    expect(parsed.kind === 'ok' && [parsed.value.title, parsed.value.externalUrl]).toEqual([null, null]);
  });

  test('the descriptors are the DISTINCT non-blank names of jobRequisitionLocation and country, in that order', () => {
    const names = (overrides: Record<string, unknown>) => {
      const parsed = parseDetail(info(overrides));
      return parsed.kind === 'ok' ? parsed.value.locationNames : parsed.kind;
    };
    expect(names({ jobRequisitionLocation: { descriptor: 'A' }, country: { descriptor: 'B' } })).toEqual(['A', 'B']);
    expect(names({ jobRequisitionLocation: { descriptor: 'A' }, country: { descriptor: 'A' } })).toEqual(['A']);
    expect(names({ jobRequisitionLocation: { descriptor: ' ' }, country: { descriptor: 'B' } })).toEqual(['B']);
    expect(names({ jobRequisitionLocation: null, country: null })).toEqual([]);
    expect(names({})).toEqual([]);
    expect(names({ jobRequisitionLocation: {}, country: { id: 'x' } })).toEqual([]);
  });

  const schemaCases: readonly { readonly name: string; readonly body: string; readonly message: string }[] = [
    { name: 'an array root', body: '[]', message: 'the detail body is not an object' },
    { name: 'a missing jobPostingInfo', body: fixture('detail-no-info.json'), message: 'jobPostingInfo is not an object' },
    { name: 'a null jobPostingInfo', body: JSON.stringify({ jobPostingInfo: null }), message: 'jobPostingInfo is not an object' },
    { name: 'a missing jobDescription (never an erased description)', body: fixture('detail-no-description.json'), message: 'jobPostingInfo.jobDescription is not a string' },
    { name: 'a null jobDescription', body: fixture('detail-null-description.json'), message: 'jobPostingInfo.jobDescription is not a string' },
    { name: 'a numeric jobDescription', body: info({ jobDescription: 5 }), message: 'jobPostingInfo.jobDescription is not a string' },
    { name: 'a jobDescription of only NUL characters (damaged, never empty)', body: info({ jobDescription: '<p>\u0000\u0000</p>' }), message: 'jobPostingInfo.jobDescription has no usable text' },
    { name: 'a jobDescription of only replacement characters', body: info({ jobDescription: '��' }), message: 'jobPostingInfo.jobDescription has no usable text' },
    { name: 'a numeric title', body: info({ title: 5 }), message: 'jobPostingInfo.title is not a string' },
    { name: 'a numeric location', body: info({ location: 5 }), message: 'jobPostingInfo.location is not a string' },
    { name: 'a numeric timeType', body: info({ timeType: 1 }), message: 'jobPostingInfo.timeType is not a string' },
    { name: 'a numeric jobReqId', body: info({ jobReqId: 5 }), message: 'jobPostingInfo.jobReqId is not a string' },
    { name: 'an externalUrl that is not a string', body: info({ externalUrl: 5 }), message: 'jobPostingInfo.externalUrl is not a string' },
    { name: 'an externalUrl that is not a URL', body: info({ externalUrl: 'not a url' }), message: 'jobPostingInfo.externalUrl is not a usable URL' },
    { name: 'an externalUrl that is javascript:', body: info({ externalUrl: 'javascript:alert(1)' }), message: 'jobPostingInfo.externalUrl is not a usable URL' },
    { name: 'a jobRequisitionLocation that is a string', body: info({ jobRequisitionLocation: 'x' }), message: 'jobPostingInfo.jobRequisitionLocation is not an object with a string descriptor' },
    { name: 'a jobRequisitionLocation descriptor that is a number', body: info({ jobRequisitionLocation: { descriptor: 5 } }), message: 'jobPostingInfo.jobRequisitionLocation is not an object with a string descriptor' },
    { name: 'a country that is an array', body: info({ country: [] }), message: 'jobPostingInfo.country is not an object with a string descriptor' },
  ];

  test.each(schemaCases)('$name is schema_changed', ({ body, message }) => {
    expect(parseDetail(body)).toEqual({ kind: 'schema_changed', message });
  });

  test.each(['', '<html></html>', '{"jobPostingInfo":', 'Just a moment...'])('a body that is not JSON (%j) is malformed', (body) => {
    expect(parseDetail(body)).toEqual({ kind: 'malformed', message: 'the detail body is not valid JSON' });
  });

  test('an explicit empty description is a confirmed EMPTY description (""), a description of tags only too', () => {
    for (const html of ['', '   ', '<p> </p>', '<div></div>']) {
      const parsed = parseDetail(info({ jobDescription: html }));
      expect(parsed.kind === 'ok' && parsed.value.descriptionText, JSON.stringify(html)).toBe('');
    }
  });

  test('the description is HTML turned into text ONCE: a literal &amp;lt; comes out as &lt;', () => {
    const parsed = parseDetail(info({ jobDescription: '<p>a &amp;lt; b &amp; c</p>' }));
    expect(parsed.kind === 'ok' && parsed.value.descriptionText).toBe('a &lt; b & c');
  });

  test('a repaired description keeps its text: a lone surrogate or NUL is repaired, the rest stays', () => {
    const parsed = parseDetail(info({ jobDescription: '<p>ok\u0000text</p>' }));
    expect(parsed.kind === 'ok' && parsed.value.descriptionText).toBe('oktext');
  });

  test('absent, null and blank optional scalars become null', () => {
    const parsed = parseDetail(JSON.stringify({ jobPostingInfo: { jobDescription: '<p>x</p>', title: null, location: '  ', timeType: undefined, jobReqId: '' } }));
    expect(parsed.kind === 'ok' && [parsed.value.title, parsed.value.location, parsed.value.timeType, parsed.value.jobReqId]).toEqual([null, null, null, null]);
  });

  test('startDate, hiringOrganization, similarJobs and canApply are never read (a hostile value there changes nothing)', () => {
    const base = parseDetail(info());
    const noisy = parseDetail(JSON.stringify({ jobPostingInfo: { title: 'Role', jobDescription: '<p>Text</p>', jobReqId: 'R-1', startDate: 5, canApply: 'x', posted: [], questionnaireId: {} }, hiringOrganization: 7, similarJobs: 'x' }));
    expect(noisy).toEqual(base);
  });
});

describe('listStamp: the stable stamp of a list entry (the stored revision)', () => {
  const base = { title: 'Role', locationsText: 'Place' as string | null, externalPath: '/job/p/Role_R-1' };

  test('it carries the version, is never blank and is short', () => {
    const stamp = listStamp(base);
    expect(stamp.startsWith(`${LIST_STAMP_VERSION}:`)).toBe(true);
    expect(stamp.trim()).not.toBe('');
    expect(stamp.length).toBeLessThanOrEqual(40);
  });

  test('it is a pure function: the same entry, the same stamp, always', () => {
    expect(listStamp(base)).toBe(listStamp({ ...base }));
    expect(listStamp(base)).toMatch(/^w1:[0-9a-z]+:[0-9a-f]{16}$/);
  });

  test('it does NOT move with postedOn: the relative phrase changes every day and must never refetch a detail', () => {
    const today = parseListPage(page([item({ postedOn: 'Posted Today' })]));
    const later = parseListPage(page([item({ postedOn: 'Posted 30+ Days Ago' })]));
    expect(today.kind === 'ok' && later.kind === 'ok' && listStamp(today.value.items[0])).toBe(later.kind === 'ok' ? listStamp(later.value.items[0]) : '');
  });

  test.each([
    { name: 'a changed title', other: { ...base, title: 'Role 2' } },
    { name: 'a changed location text', other: { ...base, locationsText: 'Elsewhere' } },
    { name: 'a location text that appears', other: { ...base, locationsText: null } },
    { name: 'a changed path', other: { ...base, externalPath: '/job/p/Role_R-2' } },
    { name: 'a one-character change deep in a long title', other: { ...base, title: 'a'.repeat(5000) + 'b' }, from: { ...base, title: 'a'.repeat(5000) + 'c' } },
    { name: 'the same characters moved between fields', other: { title: 'RolePlace', locationsText: null, externalPath: base.externalPath }, from: { title: 'Role', locationsText: 'Place', externalPath: base.externalPath } },
  ])('$name changes the stamp', ({ other, from }) => {
    expect(listStamp(other)).not.toBe(listStamp(from ?? base));
  });

  test('a million distinct entries do not collide in their stamps (a smoke test of the hash, 20,000 here)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20_000; i += 1) seen.add(listStamp({ title: `Role ${i}`, locationsText: 'x', externalPath: `/job/p/Role-${i}_R-${i}` }));
    expect(seen.size).toBe(20_000);
  });
});
