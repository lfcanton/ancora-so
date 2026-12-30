/**
 * `toClassification` (row D10c, contract C6): the pure mapper from one posting's stored inputs to what a rules sweep writes. It runs the two
 * rule packages (`classifyRole`, `classifyFields`) and shapes their results into the columns of `classifications` (or into the marker of
 * `classification_negatives`). No I/O, no clock (it takes none: the row carries no instant, the database stamps `created_at`), no randomness,
 * no model, no spend. Deterministic: the same posting and the same place index give an equal, FRESH result every call (nothing it returns is
 * shared with an earlier call or with the rule tables).
 *
 * Three outcomes, by the role decision (D10a):
 *   - `in_scope`     -> `classified`: `status 'classified'`, role family, role and the rules' confidence (0.85 loose to 1).
 *   - `uncertain`    -> `pending`: `status 'pending'`, NO role, `role_confidence` NULL. The rules' confidence of an uncertain result is below
 *                       0.8 and is NOT stored: it must never become a visibility signal, and the model (D13) adds the role later.
 *   - `out_of_scope` -> `negative`: NO `classifications` row; only the marker `{ inputHash }`. No field value is computed for it.
 *
 * The field columns come from `classifyFields` and are written for `classified` AND `pending` rows (they do not depend on the role), so the
 * model only adds the role. A list with no entry is NULL ("Not stated", principle 1), never `{}`. `field_meta` holds, for every field that has
 * a value, `{ source: 'rule', confidence, via, rules }` (`rules` = the ids of that field only, by `FIELD_RULE_PREFIXES`) and, for a classified row,
 * `role: { source: 'rule', confidence, rules }`. Every column the rules do not produce keeps its schema default: the row has no such key.
 *
 * Pure: imports the two rule packages and nothing else.
 */
import { classifyRole } from '../classifier/classify.ts';
import type { RoleResult } from '../classifier/types.ts';
import { classifyFields } from '../fields/classify.ts';
import { CONFIDENCE_LOCATION, CONFIDENCE_STRUCTURED, CONFIDENCE_TITLE } from '../fields/confidence.ts';
import type { PlaceIndex } from '../fields/places/index.ts';
import type { FactSource, FieldInput, FieldResult, Track } from '../fields/types.ts';
import { FIELD_POLICY_FIELDS, type FieldPolicyField } from './fieldPolicy.ts';

/** The columns of `postings` the rules read, plus the hash the answer is computed from (never `desc_excerpt`). */
export interface RolloutPosting {
  readonly titleRaw: string;
  readonly departmentRaw: string | null;
  readonly teamRaw: string | null;
  readonly locationRaw: string | null;
  readonly locationsRaw: readonly string[];
  readonly workplaceRaw: string | null;
  readonly employmentTypeRaw: string | null;
  readonly salary: FieldInput['salary'];
  readonly inputHash: string;
  /** The board's company name, passed to the location rules for the `<company> HQ - ` prefix. */
  readonly companyName?: string | null;
}

/** One entry of `field_meta`: which field, from where, how sure, by which rules. */
export interface FieldMetaEntry {
  readonly source: 'rule';
  readonly confidence: number;
  readonly via?: FactSource;
  readonly rules: readonly string[];
}

export type FieldMeta = Readonly<Partial<Record<FieldPolicyField | 'role', FieldMetaEntry>>>;

/** The columns of one `classifications` row a rules sweep writes (camel-case twin of the table; any column not named keeps its default). */
export interface ClassificationRow {
  readonly inputHash: string;
  readonly status: 'classified' | 'pending';
  readonly roleFamily: string | null;
  readonly role: string | null;
  /** NULL for a pending row. */
  readonly roleConfidence: number | null;
  readonly track: Track;
  readonly seniority: string | null;
  readonly employmentType: string | null;
  readonly workMode: string | null;
  readonly remoteRegions: readonly string[] | null;
  readonly remoteCountries: readonly string[] | null;
  readonly countries: readonly string[] | null;
  readonly cityIds: readonly number[] | null;
  readonly salaryMin: number | null;
  readonly salaryMax: number | null;
  readonly salaryCurrency: string | null;
  readonly salaryPeriod: string | null;
  readonly fieldMeta: FieldMeta;
  /** Always 0: a rules classification costs nothing. */
  readonly costUsd: 0;
  /** Always null: per-family facts are the model's (D13). */
  readonly familyFacts: null;
}

/** The marker of an `out_of_scope` posting. */
export interface NegativeRow {
  readonly inputHash: string;
}

export type Mapped =
  | { readonly kind: 'classified'; readonly row: ClassificationRow }
  | { readonly kind: 'pending'; readonly row: ClassificationRow }
  | { readonly kind: 'negative'; readonly row: NegativeRow };

/**
 * Which rule ids belong to which field of `field_meta`. The rules package returns ONE flat list of ids; the prefix of an id names the
 * field that fired it (`seniority.*`, `employment.*`, `workmode.*` and the `conflict.*` ids of the work mode, `location.*` and `limit.*`,
 * `salary.*`). The remote region and countries depend on the work mode and on the remote entries of the locations, so they carry both
 * families. An id of no known prefix is attributed to no field (the test over every real record proves there is none).
 */
export const FIELD_RULE_PREFIXES: Readonly<Record<Exclude<FieldPolicyField, 'summary'>, readonly string[]>> = Object.freeze({
  seniority: ['seniority.'],
  track: ['seniority.'],
  employment_type: ['employment.', 'conflict.employment.'],
  work_mode: ['workmode.', 'conflict.title', 'conflict.location'],
  remote_regions: ['location.remote', 'workmode.', 'conflict.title', 'conflict.location'],
  remote_countries: ['location.remote', 'workmode.', 'conflict.title', 'conflict.location'],
  countries: ['location.country', 'limit.'],
  city_ids: ['location.city', 'limit.'],
  salary: ['salary.'],
});

/** The ids of one field, in the order the rules fired them, each once. */
export function rulesOf(field: keyof typeof FIELD_RULE_PREFIXES, ids: readonly string[]): string[] {
  const prefixes = FIELD_RULE_PREFIXES[field];
  const out: string[] = [];
  for (const id of ids) if (!out.includes(id) && prefixes.some((prefix) => id.startsWith(prefix))) out.push(id);
  return out;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const listOrNull = <T,>(list: readonly T[]): T[] | null => (list.length === 0 ? null : [...list]);

/** The field columns and the `field_meta` entries of a `FieldResult` (shared by the classified and the pending row). */
function fieldColumns(result: FieldResult): Omit<ClassificationRow, 'inputHash' | 'status' | 'roleFamily' | 'role' | 'roleConfidence' | 'costUsd' | 'familyFacts' | 'fieldMeta'> & { meta: Partial<Record<FieldPolicyField, FieldMetaEntry>> } {
  const meta: Partial<Record<FieldPolicyField, FieldMetaEntry>> = {};
  const ids = result.rules;
  if (result.seniority !== null) {
    meta.seniority = { source: 'rule', confidence: result.seniority.confidence, via: result.seniority.source, rules: rulesOf('seniority', ids) };
    meta.track = { source: 'rule', confidence: result.seniority.confidence, via: result.seniority.source, rules: rulesOf('track', ids) };
  }
  if (result.employmentType !== null) meta.employment_type = { source: 'rule', confidence: result.employmentType.confidence, via: result.employmentType.source, rules: rulesOf('employment_type', ids) };
  if (result.workMode !== null) meta.work_mode = { source: 'rule', confidence: result.workMode.confidence, via: result.workMode.source, rules: rulesOf('work_mode', ids) };
  // The remote region and countries come from the remote entries of the locations (0.85) and, for a remote title, from the title (0.9). `via` says which source
  // the value actually has: `title` only when NO value comes from a location entry (a mix takes the weaker source, `location`: never an overstatement, principle 1).
  const fromLocations = (pick: (location: FieldResult['locations'][number]) => readonly string[]): Set<string> => new Set(result.locations.filter((location) => location.remote).flatMap((location) => [...pick(location)]));
  const viaOf = (values: readonly string[], located: Set<string>): { confidence: number; via: FactSource } =>
    values.some((value) => located.has(value)) ? { confidence: CONFIDENCE_LOCATION, via: 'location' } : { confidence: CONFIDENCE_TITLE, via: 'title' };
  const remoteEntry = (field: 'remote_regions' | 'remote_countries', values: readonly string[], located: Set<string>): FieldMetaEntry => {
    const { confidence, via } = viaOf(values, located);
    // A value read from the title is not explained by the location rules: only the work-mode ids are kept for it.
    return { source: 'rule', confidence, via, rules: rulesOf(field, ids).filter((id) => via === 'location' || !id.startsWith('location.')) };
  };
  if (result.remote.regions.length > 0) meta.remote_regions = remoteEntry('remote_regions', result.remote.regions, fromLocations((location) => location.remoteRegions));
  if (result.remote.countries.length > 0) meta.remote_countries = remoteEntry('remote_countries', result.remote.countries, fromLocations((location) => location.remoteCountries));
  if (result.countries.length > 0) meta.countries = { source: 'rule', confidence: CONFIDENCE_LOCATION, via: 'location', rules: rulesOf('countries', ids) };
  if (result.cityIds.length > 0) meta.city_ids = { source: 'rule', confidence: CONFIDENCE_LOCATION, via: 'location', rules: rulesOf('city_ids', ids) };
  if (result.salary !== null) meta.salary = { source: 'rule', confidence: CONFIDENCE_STRUCTURED, via: 'structured', rules: rulesOf('salary', ids) };
  return {
    track: result.track,
    seniority: result.seniority?.value ?? null,
    employmentType: result.employmentType?.value ?? null,
    workMode: result.workMode?.value ?? null,
    remoteRegions: listOrNull(result.remote.regions),
    remoteCountries: listOrNull(result.remote.countries),
    countries: listOrNull(result.countries),
    cityIds: listOrNull(result.cityIds),
    salaryMin: result.salary?.min ?? null,
    salaryMax: result.salary?.max ?? null,
    salaryCurrency: result.salary?.currency ?? null,
    salaryPeriod: result.salary?.period ?? null,
    meta,
  };
}

function freezeMeta(meta: Record<string, FieldMetaEntry>): FieldMeta {
  const out: Record<string, FieldMetaEntry> = {};
  for (const key of Object.keys(meta)) {
    const entry = meta[key] as FieldMetaEntry;
    out[key] = Object.freeze({ ...entry, rules: Object.freeze([...entry.rules]) });
  }
  return Object.freeze(out) as FieldMeta;
}

/** Every key a field policy can name must be a key the mapper may write: checked by the test, kept here as the one list of keys of `meta`. */
export const FIELD_META_KEYS: readonly FieldPolicyField[] = FIELD_POLICY_FIELDS.filter((field) => field !== 'summary');

export function toClassification(posting: RolloutPosting, places: PlaceIndex): Mapped {
  const role: RoleResult = classifyRole({ titleRaw: posting.titleRaw, departmentRaw: posting.departmentRaw, teamRaw: posting.teamRaw });
  if (role.decision === 'out_of_scope') return Object.freeze({ kind: 'negative' as const, row: Object.freeze({ inputHash: posting.inputHash }) });

  const fields = fieldColumns(
    classifyFields(
      {
        titleRaw: posting.titleRaw,
        locationRaw: posting.locationRaw,
        locationsRaw: posting.locationsRaw,
        workplaceRaw: posting.workplaceRaw,
        employmentTypeRaw: posting.employmentTypeRaw,
        salary: posting.salary,
        companyName: posting.companyName ?? null,
      },
      places,
    ),
  );
  const { meta, ...columns } = fields;
  const base = { inputHash: posting.inputHash, ...columns, costUsd: 0 as const, familyFacts: null };

  if (role.decision === 'in_scope' && role.family !== null && role.role !== null) {
    const confidence = round3(role.confidence);
    const row: ClassificationRow = Object.freeze({
      ...base,
      status: 'classified' as const,
      roleFamily: role.family,
      role: role.role,
      roleConfidence: confidence,
      fieldMeta: freezeMeta({ role: { source: 'rule', confidence, rules: [...role.rules] }, ...meta }),
    });
    return Object.freeze({ kind: 'classified' as const, row });
  }
  // `uncertain` (and, defensively, an in_scope result without a role, which the classifier never returns): pending, no role, no confidence.
  const row: ClassificationRow = Object.freeze({
    ...base,
    status: 'pending' as const,
    roleFamily: null,
    role: null,
    roleConfidence: null,
    fieldMeta: freezeMeta({ ...meta }),
  });
  return Object.freeze({ kind: 'pending' as const, row });
}
