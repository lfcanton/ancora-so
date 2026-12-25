/**
 * Fixture data source (W1).
 *
 * The only module that knows the sample shape (`lib/data/fixtures/sample.ts`).
 * It derives C1 snapshot blobs from the fictional sample, parses every blob
 * through the zod schema at module load (a schema violation fails loudly) and
 * exports a fixed clock so tests are deterministic. The e2e test server may
 * offset that clock with `JB_FIXTURE_NOW` (read only here) to prove the suite
 * does not depend on the calendar; production never sets it. W10 replaces
 * this module with the Blob snapshot reader.
 */
import type { NamedRegion } from '../filters';
import {
  FIELDS,
  TAXONOMY_REVISION,
  fieldOfRole,
  liveFields,
} from '../taxonomy';
import { SAMPLE_DATA } from './fixtures/sample';
import {
  activeRowsAt,
  facetsForRows,
  type CountryOptionDef,
  type FacetCatalog,
  type OptionDef,
} from './query';
import {
  RECEIPT_TTL_MS,
  companyBlobSchema,
  detailBlobSchema,
  healthRecordSchema,
  manifestSchema,
  receiptsSchema,
  resultRowSchema,
  resultsBlobSchema,
  tombstoneBlobSchema,
  type CompanyBlob,
  type CompanyEntry,
  type DetailBlob,
  type HealthRecord,
  type Location,
  type Manifest,
  type ReceiptWindow,
  type Receipts,
  type ResultRow,
  type ResultsBlob,
  type Salary,
  type SourceHealth,
  type TombstoneBlob,
} from './schema';
import type { SnapshotSource } from './source';

const DEFAULT_FIXTURE_NOW = '2026-12-20T12:00:00.000Z';

function fixtureNow(): string {
  const override =
    typeof process !== 'undefined' && process.env
      ? process.env.JB_FIXTURE_NOW
      : undefined;
  if (typeof override !== 'string' || override.trim() === '') {
    return DEFAULT_FIXTURE_NOW;
  }
  const ms = Date.parse(override);
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid JB_FIXTURE_NOW: ${override}`);
  }
  return new Date(ms).toISOString();
}

export const FIXTURE_NOW = fixtureNow();
export const FIXTURE_GENERATION = 1;

/** Reachable fixture states. */
export const FIXTURE_EXPIRED_ID = 'p18';
export const FIXTURE_UNAVAILABLE_ID = 'p98';
export const FIXTURE_CLOSED_ID = 'p99';
export const FIXTURE_REOPENED_ID = 'p17';
export const FIXTURE_UNKNOWN_ID = 'p-unknown';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOT_STATED = 'Not stated';

const BASE_TIME = Date.parse(FIXTURE_NOW);

/**
 * C4 card groups. Postings not listed here are their own card (`card-{id}`).
 * - p1 + p18: one card on one company (c1) with one fresh member (p1, on the
 *   fresh board) and one member whose receipt expires exactly at FIXTURE_NOW
 *   (p18, on the stale board; the fixture expired member).
 * - p2 + p22, p10 + p23, p13 + p24: mirrored multi-location duplicates on the
 *   same company board, both fresh.
 */
const CARD_GROUPS: Record<string, string> = {
  p1: 'card-p1',
  p18: 'card-p1',
  p2: 'card-p2',
  p22: 'card-p2',
  p10: 'card-p10',
  p23: 'card-p10',
  p13: 'card-p13',
  p24: 'card-p13',
};

export const FIXTURE_SHARED_CARD_ID = 'card-p2';
export const FIXTURE_PARTIAL_EXPIRY_CARD_ID = 'card-p1';

function cardIdFor(id: string): string {
  return CARD_GROUPS[id] ?? `card-${id}`;
}

function fieldKeyForRole(roleKey: string): string {
  const field = fieldOfRole(roleKey);
  if (!field || !FIELDS.some((fieldItem) => fieldItem.key === field.key)) {
    throw new Error(`Unknown role "${roleKey}" for the production taxonomy`);
  }
  return field.key;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function hoursAgoIso(hours: number): string {
  return iso(BASE_TIME - hours * HOUR_MS);
}

function daysAgoIso(days: number): string {
  return iso(BASE_TIME - days * DAY_MS);
}

/**
 * One sample company's board receipt is placed exactly on the 8 h expiry
 * boundary at FIXTURE_NOW so the >= expiry boundary and either side are
 * testable (c20, with no visible members at the boundary).
 */
const CHECKED_HOURS_OVERRIDES: Record<string, number> = {
  c20: 8,
};

interface ExtraBoard {
  ats: string;
  checkedHours: number;
  tier: 'active';
  cadence: string;
}

/**
 * Extra boards of a sample company. c1's second board (Lever) holds p18 and is
 * placed on the 8 h boundary at FIXTURE_NOW, so card-p1 has a fresh member
 * (p1, Greenhouse) and an expired member (p18) on the same company.
 */
const EXTRA_BOARDS: Readonly<Record<string, readonly ExtraBoard[]>> = {
  c1: [{ ats: 'Lever', checkedHours: 8, tier: 'active', cadence: '2 h' }],
};

function boardIdFor(company: { id: string; ats: string }): string {
  return `${company.id}:${company.ats.toLowerCase()}`;
}

function slugify(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'job' : slug;
}

/** Exported for the list-href tests: the same fallback rule as slugifyJobTitle. */
export const slugifyFixtureTitle = slugify;

function formatSalary(salary: Salary | null): string | null {
  if (!salary) return null;
  const symbols: Record<string, string> = {
    EUR: '€',
    GBP: '£',
    USD: '$',
    NZD: 'NZ$',
  };
  const prefix = symbols[salary.cur] ?? `${salary.cur} `;
  const amount = (value: number): string => {
    if (Math.abs(value) >= 1000) {
      const thousands = value / 1000;
      const rounded = Number.isInteger(thousands)
        ? String(thousands)
        : String(Number(thousands.toFixed(1)));
      return `${rounded}k`;
    }
    return String(value);
  };
  const range =
    salary.max !== null && salary.max !== salary.min
      ? `${amount(salary.min)}–${amount(salary.max)}`
      : amount(salary.min);
  return `${prefix}${range} / ${salary.per}`;
}

function regionForCountry(code: string): NamedRegion {
  if (code === 'US' || code === 'CA') return 'North America';
  if (code === 'NZ' || code === 'AU') return 'Asia-Pacific';
  return 'Europe';
}

function uniqueOptionDefs(values: readonly string[]): OptionDef[] {
  const seen = new Set<string>();
  const options: OptionDef[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    options.push({ value, label: value });
  }
  return options;
}

function locationOf(postingLocation: {
  city: string;
  country: string;
  region: string;
}): Location {
  return {
    city: postingLocation.city,
    country: postingLocation.country,
    region: postingLocation.region as Location['region'],
  };
}

function levelOf(level: string | null): string | null {
  if (level === null || level === NOT_STATED) return null;
  return level;
}

function remoteCountriesOf(posting: {
  remoteCountries?: readonly string[];
}): string[] {
  return [...new Set(posting.remoteCountries ?? [])].sort();
}

function buildCatalog(rows: readonly ResultRow[]): FacetCatalog {
  // Role/field options come from the configured live taxonomy (GC-3), never
  // from surviving members; non-Role options stay restricted to visible rows.
  const fields: OptionDef[] = liveFields().map((field) => ({
    value: field.key,
    label: field.label,
  }));
  const liveFieldKeys = new Set(fields.map((field) => field.value));
  const roles: OptionDef[] = Object.entries(SAMPLE_DATA.roles)
    .filter(([value]) => {
      const owner = fieldOfRole(value);
      return owner !== undefined && liveFieldKeys.has(owner.key);
    })
    .map(([value, label]) => ({ value, label }));
  const levels: OptionDef[] = SAMPLE_DATA.levels
    .filter((level) =>
      rows.some((row) => (row.level ?? NOT_STATED) === level),
    )
    .map((level) => ({ value: level, label: level }));
  const countries: CountryOptionDef[] = Object.entries(
    SAMPLE_DATA.countryNames,
  )
    .filter(([value]) =>
      rows.some(
        (row) =>
          row.locations.some((location) => location.country === value) ||
          row.remote_countries.includes(value),
      ),
    )
    .map(([value, label]) => ({
      value,
      label,
      region: regionForCountry(value),
    }));
  const industries = uniqueOptionDefs(
    [
      ...SAMPLE_DATA.companies
        .map((company) => company.industry)
        .filter((industry): industry is string => industry !== null),
      NOT_STATED,
    ].filter((industry) =>
      rows.some((row) => (row.industry ?? NOT_STATED) === industry),
    ),
  );
  const types = uniqueOptionDefs(
    [
      ...SAMPLE_DATA.employmentTypes.filter((type) => type !== NOT_STATED),
      NOT_STATED,
    ].filter((type) =>
      rows.some((row) => (row.employment ?? NOT_STATED) === type),
    ),
  );
  const sources = uniqueOptionDefs(
    SAMPLE_DATA.postings
      .map((posting) => posting.ats)
      .filter((source) => rows.some((row) => row.source === source)),
  );
  const cities = uniqueOptionDefs(
    rows.flatMap((row) => row.locations.map((location) => location.city)),
  );
  const remoteFrom = uniqueOptionDefs(
    rows
      .filter((row) => row.work_mode === 'remote')
      .map((row) => row.remote_from ?? NOT_STATED),
  );
  return {
    fields,
    roles,
    levels,
    remoteFrom,
    countries,
    cities,
    industries,
    types,
    sources,
  };
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** Small pure SHA-256 so the fixture has no runtime dependency beyond TS. */
function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const length = bytes.length;
  const paddedLength = Math.ceil((length + 9) / 64) * 64;
  const data = new Uint8Array(paddedLength);
  data.set(bytes);
  data[length] = 0x80;
  const view = new DataView(data.buffer);
  const bitLength = length * 8;
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((value) => value.toString(16).padStart(8, '0'))
    .join('');
}

function sha256(value: unknown): string {
  return sha256Hex(JSON.stringify(value));
}

function buildFixture(): SnapshotSource {
  const companyById = new Map(
    SAMPLE_DATA.companies.map((company) => [company.id, company]),
  );

  // --- Receipts: per board and per member, verified_at + 8 h ----------------
  const boardReceipts: Record<string, ReceiptWindow> = {};
  const memberReceipts: Record<string, ReceiptWindow> = {};

  const receiptForHours = (checkedHours: number): ReceiptWindow => {
    const verifiedAt = hoursAgoIso(checkedHours);
    return {
      verified_at: verifiedAt,
      expires_at: iso(Date.parse(verifiedAt) + RECEIPT_TTL_MS),
    };
  };

  for (const company of SAMPLE_DATA.companies) {
    const checkedHours =
      CHECKED_HOURS_OVERRIDES[company.id] ?? company.checkedHoursAgo;
    if (checkedHours !== null) {
      boardReceipts[boardIdFor(company)] = receiptForHours(checkedHours);
    }
    for (const extra of EXTRA_BOARDS[company.id] ?? []) {
      boardReceipts[boardIdFor({ id: company.id, ats: extra.ats })] =
        receiptForHours(extra.checkedHours);
    }
  }
  for (const posting of SAMPLE_DATA.postings) {
    const boardId = boardIdFor({
      id: posting.companyId,
      ats: posting.ats,
    });
    const receipt = boardReceipts[boardId];
    if (!receipt) {
      throw new Error(`Missing board receipt for posting ${posting.id}`);
    }
    memberReceipts[posting.id] = { ...receipt };
  }

  // --- Result rows ----------------------------------------------------------
  const rows: ResultRow[] = SAMPLE_DATA.postings.map((posting) => {
    const company = companyById.get(posting.companyId);
    if (!company) throw new Error(`Unknown company for posting ${posting.id}`);
    const salary: Salary | null = posting.salary
      ? {
          min: posting.salary.min,
          max: posting.salary.max,
          cur: posting.salary.cur,
          per: posting.salary.per as Salary['per'],
        }
      : null;
    const postedAt =
      posting.postedSource === 'posted'
        ? daysAgoIso(posting.postedDaysAgo)
        : null;
    return resultRowSchema.parse({
      id: posting.id,
      card_id: cardIdFor(posting.id),
      company_id: company.id,
      company: company.name,
      logo: null,
      title: posting.title,
      role: posting.role,
      field: fieldKeyForRole(posting.role),
      level: levelOf(posting.level),
      work_mode: posting.mode,
      remote_from: posting.remoteFrom,
      remote_countries: remoteCountriesOf(posting),
      locations: posting.locations.map(locationOf),
      salary,
      salary_text: formatSalary(salary),
      employment: posting.employment,
      industry: company.industry,
      source: posting.ats,
      posted_at: postedAt,
      first_seen_at: daysAgoIso(posting.firstSeenDaysAgo),
      href: `/jobs/${posting.id}-${slugify(posting.title)}`,
    });
  });

  const cutAt = hoursAgoIso(SAMPLE_DATA.snapshotHoursAgo);
  const cutMs = Date.parse(cutAt);
  const receiptsIndex = {
    boards: Object.keys(boardReceipts),
    members: Object.fromEntries(
      SAMPLE_DATA.postings.map((posting) => [
        posting.id,
        boardIdFor({
          id: posting.companyId,
          ats: posting.ats,
        }),
      ]),
    ),
  };
  // Facet option lists are built from the rows visible around the fixture
  // clock (W1-9): just before FIXTURE_NOW includes p18 (which expires at the
  // clock) and p15/p27 (verified after cut_at but before now), so the option
  // catalog keeps every city/country an active row can show.
  const visibleAtCut = activeRowsAt(
    rows,
    receiptsIndex.members,
    { boards: boardReceipts, members: memberReceipts },
    BASE_TIME - 60 * 1000,
  );
  const catalog = buildCatalog(visibleAtCut);
  const facets = facetsForRows(visibleAtCut, catalog, cutMs);

  const results: ResultsBlob = resultsBlobSchema.parse({
    rows,
    facets,
    receipts_index: receiptsIndex,
  });

  // --- Detail blobs (facts only, no receipts) -------------------------------
  const details: Record<string, DetailBlob> = {};
  for (const posting of SAMPLE_DATA.postings) {
    const company = companyById.get(posting.companyId);
    if (!company) throw new Error(`Unknown company for posting ${posting.id}`);
    const salary: Salary | null = posting.salary
      ? {
          min: posting.salary.min,
          max: posting.salary.max,
          cur: posting.salary.cur,
          per: posting.salary.per as Salary['per'],
        }
      : null;
    details[posting.id] = detailBlobSchema.parse({
      id: posting.id,
      company_id: posting.companyId,
      title: posting.title,
      role: posting.role,
      field: fieldKeyForRole(posting.role),
      level: levelOf(posting.level),
      work_mode: posting.mode,
      remote_from: posting.remoteFrom,
      remote_countries: remoteCountriesOf(posting),
      apply_url: `https://careers.${company.website}/jobs/${posting.id}`,
      locations: posting.locations.map((location) => {
        const base = locationOf(location);
        return {
          ...base,
          loc_key: `${posting.id}:${sha256Hex(
            `${posting.id}:${base.city}:${base.country}:${base.region}`,
          ).slice(0, 16)}`,
        };
      }),
      salary,
      posted_at:
        posting.postedSource === 'posted'
          ? daysAgoIso(posting.postedDaysAgo)
          : null,
      posted_source: posting.postedSource,
      first_seen_at: daysAgoIso(posting.firstSeenDaysAgo),
      employment: posting.employment,
      department: posting.department,
      source: posting.ats,
      experience: posting.experience
        ? { min: posting.experience.min, max: posting.experience.max }
        : null,
      languages: posting.languages,
      visa: posting.visa,
      relocation: posting.relocation,
      tools: posting.tools,
      remote_hours: posting.hours,
      summary: posting.summary,
      summary_confident: posting.summary !== null,
      allow_summary: true,
      focus_tags: posting.focus,
      key_skills: posting.skills,
      reports_to: posting.reportsTo,
      portfolio: posting.portfolio,
      interview_process: posting.interview,
      equity: posting.equity,
      apply_by:
        posting.applyByDays === null
          ? null
          : iso(BASE_TIME + posting.applyByDays * DAY_MS),
    });
  }

  const receipts: Receipts = receiptsSchema.parse({
    boards: boardReceipts,
    members: memberReceipts,
  });

  // --- Companies ------------------------------------------------------------
  const companyEntries: CompanyEntry[] = SAMPLE_DATA.companies.map((company) => ({
    id: company.id,
    name: company.name,
    logo: null,
    country: company.country,
    country_name:
      (SAMPLE_DATA.countryNames as Record<string, string>)[company.country] ??
      null,
    website: company.website,
    industry: company.industry,
    founded: company.founded,
    headquarters: company.hq,
    size: company.size,
    size_year: company.sizeYear,
    boards: [
      {
        id: boardIdFor(company),
        ats: company.ats,
        tier: company.checkedHoursAgo === null ? 'candidate' : 'active',
        cadence: company.checkedHoursAgo === null ? null : '2 h',
      },
      ...(EXTRA_BOARDS[company.id] ?? []).map((extra) => ({
        id: boardIdFor({ id: company.id, ats: extra.ats }),
        ats: extra.ats,
        tier: extra.tier,
        cadence: extra.cadence,
      })),
    ],
  }));
  const companies: CompanyBlob = companyBlobSchema.parse({
    companies: companyEntries,
  });

  // --- Tombstones (a reopened id is never in the tombstone) -----------------
  const openIds = new Set(rows.map((row) => row.id));
  const closedCompany = companyById.get(SAMPLE_DATA.closed.companyId);
  if (!closedCompany) {
    throw new Error(`Unknown company for closed posting ${SAMPLE_DATA.closed.id}`);
  }
  const closedAt = daysAgoIso(SAMPLE_DATA.closed.closedDaysAgo);
  const closedLevel = levelOf(SAMPLE_DATA.closed.level);
  const similarIds = rows
    .filter(
      (row) =>
        row.role === SAMPLE_DATA.closed.role &&
        row.level === closedLevel &&
        row.id !== SAMPLE_DATA.closed.id,
    )
    .map((row) => row.id)
    .sort()
    .slice(0, 4);
  const closedRow = rows.find((row) => row.id === FIXTURE_REOPENED_ID);
  if (!closedRow) {
    throw new Error(`Missing reopened fixture posting ${FIXTURE_REOPENED_ID}`);
  }
  const rawTombstoneEntries = [
    {
      id: SAMPLE_DATA.closed.id,
      company_id: closedCompany.id,
      title: SAMPLE_DATA.closed.title,
      company: closedCompany.name,
      closed_at: closedAt,
      similar_ids: similarIds,
    },
    // Simulates a posting that closed earlier and was reopened with the same
    // id: the current generation removed it from the tombstone.
    {
      id: FIXTURE_REOPENED_ID,
      company_id: closedRow.company_id,
      title: closedRow.title,
      company: closedRow.company,
      closed_at: daysAgoIso(5),
      similar_ids: [],
    },
  ];
  const tombstones: TombstoneBlob = tombstoneBlobSchema.parse({
    entries: rawTombstoneEntries.filter((entry) => !openIds.has(entry.id)),
  });

  // --- Compact source health record for the probe ---------------------------
  const healthSources: Record<string, SourceHealth> = {};
  const boardSpecs = SAMPLE_DATA.companies.flatMap((company) => [
    {
      source: company.ats,
      active: company.checkedHoursAgo !== null,
      receipt: boardReceipts[boardIdFor(company)] as ReceiptWindow | undefined,
    },
    ...(EXTRA_BOARDS[company.id] ?? []).map((extra) => ({
      source: extra.ats,
      active: true,
      receipt: boardReceipts[
        boardIdFor({ id: company.id, ats: extra.ats })
      ] as ReceiptWindow | undefined,
    })),
  ]);
  for (const spec of boardSpecs) {
    if (!spec.active) continue;
    const source = spec.source;
    const entry =
      healthSources[source] ??
      (healthSources[source] = {
        boards_active: 0,
        boards_healthy: 0,
        oldest_active_receipt_at: null,
        count_429: 0,
        robots_blocked: 0,
        schema_errors: 0,
        stale_removals: 0,
        recovery_signal: false,
      });
    entry.boards_active += 1;
    const receipt = spec.receipt;
    if (receipt) {
      if (
        entry.oldest_active_receipt_at === null ||
        Date.parse(receipt.verified_at) <
          Date.parse(entry.oldest_active_receipt_at)
      ) {
        entry.oldest_active_receipt_at = receipt.verified_at;
      }
      if (cutMs < Date.parse(receipt.expires_at)) {
        entry.boards_healthy += 1;
      }
    }
  }
  const health: HealthRecord = healthRecordSchema.parse({
    sources: healthSources,
  });

  // --- Manifest pointer + bounded known-ID index -----------------------------
  const root = `g/${FIXTURE_GENERATION}`;
  const knownIds = [
    {
      id: FIXTURE_UNAVAILABLE_ID,
      state: 'unavailable' as const,
      left_at: daysAgoIso(2),
      closed_at: null,
      last_checked_at: hoursAgoIso(10),
    },
    {
      id: SAMPLE_DATA.closed.id,
      state: 'closed' as const,
      left_at: closedAt,
      closed_at: closedAt,
      last_checked_at: null,
    },
  ];
  const manifest: Manifest = manifestSchema.parse({
    generation: FIXTURE_GENERATION,
    cut_at: cutAt,
    taxonomy_revision: TAXONOMY_REVISION,
    pointer: {
      results: { path: `${root}/results.json`, sha256: sha256(results) },
      receipts: { path: `${root}/receipts.json`, sha256: sha256(receipts) },
      companies: { path: `${root}/companies.json`, sha256: sha256(companies) },
      tombstones: { path: `${root}/tombstones.json`, sha256: sha256(tombstones) },
      health: { path: `${root}/health.json`, sha256: sha256(health) },
      details_prefix: `${root}/d/`,
    },
    known_ids: knownIds,
  });

  return { manifest, results, receipts, details, companies, tombstones, health };
}

export const FIXTURE_SOURCE: SnapshotSource = buildFixture();
