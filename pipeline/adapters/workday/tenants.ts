/**
 * The curated Workday tenants (D26d, W-AC1, J124 O1): the ONLY boards this adapter fetches. `tenants.json` is a committed data
 * file; an entry is verified once by a human or the Lead (its own robots.txt allows the site path and does not disallow
 * `/wday/cxs/`, the site is not an internal one, one live answer was seen) and is NEVER added by code. There is no discovery,
 * no crawl and no guessing of `wdN` or the site: a board whose `(host, slug)` is not in the file makes the adapter throw.
 *
 * Board mapping (the Lead's): `boards.ats = 'workday'`, `boards.host = '{tenant}.wd{N}.myworkdayjobs.com'`, `boards.slug =
 * {site}`; the tenant is the first label of the host. PURE. The file is checked here by hand (`pipeline/adapters` may import no
 * bare module but `saxes`, so no schema library); `tenants.test.ts` proves the same shape again with zod, independently.
 */
import tenantsFile from './tenants.json' with { type: 'json' };

/** A tenant host: `{tenant}.wd{N}.myworkdayjobs.com`, lower-case letters, digits and hyphens in the tenant, one to three digits for `wdN`. */
export const TENANT_HOST_PATTERN = /^[a-z0-9-]+\.wd[0-9]{1,3}\.myworkdayjobs\.com$/;

/** A site slug (the career site's name, the path segment after the host): letters, digits, `_` and `-`, as seen (`jobs-and-careers`, `NVIDIAExternalCareerSite`). */
export const SITE_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/** The members of an entry, in the file's order. No other member is allowed. */
export const TENANT_KEYS = ['host', 'site', 'company', 'checkedAt', 'evidence'] as const;

export interface WorkdayTenant {
  readonly host: string;
  readonly site: string;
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
  if (!TENANT_HOST_PATTERN.test(record.host as string)) return `tenants[${index}].host is not {tenant}.wd{N}.myworkdayjobs.com`;
  if (!SITE_PATTERN.test(record.site as string)) return `tenants[${index}].site is not 1 to 100 letters, digits, "_" or "-"`;
  if (!isRealDay(record.checkedAt as string)) return `tenants[${index}].checkedAt is not a real YYYY-MM-DD day`;
  return null;
}

/** Checks a candidate tenants list and returns it frozen; throws a `TypeError` naming the first fault (index and member only). */
export function parseTenants(value: unknown): readonly WorkdayTenant[] {
  if (!Array.isArray(value)) throw new TypeError('tenants is not an array');
  const seen = new Set<string>();
  for (const [index, entry] of value.entries()) {
    const fault = entryFault(entry, index);
    if (fault !== null) throw new TypeError(fault);
    const { host, site } = entry as WorkdayTenant;
    const key = `${host}/${site}`;
    if (seen.has(key)) throw new TypeError(`tenants[${index}] repeats an earlier host and site`);
    seen.add(key);
  }
  return Object.freeze(value.map((entry) => Object.freeze({ ...(entry as WorkdayTenant) })));
}

/** The committed list (checked and frozen at import: a bad file fails every import, never a poll). */
export const TENANTS: readonly WorkdayTenant[] = parseTenants(tenantsFile);

/** The tenant name: the first label of the host (`philips.wd3.myworkdayjobs.com` is `philips`). */
export function tenantOf(host: string): string {
  return host.split('.', 1)[0];
}

/** The curated entry for a board's `(host, site)`, or undefined. Exact match: no case folding, no trailing dot, no default. */
export function findTenant(host: string, site: string, tenants: readonly WorkdayTenant[] = TENANTS): WorkdayTenant | undefined {
  return tenants.find((tenant) => tenant.host === host && tenant.site === site);
}
