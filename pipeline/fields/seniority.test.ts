/**
 * Seniority and track (row D10b, decision 2): the tables in data, the languages, the traps, the precedence and the normalisation.
 * (a) every row of every table has a positive and a negative case GENERATED from it, and a row without words fails; (b) 8 or more positive and 8 or more negative cases
 * per language; (c) the trap table; (d) normalisation; (e) the precedence table.
 */
import { describe, expect, test } from 'vitest';
import { classifySeniority, resolveLevels, trackOf } from './seniority.ts';
import { DISCIPLINE_PHRASES, DISCIPLINE_WORDS } from './disciplines.ts';
import { INTERNSHIP_ROWS } from './internshipData.ts';
import { INERT_ROWS, LEVEL_ROWS, MANAGEMENT_LEVELS, NON_PEOPLE_MANAGER_HEADS, NON_PEOPLE_MANAGER_PHRASES, PEOPLE_MANAGER_PHRASES, RANK_ROWS, ROLE_NOUNS, ROMAN_ROWS, SENIORITY_PRECEDENCE } from './seniorityData.ts';
import { LANGUAGES, NORMALISATION_CASES, SENIORITY_LANGUAGE_CASES, SENIORITY_PRECEDENCE_CASES, SENIORITY_TRAPS } from './testing/cases.ts';
import { REAL_SAMPLES } from './testing/realSamples.ts';
import { SENIORITIES } from './types.ts';

const level = (title: string): string | null => classifySeniority(title).fact?.value ?? null;
const REAL_TITLES = new Set(REAL_SAMPLES.map((row) => row[1]));

describe('(a) every row of the tables has generated cases, and a row without words fails', () => {
  test('the tables are not empty and every row has a language, an id and at least one word', () => {
    expect(LEVEL_ROWS.length).toBeGreaterThan(20);
    expect(new Set(LEVEL_ROWS.map((row) => row.id)).size).toBe(LEVEL_ROWS.length);
    for (const row of LEVEL_ROWS) {
      expect(row.phrases.length, row.id).toBeGreaterThan(0);
      expect(SENIORITIES, row.id).toContain(row.level);
    }
    expect(new Set(INERT_ROWS.map((row) => row.id)).size).toBe(INERT_ROWS.length);
    for (const row of INERT_ROWS) expect(row.phrases.length, row.id).toBeGreaterThan(0);
  });

  for (const row of LEVEL_ROWS) {
    test(`${row.id}: every phrase gives ${row.level} (positive) and is no match inside another word (negative)`, () => {
      for (const phrase of row.phrases) {
        // The positive case: the phrase in front of a plain role phrase. `staff` needs a word after it, `Product Designer` is that word.
        expect(level(`${phrase} Product Designer`), `${phrase} Product Designer`).toBe(row.level);
        // The negative case: the same letters inside other words (`x` in front and behind: no part of a phrase is a word of the table).
        expect(level(`x${phrase}x Product Designer`), `x${phrase}x Product Designer`).toBeNull();
        expect(level('Product Designer'), 'the bare role').toBeNull();
      }
    });
  }

  for (const row of INERT_ROWS) {
    test(`${row.id}: every inert phrase gives no level (positive case of the trap), and is a plain phrase`, () => {
      for (const phrase of row.phrases) {
        expect(level(phrase), phrase).toBeNull();
        expect(level(`${phrase} Product Designer`), `${phrase} Product Designer`).toBeNull();
      }
    });
  }

  test('every roman row reads a trailing numeral after a role word, and not the numeral alone', () => {
    for (const row of ROMAN_ROWS) {
      expect(level(`Product Designer ${row.numeral.toUpperCase()}`)).toBe(row.level);
      expect(level(`Product Designer ${row.numeral.toUpperCase()} - Growth`)).toBe(row.level);
            expect(level(row.numeral.toUpperCase())).toBeNull();
      expect(level(`${row.numeral.toUpperCase()} Product Designer`)).toBeNull();
      // never after a dash or a comma tail, never after a word that is not a role noun (D10b-6)
      expect(level(`Product Designer - Study ${row.numeral.toUpperCase()}`)).toBeNull();
      expect(level(`Product Designer, Project Phoenix ${row.numeral.toUpperCase()}`)).toBeNull();
      expect(level(`Phase ${row.numeral.toUpperCase()}`)).toBeNull();
    }
  });

  for (const row of RANK_ROWS) {
    test(`${row.id}: every word is a rank in head position with what the row needs after it (positive), and nowhere else (negative)`, () => {
      for (const word of row.words) {
        const positive = row.needs === 'officer' ? `${word} Experience Officer` : row.needs === 'none' ? `${word} Operations` : row.needs === 'of-or-role-noun' ? `${word} of Studio` : `${word} Product Designer`;
        expect(level(positive), positive).toBe(row.level);
        expect(level(`Senior ${positive}`), `Senior ${positive}`).not.toBeNull();
        if (row.needs !== 'none') expect(level(`${word} Cook`), `${word} Cook`).toBeNull();
        if (row.needs !== 'none') expect(level(`Product Designer, ${word} Nurse`), 'not a role noun').toBeNull();
        expect(level(`Assistant to the ${word}`), 'not in head position').toBeNull();
        expect(level(`x${word}x Product Designer`), 'inside another word').toBeNull();
      }
    });
  }

  test('the role nouns are a closed neutral list, plus every word of the taxonomy disciplines; none names a family', () => {
    expect(ROLE_NOUNS.length).toBeGreaterThan(25);
    expect(DISCIPLINE_WORDS).toContain('designer');
    for (const noun of ['engineer', 'researcher', 'scientist', 'developer', 'architect', 'manager', 'writer', 'analyst', 'strategist', 'consultant', 'producer', 'lead', 'specialist', 'product', 'program', 'technical']) expect([...ROLE_NOUNS, ...DISCIPLINE_WORDS]).toContain(noun);
    expect(new Set(ROLE_NOUNS).size).toBe(ROLE_NOUNS.length);
    // `Staff Manager` is no level at all: the manager head is unverified and a rank that modifies it is dropped (D10b-4).
    for (const noun of ROLE_NOUNS.filter((word) => word !== 'manager' && word !== 'writer')) expect(level(`Staff ${noun}`), `Staff ${noun}`).toBe('staff');
    for (const word of DISCIPLINE_WORDS.filter((entry) => entry !== 'writer' && entry !== 'manager')) expect(level(`Staff ${word}`), `Staff ${word}`).toBe('staff');
  });

  test('the discipline phrases come from the taxonomy: every one ties a manager in both orders, as a whole segment', () => {
    expect(DISCIPLINE_PHRASES.length).toBeGreaterThan(10);
    for (const phrase of DISCIPLINE_PHRASES) {
      if (NON_PEOPLE_MANAGER_HEADS.includes(phrase.split(' ').at(-1) as string)) continue;
      expect(level(`${phrase} Manager`), `${phrase} Manager`).toBe('manager');
      expect(level(`Manager of ${phrase}`), `Manager of ${phrase}`).toBe('manager');
      expect(level(`Manager, ${phrase}`), `Manager, ${phrase}`).toBe('manager');
      expect(level(`Senior ${phrase} Manager`), `Senior ${phrase} Manager`).toBe('manager');
      // never from a parenthesised group, a location or a dash tail
      expect(level(`Manager (${phrase})`), `Manager (${phrase})`).toBeNull();
      expect(level(`Senior Manager (${phrase})`), `Senior Manager (${phrase})`).toBeNull();
    }
    for (const phrase of PEOPLE_MANAGER_PHRASES) {
      expect(level(`${phrase} Manager`), `${phrase} Manager`).toBe('manager');
      expect(level(`Manager of ${phrase}`), `Manager of ${phrase}`).toBe('manager');
    }
  });

  test('every internship form of the shared table is junior too (one table: employment and seniority cannot disagree)', () => {
    for (const row of INTERNSHIP_ROWS) {
      for (const phrase of row.phrases) {
        const title = row.kind === 'word' ? `${phrase} Designer` : row.kind === 'start' ? `${phrase} de Marketing` : `${phrase} - Marketing`;
        expect(level(title), title).toBe('junior');
      }
    }
  });

  test('every excluded manager head gives no manager, with the discipline before and after', () => {
    for (const head of [...NON_PEOPLE_MANAGER_HEADS, ...NON_PEOPLE_MANAGER_PHRASES]) {
      // A head that is itself a level word (`intern`) gives that level and no manager: the rule under test is only that no MANAGER comes of it.
      expect(level(`${head} Manager`), `${head} Manager`).not.toBe('manager');
      expect(level(`Manager, ${head}`), `Manager, ${head}`).not.toBe('manager');
    }
    expect(level('Research Manager')).toBe('manager');
    expect(level('Manager, Research')).toBe('manager');
  });

  test('the closed lists are the schema lists', () => {
    expect(MANAGEMENT_LEVELS.every((entry) => SENIORITIES.includes(entry))).toBe(true);
    expect(SENIORITY_PRECEDENCE.length).toBeGreaterThanOrEqual(4);
  });
});

describe('(b) the languages: 8 or more positive and 8 or more negative cases each', () => {
  for (const language of LANGUAGES) {
    const cases = SENIORITY_LANGUAGE_CASES[language];
    test(`${language}: counts`, () => {
      expect(cases.yes.length).toBeGreaterThanOrEqual(8);
      expect(cases.no.length).toBeGreaterThanOrEqual(8);
    });
    test.each(cases.yes.map((row) => [...row]))(`${language}: %s gives %s`, (title, expected) => {
      expect(level(title as string)).toBe(expected);
    });
    test.each(cases.no.map((row) => [...row]))(`${language}: %s gives no level`, (title) => {
      expect(level(title as string)).toBeNull();
    });
  }

  test('every case marked real is a title of the recorded samples', () => {
    for (const language of LANGUAGES) {
      for (const [title, , real] of SENIORITY_LANGUAGE_CASES[language].yes) if (real === 'real') expect(REAL_TITLES.has(title), title).toBe(true);
      for (const [title, real] of SENIORITY_LANGUAGE_CASES[language].no) if (real === 'real') expect(REAL_TITLES.has(title), title).toBe(true);
    }
    for (const [title, , real] of [...SENIORITY_TRAPS, ...SENIORITY_PRECEDENCE_CASES]) if (real === 'real') expect(REAL_TITLES.has(title), title).toBe(true);
  });
});

describe('(c) traps', () => {
  test.each(SENIORITY_TRAPS.map((row) => [row[0], row[1]] as const))('%s gives %s', (title, expected) => {
    expect(level(title)).toBe(expected);
  });
});

describe('(d) normalisation', () => {
  test.each(NORMALISATION_CASES.map((row) => [row[0], row[1]] as const))('%j gives %s', (title, expected) => {
    expect(level(title)).toBe(expected);
  });

  test('the stored title is never changed: the function reads a copy', () => {
    const title = 'Senior Product Designer (m/w/d)';
    classifySeniority(title);
    expect(title).toBe('Senior Product Designer (m/w/d)');
  });

  test('a 1 MB title is not read, in linear time', () => {
    const started = performance.now();
    expect(classifySeniority('Senior '.repeat(150_000)).fact).toBeNull();
    expect(classifySeniority('a'.repeat(1_000_000)).fact).toBeNull();
    expect(classifySeniority(`${'('.repeat(500_000)}Senior`).fact).toBeNull();
    expect(performance.now() - started).toBeLessThan(200);
  });

  test('a title of the largest size the rules read is linear too', () => {
    const started = performance.now();
    for (const filler of ['Senior ', '( ', '- ', ', ', 'II ', 'Manager ', 'a ']) classifySeniority(filler.repeat(Math.floor(1000 / filler.length)));
    expect(performance.now() - started).toBeLessThan(200);
  });

  test('non-strings give nothing and never throw', () => {
    for (const value of [undefined, null, 5, {}, [], true, Symbol.iterator, () => 1]) expect(classifySeniority(value).fact).toBeNull();
  });
});

describe('(e) precedence', () => {
  test.each(SENIORITY_PRECEDENCE_CASES.map((row) => [row[0], row[1]] as const))('%s gives %s', (title, expected) => {
    expect(level(title)).toBe(expected);
  });

  test('resolveLevels: management beats IC, higher beats lower, staff and principal beat senior, any other IC pair is a conflict', () => {
    expect(resolveLevels(['senior', 'manager'])).toEqual({ level: 'manager', conflict: false });
    expect(resolveLevels(['manager', 'head', 'director_plus'])).toEqual({ level: 'director_plus', conflict: false });
    expect(resolveLevels(['head', 'manager'])).toEqual({ level: 'head', conflict: false });
    expect(resolveLevels(['senior', 'staff'])).toEqual({ level: 'staff', conflict: false });
    expect(resolveLevels(['senior', 'principal'])).toEqual({ level: 'principal', conflict: false });
    expect(resolveLevels(['staff', 'principal'])).toEqual({ level: null, conflict: true });
    expect(resolveLevels(['junior', 'senior'])).toEqual({ level: null, conflict: true });
    expect(resolveLevels(['mid', 'senior'])).toEqual({ level: null, conflict: true });
    expect(resolveLevels([])).toEqual({ level: null, conflict: false });
    expect(resolveLevels(['senior', 'senior'])).toEqual({ level: 'senior', conflict: false });
  });

  test('a conflict is recorded as a rule and gives no fact', () => {
    const result = classifySeniority('Principal Staff Designer');
    expect(result.fact).toBeNull();
    expect(result.rules).toContain('seniority.conflict');
  });
});

describe('track', () => {
  test('management levels give management, IC levels give ic, no level gives not_stated', () => {
    for (const entry of SENIORITIES) expect(trackOf(entry)).toBe(['manager', 'head', 'director_plus'].includes(entry) ? 'management' : 'ic');
    expect(trackOf(null)).toBe('not_stated');
  });
});

describe('the confidence of a title fact', () => {
  test('0.9, from the title, never below the floor', () => {
    expect(classifySeniority('Senior Designer').fact).toEqual({ value: 'senior', confidence: 0.9, source: 'title' });
  });
});
