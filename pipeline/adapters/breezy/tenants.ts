/**
 * The curated Breezy HR tenants (D28c, J145 O3, the J124 conditions as W-AC1): the ONLY boards this adapter fetches. `tenants.json` is a committed data file; an entry is
 * verified once by a human or the Lead (its own robots.txt does not disallow `/json`, a live answer was seen) and is NEVER added by code. There is no discovery, no
 * crawl and no guessing of a slug: a board whose slug is not in the file makes the adapter throw (a data error, not a board failure).
 *
 * Board mapping: `boards.ats = 'breezy'`, `boards.slug = {tenant}`, `boards.host = {tenant}.breezy.hr` (the host is per company, like Pinpoint's and BambooHR's). PURE. The
 * file is checked here by hand (`pipeline/adapters` may import no bare module but `saxes`, so no schema library); `tenants.test.ts` proves the same shape again with zod.
 */
import tenantsFile from './tenants.json' with { type: 'json' };

export const BREEZY_SOURCE = 'breezy';

/** The domain every board host ends with, after `{slug}.`. */
export const BREEZY_DOMAIN = 'breezy.hr';

/**
 * The labels of Breezy HR's OWN hosts (the vendor's site, app, API, asset CDN, documentation, help center and job board): they are subdomains of the same domain but are
 * not careers sites, so they are never a slug. The list is the ones the Lead's brief names; others, if any, are UNVERIFIED.
 */
export const RESERVED_LABELS: readonly string[] = ['www', 'app', 'api', 'assets', 'assets-cdn', 'developer', 'help', 'jobs', 'static'];

/** What a board slug may look like: one lower-case DNS label (it is the first label of the host, so it must be safe there), and not one of `RESERVED_LABELS`. */
export const SLUG_PATTERN = new RegExp(`^(?!(?:${RESERVED_LABELS.join('|')})$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`);

/** The host of a board: `{slug}.breezy.hr`. */
export const breezyHost = (slug: string): string => `${slug}.${BREEZY_DOMAIN}`;

/** The members of an entry, in the file's order. No other member is allowed. */
export const TENANT_KEYS = ['slug', 'company', 'checkedAt', 'evidence'] as const;

export interface BreezyTenant {
  readonly slug: string;
  readonly company: string;
  /** The day a human or the Lead verified the entry (`YYYY-MM-DD`, a real calendar day). */
  readonly checkedAt: string;
  /** What was seen, in words (never empty: an entry with no evidence is not an entry). */
  readonly evidence: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** The first fault of one entry, or null. Names the index and member, never the value. */
function entryFault(entry: unknown, index: number): string | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return `tenants[${index}] is not an object`;
  const record = entry as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!(TENANT_KEYS as readonly string[]).includes(key)) return `tenants[${index}] has the unknown member "${key}"`;
  for (const key of TENANT_KEYS) if (!isText(record[key])) return `tenants[${index}].${key} is not a non-blank string`;
  if (!SLUG_PATTERN.test(record.slug as string)) return `tenants[${index}].slug is not a lower-case DNS label (1 to 63 letters, digits or "-") or is one of the vendor's own labels`;
  if (!isRealDay(record.checkedAt as string)) return `tenants[${index}].checkedAt is not a real YYYY-MM-DD day`;
  return null;
}

/** Checks a candidate tenants list and returns it frozen; throws a `TypeError` naming the first fault (index and member only). */
export function parseTenants(value: unknown): readonly BreezyTenant[] {
  if (!Array.isArray(value)) throw new TypeError('tenants is not an array');
  const seen = new Set<string>();
  for (const [index, entry] of value.entries()) {
    const fault = entryFault(entry, index);
    if (fault !== null) throw new TypeError(fault);
    const { slug } = entry as BreezyTenant;
    if (seen.has(slug)) throw new TypeError(`tenants[${index}] repeats an earlier slug`);
    seen.add(slug);
  }
  return Object.freeze(value.map((entry) => Object.freeze({ ...(entry as BreezyTenant) })));
}

/** The committed list (checked and frozen at import: a bad file fails every import, never a poll). */
export const TENANTS: readonly BreezyTenant[] = parseTenants(tenantsFile);

/** The curated entry for a board's slug, or undefined. Exact match: no case folding, no trailing dot, no default. */
export function findTenant(slug: string, tenants: readonly BreezyTenant[] = TENANTS): BreezyTenant | undefined {
  return tenants.find((tenant) => tenant.slug === slug);
}
