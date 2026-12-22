// Row D7b: the pure parser (every schema rule of the Lead's decision 2) on the real captures and on
// synthetic failures. Messages name a path and an index and never a value.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseDetail, parseIndex } from './parse.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const realIndex = JSON.parse(fixture('real-index.json')) as { jobs: Record<string, unknown>[]; meta: { total: number } };
const realDetail = JSON.parse(fixture('real-detail-6231027004.json')) as Record<string, unknown>;

/** The real index with `change` applied to a deep copy. */
function indexWith(change: (body: { jobs: Record<string, unknown>[]; meta: Record<string, unknown> }) => void): string {
  const copy = JSON.parse(JSON.stringify(realIndex)) as { jobs: Record<string, unknown>[]; meta: Record<string, unknown> };
  change(copy);
  return JSON.stringify(copy);
}
function detailWith(change: (body: Record<string, unknown>) => void): string {
  const copy = JSON.parse(JSON.stringify(realDetail)) as Record<string, unknown>;
  change(copy);
  return JSON.stringify(copy);
}

describe('parseIndex: the real capture', () => {
  test('7 jobs, the total, and every field read', () => {
    const parsed = parseIndex(fixture('real-index.json'));
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.value.total).toBe(7);
    expect(parsed.value.jobs).toHaveLength(7);
    expect(parsed.value.jobs[0]).toEqual({
      id: 6231027004,
      title: 'Product Designer, Core Experience',
      absoluteUrl: 'https://boards.greenhouse.io/figma/jobs/6231027004?gh_jid=6231027004',
      updatedAt: '2026-10-29T09:58:28-04:00',
      firstPublished: new Date('2026-10-26T14:48:17.000Z'),
      locationName: 'San Francisco, CA • New York, NY • United States',
      requisitionId: '2668',
    });
  });

  test('the title is verbatim, a trailing space included', () => {
    const parsed = parseIndex(fixture('real-index.json'));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value.jobs.map((job) => job.title)).toContain('Director, Product Design - Systems & Infrastructure ');
  });

  test('the empty board is valid', () => {
    expect(parseIndex(fixture('synthetic-empty.json'))).toEqual({ kind: 'ok', value: { jobs: [], total: 0 } });
  });
});

type IndexCase = readonly [name: string, body: string, kind: 'malformed' | 'schema_changed', message: RegExp];

const INDEX_FAILURES: readonly IndexCase[] = [
  ['not JSON: an HTML page', fixture('synthetic-html-200.html'), 'malformed', /not valid JSON/],
  ['not JSON: a truncated body', fixture('synthetic-truncated-index.json'), 'malformed', /not valid JSON/],
  ['not JSON: an empty body', '', 'malformed', /not valid JSON/],
  ['the body is an array', '[]', 'schema_changed', /not an object/],
  ['the body is null', 'null', 'schema_changed', /not an object/],
  ['no jobs', fixture('synthetic-schema-no-jobs.json'), 'schema_changed', /jobs is not an array/],
  ['jobs is an object', fixture('synthetic-schema-jobs-object.json'), 'schema_changed', /jobs is not an array/],
  ['no meta', '{"jobs":[]}', 'schema_changed', /meta is not an object/],
  ['meta.total is a string', fixture('synthetic-schema-total-string.json'), 'schema_changed', /meta\.total/],
  ['meta.total is negative', '{"jobs":[],"meta":{"total":-1}}', 'schema_changed', /meta\.total/],
  ['meta.total is fractional', '{"jobs":[],"meta":{"total":1.5}}', 'schema_changed', /meta\.total/],
  ['a job that is not an object', '{"jobs":[1],"meta":{"total":1}}', 'schema_changed', /jobs\[0\] is not an object/],
  ['a job without an id', fixture('synthetic-schema-job-without-id.json'), 'schema_changed', /jobs\[0\]\.id/],
  ['a job whose id is a string', fixture('synthetic-schema-id-string.json'), 'schema_changed', /jobs\[0\]\.id/],
  ['a job whose id is not a safe integer', indexWith((b) => void (b.jobs[1].id = 2 ** 60)), 'schema_changed', /jobs\[1\]\.id/],
  ['a job whose id is fractional', indexWith((b) => void (b.jobs[1].id = 1.5)), 'schema_changed', /jobs\[1\]\.id/],
  ['a job without a title', indexWith((b) => void delete b.jobs[2].title), 'schema_changed', /jobs\[2\]\.title/],
  ['a job with a blank title', indexWith((b) => void (b.jobs[2].title = '   ')), 'schema_changed', /jobs\[2\]\.title/],
  ['a job whose title is a number', indexWith((b) => void (b.jobs[2].title = 5)), 'schema_changed', /jobs\[2\]\.title/],
  ['a job without absolute_url', indexWith((b) => void delete b.jobs[3].absolute_url), 'schema_changed', /jobs\[3\]\.absolute_url/],
  ['a job whose absolute_url is not a string', indexWith((b) => void (b.jobs[3].absolute_url = null)), 'schema_changed', /jobs\[3\]\.absolute_url/],
  ['a job without updated_at', indexWith((b) => void delete b.jobs[4].updated_at), 'schema_changed', /jobs\[4\]\.updated_at/],
  ['a job with a blank updated_at', indexWith((b) => void (b.jobs[4].updated_at = ' ')), 'schema_changed', /jobs\[4\]\.updated_at/],
  ['an unparseable first_published', fixture('synthetic-schema-bad-first-published.json'), 'schema_changed', /jobs\[2\]\.first_published/],
  ['a first_published that is a number', indexWith((b) => void (b.jobs[0].first_published = 1_700_000_000)), 'schema_changed', /jobs\[0\]\.first_published/],
  ['a first_published without an offset', indexWith((b) => void (b.jobs[0].first_published = '2026-10-26T10:48:17')), 'schema_changed', /jobs\[0\]\.first_published/],
  ['a first_published of an impossible day', indexWith((b) => void (b.jobs[0].first_published = '2026-13-45T10:48:17Z')), 'schema_changed', /jobs\[0\]\.first_published/],
  ['a first_published of 30 February', indexWith((b) => void (b.jobs[0].first_published = '2026-02-30T10:01:00Z')), 'schema_changed', /jobs\[0\]\.first_published/],
  ['a location that is a string', indexWith((b) => void (b.jobs[5].location = 'Berlin')), 'schema_changed', /jobs\[5\]\.location is not an object/],
  ['a location name that is a number', indexWith((b) => void (b.jobs[5].location = { name: 7 })), 'schema_changed', /jobs\[5\]\.location\.name/],
  ['a requisition_id that is an array', indexWith((b) => void (b.jobs[6].requisition_id = [1])), 'schema_changed', /jobs\[6\]\.requisition_id/],
  ['a requisition_id that is a boolean', indexWith((b) => void (b.jobs[6].requisition_id = true)), 'schema_changed', /jobs\[6\]\.requisition_id/],
  ['a requisition_id that is an object', indexWith((b) => void (b.jobs[6].requisition_id = {})), 'schema_changed', /jobs\[6\]\.requisition_id/],
  ['a repeated id', fixture('synthetic-schema-duplicate-id.json'), 'schema_changed', /jobs\[3\]\.id repeats/],
];

describe('parseIndex: failures', () => {
  test.each(INDEX_FAILURES)('%s', (_name, body, kind, message) => {
    const parsed = parseIndex(body);
    expect(parsed.kind).toBe(kind);
    if (parsed.kind === 'ok') return;
    expect(parsed.message).toMatch(message);
  });

  test('a message never quotes a value of the feed', () => {
    const secret = 'SECRET-TITLE-VALUE';
    const parsed = parseIndex(indexWith((b) => void ((b.jobs[0].id = secret), (b.jobs[0].title = secret))));
    expect(parsed.kind).toBe('schema_changed');
    if (parsed.kind !== 'ok') expect(parsed.message).not.toContain(secret);
  });
});

type LenientCase = readonly [name: string, change: (body: { jobs: Record<string, unknown>[]; meta: Record<string, unknown> }) => void, check: (job: ReturnType<typeof firstJob>) => void];
const firstJob = (text: string) => {
  const parsed = parseIndex(text);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value.jobs[0];
};

const LENIENT: readonly LenientCase[] = [
  ['first_published null is allowed (unknown)', (b) => void (b.jobs[0].first_published = null), (job) => expect(job.firstPublished).toBeNull()],
  ['first_published absent is allowed (unknown)', (b) => void delete b.jobs[0].first_published, (job) => expect(job.firstPublished).toBeNull()],
  ['first_published with Z is read', (b) => void (b.jobs[0].first_published = '2026-10-26T10:48:17Z'), (job) => expect(job.firstPublished?.toISOString()).toBe('2026-10-26T10:48:17.000Z')],
  ['location null is allowed (not stated)', (b) => void (b.jobs[0].location = null), (job) => expect(job.locationName).toBeNull()],
  ['location absent is allowed (not stated)', (b) => void delete b.jobs[0].location, (job) => expect(job.locationName).toBeNull()],
  ['location { name: null } is allowed (not stated)', (b) => void (b.jobs[0].location = { name: null }), (job) => expect(job.locationName).toBeNull()],
  ['a whitespace-only location name is "Not stated" (null), by design (D7b-5: no code change; a place of only spaces says nothing)', (b) => void (b.jobs[0].location = { name: '  ' }), (job) => expect(job.locationName).toBeNull()],
  ['requisition_id null is allowed', (b) => void (b.jobs[0].requisition_id = null), (job) => expect(job.requisitionId).toBeNull()],
  ['requisition_id absent is allowed', (b) => void delete b.jobs[0].requisition_id, (job) => expect(job.requisitionId).toBeNull()],
  ['requisition_id a number is read as a string', (b) => void (b.jobs[0].requisition_id = 2668), (job) => expect(job.requisitionId).toBe('2668')],
  ['requisition_id a fractional number is accepted as the shortest round-trip string (D7b-5)', (b) => void (b.jobs[0].requisition_id = 342.5), (job) => expect(job.requisitionId).toBe('342.5')],
  ['requisition_id a large finite number uses the JS round-trip form', (b) => void (b.jobs[0].requisition_id = 1e21), (job) => expect(job.requisitionId).toBe('1e+21')],
  ['requisition_id zero and a negative number are finite numbers', (b) => void (b.jobs[0].requisition_id = -0.5), (job) => expect(job.requisitionId).toBe('-0.5')],
  ['requisition_id blank is null', (b) => void (b.jobs[0].requisition_id = ' '), (job) => expect(job.requisitionId).toBeNull()],
  ['unknown extra keys are ignored', (b) => void ((b.jobs[0].brand_new_field = { a: 1 }), (b.meta.cursor = 'x')), (job) => expect(job.id).toBe(6231027004)],
  ['the revision is the stamp verbatim, spaces and all', (b) => void (b.jobs[0].updated_at = ' 2026-10-29T09:58:28-04:00'), (job) => expect(job.updatedAt).toBe(' 2026-10-29T09:58:28-04:00')],
];

describe('parseIndex: what is allowed', () => {
  test.each(LENIENT)('%s', (_name, change, check) => {
    check(firstJob(indexWith(change)));
  });

  test('meta.total may differ from the number of jobs: the parser reports it, the classifier judges it', () => {
    const parsed = parseIndex(indexWith((b) => void (b.meta.total = 99)));
    expect(parsed.kind === 'ok' && parsed.value.total).toBe(99);
  });
});

describe('parseIndex: requisition_id that is not finite (D7b-5)', () => {
  test('1e999 parses to Infinity in JSON and is schema_changed, naming the path and no value', () => {
    const text = indexWith((b) => void (b.jobs[0].requisition_id = 'PLACEHOLDER')).replace('"PLACEHOLDER"', '1e999');
    const parsed = parseIndex(text);
    expect(parsed.kind).toBe('schema_changed');
    if (parsed.kind !== 'ok') expect(parsed.message).toBe('jobs[0].requisition_id is not a string or a finite number');
  });
});

// D7b-4: first_published is a real calendar date and time, validated BEFORE any conversion
// (Date.parse rolls 2026-02-30 over to March 2; the offset is read as written).
const FIRST_PUBLISHED: ReadonlyArray<readonly [string, string, string | null]> = [
  ['a plain Z instant', '2026-10-26T10:48:17Z', '2026-10-26T10:48:17.000Z'],
  ['fractional seconds', '2026-10-26T10:48:17.123456789Z', '2026-10-26T10:48:17.123Z'],
  ['no seconds', '2026-10-26T10:48Z', '2026-10-26T10:48:00.000Z'],
  ['an offset of +05:30', '2026-12-03T00:13:59+05:30', '2026-12-02T18:43:59.000Z'],
  ['an offset of -04:00 without a colon', '2026-10-26T10:48:17-0400', '2026-10-26T14:48:17.000Z'],
  ['an offset of -00:00 (valid, UTC)', '2026-10-26T10:48:17-00:00', '2026-10-26T10:48:17.000Z'],
  ['an offset of +23:59 (the largest accepted)', '2026-10-26T10:48:17+23:59', '2026-10-25T10:49:17.000Z'],
  ['a leap day in a leap year', '2028-02-29T12:00:00Z', '2028-02-29T12:00:00.000Z'],
  ['a leap day in 2000 (a century divisible by 400)', '2000-02-29T12:00:00Z', '2000-02-29T12:00:00.000Z'],
  ['the last second of a day', '2026-12-31T23:59:59Z', '2026-12-31T23:59:59.000Z'],
  ['midnight', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00.000Z'],
  ['30 days in April', '2026-04-30T10:00:00Z', '2026-04-30T10:00:00.000Z'],
  ['30 February', '2026-02-30T10:01:00Z', null],
  ['29 February in a common year', '2026-02-29T10:00:00Z', null],
  ['29 February in 1900 (a century not divisible by 400)', '1900-02-29T10:00:00Z', null],
  ['31 April', '2026-04-31T10:00:00Z', null],
  ['month 13', '2026-13-01T10:00:00Z', null],
  ['month 0', '2026-00-10T10:00:00Z', null],
  ['day 0', '2026-10-00T10:00:00Z', null],
  ['day 32', '2026-10-32T10:00:00Z', null],
  ['hour 24', '2026-10-26T24:00:00Z', null],
  ['hour 25', '2026-10-26T25:00:00Z', null],
  ['minute 60', '2026-10-26T10:60:00Z', null],
  ['a leap second (second 60)', '2016-12-31T23:59:60Z', null],
  ['second 61', '2026-10-26T10:48:61Z', null],
  ['offset hours 24', '2026-10-26T10:48:17+24:00', null],
  ['offset minutes 60', '2026-10-26T10:48:17+05:60', null],
  ['no offset', '2026-10-26T10:48:17', null],
  ['a date without a time', '2026-10-26', null],
  ['an offset with a lower-case z', '2026-10-26T10:48:17z', null],
  ['a space in place of T', '2026-10-26 10:48:17Z', null],
];

describe('first_published is a real calendar date and time (D7b-4)', () => {
  test.each(FIRST_PUBLISHED)('%s: %s', (_name, value, expected) => {
    const parsed = parseDetail(detailWith((b) => void (b.first_published = value)));
    if (expected === null) {
      expect(parsed.kind).toBe('schema_changed');
      if (parsed.kind !== 'ok') expect(parsed.message).toBe('detail.first_published is not an ISO date-time with an offset');
    } else {
      expect(parsed.kind).toBe('ok');
      if (parsed.kind === 'ok') expect(parsed.value.firstPublished?.toISOString()).toBe(expected);
    }
  });

  test('the index entry is checked the same way, and the message names the path and no value', () => {
    const parsed = parseIndex(indexWith((b) => void (b.jobs[3].first_published = '2026-02-30T10:01:00Z')));
    expect(parsed).toEqual({ kind: 'schema_changed', message: 'jobs[3].first_published is not an ISO date-time with an offset' });
  });
});

describe('parseDetail', () => {
  test('a real detail: the same record plus the content and the departments', () => {
    const parsed = parseDetail(fixture('real-detail-6231027004.json'));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value).toMatchObject({ id: 6231027004, updatedAt: '2026-10-29T09:58:28-04:00', departments: ['Design'] });
    expect(parsed.value.content).toMatch(/^&lt;div class=&quot;content-intro&quot;&gt;/);
  });

  const FAILURES: ReadonlyArray<readonly [string, string, 'malformed' | 'schema_changed', RegExp]> = [
    ['invalid JSON', fixture('synthetic-detail-invalid.json'), 'malformed', /not valid JSON/],
    ['an HTML page', fixture('synthetic-html-200.html'), 'malformed', /not valid JSON/],
    ['an unrelated shape', fixture('synthetic-detail-unrelated.json'), 'schema_changed', /detail\.id/],
    ['an array', '[]', 'schema_changed', /not an object/],
    ['no id', detailWith((b) => void delete b.id), 'schema_changed', /detail\.id/],
    ['content that is a number', detailWith((b) => void (b.content = 5)), 'schema_changed', /detail\.content/],
    ['content that is missing (D7b-2: a changed posting must never lose its description because a key went missing)', detailWith((b) => void delete b.content), 'schema_changed', /^detail\.content is not a string$/],
    ['content that is null', detailWith((b) => void (b.content = null)), 'schema_changed', /^detail\.content is not a string$/],
    ['content that is an array', detailWith((b) => void (b.content = ['x'])), 'schema_changed', /^detail\.content is not a string$/],
    ['content that is an object', detailWith((b) => void (b.content = {})), 'schema_changed', /^detail\.content is not a string$/],
    ['departments that is an object', detailWith((b) => void (b.departments = {})), 'schema_changed', /detail\.departments is not an array/],
    ['a department that is a string', detailWith((b) => void (b.departments = ['Design'])), 'schema_changed', /detail\.departments\[0\] is not an object/],
    ['a department whose name is a number', detailWith((b) => void (b.departments = [{ id: 1, name: 5 }])), 'schema_changed', /detail\.departments\[0\]\.name/],
    ['an unparseable first_published', detailWith((b) => void (b.first_published = 'soon')), 'schema_changed', /detail\.first_published/],
  ];

  test.each(FAILURES)('failure: %s', (_name, body, kind, message) => {
    const parsed = parseDetail(body);
    expect(parsed.kind).toBe(kind);
    if (parsed.kind !== 'ok') expect(parsed.message).toMatch(message);
  });

  const LENIENT_DETAIL: ReadonlyArray<readonly [string, (body: Record<string, unknown>) => void, (detail: Extract<ReturnType<typeof parseDetail>, { kind: 'ok' }>['value']) => void]> = [
    ['an explicit empty content is a confirmed empty description and stays empty', (b) => void (b.content = ''), (d) => expect(d.content).toBe('')],
    ['departments absent is none', (b) => void delete b.departments, (d) => expect(d.departments).toEqual([])],
    ['departments null is none', (b) => void (b.departments = null), (d) => expect(d.departments).toEqual([])],
    ['departments empty is none', (b) => void (b.departments = []), (d) => expect(d.departments).toEqual([])],
    ['two departments keep their order', (b) => void (b.departments = [{ name: 'B' }, { name: 'A' }]), (d) => expect(d.departments).toEqual(['B', 'A'])],
    ['a department without a name or with a blank one is skipped', (b) => void (b.departments = [{ id: 1 }, { name: null }, { name: ' ' }, { name: 'Ops' }]), (d) => expect(d.departments).toEqual(['Ops'])],
    ['offices and ai_* are ignored', (b) => void ((b.offices = 'whatever'), (b.ai_disclaimer = 5)), (d) => expect(d.id).toBe(6231027004)],
  ];

  test.each(LENIENT_DETAIL)('allowed: %s', (_name, change, check) => {
    const parsed = parseDetail(detailWith(change));
    if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}`);
    check(parsed.value);
  });
});
