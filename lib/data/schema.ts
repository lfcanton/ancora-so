/**
 * Snapshot contract schemas (C1, GB-1/4/7/14/15/16/29).
 *
 * Shared by the snapshot builder (D14a) and the web data layer (W1/W10): one
 * zod schema validates every blob before it is published or read. Objects are
 * strict, so an unexpected field (for example receipts embedded in a detail
 * blob) fails loudly instead of being silently stripped.
 *
 * Unknown facts are explicit: `null` in data blobs, and the "Not stated"
 * marker only in filter facet values (the vocabulary lib/filters expects).
 */
import { z } from 'zod';
import { POSTED_RANGES, REGIONS } from '../filters';
import { TAXONOMY, fieldOfRole, type Taxonomy } from '../taxonomy';

export const RECEIPT_TTL_HOURS = 8;
export const RECEIPT_TTL_MS = RECEIPT_TTL_HOURS * 60 * 60 * 1000;

export const KNOWN_ID_TTL_DAYS = 7;
export const KNOWN_ID_TTL_MS = KNOWN_ID_TTL_DAYS * 24 * 60 * 60 * 1000;

export const KNOWN_ID_STATES = ['unavailable', 'closed'] as const;
export const WORK_MODES = ['onsite', 'hybrid', 'remote'] as const;
export const BOARD_TIERS = [
  'candidate',
  'watching',
  'dormant',
  'active',
  'gone',
] as const;
export const POSTED_SOURCES = ['posted', 'first_seen'] as const;
/** `week` since row D10b (migration 0008): the feeds carry weekly pay (Ashby `1 WEEK`, Recruitee `week`) and there is no conversion between periods. */
export const SALARY_PERIODS = ['year', 'month', 'week', 'day', 'hour'] as const;

export const isoDateTimeSchema = z.iso.datetime({ offset: true });
export const regionSchema = z.enum(REGIONS);
export const postedRangeSchema = z.enum(POSTED_RANGES);
export const filterRegionSchema = z.union([regionSchema, z.literal('all')]);

export const workModeSchema = z.enum(WORK_MODES);
export const boardTierSchema = z.enum(BOARD_TIERS);
export const knownIdStateSchema = z.enum(KNOWN_ID_STATES);

export const salarySchema = z.strictObject({
  min: z.number(),
  max: z.number().nullable(),
  cur: z.string().min(1),
  per: z.enum(SALARY_PERIODS),
});

export const locationSchema = z.strictObject({
  city: z.string().min(1),
  country: z.string().regex(/^[A-Z]{2}$/),
  region: regionSchema,
});

export const APPLY_URL_MAX_LENGTH = 2048;

const APPLY_URL_FORBIDDEN = /[\s\u0000-\u001f\u007f\\]/;
const APPLY_URL_SHAPE = /^https:\/\/[^\s\\]+$/i;

/**
 * Click-out target: canonical https only, absolute, never carrying credentials
 * and never containing whitespace, control characters or backslashes.
 */
export const applyUrlSchema = z
  .string()
  .min(1)
  .superRefine((value, ctx) => {
    if (value.length > APPLY_URL_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `apply_url must be at most ${APPLY_URL_MAX_LENGTH} characters`,
      });
      return;
    }
    if (APPLY_URL_FORBIDDEN.test(value)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'apply_url must not contain whitespace, control characters or backslashes',
      });
      return;
    }
    if (!APPLY_URL_SHAPE.test(value)) {
      ctx.addIssue({
        code: 'custom',
        message: 'apply_url must be an absolute https URL',
      });
      return;
    }
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      ctx.addIssue({
        code: 'custom',
        message: 'apply_url must be an absolute URL',
      });
      return;
    }
    if (url.protocol !== 'https:') {
      ctx.addIssue({
        code: 'custom',
        message: 'apply_url must use https',
      });
      return;
    }
    if (url.hostname === '') {
      ctx.addIssue({
        code: 'custom',
        message: 'apply_url must include a hostname',
      });
      return;
    }
    if (url.username !== '' || url.password !== '') {
      ctx.addIssue({
        code: 'custom',
        message: 'apply_url must not contain credentials',
      });
      return;
    }
    // Only accept the canonical serialization of the URL (scheme case is
    // normalized by the regex above; a bare origin gains a trailing slash).
    const canonicalInput = value.replace(/^https:\/\//i, 'https://');
    if (url.href !== canonicalInput && url.href !== `${canonicalInput}/`) {
      ctx.addIssue({
        code: 'custom',
        message: 'apply_url must be a canonical URL',
      });
    }
  });

/** ISO 3166-1 alpha-2 country codes: sorted ascending and unique (may be empty). */
function sortedCountryCodesSchema(field: string) {
  return z
    .array(z.string().regex(/^[A-Z]{2}$/))
    .superRefine((codes, ctx) => {
      codes.forEach((code, index) => {
        if (index === 0) return;
        const previous = codes[index - 1];
        if (code <= previous) {
          ctx.addIssue({
            code: 'custom',
            path: [index],
            message:
              code === previous
                ? `Duplicate ${field} code: ${code}`
                : `${field} must be sorted ascending`,
          });
        }
      });
    });
}

/** ISO 3166-1 alpha-2 remote-eligibility countries: sorted ascending and unique (may be empty). */
export const remoteCountriesSchema = sortedCountryCodesSchema('remote_countries');

/**
 * ISO 3166-1 alpha-2 countries of a posting that names a country and no city
 * (LOC2, J207 O2): sorted ascending and unique. Absent in snapshots published
 * before LOC2 and read as [].
 */
export const placeCountriesSchema = sortedCountryCodesSchema('place_countries').default([]);

/** The location/place_countries validity rules shared by the result row and the detail blob. */
function checkLocationsAndPlaceCountries(
  value: {
    locations: readonly unknown[];
    work_mode: string | null;
    place_countries: readonly string[];
  },
  ctx: z.RefinementCtx,
): void {
  if (
    value.locations.length === 0 &&
    value.work_mode !== 'remote' &&
    value.place_countries.length === 0
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['locations'],
      message:
        'a posting with no locations must have work_mode "remote" or non-empty place_countries',
    });
  }
  if (
    (value.locations.length > 0 || value.work_mode === 'remote') &&
    value.place_countries.length > 0
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['place_countries'],
      message:
        'place_countries must be empty when locations is non-empty or work_mode is "remote"',
    });
  }
}

/** Detail-only location: facts location plus its click-out identity (`loc_key`). */
export const detailLocationSchema = locationSchema.extend({
  loc_key: z.string().min(1).regex(/^[^:\s]+:[^:\s]+$/),
});

/**
 * A receipt window: verified_at is the board's last healthy fetch and
 * expires_at is exactly 8 h later (C1).
 */
export const receiptWindowSchema = z
  .strictObject({
    verified_at: isoDateTimeSchema,
    expires_at: isoDateTimeSchema,
  })
  .superRefine((receipt, ctx) => {
    const verified = Date.parse(receipt.verified_at);
    const expires = Date.parse(receipt.expires_at);
    if (expires - verified !== RECEIPT_TTL_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['expires_at'],
        message: `expires_at must equal verified_at + ${RECEIPT_TTL_HOURS} h`,
      });
    }
  });

export const receiptsSchema = z.strictObject({
  boards: z.record(z.string().min(1), receiptWindowSchema),
  members: z.record(z.string().min(1), receiptWindowSchema),
});

// ---------------------------------------------------------------------------
// Results blob
// ---------------------------------------------------------------------------

function checkTaxonomyRole(
  value: { role: string; field: string },
  taxonomy: Taxonomy,
  ctx: z.RefinementCtx,
): void {
  const field = fieldOfRole(value.role, taxonomy);
  if (!field) {
    ctx.addIssue({
      code: 'custom',
      path: ['role'],
      message: `role "${value.role}" is not in taxonomy revision "${taxonomy.revision}"`,
    });
    return;
  }
  if (value.field !== field.key) {
    ctx.addIssue({
      code: 'custom',
      path: ['field'],
      message: `field "${value.field}" does not match the taxonomy field "${field.key}" of role "${value.role}"`,
    });
  }
}

/**
 * A result member. `card_id` is the C4 group id; `field` is derived from the
 * taxonomy and must match the owner field of `role` (a role missing from the
 * taxonomy fails the parse loudly). A role whose field is `later` is valid
 * snapshot data; the live option catalog is filtered separately.
 */
export function createResultRowSchema(taxonomy: Taxonomy = TAXONOMY) {
  return z
    .strictObject({
      id: z.string().min(1),
      /** C4 cluster/group id: one card holds one or more result members. */
      card_id: z.string().min(1),
      company_id: z.string().min(1),
      company: z.string().min(1),
      logo: z.string().min(1).nullable(),
      title: z.string().min(1),
      role: z.string().min(1),
      /** Field of `role`, derived from the versioned taxonomy (GC-3). */
      field: z.string().min(1),
      level: z.string().min(1).nullable(),
      work_mode: workModeSchema.nullable(),
      remote_from: z.string().min(1).nullable(),
      remote_countries: remoteCountriesSchema,
      /** Countries of a posting with no city; empty when the posting has a location or is remote (refined below). */
      place_countries: placeCountriesSchema,
      /** May be empty only for a remote-only posting or a country-only one (refined below). */
      locations: z.array(locationSchema),
      salary: salarySchema.nullable(),
      /** Display form for the result row, for example "€75k–90k / year" (RoleRow). */
      salary_text: z.string().min(1).nullable(),
      employment: z.string().min(1).nullable(),
      industry: z.string().min(1).nullable(),
      source: z.string().min(1),
      posted_at: isoDateTimeSchema.nullable(),
      first_seen_at: isoDateTimeSchema,
      href: z.string().min(1),
    })
    .superRefine((row, ctx) => {
      checkTaxonomyRole(row, taxonomy, ctx);
      checkLocationsAndPlaceCountries(row, ctx);
    });
}

export const resultRowSchema = createResultRowSchema();

export const facetOptionSchema = z.strictObject({
  value: z.string().min(1),
  label: z.string().min(1),
  count: z.number().int().nonnegative(),
});

export const countryFacetOptionSchema = facetOptionSchema.extend({
  region: filterRegionSchema,
});

export const postedFacetOptionSchema = z.strictObject({
  value: postedRangeSchema,
  label: z.string().min(1),
  count: z.number().int().nonnegative(),
});

export const filterFacetsSchema = z.strictObject({
  total: z.number().int().nonnegative(),
  fields: z.array(facetOptionSchema),
  roles: z.array(facetOptionSchema),
  levels: z.array(facetOptionSchema),
  modes: z.array(facetOptionSchema),
  remoteFrom: z.array(facetOptionSchema),
  countries: z.array(countryFacetOptionSchema),
  cities: z.array(facetOptionSchema),
  industries: z.array(facetOptionSchema),
  types: z.array(facetOptionSchema),
  sources: z.array(facetOptionSchema),
  regions: z.array(facetOptionSchema),
  posted: z.array(postedFacetOptionSchema),
  salary: z.number().int().nonnegative(),
});

export const receiptsIndexSchema = z.strictObject({
  boards: z.array(z.string().min(1)),
  /** Every result member id to the board whose receipt governs it. */
  members: z.record(z.string().min(1), z.string().min(1)),
});

export function createResultsBlobSchema(taxonomy: Taxonomy = TAXONOMY) {
  return z
    .strictObject({
      rows: z.array(createResultRowSchema(taxonomy)),
      facets: filterFacetsSchema,
      receipts_index: receiptsIndexSchema,
    })
    .superRefine((blob, ctx) => {
      // C4: a card is a cluster within one company; members never cross
      // companies (W1b-1).
      const companyByCard = new Map<string, string>();
      blob.rows.forEach((row, index) => {
        const existing = companyByCard.get(row.card_id);
        if (existing === undefined) {
          companyByCard.set(row.card_id, row.company_id);
          return;
        }
        if (existing !== row.company_id) {
          ctx.addIssue({
            code: 'custom',
            path: ['rows', index, 'company_id'],
            message: `all members of card "${row.card_id}" must share one company_id`,
          });
        }
      });
    });
}

export const resultsBlobSchema = createResultsBlobSchema();

// ---------------------------------------------------------------------------
// Detail blob (posting facts only; receipts are never embedded)
// ---------------------------------------------------------------------------

export const experienceSchema = z.strictObject({
  min: z.number(),
  max: z.number().nullable(),
});

export function createDetailBlobSchema(taxonomy: Taxonomy = TAXONOMY) {
  return z
    .strictObject({
      id: z.string().min(1),
      company_id: z.string().min(1),
      title: z.string().min(1),
      role: z.string().min(1),
      /** Field of `role`, derived from the versioned taxonomy (GC-3). */
      field: z.string().min(1),
      level: z.string().min(1).nullable(),
      work_mode: workModeSchema.nullable(),
      remote_from: z.string().min(1).nullable(),
      remote_countries: remoteCountriesSchema,
      /** Countries of a posting with no city; empty when the posting has a location or is remote (refined below). */
      place_countries: placeCountriesSchema,
      /** The posting-level click-out link (https, no credentials). */
      apply_url: applyUrlSchema,
      /** May be empty only for a remote-only posting or a country-only one (refined below). */
      locations: z.array(detailLocationSchema),
      salary: salarySchema.nullable(),
      posted_at: isoDateTimeSchema.nullable(),
      posted_source: z.enum(POSTED_SOURCES),
      first_seen_at: isoDateTimeSchema,
      employment: z.string().min(1).nullable(),
      department: z.string().min(1).nullable(),
      source: z.string().min(1),
      experience: experienceSchema.nullable(),
      languages: z.array(z.string().min(1)).nullable(),
      visa: z.string().min(1).nullable(),
      relocation: z.string().min(1).nullable(),
      tools: z.array(z.string().min(1)).nullable(),
      remote_hours: z.string().min(1).nullable(),
      summary: z.string().min(1).nullable(),
      summary_confident: z.boolean(),
      allow_summary: z.boolean(),
      focus_tags: z.array(z.string().min(1)).nullable(),
      key_skills: z.array(z.string().min(1)).nullable(),
      reports_to: z.string().min(1).nullable(),
      portfolio: z.string().min(1).nullable(),
      interview_process: z.string().min(1).nullable(),
      equity: z.string().min(1).nullable(),
      apply_by: isoDateTimeSchema.nullable(),
    })
    .superRefine((detail, ctx) => {
      checkTaxonomyRole(detail, taxonomy, ctx);
      checkLocationsAndPlaceCountries(detail, ctx);
      const seen = new Set<string>();
      detail.locations.forEach((location, index) => {
        if (!location.loc_key.startsWith(`${detail.id}:`)) {
          ctx.addIssue({
            code: 'custom',
            path: ['locations', index, 'loc_key'],
            message: `loc_key must start with the member id "${detail.id}:"`,
          });
        }
        if (seen.has(location.loc_key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['locations', index, 'loc_key'],
            message: `Duplicate loc_key: ${location.loc_key}`,
          });
        }
        seen.add(location.loc_key);
      });
    });
}

export const detailBlobSchema = createDetailBlobSchema();

// ---------------------------------------------------------------------------
// Company blob
// ---------------------------------------------------------------------------

export const companyBoardSchema = z.strictObject({
  id: z.string().min(1),
  ats: z.string().min(1),
  tier: boardTierSchema,
  /** Actual cadence text shown on Coverage (C7); null when not applicable. */
  cadence: z.string().min(1).nullable(),
});

export const companyEntrySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  logo: z.string().min(1).nullable(),
  country: z.string().regex(/^[A-Z]{2}$/).nullable(),
  country_name: z.string().min(1).nullable(),
  website: z.string().min(1).nullable(),
  industry: z.string().min(1).nullable(),
  founded: z.number().int().nullable(),
  headquarters: z.string().min(1).nullable(),
  size: z.string().min(1).nullable(),
  size_year: z.number().int().nullable(),
  boards: z.array(companyBoardSchema),
});

export const companyBlobSchema = z.strictObject({
  companies: z.array(companyEntrySchema),
});

// ---------------------------------------------------------------------------
// Tombstone blob
// ---------------------------------------------------------------------------

export const tombstoneEntrySchema = z.strictObject({
  id: z.string().min(1),
  company_id: z.string().min(1),
  title: z.string().min(1),
  company: z.string().min(1),
  closed_at: isoDateTimeSchema,
  similar_ids: z.array(z.string().min(1)),
});

export const tombstoneBlobSchema = z.strictObject({
  entries: z.array(tombstoneEntrySchema),
});

// ---------------------------------------------------------------------------
// Manifest (pointer + bounded known-ID index)
// ---------------------------------------------------------------------------

export const assetPointerSchema = z.strictObject({
  path: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export const manifestPointerSchema = z.strictObject({
  results: assetPointerSchema,
  receipts: assetPointerSchema,
  companies: assetPointerSchema,
  tombstones: assetPointerSchema,
  health: assetPointerSchema,
  details_prefix: z.string().min(1),
});

const knownIdEntryBase = {
  id: z.string().min(1),
  /** When the id left the visible view; the index keeps 7 days at most. */
  left_at: isoDateTimeSchema,
  /** Last healthy check, shown by the unavailable state ("Last checked … ago"). */
  last_checked_at: isoDateTimeSchema.nullable(),
};

export const knownIdEntrySchema = z.discriminatedUnion('state', [
  z.strictObject({
    ...knownIdEntryBase,
    state: z.literal('closed'),
    closed_at: isoDateTimeSchema,
  }),
  z.strictObject({
    ...knownIdEntryBase,
    state: z.literal('unavailable'),
    closed_at: z.null(),
  }),
]);

export const knownIdIndexSchema = z
  .array(knownIdEntrySchema)
  .max(5000)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      if (seen.has(entry.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'id'],
          message: `Duplicate known id: ${entry.id}`,
        });
      }
      seen.add(entry.id);
    });
  });

export function createManifestSchema(taxonomy: Taxonomy = TAXONOMY) {
  return z
    .strictObject({
      generation: z.number().int().nonnegative(),
      cut_at: isoDateTimeSchema,
      /** Taxonomy revision the generation was built under (C1 GC-3). */
      taxonomy_revision: z.string().min(1),
      pointer: manifestPointerSchema,
      known_ids: knownIdIndexSchema,
    })
    .superRefine((manifest, ctx) => {
      if (manifest.taxonomy_revision !== taxonomy.revision) {
        ctx.addIssue({
          code: 'custom',
          path: ['taxonomy_revision'],
          message: `taxonomy_revision must equal "${taxonomy.revision}"`,
        });
      }
      const cutMs = Date.parse(manifest.cut_at);
      if (!Number.isFinite(cutMs)) return;
      manifest.known_ids.forEach((entry, index) => {
        const leftMs = Date.parse(entry.left_at);
        if (!Number.isFinite(leftMs)) return;
        if (leftMs > cutMs) {
          ctx.addIssue({
            code: 'custom',
            path: ['known_ids', index, 'left_at'],
            message: 'left_at must not be after cut_at',
          });
        } else if (cutMs - leftMs > KNOWN_ID_TTL_MS) {
          ctx.addIssue({
            code: 'custom',
            path: ['known_ids', index, 'left_at'],
            message: `left_at must be within ${KNOWN_ID_TTL_DAYS} days of cut_at`,
          });
        }
      });
    });
}

export const manifestSchema = createManifestSchema();

// ---------------------------------------------------------------------------
// Compact health record (source health counters for the probe, GB-29)
// ---------------------------------------------------------------------------

export const sourceHealthSchema = z.strictObject({
  boards_active: z.number().int().nonnegative(),
  boards_healthy: z.number().int().nonnegative(),
  oldest_active_receipt_at: isoDateTimeSchema.nullable(),
  count_429: z.number().int().nonnegative(),
  robots_blocked: z.number().int().nonnegative(),
  schema_errors: z.number().int().nonnegative(),
  stale_removals: z.number().int().nonnegative(),
  recovery_signal: z.boolean(),
});

export const healthRecordSchema = z.strictObject({
  sources: z.record(z.string().min(1), sourceHealthSchema),
});

// ---------------------------------------------------------------------------
// Publication layout (D14b, J156): the reader pointer, the core and the detail packs
// ---------------------------------------------------------------------------

/** Format version of the pointer, the core and the packs. */
export const PUBLICATION_VERSION = 1;
/** The most details one sealed pack holds, and the most the core's `rolling` section holds (`docs/briefs/d14b-design.md` 4.4). */
export const PACK_MAX = 400;
export const ROLLING_MAX = 400;
/** The most gzip bytes a core may weigh (decimal MB: 4 MB, as the design's own sizes are counted). Above it the publisher refuses the core (`core_too_large`). */
export const CORE_MAX_GZ = 4_000_000;
export const CORE_PATH_PREFIX = 's/v1/core/';
export const PACK_PATH_PREFIX = 's/v1/pack/';

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** The absolute https URL of an immutable file: canonical, no credentials, no whitespace (the reader also checks its origin against an allow-list). */
export const assetUrlSchema = z.string().min(1).max(2048).superRefine((value, ctx) => {
  if (/[\s\u0000-\u001f\u007f\\]/.test(value)) {
    ctx.addIssue({ code: 'custom', message: 'a url must not contain whitespace, control characters or backslashes' });
    return;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'a url must be absolute' });
    return;
  }
  if (url.protocol !== 'https:' || url.hostname === '') {
    ctx.addIssue({ code: 'custom', message: 'a url must be https with a hostname' });
    return;
  }
  if (url.username !== '' || url.password !== '') {
    ctx.addIssue({ code: 'custom', message: 'a url must not contain credentials' });
    return;
  }
  if (url.href !== value) ctx.addIssue({ code: 'custom', message: 'a url must be canonical' });
});

const gzBytesSchema = z.number().int().positive();

/** A reference to an immutable gzip file: the path is `{prefix}{sha256}.json.gz`, the SHA-256 is that of the canonical UNCOMPRESSED bytes. */
function fileRefSchema(prefix: string, maxGz: number) {
  return z
    .strictObject({
      path: z.string().min(1),
      url: assetUrlSchema,
      sha256: sha256Schema,
      bytes_gz: gzBytesSchema.max(maxGz),
    })
    .superRefine((ref, ctx) => {
      if (ref.path !== `${prefix}${ref.sha256}.json.gz`) {
        ctx.addIssue({ code: 'custom', path: ['path'], message: `path must be "${prefix}{sha256}.json.gz"` });
      }
    });
}

export const coreRefSchema = fileRefSchema(CORE_PATH_PREFIX, CORE_MAX_GZ);
export const packRefSchema = fileRefSchema(PACK_PATH_PREFIX, CORE_MAX_GZ);

/** The reader pointer (the value of the Redis key `snapshot:current`): a few hundred bytes that name the one core of the served generation. */
export const pointerSchema = z.strictObject({
  v: z.literal(PUBLICATION_VERSION),
  generation: z.number().int().nonnegative(),
  cut_at: isoDateTimeSchema,
  taxonomy_revision: z.string().min(1),
  core: coreRefSchema,
});

/** A sealed pack: up to `PACK_MAX` details, keyed by member id. The pack hash covers every detail, so no per-detail hash is shipped. */
export function createPackBlobSchema(taxonomy: Taxonomy = TAXONOMY) {
  return z
    .strictObject({
      v: z.literal(PUBLICATION_VERSION),
      details: z.record(z.string().min(1), createDetailBlobSchema(taxonomy)),
    })
    .superRefine((pack, ctx) => {
      const entries = Object.entries(pack.details);
      if (entries.length === 0) ctx.addIssue({ code: 'custom', path: ['details'], message: 'a pack holds at least one detail' });
      if (entries.length > PACK_MAX) ctx.addIssue({ code: 'custom', path: ['details'], message: `a pack holds at most ${PACK_MAX} details` });
      for (const [id, detail] of entries) {
        if (detail.id !== id) ctx.addIssue({ code: 'custom', path: ['details', id, 'id'], message: `the detail under "${id}" has id "${detail.id}"` });
      }
    });
}

export const packBlobSchema = createPackBlobSchema();

/**
 * The core: everything a request needs except the details of postings nobody asked for. ONE immutable file per generation. `details.index[id]` is a position in
 * `details.packs`, or -1 for the detail in `details.rolling` (the details changed or added since the last seal). Every result member has exactly one entry; `rolling` holds
 * exactly the -1 ids; every listed pack is used by at least one member. A closed or departed id is in the tombstones or the known ids, never a member.
 */
export function createCoreBlobSchema(taxonomy: Taxonomy = TAXONOMY) {
  return z
    .strictObject({
      v: z.literal(PUBLICATION_VERSION),
      generation: z.number().int().nonnegative(),
      cut_at: isoDateTimeSchema,
      taxonomy_revision: z.string().min(1),
      results: createResultsBlobSchema(taxonomy),
      receipts: receiptsSchema,
      companies: companyBlobSchema,
      tombstones: tombstoneBlobSchema,
      health: healthRecordSchema,
      known_ids: knownIdIndexSchema,
      details: z.strictObject({
        packs: z.array(packRefSchema),
        index: z.record(z.string().min(1), z.number().int().min(-1)),
        rolling: z.record(z.string().min(1), createDetailBlobSchema(taxonomy)),
      }),
    })
    .superRefine((core, ctx) => {
      if (core.taxonomy_revision !== taxonomy.revision) {
        ctx.addIssue({ code: 'custom', path: ['taxonomy_revision'], message: `taxonomy_revision must equal "${taxonomy.revision}"` });
      }
      const members = new Set<string>();
      core.results.rows.forEach((row, position) => {
        if (members.has(row.id)) ctx.addIssue({ code: 'custom', path: ['results', 'rows', position, 'id'], message: `duplicate member id ${row.id}` });
        members.add(row.id);
      });

      // Receipts: every member names a board and that board's receipt is in this core.
      const receiptMembers = core.results.receipts_index.members;
      for (const id of members) {
        const board = receiptMembers[id];
        if (board === undefined) ctx.addIssue({ code: 'custom', path: ['results', 'receipts_index', 'members', id], message: `member ${id} has no board in the receipts index` });
        else if (core.receipts.boards[board] === undefined) ctx.addIssue({ code: 'custom', path: ['receipts', 'boards', board], message: `the receipt of board ${board} (member ${id}) is not in the core` });
      }
      for (const id of Object.keys(receiptMembers)) {
        if (!members.has(id)) ctx.addIssue({ code: 'custom', path: ['results', 'receipts_index', 'members', id], message: `receipts index names ${id}, which is not a member` });
      }

      // The details index: exactly one entry per member, no other id, positions inside `packs`, `rolling` is exactly the -1 ids, every pack is used.
      const { packs, index, rolling } = core.details;
      const used = new Set<number>();
      for (const [id, position] of Object.entries(index)) {
        if (!members.has(id)) ctx.addIssue({ code: 'custom', path: ['details', 'index', id], message: `${id} is indexed but is not a member` });
        if (position >= packs.length) ctx.addIssue({ code: 'custom', path: ['details', 'index', id], message: `position ${position} is outside the ${packs.length} packs` });
        else if (position >= 0) used.add(position);
        else if (rolling[id] === undefined) ctx.addIssue({ code: 'custom', path: ['details', 'rolling', id], message: `${id} is marked rolling and has no detail in rolling` });
      }
      for (const id of members) {
        if (index[id] === undefined) ctx.addIssue({ code: 'custom', path: ['details', 'index', id], message: `member ${id} has no details index entry` });
      }
      for (const [id, detail] of Object.entries(rolling)) {
        if (index[id] !== -1) ctx.addIssue({ code: 'custom', path: ['details', 'rolling', id], message: `${id} is in rolling but its index entry is not -1` });
        if (detail.id !== id) ctx.addIssue({ code: 'custom', path: ['details', 'rolling', id, 'id'], message: `the detail under "${id}" has id "${detail.id}"` });
      }
      if (Object.keys(rolling).length > ROLLING_MAX) ctx.addIssue({ code: 'custom', path: ['details', 'rolling'], message: `rolling holds at most ${ROLLING_MAX} details` });
      const seenPaths = new Set<string>();
      packs.forEach((pack, position) => {
        if (seenPaths.has(pack.path)) ctx.addIssue({ code: 'custom', path: ['details', 'packs', position, 'path'], message: `duplicate pack ${pack.path}` });
        seenPaths.add(pack.path);
        if (!used.has(position)) ctx.addIssue({ code: 'custom', path: ['details', 'packs', position], message: `pack ${position} is used by no member` });
      });

      // A closed or departed id is never a member (and so never indexed).
      core.tombstones.entries.forEach((entry, position) => {
        if (members.has(entry.id)) ctx.addIssue({ code: 'custom', path: ['tombstones', 'entries', position, 'id'], message: `tombstone ${entry.id} is also a member` });
      });
      const cutMs = Date.parse(core.cut_at);
      core.known_ids.forEach((entry, position) => {
        if (members.has(entry.id)) ctx.addIssue({ code: 'custom', path: ['known_ids', position, 'id'], message: `known id ${entry.id} is also a member` });
        const leftMs = Date.parse(entry.left_at);
        if (!Number.isFinite(cutMs) || !Number.isFinite(leftMs)) return;
        if (leftMs > cutMs) ctx.addIssue({ code: 'custom', path: ['known_ids', position, 'left_at'], message: 'left_at must not be after cut_at' });
        else if (cutMs - leftMs > KNOWN_ID_TTL_MS) ctx.addIssue({ code: 'custom', path: ['known_ids', position, 'left_at'], message: `left_at must be within ${KNOWN_ID_TTL_DAYS} days of cut_at` });
      });
    });
}

export const coreBlobSchema = createCoreBlobSchema();

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type Salary = z.infer<typeof salarySchema>;
export type Location = z.infer<typeof locationSchema>;
export type DetailLocation = z.infer<typeof detailLocationSchema>;
export type ReceiptWindow = z.infer<typeof receiptWindowSchema>;
export type Receipts = z.infer<typeof receiptsSchema>;
export type PlaceCountries = z.infer<typeof placeCountriesSchema>;
export type ResultRow = z.infer<typeof resultRowSchema>;
export type FacetOption = z.infer<typeof facetOptionSchema>;
export type CountryFacetOption = z.infer<typeof countryFacetOptionSchema>;
export type PostedFacetOption = z.infer<typeof postedFacetOptionSchema>;
export type FilterFacets = z.infer<typeof filterFacetsSchema>;
export type ReceiptsIndex = z.infer<typeof receiptsIndexSchema>;
export type ResultsBlob = z.infer<typeof resultsBlobSchema>;
export type Experience = z.infer<typeof experienceSchema>;
export type DetailBlob = z.infer<typeof detailBlobSchema>;
export type CompanyBoard = z.infer<typeof companyBoardSchema>;
export type CompanyEntry = z.infer<typeof companyEntrySchema>;
export type CompanyBlob = z.infer<typeof companyBlobSchema>;
export type TombstoneEntry = z.infer<typeof tombstoneEntrySchema>;
export type TombstoneBlob = z.infer<typeof tombstoneBlobSchema>;
export type AssetPointer = z.infer<typeof assetPointerSchema>;
export type ManifestPointer = z.infer<typeof manifestPointerSchema>;
export type KnownIdEntry = z.infer<typeof knownIdEntrySchema>;
export type Manifest = z.infer<typeof manifestSchema>;
export type KnownIdIndex = z.infer<typeof knownIdIndexSchema>;
export type CoreRef = z.infer<typeof coreRefSchema>;
export type PackRef = z.infer<typeof packRefSchema>;
export type Pointer = z.infer<typeof pointerSchema>;
export type PackBlob = z.infer<typeof packBlobSchema>;
export type CoreBlob = z.infer<typeof coreBlobSchema>;
export type SourceHealth = z.infer<typeof sourceHealthSchema>;
export type HealthRecord = z.infer<typeof healthRecordSchema>;
