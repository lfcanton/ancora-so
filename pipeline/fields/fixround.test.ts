/**
 * The ONE fix round of row D10b: the Checker's findings D10b-1 to D10b-8 as tables of cases (`testing/fixCases.ts`), the 28 real Dutch records, and the real-sample replay of what changed.
 * One section per finding. The mutation check of each must (remove the fix, a test fails, restore) was run by hand on the production files and is in the report of the fix round.
 */
import { describe, expect, test } from 'vitest';
import { loadPlaceIndex, loadPlaces } from '../classifier-guard/placeIndex.ts';
import { classifyFields } from './classify.ts';
import { classifyEmployment } from './employment.ts';
import { classifySeniority } from './seniority.ts';
import { FIX_INTERNSHIP_CASES, FIX_LOCATION_CASES, FIX_MANAGER_CASES, FIX_NUMERAL_CASES, FIX_RANK_CASES, FIX_WORK_MODE_CASES } from './testing/fixCases.ts';
import { invariantProblems } from './testing/invariants.ts';
import { REAL_SAMPLES } from './testing/realSamples.ts';
import type { FieldInput } from './types.ts';

const { rows } = loadPlaces();
const index = loadPlaceIndex();
const rowById = new Map(rows.map((row) => [row.geonameId, row]));
const base: FieldInput = { titleRaw: 'Designer', locationRaw: null, locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null };
const run = (patch: Partial<FieldInput>) => classifyFields({ ...base, ...patch }, index);
const level = (title: string) => classifySeniority(title).fact?.value ?? null;
const TITLES = new Set(REAL_SAMPLES.map((row) => row[1].trim()));
const ENTRIES = new Set(REAL_SAMPLES.flatMap((row) => [row[2], ...row[3]]));

describe('D10b-1 and D10b-2: locations (a subdivision, region or county word; eligibility only from explicit evidence)', () => {
  test.each(FIX_LOCATION_CASES.map((row) => [row.entry, row] as const))('%s', (_entry, want) => {
    const result = run({ locationRaw: want.entry });
    const [location] = result.locations;
    expect(location, 'one sub-location').toBeDefined();
    expect(location.city, 'city').toBe(want.city);
    expect(location.countryCode, 'country').toBe(want.country);
    expect(location.admin, 'admin').toBe(want.admin ?? null);
    expect(location.remote, 'remote').toBe(want.remote === true);
    expect([...location.remoteRegions], 'regions').toEqual([...(want.regions ?? [])]);
    expect([...location.remoteCountries].sort(), 'eligibility countries').toEqual([...(want.countries ?? [])].sort());
    if (want.id === true) expect(rowById.get(location.cityId as number)?.countryCode, 'the city id is a city of that country').toBe(want.country);
    else expect(location.cityId, 'no city id').toBeNull();
    expect(invariantProblems(result)).toEqual([]);
  });

  test('every case marked real is an entry of the recorded samples', () => {
    for (const row of FIX_LOCATION_CASES) if (row.real === true) expect(ENTRIES.has(row.entry), row.entry).toBe(true);
  });

  test('the region-like and ambiguous words are in no country row (audit, with the rule applied)', async () => {
    const { countryOfName } = await import('./location/countryTable.ts');
    const { phraseKey } = await import('./normalise.ts');
    for (const word of ['Bengal', 'Bengala', 'Bengale', 'Guayana', 'Congo', 'Korea', 'Macedonia', 'Mazedonien', 'Holland', 'Catalonia', 'Bavaria', 'Scotland', 'England']) {
      expect(countryOfName(phraseKey(word)), word).toBeNull();
    }
    // the country names that stay, and why: `Georgia` (the country unless a US state code or a US city follows), `Ireland`, `Guinea`, `Sudan` (each is the country of that name)
    for (const [word, code] of [['Georgia', 'GE'], ['Ireland', 'IE'], ['Guinea', 'GN'], ['Sudan', 'SD'], ['Netherlands', 'NL'], ['Nederland', 'NL'], ['North Macedonia', 'MK']] as const) expect(countryOfName(phraseKey(word)), word).toBe(code);
  });

  test('a time-zone word is a zone only on its own or followed by numbers and zone words; West London is a place', () => {
    expect(run({ locationRaw: 'West London' }).locations[0].city).toBe('West London');
    expect(run({ locationRaw: 'CET +/- 2' }).locations[0].city).toBeNull();
    expect(run({ locationRaw: 'GMT+1 to GMT+3' }).locations[0].city).toBeNull();
  });

  test('a comma inside a bracket group is read part by part', () => {
    expect(run({ locationRaw: 'Munich (Bayern, Germany)' }).locations[0]).toMatchObject({ city: 'Munich', countryCode: 'DE', admin: 'BY' });
  });
});

describe('D10b-2 (d) and D10b-3: the work mode and the eligibility of a posting', () => {
  test.each(FIX_WORK_MODE_CASES.map((row) => [JSON.stringify([row.title, row.workplace ?? null, row.location ?? row.locations ?? null]), row] as const))('%s', (_label, want) => {
    const result = run({ titleRaw: want.title, locationRaw: want.location ?? null, locationsRaw: want.locations ?? [], workplaceRaw: want.workplace ?? null });
    expect(result.workMode?.value ?? null).toBe(want.mode);
    if (want.source !== undefined) expect(result.workMode?.source).toBe(want.source);
    for (const rule of want.rules ?? []) expect(result.rules, rule).toContain(rule);
    if (want.regions !== undefined) expect([...result.remote.regions].sort()).toEqual([...want.regions].sort());
    if (want.countries !== undefined) expect([...result.remote.countries].sort()).toEqual([...want.countries].sort());
    expect(invariantProblems(result)).toEqual([]);
  });

  test('a conflicting entry makes an all-entries location rule fail, recorded as conflict.location', () => {
    const result = run({ locationsRaw: ['Remote', 'London (Remote/On-site)'] });
    expect(result.workMode).toBeNull();
    expect(result.rules).toContain('conflict.location');
  });
});

describe('D10b-4: the people-manager level needs positive evidence', () => {
  test.each(FIX_MANAGER_CASES.map((row) => [row[0], row[1]] as const))('%s gives %s', (title, expected) => {
    const result = run({ titleRaw: title });
    expect(result.seniority?.value ?? null).toBe(expected);
    expect(result.track).toBe(expected === null ? 'not_stated' : ['manager', 'head', 'director_plus'].includes(expected) ? 'management' : 'ic');
  });

  test('every case marked real is a title of the recorded samples', () => {
    for (const [title, , real] of [...FIX_MANAGER_CASES, ...FIX_RANK_CASES]) if (real === 'real') expect(TITLES.has(title.trim()), title).toBe(true);
  });
});

describe('D10b-5: rank words need a role noun and a head position', () => {
  test.each(FIX_RANK_CASES.map((row) => [row[0], row[1]] as const))('%s gives %s', (title, expected) => {
    expect(level(title)).toBe(expected);
  });
});

describe('D10b-6: a numeral is a level only after the role phrase', () => {
  test.each(FIX_NUMERAL_CASES.map((row) => [row[0], row[1]] as const))('%s gives %s', (title, expected) => {
    expect(level(title)).toBe(expected);
  });
});

describe('D10b-7 and D10b-8: internship forms, and the Dutch ones', () => {
  test.each(FIX_INTERNSHIP_CASES.map((row) => [`${row.title} ${row.raw ?? ''}`.trim(), row] as const))('%s', (_label, want) => {
    const result = run({ titleRaw: want.title, employmentTypeRaw: want.raw ?? null });
    const expectedType = want.expected !== undefined ? want.expected : want.employment;
    expect(result.employmentType?.value ?? null).toBe(expectedType);
    expect(result.seniority?.value ?? null).toBe(want.level);
    expect(classifyEmployment(null, want.title).fact?.value ?? null).toBe(want.employment);
  });

  test('the 28 real Dutch title-only records (18 Meewerkstage, the Afstudeerstage ones, the 2 Traineeship) now give internship and junior', () => {
    const dutch = REAL_SAMPLES.filter((row) => row[4] === null && row[5] === null && /^(Meewerkstage|Afstudeerstage|Traineeship)/u.test(row[1].trim()));
    const count = (word: string) => dutch.filter((row) => row[1].trim().startsWith(word)).length;
    expect(count('Meewerkstage')).toBe(18);
    expect(count('Traineeship')).toBe(2);
    expect(count('Afstudeerstage') + count('Meewerkstage') + count('Traineeship')).toBe(dutch.length);
    expect(dutch.length).toBeGreaterThanOrEqual(28);
    for (const [, titleRaw, locationRaw, locationsRaw] of dutch) {
      const result = classifyFields({ ...base, titleRaw, locationRaw, locationsRaw }, index);
      expect(result.employmentType, titleRaw).toMatchObject({ value: 'internship', source: 'title', confidence: 0.9 });
      expect(result.seniority, titleRaw).toMatchObject({ value: 'junior', source: 'title' });
    }
  });

  test('Meewerkstage bedrijfsadvies: structured internship and title junior', () => {
    const record = REAL_SAMPLES.find((row) => row[1] === 'Meewerkstage bedrijfsadvies' && row[5] !== null);
    expect(record, 'the full posting is in the samples').toBeDefined();
    const [, titleRaw, locationRaw, locationsRaw, workplaceRaw, employmentTypeRaw, salary] = record as NonNullable<typeof record>;
    const result = classifyFields({ titleRaw, locationRaw, locationsRaw, workplaceRaw, employmentTypeRaw, salary }, index);
    expect(result.employmentType).toMatchObject({ value: 'internship', source: 'structured', confidence: 0.95 });
    expect(result.seniority).toMatchObject({ value: 'junior', source: 'title' });
  });

  test('every case marked real is a record of the samples', () => {
    for (const row of FIX_INTERNSHIP_CASES) if (row.real === true) expect(TITLES.has(row.title), row.title).toBe(true);
  });
});
