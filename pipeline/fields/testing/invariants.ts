/** The invariants of row D10b, as a pure checker the tests call on every result (no test framework here). */
import { EMISSION_FLOOR } from '../confidence.ts';
import { EMPLOYMENT_TYPES, FACT_SOURCES, REMOTE_REGIONS, SALARY_PERIODS, SENIORITIES, TRACKS, WORK_MODES, type Fact, type FieldResult } from '../types.ts';

const isCode = (value: unknown): boolean => typeof value === 'string' && /^[A-Z]{2}$/u.test(value);

function factProblems<T>(name: string, fact: Fact<T> | null, allowed: readonly T[]): string[] {
  if (fact === null) return [];
  const problems: string[] = [];
  if (!allowed.includes(fact.value)) problems.push(`${name}: value ${String(fact.value)} is not in the closed list`);
  if (!Number.isFinite(fact.confidence) || fact.confidence < EMISSION_FLOOR || fact.confidence > 1) problems.push(`${name}: confidence ${fact.confidence} is outside [${EMISSION_FLOOR}, 1]`);
  if (!(FACT_SOURCES as readonly string[]).includes(fact.source)) problems.push(`${name}: source ${fact.source}`);
  return problems;
}

/** What is wrong with a result, in words; empty when it satisfies every invariant. */
export function invariantProblems(result: FieldResult): string[] {
  const problems: string[] = [];
  problems.push(...factProblems('seniority', result.seniority, SENIORITIES));
  problems.push(...factProblems('employmentType', result.employmentType, EMPLOYMENT_TYPES));
  problems.push(...factProblems('workMode', result.workMode, WORK_MODES));
  if (result.seniority !== null && result.seniority.source !== 'title') problems.push('seniority is read from the title only');
  if (!(TRACKS as readonly string[]).includes(result.track)) problems.push(`track ${result.track}`);
  const level = result.seniority?.value ?? null;
  const expectedTrack = level === null ? 'not_stated' : ['manager', 'head', 'director_plus'].includes(level) ? 'management' : 'ic';
  if (result.track !== expectedTrack) problems.push(`track ${result.track} does not follow the level ${String(level)}`);
  if (!Array.isArray(result.rules) || !result.rules.every((rule) => typeof rule === 'string' && rule !== '')) problems.push('rules is not a list of strings');
  const countries = result.countries;
  if (!countries.every(isCode)) problems.push('a country is not an ISO alpha-2 code');
  if (new Set(countries).size !== countries.length) problems.push('countries repeat');
  if (new Set(result.cityIds).size !== result.cityIds.length) problems.push('cityIds repeat');
  if (!result.cityIds.every((id) => Number.isSafeInteger(id) && id > 0)) problems.push('a city id is not a positive integer');
  const fromLocations = [...new Set(result.locations.map((location) => location.countryCode).filter((code): code is string => code !== null))];
  if (JSON.stringify(fromLocations) !== JSON.stringify(countries)) problems.push('countries are not the distinct country codes of the locations, in order');
  const ids = [...new Set(result.locations.map((location) => location.cityId).filter((id): id is number => id !== null))];
  if (JSON.stringify(ids) !== JSON.stringify(result.cityIds)) problems.push('cityIds are not the distinct city ids of the locations, in order');
  for (const location of result.locations) {
    if (typeof location.raw !== 'string') problems.push('a location has no raw text');
    if (location.cityId !== null && location.countryCode === null) problems.push(`city id ${location.cityId} without a country`);
    if (location.cityId !== null && location.city === null) problems.push(`city id ${location.cityId} without a city text`);
    if (location.countryCode !== null && !isCode(location.countryCode)) problems.push(`country ${location.countryCode}`);
    if (location.remote !== (location.workMode === 'remote')) problems.push('remote does not follow the work mode of the entry');
    if (!location.remote && (location.remoteRegions.length > 0 || location.remoteCountries.length > 0)) problems.push('a non-remote entry carries remote regions or countries');
    if (!location.remoteRegions.every((region) => (REMOTE_REGIONS as readonly string[]).includes(region))) problems.push('a remote region is not in the closed list');
    if (!location.remoteCountries.every(isCode)) problems.push('a remote country is not an ISO alpha-2 code');
  }
  if (!result.remote.regions.every((region) => (REMOTE_REGIONS as readonly string[]).includes(region))) problems.push('remote.regions holds a value outside the closed list');
  if (!result.remote.countries.every(isCode)) problems.push('remote.countries holds a non-ISO value');
  if (new Set(result.remote.regions).size !== result.remote.regions.length || new Set(result.remote.countries).size !== result.remote.countries.length) problems.push('remote repeats');
  const mode = result.workMode?.value ?? null;
  if ((mode === 'hybrid' || mode === 'onsite') && (result.remote.regions.length > 0 || result.remote.countries.length > 0)) problems.push('a hybrid or onsite posting has remote regions or countries');
  const salary = result.salary;
  if (salary !== null) {
    if (!/^[A-Z]{3}$/u.test(salary.currency)) problems.push('salary currency');
    if (!(SALARY_PERIODS as readonly string[]).includes(salary.period)) problems.push('salary period');
    if (salary.min === null && salary.max === null) problems.push('salary without an amount');
    for (const amount of [salary.min, salary.max]) if (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0 || amount > 2_147_483_647)) problems.push(`salary amount ${amount}`);
    if (salary.min !== null && salary.max !== null && salary.min > salary.max) problems.push('salary min above max');
  }
  return problems;
}
