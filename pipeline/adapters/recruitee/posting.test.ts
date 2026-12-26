// Row D8c: the posting mapping (the Lead's decisions 4 and 6) on the 6 real offers, asserted in full, and on the
// text, location, work-mode, listed and salary cases. Titles are verbatim; what the feed does not say stays null.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { cleanTitle, DESC_EXCERPT_MAX, normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema, type RawPosting } from '../../core/rawPosting.ts';
import { MAX_DESCRIPTION_CHARS } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';
import { parseBoard, type RecruiteeOffer } from './parse.ts';
import { offerDescription } from './text.ts';
import { descriptionText, isListed, locationsOf, salaryOf, toRawPosting, workplaceOf, RECRUITEE_SALARY_PERIODS } from './posting.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
function board(name: string): RecruiteeOffer[] {
  const parsed = parseBoard(fixture(name));
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return [...parsed.value];
}
interface RealRaw {
  id: number;
  title: string;
  careers_url: string;
  careers_apply_url: string;
  description: string;
}
const realRaw = (JSON.parse(fixture('real-board.json')) as { offers: RealRaw[] }).offers;
/** The poll's clock for these tests: 2026-12-22T10:00:00Z, after every real `published_at`. */
const NOW = new Date('2026-12-22T10:00:00.000Z');

// The 6 real offers (board `aaff`, captured 2026-12-22). Work mode: 5 of 6 map (hybrid x3, on_site x2); the
// internship has hybrid AND on_site true, so it is "not stated". Salary: 3 of 6 map (the monthly ones); the first has a
// min and a max with a null period (NOT a salary), the two open applications have every field null.
interface RealCase {
  readonly index: number;
  /** `titleRaw`, verbatim; the real feed has a narrow no-break space (U+202F) in offer 4. */
  readonly title: string;
  readonly clean: string;
  readonly location: string;
  readonly locations: readonly string[];
  readonly department: string | null;
  readonly employment: string;
  readonly workplace: string | null;
  readonly postedAt: string;
  readonly salary: RawPosting['salary'];
}
const REAL: readonly RealCase[] = [
  { index: 0, title: 'Jurist Corporate Finance / Familiebedrijfsoverdrachten', clean: 'Jurist Corporate Finance / Familiebedrijfsoverdrachten', location: 'Eindhoven, Noord-Brabant, Nederland', locations: ['Eindhoven', 'Breda', 'Tilburg', 'Den Bosch'], department: 'Corporate Finance', employment: 'fulltime_permanent', workplace: 'hybrid', postedAt: '2026-03-31T12:18:45.000Z', salary: null },
  { index: 1, title: 'Medewerker Facturatie', clean: 'Medewerker Facturatie', location: 'Nijverdal, Overijssel, Nederland', locations: ['Nijverdal', 'Groningen'], department: 'Accountancy', employment: 'fulltime_permanent', workplace: 'hybrid', postedAt: '2026-12-08T12:07:24.000Z', salary: { min: 2655, max: 4140, currency: 'EUR', period: 'month' } },
  { index: 2, title: 'Open sollicitatie algemeen', clean: 'Open sollicitatie algemeen', location: 'Nederland, Gelderland, Nederland', locations: [], department: null, employment: 'fulltime', workplace: 'on_site', postedAt: '2023-07-13T13:40:32.000Z', salary: null },
  { index: 3, title: 'Meewerkstage bedrijfsadvies', clean: 'Meewerkstage bedrijfsadvies', location: 'Boxmeer, Noord-Brabant, Nederland', locations: [], department: 'Bedrijfsadvies', employment: 'internship', workplace: null, postedAt: '2026-11-20T12:35:19.000Z', salary: { min: null, max: 900, currency: 'EUR', period: 'month' } },
  { index: 4, title: 'Support professional\u202f/ receptionist', clean: 'Support professional / receptionist', location: 'Wageningen, Gelderland, Nederland', locations: [], department: 'Facilitair, Inkoop, Support & Hospitality', employment: 'fulltime_fixed_term', workplace: 'hybrid', postedAt: '2026-12-10T12:31:34.000Z', salary: { min: 2655, max: 3094, currency: 'EUR', period: 'month' } },
  { index: 5, title: 'Vrijblijvend kennismaken algemeen', clean: 'Vrijblijvend kennismaken algemeen', location: 'Nederland, Gelderland, Nederland', locations: [], department: 'Accountancy', employment: 'fulltime', workplace: 'on_site', postedAt: '2023-07-13T13:39:29.000Z', salary: null },
];

describe('the 6 real offers, mapped in full', () => {
  test.each(REAL)('offer $index', (real) => {
    const raw = realRaw[real.index];
    const posting = toRawPosting(board('real-board.json')[real.index], NOW);
    const expected: RawPosting = {
      source: 'recruitee',
      externalId: String(raw.id),
      url: raw.careers_url,
      applyUrl: raw.careers_apply_url,
      titleRaw: real.title,
      titleClean: real.clean,
      locationRaw: real.location,
      locationsRaw: [...real.locations],
      workplaceRaw: real.workplace,
      employmentTypeRaw: real.employment,
      salaryRaw: null,
      salary: real.salary,
      departmentRaw: real.department,
      teamRaw: null,
      descriptionText: htmlToText(raw.description).trim(),
      postedAt: { value: new Date(real.postedAt), precision: 'exact' },
      requisitionId: null,
      listed: true,
      revision: null,
    };
    expect(posting).toEqual(expected);
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('the descriptions are the readable text of the HTML, and none of them is empty', () => {
    const mapped = board('real-board.json').map((offer) => toRawPosting(offer, NOW));
    expect(mapped.map((posting) => posting.descriptionText.length)).toEqual([5843, 3494, 229, 2949, 4694, 215]);
    expect(mapped[0].descriptionText.startsWith('Werken bij aaff betekent werken bij')).toBe(true);
    for (const posting of mapped) expect(posting.descriptionText).not.toMatch(/<[a-z/]/i);
  });

  test('how many of the 6 map: 5 get a work mode, 3 get a structured salary, 0 a team, 6 are listed, none carries a requirement text', () => {
    const mapped = board('real-board.json').map((offer) => toRawPosting(offer, NOW));
    expect(mapped.filter((posting) => posting.workplaceRaw !== null)).toHaveLength(5);
    expect(mapped.filter((posting) => posting.salary !== null)).toHaveLength(3);
    expect(mapped.filter((posting) => posting.teamRaw !== null)).toHaveLength(0);
    expect(mapped.filter((posting) => posting.salaryRaw !== null)).toHaveLength(0);
    expect(mapped.filter((posting) => posting.listed)).toHaveLength(6);
    expect(realRaw.every((raw) => (raw as unknown as { requirements: unknown }).requirements === null)).toBe(true);
  });

  test('the three work-mode booleans of the real offers, and what they make', () => {
    const raws = JSON.parse(fixture('real-board.json')).offers as { remote: boolean; hybrid: boolean; on_site: boolean }[];
    expect(raws.map((raw) => [raw.remote, raw.hybrid, raw.on_site])).toEqual([[false, true, false], [false, true, false], [false, false, true], [false, true, true], [false, true, false], [false, false, true]]);
    expect(board('real-board.json').map(workplaceOf)).toEqual(['hybrid', 'hybrid', 'on_site', null, 'hybrid', 'on_site']);
  });

  test('the real quirk of the city: an offer whose location says "Nederland" twice keeps the feed\'s text, and its places list is empty (one place)', () => {
    const [, , open] = board('real-board.json').map((offer) => toRawPosting(offer, NOW));
    expect(open.locationRaw).toBe('Nederland, Gelderland, Nederland');
    expect(open.locationsRaw).toEqual([]);
  });

  test('every real offer survives normalisation: a description hash, no team, no revision, the salary rendered only when the pay is structured', () => {
    for (const [index, offer] of board('real-board.json').entries()) {
      const normalized = normalizePosting(toRawPosting(offer, NOW));
      expect(normalized.descHash).toMatch(/^[0-9a-f]{64}$/);
      expect(normalized.descExcerpt?.length ?? 0).toBeLessThanOrEqual(DESC_EXCERPT_MAX);
      expect(normalized.teamRaw).toBeNull();
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.listed).toBe(true);
      expect(normalized.inputHash).toMatch(/^[0-9a-f]{64}$/);
      expect(normalized.salary === null).toBe(REAL[index].salary === null);
    }
    // The core renders a canonical text only from a STRUCTURED salary; the period-null one (offer 0) stays empty.
    expect(normalizePosting(toRawPosting(board('real-board.json')[0], NOW)).salaryRaw).toBeNull();
    expect(normalizePosting(toRawPosting(board('real-board.json')[1], NOW)).salaryRaw).toBe('2655-4140 EUR /month');
  });
});

describe('the content cases (decision 4)', () => {
  const cases = board('synthetic-content-cases.json');
  const mapped = cases.map((offer) => toRawPosting(offer, NOW));
  const at = (n: number): RawPosting => mapped[n - 1];

  test('every content case is a valid RawPosting', () => {
    expect(cases).toHaveLength(20);
    for (const posting of mapped) expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('a padded title stays verbatim in titleRaw and titleClean trims it', () => {
    expect(at(1).titleRaw).toBe(' Role with spaces  ');
    expect(at(1).titleClean).toBe('Role with spaces');
  });

  test('requirements are joined to the description by one blank line, in HTML order (description first)', () => {
    expect(at(2).descriptionText).toBe('We are hiring.\n\n- Five years\n- Dutch');
  });

  test('an empty description is a confirmed empty text (the parse guaranteed a string)', () => {
    expect(at(3).descriptionText).toBe('');
  });

  test('requirements alone (no description) are the text', () => {
    expect(at(4).descriptionText).toBe('Only the requirements.');
  });

  test('an offer that is not published is carried with listed false (it is absent for the pipeline)', () => {
    expect(at(5).listed).toBe(false);
    expect(at(5).titleRaw).toBe('Role 5');
  });

  test.each([
    ['a close_at in the past (2026-12-01)', 6, false],
    ['a close_at in the future (2027-01-31)', 7, true],
    ['a close_at equal to now (2026-12-22 10:00:00 UTC): at or before now is over', 8, false],
    ['a close_at that is not a timestamp (31/01/2027): freshness uncertain, hide', 9, false],
  ])('%s', (_name, n, listed) => {
    expect(at(n).listed).toBe(listed);
  });

  test.each([
    ['none true', 10, null],
    ['remote only', 11, 'remote'],
    ['hybrid only', 12, 'hybrid'],
    ['on_site only', 13, 'on_site'],
    ['hybrid and on_site (the real quirk)', 14, null],
  ])('work mode, %s', (_name, n, workplace) => {
    expect(at(n).workplaceRaw).toBe(workplace);
  });

  test('places: de-duplicated, blanks and nameless entries dropped, only when more than one distinct place remains', () => {
    expect(at(15).locationsRaw).toEqual(['Terneuzen', 'Roosendaal']);
    expect(at(16).locationsRaw).toEqual([]); // the same place twice is one place
    expect(at(17).locationsRaw).toEqual([]); // locations null
  });

  test('a blank location, no department and no employment type stay null', () => {
    expect(at(18)).toMatchObject({ locationRaw: null, departmentRaw: null, employmentTypeRaw: null });
  });

  test('no published_at is an unknown posting time, never a made-up one; the epoch is a valid exact one', () => {
    expect(at(19).postedAt).toEqual({ value: null, precision: 'unknown' });
    expect(at(20).postedAt).toEqual({ value: new Date(0), precision: 'exact' });
  });

  test.each([
    ['one day ahead is accepted', '2026-12-23T00:00:00.000Z', new Date('2026-12-23T00:00:00.000Z')],
    ['two days ahead is no date (backlog 255 e)', '2026-12-24T00:00:00.000Z', null],
  ])('published_at %s', (_name, publishedAt, expected) => {
    const [offer] = board('real-board.json');
    expect(toRawPosting({ ...offer, publishedAt: new Date(publishedAt) }, NOW).postedAt).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: expected, precision: 'exact' });
  });

  test('the tags are never the team and the department is never copied into it', () => {
    for (const posting of mapped) expect(posting.teamRaw).toBeNull();
  });
});

describe('isListed: status and close_at against the clock (decision 4)', () => {
  const NOW_MS = NOW.getTime();
  const CASES: ReadonlyArray<readonly [string, { status: string; closeAt: string | null }, boolean]> = [
    ['published, no close_at', { status: 'published', closeAt: null }, true],
    ['published, closing one second from now', { status: 'published', closeAt: '2026-12-22 10:00:01 UTC' }, true],
    ['published, closing exactly now', { status: 'published', closeAt: '2026-12-22 10:00:00 UTC' }, false],
    ['published, closed one second ago', { status: 'published', closeAt: '2026-12-22 09:59:59 UTC' }, false],
    ['published, closing in year 9999', { status: 'published', closeAt: '9999-12-31 23:59:59 UTC' }, true],
    ['published, closing before the epoch (not credible: not a strict timestamp, so hidden)', { status: 'published', closeAt: '1969-12-31 23:59:59 UTC' }, false],
    ['published, close_at in ISO form (not the feed\'s form: hide)', { status: 'published', closeAt: '2027-01-31T09:00:00Z' }, false],
    ['published, close_at an impossible date', { status: 'published', closeAt: '2027-02-30 09:00:00 UTC' }, false],
    ['published, close_at empty text (non-null and not a timestamp: hide)', { status: 'published', closeAt: '' }, false],
    ['published, close_at blank text', { status: 'published', closeAt: '  ' }, false],
    ['published, close_at with a trailing space', { status: 'published', closeAt: '2027-01-31 09:00:00 UTC ' }, false],
    ['published, close_at in lower-case utc', { status: 'published', closeAt: '2027-01-31 09:00:00 utc' }, false],
    ['archived, no close_at', { status: 'archived', closeAt: null }, false],
    ['draft, closing in the future', { status: 'draft', closeAt: '2027-01-31 09:00:00 UTC' }, false],
    ['Published with a capital (the feed says "published")', { status: 'Published', closeAt: null }, false],
    ['an empty status', { status: '', closeAt: null }, false],
  ];

  test.each(CASES)('%s', (_name, offer, listed) => {
    expect(isListed(offer, NOW)).toBe(listed);
  });

  test('the clock moves the answer: the same close_at is listed before it and not at it', () => {
    const offer = { status: 'published', closeAt: '2026-12-22 12:00:00 UTC' };
    expect(isListed(offer, new Date(NOW_MS))).toBe(true);
    expect(isListed(offer, new Date('2026-12-22T11:59:59.999Z'))).toBe(true);
    expect(isListed(offer, new Date('2026-12-22T12:00:00.000Z'))).toBe(false);
    expect(isListed(offer, new Date('2026-12-22T12:00:00.001Z'))).toBe(false);
  });
});

describe('descriptionText (decision 4 and the D8b-1 rule)', () => {
  const CASES: ReadonlyArray<readonly [string, { description: string | null; requirements: string | null }, string]> = [
    ['a description only', { description: '<p>One.</p>', requirements: null }, 'One.'],
    ['a description and requirements: a blank line between', { description: '<p>One.</p>', requirements: '<p>Two.</p>' }, 'One.\n\nTwo.'],
    ['requirements only', { description: null, requirements: '<p>Two.</p>' }, 'Two.'],
    ['an empty description and real requirements: the empty part is dropped', { description: '', requirements: '<p>Two.</p>' }, 'Two.'],
    ['blank HTML description and blank requirements: empty', { description: '<p> </p>', requirements: '<div></div>' }, ''],
    ['both empty strings: confirmed empty', { description: '', requirements: '' }, ''],
    ['a NUL inside the HTML is dropped', { description: '<p>A\u0000B</p>', requirements: null }, 'AB'],
    ['a NUL-only description is empty, the requirements stay', { description: '\u0000', requirements: '<p>R</p>' }, 'R'],
    ['a lone surrogate becomes U+FFFD', { description: '<p>A\ud800B</p>', requirements: null }, 'A�B'],
    ['entities are decoded once (real HTML, not entity-escaped)', { description: '<p>Fish &amp; chips &lt;3</p>', requirements: null }, 'Fish & chips <3'],
    ['list items become lines', { description: '<ul><li>a</li><li>b</li></ul>', requirements: null }, '- a\n- b'],
    // D8c-3: a part with no usable text is dropped, never a `�` prefix; identical parts appear once.
    ['a surrogate-only description with usable requirements: the requirements only (no U+FFFD)', { description: '\ud800', requirements: '<p>R</p>' }, 'R'],
    ['a U+FFFD-only description with usable requirements: the requirements only', { description: '<p>\uFFFD\uFFFD</p>', requirements: '<p>R</p>' }, 'R'],
    ['usable description with surrogate-only requirements: the description only', { description: '<p>D</p>', requirements: '\ud83d' }, 'D'],
    ['identical description and requirements appear once', { description: '<p>Same text.</p>', requirements: '<div>Same text.</div>' }, 'Same text.'],
    ['identical after trimming appear once', { description: '<p>  Same </p>', requirements: 'Same' }, 'Same'],
    ['different parts that share a prefix both stay', { description: '<p>Same</p>', requirements: '<p>Same and more</p>' }, 'Same\n\nSame and more'],
    ['whitespace-only sources are a confirmed empty description', { description: '  \n ', requirements: '\t' }, ''],
    ['a usable part with an inner U+FFFD keeps it (only a part with nothing else is dropped)', { description: '<p>A\ud800B</p>', requirements: '<p>\ud800</p>' }, 'A�B'],
  ];

  test.each(CASES)('%s', (_name, offer, expected) => {
    expect(descriptionText(offer)).toBe(expected);
  });

  test.each([
    ['a surrogate-only description, no requirements', { description: '\ud800', requirements: null }, 'description'],
    ['a NUL-only description, no requirements', { description: '\u0000\u0000', requirements: null }, 'description'],
    ['a U+FFFD-only description, empty requirements', { description: '\uFFFD', requirements: '' }, 'description'],
    ['a blank description and surrogate-only requirements', { description: '<p> </p>', requirements: '<p>\ud800</p>' }, 'requirements'],
    ['both unusable: the first is named', { description: '\u0000', requirements: '\ud800' }, 'description'],
  ] as const)('%s: no usable part and a non-blank source is a fault, never an empty text (D8c-3)', (_name, offer, source) => {
    expect(offerDescription(offer)).toEqual({ kind: 'unusable', source });
    expect(() => descriptionText(offer)).toThrow(`the ${source} has no usable text`);
  });

  test('a 300 KB description is cut to the shared 100,000 characters, never failing', () => {
    const text = descriptionText({ description: `<p>${'word '.repeat(60_000)}</p>`, requirements: null });
    expect(text.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    expect(text.length).toBeGreaterThan(90_000);
  });

  test('the cut never splits a surrogate pair', () => {
    const text = descriptionText({ description: `<p>${'😀'.repeat(120_000)}</p>`, requirements: null });
    expect(text.isWellFormed()).toBe(true);
    expect(Array.from(text)).toHaveLength(MAX_DESCRIPTION_CHARS); // the cut counts characters (code points), not UTF-16 units
  });
});

describe('locationsOf: only when more than one distinct place remains', () => {
  const CASES: ReadonlyArray<readonly [string, readonly string[], string[]]> = [
    ['no places', [], []],
    ['one place', ['Breda'], []],
    ['the same place twice', ['Breda', 'Breda'], []],
    ['two places', ['Breda', 'Tilburg'], ['Breda', 'Tilburg']],
    ['two places and a duplicate (first wins, order kept)', ['Tilburg', 'Breda', 'Tilburg'], ['Tilburg', 'Breda']],
    ['a blank and one place', ['', 'Breda'], []],
    ['white space and two places', ['  ', 'Breda', 'Tilburg'], ['Breda', 'Tilburg']],
    ['case is not folded: Breda and breda are two entries', ['Breda', 'breda'], ['Breda', 'breda']],
  ];
  test.each(CASES)('%s', (_name, names, expected) => {
    expect(locationsOf(names)).toEqual(expected);
  });
});

describe('workplaceOf: the key name of the ONE flag that is true', () => {
  const T = true;
  const F = false;
  const CASES: ReadonlyArray<readonly [string, { remote: boolean | null; hybrid: boolean | null; onSite: boolean | null }, string | null]> = [
    ['none true', { remote: F, hybrid: F, onSite: F }, null],
    ['all null', { remote: null, hybrid: null, onSite: null }, null],
    ['remote', { remote: T, hybrid: F, onSite: F }, 'remote'],
    ['remote with the others null', { remote: T, hybrid: null, onSite: null }, 'remote'],
    ['hybrid', { remote: F, hybrid: T, onSite: F }, 'hybrid'],
    ['on_site', { remote: F, hybrid: F, onSite: T }, 'on_site'],
    ['remote and hybrid', { remote: T, hybrid: T, onSite: F }, null],
    ['remote and on_site', { remote: T, hybrid: F, onSite: T }, null],
    ['hybrid and on_site', { remote: F, hybrid: T, onSite: T }, null],
    ['all three', { remote: T, hybrid: T, onSite: T }, null],
  ];
  test.each(CASES)('%s', (_name, flags, expected) => {
    expect(workplaceOf(flags)).toBe(expected);
  });
});

describe('salaryOf (decision 6: nothing guessed)', () => {
  const salaryCases = board('synthetic-salary-cases.json');
  /** Case n of the fixture file (1-based) to its salary. */
  const fromFixture = (n: number) => salaryOf(salaryCases[n - 1].salary);

  const FIXTURE: ReadonlyArray<readonly [string, number, RawPosting['salary']]> = [
    ['a monthly range (the real shape)', 1, { min: 2655, max: 4140, currency: 'EUR', period: 'month' }],
    ['a yearly range', 2, { min: 52_000, max: 61_000, currency: 'EUR', period: 'year' }],
    ['a weekly range', 3, { min: 500, max: 900, currency: 'EUR', period: 'week' }],
    ['a daily range', 4, { min: 150, max: 220, currency: 'EUR', period: 'day' }],
    ['an hourly range with decimals', 5, { min: 18.5, max: 24.25, currency: 'EUR', period: 'hour' }],
    ['a max with no min (the real intern shape)', 6, { min: null, max: 900, currency: 'EUR', period: 'month' }],
    ['a min with no max', 7, { min: 2655, max: null, currency: 'EUR', period: 'month' }],
    ['a min and a max with a null period (the real shape: NOT a salary)', 8, null],
    ['another period word (fortnight)', 9, null],
    ['a capitalised period (Month)', 10, null],
    ['no currency', 11, null],
    ['a lower-case currency', 12, null],
    ['a four-letter currency', 13, null],
    ['both bounds null', 14, null],
    ['every field null (the real shape of an open application)', 15, null],
    ['min above max (a feed fault, not a failure)', 16, null],
    ['numbers instead of strings', 17, { min: 2655, max: 4140, currency: 'EUR', period: 'month' }],
    ['an exponent in min: the whole salary is null (D8c-4: a range never loses one end)', 18, null],
    ['a thousands separator and a decimal comma in min: the whole salary is null', 19, null],
    ['a negative min: the whole salary is null', 20, null],
    ['a space in min: the whole salary is null', 21, null],
    ['empty strings for both bounds', 22, null],
    ['salary null', 23, null],
    ['salary absent', 24, null],
    ['zero to zero (a literal zero is a number the feed wrote)', 25, { min: 0, max: 0, currency: 'EUR', period: 'month' }],
    ['a 401-digit min (not finite): the whole salary is null', 26, null],
  ];

  test.each(FIXTURE)('%s (fixture case %i)', (_name, n, expected) => {
    expect(fromFixture(n)).toEqual(expected);
  });

  test('the fixture has exactly the 26 cases of the table above', () => {
    expect(salaryCases).toHaveLength(26);
    expect(FIXTURE).toHaveLength(26);
  });

  test('every structured salary the fixture produces passes the core schema, and every mapped offer is a valid RawPosting', () => {
    for (const offer of salaryCases) expect(rawPostingSchema.safeParse(toRawPosting(offer, NOW)).success).toBe(true);
  });

  test('salaryRaw is always null: the feed has no text form and none is ever made up', () => {
    for (const offer of salaryCases) expect(toRawPosting(offer, NOW).salaryRaw).toBeNull();
  });

  test('the period is the feed\'s own word, from one table of five', () => {
    expect(RECRUITEE_SALARY_PERIODS).toEqual(['year', 'month', 'week', 'day', 'hour']);
    for (const period of RECRUITEE_SALARY_PERIODS) expect(salaryOf({ min: '1', max: '2', period, currency: 'EUR' })).toEqual({ min: 1, max: 2, currency: 'EUR', period });
  });

  test.each(['', ' ', 'MONTH', 'monthly', 'per month', '1 MONTH', 'constructor', 'toString', '__proto__', 'length', '0'])('the period word %j is no period', (period) => {
    expect(salaryOf({ min: '1', max: '2', period, currency: 'EUR' })).toBeNull();
  });

  test.each([
    ['1', 1], ['0', 0], ['12.5', 12.5], ['007', 7], ['0.5', 0.5], ['1234567890', 1_234_567_890],
  ])('the bound %j is the number %d', (min, expected) => {
    expect(salaryOf({ min, max: null, period: 'month', currency: 'EUR' })?.min).toBe(expected);
  });

  // D8c-4: a bound that is PRESENT but not a faithful number makes the WHOLE salary null (a range never loses one end).
  const TINY_SIX = `0.${'0'.repeat(323)}6`; // 6e-324: rounds to Number.MIN_VALUE
  const TINY_FOUR = `0.${'0'.repeat(323)}4`; // 4e-324: rounds to the same denormal
  const BAD_STRINGS = [
    '', ' ', '+1', '-1', '1.', '.5', '1e3', '1E3', '0x10', '1,5', '1 000', '1_000', 'NaN', 'Infinity', '٣', '１２', '1.5.2', '1\n', '\t1', '12 ', 'one',
    '9007199254740992', '9007199254740993', '1234567890123456', `0.${'0'.repeat(400)}1`,
    TINY_SIX, TINY_FOUR, `0.${'0'.repeat(400)}6`, `0.${'0'.repeat(400)}4`, '0.001', '0.009999', '0.0000000000000000001', '1'.repeat(400),
  ];
  test.each(BAD_STRINGS)('the bound %j is unrepresentable: the whole salary is null, with a valid other bound', (min) => {
    expect(salaryOf({ min, max: '5', period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: '1', max: min, period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min, max: null, period: 'month', currency: 'EUR' })).toBeNull();
  });

  test.each([-1, Number.POSITIVE_INFINITY, Number.NaN, 9_007_199_254_740_992, 0.1 + 0.2, 1234567890123456.7, Number.MIN_VALUE, 0.001])('the number %d is unrepresentable: the whole salary is null', (min) => {
    expect(salaryOf({ min, max: '5', period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: 1, max: min, period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min, max: null, period: 'month', currency: 'EUR' })).toBeNull();
  });

  test.each([
    ['999999999999999', 999_999_999_999_999], ['100000000000000', 100_000_000_000_000], ['0.01', 0.01], ['0.0100000000000001', 0.0100000000000001], ['0000000000000000012.5', 12.5], ['123456789.123456', 123_456_789.123456],
  ])('the 15-digit string %j is read as %d', (min, expected) => {
    expect(salaryOf({ min, max: null, period: 'month', currency: 'EUR' })?.min).toBe(expected);
  });

  test.each([
    [9_007_199_254_740_991, 9_007_199_254_740_991], [1234.5678, 1234.5678], [0, 0], [-0, 0], [18.5, 18.5], [0.01, 0.01],
  ])('the number %d is a faithful bound (%d)', (min, expected) => {
    expect(salaryOf({ min, max: null, period: 'month', currency: 'EUR' })?.min).toBe(expected);
  });

  test('a one-ended range is still allowed when the other bound is simply null', () => {
    expect(salaryOf({ min: null, max: '900', period: 'month', currency: 'EUR' })).toEqual({ min: null, max: 900, currency: 'EUR', period: 'month' });
    expect(salaryOf({ min: '900', max: null, period: 'month', currency: 'EUR' })).toEqual({ min: 900, max: null, currency: 'EUR', period: 'month' });
  });

  test('a decimal below the double range that converts to 0 is unrepresentable, the zero string is a zero', () => {
    expect(Number(`0.${'0'.repeat(400)}1`)).toBe(0); // the premise: it underflows
    expect(salaryOf({ min: `0.${'0'.repeat(400)}1`, max: '5', period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: '0.000', max: '5', period: 'month', currency: 'EUR' })).toEqual({ min: 0, max: 5, currency: 'EUR', period: 'month' });
  });

  test('a non-zero bound below 0.01 is unrepresentable even when it does not underflow; 0.01 is valid', () => {
    expect(salaryOf({ min: '0.0000000000000000001', max: '5', period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: '1', max: '0.001', period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: '0.01', max: '5', period: 'month', currency: 'EUR' })).toEqual({ min: 0.01, max: 5, currency: 'EUR', period: 'month' });
    expect(salaryOf({ min: '0', max: '0.01', period: 'month', currency: 'EUR' })).toEqual({ min: 0, max: 0.01, currency: 'EUR', period: 'month' });
    expect(salaryOf({ min: '0.01', max: '0.01', period: 'month', currency: 'EUR' })).toEqual({ min: 0.01, max: 0.01, currency: 'EUR', period: 'month' });
  });

  test('6e-324 and 4e-324 are refused in either position, and the inverted pair cannot pass as equal denormals', () => {
    expect(Number(TINY_SIX)).toBe(Number(TINY_FOUR)); // the premise: both round to the same denormal
    expect(salaryOf({ min: TINY_SIX, max: TINY_FOUR, period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: TINY_SIX, max: '5', period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: '1', max: TINY_SIX, period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: TINY_FOUR, max: '5', period: 'month', currency: 'EUR' })).toBeNull();
    expect(salaryOf({ min: '1', max: TINY_FOUR, period: 'month', currency: 'EUR' })).toBeNull();
  });

  test('the real values from the feed are unchanged by the rule (the 6 real offers: 3 map)', () => {
    const real = board('real-board.json').map((offer) => salaryOf(offer.salary));
    expect(real.filter((salary) => salary !== null)).toHaveLength(3);
  });

  test('a null salary is null', () => {
    expect(salaryOf(null)).toBeNull();
  });
});

describe('titles: verbatim in titleRaw, cleaned by the shared cleaner in titleClean', () => {
  test('a title that ends in the offer\'s own place is cleaned of it (the shared rule), and the raw title stays whole', () => {
    const [offer] = board('synthetic-content-cases.json');
    const posting = toRawPosting({ ...offer, title: 'Business controller - Nijmegen', location: 'Nijmegen, Gelderland, Nederland', locationNames: ['Nijmegen'] }, NOW);
    expect(posting.titleRaw).toBe('Business controller - Nijmegen');
    expect(posting.titleClean).toBe(cleanTitle('Business controller - Nijmegen', ['Nijmegen, Gelderland, Nederland']));
  });
});
