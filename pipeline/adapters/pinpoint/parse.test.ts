// Row D28a: the pure parse of the Pinpoint feed (decision 3). Tables of cases in data; no request, no clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { MAX_POSTINGS, parseFeed, parseFeedBytes, parseInstant, type PinpointPosting } from './parse.ts';
import { boardOf, feedOf, HOST, jobOf, locationOf, postingOf, postingsOf } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function postings(text: string, host: string = HOST): readonly PinpointPosting[] {
  const parsed = parseFeed(text, host);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value.postings;
}

describe('the real feed (2 postings of the vendor\'s own careers site, captured 2026-12-25)', () => {
  const real = postings(fixture('real-feed.json'), 'workwithus.pinpointhq.com');

  test('both postings, every field the mapping reads, nothing else', () => {
    expect(real).toHaveLength(2);
    const { descriptionText: firstText, ...first } = real[0];
    const { descriptionText: secondText, ...second } = real[1];
    expect(first).toEqual({
      id: '610925',
      title: 'Senior Technical Success Engineer',
      url: 'https://workwithus.pinpointhq.com/en/postings/6fc547ee-7139-41eb-92c8-add28d89e8c5',
      city: 'London',
      locationName: 'Remote',
      workplaceType: 'remote',
      employmentType: 'full_time',
      employmentTypeText: 'Full Time',
      department: 'Technical Success',
      requisitionId: 'PIN-0415',
      compensation: { visible: false, minimum: null, maximum: null, currency: null, frequency: null },
      deadlineAt: null,
    });
    expect(second).toEqual({
      id: '642185',
      title: 'Customer Support Specialist',
      url: 'https://workwithus.pinpointhq.com/en/postings/72a4d698-b0dc-4976-ab4a-ba1e0e63db2e',
      city: 'Washington, DC',
      locationName: 'United States',
      workplaceType: 'remote',
      employmentType: 'full_time',
      employmentTypeText: 'Full Time',
      department: 'Customer Support',
      requisitionId: 'PIN-0420',
      compensation: { visible: false, minimum: null, maximum: null, currency: null, frequency: null },
      deadlineAt: null,
    });
    expect(firstText.length).toBe(7542);
    expect(secondText.length).toBe(5702);
  });

  test('`reporting_to` (a person\'s role) is nowhere in what the parse returns: there is no key for it and its value is not in any field', () => {
    const feed = JSON.parse(fixture('real-feed.json')) as { data: { reporting_to: string }[] };
    expect(feed.data.map((posting) => posting.reporting_to)).toEqual(['Head of Technical Success', 'Head of Support']); // the capture has it
    for (const [index, posting] of real.entries()) {
      const { descriptionText, ...fields } = posting;
      expect(Object.keys(fields).filter((key) => /report/i.test(key))).toEqual([]);
      expect(JSON.stringify(fields)).not.toContain(feed.data[index].reporting_to);
      expect(descriptionText.length).toBeGreaterThan(0);
    }
  });

  test('the description holds the four parts in order, each real label on its own line before its text, markup gone', () => {
    for (const posting of real) {
      const at = ["What you'll do\n", "What you'll bring\n"].map((label) => posting.descriptionText.indexOf(label));
      const benefits = Math.max(posting.descriptionText.indexOf('What we offer\n'), posting.descriptionText.indexOf('What you get\n'));
      expect(at[0]).toBeGreaterThan(0);
      expect(at[1]).toBeGreaterThan(at[0]);
      expect(benefits).toBeGreaterThan(at[1]);
      expect(posting.descriptionText.startsWith('Hi ')).toBe(true); // `description` has no label of its own
      expect(posting.descriptionText).not.toMatch(/<\/?[a-z][^>]*>|<!--/i);
      expect(posting.descriptionText).not.toMatch(/\n{3,}/);
      expect(posting.descriptionText).toBe(posting.descriptionText.trim());
    }
  });
});

describe('what is not our document (nothing here is "zero jobs")', () => {
  const real = fixture('real-feed.json');
  const CASES: [string, string, 'malformed' | 'schema_changed', RegExp][] = [
    ['an HTML page', fixture('synthetic-html-200.html'), 'malformed', /not valid JSON/],
    ['an XML document', fixture('synthetic-xml-200.xml'), 'malformed', /not valid JSON/],
    ['truncated JSON', fixture('synthetic-truncated.json'), 'malformed', /not valid JSON/],
    ['an empty body', '', 'malformed', /not valid JSON/],
    ['white space only', '  \n ', 'malformed', /not valid JSON/],
    ['the plain text "Not Found"', 'Not Found', 'malformed', /not valid JSON/],
    ['a bare array of postings', fixture('synthetic-bare-array.json'), 'schema_changed', /body is not an object/],
    ['the JSON string "[]"', '"[]"', 'schema_changed', /body is not an object/],
    ['null', 'null', 'schema_changed', /body is not an object/],
    ['a number', '3', 'schema_changed', /body is not an object/],
    ['an object with no data key', fixture('synthetic-no-data.json'), 'schema_changed', /no data array/],
    ['`data` as an object', fixture('synthetic-data-not-array.json'), 'schema_changed', /no data array/],
    ['`data` null', fixture('synthetic-data-null.json'), 'schema_changed', /no data array/],
    ['a posting that is not an object', '{"data":["x"]}', 'schema_changed', /^data\[0\] is not an object/],
    ['a posting that is null', '{"data":[null]}', 'schema_changed', /^data\[0\] is not an object/],
    ['a posting that is an array', '{"data":[[]]}', 'schema_changed', /^data\[0\] is not an object/],
    ['a posting with no id', fixture('synthetic-missing-id.json'), 'schema_changed', /^data\[0\]\.id is not a non-blank string/],
    ['a posting with a blank id', fixture('synthetic-blank-id.json'), 'schema_changed', /^data\[0\]\.id is not a non-blank string/],
    ['a posting with a numeric id', fixture('synthetic-numeric-id.json'), 'schema_changed', /^data\[0\]\.id is not a non-blank string/],
    ['a repeated id', fixture('synthetic-duplicate-id.json'), 'schema_changed', /^data\[1\]\.id repeats the id of an earlier posting/],
    ['a posting with no title', fixture('synthetic-missing-title.json'), 'schema_changed', /^data\[0\]\.title is not a non-blank string/],
    ['a posting with a blank title', fixture('synthetic-blank-title.json'), 'schema_changed', /^data\[0\]\.title is not a non-blank string/],
    ['a posting with no url', fixture('synthetic-url-missing.json'), 'schema_changed', /^data\[0\]\.url is not a string/],
    ['a url on another host (a custom domain: UNVERIFIED)', fixture('synthetic-url-other-host.json'), 'schema_changed', /^data\[0\]\.url is not an https URL on the board's own host/],
    ['a url on another tenant', fixture('synthetic-url-other-tenant.json'), 'schema_changed', /^data\[0\]\.url is not an https URL on the board's own host/],
    ['a url over http', fixture('synthetic-url-http.json'), 'schema_changed', /^data\[0\]\.url is not an https URL/],
    ['all four description bodies absent', fixture('synthetic-description-absent.json'), 'schema_changed', /all absent or null/],
    ['a description that is only U+FFFD', fixture('synthetic-description-only-fffd.json'), 'schema_changed', /^data\[0\]\.description has text but none of it is usable/],
    ['a deadline that is not an instant', fixture('synthetic-deadline-malformed.json'), 'schema_changed', /^data\[0\]\.deadline_at is not an ISO 8601 instant/],
    ['a `location` that is a string', JSON.stringify({ data: [postingOf(1, { location: 'London' })] }), 'schema_changed', /^data\[0\]\.location is not an object/],
    ['a `location.city` that is a number', feedOf([postingOf(1, { location: locationOf({ city: 7 }) })]), 'schema_changed', /^data\[0\]\.location\.city is not a string/],
    ['a `location.name` that is an object', feedOf([postingOf(1, { location: locationOf({ name: {} }) })]), 'schema_changed', /^data\[0\]\.location\.name is not a string/],
    ['a `job` that is an array', feedOf([postingOf(1, { job: [] })]), 'schema_changed', /^data\[0\]\.job is not an object/],
    ['a `job.requisition_id` that is a number', feedOf([postingOf(1, { job: jobOf(1, { requisition_id: 415 }) })]), 'schema_changed', /^data\[0\]\.job\.requisition_id is not a string/],
    ['a `job.department` that is a string', feedOf([postingOf(1, { job: jobOf(1, { department: 'Product' }) })]), 'schema_changed', /^data\[0\]\.job\.department is not an object/],
    ['a `job.department.name` that is a number', feedOf([postingOf(1, { job: jobOf(1, { department: { id: '1', name: 5 } }) })]), 'schema_changed', /^data\[0\]\.job\.department\.name is not a string/],
    ['a `workplace_type` that is a boolean', feedOf([postingOf(1, { workplace_type: true })]), 'schema_changed', /^data\[0\]\.workplace_type is not a string/],
    ['an `employment_type_text` that is a number', feedOf([postingOf(1, { employment_type_text: 1 })]), 'schema_changed', /^data\[0\]\.employment_type_text is not a string/],
    ['a `description` that is an array', feedOf([postingOf(1, { description: ['<p>x</p>'] })]), 'schema_changed', /^data\[0\]\.description is not a string/],
    ['a `benefits_header` that is a number', feedOf([postingOf(1, { benefits_header: 3 })]), 'schema_changed', /^data\[0\]\.benefits_header is not a string/],
    ['the second posting is the bad one (the index is named)', JSON.stringify({ data: [JSON.parse(real).data[0], { ...JSON.parse(real).data[1], title: '' }] }), 'schema_changed', /^data\[1\]\.title is not a non-blank string/],
  ];
  test.each(CASES)('%s', (_name, text, kind, message) => {
    const parsed = parseFeed(text, 'workwithus.pinpointhq.com');
    expect(parsed.kind).toBe(kind);
    expect((parsed as { message: string }).message).toMatch(message);
  });

  test('a message names a path and never quotes a value (a hostile id, title, url and location are not repeated)', () => {
    const SECRET = 'SECRET-VALUE-9f3a';
    for (const text of [
      feedOf([postingOf(1, { id: SECRET }), postingOf(2, { id: SECRET })]),
      feedOf([postingOf(1, { url: `https://evil.example/${SECRET}` })]),
      feedOf([postingOf(1, { deadline_at: SECRET })]),
      feedOf([postingOf(1, { location: locationOf({ city: { [SECRET]: 1 } }) })]),
      feedOf([postingOf(1, { description: null, key_responsibilities: null, skills_knowledge_expertise: null, benefits: null, title: SECRET })]),
    ]) {
      const parsed = parseFeed(text, HOST);
      expect(parsed.kind).toBe('schema_changed');
      expect(JSON.stringify(parsed)).not.toContain(SECRET);
    }
  });
});

describe('what is accepted (unknown keys are ignored on purpose, an empty board is valid)', () => {
  test('`data: []` is a valid empty board', () => {
    expect(postings(fixture('synthetic-empty-data.json'))).toEqual([]);
  });

  test('an unknown key at the top and in a posting is ignored (a field Pinpoint adds must not fail every board)', () => {
    const [posting] = postings(fixture('synthetic-unknown-keys.json'), 'workwithus.pinpointhq.com');
    expect(posting.id).toBe('610925');
  });

  test('`job` and `location` may be null or absent: department, requisition, city and name are then "not stated"', () => {
    for (const text of [fixture('synthetic-job-null.json'), feedOf([postingOf(1, { omit: ['job'] })])]) {
      const [posting] = postings(text, text.includes('workwithus') ? 'workwithus.pinpointhq.com' : HOST);
      expect([posting.department, posting.requisitionId]).toEqual([null, null]);
    }
    for (const text of [fixture('synthetic-location-null.json'), feedOf([postingOf(1, { omit: ['location'] })])]) {
      const [posting] = postings(text, text.includes('workwithus') ? 'workwithus.pinpointhq.com' : HOST);
      expect([posting.city, posting.locationName]).toEqual([null, null]);
    }
  });

  test('blank texts are null: a department, a requisition id, a city, a name, a work mode and an employment type of white space', () => {
    const [posting] = postings(
      feedOf([postingOf(1, { job: jobOf(1, { requisition_id: '  ', department: { id: '1', name: ' ' } }), location: locationOf({ city: '', name: '\t' }), workplace_type: ' ', employment_type: '', employment_type_text: '  ' })]),
    );
    expect([posting.department, posting.requisitionId, posting.city, posting.locationName, posting.workplaceType, posting.employmentType, posting.employmentTypeText]).toEqual(Array(7).fill(null));
  });

  test('a markup-only description is a confirmed empty one: `\'\'`, never a failure', () => {
    expect(postings(fixture('synthetic-description-markup-only.json'), 'workwithus.pinpointhq.com')[0].descriptionText).toBe('');
  });

  test('one body is enough: the other three may be null or absent', () => {
    const [posting] = postings(feedOf([postingOf(1, { description: '<p>Only this.</p>', key_responsibilities: null, skills_knowledge_expertise: null, omit: ['benefits'] })]));
    expect(posting.descriptionText).toBe('Only this.');
  });

  test('an explicit empty body next to nothing else is a confirmed empty description (a string, not an absence)', () => {
    const [posting] = postings(feedOf([postingOf(1, { description: '', key_responsibilities: null, skills_knowledge_expertise: null, benefits: null })]));
    expect(posting.descriptionText).toBe('');
  });

  test('a label with no text under it says nothing; an unusable part next to a usable one is dropped', () => {
    const [posting] = postings(feedOf([postingOf(1, { description: '<p>Text.</p>', key_responsibilities: '<p> </p>', key_responsibilities_header: "What you'll do", skills_knowledge_expertise: '<p>��</p>', skills_knowledge_expertise_header: 'Skills', benefits: '<p>Pay.</p>', benefits_header: 'Perks' })]));
    expect(posting.descriptionText).toBe('Text.\n\nPerks\nPay.');
  });

  test('a posting count of exactly MAX_POSTINGS is read, one more is a schema change that names the cap, never a partial read', () => {
    expect(MAX_POSTINGS).toBe(1_000);
    const bare = (n: number) => postingOf(n, { description: 'x', key_responsibilities: null, skills_knowledge_expertise: null, benefits: null });
    const make = (count: number) => feedOf(Array.from({ length: count }, (_, i) => bare(i + 1)));
    expect(postings(make(MAX_POSTINGS))).toHaveLength(MAX_POSTINGS);
    const over = parseFeed(make(MAX_POSTINGS + 1), HOST);
    expect(over).toEqual({ kind: 'schema_changed', message: 'the data array holds 1001 postings, more than the 1000 this adapter reads' });
  });

  test('a duplicate id is judged within the feed only: two postings with the same title and different ids are two postings', () => {
    expect(postings(feedOf([postingOf(1, { title: 'Same' }), postingOf(2, { title: 'Same' })])).map((posting) => posting.id)).toEqual(['700001', '700002']);
  });

  test('two postings of ONE job (the same `job.id`) are two postings: they are not grouped here', () => {
    const shared = jobOf(1);
    const read = postings(feedOf([postingOf(1, { job: shared }), postingOf(2, { job: shared })]));
    expect(read.map((posting) => posting.id)).toEqual(['700001', '700002']);
  });
});

describe('the compensation is read tolerantly (its filled shapes were never seen): anything else is "no salary", never a failure', () => {
  const read = (spec: Record<string, unknown>) => postings(feedOf([postingOf(1, spec)]))[0].compensation;
  const CASES: [string, Record<string, unknown>, ReturnType<typeof read>][] = [
    ['numbers', { compensation_visible: true, compensation_minimum: 60000, compensation_maximum: 75000, compensation_currency: 'GBP', compensation_frequency: 'year' }, { visible: true, minimum: 60000, maximum: 75000, currency: 'GBP', frequency: 'year' }],
    ['decimal strings (a Rails decimal)', { compensation_visible: true, compensation_minimum: '60000.0', compensation_maximum: '75000.50', compensation_currency: 'GBP', compensation_frequency: 'year' }, { visible: true, minimum: 60000, maximum: 75000.5, currency: 'GBP', frequency: 'year' }],
    ['a visible flag that is not `true` (a string)', { compensation_visible: 'true', compensation_minimum: 1, compensation_maximum: 2, compensation_currency: 'GBP', compensation_frequency: 'year' }, { visible: false, minimum: 1, maximum: 2, currency: 'GBP', frequency: 'year' }],
    ['amounts that are not numbers', { compensation_visible: true, compensation_minimum: 'about 60k', compensation_maximum: { amount: 5 }, compensation_currency: ['GBP'], compensation_frequency: 3 }, { visible: true, minimum: null, maximum: null, currency: null, frequency: null }],
    ['a negative amount, an infinite one and a scientific one', { compensation_visible: true, compensation_minimum: -5, compensation_maximum: '1e9', compensation_currency: 'GBP', compensation_frequency: 'year' }, { visible: true, minimum: null, maximum: null, currency: 'GBP', frequency: 'year' }],
    ['an object where the text is', { compensation: { text: 'x' }, compensation_visible: true }, { visible: true, minimum: null, maximum: null, currency: null, frequency: null }],
  ];
  test.each(CASES)('%s', (_name, spec, expected) => {
    expect(read(spec)).toEqual(expected);
  });
});

describe('parseInstant: a STRICT ISO 8601 instant, every part a real one', () => {
  const CASES: [string, string, string | null][] = [
    ['UTC', '2026-12-31T23:59:59Z', '2026-12-31T23:59:59.000Z'],
    ['with milliseconds', '2026-12-31T23:59:59.123Z', '2026-12-31T23:59:59.123Z'],
    ['with microseconds (read to the millisecond)', '2026-12-31T23:59:59.123456Z', '2026-12-31T23:59:59.123Z'],
    ['one fraction digit', '2026-12-31T23:59:59.5Z', '2026-12-31T23:59:59.500Z'],
    ['a positive offset', '2026-12-31T23:59:59+01:00', '2026-12-31T22:59:59.000Z'],
    ['a negative offset', '2026-12-31T18:00:00-05:00', '2026-12-31T23:00:00.000Z'],
    ['an offset that crosses the day', '2026-01-01T00:30:00+01:00', '2025-12-31T23:30:00.000Z'],
    ['a leap day', '2028-02-29T00:00:00Z', '2028-02-29T00:00:00.000Z'],
    ['midnight', '2026-12-25T00:00:00Z', '2026-12-25T00:00:00.000Z'],
    ['the first instant allowed', '1970-01-01T00:00:00Z', '1970-01-01T00:00:00.000Z'],
    ['the last instant allowed', '9999-12-31T23:59:59.999Z', '9999-12-31T23:59:59.999Z'],
    ['a day that does not exist (30 February)', '2026-02-30T00:00:00Z', null],
    ['29 February of a common year', '2027-02-29T00:00:00Z', null],
    ['29 February of a century that is not a leap year', '2100-02-29T00:00:00Z', null],
    ['31 April', '2026-04-31T00:00:00Z', null],
    ['month 13', '2026-13-01T00:00:00Z', null],
    ['month 0', '2026-00-10T00:00:00Z', null],
    ['day 0', '2026-12-00T00:00:00Z', null],
    ['hour 24', '2026-12-31T24:00:00Z', null],
    ['minute 60', '2026-12-31T23:60:00Z', null],
    ['second 60 (a leap second)', '2026-12-31T23:59:60Z', null],
    ['an offset hour of 24', '2026-12-31T23:59:59+24:00', null],
    ['an offset minute of 60', '2026-12-31T23:59:59+01:60', null],
    ['an offset without its colon', '2026-12-31T23:59:59+0100', null],
    ['no zone at all', '2026-12-31T23:59:59', null],
    ['a lower-case z', '2026-12-31T23:59:59z', null],
    ['a lower-case t', '2026-12-31t23:59:59Z', null],
    ['a space instead of T', '2026-12-31 23:59:59Z', null],
    ['a date only', '2026-12-31', null],
    ['a year before 1970', '1969-12-31T23:59:59Z', null],
    ['the year 10000', '10000-01-01T00:00:00Z', null],
    ['an offset that pushes the instant past the year 9999', '9999-12-31T23:59:59-01:00', null],
    ['an offset that pushes the instant before 1970', '1970-01-01T00:30:00+01:00', null],
    ['a trailing space', '2026-12-31T23:59:59Z ', null],
    ['a leading space', ' 2026-12-31T23:59:59Z', null],
    ['a fraction with no digits', '2026-12-31T23:59:59.Z', null],
    ['ten fraction digits', '2026-12-31T23:59:59.1234567890Z', null],
    ['the empty string', '', null],
    ['words', 'next Friday', null],
    ['an epoch number as text', '1798761599', null],
  ];
  test.each(CASES)('%s', (_name, text, expected) => {
    expect(parseInstant(text)?.toISOString() ?? null).toBe(expected);
  });
});

describe('a deadline in the feed (parse only: the adapter decides what it means)', () => {
  const deadlineOf = (value: unknown) => {
    const parsed = parseFeed(feedOf([postingOf(1, { deadline_at: value })]), HOST);
    return parsed.kind === 'ok' ? parsed.value.postings[0].deadlineAt?.toISOString() ?? null : parsed.kind;
  };
  test.each([
    ['null', null, null],
    ['a valid instant', '2026-12-01T23:59:59.000Z', '2026-12-01T23:59:59.000Z'],
    ['an instant with an offset', '2026-12-01T23:59:59+02:00', '2026-12-01T21:59:59.000Z'],
    ['a malformed string', 'soon', 'schema_changed'],
    ['an empty string', '', 'schema_changed'],
    ['a date only', '2026-12-01', 'schema_changed'],
    ['a number', 1798761599, 'schema_changed'],
    ['an object', {}, 'schema_changed'],
    ['false', false, 'schema_changed'],
  ])('%s', (_name, value, expected) => {
    expect(deadlineOf(value)).toBe(expected);
  });
  test('an absent key is no deadline', () => {
    const [posting] = postings(feedOf([postingOf(1, { omit: ['deadline_at'] })]));
    expect(posting.deadlineAt).toBeNull();
  });
});

describe('the bytes: strict UTF-8, one byte order mark', () => {
  const encoder = new TextEncoder();
  const body = boardOf(1);

  test('valid UTF-8 (a 4-byte emoji and an accented title)', () => {
    const parsed = parseFeedBytes(encoder.encode(feedOf([postingOf(1, { title: 'Diseñador 👋' })])), HOST);
    expect(parsed.kind === 'ok' && parsed.value.postings[0].title).toBe('Diseñador 👋');
  });

  test('bytes that are not valid UTF-8 are malformed (never a replacement character), with no value in the message', () => {
    const bytes = new Uint8Array([...encoder.encode('{"data":[{"title":"K'), 0xf6, ...encoder.encode('ln"}]}')]);
    expect(parseFeedBytes(bytes, HOST)).toEqual({ kind: 'malformed', message: 'the body is not valid UTF-8' });
  });

  test('one leading byte order mark is stripped (a Rails body may carry one), two are not JSON', () => {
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
  test('postings keep the feed\'s order, every field of each is read from its own object', () => {
    const read = postings(feedOf(postingsOf(5)));
    expect(read.map((posting) => posting.title)).toEqual(['Role 1', 'Role 2', 'Role 3', 'Role 4', 'Role 5']);
    expect(read.map((posting) => posting.requisitionId)).toEqual(['REQ-1', 'REQ-2', 'REQ-3', 'REQ-4', 'REQ-5']);
  });

  test('a host other than the board\'s fails every posting\'s url (the host is the one passed in, never read from the feed)', () => {
    const parsed = parseFeed(boardOf(1), 'other.pinpointhq.com');
    expect(parsed).toMatchObject({ kind: 'schema_changed', message: expect.stringMatching(/^data\[0\]\.url is not an https URL on the board's own host/) });
  });
});
