/** `classifyFields` as a whole (row D10b decision 1, 6): the result shape, frozen fresh results, the remote union, the track, the rules and the totality. */
import { describe, expect, test } from 'vitest';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { classifyFields } from './classify.ts';
import { EMISSION_FLOOR } from './confidence.ts';
import { invariantProblems } from './testing/invariants.ts';
import type { FieldInput } from './types.ts';

const index = loadPlaceIndex();
const base: FieldInput = { titleRaw: 'Product Designer', locationRaw: null, locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null };
const run = (patch: Partial<FieldInput>) => classifyFields({ ...base, ...patch }, index);

describe('the result', () => {
  test('an empty posting gives nothing, and the shape is complete', () => {
    const result = run({});
    expect(result).toEqual({ seniority: null, track: 'not_stated', employmentType: null, workMode: null, locations: [], countries: [], cityIds: [], remote: { regions: [], countries: [] }, salary: null, rules: [] });
  });

  test('a full posting: every field, with the right source and confidence', () => {
    const result = run({
      titleRaw: 'Senior Product Designer (m/w/d) - Hybrid',
      locationRaw: 'Berlin, Germany',
      workplaceRaw: null,
      employmentTypeRaw: 'FullTime',
      salary: { min: 60000, max: 80000, currency: 'EUR', period: 'year' },
    });
    expect(result.seniority).toEqual({ value: 'senior', confidence: 0.9, source: 'title' });
    expect(result.track).toBe('ic');
    expect(result.employmentType).toEqual({ value: 'full_time', confidence: 0.95, source: 'structured' });
    expect(result.workMode).toEqual({ value: 'hybrid', confidence: 0.9, source: 'title' });
    expect(result.countries).toEqual(['DE']);
    expect(result.cityIds.length).toBe(1);
    expect(result.salary).toEqual({ min: 60000, max: 80000, currency: 'EUR', period: 'year' });
    expect(result.rules).toEqual(expect.arrayContaining(['seniority.en-senior', 'employment.structured', 'workmode.title.hybrid', 'location.country', 'location.city', 'salary.structured']));
    expect(invariantProblems(result)).toEqual([]);
  });

  test('the track follows the level: management for manager, head and director_plus', () => {
    expect(run({ titleRaw: 'Head of Brand' }).track).toBe('management');
    expect(run({ titleRaw: 'Design Manager' }).track).toBe('management');
    expect(run({ titleRaw: 'VP Design' }).track).toBe('management');
    expect(run({ titleRaw: 'Staff Designer' }).track).toBe('ic');
    expect(run({ titleRaw: 'Designer' }).track).toBe('not_stated');
  });

  test('the results are frozen and FRESH on every call: no shared mutable state', () => {
    const input = { ...base, titleRaw: 'Senior Designer (Remote - UK)', locationsRaw: ['Remote (US)', 'London, UK'] };
    const first = classifyFields(input, index);
    const second = classifyFields(input, index);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.locations).not.toBe(second.locations);
    expect(first.locations[0]).not.toBe(second.locations[0]);
    expect(first.remote).not.toBe(second.remote);
    expect(first.rules).not.toBe(second.rules);
    for (const value of [first, first.locations, first.locations[0], first.locations[0].remoteCountries, first.countries, first.cityIds, first.remote, first.remote.regions, first.rules, first.seniority]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    expect(() => {
      (first.countries as string[]).push('XX');
    }).toThrow();
    expect(classifyFields(input, index).countries).toEqual(second.countries);
  });

  test('the input is never changed', () => {
    const input = { ...base, titleRaw: 'Senior (m/w/d)', locationsRaw: ['A, B'], salary: { min: 1, max: 2, currency: 'EUR', period: 'year' } };
    const copy = JSON.stringify(input);
    classifyFields(input, index);
    expect(JSON.stringify(input)).toBe(copy);
  });
});

describe('the remote region and countries', () => {
  test('the union over the entries that are themselves remote', () => {
    const result = run({ locationsRaw: ['Remote - EMEA', 'Remote (Canada)', 'Remote, DACH', 'Berlin'] });
    expect(result.workMode).toBeNull();
    expect(result.remote.regions).toEqual(['emea']);
    expect([...result.remote.countries]).toEqual(['CA', 'DE', 'AT', 'CH']);
  });

  test('a remote posting: the structured mode, the entries that carry a region, the title region', () => {
    const result = run({ titleRaw: 'Designer (Remote - EU)', workplaceRaw: 'Remote', locationsRaw: ['Remote (US)', 'Remote - EMEA'] });
    expect(result.workMode?.source).toBe('structured');
    // The title region does not count: it did not produce the accepted mode (fix round D10b-2d).
    expect(result.remote.regions).toEqual(['emea']);
    expect(result.remote.countries).toEqual(['US']);
  });

  test('a structured remote posting whose location is a city carries no region: the location is not an eligibility', () => {
    const result = run({ workplaceRaw: 'Remote', locationRaw: 'Berlin, Germany' });
    expect(result.workMode?.value).toBe('remote');
    expect(result.remote).toEqual({ regions: [], countries: [] });
  });

  test('a hybrid or onsite posting has none, whatever its entries say', () => {
    for (const workplaceRaw of ['Hybrid', 'OnSite']) {
      const result = run({ workplaceRaw, locationsRaw: ['Remote - EMEA', 'Remote (US)'] });
      expect(result.workMode?.value).toBe(workplaceRaw === 'Hybrid' ? 'hybrid' : 'onsite');
      expect(result.remote).toEqual({ regions: [], countries: [] });
    }
  });

  test('a remote title that names a region adds it when the posting is remote; a conflicting structured mode drops it', () => {
    expect(run({ titleRaw: 'Designer (Remote - UK)' }).remote.countries).toEqual(['GB']);
    expect(run({ titleRaw: 'Designer (Remote - UK)', workplaceRaw: 'Hybrid' }).remote.countries).toEqual([]);
  });

  test('Anywhere and worldwide give the worldwide region', () => {
    expect(run({ locationRaw: 'Anywhere' }).remote.regions).toEqual(['worldwide']);
    expect(run({ locationRaw: 'Remote - Worldwide' }).remote.regions).toEqual(['worldwide']);
    expect(run({ locationRaw: 'Worldwide' }).remote.regions).toEqual([]);
  });
});

describe('the floor and the invariants', () => {
  test('no fact is below the emission floor', () => {
    const inputs = [
      run({ titleRaw: 'Senior Designer', workplaceRaw: 'Remote', employmentTypeRaw: 'Intern' }),
      run({ titleRaw: 'Junior Designer (Hybrid)', employmentTypeRaw: 'Intern' }),
      run({ titleRaw: 'Director', locationRaw: 'Remote' }),
    ];
    for (const result of inputs) {
      for (const fact of [result.seniority, result.employmentType, result.workMode]) if (fact !== null) expect(fact.confidence).toBeGreaterThanOrEqual(EMISSION_FLOOR);
      expect(invariantProblems(result)).toEqual([]);
    }
  });

  test('the rules list holds ids only, in a stable order', () => {
    const result = run({ titleRaw: 'Principal Designer (Remote)', employmentTypeRaw: 'Contract', locationRaw: 'Remote', salary: { min: 1, max: 2, currency: 'EUR', period: 'day' } });
    expect(result.rules.every((rule) => /^[a-z]+(?:[.-][a-z0-9-]+)+$/u.test(rule))).toBe(true);
    expect(result.rules).toEqual(run({ titleRaw: 'Principal Designer (Remote)', employmentTypeRaw: 'Contract', locationRaw: 'Remote', salary: { min: 1, max: 2, currency: 'EUR', period: 'day' } }).rules);
  });
});

describe('totality', () => {
  test('values of the wrong type, damaged columns and prototype names never throw', () => {
    const weird: unknown[] = [
      undefined, null, 5, 'x', [], {}, true,
      { titleRaw: 5, locationRaw: {}, locationsRaw: 'x', workplaceRaw: [], employmentTypeRaw: 7, salary: 'EUR' },
      { titleRaw: '__proto__', locationRaw: '__proto__', locationsRaw: ['__proto__', 'constructor', 'toString'], workplaceRaw: '__proto__', employmentTypeRaw: 'constructor', salary: { __proto__: { min: 1 } } },
      { titleRaw: 'Senior', locationRaw: null, locationsRaw: [null, 5, {}, undefined, 'Berlin'], workplaceRaw: null, employmentTypeRaw: null, salary: null },
    ];
    for (const value of weird) {
      let result;
      expect(() => {
        result = classifyFields(value as FieldInput, index);
      }, JSON.stringify(value)).not.toThrow();
      expect(invariantProblems(result as never), JSON.stringify(value)).toEqual([]);
    }
  });

  test('a missing or broken place index gives text-only results', () => {
    for (const broken of [undefined, null, {}] as never[]) {
      const result = classifyFields({ ...base, locationRaw: 'Berlin, Germany' }, broken);
      expect(result.countries).toEqual(['DE']);
      expect(result.cityIds).toEqual([]);
    }
  });

  test('1 MB in every text input is linear and under 200 ms', () => {
    const big = 'Senior Remote Berlin, Germany • '.repeat(40_000);
    const started = performance.now();
    const result = classifyFields({ titleRaw: big, locationRaw: big, locationsRaw: [big, big], workplaceRaw: big, employmentTypeRaw: big, salary: null }, index);
    expect(performance.now() - started).toBeLessThan(200);
    expect(result.seniority).toBeNull();
    expect(invariantProblems(result)).toEqual([]);
  });
});
