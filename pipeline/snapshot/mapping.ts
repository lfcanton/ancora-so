/**
 * The pure mapping of one `visible_postings` row to the snapshot blobs (row D14a, contract C1; the Lead's decisions of `docs/briefs/row-d14a.md` section 4). No
 * I/O, no clock, no randomness, no environment: the same row, policy and place table give the same result, and every decision that drops or holds out a fact is
 * COUNTED in the `MapCounts` the caller passes (counts only: no URL, no title, no id).
 *
 * Principle 1 ("nothing on screen may be false") is the rule of every branch: a value that is off by policy, below the 0.8 floor, outside its vocabulary table, or
 * not representable in the schema becomes `null` ("Not stated"), never a guess and never a pass-through. A posting that cannot be shown at all (no representable
 * place that is not a remote role, no valid apply link, a role outside the taxonomy) is HELD OUT and counted: it stays in the view, it is not published. A REMOTE
 * posting with no resolvable city is published with `locations: []` (D14c, J144 O1). A non-remote posting with no city ids is published as country-only
 * with `locations: []` and `place_countries` when its countries are publishable (LOC2, J207 O2).
 */
import { REGIONS, type NamedRegion } from '../../lib/filters/index.ts';
import { isVerifiedAhead } from '../../lib/freshness.ts';
import { formatSalary } from '../../lib/job-page/format.ts';
import { slugifyJobTitle } from '../../lib/job-page/slug.ts';
import { regionFromCountry } from '../../lib/region.ts';
import { TAXONOMY, fieldOfRole, type Taxonomy } from '../../lib/taxonomy.ts';
import {
  applyUrlSchema,
  createDetailBlobSchema,
  createResultRowSchema,
  type DetailBlob,
  type DetailLocation,
  type Location,
  type ResultRow,
  type Salary,
} from '../../lib/data/schema.ts';
import { locationKey } from '../clustering/text.ts';
import { EMISSION_FLOOR } from '../fields/confidence.ts';
import { countryName } from '../fields/location/countryTable.ts';
import { Tally, type CutPlace, type CutPolicy, type CutRow } from './types.ts';

/** The field confidence floor of the snapshot: a stored confidence below it hides the value (the rules never emit below it; a model field may). */
export const FIELD_CONFIDENCE_FLOOR = EMISSION_FLOOR;

/** The web vocabulary of the Level filter, one entry per rules value (`SENIORITIES`). A value outside the table is null and counted. */
export const LEVEL_LABELS: Readonly<Record<string, string>> = Object.freeze({
  junior: 'Junior',
  mid: 'Mid',
  senior: 'Senior',
  staff: 'Staff',
  principal: 'Principal',
  manager: 'Manager',
  head: 'Head',
  director_plus: 'Director+',
});

/** The web vocabulary of the Type filter, one entry per rules value (`EMPLOYMENT_TYPES`). */
export const EMPLOYMENT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  internship: 'Internship',
});

/** `remote_regions` keys that name exactly one bucket of the Region filter. `eu`, `emea` and `americas` are wider or other than a bucket and have no entry on purpose. */
export const REMOTE_REGION_LABELS: Readonly<Record<string, NamedRegion>> = Object.freeze({
  europe: 'Europe',
  'north-america': 'North America',
  'latin-america': 'Latin America',
  'asia-pacific': 'Asia-Pacific',
  'middle-east-africa': 'Middle East & Africa',
});

export const REMOTE_ANYWHERE = 'Anywhere';

/** The display names of the ATS keys (`boards.ats`). A key outside the table is shown with its first letter in capitals. */
export const SOURCE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  recruitee: 'Recruitee',
  personio: 'Personio',
});

export const VISA_LABELS: Readonly<Record<string, string | null>> = Object.freeze({ sponsors: 'Sponsors visas', no: 'No sponsorship', not_stated: null });
export const RELOCATION_LABELS: Readonly<Record<string, string | null>> = Object.freeze({ supports: 'Relocation support', no: 'No relocation', not_stated: null });
export const PORTFOLIO_LABELS: Readonly<Record<string, string | null>> = Object.freeze({ required: 'Portfolio required', case_study: 'Portfolio or case study required', not_stated: null });
export const EQUITY_LABELS: Readonly<Record<string, string | null>> = Object.freeze({ offered: 'Equity offered', not_stated: null });

export function sourceLabel(key: string): string {
  return SOURCE_LABELS[key] ?? `${key.slice(0, 1).toUpperCase()}${key.slice(1)}`;
}

/** Every counter of the mapping. Counts only. */
export class MapCounts {
  readonly heldOut = new Tally();
  readonly dropped = new Tally();
  readonly unknown = new Tally();
  readonly remoteFromUnmapped = new Tally(50);
  applyUrlCanonicalised = 0;
  applyFallbackToUrl = 0;
  /** Published country-only postings (no city, not remote, place_countries non-empty). */
  countryOnly = 0;
  constructor() {
    // The held-out reasons the contract names always appear, with 0.
    for (const reason of HELD_OUT_REASONS) this.heldOut.add(reason, 0);
  }
}

/**
 * `noLocation` (D14c, amended by LOC2/J207 O2): a posting with no resolvable city, no publishable country-only place (it has city ids, or its countries are absent,
 * hidden or not alpha-2) and a published work mode that is NOT `remote` (onsite, hybrid, unknown or hidden by policy or confidence): the schema refuses a role with
 * no place and a place is never guessed. A remote posting with no city is published (`locations: []`, W14) and a non-remote one with no city ids and publishable
 * countries is published country-only (`locations: []`, `place_countries`); neither is counted here.
 */
export const HELD_OUT_REASONS = ['noLocation', 'taxonomy', 'noApplyUrl', 'schema', 'receiptAhead'] as const;
export type HeldOutReason = (typeof HELD_OUT_REASONS)[number];

/** One posting with every field resolved to its snapshot value. Internal to the builder: the two projections below are what is published. */
export interface ResolvedPosting {
  readonly id: string;
  readonly cardId: string;
  readonly boardId: string;
  readonly companyId: string;
  readonly company: string;
  readonly logo: string | null;
  readonly title: string;
  readonly role: string;
  readonly field: string;
  readonly level: string | null;
  readonly workMode: 'onsite' | 'hybrid' | 'remote' | null;
  readonly remoteFrom: string | null;
  readonly remoteCountries: readonly string[];
  readonly placeCountries: readonly string[];
  readonly applyUrl: string;
  readonly locations: readonly DetailLocation[];
  readonly salary: Salary | null;
  readonly salaryText: string | null;
  readonly employment: string | null;
  readonly industry: string | null;
  readonly source: string;
  readonly postedAt: string | null;
  readonly postedSource: 'posted' | 'first_seen';
  readonly firstSeenAt: string;
  readonly href: string;
  readonly department: string | null;
  readonly experience: { readonly min: number; readonly max: number | null } | null;
  readonly languages: readonly string[] | null;
  readonly visa: string | null;
  readonly relocation: string | null;
  readonly tools: readonly string[] | null;
  readonly remoteHours: string | null;
  readonly summary: string | null;
  readonly summaryConfident: boolean;
  readonly allowSummary: boolean;
  readonly focusTags: readonly string[] | null;
  readonly keySkills: readonly string[] | null;
  readonly reportsTo: string | null;
  readonly portfolio: string | null;
  readonly interviewProcess: string | null;
  readonly equity: string | null;
  readonly applyBy: string | null;
}

export interface MapContext {
  readonly policy: CutPolicy;
  /** `geo_cities` by `geoname_id`, for the ids the caller found in the rows of the batch. */
  readonly places: ReadonlyMap<number, CutPlace>;
  readonly counts: MapCounts;
  readonly taxonomy?: Taxonomy;
  /** The cut instant in ms. With it, a receipt more than 5:00 AHEAD of the cut is not a verified check (W11, `lib/freshness.ts`, the reader's own rule) and the posting is held out. */
  readonly cutAtMs?: number;
}

/**
 * Whether a field is switched on by `active_policy_version.field_policy`. A flag that is present counts only when it is exactly `true` (anything else, `false`
 * included, is off: fail closed); an ABSENT flag means "on" for the rules fields and "off" for `summary`, which is model-written and stays off until someone turns it on (C6).
 */
export function fieldOn(policy: CutPolicy, key: string, whenAbsent = true): boolean {
  if (!Object.hasOwn(policy.fieldPolicy, key)) return whenAbsent;
  return policy.fieldPolicy[key] === true;
}

/** The stored confidence of a field, or null when `field_meta` has no usable entry for it. */
export function confidenceOf(row: Pick<CutRow, 'fieldMeta'>, key: string): number | null {
  const meta = row.fieldMeta;
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return null;
  const entry = (meta as Record<string, unknown>)[key];
  if (typeof entry !== 'object' || entry === null) return null;
  const confidence = (entry as Record<string, unknown>).confidence;
  return typeof confidence === 'number' && Number.isFinite(confidence) ? confidence : null;
}

/**
 * Whether a field that HAS a value may be published: its policy flag is on and its stored confidence is at least 0.8. A value with no stored confidence cannot
 * be verified and is hidden too. Counts why a value was hidden (`policyOff.<field>`, `lowConfidence.<field>`).
 */
export function publishable(row: Pick<CutRow, 'fieldMeta'>, key: string, ctx: Pick<MapContext, 'policy' | 'counts'>, whenAbsent = true): boolean {
  if (!fieldOn(ctx.policy, key, whenAbsent)) {
    ctx.counts.dropped.add(`policyOff.${key}`);
    return false;
  }
  const confidence = confidenceOf(row, key);
  if (confidence === null || confidence < FIELD_CONFIDENCE_FLOOR) {
    ctx.counts.dropped.add(`lowConfidence.${key}`);
    return false;
  }
  return true;
}

const nonBlank = (value: string | null | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);

function listOrNull(list: readonly string[] | null | undefined): string[] | null {
  if (!Array.isArray(list)) return null;
  const clean = list.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  return clean.length === 0 ? null : clean;
}

/** `Level`, through the table: a value outside it is null and counted in `unknownCounts` (never passed through). */
function tableValue(table: Readonly<Record<string, string | null>>, value: string | null, label: string, counts: MapCounts): string | null {
  if (value === null) return null;
  if (!Object.hasOwn(table, value)) {
    counts.unknown.add(`${label}.${value}`);
    return null;
  }
  return table[value] ?? null;
}

/** (c) Remote from: only an EXACT match; everything wider or mixed is null and counted by key. */
export function remoteFromOf(row: Pick<CutRow, 'remoteRegions' | 'remoteCountries'>, counts: MapCounts): string | null {
  const regions = [...(row.remoteRegions ?? [])];
  const countries = [...(row.remoteCountries ?? [])];
  if (regions.length === 0 && countries.length === 0) return null;
  const first = regions[0];
  if (regions.length === 1 && countries.length === 0 && first !== undefined) {
    if (first === 'worldwide') return REMOTE_ANYWHERE;
    const bucket = REMOTE_REGION_LABELS[first];
    if (bucket !== undefined && REGIONS.includes(bucket)) return bucket;
  }
  const only = countries[0];
  if (regions.length === 0 && countries.length === 1 && only !== undefined) {
    const name = countryName(only);
    if (name !== null) return name;
  }
  counts.remoteFromUnmapped.add([...regions.sort(), ...countries.sort().map((code) => `country:${code}`)].join('+'));
  return null;
}

/** (a) Money: only when min, currency and period are all present and the three are published; a max-only pay is "Not stated". */
function salaryOf(row: CutRow, ctx: MapContext): Salary | null {
  const { salaryMin, salaryMax, salaryCurrency, salaryPeriod } = row;
  if (salaryMin === null && salaryMax === null && salaryCurrency === null && salaryPeriod === null) return null;
  if (!publishable(row, 'salary', ctx)) return null;
  if (salaryMin === null) {
    ctx.counts.dropped.add(salaryMax === null ? 'salaryIncomplete' : 'salaryMaxOnly');
    return null;
  }
  if (salaryCurrency === null || salaryPeriod === null) {
    ctx.counts.dropped.add('salaryIncomplete');
    return null;
  }
  return { min: salaryMin, max: salaryMax, cur: salaryCurrency, per: salaryPeriod as Salary['per'] };
}

/** (b) Locations: the distinct resolved cities of the classification, in the order the rules wrote them. Never a country alone, never a guessed region. */
function locationsOf(row: CutRow, ctx: MapContext): { city: string; country: string; region: NamedRegion }[] {
  const ids = row.cityIds ?? [];
  if (ids.length === 0) return [];
  // The two fields are one location: a city needs its country and the two policy flags say whether either may be shown.
  if (!publishable(row, 'city_ids', ctx) || !publishable(row, 'countries', ctx)) return [];
  const out: { city: string; country: string; region: NamedRegion }[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const place = ctx.places.get(id);
    if (place === undefined || nonBlank(place.name) === null || !/^[A-Z]{2}$/.test(place.country)) {
      ctx.counts.dropped.add('cityUnresolved');
      continue;
    }
    const region = regionFromCountry(place.country);
    if (region === 'all') {
      ctx.counts.dropped.add('countryNoBucket');
      continue;
    }
    const key = `${place.name.toLowerCase()}|${place.country}`;
    if (seen.has(key)) {
      ctx.counts.dropped.add('duplicateLocation');
      continue;
    }
    seen.add(key);
    out.push({ city: place.name, country: place.country, region });
  }
  return out;
}

/** The work mode that may be published: its flag is on, its confidence is at least 0.8 and its value is one of the three of the schema (anything else is null and counted). */
function publishedWorkMode(row: CutRow, ctx: Pick<MapContext, 'policy' | 'counts'>): 'onsite' | 'hybrid' | 'remote' | null {
  if (row.workMode === null || !publishable(row, 'work_mode', ctx)) return null;
  if (row.workMode === 'onsite' || row.workMode === 'hybrid' || row.workMode === 'remote') return row.workMode;
  ctx.counts.unknown.add(`work_mode.${row.workMode}`);
  return null;
}

/** The click-out target of a posting: its own apply link, else its page, through `applyUrlSchema`; a link that only fails the canonical form is canonicalised once. */
export function applyUrlOf(row: Pick<CutRow, 'applyUrl' | 'url'>, counts: MapCounts): string | null {
  const attempt = (value: string | null): { url: string; canonicalised: boolean } | null => {
    if (value === null) return null;
    if (applyUrlSchema.safeParse(value).success) return { url: value, canonicalised: false };
    if (!/^https:\/\//i.test(value)) return null;
    try {
      const canonical = new URL(value).href;
      return applyUrlSchema.safeParse(canonical).success ? { url: canonical, canonicalised: true } : null;
    } catch {
      return null;
    }
  };
  const own = attempt(row.applyUrl);
  if (own !== null) {
    if (own.canonicalised) counts.applyUrlCanonicalised += 1;
    return own.url;
  }
  const page = attempt(row.url);
  if (page === null) return null;
  counts.applyFallbackToUrl += 1;
  if (page.canonicalised) counts.applyUrlCanonicalised += 1;
  return page.url;
}

/** `card_id`, exactly the SQL of `pipeline/clustering/counts.ts` (D9b-5): the cluster key, else `u` plus the posting id. */
export function cardIdOf(row: Pick<CutRow, 'clusterKey' | 'postingId'>): string {
  return row.clusterKey ?? `u${row.postingId}`;
}

export type Resolved = { readonly kind: 'ok'; readonly posting: ResolvedPosting } | { readonly kind: 'held'; readonly reason: HeldOutReason };

/** Resolves every field of a row. Counts every drop; a held-out posting is counted once, in `heldOut`. */
export function resolveRow(row: CutRow, ctx: MapContext): Resolved {
  const taxonomy = ctx.taxonomy ?? TAXONOMY;
  const held = (reason: HeldOutReason): Resolved => {
    ctx.counts.heldOut.add(reason);
    return { kind: 'held', reason };
  };
  // W11 (D14a-1): the writer applies the reader's skew rule, so the rows, the facets and the earliest expiry come from one verified set.
  if (ctx.cutAtMs !== undefined && isVerifiedAhead(row.verifiedAt, ctx.cutAtMs)) return held('receiptAhead');
  const owner = fieldOfRole(row.role, taxonomy);
  if (owner === undefined || owner.key !== row.roleFamily) return held('taxonomy');
  // Order of the reasons: taxonomy, then location, then the click-out link. The location decision needs the published work mode (D14c, J144 O1): a posting with no
  // resolvable city is published only when its work mode is `remote` (`locations: []`, the one empty list the schema allows). Any other mode, or an unknown one, would be
  // a role with no place, which the schema refuses and principle 1 forbids guessing. The early read only DECIDES: it uses a scratch counter, so a posting that is held out
  // leaves no `policyOff`, `lowConfidence` or `unknown` count of its work mode (as before D14c) and a published one is counted once, by the real read below.
  const places = locationsOf(row, ctx);
  const earlyMode = publishedWorkMode(row, { policy: ctx.policy, counts: new MapCounts() });
  let placeCountries: string[] = [];
  if (places.length === 0 && earlyMode !== 'remote') {
    // LOC2 (J207 O2): country-only is only for a posting with NO city ids. With city ids present the countries may have come from the place index (not the text),
    // so a city that cannot be published (flag off, unresolved, no region bucket) holds the posting as noLocation (M1).
    if ((row.cityIds ?? []).length > 0) return held('noLocation');
    const rawCountries = row.countries ?? [];
    if (rawCountries.length === 0) return held('noLocation');
    if (!publishable(row, 'countries', ctx)) return held('noLocation');
    placeCountries = [...new Set(rawCountries.filter((code) => /^[A-Z]{2}$/.test(code)))].sort();
    if (placeCountries.length === 0) return held('noLocation');
  }
  const applyUrl = applyUrlOf(row, ctx.counts);
  if (applyUrl === null) return held('noApplyUrl');
  if (placeCountries.length > 0) ctx.counts.countryOnly += 1;

  const locations: DetailLocation[] = places.map((place) => ({
    ...place,
    loc_key: locationKey(row.postingId, `${place.city}, ${place.country}`) ?? `${row.postingId}:0`,
  }));

  const levelValue = row.seniority !== null && publishable(row, 'seniority', ctx) ? tableValue(LEVEL_LABELS, row.seniority, 'level', ctx.counts) : null;
  const employment = row.employmentType !== null && publishable(row, 'employment_type', ctx) ? tableValue(EMPLOYMENT_LABELS, row.employmentType, 'employment', ctx.counts) : null;
  const safeMode = publishedWorkMode(row, ctx);

  // Remote from needs a published remote work mode and both remote fields to be on and confident (a half of the claim is not shown).
  let remoteFrom: string | null = null;
  let remoteCountries: string[] = [];
  if (safeMode === 'remote') {
    const hasRegions = (row.remoteRegions ?? []).length > 0;
    const hasCountries = (row.remoteCountries ?? []).length > 0;
    const regionsOk = !hasRegions || publishable(row, 'remote_regions', ctx);
    const countriesOk = !hasCountries || publishable(row, 'remote_countries', ctx);
    if (hasCountries && countriesOk) {
      remoteCountries = [...new Set((row.remoteCountries ?? []).filter((code) => /^[A-Z]{2}$/.test(code)))].sort();
    }
    if ((hasRegions || hasCountries) && regionsOk && countriesOk) remoteFrom = remoteFromOf(row, ctx.counts);
  }

  const salary = salaryOf(row, ctx);
  const salaryText = salary === null ? null : formatSalary(salary);

  // Model-written facts (D13): the rules never write them, so today these are null. The same gate applies the day a model does: policy on and confidence at least 0.8.
  const model = <T,>(key: string, present: boolean, value: () => T): T | null => (present && publishable(row, key, ctx) ? value() : null);
  const experience = model('experience', row.experienceMin !== null, () => ({ min: row.experienceMin as number, max: row.experienceMax }));
  const languages = model('languages', listOrNull(row.languages) !== null, () => listOrNull(row.languages));
  const tools = model('tools', listOrNull(row.tools) !== null, () => listOrNull(row.tools));
  const keySkills = model('key_skills', listOrNull(row.keySkills) !== null, () => listOrNull(row.keySkills));
  const focusTags = model('focus_tags', listOrNull(row.focusTags) !== null, () => listOrNull(row.focusTags));
  const remoteHours = model('remote_hours', nonBlank(row.remoteHours) !== null, () => nonBlank(row.remoteHours));
  const reportsTo = model('reports_to', nonBlank(row.reportsTo) !== null, () => nonBlank(row.reportsTo));
  const interviewProcess = model('interview_process', nonBlank(row.interviewProcess) !== null, () => nonBlank(row.interviewProcess));
  const applyBy = model('apply_by', row.applyBy !== null, () => `${row.applyBy}T23:59:59.000Z`);
  const labelled = (key: string, stored: string, table: Readonly<Record<string, string | null>>): string | null => model(key, stored !== 'not_stated', () => tableValue(table, stored, key, ctx.counts));
  const visa = labelled('visa', row.visa, VISA_LABELS);
  const relocation = labelled('relocation', row.relocation, RELOCATION_LABELS);
  const portfolio = labelled('portfolio', row.portfolio, PORTFOLIO_LABELS);
  const equity = labelled('equity', row.equity, EQUITY_LABELS);

  // Summary (J102, C6): off unless the policy flag is on, the source allows it, the text exists and its confidence is at least 0.8.
  const summaryAllowed = row.allowSummary && fieldOn(ctx.policy, 'summary', false);
  let summary: string | null = null;
  let summaryConfident = false;
  if (nonBlank(row.summary) !== null) {
    if (!summaryAllowed) ctx.counts.dropped.add(row.allowSummary ? 'policyOff.summary' : 'sourceNoSummary');
    else if ((confidenceOf(row, 'summary') ?? 0) < FIELD_CONFIDENCE_FLOOR) ctx.counts.dropped.add('lowConfidence.summary');
    else {
      summary = row.summary;
      summaryConfident = true;
    }
  }

  return {
    kind: 'ok',
    posting: {
      id: row.postingId,
      cardId: cardIdOf(row),
      boardId: row.boardId,
      companyId: row.companyId,
      company: row.companyName,
      logo: nonBlank(row.companyLogoPath),
      title: row.title,
      role: row.role,
      field: owner.key,
      level: levelValue,
      workMode: safeMode,
      remoteFrom,
      remoteCountries,
      placeCountries,
      applyUrl,
      locations,
      salary,
      salaryText,
      employment,
      industry: nonBlank(row.companyIndustry),
      source: sourceLabel(row.source),
      postedAt: row.atsPostedAt,
      postedSource: row.atsPostedAt === null ? 'first_seen' : 'posted',
      firstSeenAt: row.firstSeenAt,
      href: `/jobs/${row.postingId}-${slugifyJobTitle(row.title)}`,
      department: nonBlank(row.department),
      experience,
      languages,
      visa,
      relocation,
      tools,
      remoteHours,
      summary,
      summaryConfident,
      allowSummary: summaryAllowed,
      focusTags,
      keySkills,
      reportsTo,
      portfolio,
      interviewProcess,
      equity,
      applyBy,
    },
  };
}

/** The row of the results blob (never carries `apply_url` or `loc_key`: C1). */
export function toResultRow(posting: ResolvedPosting): ResultRow {
  return {
    id: posting.id,
    card_id: posting.cardId,
    company_id: posting.companyId,
    company: posting.company,
    logo: posting.logo,
    title: posting.title,
    role: posting.role,
    field: posting.field,
    level: posting.level,
    work_mode: posting.workMode,
    remote_from: posting.remoteFrom,
    remote_countries: [...posting.remoteCountries],
    place_countries: [...posting.placeCountries],
    locations: posting.locations.map(({ city, country, region }): Location => ({ city, country, region })),
    salary: posting.salary,
    salary_text: posting.salaryText,
    employment: posting.employment,
    industry: posting.industry,
    source: posting.source,
    posted_at: posting.postedAt,
    first_seen_at: posting.firstSeenAt,
    href: posting.href,
  };
}

/** The detail blob: posting facts only, content-addressed by its own canonical bytes (receipts are never embedded: GB-15). */
export function toDetailBlob(posting: ResolvedPosting): DetailBlob {
  return {
    id: posting.id,
    company_id: posting.companyId,
    title: posting.title,
    role: posting.role,
    field: posting.field,
    level: posting.level,
    work_mode: posting.workMode,
    remote_from: posting.remoteFrom,
    remote_countries: [...posting.remoteCountries],
    place_countries: [...posting.placeCountries],
    apply_url: posting.applyUrl,
    locations: posting.locations.map((location) => ({ ...location })),
    salary: posting.salary,
    posted_at: posting.postedAt,
    posted_source: posting.postedSource,
    first_seen_at: posting.firstSeenAt,
    employment: posting.employment,
    department: posting.department,
    source: posting.source,
    experience: posting.experience === null ? null : { min: posting.experience.min, max: posting.experience.max },
    languages: posting.languages === null ? null : [...posting.languages],
    visa: posting.visa,
    relocation: posting.relocation,
    tools: posting.tools === null ? null : [...posting.tools],
    remote_hours: posting.remoteHours,
    summary: posting.summary,
    summary_confident: posting.summaryConfident,
    allow_summary: posting.allowSummary,
    focus_tags: posting.focusTags === null ? null : [...posting.focusTags],
    key_skills: posting.keySkills === null ? null : [...posting.keySkills],
    reports_to: posting.reportsTo,
    portfolio: posting.portfolio,
    interview_process: posting.interviewProcess,
    equity: posting.equity,
    apply_by: posting.applyBy,
  };
}

export type Mapped = { readonly kind: 'published'; readonly result: ResultRow; readonly detail: DetailBlob } | { readonly kind: 'held'; readonly reason: HeldOutReason };

/** Row to blobs, validated by the strict schemas: a posting whose blobs do not parse is held out (`heldOut.schema`), never published and never thrown. */
export function mapRow(row: CutRow, ctx: MapContext): Mapped {
  const resolved = resolveRow(row, ctx);
  if (resolved.kind === 'held') return resolved;
  const taxonomy = ctx.taxonomy ?? TAXONOMY;
  const result = createResultRowSchema(taxonomy).safeParse(toResultRow(resolved.posting));
  const detail = createDetailBlobSchema(taxonomy).safeParse(toDetailBlob(resolved.posting));
  if (!result.success || !detail.success) {
    ctx.counts.heldOut.add('schema');
    return { kind: 'held', reason: 'schema' };
  }
  return { kind: 'published', result: result.data, detail: detail.data };
}
