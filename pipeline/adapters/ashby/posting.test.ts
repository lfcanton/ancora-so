// Row D8b: the posting mapping (the Lead's decisions 4 and 6) on the 6 real jobs, asserted in full, and on the
// text, location, listed and salary cases. Titles are verbatim; what the feed does not say stays null.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { cleanTitle, DESC_EXCERPT_MAX, normalizePosting } from '../../core/normalize.ts';
import { rawPostingSchema, type RawPosting } from '../../core/rawPosting.ts';
import { MAX_DESCRIPTION_CHARS } from '../common/description.ts';
import { parseBoard, type AshbyComponent, type AshbyCompensation, type AshbyPosting } from './parse.ts';
import { descriptionText, INTERVAL_PERIODS, locationsOf, salaryOf, toRawPosting, VARIABLE_PAY_WORDS } from './posting.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
/** The observation instant of every mapping call: after every real posted date and the day before `2026-12-24`. */
const OBSERVED = new Date('2026-12-22T10:00:00.000Z');
function board(name: string): AshbyPosting[] {
  const parsed = parseBoard(fixture(name));
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return [...parsed.value];
}
const realRaw = (JSON.parse(fixture('real-board.json')) as { jobs: { id: string; title: string; jobUrl: string; applyUrl: string; descriptionPlain: string }[] }).jobs;

// D8b-6: only the postings with ONE pay tier and no OTE words get a structured salary. Mapped: 0 (London, one tier),
// 2 (the intern, one tier), 3 (one tier) and 5 (Canada, one tier). NOT mapped: 1 (the Account Manager: two tiers, "OTE $260K" and
// "OTE $234K", variable pay across NYC/SF and Remote (US)) and 4 (the Partner Consultant: two tiers, Nationwide and SF/NY).
// Their `salaryRaw` stays the vendor's summary, verbatim.
interface RealCase {
  readonly index: number;
  readonly title: string;
  readonly titleClean: string;
  readonly location: string;
  readonly locations: readonly string[];
  readonly department: string;
  readonly team: string;
  readonly employment: string;
  readonly workplace: string;
  readonly postedAt: string;
  readonly salaryRaw: string | null;
  readonly salary: RawPosting['salary'];
}
const REAL: readonly RealCase[] = [
  { index: 0, title: 'Paid Growth Lead, International', titleClean: 'Paid Growth Lead, International', location: 'London, UK', locations: [], department: 'Marketing', team: 'Growth Marketing', employment: 'FullTime', workplace: 'OnSite', postedAt: '2026-12-19T06:47:34.720Z', salaryRaw: '£92K - £126K', salary: { min: 92_000, max: 126_000, currency: 'GBP', period: 'year' } },
  { index: 1, title: 'Account Manager | Mid-Market', titleClean: 'Account Manager | Mid-Market', location: 'New York, NY (HQ)', locations: ['New York, NY (HQ)', 'San Francisco, CA', 'Remote (US)'], department: 'Sales', team: 'Account Manager', employment: 'FullTime', workplace: 'Remote', postedAt: '2026-09-23T16:15:40.412Z', salaryRaw: '$234K - $260K', salary: null },
  { index: 2, title: 'Applied Scientist Intern', titleClean: 'Applied Scientist Intern', location: 'New York, NY (HQ)', locations: [], department: 'Data', team: 'Emerging Talent - Data', employment: 'Intern', workplace: 'Hybrid', postedAt: '2026-09-15T01:44:04.643Z', salaryRaw: null, salary: { min: 12_500, max: 12_500, currency: 'USD', period: 'month' } },
  { index: 3, title: ' Software Engineer, Security, Cloud', titleClean: 'Software Engineer, Security, Cloud', location: 'New York, NY (HQ)', locations: ['New York, NY (HQ)', 'Remote (Canada)', 'Remote (US)', 'Miami, FL'], department: 'Engineering', team: 'Backend', employment: 'FullTime', workplace: 'Hybrid', postedAt: '2026-04-07T17:12:35.753Z', salaryRaw: '$211.4K - $290.6K', salary: { min: 211_400, max: 290_600, currency: 'USD', period: 'year' } },
  { index: 4, title: 'Partner Consultant, Accounting', titleClean: 'Partner Consultant, Accounting', location: 'Remote (US)', locations: ['Remote (US)', 'Remote (Canada)', 'San Francisco, CA', 'New York, NY (HQ)'], department: 'Sales', team: 'Solutions Consulting', employment: 'FullTime', workplace: 'Remote', postedAt: '2026-09-02T17:17:20.841Z', salaryRaw: '$151K - $231K', salary: null },
  { index: 5, title: 'Field and Events Marketing Manager, Canada', titleClean: 'Field and Events Marketing Manager, Canada', location: 'Toronto, ON', locations: [], department: 'Marketing', team: 'Marketing', employment: 'FullTime', workplace: 'Hybrid', postedAt: '2026-12-19T07:04:30.756Z', salaryRaw: 'CA$161K - CA$272K', salary: { min: 161_000, max: 272_000, currency: 'CAD', period: 'year' } },
];

describe('the 6 real jobs, mapped in full', () => {
  test.each(REAL)('job $index', (real) => {
    const raw = realRaw[real.index];
    const posting = toRawPosting(board('real-board.json')[real.index], OBSERVED);
    const expected: RawPosting = {
      source: 'ashby',
      externalId: raw.id,
      url: raw.jobUrl,
      applyUrl: raw.applyUrl,
      titleRaw: real.title,
      titleClean: real.titleClean,
      locationRaw: real.location,
      locationsRaw: [...real.locations],
      workplaceRaw: real.workplace,
      employmentTypeRaw: real.employment,
      salaryRaw: real.salaryRaw,
      salary: real.salary,
      departmentRaw: real.department,
      teamRaw: real.team,
      descriptionText: raw.descriptionPlain.trim(),
      postedAt: { value: new Date(real.postedAt), precision: 'exact' },
      requisitionId: null,
      listed: true,
      revision: null,
    };
    expect(posting).toEqual(expected);
    expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });

  test('the team is a field of its own and is never copied into the department (or the other way)', () => {
    for (const real of board('real-board.json')) {
      const posting = toRawPosting(real, OBSERVED);
      expect(posting.teamRaw).toBe(real.team);
      expect(posting.departmentRaw).toBe(real.department);
    }
  });

  test('the work mode is workplaceType, never isRemote: isRemote true with Hybrid is Hybrid', () => {
    const raws = JSON.parse(fixture('real-board.json')).jobs as { isRemote: boolean; workplaceType: string }[];
    const mapped = board('real-board.json').map((posting) => toRawPosting(posting, OBSERVED));
    expect(raws.map((raw) => [raw.isRemote, raw.workplaceType])).toEqual([[false, 'OnSite'], [true, 'Remote'], [true, 'Hybrid'], [true, 'Hybrid'], [true, 'Remote'], [true, 'Hybrid']]);
    expect(mapped.map((posting) => posting.workplaceRaw)).toEqual(['OnSite', 'Remote', 'Hybrid', 'Hybrid', 'Remote', 'Hybrid']);
  });

  test('the title is verbatim (the leading space stays in titleRaw) and titleClean trims it', () => {
    const [, , , padded] = board('real-board.json').map((posting) => toRawPosting(posting, OBSERVED));
    expect(padded.titleRaw).toBe(' Software Engineer, Security, Cloud');
    expect(padded.titleClean).toBe('Software Engineer, Security, Cloud');
  });

  test('the salary summary is the scrapeable one, never the tier summary (it carries equity words)', () => {
    const raws = JSON.parse(fixture('real-board.json')).jobs as { compensation: { compensationTierSummary: string; scrapeableCompensationSalarySummary: string | null } }[];
    const mapped = board('real-board.json').map((posting) => toRawPosting(posting, OBSERVED));
    expect(raws.filter((raw) => raw.compensation.compensationTierSummary.includes('Equity'))).toHaveLength(5);
    for (const [index, posting] of mapped.entries()) {
      expect(posting.salaryRaw).toBe(raws[index].compensation.scrapeableCompensationSalarySummary);
      expect(posting.salaryRaw ?? '').not.toContain('Equity');
    }
    // The real board has a job whose scrapeable summary is null (a per-month intern pay): salaryRaw stays null, the salary is still read from the components.
    expect(mapped[2]).toMatchObject({ salaryRaw: null, salary: { period: 'month' } });
  });

  test('every real job survives normalisation: a description hash, team, no revision, the structured salary kept only for one-tier pay', () => {
    for (const real of board('real-board.json')) {
      const normalized = normalizePosting(toRawPosting(real, OBSERVED));
      expect(normalized.descHash).toMatch(/^[0-9a-f]{64}$/);
      expect(normalized.descExcerpt?.length ?? 0).toBeLessThanOrEqual(DESC_EXCERPT_MAX);
      expect(normalized.teamRaw).toBe(real.team);
      expect(normalized.departmentRaw).toBe(real.department);
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.listed).toBe(true);
      expect(normalized.inputHash).toMatch(/^[0-9a-f]{64}$/);
      // D8b-6: the two multi-tier postings (indexes 1 and 4) carry no structured salary; the other four do.
      expect(normalized.salary === null).toBe(real.compensation?.tiers?.length !== 1);
    }
  });

  test('the multi-place job normalises to "a | b | c" and a single place stays a single text', () => {
    const mapped = board('real-board.json').map((posting) => toRawPosting(posting, OBSERVED)).map(normalizePosting);
    expect(mapped[1].locationRaw).toBe('New York, NY (HQ) | San Francisco, CA | Remote (US)');
    expect(mapped[0].locationRaw).toBe('London, UK');
  });
});

describe('the content cases (synthetic, the real shape)', () => {
  const all = board('synthetic-content-cases.json');
  const mapped = all.map((posting) => toRawPosting(posting, OBSERVED));

  test('HTML-only description: the HTML twin through htmlToText', () => {
    expect(mapped[0].descriptionText).toBe('About\nPlain & simple.\n- One\n- Two');
  });

  test('an explicit empty description is "" (a confirmed empty one: the parser refuses an OMITTED one), and it validates', () => {
    expect(mapped[1].descriptionText).toBe('');
    expect(normalizePosting(mapped[1])).toMatchObject({ descExcerpt: null, descHash: null });
    expect(rawPostingSchema.safeParse(mapped[1]).success).toBe(true);
  });

  test('an empty plain text with a null HTML is "" too (confirmed empty, D8b-1)', () => {
    expect(mapped[10].descriptionText).toBe('');
  });

  test('a NUL-only plain text falls back to the HTML twin (D8b-1)', () => {
    expect(all[12].descriptionPlain).toBe('\u0000');
    expect(mapped[12].descriptionText).toBe('From the HTML.');
  });

  test('a leading-space title: raw verbatim, clean trimmed', () => {
    expect(mapped[2].titleRaw).toBe(' Software Engineer, Security, Cloud');
    expect(mapped[2].titleClean).toBe('Software Engineer, Security, Cloud');
  });

  test('isListed false is passed through as listed false, and the posting still validates', () => {
    expect(mapped[3].listed).toBe(false);
    expect(mapped.filter((posting) => !posting.listed)).toHaveLength(1);
    expect(rawPostingSchema.safeParse(mapped[3]).success).toBe(true);
    expect(normalizePosting(mapped[3]).listed).toBe(false);
  });

  test('workplace: Remote with isRemote false is Remote; Hybrid with isRemote true is Hybrid', () => {
    expect(mapped[4].workplaceRaw).toBe('Remote');
    expect(mapped[5].workplaceRaw).toBe('Hybrid');
  });

  test('two secondary places, one repeating the primary, one blank: primary first, de-duplicated, blanks dropped', () => {
    expect(mapped[6].locationRaw).toBe('Berlin, Germany');
    expect(mapped[6].locationsRaw).toEqual(['Berlin, Germany', 'Lisbon, Portugal']);
    expect(normalizePosting(mapped[6]).locationRaw).toBe('Berlin, Germany | Lisbon, Portugal');
  });

  test('padded plain text is trimmed and wins over the HTML', () => {
    expect(mapped[7].descriptionText).toBe('Padded plain text.');
  });

  test('no primary location but one secondary: the list keeps it, nothing is lost', () => {
    expect(mapped[8].locationRaw).toBeNull();
    expect(mapped[8].locationsRaw).toEqual(['Madrid, Spain']);
    expect(normalizePosting(mapped[8]).locationRaw).toBe('Madrid, Spain');
  });

  test('every optional text absent or null: nulls, no guess', () => {
    expect(mapped[9]).toMatchObject({ departmentRaw: null, teamRaw: null, employmentTypeRaw: null, workplaceRaw: null, locationRaw: null, locationsRaw: [], salaryRaw: null, salary: null });
  });

  test('a secondary entry with no location text is not a place', () => {
    expect(mapped[11].locationsRaw).toEqual([]);
    expect(mapped[11].locationRaw).toBe('London, UK');
  });

  test('all 13 content cases validate against the core schema', () => {
    for (const posting of mapped) expect(rawPostingSchema.safeParse(posting).success).toBe(true);
  });
});

describe('locationsOf: the primary first, then every usable secondary, de-duplicated', () => {
  const CASES: ReadonlyArray<readonly [string, string | null, readonly string[], string[]]> = [
    ['no secondary entries', 'Berlin', [], []],
    ['only blank secondary entries', 'Berlin', ['', '  '], []],
    ['one secondary', 'Berlin', ['Paris'], ['Berlin', 'Paris']],
    ['a secondary that repeats the primary (one distinct place, kept as a one-entry list)', 'Berlin', ['Berlin'], ['Berlin']],
    ['two secondaries and a repeat of the primary, first occurrence wins', 'Berlin', ['Paris', 'Berlin', 'Rome', 'Paris'], ['Berlin', 'Paris', 'Rome']],
    ['no primary', null, ['Paris', 'Rome'], ['Paris', 'Rome']],
    ['a blank primary', '  ', ['Paris'], ['Paris']],
    ['case differs: two places', 'berlin', ['Berlin'], ['berlin', 'Berlin']],
    ['a blank among usable entries is dropped', 'Berlin', ['', 'Paris'], ['Berlin', 'Paris']],
  ];
  test.each(CASES)('%s', (_name, primary, secondary, expected) => {
    expect(locationsOf(primary, secondary)).toEqual(expected);
  });
});

describe('descriptionText', () => {
  const base = { descriptionPlain: null, descriptionHtml: null } as const;

  const CASES: ReadonlyArray<readonly [string, Parameters<typeof descriptionText>[0], string]> = [
    ['nothing at all is an empty text', base, ''],
    ['the plain description is used as it is, trimmed', { ...base, descriptionPlain: '  Hello\n' }, 'Hello'],
    ['the HTML is used when the plain text is absent', { ...base, descriptionHtml: '<p>Hello &amp; bye</p>' }, 'Hello & bye'],
    ['the plain text wins over the HTML when both are there', { descriptionPlain: 'plain', descriptionHtml: '<p>html</p>' }, 'plain'],
    ['a blank plain text falls back to the HTML (the same description in the other form)', { descriptionPlain: '  \n', descriptionHtml: '<p>html</p>' }, 'html'],
    ['blank plain and no HTML is empty', { ...base, descriptionPlain: ' ' }, ''],
    ['an empty plain text and an empty HTML is empty (a confirmed empty description)', { descriptionPlain: '', descriptionHtml: '' }, ''],
    ['a NUL-only plain text is blank after sanitizing: the HTML is used (D8b-1)', { descriptionPlain: '\u0000', descriptionHtml: '<p>html</p>' }, 'html'],
    ['NULs and white space only: the HTML is used', { descriptionPlain: ' \u0000 \n\u0000', descriptionHtml: '<p>html</p>' }, 'html'],
    ['a NUL-only plain text with no HTML is empty', { ...base, descriptionPlain: '\u0000\u0000' }, ''],
    ['a NUL-only HTML text is empty', { ...base, descriptionHtml: '<p>\u0000</p>' }, ''],
    ['a surrogate-only plain text is blank after repair: the HTML is used', { descriptionPlain: '\ud800', descriptionHtml: '<p>html</p>' }, 'html'],
    ['U+FFFD-only plain text is blank after sanitizing: the HTML is used', { descriptionPlain: '\ufffd\ufffd', descriptionHtml: '<p>html</p>' }, 'html'],
    ['a lone surrogate among real words is repaired and the plain text stays', { descriptionPlain: 'Real \ud800 words', descriptionHtml: '<p>html</p>' }, 'Real \ufffd words'],
    ['a surrogate-only plain text with no HTML is empty', { ...base, descriptionPlain: '\ud800' }, ''],
    ['an escaped tag in the HTML is text, not a tag', { ...base, descriptionHtml: '<p>a &lt;b&gt; c</p>' }, 'a <b> c'],
    ['the HTML is trimmed', { ...base, descriptionHtml: '  <p> x </p>  ' }, 'x'],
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

  test('a 300 KB HTML-only description is cut too', () => {
    const text = descriptionText({ ...base, descriptionHtml: `<p>${'y'.repeat(300_000)}</p>` });
    expect([...text].length).toBe(MAX_DESCRIPTION_CHARS);
  });

  test('a NUL or a lone surrogate in the feed text is repaired, not a reason to fail the board', () => {
    const text = descriptionText({ ...base, descriptionPlain: 'a\u0000b\ud800c' });
    expect(text).toBe('ab�c');
    expect(rawPostingSchema.shape.descriptionText.safeParse(text).success).toBe(true);
  });

  test('a hostile body of markup is bounded: 1 MB of "<li>" is linear and cut', () => {
    const text = descriptionText({ ...base, descriptionHtml: '<li>'.repeat(250_000) });
    expect(text.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
  });
});

describe('salary (decisions 6 and D8b-6): one unambiguous Salary component in ONE pay tier with no variable-pay words, or nothing; salaryRaw is the feed text', () => {
  const all = board('synthetic-salary-cases.json');
  const mapped = all.map((posting) => toRawPosting(posting, OBSERVED));

  interface SalaryCase {
    readonly index: number;
    readonly name: string;
    readonly salaryRaw: string | null;
    readonly salary: RawPosting['salary'];
  }
  const CASES: readonly SalaryCase[] = [
    { index: 0, name: 'one Salary component (and an equity one, ignored) per year', salaryRaw: '$100K - $150K', salary: { min: 100_000, max: 150_000, currency: 'USD', period: 'year' } },
    { index: 1, name: '1 MONTH is month', salaryRaw: '$8K - $9K', salary: { min: 8_000, max: 9_000, currency: 'USD', period: 'month' } },
    { index: 2, name: '1 WEEK is week', salaryRaw: '$900 - $1K', salary: { min: 900, max: 1_000, currency: 'USD', period: 'week' } },
    { index: 3, name: '1 DAY is day', salaryRaw: '$300 - $350', salary: { min: 300, max: 350, currency: 'USD', period: 'day' } },
    { index: 4, name: '1 HOUR is hour', salaryRaw: '$50 - $60', salary: { min: 50, max: 60, currency: 'USD', period: 'hour' } },
    { index: 5, name: 'two Salary components: no structured salary, the text stays', salaryRaw: '$100K - $150K', salary: null },
    { index: 6, name: 'a non-USD currency is kept as written', salaryRaw: '€70K - €90K', salary: { min: 70_000, max: 90_000, currency: 'EUR', period: 'year' } },
    { index: 7, name: 'a null min with a max is kept (one side unknown)', salaryRaw: 'Up to $150K', salary: { min: null, max: 150_000, currency: 'USD', period: 'year' } },
    { index: 8, name: 'a null max with a min is kept', salaryRaw: '$100K+', salary: { min: 100_000, max: null, currency: 'USD', period: 'year' } },
    { index: 9, name: 'an unknown interval (2 WEEK) is no salary', salaryRaw: '$1 - $2', salary: null },
    { index: 10, name: 'compensation null', salaryRaw: null, salary: null },
    { index: 11, name: 'compensation absent', salaryRaw: null, salary: null },
    { index: 12, name: 'both values null is no salary (and a null summary is no text)', salaryRaw: null, salary: null },
    { index: 13, name: 'min above max is a feed fault: no salary, no failure', salaryRaw: '$150K - $100K', salary: null },
    { index: 14, name: 'a null currency is no salary', salaryRaw: '$100K', salary: null },
    { index: 15, name: 'a lower-case currency is no salary', salaryRaw: '$100K', salary: null },
    { index: 16, name: 'an equity-only compensation has no salary', salaryRaw: '$100K', salary: null },
    { index: 17, name: 'a blank summary is null text, the salary still stands', salaryRaw: null, salary: { min: 100_000, max: 150_000, currency: 'USD', period: 'year' } },
    { index: 18, name: 'the real intern shape: per month, equal min and max', salaryRaw: '$12.5K per month', salary: { min: 12_500, max: 12_500, currency: 'USD', period: 'month' } },
    { index: 19, name: 'a component of another type (Bonus) is not a salary', salaryRaw: '$100K - $150K', salary: null },
    // D8b-6
    { index: 20, name: 'no tier at all (an empty compensationTiers): no salary, the text stays', salaryRaw: '$100K - $150K', salary: null },
    { index: 21, name: 'two tiers (two places): no salary, the text stays', salaryRaw: '$100K - $150K', salary: null },
    { index: 22, name: 'compensationTiers absent (unverified shape): no salary', salaryRaw: '$100K - $150K', salary: null },
    { index: 23, name: 'OTE in the tier summary: no salary', salaryRaw: '$100K - $150K', salary: null },
    { index: 24, name: 'OTE in the tier title: no salary', salaryRaw: '$100K - $150K', salary: null },
    { index: 25, name: 'on-target earnings in the summary of the tier\'s Salary component: no salary', salaryRaw: '$100K - $150K', salary: null },
    { index: 26, name: 'commission in the summary of the Salary component: no salary', salaryRaw: '$100K - $150K', salary: null },
    { index: 27, name: 'one tier with a null title and summary and a clean component summary: kept', salaryRaw: '$100K - $150K', salary: { min: 100_000, max: 150_000, currency: 'USD', period: 'year' } },
  ];

  test.each(CASES)('$name', ({ index, salaryRaw, salary }) => {
    expect(mapped[index]).toMatchObject({ salaryRaw, salary });
    expect(rawPostingSchema.safeParse(mapped[index]).success).toBe(true);
  });

  test('the table is the whole interval vocabulary: five intervals', () => {
    // one table of the words that mark variable pay (D8b-6)
    expect(VARIABLE_PAY_WORDS).toEqual(['OTE', 'on-target', 'on target', 'commission', 'variable']);
    expect(INTERVAL_PERIODS).toEqual({ '1 YEAR': 'year', '1 MONTH': 'month', '1 WEEK': 'week', '1 DAY': 'day', '1 HOUR': 'hour' });
    expect(CASES).toHaveLength(all.length);
  });

  /** A compensation with one clean tier and the given Salary component (the shape the rule accepts). */
  const compensationWith = (component: Partial<AshbyComponent>, tiers: AshbyCompensation['tiers'] = [{ title: 'London', tierSummary: 'Target Base Salary', salarySummaries: [] }]): AshbyCompensation => ({
    salarySummary: null,
    summaryComponents: [{ compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 1, maxValue: 2, summary: null, ...component }],
    tiers,
  });

  test('an interval that is a property of Object.prototype is no salary', () => {
    for (const interval of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(salaryOf(compensationWith({ interval }))).toBeNull();
    }
  });

  test('negative values are no salary (the core would fail the whole board on them)', () => {
    expect(salaryOf(compensationWith({ minValue: -1, maxValue: 2 }))).toBeNull();
    expect(salaryOf(compensationWith({ minValue: 1, maxValue: -2 }))).toBeNull();
  });

  test('a zero salary is kept as the feed wrote it (a "0" is a number)', () => {
    expect(salaryOf(compensationWith({ minValue: 0, maxValue: 0 }))).toEqual({ min: 0, max: 0, currency: 'USD', period: 'year' });
  });

  test('the per-tier pay is not summarised: a single clean tier lets the Salary component through, and the tiers\' own amounts are never read', () => {
    const [first] = board('real-board.json');
    const noTier = { ...first, compensation: { salarySummary: '£92K - £126K', summaryComponents: (first.compensation as AshbyCompensation).summaryComponents, tiers: [] } };
    expect(toRawPosting(noTier, OBSERVED).salary).toBeNull();
    expect(toRawPosting(noTier, OBSERVED).salaryRaw).toBe('£92K - £126K');
    const noComponents = { ...first, compensation: { salarySummary: '£92K - £126K', summaryComponents: [], tiers: (first.compensation as AshbyCompensation).tiers } };
    expect(toRawPosting(noComponents, OBSERVED).salary).toBeNull();
  });

  // D8b-6: the words that mark variable pay, in one of the three places the rule reads (the tier's summary, its title, a Salary component's summary).
  const VARIABLE: ReadonlyArray<readonly [string, string, boolean]> = [
    ['OTE', 'OTE $260K', true],
    ['ote in lower case', 'ote $260k', true],
    ['OTE after punctuation', '($260K, OTE)', true],
    ['OTEs (a plural)', 'OTEs', true],
    ['on-target', 'On-Target earnings $200K', true],
    ['on target', 'on target earnings', true],
    ['commission', 'plus Commission', true],
    ['commissions', 'commissions apply', true],
    ['variable', 'Variable pay included', true],
    ['a word that merely contains ote', 'Remote (US) Quote Note Devotee Protein', false],
    ['target alone is base pay', 'Target Base Salary £92K – £126K', false],
    ['a word that contains variable but is another word', 'invariable', false],
    ['a clean text', 'Nationwide $151K – $207K', false],
  ];
  const clean = { title: 'London', tierSummary: 'Target Base Salary $1 – $2', salarySummaries: [] as string[] };
  const placed: ReadonlyArray<readonly [string, (text: string) => AshbyCompensation]> = [
    ['the tier summary', (text) => compensationWith({}, [{ ...clean, tierSummary: text }])],
    ['the tier title', (text) => compensationWith({}, [{ ...clean, title: text }])],
    ['a Salary component summary of the tier', (text) => compensationWith({}, [{ ...clean, salarySummaries: [text] }])],
    ['the top-level Salary component summary', (text) => compensationWith({ summary: text })],
  ];
  describe.each(placed)('variable-pay words in %s', (_where, build) => {
    test.each(VARIABLE)('%s', (_name, text, variable) => {
      expect(salaryOf(build(text)) === null).toBe(variable);
    });
  });

  test('the tier count: none, absent or several is no salary, exactly one is the only way in', () => {
    expect(salaryOf(compensationWith({}, null))).toBeNull();
    expect(salaryOf(compensationWith({}, []))).toBeNull();
    expect(salaryOf(compensationWith({}, [clean, clean]))).toBeNull();
    expect(salaryOf(compensationWith({}, [clean]))).toEqual({ min: 1, max: 2, currency: 'USD', period: 'year' });
  });

  test('equity words in a tier are not variable pay: "Offers Equity" and "Equity" leave the salary alone', () => {
    expect(salaryOf(compensationWith({}, [{ title: null, tierSummary: '£92K – £126K • Offers Equity', salarySummaries: ['Offers Equity'] }]))).not.toBeNull();
  });

  test('a salary changes the stored salary text only: salaryRaw is what the input hash sees, not the structured salary', () => {
    const [first] = board('real-board.json');
    const base = normalizePosting(toRawPosting(first, OBSERVED));
    const moreText = normalizePosting(toRawPosting({ ...first, compensation: { ...(first.compensation as NonNullable<typeof first.compensation>), salarySummary: '£95K - £126K' } }, OBSERVED));
    expect(moreText.inputHash).not.toBe(base.inputHash);
  });
});

describe('a posted date more than one day ahead of the observation is no date (backlog 255 e)', () => {
  const [first] = board('real-board.json');
  test.each([
    ['one day ahead is accepted', '2026-12-23T00:00:00.000Z', new Date('2026-12-23T00:00:00.000Z')],
    ['two days ahead is no date', '2026-12-24T00:00:00.000Z', null],
  ])('publishedAt %s', (_name, publishedAt, expected) => {
    const posting = toRawPosting({ ...first, publishedAt: new Date(publishedAt) }, OBSERVED);
    expect(posting.postedAt).toEqual(expected === null ? { value: null, precision: 'unknown' } : { value: expected, precision: 'exact' });
  });
});

describe('what the mapping does not invent', () => {
  test('no requisition id, no revision', () => {
    for (const real of board('real-board.json')) {
      expect(toRawPosting(real, OBSERVED)).toMatchObject({ requisitionId: null, revision: null });
    }
  });

  test('a blank location is null, a blank workplace and employment type are kept for normalisation to null', () => {
    const [first] = board('real-board.json');
    const posting = toRawPosting({ ...first, location: '   ', workplaceType: '', employmentType: ' ' }, OBSERVED);
    expect(posting.locationRaw).toBeNull();
    const normalized = normalizePosting(posting);
    expect(normalized.workplaceRaw).toBeNull();
    expect(normalized.employmentTypeRaw).toBeNull();
    expect(normalized.locationRaw).toBeNull();
  });

  test('publishedAt is the posted date, exact, never a change stamp', () => {
    const [first] = board('real-board.json');
    expect(toRawPosting(first, OBSERVED).postedAt).toEqual({ value: new Date('2026-12-19T06:47:34.720Z'), precision: 'exact' });
    expect(toRawPosting(first, OBSERVED).revision).toBeNull();
  });
});

describe('the 180 real titles (the captured board, titles and locations only)', () => {
  const rows = JSON.parse(fixture('real-titles.json')) as { title: string; location: string; secondary: string[] }[];

  test('180 titles with their places: cleanTitle never returns an empty title and every title is a fixed point', () => {
    expect(rows).toHaveLength(180);
    for (const row of rows) {
      const places = [row.location, ...row.secondary];
      const clean = cleanTitle(row.title, places);
      expect(clean.trim()).not.toBe('');
      expect(cleanTitle(clean, places)).toBe(clean);
    }
  });
});
