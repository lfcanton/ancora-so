/**
 * Property tests with a SEEDED generator (row D10b test (f)): every output satisfies its invariants, the function is deterministic, nothing throws on 10,000 random strings over a
 * mixed alphabet in every text input, prototype names are ordinary words, and results never share mutable state.
 */
import { describe, expect, test } from 'vitest';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { classifyFields } from './classify.ts';
import { classifyEmployment } from './employment.ts';
import { classifySalary } from './salary.ts';
import { classifySeniority } from './seniority.ts';
import { invariantProblems } from './testing/invariants.ts';
import type { FieldInput } from './types.ts';
import { classifyWorkMode } from './workMode.ts';

const index = loadPlaceIndex();

/** Mulberry32: a small seeded generator, the same sequence on every run and every machine. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  'Senior', 'Junior', 'Staff', 'Principal', 'Head', 'of', 'Director', 'VP', 'Manager', 'Lead', 'Intern', 'Stage', 'II', 'III', 'Mid-level', 'Remote', 'Hybrid', 'On-site', 'Homeoffice',
  'Berlin', 'London', 'Paris', 'CA', 'DE', 'IN', 'NY', 'UK', 'USA', 'Nederland', 'Germany', 'Remote -', 'EMEA', 'Europe', 'DACH', 'Anywhere', 'Worldwide', 'HQ', 'Product', 'Designer',
  'Program', 'Chief', 'Photography', 'Achievement', 'FullTime', 'Intern', 'Permanent', 'US or Canada', 'São Paulo', 'Köln', 'Zürich', 'Łódź', 'İstanbul', 'München', 'Nederland',
];
const PUNCTUATION = ['(', ')', '[', ']', ',', '|', ';', '•', '·', '–', '—', ' - ', ' / ', '/', '*', ':', '.', "'", '"', '\n', '\r\n', '\t', ' ', '  ', ' ', '​', '­', '️', '́'];
const CHARACTERS = ['a', 'b', 'é', 'ß', 'ø', 'ł', 'ı', '1', '9', '日', '本', '語', '😀', '👩‍💻', 'Ω', 'Ж', 'ا', '\u0000', '\ud800', '％', 'Ａ', 'Ⅱ', '﷽'];

function randomText(random: () => number, maxPieces: number): string {
  const pieces = Math.floor(random() * maxPieces);
  let out = '';
  for (let step = 0; step < pieces; step += 1) {
    const roll = random();
    out += roll < 0.45 ? WORDS[Math.floor(random() * WORDS.length)] : roll < 0.8 ? PUNCTUATION[Math.floor(random() * PUNCTUATION.length)] : CHARACTERS[Math.floor(random() * CHARACTERS.length)];
    if (random() < 0.4) out += ' ';
  }
  return out;
}

const SALARIES: FieldInput['salary'][] = [null, { min: 1, max: 2, currency: 'EUR', period: 'year' }, { min: null, max: 5, currency: 'USD', period: 'week' }, { min: 3, max: 2, currency: 'EUR', period: 'day' }, { min: 1.5, max: 2, currency: 'EUR', period: 'hour' }];

function randomInput(random: () => number): FieldInput {
  const list = Array.from({ length: Math.floor(random() * 4) }, () => randomText(random, 8));
  return {
    titleRaw: randomText(random, 12),
    locationRaw: random() < 0.2 ? null : randomText(random, 10),
    locationsRaw: list,
    workplaceRaw: random() < 0.5 ? null : random() < 0.5 ? ['Remote', 'Hybrid', 'OnSite', 'unspecified'][Math.floor(random() * 4)] : randomText(random, 3),
    employmentTypeRaw: random() < 0.5 ? null : random() < 0.5 ? ['FullTime', 'Intern', 'Contract', 'permanent | full-time'][Math.floor(random() * 4)] : randomText(random, 3),
    salary: SALARIES[Math.floor(random() * SALARIES.length)],
  };
}

describe('10,000 random inputs over a mixed alphabet', () => {
  test('never throw, satisfy every invariant and are deterministic', () => {
    const random = generator(20_261_223);
    for (let round = 0; round < 10_000; round += 1) {
      const input = randomInput(random);
      let first;
      try {
        first = classifyFields(input, index);
      } catch (error) {
        throw new Error(`round ${round} threw on ${JSON.stringify(input)}: ${String(error)}`);
      }
      const problems = invariantProblems(first);
      expect(problems, `round ${round}: ${JSON.stringify(input)}`).toEqual([]);
      if (round % 25 === 0) {
        const again = classifyFields(input, index);
        expect(again, `round ${round}: determinism`).toEqual(first);
        expect(again, 'a fresh result each call').not.toBe(first);
      }
    }
  });

  test('every text input on its own: 10,000 random strings in every position, no throw', () => {
    const random = generator(7);
    for (let round = 0; round < 10_000; round += 1) {
      const text = randomText(random, 14);
      expect(() => classifySeniority(text), 'seniority').not.toThrow();
      expect(() => classifyEmployment(text, text), 'employment').not.toThrow();
      expect(() => classifyWorkMode({ titleRaw: text, locationRaw: text, locationsRaw: [text, text], workplaceRaw: text }), 'work mode').not.toThrow();
      const result = classifyFields({ titleRaw: text, locationRaw: text, locationsRaw: [text], workplaceRaw: text, employmentTypeRaw: text, salary: null }, index);
      expect(invariantProblems(result), JSON.stringify(text)).toEqual([]);
    }
  });

  test('random non-string and structured values in every field never throw either', () => {
    const random = generator(99);
    const values: unknown[] = [undefined, null, 0, 1, -1, 1.5, Number.NaN, '', 'x', true, false, [], [1, 2], ['a'], {}, { a: 1 }, () => 1, Symbol('s'), BigInt('100000000000000000000')];
    for (let round = 0; round < 3000; round += 1) {
      const pick = () => values[Math.floor(random() * values.length)];
      const input = { titleRaw: pick(), locationRaw: pick(), locationsRaw: random() < 0.5 ? [pick(), pick()] : pick(), workplaceRaw: pick(), employmentTypeRaw: pick(), salary: random() < 0.5 ? { min: pick(), max: pick(), currency: pick(), period: pick() } : pick() };
      let result;
      expect(() => {
        result = classifyFields(input as never, index);
      }, `round ${round}`).not.toThrow();
      expect(invariantProblems(result as never)).toEqual([]);
      expect(() => classifySalary(input.salary)).not.toThrow();
    }
  });
});

describe('prototype names are ordinary words', () => {
  const NAMES = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'prototype', '__defineGetter__', 'isPrototypeOf'];
  test('as a title, a location, a workplace, an employment type, a region word and a part of a list', () => {
    for (const name of NAMES) {
      const result = classifyFields({ titleRaw: name, locationRaw: name, locationsRaw: [name, `Remote - ${name}`, `${name}, ${name}`, `Zzyzxville, ${name}`], workplaceRaw: name, employmentTypeRaw: name, salary: null }, index);
      expect(invariantProblems(result), name).toEqual([]);
      expect(result.seniority, name).toBeNull();
      expect(result.workMode, name).toBeNull();
      expect(result.employmentType, name).toBeNull();
      expect(result.remote.regions, name).toEqual([]);
      expect(result.cityIds, name).toEqual([]);
      expect(classifyFields({ titleRaw: `Senior ${name}`, locationRaw: `Remote ${name}`, locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null }, index).seniority?.value, name).toBe('senior');
    }
    // a JSON salary whose own key is `__proto__`
    const salary = JSON.parse('{"__proto__": {"min": 1}, "min": 1, "max": 2, "currency": "EUR", "period": "year"}');
    expect(classifySalary(salary).salary).toEqual({ min: 1, max: 2, currency: 'EUR', period: 'year' });
    expect(classifySalary(JSON.parse('{"__proto__": {"currency": "EUR", "period": "year", "min": 1}}')).salary).toBeNull();
  });
});

describe('properties of the rules', () => {
  const ROLES = ['Product Designer', 'UX Researcher', 'Content Designer', 'Design Systems Engineer', 'Service Designer', 'Brand Strategist'];
  const LEVELS: [string, string][] = [['Senior', 'senior'], ['Junior', 'junior'], ['Staff', 'staff'], ['Principal', 'principal'], ['Head of', 'head'], ['Director,', 'director_plus']];
  const level = (title: string) => classifySeniority(title).fact?.value ?? null;

  test('a gender marker, extra spaces, upper case and a work-mode tail never change the level of an ASCII title', () => {
    for (const role of ROLES) {
      for (const [word, expected] of LEVELS) {
        const base = `${word} ${role}`;
        expect(level(base), base).toBe(expected);
        for (const variant of [`${base} (m/w/d)`, `${base} (f/m/x)`, `  ${base}   `, base.toUpperCase(), base.toLowerCase(), `${base} (Remote)`, `${base} - Hybrid`, `${base} m/w/d`, `${base}, Berlin`, `${base} H/F`]) {
          expect(level(variant), variant).toBe(expected);
        }
      }
      expect(level(role), role).toBeNull();
    }
  });

  test('a level word inside a longer word never counts, whatever the word', () => {
    for (const [word] of LEVELS) {
      for (const wrap of [(w: string) => `${w}ly`, (w: string) => `x${w}`, (w: string) => `${w}s`, (w: string) => `${w}ity`]) {
        expect(level(`${wrap(word.replace(/ of|,/gu, ''))} Product Designer`), word).toBeNull();
      }
    }
  });

  test('the work mode of a title is the same with or without the place index: it is the function clustering reads', () => {
    const random = generator(31);
    for (let round = 0; round < 2000; round += 1) {
      const input = randomInput(random);
      expect(classifyFields(input, index).workMode).toEqual(classifyWorkMode(input));
    }
  });

  test('the remote region is never filled for a hybrid or onsite posting, and never invented from text that names no region', () => {
    const random = generator(5);
    for (let round = 0; round < 3000; round += 1) {
      const input = randomInput(random);
      const result = classifyFields(input, index);
      if (result.workMode?.value === 'hybrid' || result.workMode?.value === 'onsite') expect(result.remote).toEqual({ regions: [], countries: [] });
      if (!/remote|anywhere|worldwide|emea|europe|dach|homeoffice|home office|eu\b|us or canada|uk|usa|germany|nederland|ca\b|de\b|in\b|ny\b/iu.test(`${input.titleRaw} ${input.locationRaw ?? ''} ${input.locationsRaw.join(' ')}`)) {
        expect(result.remote.regions.length, JSON.stringify(input)).toBe(0);
      }
    }
  });

  test('a salary is kept only when every rule holds: random pays never break the closed lists', () => {
    const random = generator(11);
    const amounts = [null, 0, 1, 5, 100, 2_147_483_647, 2_147_483_648, 1.5, -3, '7', Number.NaN];
    for (let round = 0; round < 5000; round += 1) {
      const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
      const salary = classifySalary({ min: pick(amounts), max: pick(amounts), currency: pick(['EUR', 'eur', 'XXX', 'USD', null, 5]), period: pick(['year', 'week', 'minute', null, 'Hour']) }).salary;
      if (salary !== null) {
        expect(['year', 'month', 'week', 'day', 'hour']).toContain(salary.period);
        expect(salary.currency).toMatch(/^[A-Z]{3}$/);
        expect(salary.min === null && salary.max === null).toBe(false);
        for (const amount of [salary.min, salary.max]) if (amount !== null) expect(Number.isSafeInteger(amount) && amount > 0 && amount <= 2_147_483_647).toBe(true);
        if (salary.min !== null && salary.max !== null) expect(salary.min).toBeLessThanOrEqual(salary.max);
      }
    }
  });

  test('results never share mutable state: mutating a copy of one result leaves the next call and the input untouched', () => {
    const input: FieldInput = { titleRaw: 'Senior Designer (Remote - EU)', locationRaw: null, locationsRaw: ['Remote - EMEA', 'Berlin, Germany'], workplaceRaw: null, employmentTypeRaw: null, salary: { min: 1, max: 2, currency: 'EUR', period: 'year' } };
    const snapshot = JSON.stringify(input);
    const first = classifyFields(input, index);
    const copy = JSON.parse(JSON.stringify(first)) as { locations: { remoteRegions: string[] }[]; countries: string[]; salary: { min: number } };
    copy.locations[0].remoteRegions.push('worldwide');
    copy.countries.push('XX');
    copy.salary.min = 99;
    const second = classifyFields(input, index);
    expect(second).toEqual(first);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe('scaling: the largest text the rules read (1,000 characters) in the shapes that make a regular expression retry', () => {
  const SHAPES = [' ', '\t', '(', ')', '[', '-', ' - ', '/', ' / ', 'a', 'a ', ', ', ' • ', '| ', '; ', '*', '(m/', 'm/w/', 'Remote ', 'Senior ', 'II ', 'Manager ', 'DE, ', 'Remote (', '\u0301', '\u00a0', '\u200b'];
  test.each(SHAPES.map((shape) => [JSON.stringify(shape), shape] as const))('%s repeated up to 1,000 characters, in every text input', (_label, shape) => {
    const text = shape.repeat(Math.ceil(1000 / shape.length)).slice(0, 1000);
    const started = performance.now();
    for (let round = 0; round < 5; round += 1) {
      const result = classifyFields({ titleRaw: text, locationRaw: text, locationsRaw: [text, text, text], workplaceRaw: text, employmentTypeRaw: text, salary: null }, index);
      expect(invariantProblems(result)).toEqual([]);
    }
    expect(performance.now() - started, `${shape}`).toBeLessThan(1500);
  });

  test('the same shapes at 8,000 characters are not read at all (over the limit): instant', () => {
    const started = performance.now();
    for (const shape of SHAPES) {
      const text = shape.repeat(Math.ceil(8000 / shape.length));
      classifyFields({ titleRaw: text, locationRaw: text, locationsRaw: [text], workplaceRaw: text, employmentTypeRaw: text, salary: null }, index);
    }
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('scaling of a long run of spaces inside a location (D10b-11): the best of several runs grows about linearly with the length', () => {
  const best = (text: string): number => {
    let min = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 9; run += 1) {
      const started = performance.now();
      for (let again = 0; again < 20; again += 1) classifyFields({ titleRaw: text, locationRaw: text, locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null }, index);
      min = Math.min(min, performance.now() - started);
    }
    return min;
  };

  test.each([['New York', 'Office'], ['Austin', 'TX'], ['Berlin', 'HQ']])('%s, spaces, %s: 1,000 characters cost under 12 times what 250 cost (a quadratic pattern would cost 16)', (left, right) => {
    const small = `${left}${' '.repeat(250 - left.length - right.length)}${right}`;
    const large = `${left}${' '.repeat(1000 - left.length - right.length)}${right}`;
    expect(small.length).toBe(250);
    expect(large.length).toBe(1000);
    const a = best(small);
    const b = best(large);
    expect(b, `250: ${a.toFixed(2)} ms, 1000: ${b.toFixed(2)} ms`).toBeLessThan(Math.max(12 * a, 3));
  });
});
