// Row D8d: the posting mapping (the Lead's decision 5) on the 2 real positions, asserted in full, and on the
// employment, location and text cases. Titles are verbatim; what the feed does not say stays null.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { cleanTitle, DESC_EXCERPT_MAX, normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema, type RawPosting } from '../../core/rawPosting.ts';
import { MAX_DESCRIPTION_CHARS } from '../common/description.ts';
import { parseFeed, type PersonioPosition } from './parse.ts';
import { employmentOf, EMPLOYMENT_SEPARATOR, PERSONIO_SOURCE, toRawPosting } from './posting.ts';
import { feedOf, positionXml, type PositionSpec } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
function positions(text: string): PersonioPosition[] {
  const parsed = parseFeed(text);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return [...parsed.value];
}
/** The observation instant of every mapping call: after every real posted date and the day before `2026-12-24`. */
const OBSERVED = new Date('2026-12-22T10:00:00.000Z');
const one = (spec: PositionSpec): RawPosting => toRawPosting(positions(feedOf([positionXml(1, spec)]))[0], OBSERVED);

// The 2 real positions (board `socialhub`, captured 2026-12-22): the whole real feed.
interface RealCase {
  readonly index: number;
  readonly id: string;
  readonly title: string;
  readonly clean: string;
  readonly department: string;
  readonly postedAt: string;
  /** The first characters of the description (the heading line of the first section, then its text). */
  readonly descriptionStart: string;
  /** The exact length after the CL1d per-posting cap (first section whole, later sections shortened or empty). */
  readonly descriptionLength: number;
}
const REAL: readonly RealCase[] = [
  { index: 0, id: '2924629', title: 'Content Redakteur*in & Social Media Manager*in', clean: 'Content Redakteur*in & Social Media Manager*in', department: 'Marketing', postedAt: '2026-12-07T16:00:37.000Z', descriptionStart: "Darum geht's\nWir haben ein Luxusproblem", descriptionLength: 760 },
  { index: 1, id: '1467305', title: 'Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)', clean: 'Sales Manager B2B SaaS (Remote/Homeoffice)', department: 'Sales', postedAt: '2024-03-15T10:38:14.000Z', descriptionStart: 'Wer wir sind\nWir sind SocialHub', descriptionLength: 727 },
];

describe('the 2 real positions, mapped in full', () => {
  test.each(REAL)('position $index', (real) => {
    const position = positions(fixture('real-feed.xml'))[real.index];
    const posting = toRawPosting(position, OBSERVED);
    const expected: RawPosting = {
      source: 'personio',
      externalId: real.id,
      url: `https://socialhub.jobs.personio.de/job/${real.id}`,
      applyUrl: `https://socialhub.jobs.personio.de/job/${real.id}`,
      titleRaw: real.title,
      titleClean: real.clean,
      locationRaw: 'Ingolstadt (HQ)',
      locationsRaw: [],
      workplaceRaw: null,
      employmentTypeRaw: 'permanent | full-time',
      salaryRaw: null,
      salary: null,
      departmentRaw: real.department,
      teamRaw: null,
      descriptionText: posting.descriptionText,
      postedAt: { value: new Date(real.postedAt), precision: 'exact' },
      requisitionId: null,
      listed: true,
      revision: null,
    };
    expect(posting).toEqual(expected);
    expect(posting.descriptionText.startsWith(real.descriptionStart)).toBe(true);
    expect(posting.descriptionText.length).toBe(real.descriptionLength);
    expect(posting.descriptionText.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
    expect(cleanTitle(posting.titleRaw, [posting.locationRaw ?? ''])).toBe(real.clean);
    const normalized = normalizePosting(posting);
    expect(normalized.atsRevision).toBeNull();
    expect(normalized.descHash).toMatch(/^[0-9a-f]{64}$/);
    expect(normalized.teamRaw).toBeNull();
    expect(normalized.employmentTypeRaw).toBe('permanent | full-time');
    expect(normalized.descExcerpt?.length).toBe(real.descriptionLength);
    expect(normalized.descExcerpt?.length).toBeLessThanOrEqual(DESC_EXCERPT_MAX);
  });

  test('the real feed has no salary, work mode, team or requisition id, and the one URL serves as both links', () => {
    for (const position of positions(fixture('real-feed.xml'))) {
      const posting = toRawPosting(position, OBSERVED);
      expect(posting.url).toBe(posting.applyUrl);
      expect(posting).toMatchObject({ salaryRaw: null, salary: null, workplaceRaw: null, teamRaw: null, requisitionId: null, locationsRaw: [], listed: true, revision: null });
    }
  });

  test('titles are verbatim: the star and the gender marker stay in titleRaw; "(m/w/d)" is cleaned from the clean title, "(Remote/Homeoffice)" is kept (D10b reads it)', () => {
    const [first, second] = positions(fixture('real-feed.xml')).map((position) => toRawPosting(position, OBSERVED));
    expect(first.titleRaw).toContain('*in');
    expect(second.titleRaw).toContain('(m/w/d)');
    expect(second.titleClean).not.toContain('(m/w/d)');
    expect(second.titleClean).toContain('(Remote/Homeoffice)');
  });
});

describe('employmentTypeRaw: employmentType and schedule joined by " | "', () => {
  test.each([
    ['both', 'permanent', 'full-time', 'permanent | full-time'],
    ['the type only', 'permanent', null, 'permanent'],
    ['the schedule only', null, 'part-time', 'part-time'],
    ['neither', null, null, null],
    ['a blank type is dropped', '   ', 'full-time', 'full-time'],
    ['a blank schedule is dropped', 'temporary', '', 'temporary'],
    ['both blank', ' ', '\n', null],
    ['values are verbatim (case and inner spaces)', 'Permanent Staff', 'FULL-time', 'Permanent Staff | FULL-time'],
  ])('%s', (_name, employmentType, schedule, expected) => {
    expect(employmentOf({ employmentType, schedule })).toBe(expected);
    expect(one({ employmentType, schedule }).employmentTypeRaw).toBe(expected);
  });

  test('the separator is the one of the brief', () => {
    expect(EMPLOYMENT_SEPARATOR).toBe(' | ');
  });
});

describe('location, department, title and posting time', () => {
  test('office is locationRaw verbatim; a blank or absent office is null; locationsRaw is always []', () => {
    expect(one({ office: 'Ingolstadt (HQ)' })).toMatchObject({ locationRaw: 'Ingolstadt (HQ)', locationsRaw: [] });
    expect(one({ office: ' Berlin ' }).locationRaw).toBe(' Berlin ');
    expect(one({ office: '  ' }).locationRaw).toBeNull();
    expect(one({ office: '' }).locationRaw).toBeNull();
    expect(one({ office: null }).locationRaw).toBeNull();
  });

  test('additionalOffices and subcompany are ignored: locationsRaw stays [] (UNVERIFIED shapes, backlog)', () => {
    const posting = toRawPosting(positions(fixture('synthetic-additional-offices.xml'))[0], OBSERVED);
    expect(posting).toMatchObject({ locationRaw: 'Berlin', locationsRaw: [] });
  });

  test('department is departmentRaw; blank or absent is null; teamRaw is always null', () => {
    expect(one({ department: 'Sales' })).toMatchObject({ departmentRaw: 'Sales', teamRaw: null });
    expect(one({ department: ' ' }).departmentRaw).toBeNull();
    expect(one({ department: null }).departmentRaw).toBeNull();
  });

  test('a leading and trailing space of the title stays in titleRaw and goes from titleClean', () => {
    const posting = one({ name: '  Padded title  ' });
    expect(posting.titleRaw).toBe('  Padded title  ');
    expect(posting.titleClean).toBe('Padded title');
  });

  test('the work mode is never read from a title ("Remote/Homeoffice" is a hint for D10b, not a field)', () => {
    expect(one({ name: 'Engineer (Remote/Homeoffice)' }).workplaceRaw).toBeNull();
    expect(one({ name: 'Engineer (Remote)', office: 'Remote' }).workplaceRaw).toBeNull();
  });

  test('postedAt is createdAt as an exact instant (an offset is converted)', () => {
    expect(one({ createdAt: '2026-12-07T16:00:37+02:00' }).postedAt).toEqual({ value: new Date('2026-12-07T14:00:37.000Z'), precision: 'exact' });
  });

  test.each([
    ['one day ahead is accepted', '2026-12-23T00:00:00Z', new Date('2026-12-23T00:00:00.000Z')],
    ['two days ahead is no date (backlog 255 e)', '2026-12-24T00:00:00Z', null],
  ])('createdAt %s', (_name, createdAt, expected) => {
    expect(one({ createdAt }).postedAt).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: expected, precision: 'exact' });
  });

  test('every posting is listed, with no revision: the feed has neither a state nor a change stamp', () => {
    expect(one({})).toMatchObject({ listed: true, revision: null, requisitionId: null, source: PERSONIO_SOURCE });
  });

  test('the id is the external id as written (digits, leading zeros kept)', () => {
    expect(one({ id: '0042' }).externalId).toBe('0042');
  });
});
