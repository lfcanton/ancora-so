/**
 * Pure region-bucket mapping and proxy decision logic (row W2b, AC-R4).
 *
 * No Next imports: the proxy and unit tests share this module. Unknown,
 * missing, invalid or genuinely unmapped country codes mean Worldwide (`all`);
 * they are never guessed.
 */
import { REGIONS, searchParamsToFilters, type Region } from './filters';
import { TAXONOMY, type Taxonomy } from './taxonomy';

export const REGION_BUCKETS = [...REGIONS, 'all'] as const;

const BUCKET_SLUGS: Readonly<Record<Region, string>> = {
  Europe: 'europe',
  'North America': 'north-america',
  'Latin America': 'latin-america',
  'Asia-Pacific': 'asia-pacific',
  'Middle East & Africa': 'middle-east-africa',
  all: 'all',
};

/** URL-safe slug of a region bucket. */
export function bucketSlug(region: Region): string {
  return BUCKET_SLUGS[region];
}

/** Region bucket for a URL slug, or `undefined` for an unknown slug. */
export function regionFromBucketSlug(slug: string): Region | undefined {
  for (const region of REGION_BUCKETS) {
    if (BUCKET_SLUGS[region] === slug) return region;
  }
  return undefined;
}

/**
 * ISO 3166-1 alpha-2 country and territory codes per bucket (ISO list plus
 * XK). Choices where the world disagrees, and the other assumptions:
 * - RU Russia -> Europe (most of its population and design market is west of
 *   the Urals; transcontinental).
 * - TR Turkey -> Middle East & Africa (mostly Western Asia; transcontinental).
 * - CY Cyprus -> Europe (EU member; the UN places it in Western Asia).
 * - IL Israel -> Middle East & Africa.
 * - EG Egypt -> Middle East & Africa (African and Middle Eastern).
 * - MX Mexico -> Latin America (geographically North America; cultural and
 *   language grouping follows Latin America).
 * - AM/AZ/GE (Caucasus) -> Middle East & Africa (UN M49 Western Asia).
 * - Central Asia -> Asia-Pacific; Iran -> Middle East & Africa.
 * - IO and TF (British Indian Ocean Territory, French Southern Territories)
 *   -> Middle East & Africa (UN Eastern Africa grouping).
 * - GL, BM, PM -> North America; UM -> Asia-Pacific (mostly Pacific islands).
 * - AQ, BV, HM (Antarctic/uninhabited) are intentionally unmapped -> all.
 */
const COUNTRY_CODES: Readonly<Record<Region, string>> = {
  Europe:
    'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK',
  'North America': 'BM CA GL PM US',
  'Latin America':
    'AG AI AR AW BB BL BO BQ BR BS BZ CL CO CR CU CW DM DO EC FK GD GF GP GS GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PR PY SR SV SX TC TT UY VC VE VG VI',
  'Asia-Pacific':
    'AF AS AU BD BN BT CC CK CN CX FJ FM GU HK ID IN JP KG KH KI KP KR KZ LA LK MH MM MN MO MP MV MY NC NF NP NR NU NZ PF PG PH PK PN PW SB SG TH TJ TK TL TM TO TV TW UM UZ VU VN WF WS',
  'Middle East & Africa':
    'AE AM AO AZ BF BH BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GE GH GM GN GQ GW IL IO IQ IR JO KE KM KW LB LR LS LY MA MG ML MR MU MW MZ NA NE NG OM PS QA RE RW SA SC SD SH SL SN SO SS ST SY SZ TD TF TG TN TR TZ UG YE YT ZA ZM ZW',
  all: '',
};

const COUNTRY_REGIONS: Readonly<Record<string, Region>> = (() => {
  const map: Record<string, Region> = {};
  for (const region of REGIONS) {
    for (const code of COUNTRY_CODES[region].split(' ')) {
      if (code) map[code] = region;
    }
  }
  return map;
})();

/** Map an ISO alpha-2 code (case-insensitive, trimmed) to its region bucket. */
export function regionFromCountry(code: string | null | undefined): Region {
  if (typeof code !== 'string') return 'all';
  const clean = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return 'all';
  return COUNTRY_REGIONS[clean] ?? 'all';
}

export type PublicPathKind = 'root' | 'field' | 'other';

/**
 * Classify a public pathname for the proxy's R1 rewrite decision: `/` is the
 * only path rewritten today; `/{key}-jobs` is a taxonomy field path (reserved
 * for field pages, never rewritten in R1), everything else is `other`.
 */
export function publicPathKind(
  pathname: string,
  taxonomy: Taxonomy = TAXONOMY,
): PublicPathKind {
  if (pathname === '/') return 'root';
  const match = /^\/([^/]+)-jobs$/.exec(pathname);
  if (!match) return 'other';
  const key = match[1];
  return taxonomy.fields.some((field) => field.key === key) ? 'field' : 'other';
}

export type RegionSearchParams = URLSearchParams | string;

export interface RegionRewriteInput {
  pathname: string;
  /** URLSearchParams or the original raw query string (with or without `?`). */
  searchParams: RegionSearchParams;
  country?: string | null;
}

export type RegionRewriteDecision = { rewriteTo: string } | { pass: true };

/**
 * Proxy decision for the region bucket (AC-R4): only exactly `/` without a
 * valid explicit `region` parameter is rewritten, keeping the original query
 * string. Every other path or an explicit valid region passes through.
 */
export function decideRegionRewrite({
  pathname,
  searchParams,
  country,
}: RegionRewriteInput): RegionRewriteDecision {
  if (pathname !== '/') return { pass: true };

  const raw =
    typeof searchParams === 'string' ? searchParams : searchParams.toString();
  const params =
    typeof searchParams === 'string'
      ? new URLSearchParams(searchParams)
      : searchParams;

  // Same notion as searchParamsToFilters(...).hasExplicitRegion: empty or
  // invalid values count as absent.
  if (
    searchParamsToFilters(params, { regionFromLocation: 'all' })
      .hasExplicitRegion
  ) {
    return { pass: true };
  }

  const slug = bucketSlug(regionFromCountry(country));
  const query = raw.startsWith('?') ? raw.slice(1) : raw;
  return { rewriteTo: query ? `/r/${slug}?${query}` : `/r/${slug}` };
}
