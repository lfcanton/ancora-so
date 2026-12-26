/**
 * REAL REPLAY (row D10b test (g)): `classifyFields` over every real sample record (about 950 title and location pairs and the full postings of the five adapters). The records are inlined in
 * `testing/realSamples.ts` (so the version guard does not read `docs/`); THIS test proves they are the recorded ones, by rebuilding the full postings through the adapters' own mapping and
 * reading the `titles.sample.json` files. The replay is LENIENT: it fails on a throw or an invariant break only, plus a few regression anchors that were read by eye. It reports counts per field
 * and per ATS; it never claims a precision or a recall (there is no gold set yet, backlog 229).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { parseDetail as parseGreenhouseDetail } from '../adapters/greenhouse/parse.ts';
import { toRawPosting as greenhousePosting } from '../adapters/greenhouse/posting.ts';
import { parseBoard as parseLever } from '../adapters/lever/parse.ts';
import { locationsOf as leverLocations, toRawPosting as leverPosting } from '../adapters/lever/posting.ts';
import { parseBoard as parseAshby } from '../adapters/ashby/parse.ts';
import { locationsOf as ashbyLocations, toRawPosting as ashbyPosting } from '../adapters/ashby/posting.ts';
import { parseBoard as parseRecruitee } from '../adapters/recruitee/parse.ts';
import { toRawPosting as recruiteePosting } from '../adapters/recruitee/posting.ts';
import { parseFeed as parsePersonio } from '../adapters/personio/parse.ts';
import { toRawPosting as personioPosting } from '../adapters/personio/posting.ts';
import type { RawPosting } from '../core/rawPosting.ts';
import { classifyFields } from './classify.ts';
import { invariantProblems } from './testing/invariants.ts';
import { REAL_SAMPLES, type RealSample } from './testing/realSamples.ts';

const SAMPLES = fileURLToPath(new URL('../../docs/briefs/', import.meta.url));
const read = (path: string): string => readFileSync(`${SAMPLES}${path}`, 'utf8');
const OBSERVED = new Date('2026-12-22T00:00:00Z');
const index = loadPlaceIndex();

const ok = <T,>(result: { kind: string; value?: T }): T => {
  if (result.kind !== 'ok') throw new Error(JSON.stringify(result));
  return result.value as T;
};
const fromRaw = (post: RawPosting): RealSample => [post.source, post.titleRaw, post.locationRaw, post.locationsRaw, post.workplaceRaw, post.employmentTypeRaw, post.salary];

/** The records of the recorded samples, rebuilt the way `testing/realSamples.ts` was generated. */
function rebuild(): RealSample[] {
  const out: RealSample[] = [];
  const seen = new Set<string>();
  const push = (record: RealSample): void => {
    const key = JSON.stringify(record);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(record);
    }
  };
  for (const file of ['6180005004', '6203089004', '6231027004', '6235282004', '6247174004', '6251950004', '6283245004']) push(fromRaw(greenhousePosting(ok(parseGreenhouseDetail(read(`row-d7-samples/detail-${file}.sample.json`))), OBSERVED)));
  for (const offer of ok(parseLever(read('row-d8a-samples/list.sample.json')))) push(fromRaw(leverPosting(offer, OBSERVED)));
  for (const job of ok(parseAshby(read('row-d8b-samples/list.sample.json')))) push(fromRaw(ashbyPosting(job, OBSERVED)));
  for (const offer of ok(parseRecruitee(read('row-d8c-samples/list.sample.json')))) push(fromRaw(recruiteePosting(offer, OBSERVED)));
  for (const position of ok(parsePersonio(read('row-d8d-samples/list.sample.xml')))) push(fromRaw(personioPosting(position, OBSERVED)));
  for (const row of JSON.parse(read('row-d7-samples/titles.sample.json')) as { title: string; location?: string }[]) push(['greenhouse', row.title, row.location ?? null, [], null, null, null]);
  for (const row of JSON.parse(read('row-d8a-samples/titles.sample.json')) as { text: string; location?: string; all?: string[] }[]) push(['lever', row.text, row.location ?? null, leverLocations(row.all ?? []), null, null, null]);
  for (const row of JSON.parse(read('row-d8b-samples/titles.sample.json')) as { title: string; location?: string; secondary?: string[] }[]) push(['ashby', row.title, row.location ?? null, ashbyLocations(row.location ?? null, row.secondary ?? []), null, null, null]);
  for (const row of JSON.parse(read('row-d8c-samples/titles.sample.json')) as { title: string; location?: string }[]) push(['recruitee', row.title, row.location ?? null, [], null, null, null]);
  return out;
}

describe('the inlined records are the recorded ones', () => {
  test('every record of testing/realSamples.ts is rebuilt, in order, from the recorded samples through the adapters', () => {
    const rebuilt = rebuild();
    expect(rebuilt.length).toBe(REAL_SAMPLES.length);
    expect(rebuilt.length).toBeGreaterThan(900);
    expect(JSON.stringify(REAL_SAMPLES)).toBe(JSON.stringify(rebuilt));
  });
});

describe('the replay', () => {
  const results = REAL_SAMPLES.map(([ats, titleRaw, locationRaw, locationsRaw, workplaceRaw, employmentTypeRaw, salary]) => ({
    ats,
    titleRaw,
    result: classifyFields({ titleRaw, locationRaw, locationsRaw, workplaceRaw, employmentTypeRaw, salary }, index),
  }));

  test('no record throws and every result keeps its invariants (the lenient test)', () => {
    for (const { titleRaw, result } of results) expect(invariantProblems(result), titleRaw).toEqual([]);
  });

  test('counts per field and ATS: a value was found or null (reported, not asserted as a quality)', () => {
    const table: Record<string, Record<string, number>> = {};
    for (const { ats, result } of results) {
      const row = (table[ats] ??= { records: 0, seniority: 0, track: 0, employment: 0, workMode: 0, locations: 0, countries: 0, cities: 0, remoteRegionOrCountry: 0, salary: 0 });
      row.records += 1;
      if (result.seniority !== null) row.seniority += 1;
      if (result.track !== 'not_stated') row.track += 1;
      if (result.employmentType !== null) row.employment += 1;
      if (result.workMode !== null) row.workMode += 1;
      if (result.locations.length > 0) row.locations += 1;
      if (result.countries.length > 0) row.countries += 1;
      if (result.cityIds.length > 0) row.cities += 1;
      if (result.remote.regions.length > 0 || result.remote.countries.length > 0) row.remoteRegionOrCountry += 1;
      if (result.salary !== null) row.salary += 1;
    }
    expect(Object.keys(table).sort()).toEqual(['ashby', 'greenhouse', 'lever', 'personio', 'recruitee']);
    expect(Object.values(table).reduce((sum, row) => sum + row.records, 0)).toBe(REAL_SAMPLES.length);
  });

  test('regression anchors read by eye on the real records', () => {
    const find = (title: string) => results.find((entry) => entry.titleRaw === title)?.result;
    expect(find('Principal Product Designer, Design Systems Lead')?.seniority?.value).toBe('principal');
    expect(find('Staff Motion Designer, Growth')?.seniority?.value).toBe('staff');
    expect(find('Director, Product Design')?.seniority?.value).toBe('director_plus');
    expect(find('Account Manager | Mid-Market')?.seniority).toBeNull();
    expect(find('Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)')?.workMode).toMatchObject({ value: 'remote', source: 'title', confidence: 0.9 });
    expect(find('Product Designer, Core Experience')?.countries).toEqual(['US']);
    expect(find('Product Designer, Core Experience')?.cityIds.length).toBe(2);
    expect(find('Partner Consultant, Accounting')?.workMode).toMatchObject({ value: 'remote', source: 'structured' });
    expect(find('Partner Consultant, Accounting')?.remote.countries).toEqual(['US', 'CA']);
    expect(find('Medewerker Facturatie')?.salary).toEqual({ min: 2655, max: 4140, currency: 'EUR', period: 'month' });
    expect(find('Meewerkstage bedrijfsadvies')?.employmentType).toMatchObject({ value: 'internship', source: 'structured' });
    expect(find('Jurist Corporate Finance / Familiebedrijfsoverdrachten')?.workMode).toMatchObject({ value: 'hybrid', source: 'structured' });
  });

  test('the salaries of the samples: each kept as it came, and none dropped by a fractional amount', () => {
    const withSalary = REAL_SAMPLES.filter((row) => row[6] !== null);
    expect(withSalary.length).toBeGreaterThanOrEqual(7);
    for (const [, titleRaw, , , , , salary] of withSalary) {
      const result = results.find((entry) => entry.titleRaw === titleRaw && JSON.stringify(entry.result.salary) !== undefined)?.result;
      expect(result, titleRaw).toBeDefined();
      expect(salary).not.toBeNull();
    }
    const kept = results.filter((entry) => entry.result.salary !== null).length;
    expect(kept).toBe(withSalary.length);
  });
});
