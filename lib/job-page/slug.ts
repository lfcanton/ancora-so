/**
 * Job URL helpers (W4a): parse `/jobs/{id}-{slug}`, build the canonical path
 * from the job title, keep the query on a slug redirect, and build the
 * "See all roles" target from the job's own field through the lib/filters
 * codec (never a literal: `/` in R1, a field path once a second field is live).
 */
import { resolveRoute, serialiseRoute } from '../filters';
import { TAXONOMY, type Taxonomy } from '../taxonomy';

export interface ParsedJobIdSlug {
  id: string;
  slug: string;
}

const ID_PATTERN = /^[A-Za-z0-9_]+$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const FALLBACK_JOB_SLUG = 'job';

/** Lower-case ASCII slug matching the fixture's result-row hrefs. */
export function slugifyJobTitle(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? FALLBACK_JOB_SLUG : slug;
}

/**
 * Decode a route segment at most a few times, so a path such as
 * `p99%2Dsenior-product-designer-checkout` (an encoded hyphen) and its
 * plain-spelled equivalent resolve to the same decoded `{id}-{slug}` value
 * instead of being double-encoded later (W4b-5).
 */
export function decodeJobPathSegment(idslug: string): string | null {
  if (typeof idslug !== 'string') return null;
  let value = idslug;
  for (let pass = 0; pass < 3; pass += 1) {
    let next: string;
    try {
      next = decodeURIComponent(value);
    } catch {
      return null;
    }
    if (next === value) return value;
    value = next;
  }
  return value;
}

/**
 * `{id}-{slug}`: the id is the leading token before the first hyphen, the
 * rest is the slug. Malformed values (missing hyphen, empty id/slug, bad
 * characters) return null so the route can call notFound().
 */
export function parseJobIdSlug(idslug: string): ParsedJobIdSlug | null {
  const value = decodeJobPathSegment(idslug);
  if (value === null) return null;
  const dash = value.indexOf('-');
  if (dash <= 0 || dash === value.length - 1) return null;
  const id = value.slice(0, dash);
  const slug = value.slice(dash + 1);
  // Mixed-case slugs are valid links: accept them here and let the page
  // redirect to the canonical lower-case slug (W4a-2).
  if (!ID_PATTERN.test(id) || !SLUG_PATTERN.test(slug.toLowerCase())) {
    return null;
  }
  return { id, slug };
}

/** Canonical clean facts URL path for a job id and title. */
export function canonicalJobPath(id: string, title: string): string {
  const slug = slugifyJobTitle(title);
  return `/jobs/${encodeURIComponent(id)}-${slug}`;
}

export type SearchQueryInput = Record<string, string | string[] | undefined>;

/** Rebuild the incoming query string ("" or "?…") for a redirect. */
export function searchQueryString(searchParams: SearchQueryInput | undefined): string {
  if (!searchParams) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, item);
    } else if (value !== undefined) {
      params.append(key, value);
    }
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** Redirect target when the slug in the URL is not the canonical slug. */
export function canonicalJobRedirect(
  id: string,
  title: string,
  searchParams?: SearchQueryInput,
): string {
  return `${canonicalJobPath(id, title)}${searchQueryString(searchParams)}`;
}

/**
 * "See all roles" target built from the job's field through resolveRoute and
 * serialiseRoute: `/` in R1 (single live field degradation), `/{field}-jobs`
 * once a second live field exists; never a hand-written field path.
 */
export function allRolesHrefForField(
  field: string,
  taxonomy: Taxonomy = TAXONOMY,
): string {
  const resolved = resolveRoute(
    {
      pathname: '/',
      params: { fields: field },
      regionFromLocation: null,
    },
    taxonomy,
  );
  const serialised = serialiseRoute(
    {
      scope: resolved.scope,
      filters: resolved.filters,
      q: '',
      hasExplicitRegion: resolved.hasExplicitRegion,
    },
    taxonomy,
  );
  return `${serialised.canonical.pathname}${serialised.canonical.search}`;
}
