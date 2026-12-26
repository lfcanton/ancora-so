/**
 * The REAL sample postings of the five ATS as NORMALISED postings (row D10c), built the way D10b's replay builds them: the recorded feeds of
 * `docs/briefs/row-d7-samples` to `row-d8d-samples` go through the adapters' own mapping (`toRawPosting`) and the core's `normalizePosting`, so every
 * posting carries the `input_hash` the commit would have written. The full postings (the feeds that carry a department, a workplace, an employment type
 * or a pay) come first; the title-and-location pairs of the `titles.sample.json` files follow, minus the ones a full posting already is.
 * Test support only: it reads the recorded files from disk.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDetail as parseGreenhouseDetail } from '../../adapters/greenhouse/parse.ts';
import { toRawPosting as greenhousePosting } from '../../adapters/greenhouse/posting.ts';
import { parseBoard as parseLever } from '../../adapters/lever/parse.ts';
import { locationsOf as leverLocations, toRawPosting as leverPosting } from '../../adapters/lever/posting.ts';
import { parseBoard as parseAshby } from '../../adapters/ashby/parse.ts';
import { locationsOf as ashbyLocations, toRawPosting as ashbyPosting } from '../../adapters/ashby/posting.ts';
import { parseBoard as parseRecruitee } from '../../adapters/recruitee/parse.ts';
import { toRawPosting as recruiteePosting } from '../../adapters/recruitee/posting.ts';
import { parseFeed as parsePersonio } from '../../adapters/personio/parse.ts';
import { toRawPosting as personioPosting } from '../../adapters/personio/posting.ts';
import { buildRawPosting, normalizePosting, type NormalizedPosting } from '../../core/normalize.ts';
import { postingInput } from '../../core/fixtures/postings.ts';
import type { RawPosting } from '../../core/rawPosting.ts';

const SAMPLES = fileURLToPath(new URL('../../../docs/briefs/', import.meta.url));
const read = (path: string): string => readFileSync(`${SAMPLES}${path}`, 'utf8');
const ok = <T,>(result: { kind: string; value?: T }): T => {
  if (result.kind !== 'ok') throw new Error(JSON.stringify(result));
  return result.value as T;
};

export interface RealPosting {
  readonly ats: string;
  readonly full: boolean;
  readonly normalized: NormalizedPosting;
}

const OBSERVED = new Date('2026-12-22T00:00:00Z');
const keyOf = (ats: string, title: string, location: string | null): string => JSON.stringify([ats, title, location]);

export function realNormalizedPostings(): RealPosting[] {
  const fulls: RawPosting[] = [];
  for (const file of ['6180005004', '6203089004', '6231027004', '6235282004', '6247174004', '6251950004', '6283245004']) fulls.push(greenhousePosting(ok(parseGreenhouseDetail(read(`row-d7-samples/detail-${file}.sample.json`))), OBSERVED));
  for (const offer of ok(parseLever(read('row-d8a-samples/list.sample.json')))) fulls.push(leverPosting(offer, OBSERVED));
  for (const job of ok(parseAshby(read('row-d8b-samples/list.sample.json')))) fulls.push(ashbyPosting(job, OBSERVED));
  for (const offer of ok(parseRecruitee(read('row-d8c-samples/list.sample.json')))) fulls.push(recruiteePosting(offer, OBSERVED));
  for (const position of ok(parsePersonio(read('row-d8d-samples/list.sample.xml')))) fulls.push(personioPosting(position, OBSERVED));

  const out: RealPosting[] = fulls.map((raw) => ({ ats: raw.source, full: true, normalized: normalizePosting(raw) }));
  const seen = new Set(fulls.map((raw) => keyOf(raw.source, raw.titleRaw, raw.locationRaw)));
  let n = 0;
  const pair = (ats: string, title: string, location: string | null, locations: string[]): void => {
    const key = keyOf(ats, title, location);
    if (seen.has(key)) return;
    seen.add(key);
    n += 1;
    out.push({
      ats,
      full: false,
      normalized: normalizePosting(
        buildRawPosting(postingInput(n, { source: ats, externalId: `title-${n}`, titleRaw: title, locationRaw: location, locationsRaw: locations, workplaceRaw: null, employmentTypeRaw: null, salaryRaw: null, salary: null, departmentRaw: null, teamRaw: null, descriptionText: `Sample title ${n}.` })),
      ),
    });
  };
  for (const row of JSON.parse(read('row-d7-samples/titles.sample.json')) as { title: string; location?: string }[]) pair('greenhouse', row.title, row.location ?? null, []);
  for (const row of JSON.parse(read('row-d8a-samples/titles.sample.json')) as { text: string; location?: string; all?: string[] }[]) pair('lever', row.text, row.location ?? null, leverLocations(row.all ?? []));
  for (const row of JSON.parse(read('row-d8b-samples/titles.sample.json')) as { title: string; location?: string; secondary?: string[] }[]) pair('ashby', row.title, row.location ?? null, ashbyLocations(row.location ?? null, row.secondary ?? []));
  for (const row of JSON.parse(read('row-d8c-samples/titles.sample.json')) as { title: string; location?: string }[]) pair('recruitee', row.title, row.location ?? null, []);
  return out;
}
