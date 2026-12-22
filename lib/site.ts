/**
 * Site-level constants (row W9, backlog 100): the public origin, name, contact
 * address and the two deployment flags that user-facing copy reads. No
 * `next/*` imports so the module works in server code, metadata routes,
 * client code and tests alike. Row BRAND moved the one source of the product
 * name and origin to `lib/brand.ts`; these exports stay as aliases.
 */
import { PRODUCT_NAME, PRODUCT_ORIGIN } from './brand';

export const DEFAULT_SITE_ORIGIN = PRODUCT_ORIGIN;
export const SITE_NAME = PRODUCT_NAME;
export const CONTACT_EMAIL = 'hello@ancora.so';

/**
 * True while the site serves the bundled fixture (lib/data/fixture.ts) instead
 * of a live pipeline snapshot. The About page renders the "sample data"
 * sentence from this flag in one place; flip it when W10 ships the live source.
 */
export const DATA_IS_SAMPLE = true;

export interface ControllerDetails {
  legalName: string;
  postalAddress: string | null;
}

/**
 * The operator's legal name for the privacy notice (GDPR Art. 13 controller
 * details, J106 O1). The postal address is omitted while it is null; the
 * notice prints the name alone and never invents an address. A null details
 * value still renders `CONTROLLER_DETAILS_MISSING_LINE`.
 */
export const CONTROLLER_DETAILS: ControllerDetails | null = {
  legalName: 'Luis Fernando Cantón Balcázar',
  postalAddress: null,
};
export const CONTROLLER_DETAILS_MISSING_LINE =
  'Operator details: added before launch.';

/**
 * The production host is a constant, not an env var (row BRAND, backlog 100):
 * metadataBase, canonical URLs, og:url, the sitemap, robots and the job-page
 * BreadcrumbList items all resolve through PRODUCT_ORIGIN.
 */
export const SITE_ORIGIN = PRODUCT_ORIGIN;

/** Absolute URL for a site path (`/` or `/about`); paths without a slash get one. */
export function absoluteUrl(path: string): string {
  const withLeadingSlash = path.startsWith('/') ? path : `/${path}`;
  return `${PRODUCT_ORIGIN}${withLeadingSlash}`;
}
