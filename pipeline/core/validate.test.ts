import { describe, expect, test } from 'vitest';
import { makePosting, makePostings, postingInput } from './fixtures/postings.ts';
import { rawPostingSchema } from './rawPosting.ts';
import { checkUrl, type UrlProblem } from './url.ts';
import { listedPostings, MAX_ISSUES_REPORTED, validatePostings } from './validate.ts';

const base = (overrides: Record<string, unknown> = {}) => ({ ...makePosting(1), ...overrides });

describe('checkUrl: state table', () => {
  const longPath = `https://boards.example.com/${'a'.repeat(2100)}`;
  const cases: [string, string, UrlProblem | null][] = [
    ['plain https', 'https://boards.example.com/acme/jobs/1', null],
    ['https with query and fragment', 'https://boards.example.com/jobs?id=1&x=%20y#top', null],
    ['https with a port', 'https://boards.example.com:8443/jobs/1', null],
    ['upper-case scheme', 'HTTPS://boards.example.com/jobs/1', null],
    ['empty', '', 'empty'],
    ['http', 'http://boards.example.com/jobs/1', 'not_https'],
    ['no scheme', 'boards.example.com/jobs/1', 'not_https'],
    ['javascript', 'javascript:alert(1)', 'not_https'],
    ['protocol-relative', '//boards.example.com/jobs', 'not_https'],
    ['ftp', 'ftp://boards.example.com/x', 'not_https'],
    ['user and password', 'https://user:pass@boards.example.com/jobs/1', 'credentials'],
    ['user only', 'https://user@boards.example.com/jobs/1', 'credentials'],
    ['empty userinfo', 'https://@boards.example.com/jobs/1', 'credentials'],
    ['userinfo disguise', 'https://good.example.com@evil.example.net/jobs', 'credentials'],
    ['@ in the path is fine', 'https://boards.example.com/jobs/@acme', null],
    ['newline', 'https://boards.example.com/jobs/1\nX-Evil: 1', 'control_character'],
    ['tab', 'https://boards.example.com/jobs/\t1', 'control_character'],
    ['NUL', 'https://boards.example.com/jobs/\u00001', 'control_character'],
    ['C1 control', 'https://boards.example.com/jobs/\u00851', 'control_character'],
    ['space', 'https://boards.example.com/jobs/ 1', 'whitespace'],
    ['no-break space', 'https://boards.example.com/jobs/ 1', 'whitespace'],
    ['backslash', 'https://boards.example.com\\jobs', 'backslash'],
    ['too long', longPath, 'too_long'],
    ['no host', 'https:///jobs/1', 'no_host'],
    ['no host, many slashes', 'https:////jobs/1', 'no_host'],
    ['port only', 'https://:443/jobs', 'unparseable'],
    ['unparseable', 'https://exa mple', 'whitespace'],
    ['bad port', 'https://boards.example.com:99999/x', 'unparseable'],
  ];
  test.each(cases)('%s', (_name, url, expected) => {
    expect(checkUrl(url)).toBe(expected);
  });
  test('exactly 2048 characters passes, 2049 does not', () => {
    const prefix = 'https://boards.example.com/';
    expect(checkUrl(prefix + 'a'.repeat(2048 - prefix.length))).toBeNull();
    expect(checkUrl(prefix + 'a'.repeat(2049 - prefix.length))).toBe('too_long');
  });
});

describe('RawPosting schema: accepts and rejects', () => {
  test('accepts a complete posting, including every nullable left null', () => {
    expect(rawPostingSchema.safeParse(makePosting(1)).success).toBe(true);
    const nulls = base({
      locationRaw: null, workplaceRaw: null, employmentTypeRaw: null, salaryRaw: null, salary: null,
      departmentRaw: null, teamRaw: null, requisitionId: null, descriptionText: '',
      postedAt: { value: null, precision: 'unknown' },
    });
    expect(rawPostingSchema.safeParse(nulls).success).toBe(true);
  });

  test('accepts several locations, structured pay, a requisition id and an unlisted posting', () => {
    const rich = base({
      locationsRaw: ['Berlin', 'Paris'],
      salary: { min: 50000, max: 70000, currency: 'EUR', period: 'year' },
      requisitionId: 'REQ-1234',
      listed: false,
      postedAt: { value: new Date('2026-12-21T09:30:00.000Z'), precision: 'exact' },
    });
    expect(rawPostingSchema.safeParse(rich).success).toBe(true);
  });

  test.each([
    ['the epoch', 0],
    ['the last millisecond of year 9999', 253_402_300_799_999],
  ])('accepts an exact postedAt at %s (D8a-4 boundaries)', (_name, ms) => {
    expect(rawPostingSchema.safeParse(base({ postedAt: { value: new Date(ms), precision: 'exact' } })).success).toBe(true);
  });

  const rejects: [string, Record<string, unknown>, string][] = [
    ['an empty external id', { externalId: '' }, 'externalId'],
    ['a blank external id', { externalId: '   ' }, 'externalId'],
    ['an external id that is not a string', { externalId: 42 }, 'externalId'],
    ['a missing title', { titleRaw: '' }, 'titleRaw'],
    ['a blank title', { titleRaw: ' \t' }, 'titleRaw'],
    ['an empty clean title', { titleClean: '' }, 'titleClean'],
    ['an http url', { url: 'http://boards.example.com/1' }, 'url'],
    ['credentials in the apply url', { applyUrl: 'https://u:p@boards.example.com/1' }, 'applyUrl'],
    ['a control character in the url', { url: 'https://boards.example.com/\u00071' }, 'url'],
    ['a missing apply url', { applyUrl: undefined }, 'applyUrl'],
    ['NUL in a title', { titleRaw: 'Role\u0000' }, 'titleRaw'],
    ['a lone surrogate in a description', { descriptionText: 'ok \ud800 bad' }, 'descriptionText'],
    ['a title over the cap', { titleRaw: 'x'.repeat(501) }, 'titleRaw'],
    ['a source in capitals', { source: 'Greenhouse' }, 'source'],
    ['a source with a dash', { source: 'my-ats' }, 'source'],
    ['an unknown extra field', { design: true }, ''],
    ['a missing department key (not null)', { departmentRaw: undefined }, 'departmentRaw'],
    ['listed as a string', { listed: 'yes' }, 'listed'],
    ['an invalid date', { postedAt: { value: new Date('nope'), precision: 'exact' } }, 'postedAt.value'],
    ['exact precision with no date', { postedAt: { value: null, precision: 'exact' } }, 'postedAt'],
    ['unknown precision with a date', { postedAt: { value: new Date(0), precision: 'unknown' } }, 'postedAt'],
    ['day precision with a time of day', { postedAt: { value: new Date('2026-12-01T10:00:00.000Z'), precision: 'day' } }, 'postedAt'],
    // D8a-4: a date Postgres cannot store is invalid (1970-01-01 to 9999-12-31T23:59:59.999Z only).
    ['an exact date in the first millisecond of year 10000', { postedAt: { value: new Date(253_402_300_800_000), precision: 'exact' } }, 'postedAt'],
    ['an exact date at the largest JavaScript date', { postedAt: { value: new Date(8_640_000_000_000_000), precision: 'exact' } }, 'postedAt'],
    ['an exact date one millisecond before the epoch', { postedAt: { value: new Date(-1), precision: 'exact' } }, 'postedAt'],
    ['an exact date in year 1 BC (extended negative year)', { postedAt: { value: new Date('-000001-01-01T00:00:00.000Z'), precision: 'exact' } }, 'postedAt'],
    ['a day date in year 10000', { postedAt: { value: new Date(253_402_300_800_000 - (253_402_300_800_000 % 86_400_000)), precision: 'day' } }, 'postedAt'],
    ['a day date before the epoch', { postedAt: { value: new Date(-86_400_000), precision: 'day' } }, 'postedAt'],
    ['a salary with min above max', { salary: { min: 9, max: 1, currency: 'EUR', period: 'year' } }, 'salary'],
    ['a salary currency in lower case', { salary: { min: 1, max: 2, currency: 'eur', period: 'year' } }, 'salary.currency'],
    ['a negative salary', { salary: { min: -1, max: 2, currency: 'EUR', period: 'year' } }, 'salary.min'],
    ['an unknown salary period', { salary: { min: 1, max: 2, currency: 'EUR', period: 'fortnight' } }, 'salary.period'],
    ['a blank requisition id', { requisitionId: ' ' }, 'requisitionId'],
    ['a blank listed location', { locationsRaw: ['Berlin', ' '] }, 'locationsRaw.1'],
    ['more than 100 locations', { locationsRaw: Array.from({ length: 101 }, (_, i) => `City ${i}`) }, 'locationsRaw'],
  ];
  test.each(rejects)('rejects %s', (_name, override, path) => {
    const candidate = { ...makePosting(1), ...override };
    for (const [key, value] of Object.entries(override)) if (value === undefined) delete (candidate as Record<string, unknown>)[key];
    const result = rawPostingSchema.safeParse(candidate);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.map(String).join('.'))).toContain(path);
    }
  });
});

describe('validatePostings', () => {
  test('a valid feed is ok and returns the postings', () => {
    const postings = makePostings(5);
    const result = validatePostings(postings, { source: 'toy' });
    expect(result).toMatchObject({ ok: true, issueCount: 0, issues: [] });
    expect(result.postings).toHaveLength(5);
  });

  test('an empty feed is valid', () => {
    expect(validatePostings([], { source: 'toy' }).ok).toBe(true);
  });

  test('a duplicate externalId inside one feed fails and NAMES the duplicates', () => {
    const postings = [makePosting(1), makePosting(2), makePosting(3, { externalId: 'job-1' }), makePosting(4, { externalId: 'job-2' }), makePosting(5, { externalId: 'job-2' })];
    const result = validatePostings(postings, { source: 'toy' });
    expect(result.ok).toBe(false);
    expect(result.postings).toEqual([]);
    expect(result.issues).toEqual([
      { code: 'duplicate_external_id', externalId: 'job-1', indexes: [0, 2] },
      { code: 'duplicate_external_id', externalId: 'job-2', indexes: [1, 3, 4] },
    ]);
  });

  test('ids that differ only in case or whitespace are different ids (stored exactly)', () => {
    const postings = [makePosting(1, { externalId: 'A1' }), makePosting(2, { externalId: 'a1' }), makePosting(3, { externalId: 'A1 ' })];
    expect(validatePostings(postings, { source: 'toy' }).ok).toBe(true);
  });

  test('a duplicate is found even when one of the copies is itself invalid', () => {
    const invalidCopy = { ...makePosting(1), url: 'http://x.example.com/1' };
    const result = validatePostings([makePosting(1), invalidCopy], { source: 'toy' });
    expect(result.issues.map((i) => i.code).sort()).toEqual(['duplicate_external_id', 'invalid_posting']);
  });

  test('ONE invalid posting fails the whole observation (a dropped row would be a false miss)', () => {
    const postings = [...makePostings(3), base({ externalId: 'bad', applyUrl: 'http://x.example.com/1' })];
    const result = validatePostings(postings, { source: 'toy' });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([
      { code: 'invalid_posting', index: 3, externalId: 'bad', path: 'applyUrl', message: 'url not_https' },
    ]);
  });

  test('anything that is not an object is invalid, not a crash', () => {
    const result = validatePostings([null, 7, 'x', [], undefined], { source: 'toy' });
    expect(result.ok).toBe(false);
    expect(result.issueCount).toBe(5);
  });

  test('a posting from another source is rejected', () => {
    const result = validatePostings([makePosting(1, { source: 'other' })], { source: 'toy' });
    expect(result.issues).toEqual([{ code: 'source_mismatch', index: 0, expected: 'toy', actual: 'other' }]);
  });

  test('a titleClean that is not cleanTitle(titleRaw) is rejected (one shared function)', () => {
    const forged = { ...makePosting(1), titleClean: 'Marketing Manager 1 (m/f/d)' };
    const result = validatePostings([forged], { source: 'toy' });
    expect(result.issues).toEqual([
      { code: 'title_clean_mismatch', index: 0, externalId: 'job-1', expected: 'Marketing Manager 1', actual: 'Marketing Manager 1 (m/f/d)' },
    ]);
  });

  test('a listed location in the title is stripped with the posting\'s own location text', () => {
    const posting = makePosting(1, { titleRaw: 'Sales Manager - Lyon', locationRaw: null, locationsRaw: ['Paris', 'Lyon'] });
    expect(posting.titleClean).toBe('Sales Manager');
    expect(validatePostings([posting], { source: 'toy' }).ok).toBe(true);
  });

  test('the report is capped but the count is real', () => {
    const many = Array.from({ length: 80 }, () => ({ nothing: true }));
    const result = validatePostings(many, { source: 'toy' });
    expect(result.issues).toHaveLength(MAX_ISSUES_REPORTED);
    expect(result.issueCount).toBeGreaterThan(MAX_ISSUES_REPORTED);
  });

  test('listedPostings drops unlisted ones', () => {
    const postings = [makePosting(1), makePosting(2, { listed: false }), makePosting(3)];
    expect(listedPostings(postings).map((p) => p.externalId)).toEqual(['job-1', 'job-3']);
  });

  test('postingInput builds what the schema expects (the fixture itself is valid)', () => {
    expect(postingInput(7).externalId).toBe('job-7');
  });
});

describe('RawPosting.revision (D7a, backlog 185)', () => {
  const revisions: [string, unknown, boolean][] = [
    ['null (a feed with no stamp)', null, true],
    ['an ISO stamp, verbatim', '2026-12-20T09:15:00-05:00', true],
    ['a numeric stamp as text', '1766221200', true],
    ['256 characters', 'r'.repeat(256), true],
    ['257 characters', 'r'.repeat(257), false],
    ['an empty string', '', false],
    ['only spaces', '   ', false],
    ['only a tab and a newline', '\t\n', false],
    ['NUL inside', 'r\u00001', false],
    ['a lone surrogate', 'r\ud800', false],
    ['a number (not a string)', 1766221200, false],
    ['undefined (the key is required)', undefined, false],
  ];
  test.each(revisions)('%s', (_name, revision, accepted) => {
    const candidate: Record<string, unknown> = { ...makePosting(1), revision };
    if (revision === undefined) delete candidate.revision;
    const result = rawPostingSchema.safeParse(candidate);
    expect(result.success).toBe(accepted);
    if (!result.success) expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('revision');
  });

  test('a stamp is kept exactly as the feed wrote it (no trimming, no reformatting)', () => {
    const parsed = rawPostingSchema.parse({ ...makePosting(1), revision: ' 2026-12-20T09:15:00Z ' });
    expect(parsed.revision).toBe(' 2026-12-20T09:15:00Z ');
  });
});

describe('validatePostings with the unchanged list (third argument)', () => {
  const expected = { source: 'toy' } as const;
  const entry = (n: number, revision = 'r1') => ({ externalId: `job-${n}`, revision });

  const results: { name: string; postings: unknown[]; unchanged?: unknown[]; ok: boolean; codes: string[] }[] = [
    { name: 'no third argument is the old behaviour', postings: makePostings(2), ok: true, codes: [] },
    { name: 'an empty list', postings: makePostings(2), unchanged: [], ok: true, codes: [] },
    { name: 'full and unchanged with distinct ids', postings: [makePosting(1)], unchanged: [entry(2), entry(3)], ok: true, codes: [] },
    { name: 'only unchanged entries', postings: [], unchanged: [entry(1), entry(2)], ok: true, codes: [] },
    { name: 'an id in both lists', postings: [makePosting(1)], unchanged: [entry(1)], ok: false, codes: ['duplicate_external_id'] },
    { name: 'an id twice among the unchanged', postings: [], unchanged: [entry(1), entry(1, 'r2')], ok: false, codes: ['duplicate_external_id'] },
    { name: 'a blank revision', postings: [], unchanged: [entry(1, ' ')], ok: false, codes: ['invalid_unchanged'] },
    { name: 'a missing revision', postings: [], unchanged: [{ externalId: 'job-1' }], ok: false, codes: ['invalid_unchanged'] },
    { name: 'a blank id', postings: [], unchanged: [{ externalId: '  ', revision: 'r1' }], ok: false, codes: ['invalid_unchanged'] },
    { name: 'an extra key (content must not travel)', postings: [], unchanged: [{ ...entry(1), titleRaw: 'x' }], ok: false, codes: ['invalid_unchanged'] },
    { name: 'a non-object', postings: [], unchanged: [null, 'job-1', 7], ok: false, codes: ['invalid_unchanged', 'invalid_unchanged', 'invalid_unchanged'] },
    { name: 'a sparse postings array (a hole) is an invalid posting, not an empty list', postings: new Array(1), unchanged: [], ok: false, codes: ['invalid_posting'] },
    { name: 'a hole among valid postings', postings: [makePosting(1), , makePosting(3)], unchanged: [], ok: false, codes: ['invalid_posting'] },
    { name: 'a sparse unchanged array (a hole) is an invalid unchanged entry, not an empty list', postings: [], unchanged: new Array(2), ok: false, codes: ['invalid_unchanged', 'invalid_unchanged'] },
    { name: 'an invalid posting and an invalid unchanged entry are both reported', postings: [{ ...makePosting(1), url: 'http://x' }], unchanged: [entry(2, '')], ok: false, codes: ['invalid_posting', 'invalid_unchanged'] },
  ];

  test.each(results)('$name', ({ postings, unchanged, ok, codes }) => {
    const result = unchanged === undefined ? validatePostings(postings, expected) : validatePostings(postings, expected, unchanged);
    expect(result.ok).toBe(ok);
    expect(result.issues.map((issue) => issue.code)).toEqual(codes);
    expect(result.issueCount).toBe(codes.length);
    if (!ok) {
      expect(result.postings).toEqual([]);
      expect(result.unchanged).toEqual([]);
    }
  });

  // D7a-3: a hole is detected with an OWN-property test, so an inherited entry never stands in for a missing slot.
  const withInheritedEntry = (value: unknown): unknown[] => {
    const list: unknown[] = new Array(1);
    Object.setPrototypeOf(list, Object.assign(Object.create(Array.prototype) as object, { 0: value }));
    return list;
  };

  test('a one-slot postings array whose only valid candidate sits on its prototype is a hole, not a posting (D7a-3)', () => {
    const list = withInheritedEntry(makePosting(1));
    expect(list[0]).toBeDefined();
    const result = validatePostings(list, expected);
    expect(result.ok).toBe(false);
    expect(result.issues).toMatchObject([{ code: 'invalid_posting', index: 0, externalId: null }]);
    expect(result.postings).toEqual([]);
  });

  test('a one-slot unchanged array whose only valid candidate sits on its prototype is a hole, not an entry (D7a-3)', () => {
    const list = withInheritedEntry(entry(1));
    expect(list[0]).toBeDefined();
    const result = validatePostings([], expected, list);
    expect(result.ok).toBe(false);
    expect(result.issues).toMatchObject([{ code: 'invalid_unchanged', index: 0, externalId: null }]);
    expect(result.unchanged).toEqual([]);
  });

  test('ValidationResult returns the checked unchanged entries when ok, in order', () => {
    const result = validatePostings([makePosting(1)], expected, [entry(3, 'rB'), entry(2, 'rA')]);
    expect(result.unchanged).toEqual([entry(3, 'rB'), entry(2, 'rA')]);
    expect(result.postings).toHaveLength(1);
  });

  test('a duplicate across the lists names the indexes: the postings first, then the unchanged entries after them', () => {
    const result = validatePostings([makePosting(1), makePosting(2)], expected, [entry(9), entry(2)]);
    expect(result.issues).toEqual([{ code: 'duplicate_external_id', externalId: 'job-2', indexes: [1, 3] }]);
  });

  test('an invalid unchanged entry is reported with its position in the unchanged list, the path and the id', () => {
    const result = validatePostings([makePosting(1)], expected, [entry(2), entry(3, '')]);
    expect(result.issues).toEqual([
      { code: 'invalid_unchanged', index: 1, externalId: 'job-3', path: 'revision', message: expect.any(String) },
    ]);
  });

  test('listedPostings is about full postings only: unchanged entries are not in it', () => {
    const result = validatePostings([makePosting(1), makePosting(2, { listed: false })], expected, [entry(3)]);
    expect(listedPostings(result.postings)).toHaveLength(1);
    expect(result.unchanged).toHaveLength(1);
  });
});
