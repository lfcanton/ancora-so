/** The field rules (row D10b, label `FIELD_RULES_VERSION`). Pure: see `classify.ts`. */
export { classifyFields } from './classify.ts';
export { CONFIDENCE_LOCATION, CONFIDENCE_STRUCTURED, CONFIDENCE_TITLE, EMISSION_FLOOR } from './confidence.ts';
export { classifyEmployment } from './employment.ts';
export { classifySalary } from './salary.ts';
export { classifySeniority, resolveLevels, trackOf } from './seniority.ts';
export { classifyWorkMode, workModeDetail } from './workMode.ts';
export { parseLocations, parseSubLocation } from './location/parse.ts';
export { REGION_COVERS, regionCovers } from './location/regions.ts';
export { buildPlaceIndex, lookupPlace } from './places/index.ts';
export type { PlaceIndex } from './places/index.ts';
export { parseCitiesTsv } from './places/parse.ts';
export {
  EMPLOYMENT_TYPES,
  FACT_SOURCES,
  REMOTE_REGIONS,
  SALARY_PERIODS,
  SENIORITIES,
  TRACKS,
  WORK_MODES,
  type EmploymentType,
  type Fact,
  type FieldInput,
  type FieldResult,
  type ParsedLocation,
  type RemoteRegion,
  type RemoteResult,
  type Salary,
  type SalaryPeriod,
  type Seniority,
  type Track,
  type WorkMode,
} from './types.ts';
export { FIELD_RULES_VERSION } from './version.ts';
