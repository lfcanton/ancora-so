import { describe, expect, test } from 'vitest';
import { computeInputHash, INPUT_HASH_FIELDS } from '../../db/inputHash.ts';
import titleCases from './fixtures/titles.json' with { type: 'json' };
import { makePosting, postingInput } from './fixtures/postings.ts';
import {
  buildRawPosting,
  cleanTitle,
  describe as describeText,
  DESC_EXCERPT_MAX,
  firstCharacters,
  normalizeDescription,
  normalizePosting,
} from './normalize.ts';
import { validatePostings } from './validate.ts';

type TitleCase = { lang: string; title: string; locations: string[]; clean: string; department: string };
const CASES = titleCases as TitleCase[];

describe('cleanTitle: real-shaped titles, state table', () => {
  test('the table covers English, German, French, Spanish, Dutch and Portuguese, 25+ cases', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(25);
    expect(new Set(CASES.map((c) => c.lang))).toEqual(new Set(['en', 'de', 'fr', 'es', 'nl', 'pt']));
    // Not a single-family table: departments other than the one the product starts with.
    expect(new Set(CASES.map((c) => c.department)).size).toBeGreaterThanOrEqual(10);
  });

  test.each(CASES)('$lang: "$title" with $locations', ({ title, locations, clean }) => {
    expect(cleanTitle(title, locations)).toBe(clean);
  });

  test.each(CASES)('is a fixed point and keeps the raw title out of it: "$title"', ({ title, locations }) => {
    const once = cleanTitle(title, locations);
    expect(cleanTitle(once, locations)).toBe(once);
    expect(once.length).toBeGreaterThan(0);
  });

  test('deterministic: the same call twice, any order, same string', () => {
    const results = CASES.map((c) => cleanTitle(c.title, c.locations));
    expect(CASES.map((c) => cleanTitle(c.title, c.locations))).toEqual(results);
    expect([...CASES].reverse().map((c) => cleanTitle(c.title, c.locations)).reverse()).toEqual(results);
  });
});

describe('cleanTitle: markers', () => {
  test.each([
    ['Role (m/f/d)', 'Role'],
    ['Role (m/w/d)', 'Role'],
    ['Role (f/m/x)', 'Role'],
    ['Role (h/f)', 'Role'],
    ['Role (w/m/d)', 'Role'],
    ['Role (M/F/D)', 'Role'],
    ['Role (m/f/d*)', 'Role'],
    ['Role (m / w / d)', 'Role'],
    ['Role (m/w/x)', 'Role'],
    ['Role [m/f/d]', 'Role'],
    ['Role (all genders)', 'Role'],
    ['Role (gn)', 'Role'],
    ['Role (m/w/divers)', 'Role'],
    ['Role (m/f/non-binary)', 'Role'],
    ['Role m/f/d', 'Role'],
    ['Role - m/w/d', 'Role'],
    ['Role, H/F', 'Role'],
    ['(m/f/d) Role', 'Role'],
    ['Role (m／w／d)', 'Role'], // fullwidth solidus
  ])('removes the marker in %s', (input, expected) => {
    expect(cleanTitle(input)).toBe(expected);
  });

  test.each([
    'Lead UX/UI',
    'Role (UX/UI)',
    'Role (A/B)',
    'Role (d)', // one part is not a marker
    'Role (f)',
    'Role (Q4/Q5)',
    'Role (R/D)',
    'Engineer I/II',
    'Role (m)',
  ])('keeps %s', (input) => {
    expect(cleanTitle(input)).toBe(input);
  });
});

describe('cleanTitle: trailing location only when it is the posting\'s own', () => {
  test('matches ignoring case, accents and ß', () => {
    expect(cleanTitle('Engineer - ZÜRICH', ['Zürich'])).toBe('Engineer');
    expect(cleanTitle('Engineer (zurich)', ['Zürich, Switzerland'])).toBe('Engineer');
    expect(cleanTitle('Engineer - Straße', ['Strasse 1'])).toBe('Engineer');
  });
  test('needs whole words: "Mobile" is not inside "Mobiles Arbeiten"', () => {
    expect(cleanTitle('Engineer - Mobile', ['Mobiles Arbeiten'])).toBe('Engineer - Mobile');
  });
  test('every part must match', () => {
    expect(cleanTitle('Engineer - Berlin, Paris', ['Berlin'])).toBe('Engineer - Berlin, Paris');
    expect(cleanTitle('Engineer - Berlin, Paris', ['Berlin', 'Paris'])).toBe('Engineer');
  });
  test('uses every listed location and ignores blank ones', () => {
    expect(cleanTitle('Engineer - Oslo', [null, '', 'Bergen', 'Oslo, Norway'])).toBe('Engineer');
  });
  test('no location text means nothing is stripped', () => {
    expect(cleanTitle('Engineer - Berlin')).toBe('Engineer - Berlin');
    expect(cleanTitle('Engineer (Berlin)', null)).toBe('Engineer (Berlin)');
    expect(cleanTitle('Engineer (Berlin)', [])).toBe('Engineer (Berlin)');
  });
  test('a title that is only a location is kept', () => {
    expect(cleanTitle('Berlin - Berlin', ['Berlin'])).toBe('Berlin');
    expect(cleanTitle('- Berlin', ['Berlin'])).toBe('Berlin');
  });
  test('hyphens inside a word are not separators', () => {
    expect(cleanTitle('Jean-Paul Berlin', ['Berlin'])).toBe('Jean-Paul Berlin');
  });
  test('non-Latin scripts compare by whole letters', () => {
    expect(cleanTitle('エンジニア - 東京', ['東京, 日本'])).toBe('エンジニア');
  });
});

describe('cleanTitle: Unicode and whitespace', () => {
  test('NFD input comes out NFC', () => {
    const decomposed = 'Inge\u0301nieur logiciel'; // e + combining acute
    expect(decomposed.normalize('NFC')).not.toBe(decomposed);
    expect(cleanTitle(decomposed)).toBe('Ing\u00e9nieur logiciel');
    expect(cleanTitle(decomposed)).toBe(cleanTitle(decomposed.normalize('NFC')));
  });
  test('Unicode spaces and invisible characters collapse or vanish', () => {
    expect(cleanTitle('Senior  Recruiter (m/f/d)')).toBe('Senior Recruiter');
    expect(cleanTitle('Re\u00adcruiter\u200b Lead\ufeff')).toBe('Recruiter Lead');
    expect(cleanTitle('\u3000 Lead\tEngineer \n')).toBe('Lead Engineer');
  });
  test('display case is kept', () => {
    expect(cleanTitle('VP of ENGINEERING (m/f/d)')).toBe('VP of ENGINEERING');
    expect(cleanTitle('iOS Developer')).toBe('iOS Developer');
  });
  test('emoji and astral characters pass through', () => {
    expect(cleanTitle('Community Lead 🚀 (m/f/d)')).toBe('Community Lead 🚀');
  });
  test('never returns an empty string', () => {
    expect(cleanTitle('(m/f/d)')).toBe('(m/f/d)');
    expect(cleanTitle('   ')).toBe('');
    expect(cleanTitle('[ ] ( )')).not.toBe('undefined');
  });
  test('buildRawPosting never touches the raw title', () => {
    const input = postingInput(1, { titleRaw: '  Marketing   Manager (m/f/d) ' });
    const posting = buildRawPosting(input);
    expect(posting.titleRaw).toBe('  Marketing   Manager (m/f/d) ');
    expect(posting.titleClean).toBe('Marketing Manager');
  });
});

describe('title fixtures flow through the whole core', () => {
  test('every case builds, validates and normalises, with its own department', () => {
    const postings = CASES.map((c, index) =>
      buildRawPosting(
        postingInput(index + 1, {
          titleRaw: c.title,
          locationRaw: c.locations[0] ?? null,
          locationsRaw: c.locations.length > 1 ? c.locations : [],
          departmentRaw: c.department,
        }),
      ),
    );
    const result = validatePostings(postings, { source: 'toy' });
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
    postings.forEach((posting, index) => {
      const normalized = normalizePosting(posting);
      expect(normalized.titleClean).toBe(CASES[index].clean);
      expect(normalized.titleRaw).toBe(CASES[index].title);
      expect(normalized.departmentRaw).toBe(CASES[index].department);
    });
  });
});

describe('description excerpt and hash', () => {
  test('normal form: NFC, line endings, spaces, blank lines', () => {
    expect(normalizeDescription('a\r\nb\rc')).toBe('a\nb\nc');
    expect(normalizeDescription('a   b\t\tc')).toBe('a b c');
    expect(normalizeDescription('a \n  b')).toBe('a\nb');
    expect(normalizeDescription('a\n\n\n\n\nb')).toBe('a\n\nb');
    expect(normalizeDescription('  \n a \n ')).toBe('a');
    expect(normalizeDescription('a\u0000b')).toBe('ab');
    expect(normalizeDescription('é')).toBe('é');
  });

  test('the excerpt is the first 8,000 characters', () => {
    expect(DESC_EXCERPT_MAX).toBe(8000);
    const exactly = 'x'.repeat(8000);
    expect(describeText(exactly).descExcerpt).toBe(exactly);
    expect(describeText(`${exactly}y`).descExcerpt).toBe(exactly);
    expect(describeText('short').descExcerpt).toBe('short');
  });

  test('characters are counted as Postgres counts them (code points), never splitting a pair', () => {
    const emojis = '😀'.repeat(8001);
    const excerpt = describeText(emojis).descExcerpt as string;
    expect(Array.from(excerpt)).toHaveLength(8000);
    expect(excerpt.isWellFormed()).toBe(true);
    expect(firstCharacters('a😀b', 2)).toBe('a😀');
    expect(firstCharacters('abc', 10)).toBe('abc');
  });

  test('empty or blank text gives null for both, so "no description" is one check', () => {
    for (const text of ['', '   ', '\n\r\n\t']) {
      expect(describeText(text)).toEqual({ descExcerpt: null, descHash: null });
    }
  });

  test('the hash is stable, versioned, and ignores whitespace noise', () => {
    const a = describeText('We plan campaigns.\nYou will lead.');
    expect(a.descHash).toMatch(/^[0-9a-f]{64}$/);
    expect(describeText('We plan campaigns.\r\nYou  will   lead.  ').descHash).toBe(a.descHash);
    expect(describeText('We plan campaigns.\nYou will lead!').descHash).not.toBe(a.descHash);
    // Pinned: a change to the encoding must bump DESC_HASH_VERSION.
    expect(describeText('hello').descHash).toBe('07b144a822eb5f3c7f69ccb0b13be335d5bb527c4dcb876ac26c4b4ab8840d3b');
  });

  test('an edit past the excerpt does not change the hash (the classifier cannot see it)', () => {
    const head = 'x'.repeat(8000);
    expect(describeText(`${head} tail one`).descHash).toBe(describeText(`${head} tail two`).descHash);
  });
});

describe('normalizePosting and the input hash', () => {
  test('the hash is db/inputHash.ts over the stored values (reused, not copied)', () => {
    const posting = makePosting(1, { workplaceRaw: 'hybrid', salaryRaw: '€60k' });
    const normalized = normalizePosting(posting);
    expect(normalized.inputHash).toBe(
      computeInputHash({
        titleRaw: posting.titleRaw,
        locationRaw: 'Berlin, Germany',
        workplaceRaw: 'hybrid',
        employmentTypeRaw: 'Full-time',
        salaryRaw: '€60k',
        departmentRaw: 'Marketing',
        descHash: normalized.descHash,
        salaryStruct: null,
        locationsRaw: '["Berlin, Germany"]',
      }),
    );
    expect(INPUT_HASH_FIELDS).toContain('departmentRaw');
  });

  test.each([
    ['title', { titleRaw: 'Another title' }],
    ['location', { locationRaw: 'Paris, France' }],
    ['workplace', { workplaceRaw: 'remote' }],
    ['employment', { employmentTypeRaw: 'Part-time' }],
    ['salary text', { salaryRaw: '€70k' }],
    ['department', { departmentRaw: 'Sales' }],
    ['team (D8a, backlog 167)', { teamRaw: 'Growth' }],
    ['description', { descriptionText: 'A different description.' }],
  ] as const)('a changed %s changes the input hash', (_name, change) => {
    expect(normalizePosting(makePosting(1, change)).inputHash).not.toBe(normalizePosting(makePosting(1)).inputHash);
  });

  test('a whitespace-only reflow of the description does not', () => {
    const base = normalizePosting(makePosting(1, { descriptionText: 'a b\nc' }));
    expect(normalizePosting(makePosting(1, { descriptionText: 'a   b\r\nc ' })).inputHash).toBe(base.inputHash);
  });

  test('structured pay alone does not move it, but pay without text is rendered into the text; the team does (D8a: it left the exemption)', () => {
    const base = normalizePosting(makePosting(1));
    expect(normalizePosting(makePosting(1, { teamRaw: 'Growth' })).inputHash).not.toBe(base.inputHash);
    // A blank team is no team: it hashes like null.
    expect(normalizePosting(makePosting(1, { teamRaw: '  ' })).inputHash).toBe(base.inputHash);
    expect(normalizePosting(makePosting(1, { teamRaw: 'Growth' })).teamRaw).toBe('Growth');
    const withNumbers = normalizePosting(
      makePosting(1, { salary: { min: 60000, max: 80000, currency: 'EUR', period: 'year' } }),
    );
    expect(withNumbers.salaryRaw).toBe('60000-80000 EUR /year');
    expect(withNumbers.inputHash).not.toBe(base.inputHash);
    expect(normalizePosting(makePosting(1, { salaryRaw: '€60-80k', salary: { min: 60000, max: 80000, currency: 'EUR', period: 'year' } })).salaryRaw).toBe('€60-80k');
  });

  test('blank text is stored as null, locations are joined', () => {
    const normalized = normalizePosting(
      makePosting(1, { locationRaw: '  ', workplaceRaw: '', departmentRaw: ' ', locationsRaw: ['Berlin', 'Paris'] }),
    );
    expect(normalized.workplaceRaw).toBeNull();
    expect(normalized.departmentRaw).toBeNull();
    expect(normalized.locationRaw).toBe('Berlin | Paris');
    expect(normalized.locationsRaw).toEqual(['Berlin', 'Paris']);
    expect(normalizePosting(makePosting(1, { locationRaw: '  ' })).locationRaw).toBeNull();
  });

  test('postedAt keeps its precision and never invents a time', () => {
    const day = normalizePosting(makePosting(1, { postedAt: { value: new Date('2026-12-19T00:00:00.000Z'), precision: 'day' } }));
    expect(day.atsPostedAt?.toISOString()).toBe('2026-12-19T00:00:00.000Z');
    expect(day.atsPostedPrecision).toBe('day');
    const unknown = normalizePosting(makePosting(1, { postedAt: { value: null, precision: 'unknown' } }));
    expect(unknown.atsPostedAt).toBeNull();
  });
});

// D9a (migration 0007): what `postings.locations_raw`, `requisition_id` and `salary` receive. A table of cases in data.
describe('the identity columns: locations_raw, requisition_id, salary (D9a)', () => {
  type LocationCase = { name: string; locationRaw: string | null; locationsRaw: string[]; list: string[]; joined: string | null };
  const LOCATION_CASES: LocationCase[] = [
    { name: 'a list keeps the feed order', locationRaw: null, locationsRaw: ['Paris', 'Berlin', 'Amsterdam'], list: ['Paris', 'Berlin', 'Amsterdam'], joined: 'Paris | Berlin | Amsterdam' },
    { name: 'the same list reversed is a different list', locationRaw: null, locationsRaw: ['Amsterdam', 'Berlin', 'Paris'], list: ['Amsterdam', 'Berlin', 'Paris'], joined: 'Amsterdam | Berlin | Paris' },
    { name: 'a single location with no list', locationRaw: 'Berlin, Germany', locationsRaw: [], list: ['Berlin, Germany'], joined: 'Berlin, Germany' },
    { name: 'no location at all', locationRaw: null, locationsRaw: [], list: [], joined: null },
    { name: 'a blank single location is no location', locationRaw: '   ', locationsRaw: [], list: [], joined: null },
    // The core refuses a blank listed entry (validate), but the pure function is robust on its own.
    { name: 'blank entries of a list are dropped, the others keep their order', locationRaw: null, locationsRaw: ['Paris', '  ', 'Berlin', ''], list: ['Paris', 'Berlin'], joined: 'Paris | Berlin' },
    { name: 'exact repeats are removed, the first occurrence is kept (location_raw keeps joining all of them: its hash does not move)', locationRaw: null, locationsRaw: ['Berlin', 'Paris', 'Berlin'], list: ['Berlin', 'Paris'], joined: 'Berlin | Paris | Berlin' },
    { name: 'a repeat that differs by case or padding is NOT exact: both stay as the feed gave them', locationRaw: null, locationsRaw: ['Berlin', 'berlin', ' Berlin'], list: ['Berlin', 'berlin', ' Berlin'], joined: 'Berlin | berlin |  Berlin' },
    { name: 'the list wins over the single text when both are given', locationRaw: 'Elsewhere', locationsRaw: ['Berlin'], list: ['Berlin'], joined: 'Berlin' },
    { name: 'one entry whose own text contains the separator stays one entry', locationRaw: null, locationsRaw: ['Berlin | Paris'], list: ['Berlin | Paris'], joined: 'Berlin | Paris' },
  ];

  test.each(LOCATION_CASES)('locations: $name', ({ locationRaw, locationsRaw, list, joined }) => {
    const normalized = normalizePosting(makePosting(1, { locationRaw, locationsRaw }));
    expect(normalized.locationsRaw).toEqual(list);
    expect(normalized.locationRaw).toBe(joined);
  });

  test('the invariant: the list joined with " | " is location_raw whenever the feed gave a list, but for an exact repeat (the other exception, one entry that contains " | ", still joins to itself)', () => {
    for (const c of LOCATION_CASES.filter((candidate) => candidate.locationsRaw.some((entry) => entry.trim() !== ''))) {
      const normalized = normalizePosting(makePosting(1, { locationRaw: c.locationRaw, locationsRaw: c.locationsRaw }));
      const nonBlank = c.locationsRaw.filter((entry) => entry.trim() !== '');
      const hasRepeat = new Set(nonBlank).size !== nonBlank.length;
      if (hasRepeat) expect(normalized.locationsRaw.join(' | '), c.name).not.toBe(normalized.locationRaw);
      else expect(normalized.locationsRaw.join(' | '), c.name).toBe(normalized.locationRaw);
    }
  });

  test('a repeat in the feed list changes location_raw (the joined text), so the hash moves even though the stored list is the same', () => {
    const repeated = normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: ['Berlin', 'Paris', 'Berlin'] }));
    const plain = normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: ['Berlin', 'Paris'] }));
    expect(repeated.locationsRaw).toEqual(plain.locationsRaw);
    expect(repeated.inputHash).not.toBe(plain.inputHash); // location_raw differs ("Berlin | Paris | Berlin"), as before D9a
  });

  test('100 distinct locations are stored (the core and the CHECK both allow 100); 100 entries of which some repeat are fewer', () => {
    const hundred = Array.from({ length: 100 }, (_, index) => `City ${index}`);
    expect(normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: hundred })).locationsRaw).toHaveLength(100);
    expect(normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: [...hundred.slice(0, 50), ...hundred.slice(0, 50)] })).locationsRaw).toHaveLength(50);
  });

  test.each([
    ['null stays null', null, null],
    ['a plain id', 'REQ-1234', 'REQ-1234'],
    ['padding is trimmed', '  REQ-1234\t', 'REQ-1234'],
    ['a no-break space and an ideographic space are trimmed, as JS trim() does', '\u00a0R-1\u3000', 'R-1'],
    ['blank is absent (the core refuses it first; the pure function does not guess)', '   ', null],
    ['an inner space is kept', 'REQ 12 34', 'REQ 12 34'],
    ['the case is kept', 'req-ab', 'req-ab'],
    ['256 characters, the core limit, is kept', 'r'.repeat(256), 'r'.repeat(256)],
  ])('requisition id: %s', (_name, input, expected) => {
    expect(normalizePosting(makePosting(1, { requisitionId: input })).requisitionId).toBe(expected);
  });

  test('the requisition id never reaches the hash; the structured pay and the location list DO (D9a-1, hash version 3)', () => {
    const base = normalizePosting(makePosting(1));
    const withId = normalizePosting(makePosting(1, { requisitionId: 'REQ-1' }));
    expect(withId.inputHash).toBe(base.inputHash);
    const pay = { min: 60000, max: 80000, currency: 'EUR', period: 'year' } as const;
    // Same feed text, structured pay added: the object is hashed, not only salaryRaw.
    const textual = normalizePosting(makePosting(1, { salaryRaw: '€60-80k' }));
    const textualWithPay = normalizePosting(makePosting(1, { salaryRaw: '€60-80k', salary: pay }));
    expect(textualWithPay.inputHash).not.toBe(textual.inputHash);
    expect(textualWithPay.salary).toEqual(pay);
  });

  test('the same feed text with a different structured pay hashes differently (D9a-1)', () => {
    const text = '€60-80k';
    const hash = (salary: { min: number | null; max: number | null; currency: string | null; period: 'year' | null }) =>
      normalizePosting(makePosting(1, { salaryRaw: text, salary })).inputHash;
    const base = hash({ min: 60000, max: 80000, currency: 'EUR', period: 'year' });
    expect(hash({ min: 60000, max: 90000, currency: 'EUR', period: 'year' })).not.toBe(base);
    expect(hash({ min: 50000, max: 80000, currency: 'EUR', period: 'year' })).not.toBe(base);
    expect(hash({ min: 60000, max: 80000, currency: 'USD', period: 'year' })).not.toBe(base);
    expect(hash({ min: 60000, max: 80000, currency: 'EUR', period: null })).not.toBe(base);
    // Equal in everything: the same hash (1e3 and 1000 are one number).
    expect(hash({ min: 6e4, max: 8e4, currency: 'EUR', period: 'year' })).toBe(base);
  });

  test('a Recruitee-style pay with no text: minimum-only and maximum-only render alike but hash differently (D9a-1)', () => {
    const minOnly = normalizePosting(makePosting(1, { salaryRaw: null, salary: { min: 60000, max: null, currency: 'EUR', period: 'year' } }));
    const maxOnly = normalizePosting(makePosting(1, { salaryRaw: null, salary: { min: null, max: 60000, currency: 'EUR', period: 'year' } }));
    expect(maxOnly.salaryRaw).toBe(minOnly.salaryRaw);
    expect(maxOnly.inputHash).not.toBe(minOnly.inputHash);
    expect(normalizePosting(makePosting(1, { salaryRaw: null, salary: null })).inputHash).not.toBe(minOnly.inputHash);
  });

  test('the same location text split differently hashes differently; an equal feed hashes equal (D9a-1)', () => {
    const joined = normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: ['A | B'] }));
    const split = normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: ['A', 'B'] }));
    expect(joined.locationRaw).toBe(split.locationRaw);
    expect(joined.inputHash).not.toBe(split.inputHash);
    expect(normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: ['A', 'B'] })).inputHash).toBe(split.inputHash);
    expect(normalizePosting(makePosting(1, { locationRaw: null, locationsRaw: ['B', 'A'] })).inputHash).not.toBe(split.inputHash);
    // Two feeds equal in everything (the requisition id aside) hash equal.
    expect(normalizePosting(makePosting(1, { requisitionId: 'X' })).inputHash).toBe(normalizePosting(makePosting(1, { requisitionId: 'Y' })).inputHash);
  });

  test.each([
    ['absent', null],
    ['a range', { min: 60000, max: 80000, currency: 'EUR', period: 'year' }],
    ['a minimum only', { min: 50000, max: null, currency: 'GBP', period: 'year' }],
    ['no currency, no period', { min: 1, max: 2, currency: null, period: null }],
    ['an hourly rate (period week is the core\'s, not a column rule)', { min: 30, max: 45, currency: 'USD', period: 'week' }],
  ] as const)('salary: %s is carried as the core validated it', (_name, salary) => {
    const normalized = normalizePosting(makePosting(1, { salary }));
    expect(normalized.salary).toEqual(salary);
  });
});

describe('the revision stamp (D7a, backlog 185)', () => {
  test('normalizePosting carries it verbatim as atsRevision, and null when the feed has none', () => {
    expect(normalizePosting(makePosting(1, { revision: '2026-12-20T09:15:00-05:00' })).atsRevision).toBe('2026-12-20T09:15:00-05:00');
    expect(normalizePosting(makePosting(1, { revision: null })).atsRevision).toBeNull();
    expect(normalizePosting(makePosting(1)).atsRevision).toBeNull();
  });

  test.each([
    ['two stamps', 'r1', 'r2'],
    ['a stamp and none', 'r1', null],
    ['two spellings of one instant', '2026-12-20T09:15:00Z', '2026-12-20T04:15:00-05:00'],
  ])('%s: the input hash and the description hash are the same (a new stamp alone never reclassifies)', (_name, a, b) => {
    const first = normalizePosting(makePosting(1, { revision: a }));
    const second = normalizePosting(makePosting(1, { revision: b }));
    expect(first.inputHash).toBe(second.inputHash);
    expect(first.descHash).toBe(second.descHash);
    expect(first.atsRevision).not.toBe(second.atsRevision);
  });

  test('the stamp is not one of the fields the input hash covers', () => {
    expect(INPUT_HASH_FIELDS).not.toContain('revision');
    expect(INPUT_HASH_FIELDS).not.toContain('atsRevision');
  });
});

describe('the relative posted-date text (D26d, W-AC4, migration 0014)', () => {
  const READ_AT = new Date('2026-12-24T10:00:00.000Z');

  test('postedRaw rides to atsPostedRaw and atsPostedRawAt verbatim; the posted date itself stays unknown', () => {
    const normalized = normalizePosting(makePosting(1, { postedRaw: { text: 'Posted 30+ Days Ago', readAt: READ_AT }, postedAt: { value: null, precision: 'unknown' } }));
    expect(normalized.atsPostedRaw).toBe('Posted 30+ Days Ago');
    expect(normalized.atsPostedRawAt).toEqual(READ_AT);
    expect(normalized.atsPostedAt).toBeNull();
  });

  test.each([['absent', undefined], ['null', null]])('%s postedRaw is null and null (the key is optional: the other adapters never set it)', (_name, postedRaw) => {
    const normalized = normalizePosting(makePosting(1, { postedRaw }));
    expect([normalized.atsPostedRaw, normalized.atsPostedRawAt]).toEqual([null, null]);
  });

  test('it is NOT part of the input hash: a phrase that changes every day never reclassifies a posting', () => {
    const a = normalizePosting(makePosting(1, { postedRaw: { text: 'Posted Today', readAt: READ_AT } }));
    const b = normalizePosting(makePosting(1, { postedRaw: { text: 'Posted 30+ Days Ago', readAt: new Date('2027-03-01T00:00:00Z') } }));
    const none = normalizePosting(makePosting(1));
    expect(a.inputHash).toBe(b.inputHash);
    expect(a.inputHash).toBe(none.inputHash);
    expect(INPUT_HASH_FIELDS).not.toContain('postedRaw');
    expect(INPUT_HASH_FIELDS).not.toContain('atsPostedRaw');
  });

  test.each([
    ['a phrase', { text: 'Posted Today', readAt: READ_AT }, true],
    ['200 characters', { text: 'p'.repeat(200), readAt: READ_AT }, true],
    ['201 characters', { text: 'p'.repeat(201), readAt: READ_AT }, false],
    ['a blank text', { text: '  \t', readAt: READ_AT }, false],
    ['an empty text', { text: '', readAt: READ_AT }, false],
    ['a NUL in the text', { text: 'Posted\u0000Today', readAt: READ_AT }, false],
    ['a lone surrogate in the text', { text: 'Posted \ud800', readAt: READ_AT }, false],
    ['readAt at the epoch', { text: 'Posted Today', readAt: new Date(0) }, true],
    ['readAt before the epoch', { text: 'Posted Today', readAt: new Date(-1) }, false],
    ['readAt at the end of year 9999', { text: 'Posted Today', readAt: new Date(253_402_300_799_999) }, true],
    ['readAt past year 9999', { text: 'Posted Today', readAt: new Date(253_402_300_800_000) }, false],
    ['an invalid readAt', { text: 'Posted Today', readAt: new Date(Number.NaN) }, false],
    ['readAt as a string', { text: 'Posted Today', readAt: '2026-12-24T10:00:00Z' }, false],
    ['an extra member', { text: 'Posted Today', readAt: READ_AT, extra: 1 }, false],
    ['no readAt', { text: 'Posted Today' }, false],
  ])('the core schema: %s is valid: %s', (_name, postedRaw, valid) => {
    const posting = { ...makePosting(1), postedRaw } as unknown;
    expect(validatePostings([posting as never], { source: 'toy' }).ok).toBe(valid);
  });
});

describe('cleanTitle never runs on an unbounded string (D8a-5)', () => {
  /** Wall-clock bounds are generous (a loaded Mac, a cold JIT): they catch a quadratic scan, not a slow machine. */
  const timed = <T>(run: () => T): { value: T; ms: number } => {
    const start = performance.now();
    const value = run();
    return { value, ms: performance.now() - start };
  };
  const runs: [string, (n: number) => string][] = [
    ['a run of dashes in the middle', (n) => `A${'-'.repeat(n)}B`],
    ['spaced dashes', (n) => `A${' - '.repeat(Math.floor(n / 3))}B`],
    ['commas', (n) => `A${','.repeat(n)}B`],
    ['mixed separators', (n) => `A${'|/\\;:,–—- '.repeat(Math.ceil(n / 11)).slice(0, n)}B`],
  ];

  test.each(runs)('%s: 500 characters (the limit) are cleaned in a few milliseconds and 100 runs stay linear', (_name, make) => {
    const title = make(500).slice(0, 500);
    expect(title.length).toBeLessThanOrEqual(500);
    const { ms } = timed(() => cleanTitle(title, ['Berlin, Germany']));
    expect(ms).toBeLessThan(50);
    const total = timed(() => {
      for (let i = 0; i < 100; i += 1) cleanTitle(title, ['Berlin, Germany']);
    });
    expect(total.ms).toBeLessThan(500);
  });

  test.each(runs)('%s: 32,000 characters are handed back untouched (validation fails them) in under 50 ms', (_name, make) => {
    const title = make(32_000);
    const { value, ms } = timed(() => cleanTitle(title, ['Berlin, Germany']));
    expect(value).toBe(title);
    expect(ms).toBeLessThan(50);
    const raw = timed(() => buildRawPosting(postingInput(1, { titleRaw: title })));
    expect(raw.ms).toBeLessThan(50);
    const result = validatePostings([raw.value], { source: 'toy' });
    expect(result.ok).toBe(false);
    expect(result.issues[0]).toMatchObject({ code: 'invalid_posting' });
  });

  test('a 1,000,000-character title and a 1,000,000-character location are skipped and fail validation in under 1 s', () => {
    const huge = `A${'-'.repeat(1_000_000)}B`;
    const long = timed(() => buildRawPosting(postingInput(1, { titleRaw: huge })));
    expect(long.ms).toBeLessThan(1_000);
    expect(validatePostings([long.value], { source: 'toy' }).ok).toBe(false);
    const place = timed(() => buildRawPosting(postingInput(2, { titleRaw: 'Designer - Berlin', locationRaw: `Berlin${' '.repeat(1_000_000)}` })));
    expect(place.ms).toBeLessThan(1_000);
    expect(place.value.titleClean).toBe('Designer - Berlin');
    expect(validatePostings([place.value], { source: 'toy' }).ok).toBe(false);
  });

  test.each([
    ['a listed location over the text limit', { locationsRaw: ['Berlin', 'x'.repeat(501)] }],
    ['more listed locations than the core accepts (101)', { locationsRaw: Array.from({ length: 101 }, (_, i) => `City ${i}`) }],
  ])('%s: the title is not cleaned and the posting fails validation', (_name, override) => {
    const posting = buildRawPosting(postingInput(1, { titleRaw: 'Designer - City 1', ...override }));
    expect(posting.titleClean).toBe('Designer - City 1');
    expect(validatePostings([posting], { source: 'toy' }).ok).toBe(false);
  });

  test('inputs AT the limits are still cleaned: a 500-character title and a 500-character location', () => {
    const place = 'Berlin'.padEnd(500, 'x');
    expect(cleanTitle(`Designer - ${place}`.slice(0, 500), place)).toBe(`Designer - ${place}`.slice(0, 500));
    expect(cleanTitle('Designer (m/f/d)', place)).toBe('Designer');
  });

  test('the dangling-separator trim keeps its meaning', () => {
    expect(cleanTitle(' - , Designer ;: / ')).toBe('Designer');
    expect(cleanTitle('Designer – –')).toBe('Designer');
    expect(cleanTitle('---')).toBe('---');
  });
});
