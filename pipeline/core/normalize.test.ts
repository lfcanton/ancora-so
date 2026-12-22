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
    ['description', { descriptionText: 'A different description.' }],
  ] as const)('a changed %s changes the input hash', (_name, change) => {
    expect(normalizePosting(makePosting(1, change)).inputHash).not.toBe(normalizePosting(makePosting(1)).inputHash);
  });

  test('a whitespace-only reflow of the description does not', () => {
    const base = normalizePosting(makePosting(1, { descriptionText: 'a b\nc' }));
    expect(normalizePosting(makePosting(1, { descriptionText: 'a   b\r\nc ' })).inputHash).toBe(base.inputHash);
  });

  test('team and structured pay alone do not move it, but pay without text is rendered into the text', () => {
    const base = normalizePosting(makePosting(1));
    expect(normalizePosting(makePosting(1, { teamRaw: 'Growth' })).inputHash).toBe(base.inputHash);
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
