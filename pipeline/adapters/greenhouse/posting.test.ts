// Row D7b: the posting mapping (the Lead's decision 5) on the 7 real details, asserted in full, and
// on the content edge cases. Titles are verbatim; what the feed does not say stays null.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DESC_EXCERPT_MAX, normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema, type RawPosting } from '../../core/rawPosting.ts';
import { parseDetail, type GreenhouseDetail } from './parse.ts';
import { descriptionText, departmentOf, MAX_DESCRIPTION_CHARS, toRawPosting } from './posting.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
/** The observation instant of every mapping call: after every real posted date and the day before `2026-12-24`. */
const OBSERVED = new Date('2026-12-22T10:00:00.000Z');
function detailOf(text: string): GreenhouseDetail {
  const parsed = parseDetail(text);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value;
}

/** The text every one of the 7 recorded descriptions becomes (they are the same intro). */
const REAL_DESCRIPTION =
  "Figma is growing our team of passionate creatives and builders on a mission to make design accessible to all. Figma’s platform helps teams bring ideas to life—whether you're brainstorming, creating a prototype, translating designs into code, or iterating with AI. From";

const LOCATION_US = 'San Francisco, CA • New York, NY • United States';
interface RealCase {
  readonly id: number;
  readonly title: string;
  readonly titleClean: string;
  readonly location: string;
  readonly department: string;
  readonly postedAt: string;
  readonly revision: string;
  readonly requisition: string;
}
const REAL: readonly RealCase[] = [
  { id: 6231027004, title: 'Product Designer, Core Experience', titleClean: 'Product Designer, Core Experience', location: LOCATION_US, department: 'Design', postedAt: '2026-10-26T14:48:17.000Z', revision: '2026-10-29T09:58:28-04:00', requisition: '2668' },
  { id: 6247174004, title: 'Product Designer - Figma Weave (Tel Aviv, Israel)', titleClean: 'Product Designer - Figma Weave', location: 'Tel Aviv, Israel', department: 'Figma Weave', postedAt: '2026-11-10T09:48:39.000Z', revision: '2026-11-10T04:48:39-05:00', requisition: '2712' },
  { id: 6203089004, title: 'Designer Advocate (Berlin, Germany)', titleClean: 'Designer Advocate', location: 'Berlin, Germany', department: 'Marketing', postedAt: '2026-09-24T17:48:22.000Z', revision: '2026-10-27T13:40:12-04:00', requisition: '2614' },
  { id: 6180005004, title: 'Product Design Intern (2027)', titleClean: 'Product Design Intern (2027)', location: 'San Francisco, CA • New York, NY', department: 'Early Career', postedAt: '2026-09-14T17:36:15.000Z', revision: '2026-10-27T13:40:12-04:00', requisition: '2577' },
  { id: 6283245004, title: 'Director, Product Management - Design Systems', titleClean: 'Director, Product Management - Design Systems', location: LOCATION_US, department: 'Product', postedAt: '2026-12-09T15:34:41.000Z', revision: '2026-12-09T23:22:51-05:00', requisition: '2773' },
  { id: 6235282004, title: 'Manager, Software Engineering - AI Design Systems', titleClean: 'Manager, Software Engineering - AI Design Systems', location: LOCATION_US, department: 'Engineering', postedAt: '2026-10-29T17:24:29.000Z', revision: '2026-11-23T14:28:10-05:00', requisition: '2688' },
  // The trailing space is in the feed: titleRaw keeps it, titleClean does not.
  { id: 6251950004, title: 'Director, Product Design - Systems & Infrastructure ', titleClean: 'Director, Product Design - Systems & Infrastructure', location: LOCATION_US, department: 'Design', postedAt: '2026-11-16T16:08:09.000Z', revision: '2026-11-16T11:08:09-05:00', requisition: '2717' },
];

describe('the 7 real details, mapped in full', () => {
  test.each(REAL)('$id', (real) => {
    const posting = toRawPosting(detailOf(fixture(`real-detail-${real.id}.json`)), OBSERVED);
    const url = `https://boards.greenhouse.io/figma/jobs/${real.id}?gh_jid=${real.id}`;
    const expected: RawPosting = {
      source: 'greenhouse',
      externalId: String(real.id),
      url,
      applyUrl: url,
      titleRaw: real.title,
      titleClean: real.titleClean,
      locationRaw: real.location,
      locationsRaw: [],
      workplaceRaw: null,
      employmentTypeRaw: null,
      salaryRaw: null,
      salary: null,
      departmentRaw: real.department,
      teamRaw: null,
      descriptionText: REAL_DESCRIPTION,
      postedAt: { value: new Date(real.postedAt), precision: 'exact' },
      requisitionId: real.requisition,
      listed: true,
      revision: real.revision,
    };
    expect(posting).toEqual(expected);
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('the location is verbatim: the " • " is not split here (D9 and D10b parse it)', () => {
    expect(toRawPosting(detailOf(fixture('real-detail-6231027004.json')), OBSERVED).locationsRaw).toEqual([]);
  });

  test('the normalised posting carries the revision, the department and the description hash', () => {
    const normalized = normalizePosting(toRawPosting(detailOf(fixture('real-detail-6231027004.json')), OBSERVED));
    expect(normalized).toMatchObject({ atsRevision: '2026-10-29T09:58:28-04:00', departmentRaw: 'Design', atsPostedPrecision: 'exact' });
    expect(normalized.descExcerpt).toBe(REAL_DESCRIPTION);
    expect(normalized.descHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

interface ContentCase {
  readonly name: string;
  readonly content: string;
  readonly text: string;
}
const CONTENT = JSON.parse(fixture('synthetic-content-cases.json')) as ContentCase[];

describe('descriptionText', () => {
  test.each(CONTENT)('$name', ({ content, text }) => {
    expect(descriptionText(content)).toBe(text);
  });

  test('an explicit empty content is a confirmed empty description (D7b-2)', () => {
    expect(descriptionText('')).toBe('');
  });

  test('a 300 KB description is cut to the named limit, on a character boundary', () => {
    const paragraph = '&lt;p&gt;Bright and curious people 😀 wanted for a long, long description.&lt;/p&gt;';
    const content = paragraph.repeat(Math.ceil(300_000 / paragraph.length));
    expect(content.length).toBeGreaterThan(300_000);
    const text = descriptionText(content);
    expect(MAX_DESCRIPTION_CHARS).toBe(100_000);
    expect([...text].length).toBe(MAX_DESCRIPTION_CHARS);
    expect(text.isWellFormed()).toBe(true);
    // The hash and the excerpt only ever see the first 8,000 characters.
    expect(MAX_DESCRIPTION_CHARS).toBeGreaterThan(DESC_EXCERPT_MAX);
  });

  test('a NUL and a lone surrogate in the feed are repaired in the description (it is derived text), not a reason to fail the board', () => {
    const text = descriptionText('&lt;p&gt;a\u0000b\ud800c&lt;/p&gt;');
    expect(text).toBe('ab�c');
  });
});

describe('departmentOf', () => {
  const CASES: ReadonlyArray<readonly [string, readonly string[], string | null]> = [
    ['none', [], null],
    ['one', ['Design'], 'Design'],
    ['two, in order', ['Design', 'Marketing'], 'Design | Marketing'],
    ['repeated names once, first position kept', ['Design', 'Marketing', 'Design'], 'Design | Marketing'],
  ];
  test.each(CASES)('%s', (_name, names, expected) => {
    expect(departmentOf(names)).toBe(expected);
  });
});

describe('toRawPosting: what is missing stays missing', () => {
  const base = JSON.parse(fixture('real-detail-6231027004.json')) as Record<string, unknown>;
  const map = (change: (copy: Record<string, unknown>) => void): RawPosting => {
    const copy = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    change(copy);
    return toRawPosting(detailOf(JSON.stringify(copy)), OBSERVED);
  };

  test.each([
    ['one day ahead is accepted', '2026-12-23T00:00:00.000Z', '2026-12-23T00:00:00.000Z'],
    ['the last millisecond of tomorrow is still accepted', '2026-12-23T23:59:59.999Z', '2026-12-23T23:59:59.999Z'],
    ['two days ahead is no date (backlog 255 e)', '2026-12-24T00:00:00.000Z', null],
  ])('first_published %s', (_name, firstPublished, expected) => {
    const copy = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    copy.first_published = firstPublished;
    const posting = toRawPosting(detailOf(JSON.stringify(copy)), OBSERVED);
    expect(posting.postedAt).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: new Date(expected), precision: 'exact' });
  });

  test('no first_published: the posted date is unknown, not today', () => {
    expect(map((b) => void delete b.first_published).postedAt).toEqual({ value: null, precision: 'unknown' });
  });
  test('no location: not stated', () => {
    expect(map((b) => void (b.location = null)).locationRaw).toBeNull();
  });
  test('no requisition: null', () => {
    expect(map((b) => void delete b.requisition_id).requisitionId).toBeNull();
  });
  test('no departments: null', () => {
    expect(map((b) => void delete b.departments).departmentRaw).toBeNull();
  });
  test('two departments are joined, a repeated one once', () => {
    expect(map((b) => void (b.departments = [{ name: 'Design' }, { name: 'Brand' }, { name: 'Design' }])).departmentRaw).toBe('Design | Brand');
  });
  test('an explicit empty content is a confirmed empty description (D7b-2)', () => {
    expect(map((b) => void (b.content = '')).descriptionText).toBe('');
  });
  test('no content, or a null one, is not an empty description: the detail does not parse (D7b-2)', () => {
    for (const change of [(b: Record<string, unknown>) => void delete b.content, (b: Record<string, unknown>) => void (b.content = null)]) {
      const copy = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
      change(copy);
      expect(parseDetail(JSON.stringify(copy))).toEqual({ kind: 'schema_changed', message: 'detail.content is not a string' });
    }
  });
  test('a finite numeric requisition_id becomes its shortest round-trip string (D7b-5)', () => {
    expect(map((b) => void (b.requisition_id = 342.5)).requisitionId).toBe('342.5');
    expect(map((b) => void (b.requisition_id = 2668)).requisitionId).toBe('2668');
  });
  test('a whitespace-only location name is "Not stated": null, by design (D7b-5)', () => {
    expect(map((b) => void (b.location = { name: ' \t ' })).locationRaw).toBeNull();
  });
  test('metadata, offices, pay_input_ranges, application_deadline and the ai fields change nothing (not parsed on purpose)', () => {
    const plain = map(() => undefined);
    const noisy = map((b) => void ((b.metadata = [{ name: 'Workplace', value: 'Remote' }]), (b.pay_input_ranges = [{ min_cents: 1 }]), (b.application_deadline = '2026-12-31T00:00:00Z'), (b.offices = [{ name: 'Berlin' }]), (b.language = 'de')));
    expect(noisy).toEqual(plain);
    expect(plain).toMatchObject({ workplaceRaw: null, employmentTypeRaw: null, salaryRaw: null, salary: null, teamRaw: null });
  });
});
