// Row D26a: the mapping of a Workable job (the merged list rows plus its detail) to a RawPosting (D26a-6). Tables of cases in data; no request, no clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { cleanTitle } from '../../core/normalize.ts';
import { rawPostingSchema } from '../../core/rawPosting.ts';
import { parseDetail, parseList, type WorkableDetail, type WorkableJob, type WorkableLocation } from './parse.ts';
import { departmentOf, isListed, placeText, placeTexts, PUBLISHED_STATE, toRawPosting, WORKABLE_SOURCE } from './posting.ts';
import { detailOf, listRow } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function okValue<T>(result: { kind: string; value?: T; message?: string }): T {
  if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}: ${result.message}`);
  return result.value as T;
}

/** The observation instant of the mapping tests: after every date of the real captures (the latest `published_on` is 2026-11-04). */
const OBSERVED = new Date('2026-12-26T10:00:00.000Z');

const realJobs = okValue(parseList(fixture('real-list.json'))).jobs;
const realDetail = okValue(parseDetail(fixture('real-detail.json'), '42280F3F66'));

/** A job and a detail from the generators, each with changes. */
function build(jobChange: Record<string, unknown> = {}, detailChange: Record<string, unknown> = {}): { job: WorkableJob; detail: WorkableDetail } {
  const row = listRow(1, jobChange);
  const job = okValue(parseList(JSON.stringify({ jobs: [row] }))).jobs[0];
  const detail = okValue(parseDetail(JSON.stringify(detailOf(row, detailChange)), row.shortcode as string));
  return { job, detail };
}
const map = (jobChange: Record<string, unknown> = {}, detailChange: Record<string, unknown> = {}) => {
  const { job, detail } = build(jobChange, detailChange);
  return toRawPosting(job, detail, OBSERVED);
};

describe('the real job in one place (42280F3F66), the whole RawPosting', () => {
  const posting = toRawPosting(realJobs[0], realDetail, OBSERVED);

  test('every field', () => {
    expect(posting).toEqual({
      source: 'workable',
      externalId: '42280F3F66',
      url: 'https://apply.workable.com/j/42280F3F66',
      applyUrl: 'https://apply.workable.com/j/42280F3F66/apply',
      titleRaw: 'Chief of Staff to the CEO',
      titleClean: cleanTitle('Chief of Staff to the CEO', ['Barcelona, Catalonia, Spain']),
      locationRaw: 'Barcelona, Catalonia, Spain',
      locationsRaw: [],
      workplaceRaw: 'on_site',
      employmentTypeRaw: 'Full-time',
      salaryRaw: null,
      salary: null,
      departmentRaw: 'Management',
      teamRaw: null,
      descriptionText: realDetail.descriptionText,
      postedAt: { value: new Date('2026-09-29T00:00:00.000Z'), precision: 'day' },
      requisitionId: null,
      listed: true,
      revision: realJobs[0].revision,
    });
  });

  test('it passes the core schema, and the description reads as text', () => {
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
    expect(posting.descriptionText).toContain('Chief of Staff');
    expect(posting.descriptionText).not.toMatch(/<[a-z]/i);
  });

  test('the posted date is a DAY at midnight UTC: never an instant, never a time it does not have', () => {
    expect(posting.postedAt.precision).toBe('day');
    expect((posting.postedAt.value as Date).getTime() % 86_400_000).toBe(0);
  });
});

describe('the real job in 5 cities (7522F59670): one posting, five places (the detail is SYNTHETIC: only the list was captured)', () => {
  const row = { ...listRow(2), shortcode: '7522F59670', title: 'Future opportunities at AirHelp', published_on: '2026-05-12' };
  const detail = okValue(parseDetail(JSON.stringify(detailOf(row, { workplace: null, type: null, department: [] })), '7522F59670'));
  const posting = toRawPosting(realJobs[1], detail, OBSERVED);

  test('the first non-hidden place is locationRaw and all five are locationsRaw, in the feed order', () => {
    expect(posting.locationRaw).toBe('Warsaw, Masovian Voivodeship, Poland');
    expect(posting.locationsRaw).toEqual([
      'Warsaw, Masovian Voivodeship, Poland',
      'Kraków, Lesser Poland Voivodeship, Poland',
      'Gdańsk, Pomeranian Voivodeship, Poland',
      'Barcelona, Catalonia, Spain',
      'Berlin, Germany', // the city and the region are both "Berlin": said once
    ]);
  });

  test('blank employment type, no department, an empty code and no workplace are null, not a guess', () => {
    expect(posting).toMatchObject({ externalId: '7522F59670', titleRaw: 'Future opportunities at AirHelp', employmentTypeRaw: null, departmentRaw: null, requisitionId: null, workplaceRaw: null, revision: realJobs[1].revision, listed: true });
    expect(posting.postedAt).toEqual({ value: new Date('2026-05-12T00:00:00.000Z'), precision: 'day' });
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });
});

describe('placeText: city, region, country, in that order, nothing added', () => {
  const P = (city: string | null, region: string | null, country: string | null, countryCode: string | null = null): WorkableLocation => ({ city, region, country, countryCode });
  const CASES: [string, WorkableLocation, string | null][] = [
    ['all three', P('Barcelona', 'Catalonia', 'Spain', 'ES'), 'Barcelona, Catalonia, Spain'],
    ['city equal to region', P('Berlin', 'Berlin', 'Germany', 'DE'), 'Berlin, Germany'],
    ['region equal to country', P('Luxembourg', 'Luxembourg', 'Luxembourg'), 'Luxembourg'],
    ['no region', P('Paris', null, 'France'), 'Paris, France'],
    ['no city', P(null, 'Catalonia', 'Spain'), 'Catalonia, Spain'],
    ['country only', P(null, null, 'Spain', 'ES'), 'Spain'],
    ['city only', P('Lisbon', null, null), 'Lisbon'],
    ['nothing but a code: no invention from it', P(null, null, null, 'ES'), null],
    ['nothing at all', P(null, null, null), null],
    ['a repeat that is not next to its twin is kept (no guessing)', P('Springfield', 'Illinois', 'Springfield'), 'Springfield, Illinois, Springfield'],
  ];
  test.each(CASES)('%s', (_name, place, expected) => {
    expect(placeText(place)).toBe(expected);
  });

  test('placeTexts drops places with no text and the same text twice', () => {
    expect(placeTexts([P('Lyon', 'ARA', 'France', 'FR'), P(null, null, null, 'FR'), P('Lyon', 'ARA', 'France', 'XX'), P('Nice', null, 'France')])).toEqual(['Lyon, ARA, France', 'Nice, France']);
  });
});

describe('locations (D26a-6)', () => {
  const LOCATIONS: [string, Record<string, unknown>[], string | null, string[]][] = [
    ['none', [], null, []],
    ['one', [{ city: 'Berlin', region: 'Berlin', country: 'Germany', countryCode: 'DE', hidden: false }], 'Berlin, Germany', []],
    ['one hidden: nothing', [{ city: 'Berlin', country: 'Germany', hidden: true }], null, []],
    ['two', [{ city: 'Berlin', country: 'Germany' }, { city: 'Paris', country: 'France' }], 'Berlin, Germany', ['Berlin, Germany', 'Paris, France']],
    ['the first one hidden: the first visible one is locationRaw', [{ city: 'Nice', country: 'France', hidden: true }, { city: 'Lyon', country: 'France' }], 'Lyon, France', []],
    ['two places of one text count once', [{ city: 'Berlin', country: 'Germany', countryCode: 'DE' }, { city: 'Berlin', country: 'Germany', countryCode: 'XX' }], 'Berlin, Germany', []],
  ];
  test.each(LOCATIONS)('%s', (_name, locations, one, many) => {
    const posting = map({ locations });
    expect(posting.locationRaw).toBe(one);
    expect(posting.locationsRaw).toEqual(many);
  });

  test('the hidden places the parser dropped never reach the posting (the group fixture: Paris, Lyon, Lille; Nice is hidden)', () => {
    const jobs = okValue(parseList(fixture('synthetic-list-group-of-five.json'))).jobs;
    const posting = toRawPosting(jobs[0], okValue(parseDetail(JSON.stringify(detailOf({ shortcode: 'S0000G0005', title: 'Product Lead', published_on: '2026-11-03' })), 'S0000G0005')), OBSERVED);
    expect(posting.locationRaw).toBe('Paris, Ile-de-France, France');
    expect(posting.locationsRaw).toEqual(['Paris, Ile-de-France, France', 'Lyon, Auvergne-Rhone-Alpes, France', 'Lille, Hauts-de-France, France']);
    expect(JSON.stringify(posting)).not.toContain('Nice');
  });
});

describe('work mode, employment type and department', () => {
  test('workplaceRaw is the detail\'s word verbatim; the list\'s boolean telecommuting is NOT a word', () => {
    expect(map({}, { workplace: 'remote' }).workplaceRaw).toBe('remote');
    expect(map({}, { workplace: 'hybrid' }).workplaceRaw).toBe('hybrid');
    expect(map({}, { workplace: 'distributed_first' }).workplaceRaw).toBe('distributed_first');
    expect(map({ telecommuting: true }, { workplace: null }).workplaceRaw).toBeNull();
    expect(map({ telecommuting: false }).workplaceRaw).toBe('on_site'); // the generator's own detail word
    expect(map({ telecommuting: true }, { workplace: 'on_site', remote: true }).workplaceRaw).toBe('on_site'); // the two disagree: the word is stated, the boolean is not
  });

  const EMPLOYMENT: [string, string | null | undefined, string | null, string | null][] = [
    ['the list wins', 'Full-time', 'full', 'Full-time'],
    ['blank list: the detail type', '', 'full', 'full'],
    ['null list: the detail type', null, 'part', 'part'],
    ['spaces only: the detail type', '   ', 'contract', 'contract'],
    ['neither', '', null, null],
  ];
  test.each(EMPLOYMENT)('employmentTypeRaw: %s', (_name, listed, type, expected) => {
    expect(map({ employment_type: listed }, { type }).employmentTypeRaw).toBe(expected);
  });

  const DEPARTMENT: [string, string | null, string[], string | null][] = [
    ['the list wins', 'Product', ['Other'], 'Product'],
    ['blank list: the detail names joined', '', ['Product', 'Design Ops'], 'Product | Design Ops'],
    ['null list, one name', null, ['Management'], 'Management'],
    ['the same name twice is said once', null, ['A', 'A'], 'A'],
    ['neither', null, [], null],
  ];
  test.each(DEPARTMENT)('departmentRaw: %s', (_name, listed, names, expected) => {
    expect(map({ department: listed }, { department: names }).departmentRaw).toBe(expected);
  });

  test('departmentOf: names in order, each once, " | " between; none is null', () => {
    expect(departmentOf(['A', 'B', 'A'])).toBe('A | B');
    expect(departmentOf([])).toBeNull();
  });

  test('requisitionId is the list\'s code when it has text', () => {
    expect(map({ code: 'REQ-17' }).requisitionId).toBe('REQ-17');
    expect(map({ code: '' }).requisitionId).toBeNull();
    expect(map({ code: null }).requisitionId).toBeNull();
    expect(map({ code: '  ' }).requisitionId).toBeNull();
  });

  test('salary, salaryRaw and team are always null: the feed has no field for them', () => {
    const posting = map({}, { description: '<p>Salary range: Base 80.000 - 120.000 Eur gross/year</p>' });
    expect(posting).toMatchObject({ salary: null, salaryRaw: null, teamRaw: null });
    expect(posting.descriptionText).toContain('80.000'); // the text stays in the description; it is never parsed into a pay
  });
});

describe('postedAt comes from the list\'s published_on (a day); the revision is the content stamp of the list, never null (D26a-2)', () => {
  test('a day is day precision at midnight UTC', () => {
    expect(map({ published_on: '2026-11-03' }).postedAt).toEqual({ value: new Date('2026-11-03T00:00:00.000Z'), precision: 'day' });
  });

  test('no date: the posted date is unknown, and the revision is STILL a stamp (a board without published_on converges like any other)', () => {
    for (const published_on of [null, '']) {
      const posting = map({ published_on });
      expect(posting.postedAt).toEqual({ value: null, precision: 'unknown' });
      expect(posting.revision).toMatch(/^k1:[0-9a-z]+:[0-9a-f]{16}$/);
    }
  });

  test('the revision is the job\'s stamp, moves with what the list shows and not with the detail', () => {
    const stamp = (jobChange: Record<string, unknown> = {}, detailChange: Record<string, unknown> = {}) => map(jobChange, detailChange).revision;
    expect(stamp()).toBe(build().job.revision);
    expect(stamp({ title: 'Another title' })).not.toBe(stamp());
    expect(stamp({ published_on: '2026-11-03' })).not.toBe(stamp());
    expect(stamp({}, { description: '<p>Rewritten.</p>', state: 'draft', workplace: 'remote' })).toBe(stamp()); // detail-only edits are not seen (backlog 244a)
  });

  test('the detail\'s own `published` instant is not used', () => {
    expect(map({ published_on: '2026-11-03' }, { published: '2020-01-01T10:20:30.000Z' }).postedAt.value?.toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });
});

describe('listed: only a published, non-internal job is public (D26a-4)', () => {
  const STATES: [string, Record<string, unknown>, boolean][] = [
    ['published', { state: 'published', isInternal: false }, true],
    ['draft', { state: 'draft' }, false],
    ['closed', { state: 'closed' }, false],
    ['archived', { state: 'archived' }, false],
    ['an empty state', { state: '' }, false],
    ['a differently-cased state (unverified: read as not public)', { state: 'Published' }, false],
    ['published but internal', { isInternal: true }, false],
    ['draft and internal', { state: 'draft', isInternal: true }, false],
  ];
  test.each(STATES)('%s', (_name, change, listed) => {
    expect(map({}, change).listed).toBe(listed);
    expect(isListed({ state: String(change.state ?? PUBLISHED_STATE), isInternal: change.isInternal === true })).toBe(listed);
  });

  test('the fixture files', () => {
    const row = listRow(1);
    const job = okValue(parseList(JSON.stringify({ jobs: [row] }))).jobs[0];
    const realLike = (file: string) => okValue(parseDetail(fixture(file).replace('42280F3F66', row.shortcode as string), row.shortcode as string));
    expect(toRawPosting(job, realLike('synthetic-detail-draft.json'), OBSERVED).listed).toBe(false);
    expect(toRawPosting(job, realLike('synthetic-detail-internal.json'), OBSERVED).listed).toBe(false);
  });
});

describe('titles and descriptions are the feed\'s', () => {
  test('the title is the list\'s, verbatim, with its spaces; a different detail title changes nothing', () => {
    const posting = map({ title: '  Senior Role (m/f/d)  ' }, { title: 'Another title' });
    expect(posting.titleRaw).toBe('  Senior Role (m/f/d)  ');
  });

  test('the source is workable and the constant says so', () => {
    expect(WORKABLE_SOURCE).toBe('workable');
    expect(map().source).toBe('workable');
  });
});

// Row D27c (backlog 251 f): a `published_on` later than the observation day plus one day is no date (a placeholder or a typo is never shown), and the posting is still built.
describe('a published_on in the future (row D27c)', () => {
  const at = (day: string) => map({ published_on: day });
  const withClock = (day: string, observed: Date) => {
    const { job, detail } = build({ published_on: day });
    return toRawPosting(job, detail, observed);
  };

  test.each<[string, string]>([
    ['today', '2026-12-26'],
    ['yesterday', '2026-12-25'],
    ['tomorrow (the allowance)', '2026-12-27'],
  ])('%s keeps its day', (_name, day) => {
    expect(at(day).postedAt).toEqual({ value: new Date(`${day}T00:00:00.000Z`), precision: 'day' });
  });

  test.each<[string, string]>([
    ['the day after tomorrow', '2026-12-28'],
    ['a month ahead', '2027-01-26'],
    ['the end of the range', '9999-12-31'],
  ])('%s is no date: unknown, null, and the posting is otherwise complete and valid', (_name, day) => {
    const posting = at(day);
    expect(posting.postedAt).toEqual({ value: null, precision: 'unknown' });
    expect(posting.titleRaw).toBe('Role 1');
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('the revision still carries the published_on the feed gave (a change of it is still seen), the date shown does not', () => {
    const future = build({ published_on: '9999-12-31' }).job;
    const past = build({ published_on: '2026-12-01' }).job;
    expect(future.revision).not.toBe(past.revision);
    expect(future.publishedOn).toBe('9999-12-31');
  });

  test('the rule reads the observation instant it is given: the same day is a date at one clock and no date at an earlier one', () => {
    expect(withClock('2026-12-26', new Date('2026-12-26T10:00:00.000Z')).postedAt.value).toEqual(new Date('2026-12-26T00:00:00.000Z'));
    expect(withClock('2026-12-26', new Date('2026-12-24T23:59:59.999Z')).postedAt).toEqual({ value: null, precision: 'unknown' });
    expect(withClock('2026-12-26', new Date('2026-12-25T00:00:00.000Z')).postedAt.value).toEqual(new Date('2026-12-26T00:00:00.000Z'));
  });
});
