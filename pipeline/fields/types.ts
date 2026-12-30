/**
 * The shapes and the closed value lists of the field rules (row D10b). Pure: no import at all.
 *
 * Every closed list below is a constant of the database or of the snapshot; the package may not import `db/`, so a test
 * (`types.test.ts`) keeps each one equal to its twin in `db/schema/classifications.ts`. This file imports NOTHING: `workMode.ts` (read by clustering) reaches it and must never reach
 * the place index.
 */
/** IC levels, then management levels (architecture §3). */
export const SENIORITIES = ['junior', 'mid', 'senior', 'staff', 'principal', 'manager', 'head', 'director_plus'] as const;
export const TRACKS = ['ic', 'management', 'not_stated'] as const;
/** The spec's Type filter. `Temporary` and `Freelance` are not here: they are no signal until the founder decides (backlog). */
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship'] as const;
export const WORK_MODES = ['onsite', 'hybrid', 'remote'] as const;
/** `week` is a real period of the feeds (Ashby `1 WEEK`, Recruitee `week`); migration 0008 lets the column hold it. No conversion between periods (backlog 217). */
export const SALARY_PERIODS = ['year', 'month', 'week', 'day', 'hour'] as const;
/** The allowed region of a remote role (research §3 item 4). The containment between them is `regions.ts` `REGION_COVERS`. */
export const REMOTE_REGIONS = ['worldwide', 'europe', 'eu', 'emea', 'north-america', 'latin-america', 'americas', 'asia-pacific', 'middle-east-africa'] as const;
/** Where a fact came from: a structured ATS field, a segment or word of the title, or the text of a location entry. */
export const FACT_SOURCES = ['structured', 'title', 'location'] as const;

export type Seniority = (typeof SENIORITIES)[number];
export type Track = (typeof TRACKS)[number];
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export type WorkMode = (typeof WORK_MODES)[number];
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];
export type RemoteRegion = (typeof REMOTE_REGIONS)[number];
export type FactSource = (typeof FACT_SOURCES)[number];

/** One field value with the confidence and the source that produced it. */
export interface Fact<T> {
  readonly value: T;
  readonly confidence: number;
  readonly source: FactSource;
}

/**
 * The stored columns the rules read. NOT the description (a model input, D13/D25), NOT `salaryRaw` (text pay is never parsed:
 * backlog 214), NOT the department or the team. Any field may hold a value of another type when a JSON column was damaged:
 * every function of the package is total.
 */
export interface FieldInput {
  readonly titleRaw: string;
  readonly locationRaw: string | null;
  readonly locationsRaw: readonly string[];
  readonly workplaceRaw: string | null;
  readonly employmentTypeRaw: string | null;
  readonly salary: { readonly min: number | null; readonly max: number | null; readonly currency: string | null; readonly period: string | null } | null;
  /** The board's company name (a known fact of the board, optional): only used to strip a leading `<company> HQ - ` in a location text. */
  readonly companyName?: string | null;
}

/** Normalised structured pay: a currency of the closed ISO 4217 table, a period of the closed list, whole positive amounts. */
export interface Salary {
  readonly min: number | null;
  readonly max: number | null;
  readonly currency: string;
  readonly period: SalaryPeriod;
}

/** One sub-location of a location entry (a `•`, `|`, `;` or line break splits an entry), in feed order. */
export interface ParsedLocation {
  /** The sub-location text exactly as it stands in the stored entry (trimmed). Never rewritten. */
  readonly raw: string;
  /** The city text as the feed wrote it (markers and the country removed), or null. NOT the index name: `Munich` stays `Munich`. */
  readonly city: string | null;
  /** `geo_cities.geoname_id`, set only when the city was found in the place index inside an unambiguous country. */
  readonly cityId: number | null;
  /** ISO 3166-1 alpha-2, from a trailing country or a unique city; never from a language, a currency, a time zone or the company. */
  readonly countryCode: string | null;
  /** A US state code, a Canadian province code or a United Kingdom nation name; null otherwise. */
  readonly admin: string | null;
  /** The entry carries a remote marker (`Remote`, `Anywhere`, `Home Office`, `Berlin (Remote)`). */
  readonly remote: boolean;
  /** `remote` or `hybrid` when the entry says so itself; `On-site` tails are removed and read as nothing. */
  readonly workMode: 'remote' | 'hybrid' | null;
  /** Filled only when `remote`: the allowed regions this entry names. */
  readonly remoteRegions: readonly RemoteRegion[];
  /** Filled only when `remote`: ISO codes this entry allows (a country, a multi-country phrase such as `DACH`). */
  readonly remoteCountries: readonly string[];
}

export interface RemoteResult {
  readonly regions: readonly RemoteRegion[];
  readonly countries: readonly string[];
}

export interface FieldResult {
  /** A level read from the title; null is "Not stated". */
  readonly seniority: Fact<Seniority> | null;
  /** `management` for manager, head and director_plus; `ic` for the IC levels; `not_stated` without a level. Derived from `seniority`. */
  readonly track: Track;
  readonly employmentType: Fact<EmploymentType> | null;
  readonly workMode: Fact<WorkMode> | null;
  readonly locations: readonly ParsedLocation[];
  /** Distinct non-null `countryCode`s of `locations`, in feed order. */
  readonly countries: readonly string[];
  /** Distinct non-null `cityId`s of `locations`, in feed order. */
  readonly cityIds: readonly number[];
  readonly remote: RemoteResult;
  readonly salary: Salary | null;
  /** Ids of the rules that fired, for debugging and the eval. Never user-facing. */
  readonly rules: readonly string[];
}
