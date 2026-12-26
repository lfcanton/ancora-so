// Row D8a: the posting mapping (the Lead's decision 4) on the 4 real postings, asserted in full, and
// on the text and location edge cases. Titles are verbatim; what the feed does not say stays null.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DESC_EXCERPT_MAX, normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema, type RawPosting } from '../../core/rawPosting.ts';
import { MAX_DESCRIPTION_CHARS } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';
import { parseBoard, type LeverPosting } from './parse.ts';
import { descriptionText, locationsOf, toRawPosting } from './posting.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
/** The observation instant of every mapping call: after every real posted date and the day before `2026-12-24`. */
const OBSERVED = new Date('2026-12-22T10:00:00.000Z');
function board(name: string): LeverPosting[] {
  const parsed = parseBoard(fixture(name));
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return [...parsed.value];
}
const realRaw = JSON.parse(fixture('real-postings.json')) as {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl: string;
  createdAt: number;
  descriptionPlain: string;
  additionalPlain: string;
  lists: { text: string; content: string }[];
}[];

interface RealCase {
  readonly index: number;
  readonly title: string;
  readonly titleClean: string;
  readonly location: string;
  readonly team: string;
  readonly commitment: string;
  readonly workplace: string;
  readonly postedAt: string;
}
const REAL: readonly RealCase[] = [
  { index: 0, title: 'Administrative Business Partner', titleClean: 'Administrative Business Partner', location: 'Singapore, Singapore', team: 'Administrative', commitment: 'Full-time', workplace: 'hybrid', postedAt: '2026-08-11T17:38:11.368Z' },
  { index: 1, title: 'Administrative Business Partner', titleClean: 'Administrative Business Partner', location: 'London, United Kingdom', team: 'Administrative', commitment: 'Full-time', workplace: 'onsite', postedAt: '2024-03-25T21:50:16.463Z' },
  { index: 2, title: 'Deployment Strategist, Internship', titleClean: 'Deployment Strategist, Internship', location: 'Paris, France', team: 'Echo', commitment: 'Internship', workplace: 'onsite', postedAt: '2026-05-11T16:31:48.152Z' },
  { index: 3, title: 'Software Engineer, Internship', titleClean: 'Software Engineer, Internship', location: 'Washington, D.C.', team: 'Dev', commitment: 'Internship', workplace: 'onsite', postedAt: '2021-07-01T22:00:40.124Z' },
];

/** The text a real posting must become: the plain description, then each list (heading, bullets), then the additional text; trimmed parts, blank lines between. */
function expectedDescription(raw: (typeof realRaw)[number]): string {
  const parts = [raw.descriptionPlain, ...raw.lists.flatMap((list) => [list.text, htmlToText(list.content)]), raw.additionalPlain];
  return parts.map((part) => part.trim()).filter((part) => part !== '').join('\n\n');
}

describe('the 4 real postings, mapped in full', () => {
  test.each(REAL)('posting $index', (real) => {
    const raw = realRaw[real.index];
    const posting = toRawPosting(board('real-postings.json')[real.index], OBSERVED);
    const expected: RawPosting = {
      source: 'lever',
      externalId: raw.id,
      url: raw.hostedUrl,
      applyUrl: raw.applyUrl,
      titleRaw: real.title,
      titleClean: real.titleClean,
      locationRaw: real.location,
      locationsRaw: [],
      workplaceRaw: real.workplace,
      employmentTypeRaw: real.commitment,
      salaryRaw: null,
      salary: null,
      departmentRaw: null,
      teamRaw: real.team,
      descriptionText: expectedDescription(raw),
      postedAt: { value: new Date(real.postedAt), precision: 'exact' },
      requisitionId: null,
      listed: true,
      revision: null,
    };
    expect(posting).toEqual(expected);
    expect(raw.createdAt).toBe(new Date(real.postedAt).getTime());
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('the team is a field of its own and is never copied into the department', () => {
    for (const real of board('real-postings.json')) {
      const posting = toRawPosting(real, OBSERVED);
      expect(posting.teamRaw).toBe(real.team);
      expect(posting.departmentRaw).toBeNull();
    }
  });

  test('the first real description: plain text, then both lists with their bullets, then the additional text', () => {
    const posting = toRawPosting(board('real-postings.json')[0], OBSERVED);
    const text = posting.descriptionText;
    expect(text.startsWith('A World-Changing Company')).toBe(true);
    expect(text).toContain('\n\nAdministrative Business Partner (Foundry)\n\n- Provide administrative support to a portfolio of individuals/teams across the business.\n\n- Handle sophisticated calendars');
    expect(text).toContain('\n\nWhat We Value\n\n- Ability to adjust quickly');
    // The feed puts a newline between its <li> elements, so the bullets come out one blank line apart (cosmetic: htmlToText keeps a text node's newline; backlog).
    expect(text.endsWith(realRaw[0].additionalPlain.trim())).toBe(true);
    // The lists and the additional text are NOT inside descriptionPlain: that is why they are added.
    expect(realRaw[0].descriptionPlain).not.toContain('What We Value');
    expect(realRaw[0].descriptionPlain).not.toContain(realRaw[0].additionalPlain.trim());
  });

  test('a posting without lists keeps just the description and the additional text', () => {
    const text = toRawPosting(board('real-postings.json')[2], OBSERVED).descriptionText;
    expect(text).toBe(`${realRaw[2].descriptionPlain.trim()}\n\n${realRaw[2].additionalPlain.trim()}`);
  });

  test('every real posting survives normalisation: a description hash, team, no revision', () => {
    for (const real of board('real-postings.json')) {
      const normalized = normalizePosting(toRawPosting(real, OBSERVED));
      expect(normalized.descHash).toMatch(/^[0-9a-f]{64}$/);
      expect(normalized.descExcerpt?.length ?? 0).toBeLessThanOrEqual(DESC_EXCERPT_MAX);
      expect(normalized.teamRaw).toBe(real.team);
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.inputHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

interface ContentCase {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly location?: string | null;
  readonly locations?: readonly string[];
  readonly workplace?: string | null;
  readonly commitment?: string | null;
  readonly team?: string | null;
  readonly department?: string | null;
}
const CONTENT: readonly ContentCase[] = [
  { id: '00000000-0000-4000-8000-000000000001', title: 'Lists only', description: 'What you will do\n\n- Design the thing\n- Ship the thing', team: 'Brand' },
  { id: '00000000-0000-4000-8000-000000000002', title: 'HTML only', description: 'Hello world & friends\nSecond line\n\nEqual opportunity employer' },
  { id: '00000000-0000-4000-8000-000000000003', title: 'Empty description', description: '' },
  { id: '00000000-0000-4000-8000-000000000004', title: 'Remote', description: 'We are hiring.', location: 'Remote - Europe', workplace: 'remote', commitment: null, team: 'Growth' },
  { id: '00000000-0000-4000-8000-000000000005', title: 'Unspecified', description: 'We are hiring.', workplace: 'unspecified' },
  { id: '00000000-0000-4000-8000-000000000006', title: 'Two places', description: 'We are hiring.', locations: ['Berlin, Germany', 'Lisbon, Portugal'] },
  { id: '00000000-0000-4000-8000-000000000007', title: 'With department', description: 'We are hiring.', location: 'Paris, France', commitment: 'Contract', team: 'Echo', department: 'Marketing' },
  { id: '00000000-0000-4000-8000-000000000008', title: 'Plain text parts', description: 'Opening and body.\n\nRequirements\n\n- One\n- Two\n\nBenefits\n\nExtra paragraph.' },
  { id: '00000000-0000-4000-8000-000000000009', title: 'No categories but the object', description: 'We are hiring.', location: null, workplace: null, commitment: null, team: null },
];

describe('the content cases (synthetic, the real shape)', () => {
  const all = board('synthetic-content-cases.json');

  test.each(CONTENT)('$title', (expected) => {
    const posting = toRawPosting(all.find((candidate) => candidate.id === expected.id) as LeverPosting, OBSERVED);
    expect(posting.titleRaw).toBe(expected.title);
    expect(posting.descriptionText).toBe(expected.description);
    expect(posting.locationRaw).toBe(expected.location === undefined ? 'Berlin, Germany' : expected.location);
    expect(posting.locationsRaw).toEqual(expected.locations ?? []);
    expect(posting.workplaceRaw).toBe(expected.workplace === undefined ? 'hybrid' : expected.workplace);
    expect(posting.employmentTypeRaw).toBe(expected.commitment === undefined ? 'Full-time' : expected.commitment);
    expect(posting.teamRaw).toBe(expected.team === undefined ? 'Brand' : expected.team);
    expect(posting.departmentRaw).toBe(expected.department ?? null);
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('`unspecified` and `remote` stay as the feed wrote them (D9 maps the vocabulary)', () => {
    expect(toRawPosting(all[3], OBSERVED).workplaceRaw).toBe('remote');
    expect(toRawPosting(all[4], OBSERVED).workplaceRaw).toBe('unspecified');
  });

  test('two places become the location list and normalise to "a | b"; one place stays a single text', () => {
    expect(normalizePosting(toRawPosting(all[5], OBSERVED)).locationRaw).toBe('Berlin, Germany | Lisbon, Portugal');
    expect(normalizePosting(toRawPosting(all[0], OBSERVED)).locationRaw).toBe('Berlin, Germany');
  });
});

describe('locationsOf: allLocations is a list only when it names more than one distinct place', () => {
  const CASES: ReadonlyArray<readonly [string, readonly string[], string[]]> = [
    ['none', [], []],
    ['one', ['Berlin, Germany'], []],
    ['one said twice', ['Berlin, Germany', 'Berlin, Germany'], []],
    ['one and a blank', ['Berlin, Germany', '  '], []],
    ['two', ['Berlin, Germany', 'Paris, France'], ['Berlin, Germany', 'Paris, France']],
    ['two with a repeat and a blank, first occurrence wins', ['Paris, France', 'Berlin, Germany', 'Paris, France', ''], ['Paris, France', 'Berlin, Germany']],
    ['only blanks', ['', ' '], []],
    ['case differs: two places', ['berlin', 'Berlin'], ['berlin', 'Berlin']],
  ];
  test.each(CASES)('%s', (_name, input, expected) => {
    expect(locationsOf(input)).toEqual(expected);
  });
});

describe('descriptionText', () => {
  const base = { descriptionPlain: null, descriptionHtml: null, lists: [], additionalPlain: null, additionalHtml: null } as const;

  const CASES: ReadonlyArray<readonly [string, Parameters<typeof descriptionText>[0], string]> = [
    ['nothing at all is an empty text', base, ''],
    ['the plain description is used as it is, trimmed', { ...base, descriptionPlain: '  Hello\n' }, 'Hello'],
    ['the HTML is used only when the plain text is absent', { ...base, descriptionHtml: '<p>Hello &amp; bye</p>' }, 'Hello & bye'],
    ['the plain text wins over the HTML when both are there', { ...base, descriptionPlain: 'plain', descriptionHtml: '<p>html</p>' }, 'plain'],
    ['an empty plain text falls back to the HTML twin (D8b-1: blank after sanitizing)', { ...base, descriptionPlain: '', descriptionHtml: '<p>html</p>' }, 'html'],
    ['a blank plain text falls back to the HTML twin', { ...base, descriptionPlain: ' \n ', descriptionHtml: '<p>html</p>' }, 'html'],
    ['a NUL-only plain text falls back to the HTML twin (D8b-1)', { ...base, descriptionPlain: '\u0000', descriptionHtml: '<p>html</p>' }, 'html'],
    ['NULs and white space only: the HTML twin', { ...base, descriptionPlain: ' \u0000\n\u0000 ', descriptionHtml: '<p>html</p>' }, 'html'],
    ['an empty plain text and an empty HTML is empty (a confirmed empty description)', { ...base, descriptionPlain: '', descriptionHtml: '' }, ''],
    ['a NUL-only plain text and no HTML is empty', { ...base, descriptionPlain: '\u0000' }, ''],
    ['a surrogate-only plain text is blank after repair: the HTML is used', { ...base, descriptionPlain: '\ud800', descriptionHtml: '<p>html</p>' }, 'html'],
    ['U+FFFD-only plain text is blank after sanitizing: the HTML is used', { ...base, descriptionPlain: '\ufffd\ufffd', descriptionHtml: '<p>html</p>' }, 'html'],
    ['a lone surrogate among real words is repaired and the plain text stays', { ...base, descriptionPlain: 'Real \ud800 words', descriptionHtml: '<p>html</p>' }, 'Real \ufffd words'],
    ['a surrogate-only plain text with no HTML is empty', { ...base, descriptionPlain: '\ud800' }, ''],
    ['a NUL-only additional plain text falls back to its HTML twin', { ...base, descriptionPlain: 'A', additionalPlain: '\u0000', additionalHtml: '<p>B</p>' }, 'A\n\nB'],
    ['an empty additional plain text falls back to its HTML twin', { ...base, descriptionPlain: 'A', additionalPlain: '', additionalHtml: '<p>B</p>' }, 'A\n\nB'],
    ['the HTML of Lever is real HTML: an escaped tag is text, not a tag', { ...base, descriptionHtml: '<p>a &lt;b&gt; c</p>' }, 'a <b> c'],
    ['a list: heading, then bullets', { ...base, descriptionPlain: 'A', lists: [{ text: 'H', content: '<li>x</li><li>y</li>' }] }, 'A\n\nH\n\n- x\n- y'],
    ['a list without a heading', { ...base, lists: [{ text: null, content: '<li>x</li>' }] }, '- x'],
    ['a list without content', { ...base, lists: [{ text: 'H', content: null }] }, 'H'],
    ['a blank list heading and content are dropped', { ...base, descriptionPlain: 'A', lists: [{ text: ' ', content: '<p> </p>' }] }, 'A'],
    ['the additional text comes last, from its plain form', { ...base, descriptionPlain: 'A', additionalPlain: '\nB\n', additionalHtml: '<p>no</p>' }, 'A\n\nB'],
    ['the additional text falls back to its HTML', { ...base, descriptionPlain: 'A', additionalHtml: '<p>B</p>' }, 'A\n\nB'],
    ['several lists keep their order', { ...base, lists: [{ text: '1', content: '<li>a</li>' }, { text: '2', content: '<li>b</li>' }] }, '1\n\n- a\n\n2\n\n- b'],
  ];
  test.each(CASES)('%s', (_name, input, expected) => {
    expect(descriptionText(input)).toBe(expected);
  });

  test('a 300 KB description is cut at 100,000 characters (the hash covers 8,000 anyway)', () => {
    const text = descriptionText({ ...base, descriptionPlain: 'x'.repeat(300_000) });
    expect(MAX_DESCRIPTION_CHARS).toBe(100_000);
    expect([...text].length).toBe(MAX_DESCRIPTION_CHARS);
    expect(MAX_DESCRIPTION_CHARS).toBeGreaterThan(DESC_EXCERPT_MAX);
  });

  test('a NUL or a lone surrogate in the feed text is repaired, not a reason to fail the board', () => {
    const text = descriptionText({ ...base, descriptionPlain: 'a\u0000b\ud800c' });
    expect(text).toBe('ab�c');
    expect(rawPostingSchema.shape.descriptionText.safeParse(text).success).toBe(true);
  });

  test('a hostile body of markup is bounded: 1 MB of "<li>" is linear and cut', () => {
    const text = descriptionText({ ...base, lists: [{ text: null, content: '<li>'.repeat(250_000) }] });
    expect(text.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
  });
});

describe('a posted date more than one day ahead of the observation is no date (backlog 255 e)', () => {
  const [first] = board('real-postings.json');
  test.each([
    ['one day ahead is accepted', '2026-12-23T00:00:00.000Z', new Date('2026-12-23T00:00:00.000Z')],
    ['two days ahead is no date', '2026-12-24T00:00:00.000Z', null],
  ])('createdAt %s', (_name, createdAt, expected) => {
    const posting = toRawPosting({ ...first, createdAt: new Date(createdAt) }, OBSERVED);
    expect(posting.postedAt).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: expected, precision: 'exact' });
  });
});

describe('what the mapping does not invent', () => {
  test('no salary (the salaryRange shape is unverified), no requisition id, no revision, always listed', () => {
    for (const real of board('real-postings.json')) {
      expect(toRawPosting(real, OBSERVED)).toMatchObject({ salaryRaw: null, salary: null, requisitionId: null, revision: null, listed: true });
    }
  });

  test('a salaryRange the feed might carry is ignored, never guessed', () => {
    const [first] = board('real-postings.json');
    const posting = toRawPosting({ ...first, salaryRange: { currency: 'EUR', min: 50_000, max: 70_000, interval: 'per-year-salary' } } as LeverPosting, OBSERVED);
    expect(posting.salary).toBeNull();
    expect(posting.salaryRaw).toBeNull();
  });

  test('a blank location is null, a blank workplace and commitment are kept for normalisation to null', () => {
    const [first] = board('real-postings.json');
    const posting = toRawPosting({ ...first, location: '   ', workplaceType: '', commitment: ' ' }, OBSERVED);
    expect(posting.locationRaw).toBeNull();
    const normalized = normalizePosting(posting);
    expect(normalized.workplaceRaw).toBeNull();
    expect(normalized.employmentTypeRaw).toBeNull();
    expect(normalized.locationRaw).toBeNull();
  });
});
