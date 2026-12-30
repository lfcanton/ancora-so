/**
 * `classifyFields` (row D10b): the rules for every field of a posting that is not its role. Pure, total and deterministic: no I/O, no clock, no randomness, no `pg`, no
 * import outside `pipeline/fields/`. It reads the stored columns of `FieldInput` only (never the description, never `salaryRaw`, never the department or the team) and the place
 * index it is given; it returns a FRESH, frozen result on every call (no shared mutable state).
 *
 * A rule emits a value only when it is confident, otherwise `null` ("Not stated", principle 1). The confidence of a value depends only on its source (`confidence.ts`); the
 * visibility threshold of a field is `field_policy` and the snapshot builder (D14a), never this package.
 *
 * Family-neutral (J17): nothing here names a role family. Seniority, work mode and location apply to every posting.
 */
import { classifyEmployment } from './employment.ts';
import { classifySalary } from './salary.ts';
import { classifySeniority, trackOf } from './seniority.ts';
import { locationEntries, workModeDetail } from './workMode.ts';
import { parseLocations } from './location/parse.ts';
import type { PlaceIndex } from './places/index.ts';
import type { FieldInput, FieldResult, ParsedLocation, RemoteRegion } from './types.ts';

const get = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined);

function freezeLocation(location: ParsedLocation): ParsedLocation {
  return Object.freeze({ ...location, remoteRegions: Object.freeze([...location.remoteRegions]), remoteCountries: Object.freeze([...location.remoteCountries]) });
}

/** The result of every field for one posting. `places` is the place index (`buildPlaceIndex` over `places/cities.tsv`). */
export function classifyFields(input: FieldInput, places: PlaceIndex): FieldResult {
  const titleRaw = get(input, 'titleRaw');
  const locationRaw = get(input, 'locationRaw');
  const locationsRaw = get(input, 'locationsRaw');
  const workplaceRaw = get(input, 'workplaceRaw');
  const employmentTypeRaw = get(input, 'employmentTypeRaw');
  const salaryIn = get(input, 'salary');
  const companyName = get(input, 'companyName');

  const rules: string[] = [];
  const seniority = classifySeniority(titleRaw);
  rules.push(...seniority.rules);
  const employment = classifyEmployment(employmentTypeRaw, titleRaw);
  rules.push(...employment.rules);
  const mode = workModeDetail({
    titleRaw: typeof titleRaw === 'string' ? titleRaw : '',
    locationRaw: typeof locationRaw === 'string' ? locationRaw : null,
    locationsRaw: Array.isArray(locationsRaw) ? (locationsRaw as string[]) : [],
    workplaceRaw: typeof workplaceRaw === 'string' ? workplaceRaw : null,
  });
  rules.push(...mode.rules);

  const parsed = parseLocations(locationEntries(locationRaw, locationsRaw), places, typeof companyName === 'string' ? companyName : null);
  rules.push(...parsed.rules);
  const locations = parsed.locations.map(freezeLocation);
  const countries: string[] = [];
  const cityIds: number[] = [];
  for (const location of locations) {
    if (location.countryCode !== null && !countries.includes(location.countryCode)) countries.push(location.countryCode);
    if (location.cityId !== null && !cityIds.includes(location.cityId)) cityIds.push(location.cityId);
  }
  if (countries.length > 0) rules.push('location.country');
  if (cityIds.length > 0) rules.push('location.city');
  if (locations.some((location) => location.remote)) rules.push('location.remote');

  // Remote region and countries: the union over the entries that are themselves remote, plus what a remote title segment names. A hybrid or onsite posting has none.
  const regions: RemoteRegion[] = [];
  const remoteCountries: string[] = [];
  const modeValue = mode.fact?.value ?? null;
  if (modeValue !== 'hybrid' && modeValue !== 'onsite') {
    const take = (listRegions: readonly RemoteRegion[], listCountries: readonly string[]): void => {
      for (const region of listRegions) if (!regions.includes(region)) regions.push(region);
      for (const country of listCountries) if (!remoteCountries.includes(country)) remoteCountries.push(country);
    };
    for (const location of locations) if (location.remote) take(location.remoteRegions, location.remoteCountries);
    if (modeValue === 'remote' && mode.title !== null) take(mode.title.regions, mode.title.countries);
  }

  const salary = classifySalary(salaryIn);
  rules.push(...salary.rules);

  return Object.freeze({
    seniority: seniority.fact === null ? null : Object.freeze({ ...seniority.fact }),
    track: trackOf(seniority.fact?.value ?? null),
    employmentType: employment.fact === null ? null : Object.freeze({ ...employment.fact }),
    workMode: mode.fact === null ? null : Object.freeze({ ...mode.fact }),
    locations: Object.freeze(locations),
    countries: Object.freeze(countries),
    cityIds: Object.freeze(cityIds),
    remote: Object.freeze({ regions: Object.freeze(regions), countries: Object.freeze(remoteCountries) }),
    salary: salary.salary === null ? null : Object.freeze({ ...salary.salary }),
    rules: Object.freeze(rules),
  });
}
