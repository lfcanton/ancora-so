/** Work mode (row D10b, decision 4): precedence, the closed grammar of a title segment, the location list, the nine languages and the traps. */
import { describe, expect, test } from 'vitest';
import { classifyWorkMode, locationSignal, titleSignal, workModeDetail } from './workMode.ts';
import { MODE_PHRASES, STRUCTURED_ROWS } from './workModeData.ts';
import { LANGUAGES, WORK_MODE_CASES, WORK_MODE_LANGUAGE_CASES, type WorkModeInputCase } from './testing/cases.ts';
import { REAL_SAMPLES } from './testing/realSamples.ts';
import type { FieldInput } from './types.ts';

const asInput = (item: WorkModeInputCase): Pick<FieldInput, 'titleRaw' | 'locationRaw' | 'locationsRaw' | 'workplaceRaw'> => ({
  titleRaw: item.title,
  locationRaw: item.location ?? null,
  locationsRaw: item.locations ?? [],
  workplaceRaw: item.workplace ?? null,
});
const mode = (title: string): string | null => classifyWorkMode({ titleRaw: title, locationRaw: null, locationsRaw: [], workplaceRaw: null })?.value ?? null;

describe('(a) every row of the tables has generated cases', () => {
  for (const [key, value] of STRUCTURED_ROWS) {
    test(`structured ${key} gives ${value}`, () => {
      const result = classifyWorkMode({ ...asInput({ title: 'Designer' }), workplaceRaw: key });
      expect(result?.value ?? 'none').toBe(value);
      expect(classifyWorkMode({ ...asInput({ title: 'Designer' }), workplaceRaw: `x${key}x` })).toBeNull();
    });
  }

  for (const target of ['remote', 'hybrid', 'onsite'] as const) {
    for (const phrase of MODE_PHRASES[target]) {
      test(`${target}: "${phrase}" is a segment (positive) and an inner word is not (negative)`, () => {
        expect(mode(`Product Designer (${phrase})`), 'group').toBe(target);
        expect(mode(`Product Designer - ${phrase}`), 'last segment').toBe(target);
        expect(mode(`Product Designer, ${phrase}`), 'comma').toBe(target);
        expect(mode(`${phrase} Specialist`), 'inner word, one segment').toBeNull();
        expect(mode(`Product Designer (${phrase} Specialist)`), 'a group that is not only a marker').toBeNull();
        expect(mode(`Product Designer (x${phrase}x)`), 'inside another word').toBeNull();
        // the location list reads remote and hybrid markers, never onsite
        const fromList = classifyWorkMode({ ...asInput({ title: 'Designer' }), locationRaw: phrase })?.value ?? null;
        expect(fromList, 'location list').toBe(target === 'onsite' ? null : target);
      });
    }
  }
});

describe('(b) the cases', () => {
  test.each(WORK_MODE_CASES.map((row) => [JSON.stringify(row[0]), row[0], row[1], row[2]] as const))('%s gives %s (%s)', (_label, item, expected, source) => {
    const result = workModeDetail(asInput(item));
    expect(result.fact?.value ?? null).toBe(expected);
    if (expected !== null) {
      expect(result.fact?.source).toBe(source);
      expect(result.fact?.confidence).toBe(source === 'structured' ? 0.95 : source === 'title' ? 0.9 : 0.85);
    }
  });

  test('every case marked real is in the recorded samples', () => {
    const titles = new Set(REAL_SAMPLES.map((row) => row[1]));
    const entries = new Set(REAL_SAMPLES.flatMap((row) => [row[2], ...row[3]]));
    for (const [item, , , real] of WORK_MODE_CASES) {
      if (real !== 'real') continue;
      expect(titles.has(item.title) || (item.locations ?? []).every((entry) => entries.has(entry)), JSON.stringify(item)).toBe(true);
    }
  });

  test('a text that contradicts the structured value is ignored and recorded as conflict.*', () => {
    const result = workModeDetail(asInput({ title: 'Designer (Remote)', workplace: 'Hybrid', location: 'London (Hybrid)' }));
    expect(result.fact?.value).toBe('hybrid');
    expect(result.rules).toEqual(expect.arrayContaining(['workmode.structured', 'conflict.title']));
    const second = workModeDetail(asInput({ title: 'Designer', workplace: 'OnSite', location: 'Remote' }));
    expect(second.fact?.value).toBe('onsite');
    expect(second.rules).toContain('conflict.location');
  });

  test('two different signals in the title conflict to null and the cascade stops', () => {
    const result = workModeDetail(asInput({ title: 'Product Designer (Remote) - Hybrid', location: 'Remote' }));
    expect(result.fact).toBeNull();
    expect(result.rules).toContain('conflict.title');
    expect(titleSignal('Product Designer (Remote/Hybrid)')).toBe('conflict');
  });

  test('onsite is never inferred from a city or from the absence of a marker', () => {
    for (const location of ['Berlin', 'Berlin, Germany', 'San Francisco, CA', 'Ingolstadt (HQ)', 'London, UK']) expect(classifyWorkMode({ ...asInput({ title: 'Designer' }), locationRaw: location }), location).toBeNull();
    expect(mode('Designer')).toBeNull();
  });

  test('locationSignal: every entry must be a marker of the mode', () => {
    expect(locationSignal(['Remote', 'Remote (US)'])).toBe('remote');
    expect(locationSignal(['Remote', 'Berlin'])).toBe('mixed');
    expect(locationSignal(['Remote', 'London (Hybrid)'])).toBe('conflict');
    expect(locationSignal([])).toBeNull();
    expect(locationSignal(['', '  '])).toBeNull();
    expect(locationSignal([5, null, 'Remote'])).toBe('mixed');
  });

  test('the title, then the location, when the structured field is empty or unknown', () => {
    expect(workModeDetail(asInput({ title: 'Designer (Remote)', workplace: 'unspecified', location: 'London (Hybrid)' })).fact?.source).toBe('title');
    expect(workModeDetail(asInput({ title: 'Designer', workplace: 'unspecified', location: 'London (Hybrid)' })).fact?.source).toBe('location');
  });

  test('work mode needs no place index: the module imports none', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./workMode.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from '\.\/places|from '\.\/location\/parse|places\/index/u);
  });
});

describe('(c) the nine languages: 8 or more positive and 8 or more negative cases each', () => {
  for (const language of LANGUAGES) {
    const cases = WORK_MODE_LANGUAGE_CASES[language];
    test(`${language}: counts`, () => {
      expect(cases.yes.length).toBeGreaterThanOrEqual(8);
      expect(cases.no.length).toBeGreaterThanOrEqual(8);
    });
    test.each(cases.yes.map((row) => [...row]))(`${language}: %s gives %s`, (title, expected) => {
      expect(mode(title as string)).toBe(expected);
    });
    test.each(cases.no.map((title) => [title]))(`${language}: %s is no signal`, (title) => {
      expect(mode(title)).toBeNull();
    });
  }
});

describe('(d) robustness', () => {
  test('non-strings and oversize values give nothing and never throw', () => {
    for (const value of [undefined, null, 5, {}, [], true]) {
      expect(classifyWorkMode({ titleRaw: value as never, locationRaw: value as never, locationsRaw: value as never, workplaceRaw: value as never })).toBeNull();
    }
    const started = performance.now();
    expect(classifyWorkMode({ titleRaw: 'a'.repeat(1_000_000), locationRaw: 'Remote '.repeat(150_000), locationsRaw: ['Remote'.repeat(200_000)], workplaceRaw: 'x'.repeat(1_000_000) })).toBeNull();
    expect(classifyWorkMode({ titleRaw: `${'(Remote)'.repeat(125)}`, locationRaw: null, locationsRaw: [], workplaceRaw: null })?.value ?? null).toBe('remote');
    expect(performance.now() - started).toBeLessThan(200);
  });

  test('__proto__ and constructor are ordinary words', () => {
    for (const word of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(classifyWorkMode({ titleRaw: `Designer (${word})`, locationRaw: word, locationsRaw: [word], workplaceRaw: word })).toBeNull();
    }
  });
});
