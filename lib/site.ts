/**
 * Site-level constants (row W9, backlog 100): the public origin, name, contact
 * address and the two deployment flags that user-facing copy reads. No
 * `next/*` imports so the module works in server code, metadata routes,
 * client code and tests alike. Row BRAND will later fold these into
 * `lib/brand.ts`; until then keep them in this one file.
 */

export const DEFAULT_SITE_ORIGIN = 'https://ancora.so';
export const SITE_NAME = 'ancora';
export const CONTACT_EMAIL = 'hello@ancora.so';

/**
 * True while the site serves the bundled fixture (lib/data/fixture.ts) instead
 * of a live pipeline snapshot. The About page renders the "sample data"
 * sentence from this flag in one place; flip it when W10 ships the live source.
 */
export const DATA_IS_SAMPLE = true;

export interface ControllerDetails {
  legalName: string;
  postalAddress: string;
}

/**
 * The operator's legal name and postal address for the privacy notice (GDPR
 * Art. 13 controller details). Null until the founder provides them; while it
 * is null the notice renders `CONTROLLER_DETAILS_MISSING_LINE` and never
 * invents a name or an address.
 */
export const CONTROLLER_DETAILS: ControllerDetails | null = null;
export const CONTROLLER_DETAILS_MISSING_LINE =
  'Operator details: added before launch.';

/**
 * Validate the `NEXT_PUBLIC_SITE_ORIGIN` override: only an https origin with
 * no credentials, path, query or hash is accepted; a trailing slash is
 * normalised away. Anything else falls back to `DEFAULT_SITE_ORIGIN`.
 */
export function resolveSiteOrigin(raw: string | undefined): string {
  if (typeof raw !== 'string') return DEFAULT_SITE_ORIGIN;
  const trimmed = raw.trim();
  if (trimmed === '') return DEFAULT_SITE_ORIGIN;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return DEFAULT_SITE_ORIGIN;
  }
  if (url.protocol !== 'https:') return DEFAULT_SITE_ORIGIN;
  if (url.username !== '' || url.password !== '') return DEFAULT_SITE_ORIGIN;
  if (url.search !== '' || url.hash !== '') return DEFAULT_SITE_ORIGIN;
  if (url.pathname !== '/') return DEFAULT_SITE_ORIGIN;
  // url.origin drops a trailing slash and default port, so it is normalised.
  return url.origin;
}

export const SITE_ORIGIN = resolveSiteOrigin(
  typeof process !== 'undefined'
    ? process.env.NEXT_PUBLIC_SITE_ORIGIN
    : undefined,
);

/** Absolute URL for a site path (`/` or `/about`); paths without a slash get one. */
export function absoluteUrl(path: string): string {
  const withLeadingSlash = path.startsWith('/') ? path : `/${path}`;
  return `${SITE_ORIGIN}${withLeadingSlash}`;
}
