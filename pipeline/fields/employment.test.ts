/** Employment type (row D10b, decision 3): the closed table of the real vocabularies, the title words, the precedence and the traps. */
import { describe, expect, test } from 'vitest';
import { classifyEmployment, titleSaysInternship } from './employment.ts';
import { EMPLOYMENT_ROWS } from './employmentData.ts';
import { INTERNSHIP_INERT, INTERNSHIP_ROWS } from './internshipData.ts';
import { EMPLOYMENT_CASES, EMPLOYMENT_LANGUAGE_CASES, LANGUAGES } from './testing/cases.ts';
import { REAL_SAMPLES } from './testing/realSamples.ts';
import { EMPLOYMENT_TYPES } from './types.ts';

describe('(a) every row of the table has a generated positive and negative case', () => {
  test('the table holds real vocabulary and is well formed (squashed keys, a value of the list or none)', () => {
    const keys = EMPLOYMENT_ROWS.map(([key]) => key);
    expect(new Set(keys).size, 'a key twice').toBe(keys.length);
    for (const [key, value] of EMPLOYMENT_ROWS) {
      expect(key, key).toMatch(/^[a-z]+$/);
      expect(value === 'none' || (EMPLOYMENT_TYPES as readonly string[]).includes(value), key).toBe(true);
    }
  });

  for (const [key, value] of EMPLOYMENT_ROWS) {
    test(`row ${key} gives ${value}`, () => {
      // Positive: the key in the spellings of the feeds (the squashed form, upper case, with hyphens and spaces between its letters is not tried: the feeds use a few spellings).
      const result = classifyEmployment(key, 'Designer');
      expect(result.fact?.value ?? 'none').toBe(value);
      expect(classifyEmployment(key.toUpperCase(), 'Designer').fact?.value ?? 'none').toBe(value);
      // Negative: the same letters inside another word are no signal.
      expect(classifyEmployment(`${key}x`, 'Designer').fact).toBeNull();
      expect(classifyEmployment(`x${key}`, 'Designer').fact).toBeNull();
    });
  }
});

describe('(b) the cases', () => {
  test.each(EMPLOYMENT_CASES.map((row) => [row[0], row[1], row[2], row[3]] as const))('%j with the title %j gives %s (%s)', (raw, title, expected, source) => {
    const result = classifyEmployment(raw, title);
    expect(result.fact?.value ?? null).toBe(expected);
    if (expected !== null) {
      expect(result.fact?.source).toBe(source);
      expect(result.fact?.confidence).toBe(source === 'structured' ? 0.95 : 0.9);
    }
  });

  test('Temporary and Freelance are NOT contract: an explicit row says so', () => {
    for (const word of ['Temporary', 'Freelance', 'Freelancer', 'Temp']) {
      expect(classifyEmployment(word, 'Designer').fact, word).toBeNull();
      expect(classifyEmployment(word, 'Designer').rules).toContain('employment.structured.none');
    }
    expect(classifyEmployment('SomethingNew', 'Designer').rules).toContain('employment.structured.unknown');
  });

  test('a structured value wins over the title, and the disagreement is recorded', () => {
    const result = classifyEmployment('FullTime', 'Design Intern');
    expect(result.fact?.value).toBe('full_time');
    expect(result.rules).toContain('conflict.employment.title');
    expect(classifyEmployment('Intern', 'Design Intern').rules).not.toContain('conflict.employment.title');
  });

  test('every internship form of the shared table gives internship by its KIND, and nowhere else', () => {
    for (const row of INTERNSHIP_ROWS) {
      for (const phrase of row.phrases) {
        if (row.kind === 'word') {
          expect(titleSaysInternship(`${phrase} Designer`), phrase).toBe(true);
          expect(titleSaysInternship(`Designer (${phrase})`), phrase).toBe(true);
          expect(titleSaysInternship(`Designer - ${phrase}`), phrase).toBe(true);
          expect(titleSaysInternship(`x${phrase}x Designer`), `x${phrase}x`).toBe(false);
        } else if (row.kind === 'start') {
          expect(titleSaysInternship(`${phrase} de Marketing`), phrase).toBe(true);
          expect(titleSaysInternship(`Analista de Buenas ${phrase} de Manufactura`), `inside a name: ${phrase}`).toBe(false);
        } else {
          expect(titleSaysInternship(`${phrase} - Marketing`), phrase).toBe(true);
          expect(titleSaysInternship(`Marketing (${phrase})`), phrase).toBe(true);
          expect(titleSaysInternship(phrase), `the title is only ${phrase}`).toBe(true);
          expect(titleSaysInternship(`${phrase} UX Designer`), `${phrase} inside a longer segment`).toBe(false);
          expect(titleSaysInternship(`Technician - Sound ${phrase}`), `${phrase} at the end of a longer segment`).toBe(false);
        }
      }
    }
    for (const phrase of INTERNSHIP_INERT) expect(titleSaysInternship(phrase), phrase).toBe(false);
  });

  test('English stage is never an internship word', () => {
    for (const title of ['Technician - Sound Stage', 'Stage Manager', 'Stage Designer', 'Stage UX Designer', 'Early Stage Startup Designer', 'Product Stage Designer', 'Stage Lighting Technician']) expect(titleSaysInternship(title), title).toBe(false);
    expect(titleSaysInternship('Stage - Marketing')).toBe(true);
    expect(titleSaysInternship('Marketing (Stage)')).toBe(true);
  });

  test('non-strings give nothing and never throw', () => {
    for (const value of [undefined, null, 5, {}, [], true]) {
      expect(classifyEmployment(value, value).fact).toBeNull();
    }
  });

  test('every employment value of the real samples is classified or deliberately no signal', () => {
    const seen = new Set(REAL_SAMPLES.map((row) => row[5]).filter((value): value is string => value !== null));
    expect(seen.size).toBeGreaterThanOrEqual(8);
    for (const raw of seen) {
      const result = classifyEmployment(raw, 'Designer');
      expect(result.rules.includes('employment.structured.unknown'), `${raw} is unknown to the table`).toBe(false);
    }
  });
});

describe('(c) the nine languages: 8 or more positive and 8 or more negative cases each', () => {
  for (const language of LANGUAGES) {
    const cases = EMPLOYMENT_LANGUAGE_CASES[language];
    test(`${language}: counts`, () => {
      expect(cases.yes.length).toBeGreaterThanOrEqual(8);
      expect(cases.no.length).toBeGreaterThanOrEqual(8);
    });
    test.each(cases.yes.map((row) => [...row]))(`${language}: %j with the title %j gives %s`, (raw, title, expected) => {
      expect(classifyEmployment(raw as string | null, title as string).fact?.value).toBe(expected);
    });
    test.each(cases.no.map((row) => [...row]))(`${language}: %j with the title %j gives no type`, (raw, title) => {
      expect(classifyEmployment(raw as string | null, title as string).fact).toBeNull();
    });
  }
});
