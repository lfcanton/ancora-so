// Row D26d: the mapping of a Workday posting to a RawPosting (decision 5), on the fixtures and on the edges.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema, type RawPosting } from '../../core/rawPosting.ts';
import { externalIdOf, fallbackUrl, locationsOf, postedRawOf, toRawPosting, WORKDAY_SOURCE } from './posting.ts';
import { listStamp, MAX_POSTED_RAW_LENGTH, parseDetail, parseListPage, type WorkdayDetail, type WorkdayListItem } from './parse.ts';

const fx = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const HOST = 'philips.wd3.myworkdayjobs.com';
const SITE = 'jobs-and-careers';
const READ_AT = new Date('2026-12-24T10:00:00.000Z');

const listOf = (name: string): WorkdayListItem[] => {
  const parsed = parseListPage(fx(name));
  if (parsed.kind !== 'ok') throw new Error(`fixture ${name} does not parse`);
  return [...parsed.value.items];
};
const detailOf = (name: string): WorkdayDetail => {
  const parsed = parseDetail(fx(name));
  if (parsed.kind !== 'ok') throw new Error(`fixture ${name} does not parse`);
  return parsed.value;
};
const build = (item: WorkdayListItem, detail: WorkdayDetail, readAt = READ_AT): RawPosting => toRawPosting(HOST, SITE, item, detail, externalIdOf(item, detail) as string, readAt);

const [one, two, three] = listOf('list-page-1.json').concat(listOf('list-page-2.json'));

describe('the three real-shaped postings, mapped in full', () => {
  test('R-100001: every field of the table', () => {
    const detail = detailOf('detail-R-100001.json');
    expect(build(one, detail)).toEqual({
      source: 'workday',
      externalId: 'R-100001',
      url: 'https://philips.wd3.myworkdayjobs.com/en-US/jobs-and-careers/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001',
      applyUrl: 'https://philips.wd3.myworkdayjobs.com/en-US/jobs-and-careers/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001',
      titleRaw: 'Senior Product Designer',
      titleClean: 'Senior Product Designer',
      locationRaw: 'Eindhoven, Netherlands',
      locationsRaw: ['Eindhoven, Netherlands', 'Netherlands'],
      workplaceRaw: null,
      employmentTypeRaw: 'Full time',
      salaryRaw: null,
      salary: null,
      departmentRaw: null,
      teamRaw: null,
      descriptionText: detail.descriptionText,
      postedAt: { value: null, precision: 'unknown' },
      requisitionId: null,
      listed: true,
      revision: listStamp(one),
      postedRaw: { text: 'Posted Today', readAt: READ_AT },
    });
  });

  test('R-100002: the title of the detail is kept verbatim, two distinct places, the phrase of ITS list entry', () => {
    const posting = build(two, detailOf('detail-R-100002.json'));
    expect(posting).toMatchObject({
      externalId: 'R-100002',
      titleRaw: 'UX Researcher (m/f/d)',
      locationRaw: 'Amsterdam, Netherlands',
      locationsRaw: ['Amsterdam, Netherlands', 'Germany'],
      employmentTypeRaw: 'Full time',
      postedRaw: { text: 'Posted Yesterday', readAt: READ_AT },
    });
    expect(posting.descriptionText).toBe('Run studies across the portfolio.\nEntities: Tom &amp; Jerry <3');
  });

  test('R-100003: part time, the 30+ phrase stays the feed\'s own text (a lower bound, never a date)', () => {
    const posting = build(three, detailOf('detail-R-100003.json'));
    expect(posting).toMatchObject({ employmentTypeRaw: 'Part time', postedRaw: { text: 'Posted 30+ Days Ago' }, postedAt: { value: null, precision: 'unknown' } });
  });

  test('all three validate against the core schema and normalise (postedRaw rides along, postedAt is null)', () => {
    for (const [item, name] of [[one, 'detail-R-100001.json'], [two, 'detail-R-100002.json'], [three, 'detail-R-100003.json']] as const) {
      const posting = build(item, detailOf(name));
      expect(rawPostingSchema.safeParse(posting).success).toBe(true);
      const normalized = normalizePosting(posting);
      expect(normalized.atsPostedAt).toBeNull();
      expect(normalized.atsPostedRaw).toBe(item.postedOn);
      expect(normalized.atsPostedRawAt).toEqual(READ_AT);
    }
  });

  test('the relative phrase is NOT part of the input hash: the same posting read on another day hashes the same', () => {
    const detail = detailOf('detail-R-100001.json');
    const today = normalizePosting(build(one, detail));
    const later = normalizePosting(build({ ...one, postedOn: 'Posted 30+ Days Ago' }, detail, new Date('2027-02-01T00:00:00Z')));
    expect(later.inputHash).toBe(today.inputHash);
  });
});

describe('the title, location and URL fall back to the list when the detail has none', () => {
  test('the minimal detail: the list\'s title, the list\'s locations text, the tenant site URL', () => {
    const item: WorkdayListItem = { title: 'Research & Insights Lead', externalPath: '/job/Remote-Netherlands/Research-and-Insights-Lead_R-100004', locationsText: 'Remote, Netherlands', postedOn: 'Posted 2 Days Ago', bulletFields: ['R-100004'], listId: 'R-100004' };
    const detail = detailOf('detail-R-100004-minimal.json');
    expect(detail.title).toBeNull();
    const posting = build(item, detail);
    expect(posting.titleRaw).toBe('Research & Insights Lead');
    expect(posting.locationRaw).toBe('Remote, Netherlands'); // the detail's own `location` wins when it has one
    expect(posting.url).toBe('https://philips.wd3.myworkdayjobs.com/jobs-and-careers/job/Remote-Netherlands/Research-and-Insights-Lead_R-100004');
    expect(posting.applyUrl).toBe(posting.url);
  });

  test('without a detail location the list\'s locationsText is the location', () => {
    const detail: WorkdayDetail = { ...detailOf('detail-R-100001.json'), location: null, locationNames: [] };
    expect(build(one, detail)).toMatchObject({ locationRaw: 'Eindhoven, Netherlands', locationsRaw: [] });
  });

  test('without either the location is null: Not stated', () => {
    const detail: WorkdayDetail = { ...detailOf('detail-R-100001.json'), location: null, locationNames: [] };
    expect(build({ ...one, locationsText: null }, detail).locationRaw).toBeNull();
  });

  test('fallbackUrl is host, site and externalPath, nothing else', () => {
    expect(fallbackUrl('a.wd1.myworkdayjobs.com', 'S', '/job/x_1')).toBe('https://a.wd1.myworkdayjobs.com/S/job/x_1');
  });

  test('a title of the detail wins over the list\'s (verbatim, entities and spaces kept)', () => {
    const detail: WorkdayDetail = { ...detailOf('detail-R-100001.json'), title: '  Title &amp; More  ' };
    expect(build(one, detail).titleRaw).toBe('  Title &amp; More  ');
  });
});

describe('the fields no field was seen for stay null; what must not be read is not read', () => {
  const posting = build(one, detailOf('detail-R-100001.json'));

  test('workplace, department, team, salary and requisitionId are null (nothing guessed from titles or text)', () => {
    expect([posting.workplaceRaw, posting.departmentRaw, posting.teamRaw, posting.salaryRaw, posting.salary, posting.requisitionId]).toEqual([null, null, null, null, null, null]);
  });

  test('a remote-type field on a detail is ignored (UNVERIFIED on other tenants: a backlog line)', () => {
    const parsed = parseDetail(JSON.stringify({ jobPostingInfo: { jobDescription: '<p>x</p>', title: 'T', remoteType: 'Remote', workerSubType: 'Remote' } }));
    expect(parsed.kind).toBe('ok');
    const detail = parsed.kind === 'ok' ? parsed.value : (null as never);
    expect(build(one, detail).workplaceRaw).toBeNull();
  });

  test('startDate is not a posting date: postedAt stays unknown even when startDate equals today', () => {
    expect(posting.postedAt).toEqual({ value: null, precision: 'unknown' });
    expect(JSON.stringify(posting)).not.toContain('2026-12-24T00:00:00');
  });

  test('hiringOrganization.name is not used (the company comes from the board)', () => {
    expect(JSON.stringify(posting)).not.toContain('Example Holding');
  });

  test('every posting is listed and carries a revision (the stamp of its list entry)', () => {
    expect(posting.listed).toBe(true);
    expect(posting.revision).toBe(listStamp(one));
  });

  test('the source is workday', () => {
    expect(WORKDAY_SOURCE).toBe('workday');
    expect(posting.source).toBe('workday');
  });
});

describe('externalIdOf, locationsOf and postedRawOf', () => {
  test.each([
    { name: 'the detail jobReqId wins', item: { listId: 'LIST' }, detail: { jobReqId: 'DETAIL' }, expected: 'DETAIL' },
    { name: 'else the list id (bulletFields[0] or the path number)', item: { listId: 'LIST' }, detail: { jobReqId: null }, expected: 'LIST' },
    { name: 'no detail yet: the list id', item: { listId: 'LIST' }, detail: null, expected: 'LIST' },
    { name: 'neither: null', item: { listId: null }, detail: { jobReqId: null }, expected: null },
  ])('$name', ({ item, detail, expected }) => {
    expect(externalIdOf(item, detail)).toBe(expected);
  });

  test.each([
    [['A', 'B'], ['A', 'B']],
    [['A'], []],
    [[], []],
    [['A', 'A'], []],
    [['A', ' ', 'B'], ['A', 'B']],
    [['A', 'B', 'A'], ['A', 'B']],
  ])('the places %j list as %j (only when at least two distinct ones)', (names, expected) => {
    expect(locationsOf(names)).toEqual(expected);
  });

  test.each([
    { name: 'a phrase', postedOn: 'Posted Today', expected: { text: 'Posted Today', readAt: READ_AT } },
    { name: 'an unknown phrase is kept as the feed typed it', postedOn: 'Publicado hace 3 días', expected: { text: 'Publicado hace 3 días', readAt: READ_AT } },
    { name: 'null', postedOn: null, expected: null },
    { name: 'blank', postedOn: '  ', expected: null },
    { name: 'exactly the limit', postedOn: 'p'.repeat(MAX_POSTED_RAW_LENGTH), expected: { text: 'p'.repeat(MAX_POSTED_RAW_LENGTH), readAt: READ_AT } },
    { name: 'one past the limit is "not stated", never a failure', postedOn: 'p'.repeat(MAX_POSTED_RAW_LENGTH + 1), expected: null },
  ])('postedRawOf: $name', ({ postedOn, expected }) => {
    expect(postedRawOf({ postedOn }, READ_AT)).toEqual(expected);
  });

  test('an over-long phrase keeps the posting valid (the field is null, the board is not failed)', () => {
    const posting = build({ ...one, postedOn: 'p'.repeat(MAX_POSTED_RAW_LENGTH + 1) }, detailOf('detail-R-100001.json'));
    expect(posting.postedRaw).toBeNull();
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });
});
