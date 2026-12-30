/**
 * The pure builders of the generation files (row D14a, contract C1): results, receipts, companies, tombstones, known ids, health and the candidate manifest.
 * No I/O, no clock, no randomness. Every list is written in ONE fixed total order and every blob is parsed by the strict schema of `lib/data/schema.ts` before it
 * is returned, so a defect of the builder fails here and never reaches a reader. The facets are computed by the web's OWN `facetsForRows` over the published
 * rows (`lib/data/query.ts`), never re-implemented: the semantics of a count are the reader's by construction.
 */
import { LEVEL_SECTIONS, REGIONS } from '../../lib/filters/index.ts';
import { regionFromCountry } from '../../lib/region.ts';
import { TAXONOMY, TAXONOMY_REVISION, type Taxonomy } from '../../lib/taxonomy.ts';
import { compareResultRows, configuredRoleCatalog, facetsForRows, type CountryOptionDef, type FacetCatalog, type OptionDef } from '../../lib/data/query.ts';
import {
  KNOWN_ID_TTL_MS,
  RECEIPT_TTL_MS,
  companyBlobSchema,
  createManifestSchema,
  createResultsBlobSchema,
  healthRecordSchema,
  receiptsSchema,
  tombstoneBlobSchema,
  type CompanyBlob,
  type HealthRecord,
  type KnownIdEntry,
  type Manifest,
  type Receipts,
  type ResultRow,
  type ResultsBlob,
  type TombstoneBlob,
} from '../../lib/data/schema.ts';
import { countryName } from '../fields/location/countryTable.ts';
import { CADENCE_TIERS, DEFAULT_SCHEDULE_POLICY, type SchedulePolicy } from '../scheduling/policy.ts';
import { EMPLOYMENT_LABELS, REMOTE_ANYWHERE } from './mapping.ts';
import { SnapshotError, type ClosedPosting, type CutBoard, type CutCompany, type DepartedPosting, type GenerationFile, type HealthSource } from './types.ts';

const NOT_STATED = 'Not stated';
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Code point order: no locale, so the same bytes come out on every machine. */
export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Order of decimal ids (`bigint` text, no leading zeros): shorter first, then by digits. */
export const compareIds = (a: string, b: string): number => a.length - b.length || compareText(a, b);

/** Generation file names, by logical name. */
export const FILE_NAMES: Readonly<Record<GenerationFile, string>> = Object.freeze({
  results: 'results.json',
  receipts: 'receipts.json',
  companies: 'companies.json',
  tombstones: 'tombstones.json',
  health: 'health.json',
});
export const CANDIDATE_MANIFEST = 'manifest.candidate.json';
/** The id to detail-hash index of a generation (see `docs/reviews/rows.md` D14a: the schema has no slot for it). */
export const DETAILS_INDEX = 'details-index.json';
/** The policy identity of the cut and the hash of the details index (D14a-2, D14a-4); the C1 manifest schema has no slot for either. */
export const POLICY_FILE = 'policy.json';
export const DETAILS_PREFIX = 'd/';

export const generationPath = (g: number, name: string): string => `g${g}/${name}`;
export const detailPath = (postingId: string, sha256: string): string => `${DETAILS_PREFIX}${postingId}/${sha256}.json`;

// ---------------------------------------------------------------------------------------------------------------------------------------
// results
// ---------------------------------------------------------------------------------------------------------------------------------------

/** The facet catalog of the non-Role filters: only options that at least one published row uses, in a fixed order. Fields and roles come from the configured taxonomy. */
export function catalogForPublished(rows: readonly ResultRow[], taxonomy: Taxonomy = TAXONOMY): FacetCatalog {
  const configured = configuredRoleCatalog(taxonomy);
  const uniqueSorted = (values: Iterable<string>): OptionDef[] => [...new Set(values)].sort(compareText).map((value) => ({ value, label: value }));
  const withNotStated = (options: OptionDef[], anyMissing: boolean): OptionDef[] => (anyMissing ? [...options, { value: NOT_STATED, label: NOT_STATED }] : options);

  const levelOrder = LEVEL_SECTIONS.flatMap((section) => [...section.levels]);
  const levelsPresent = new Set(rows.flatMap((row) => (row.level === null ? [] : [row.level])));
  const levels = withNotStated(
    levelOrder.filter((level) => levelsPresent.has(level)).map((level) => ({ value: level, label: level })),
    rows.some((row) => row.level === null),
  );

  const typesPresent = new Set(rows.flatMap((row) => (row.employment === null ? [] : [row.employment])));
  const types = withNotStated(
    Object.values(EMPLOYMENT_LABELS)
      .filter((label) => typesPresent.has(label))
      .map((label) => ({ value: label, label })),
    rows.some((row) => row.employment === null),
  );

  // A country is an option when a published row has a city in it, lists it as a remote eligibility country (D14c) or names it as a country-only place (LOC2); the web's `catalogForRows` and fixture do the same.
  const countryCodes = [...new Set(rows.flatMap((row) => [...row.locations.map((location) => location.country), ...row.remote_countries, ...row.place_countries]))].sort(compareText);
  const countries: CountryOptionDef[] = countryCodes
    .map((code) => ({ value: code, label: countryName(code) ?? code, region: regionFromCountry(code) }))
    .sort((a, b) => compareText(a.label, b.label) || compareText(a.value, b.value));

  const cityByKey = new Map<string, string>();
  for (const name of rows.flatMap((row) => row.locations.map((location) => location.city)).sort(compareText)) {
    const key = name.toLowerCase();
    if (!cityByKey.has(key)) cityByKey.set(key, name);
  }

  const remoteValues = new Set(rows.filter((row) => row.work_mode === 'remote').map((row) => row.remote_from ?? NOT_STATED));
  const regionRank = (value: string): number => (value === REMOTE_ANYWHERE ? 0 : REGIONS.includes(value as (typeof REGIONS)[number]) ? 1 + REGIONS.indexOf(value as (typeof REGIONS)[number]) : value === NOT_STATED ? 100 : 50);
  const remoteFrom = [...remoteValues].sort((a, b) => regionRank(a) - regionRank(b) || compareText(a, b)).map((value) => ({ value, label: value }));

  return {
    fields: configured.fields,
    roles: configured.roles,
    levels,
    remoteFrom,
    countries,
    cities: [...cityByKey.values()].map((value) => ({ value, label: value })),
    industries: withNotStated(uniqueSorted(rows.flatMap((row) => (row.industry === null ? [] : [row.industry]))), rows.some((row) => row.industry === null)),
    types,
    sources: uniqueSorted(rows.map((row) => row.source)),
  };
}

export interface ResultsInput {
  readonly rows: readonly ResultRow[];
  /** Member id to the id of the board whose receipt governs it. */
  readonly boardOf: ReadonlyMap<string, string>;
  /** Every board id that has a receipt (the boards of the published companies with a healthy fetch). */
  readonly receiptBoards: readonly string[];
  readonly cutAtMs: number;
  readonly taxonomy?: Taxonomy;
}

/** The results blob: rows in the one fixed order of the web (`compareResultRows`), the facets from the web's own pass, the receipts index. */
export function buildResultsBlob(input: ResultsInput): ResultsBlob {
  const taxonomy = input.taxonomy ?? TAXONOMY;
  const rows = [...input.rows].sort(compareResultRows);
  const members: Record<string, string> = {};
  for (const row of rows) {
    const board = input.boardOf.get(row.id);
    if (board === undefined) throw new SnapshotError('invariant', 'a published member has no board');
    members[row.id] = board;
  }
  const facets = facetsForRows(rows, catalogForPublished(rows, taxonomy), input.cutAtMs, { taxonomy });
  // Every row was parsed by the strict row schema when it was mapped; parsing the whole blob again would copy all of them (the result set held twice), so the blob
  // schema checks the rest (facets, receipts index) and the one rule that spans rows (a card belongs to one company, C4) is checked here.
  const companyByCard = new Map<string, string>();
  for (const row of rows) {
    const company = companyByCard.get(row.card_id);
    if (company === undefined) companyByCard.set(row.card_id, row.company_id);
    else if (company !== row.company_id) throw new SnapshotError('invalid_blob', 'a card holds members of two companies');
  }
  const blob = { rows, facets, receipts_index: { boards: [...input.receiptBoards].sort(compareIds), members } };
  const parsed = createResultsBlobSchema(taxonomy).safeParse({ ...blob, rows: [] });
  if (!parsed.success) throw new SnapshotError('invalid_blob', 'the results blob does not parse', { issues: parsed.error.issues.slice(0, 3).map((issue) => issue.path.join('.')) });
  return { ...parsed.data, rows };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// receipts, companies
// ---------------------------------------------------------------------------------------------------------------------------------------

const isoOf = (ms: number): string => new Date(ms).toISOString();

/** `verified_at` is the board's last healthy fetch; `expires_at` is exactly `RECEIPT_TTL_MS` later. Members never differ from their board, so `members` stays `{}`. */
export function buildReceipts(boards: readonly Pick<CutBoard, 'id' | 'lastHealthyFetchAt'>[]): Receipts {
  const out: Record<string, { verified_at: string; expires_at: string }> = {};
  for (const board of [...boards].sort((a, b) => compareIds(a.id, b.id))) {
    if (board.lastHealthyFetchAt === null) continue;
    const verified = Date.parse(board.lastHealthyFetchAt);
    out[board.id] = { verified_at: isoOf(verified), expires_at: isoOf(verified + RECEIPT_TTL_MS) };
  }
  const parsed = receiptsSchema.safeParse({ boards: out, members: {} });
  if (!parsed.success) throw new SnapshotError('invalid_blob', 'the receipts do not parse');
  return parsed.data;
}

/** The cadence text of a board: the nominal cadence of its tier from the scheduling policy ("2 h", "1 d"); null for a tier that is not on a cadence. */
export function cadenceText(tier: string, policy: SchedulePolicy = DEFAULT_SCHEDULE_POLICY): string | null {
  if (tier === 'candidate' || !(CADENCE_TIERS as readonly string[]).includes(tier)) return null;
  const ms = policy.cadenceMs[tier as (typeof CADENCE_TIERS)[number]];
  if (ms % DAY_MS === 0) return `${ms / DAY_MS} d`;
  return `${Math.round((ms / HOUR_MS) * 10) / 10} h`;
}

export function buildCompanies(companies: readonly CutCompany[], boards: readonly CutBoard[], policy: SchedulePolicy = DEFAULT_SCHEDULE_POLICY): CompanyBlob {
  const boardsByCompany = new Map<string, CutBoard[]>();
  for (const board of boards) boardsByCompany.set(board.companyId, [...(boardsByCompany.get(board.companyId) ?? []), board]);
  const entries = [...companies]
    .sort((a, b) => compareIds(a.id, b.id))
    .map((company) => ({
      id: company.id,
      name: company.name,
      logo: company.logoPath,
      country: company.country,
      country_name: company.country === null ? null : countryName(company.country),
      website: company.website,
      industry: company.industry,
      founded: company.founded,
      headquarters: company.hq,
      size: company.sizeBand,
      size_year: null,
      boards: (boardsByCompany.get(company.id) ?? [])
        .sort((a, b) => compareIds(a.id, b.id))
        .map((board) => ({ id: board.id, ats: board.ats, tier: board.tier, cadence: cadenceText(board.tier, policy) })),
    }));
  const parsed = companyBlobSchema.safeParse({ companies: entries });
  if (!parsed.success) throw new SnapshotError('invalid_blob', 'the companies do not parse', { issues: parsed.error.issues.slice(0, 3).map((issue) => issue.path.join('.')) });
  return parsed.data;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// tombstones and the known-id index
// ---------------------------------------------------------------------------------------------------------------------------------------

export const SIMILAR_IDS_MAX = 5;
export const KNOWN_IDS_MAX = 5000;

/** Closed postings of the last 7 days that are not published now (a reopened posting is open and never here). `similar_ids`: published members of the same company and role, ascending, at most 5. */
export function buildTombstones(closed: readonly ClosedPosting[], published: readonly ResultRow[]): TombstoneBlob {
  const publishedIds = new Set(published.map((row) => row.id));
  const byCompanyRole = new Map<string, string[]>();
  for (const row of published) {
    const key = `${row.company_id}\u0000${row.role}`;
    byCompanyRole.set(key, [...(byCompanyRole.get(key) ?? []), row.id]);
  }
  const entries = closed
    .filter((posting) => !publishedIds.has(posting.id))
    .map((posting) => ({
      id: posting.id,
      company_id: posting.companyId,
      title: posting.title,
      company: posting.companyName,
      closed_at: posting.closedAt,
      similar_ids: posting.role === null ? [] : (byCompanyRole.get(`${posting.companyId}\u0000${posting.role}`) ?? []).sort(compareIds).slice(0, SIMILAR_IDS_MAX),
    }))
    .sort((a, b) => compareText(b.closed_at, a.closed_at) || compareIds(a.id, b.id));
  const parsed = tombstoneBlobSchema.safeParse({ entries });
  if (!parsed.success) throw new SnapshotError('invalid_blob', 'the tombstones do not parse');
  return parsed.data;
}

export interface KnownIdsInput {
  /** Ids of the previous generation's results. */
  readonly previousIds: Iterable<string>;
  /** The previous generation's known-id entries (carried while they are younger than 7 days). */
  readonly previousEntries: readonly KnownIdEntry[];
  readonly publishedIds: ReadonlySet<string>;
  /** What the cut knows of every candidate id (`previousIds` and the carried ones that are not published). */
  readonly departed: ReadonlyMap<string, DepartedPosting>;
  readonly cutAt: string;
  readonly cap?: number;
}

export interface KnownIdsResult {
  readonly entries: KnownIdEntry[];
  readonly overCap: number;
  readonly unresolved: number;
}

/**
 * The bounded known-ID index (C1): ids that left the view in the last 7 days, `closed` (with `closed_at`) when the posting is closed, else `unavailable`. An id that
 * was in the previous generation's results and is not now is new; an id already in the previous index stays until 7 days after it left. At most `cap` entries: the
 * oldest `left_at` drop first and are counted. An id the database no longer knows cannot be told apart from a wrong one and is left out (counted as unresolved).
 */
export function buildKnownIds(input: KnownIdsInput): KnownIdsResult {
  const cutMs = Date.parse(input.cutAt);
  const cap = input.cap ?? KNOWN_IDS_MAX;
  const inWindow = (leftMs: number): boolean => leftMs <= cutMs && cutMs - leftMs <= KNOWN_ID_TTL_MS;
  const previousByLeft = new Map(input.previousEntries.map((entry) => [entry.id, entry]));
  const out = new Map<string, KnownIdEntry>();
  let unresolved = 0;

  const consider = (id: string, carried: KnownIdEntry | undefined): void => {
    if (input.publishedIds.has(id) || out.has(id)) return;
    const info = input.departed.get(id);
    if (info === undefined) {
      unresolved += 1;
      return;
    }
    if (info.lifecycle === 'closed' && info.closedAt !== null) {
      const leftMs = Math.min(Date.parse(info.closedAt), cutMs);
      if (!inWindow(leftMs)) return;
      out.set(id, { id, state: 'closed', left_at: isoOf(leftMs), closed_at: info.closedAt, last_checked_at: null });
      return;
    }
    const leftMs = carried === undefined ? cutMs : Date.parse(carried.left_at);
    if (!inWindow(leftMs)) return;
    out.set(id, { id, state: 'unavailable', left_at: isoOf(leftMs), closed_at: null, last_checked_at: info.lastHealthyFetchAt === null ? null : isoOf(Date.parse(info.lastHealthyFetchAt)) });
  };

  for (const id of input.previousIds) consider(id, previousByLeft.get(id));
  for (const entry of input.previousEntries) consider(entry.id, entry);

  const sorted = [...out.values()].sort((a, b) => compareText(a.left_at, b.left_at) || compareIds(a.id, b.id));
  const overCap = Math.max(0, sorted.length - cap);
  return { entries: sorted.slice(overCap), overCap, unresolved };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// health, manifest
// ---------------------------------------------------------------------------------------------------------------------------------------

/** Counters no stored data supports (named, never silent): the builder reports each as `unknownCounts.health.<name>`. */
export const UNSUPPORTED_HEALTH_COUNTERS = ['schema_errors', 'stale_removals', 'recovery_signal'] as const;

export function buildHealth(sources: readonly HealthSource[]): HealthRecord {
  const record: Record<string, unknown> = {};
  for (const source of [...sources].sort((a, b) => compareText(a.source, b.source))) {
    record[source.source] = {
      boards_active: source.boardsActive,
      boards_healthy: source.boardsHealthy,
      oldest_active_receipt_at: source.oldestActiveReceiptAt === null ? null : isoOf(Date.parse(source.oldestActiveReceiptAt)),
      count_429: source.count429,
      robots_blocked: source.robotsBlocked,
      schema_errors: 0,
      stale_removals: 0,
      recovery_signal: false,
    };
  }
  const parsed = healthRecordSchema.safeParse({ sources: record });
  if (!parsed.success) throw new SnapshotError('invalid_blob', 'the health record does not parse');
  return parsed.data;
}

export interface ManifestInput {
  readonly g: number;
  readonly cutAt: string;
  readonly hashes: Readonly<Record<GenerationFile, string>>;
  readonly knownIds: readonly KnownIdEntry[];
  readonly taxonomy?: Taxonomy;
}

/** The manifest the pointer WILL be (`manifest.candidate.json`): the reader pointer `manifest.json` is D14b's. */
export function buildManifest(input: ManifestInput): Manifest {
  const taxonomy = input.taxonomy ?? TAXONOMY;
  const entry = (name: GenerationFile) => ({ path: generationPath(input.g, FILE_NAMES[name]), sha256: input.hashes[name] });
  const parsed = createManifestSchema(taxonomy).safeParse({
    generation: input.g,
    cut_at: input.cutAt,
    taxonomy_revision: taxonomy.revision ?? TAXONOMY_REVISION,
    pointer: {
      results: entry('results'),
      receipts: entry('receipts'),
      companies: entry('companies'),
      tombstones: entry('tombstones'),
      health: entry('health'),
      details_prefix: DETAILS_PREFIX,
    },
    known_ids: input.knownIds,
  });
  if (!parsed.success) throw new SnapshotError('invalid_blob', 'the manifest does not parse', { issues: parsed.error.issues.slice(0, 3).map((issue) => issue.path.join('.')) });
  return parsed.data;
}
