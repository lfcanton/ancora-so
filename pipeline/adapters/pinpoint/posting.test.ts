// Row D28a: the mapping of a Pinpoint posting to a RawPosting (decision 5). Tables of cases in data; no request, no clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { classifyEmployment } from '../../fields/employment.ts';
import { classifyFields } from '../../fields/classify.ts';
import { buildPlaceIndex } from '../../fields/places/index.ts';
import { parseCitiesTsv } from '../../fields/places/parse.ts';
import { workModeDetail } from '../../fields/workMode.ts';
import { cleanTitle, normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema } from '../../core/rawPosting.ts';
import { parseFeed, type PinpointCompensation, type PinpointPosting } from './parse.ts';
import { isOpenAt, isRemoteWord, locationText, PINPOINT_SOURCE, salaryOf, toRawPosting, WORKPLACE_WORDS, workplaceOf } from './posting.ts';
import { feedOf, HOST, jobOf, locationOf, postingOf, type PostingSpec } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function read(text: string, host: string = HOST): readonly PinpointPosting[] {
  const parsed = parseFeed(text, host);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value.postings;
}
const real = read(fixture('real-feed.json'), 'workwithus.pinpointhq.com');
const map = (spec: PostingSpec = {}) => toRawPosting(read(feedOf([postingOf(1, spec)]))[0]);

describe('the 2 real postings, the whole RawPosting each (what the pipeline gets, field by field)', () => {
  const base = { source: 'pinpoint', locationsRaw: [], workplaceRaw: 'remote', employmentTypeRaw: 'Full Time', salaryRaw: null, salary: null, teamRaw: null, postedAt: { value: null, precision: 'unknown' }, listed: true, revision: null };
  const EXPECTED = [
    { externalId: '610925', url: 'https://workwithus.pinpointhq.com/en/postings/6fc547ee-7139-41eb-92c8-add28d89e8c5', titleRaw: 'Senior Technical Success Engineer', locationRaw: 'London', departmentRaw: 'Technical Success', requisitionId: 'PIN-0415' },
    { externalId: '642185', url: 'https://workwithus.pinpointhq.com/en/postings/72a4d698-b0dc-4976-ab4a-ba1e0e63db2e', titleRaw: 'Customer Support Specialist', locationRaw: 'Washington, DC, United States', departmentRaw: 'Customer Support', requisitionId: 'PIN-0420' },
  ];
  test.each(EXPECTED.map((expected, index) => [expected.titleRaw, expected, index] as const))('%s', (_title, expected, index) => {
    const posting = toRawPosting(real[index]);
    expect(posting).toEqual({ ...base, ...expected, applyUrl: expected.url, titleClean: cleanTitle(expected.titleRaw, [expected.locationRaw]), descriptionText: real[index].descriptionText });
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
    expect(posting.source).toBe(PINPOINT_SOURCE);
  });

  test('the posting id is the identity, NOT `job.id` (the two differ in the capture) and not the uuid of the url', () => {
    const feed = JSON.parse(fixture('real-feed.json')) as { data: { id: string; job: { id: string } }[] };
    expect(feed.data.map((posting) => [posting.id, posting.job.id])).toEqual([['610925', '609522'], ['642185', '638733']]);
    expect(real.map((posting) => toRawPosting(posting).externalId)).toEqual(['610925', '642185']);
  });

  test('url and applyUrl are the same link (the feed has no apply field; the application starts on that page)', () => {
    for (const posting of real.map(toRawPosting)) expect(posting.applyUrl).toBe(posting.url);
  });

  test('the date is "unknown" with a null value: the feed has no posted, created or updated date, and none is derived from anything', () => {
    for (const posting of real.map(toRawPosting)) expect(posting.postedAt).toEqual({ value: null, precision: 'unknown' });
  });

  test('`revision` is null (the whole body is fetched every poll, so input_hash sees an edit): editing one HTML part changes the description hash', () => {
    const before = normalizePosting(map());
    const after = normalizePosting(map({ benefits: '<div>Benefits of role 1, edited.</div>' }));
    expect(before.atsRevision).toBeNull();
    expect(after.atsRevision).toBeNull();
    expect(after.descHash).not.toBe(before.descHash);
  });
});

describe('`reporting_to` is never read into any field (it names a person)', () => {
  const NAME = 'Jane Example, Chief Financial Officer';

  test('a posting that has it: not in the RawPosting, not in what the pipeline normalises, not in any serialisation of either', () => {
    const [posting] = read(fixture('synthetic-reporting-to.json'), 'workwithus.pinpointhq.com');
    const raw = toRawPosting(posting);
    expect(JSON.stringify(posting)).not.toContain('Jane');
    expect(JSON.stringify(raw)).not.toContain('Jane');
    expect(JSON.stringify(normalizePosting(raw))).not.toContain('Jane');
    expect(JSON.parse(fixture('synthetic-reporting-to.json')).data[0].reporting_to).toBe(NAME); // the fixture does carry it
  });

  test('whatever its type, it cannot fail the board (the key is never looked at)', () => {
    for (const reporting_to of [NAME, null, 7, { name: NAME }, [NAME]]) expect(() => map({ reporting_to })).not.toThrow();
    expect(JSON.stringify(map({ reporting_to: { name: NAME } }))).not.toContain('Jane');
  });
});

describe('locationText: the city, then `location.name` when it is not the word Remote; nothing is added', () => {
  const CASES: [string, string | null, string | null, string | null][] = [
    ['the real London posting: a city and Remote', 'London', 'Remote', 'London'],
    ['the real Washington posting: a city and a country', 'Washington, DC', 'United States', 'Washington, DC, United States'],
    ['a city and a country', 'Berlin', 'Germany', 'Berlin, Germany'],
    ['a name equal to the city is said once', 'Luxembourg', 'Luxembourg', 'Luxembourg'],
    ['Remote in capitals', 'London', 'REMOTE', 'London'],
    ['Remote with white space around', 'London', ' remote ', 'London'],
    ['Remote and no city: no place at all (a work mode is not a place)', null, 'Remote', null],
    ['a country and no city', null, 'Germany', 'Germany'],
    ['a city and no name', 'Lisbon', null, 'Lisbon'],
    ['nothing at all', null, null, null],
    ['"Remote - Spain" is not the word Remote: it is passed through for the location parser (it reads ES with a remote marker)', null, 'Remote - Spain', 'Remote - Spain'],
    ['"Fully remote" is not the word Remote either: passed through', 'London', 'Fully remote', 'London, Fully remote'],
  ];
  test.each(CASES)('%s', (_name, city, name, expected) => {
    expect(locationText(city, name)).toBe(expected);
  });

  test('isRemoteWord is exactly the word', () => {
    expect([' Remote', 'remote', 'REMOTE'].map(isRemoteWord)).toEqual([true, true, true]);
    expect(['Remote - Spain', 'remotely', 'Remote Sensing', '', 'Germany'].map(isRemoteWord)).toEqual([false, false, false, false, false]);
  });

  test('`locationsRaw` is always empty (one location a posting); the province, the street and the postal code are not read', () => {
    const posting = map({ location: { id: '1', city: 'Berlin', name: 'Germany', province: 'Brandenburg', street_address: 'Unter den Linden 1', postal_code: '10117' } });
    expect(posting.locationRaw).toBe('Berlin, Germany');
    expect(posting.locationsRaw).toEqual([]);
    expect(JSON.stringify(posting)).not.toMatch(/Brandenburg|Linden|10117/);
  });

  test('the fixtures: Remote with a city, Remote with no city, a country only', () => {
    expect(toRawPosting(read(fixture('synthetic-location-remote-with-city.json'), 'workwithus.pinpointhq.com')[0]).locationRaw).toBe('London');
    expect(toRawPosting(read(fixture('synthetic-location-remote-no-city.json'), 'workwithus.pinpointhq.com')[0]).locationRaw).toBeNull();
    expect(toRawPosting(read(fixture('synthetic-location-country-only.json'), 'workwithus.pinpointhq.com')[0]).locationRaw).toBe('Germany');
  });
});

describe('workplaceOf: workplace_type to the words pipeline/fields understands (only `remote` was seen)', () => {
  const CASES: [string, string | null, string | null][] = [
    ['remote (the one value seen)', 'remote', 'remote'],
    ['upper case', 'REMOTE', 'remote'],
    ['white space around', ' remote ', 'remote'],
    ['hybrid: NOT mapped on a guess (unverified)', 'hybrid', null],
    ['on_site: NOT mapped on a guess', 'on_site', null],
    ['onsite: NOT mapped on a guess', 'onsite', null],
    ['office: not mapped', 'office', null],
    ['absent', null, null],
    ['an empty string', '', null],
    ['a prototype key', 'constructor', null],
    ['a prototype key (__proto__)', '__proto__', null],
    ['a prototype key (toString)', 'toString', null],
  ];
  test.each(CASES)('%s', (_name, value, expected) => {
    expect(workplaceOf(value)).toBe(expected);
  });

  test('the table is data: one vendor word', () => {
    expect(WORKPLACE_WORDS).toEqual({ remote: 'remote' });
  });

  test('the word the adapter emits is read by the work-mode rules as remote (structured, 0.95)', () => {
    const detail = workModeDetail({ titleRaw: 'Designer', locationRaw: null, locationsRaw: [], workplaceRaw: 'remote' });
    expect(detail.fact).toMatchObject({ value: 'remote', source: 'structured' });
    expect(detail.rules).toContain('workmode.structured');
  });

  test('an unknown value reads "Not stated" (null) and the title and the location speak; a posting that has one is still mapped whole', () => {
    const [posting] = read(fixture('synthetic-workplace-unknown.json'), 'workwithus.pinpointhq.com');
    expect(posting.workplaceType).toBe('hybrid');
    expect(toRawPosting(posting).workplaceRaw).toBeNull();
    expect(map({ workplace_type: null }).workplaceRaw).toBeNull();
  });
});

describe('employmentTypeRaw: the vendor\'s label, the code when the label is blank; both seen values are read by the D10b table', () => {
  test('the label first, then the code', () => {
    expect(map().employmentTypeRaw).toBe('Full Time');
    expect(map({ employment_type_text: null }).employmentTypeRaw).toBe('full_time');
    expect(map({ employment_type_text: '  ' }).employmentTypeRaw).toBe('full_time');
    expect(map({ employment_type_text: null, employment_type: null }).employmentTypeRaw).toBeNull();
    expect(map({ employment_type_text: 'Contract', employment_type: 'full_time' }).employmentTypeRaw).toBe('Contract');
  });

  test('"Full Time" (the label) and "full_time" (the code) both read as full_time, structured', () => {
    for (const raw of ['Full Time', 'full_time']) {
      expect(classifyEmployment(raw, 'Designer').fact, raw).toMatchObject({ value: 'full_time', source: 'structured' });
    }
  });

  test('a label the table does not know is "no signal", never a guess', () => {
    expect(classifyEmployment('Fixed Term Whatever', 'Designer').fact).toBeNull();
  });
});

describe('department, team, requisition', () => {
  test('the department is job.department.name; the team is always null; the requisition id is job.requisition_id, blank is null', () => {
    const posting = map({ job: jobOf(1, { requisition_id: 'PIN-1', department: { id: '9', name: 'Design' } }) });
    expect([posting.departmentRaw, posting.teamRaw, posting.requisitionId]).toEqual(['Design', null, 'PIN-1']);
    const blank = map({ job: jobOf(1, { requisition_id: ' ', department: { id: '9', name: ' ' } }) });
    expect([blank.departmentRaw, blank.requisitionId]).toEqual([null, null]);
    const none = map({ job: null });
    expect([none.departmentRaw, none.requisitionId]).toEqual([null, null]);
  });

  test('`job.division` and `job.structure_custom_group_one` are not read', () => {
    const posting = map({ job: { ...jobOf(1), division: 'Acme Europe', structure_custom_group_one: 'Squad Blue' } });
    expect(JSON.stringify(posting)).not.toMatch(/Acme Europe|Squad Blue/);
  });
});

describe('salaryOf: only when the feed says it is visible AND states a complete, consistent pay', () => {
  const filled = (change: Partial<PinpointCompensation> = {}): PinpointCompensation => ({ visible: true, minimum: 60000, maximum: 75000, currency: 'GBP', frequency: 'year', ...change });
  const CASES: [string, PinpointCompensation, ReturnType<typeof salaryOf>][] = [
    ['a full range, yearly', filled(), { min: 60000, max: 75000, currency: 'GBP', period: 'year' }],
    ['every period the type accepts', filled({ frequency: 'hour' }), { min: 60000, max: 75000, currency: 'GBP', period: 'hour' }],
    ['month', filled({ frequency: 'month' }), { min: 60000, max: 75000, currency: 'GBP', period: 'month' }],
    ['week', filled({ frequency: 'week' }), { min: 60000, max: 75000, currency: 'GBP', period: 'week' }],
    ['day', filled({ frequency: 'day' }), { min: 60000, max: 75000, currency: 'GBP', period: 'day' }],
    ['a minimum only', filled({ maximum: null }), { min: 60000, max: null, currency: 'GBP', period: 'year' }],
    ['a maximum only', filled({ minimum: null }), { min: null, max: 75000, currency: 'GBP', period: 'year' }],
    ['a single figure (min equals max)', filled({ minimum: 50000, maximum: 50000 }), { min: 50000, max: 50000, currency: 'GBP', period: 'year' }],
    ['zero is a number', filled({ minimum: 0, maximum: 0 }), { min: 0, max: 0, currency: 'GBP', period: 'year' }],
    ['NOT visible: null, whatever the numbers say', filled({ visible: false }), null],
    ['no numbers', filled({ minimum: null, maximum: null }), null],
    ['no currency', filled({ currency: null }), null],
    ['a currency in lower case', filled({ currency: 'gbp' }), null],
    ['a currency of two letters', filled({ currency: 'GB' }), null],
    ['a currency symbol', filled({ currency: '£' }), null],
    ['no frequency', filled({ frequency: null }), null],
    ['a frequency the type does not accept (the vendor\'s own word, UNVERIFIED: "yearly")', filled({ frequency: 'yearly' }), null],
    ['a frequency in capitals (not the type\'s word)', filled({ frequency: 'YEAR' }), null],
    ['a frequency that is a sentence', filled({ frequency: 'per year' }), null],
    ['a minimum above the maximum (a feed fault is no salary, not a failure)', filled({ minimum: 80000, maximum: 70000 }), null],
    ['a prototype word as the frequency', filled({ frequency: 'constructor' }), null],
  ];
  test.each(CASES)('%s', (_name, compensation, expected) => {
    expect(salaryOf(compensation)).toEqual(expected);
  });

  test('the fixture with a filled compensation (SYNTHETIC): the visible one has a salary, the invisible one (numbers filled, flag false) has none; `salaryRaw` is null for both (the text is never read)', () => {
    const [visible, hidden] = read(fixture('synthetic-compensation-filled.json'), 'workwithus.pinpointhq.com').map(toRawPosting);
    expect(visible.salary).toEqual({ min: 60000, max: 75000, currency: 'GBP', period: 'year' });
    expect(hidden.salary).toBeNull();
    expect([visible.salaryRaw, hidden.salaryRaw]).toEqual([null, null]);
    expect(rawPostingSchema.safeParse(visible).success).toBe(true);
    expect(JSON.stringify([visible, hidden])).not.toContain('£');
  });

  test('every salary that is built is accepted by the core\'s own schema', () => {
    for (const [, compensation, expected] of CASES) {
      if (expected === null) continue;
      expect(rawPostingSchema.shape.salary.safeParse(salaryOf(compensation)).success).toBe(true);
    }
  });
});

describe('isOpenAt: a posting whose deadline has passed is not open (the adapter does not emit it)', () => {
  const at = new Date('2026-12-25T10:00:00.000Z');
  const CASES: [string, Date | null, boolean][] = [
    ['no deadline', null, true],
    ['a deadline in the future', new Date('2026-12-25T10:00:00.001Z'), true],
    ['a deadline in a month', new Date('2027-01-25T00:00:00.000Z'), true],
    ['a deadline exactly now (at or before the observation time is closed)', new Date('2026-12-25T10:00:00.000Z'), false],
    ['a deadline one millisecond ago', new Date('2026-12-25T09:59:59.999Z'), false],
    ['a deadline last month', new Date('2026-11-25T00:00:00.000Z'), false],
    ['the first instant allowed', new Date('1970-01-01T00:00:00.000Z'), false],
  ];
  test.each(CASES)('%s', (_name, deadlineAt, open) => {
    expect(isOpenAt({ deadlineAt }, at)).toBe(open);
  });

  test('the deadline is never a posted date: a posting with one still has no date', () => {
    const [posting] = read(fixture('synthetic-deadline-future.json'), 'workwithus.pinpointhq.com');
    expect(posting.deadlineAt?.toISOString()).toBe('2027-03-31T23:59:59.000Z');
    expect(toRawPosting(posting).postedAt).toEqual({ value: null, precision: 'unknown' });
  });
});

describe('the description of the mapping', () => {
  test('the four parts in order, a label on its own line before each part that has one, a blank line between parts', () => {
    const posting = map({
      description: '<p>About.</p>',
      key_responsibilities: '<ul><li>Do A</li><li>Do B</li></ul>',
      skills_knowledge_expertise: '<p>Know C.</p>',
      benefits: '<p>Get D.</p>',
    });
    expect(posting.descriptionText).toBe("About.\n\nWhat you'll do\n- Do A\n- Do B\n\nWhat you'll bring\nKnow C.\n\nWhat we offer\nGet D.");
  });

  test('a `description_header`, when a tenant has one, is read like the others', () => {
    expect(map({ description: '<p>About.</p>', description_header: 'About the role', key_responsibilities: null, skills_knowledge_expertise: null, benefits: null }).descriptionText).toBe('About the role\nAbout.');
  });

  test('a part with no label is the text alone; a blank label is no label; a label of several lines is one line', () => {
    expect(map({ description: '<p>A.</p>', key_responsibilities: '<p>B.</p>', key_responsibilities_header: null, skills_knowledge_expertise: null, benefits: null }).descriptionText).toBe('A.\n\nB.');
    expect(map({ description: '<p>A.</p>', key_responsibilities: '<p>B.</p>', key_responsibilities_header: '   ', skills_knowledge_expertise: null, benefits: null }).descriptionText).toBe('A.\n\nB.');
    expect(map({ description: '<p>A.</p>', key_responsibilities: '<p>B.</p>', key_responsibilities_header: "What\n  you'll   do", skills_knowledge_expertise: null, benefits: null }).descriptionText).toBe("A.\n\nWhat you'll do\nB.");
  });

  test('a markup-only description (every part blank) is `\'\'`', () => {
    const posting = toRawPosting(read(fixture('synthetic-description-markup-only.json'), 'workwithus.pinpointhq.com')[0]);
    expect(posting.descriptionText).toBe('');
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('a 300 KB description is cut to 100,000 characters', () => {
    const posting = map({ description: `<p>${'word '.repeat(60_000)}</p>` });
    expect(posting.descriptionText).toHaveLength(100_000);
  });

  test('no markup, no comment marker and no NUL reaches the text; an entity is decoded once', () => {
    const posting = map({ description: '<div><!--block-->Fish &amp; chips&nbsp;&lt;3<script>alert(1)</script></div>' });
    expect(posting.descriptionText).not.toMatch(/<!--|<div|<script/);
    expect(posting.descriptionText).toContain('Fish & chips');
  });
});

describe('what the shared rules make of the 2 real postings (REPORTED, not fixed: the corpus is 2 postings of one tenant)', () => {
  const places = buildPlaceIndex(parseCitiesTsv(readFileSync(new URL('../../fields/places/cities.tsv', import.meta.url), 'utf8')));
  const fieldsOf = (index: number) => {
    const posting = toRawPosting(real[index]);
    return classifyFields({ titleRaw: posting.titleRaw, locationRaw: posting.locationRaw, locationsRaw: posting.locationsRaw, workplaceRaw: posting.workplaceRaw, employmentTypeRaw: posting.employmentTypeRaw, salary: posting.salary }, places);
  };

  test('both are remote from the feed (structured, 0.95) and full time', () => {
    for (const index of [0, 1]) {
      expect(fieldsOf(index).workMode).toEqual({ value: 'remote', confidence: 0.95, source: 'structured' });
      expect(fieldsOf(index).employmentType).toMatchObject({ value: 'full_time', source: 'structured' });
    }
  });

  test('the countries: London reads GB (the one city the index knows), "Washington, DC, United States" reads US', () => {
    expect([...fieldsOf(0).countries]).toEqual(['GB']);
    expect([...fieldsOf(1).countries]).toEqual(['US']);
  });

  test('cleanTitle over the 2 real titles changes nothing (no gender marker, no trailing location): the corpus is far too small to say more', () => {
    expect(real.map(toRawPosting).filter((posting) => posting.titleClean !== posting.titleRaw)).toEqual([]);
  });
});

describe('the title is verbatim, titleClean is the shared cleaner over the title and the location', () => {
  test('the raw title is kept as the feed wrote it', () => {
    const posting = map({ title: '  Product Designer (m/f/d) - Berlin  ', location: locationOf({ city: 'Berlin', name: 'Germany' }) });
    expect(posting.titleRaw).toBe('  Product Designer (m/f/d) - Berlin  ');
    expect(posting.titleClean).toBe('Product Designer');
  });
});
