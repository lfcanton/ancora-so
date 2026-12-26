/**
 * The seed file of approved boards (row D18, architecture §4.8): `seed/boards.json`. PURE: no I/O, no clock unless the caller passes one, nothing imported but the adapter registry's data
 * (its slug shapes and host tables, which are the adapters' own: nothing is retyped here) and Workday's `tenantOf` (row D27c: no copy). One strict validator; a fault is a typed issue with a path, never a thrown string.
 *
 * Shape (version 1):
 *   { "version": 1, "companies": [ { "name", "canonicalDomain", "country" (ISO alpha-2 or null), "website"?, "boards": [
 *       { "ats", "slug", "host"?, "evidence", "approvedBy": "founder"|"agent", "approvedOn": "YYYY-MM-DD" } ] } ] }
 *
 * The rules (each one has a table test): an unknown or missing member is refused at every level; the canonical domain is trimmed and lower-case (the rule of migration 0001 and
 * `companies_canonical_domain_check`), a bare host name (no scheme, path, port, user, trailing dot, `www.` prefix, no non-ASCII: use punycode) with a real top-level label; the ATS has
 * an adapter in the registry; the slug matches the pattern the adapter itself checks; the host is one the adapter accepts for that slug (derived when there is exactly one, required when
 * there are several: Lever's EU host, Personio's two domains); no repeated company domain and no repeated `(ats, host, slug)` (slug compared case-insensitively: the feeds treat
 * `Acme` and `acme` as one board, UNVERIFIED, and two rows would fetch it twice); `evidence` and `approvedBy` are required; no LinkedIn address in `evidence` or `website` (principle 9);
 * a Workday board must sit on a tenant of the adapter's curated list (J128 h) and its evidence must name the tenant and `tenants.json`.
 */
import { findTenant as findBambooHrTenant } from '../adapters/bamboohr/tenants.ts';
import { findTenant as findBreezyTenant } from '../adapters/breezy/tenants.ts';
import { tenantOf } from '../adapters/workday/tenants.ts';
import { ADAPTER_ROWS } from '../runner/registry.ts';

export const SEED_VERSION = 1;
export const APPROVERS = ['founder', 'agent'] as const;
export type Approver = (typeof APPROVERS)[number];

/** Upper bounds: a seed file is reviewed by a human, so a file past these is a mistake, not a list. */
export const MAX_COMPANIES = 5000;
export const MAX_BOARDS_PER_COMPANY = 20;
export const MAX_ISSUES = 100;
const MAX_NAME = 200;
const MAX_EVIDENCE = 500;
const MAX_WEBSITE = 500;

export interface SeedBoard {
  readonly ats: string;
  readonly slug: string;
  /** Always set on a validated board: the file's own value, or the adapter's single host. */
  readonly host: string;
  readonly evidence: string;
  readonly approvedBy: Approver;
  readonly approvedOn: string;
}

export interface SeedCompany {
  readonly name: string;
  readonly canonicalDomain: string;
  readonly country: string | null;
  readonly website: string | null;
  readonly boards: readonly SeedBoard[];
}

export interface SeedFile {
  readonly version: typeof SEED_VERSION;
  readonly companies: readonly SeedCompany[];
}

export const ISSUE_CODES = [
  'not_object',
  'not_array',
  'unknown_key',
  'missing_key',
  'bad_version',
  'too_many',
  'no_boards',
  'bad_name',
  'bad_domain',
  'duplicate_domain',
  'bad_country',
  'bad_website',
  'linkedin',
  'unknown_ats',
  'bad_slug',
  'bad_host',
  'host_required',
  'duplicate_board',
  'bad_evidence',
  'bad_approved_by',
  'bad_approved_on',
  'workday_tenant_not_listed',
  'workday_evidence',
  'bamboohr_tenant_not_listed',
  'breezy_tenant_not_listed',
] as const;
export type SeedIssueCode = (typeof ISSUE_CODES)[number];

export interface SeedIssue {
  /** `companies[1].boards[0].slug`: where, never the value. */
  readonly path: string;
  readonly code: SeedIssueCode;
  readonly message: string;
}

export interface ValidateOptions {
  /** When given, an `approvedOn` after this UTC day is refused. The process passes none from a pure call; the importer passes its clock. */
  readonly today?: Date;
}

export type SeedResult = { readonly ok: true; readonly seed: SeedFile } | { readonly ok: false; readonly issues: readonly SeedIssue[] };

/** Principle 9: LinkedIn is never a source. Matches the host in any text (a URL, a bare host, an e-mail-like form), `lnkd.in` included. */
const LINKEDIN = /(?:^|[^a-z0-9])(?:[a-z0-9-]+\.)*(?:linkedin\.com|lnkd\.in)(?![a-z0-9-])/i;
const DOMAIN_LABEL = /^(?:[a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/;
const TOP_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const ROW_BY_ATS = new Map(ADAPTER_ROWS.map((row) => [row.ats, row]));

const COMPANY_KEYS = ['name', 'canonicalDomain', 'country', 'website', 'boards'] as const;
const COMPANY_REQUIRED = ['name', 'canonicalDomain', 'country', 'boards'] as const;
const BOARD_KEYS = ['ats', 'slug', 'host', 'evidence', 'approvedBy', 'approvedOn'] as const;
const BOARD_REQUIRED = ['ats', 'slug', 'evidence', 'approvedBy', 'approvedOn'] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The fault of a canonical domain, or null. Names the rule, never echoes more than the rule needs. */
export function canonicalDomainFault(value: unknown): string | null {
  if (typeof value !== 'string') return 'must be a string';
  if (value === '') return 'must not be empty';
  if (value !== value.trim()) return 'must be trimmed (no leading or trailing space)';
  if (value !== value.toLowerCase()) return 'must be lower-case';
  if (/[\s/:?#@\\]/.test(value)) return 'must be a bare host name: no scheme, path, port, user or space';
  if (value.length > 253) return 'is longer than 253 characters';
  if (/[^\x21-\x7e]/.test(value)) return 'must be ASCII (write an international name in punycode, xn--...)';
  const labels = value.split('.');
  if (labels.length < 2) return 'must have a top-level label (acme.com)';
  if (!labels.every((label) => DOMAIN_LABEL.test(label))) return 'has an empty label or a label that is not 1 to 63 letters, digits or inner hyphens (a trailing dot is not allowed)';
  if (!TOP_LABEL.test(labels[labels.length - 1])) return 'must end in a top-level label of letters (an IP address is not a domain)';
  if (labels[0] === 'www') return 'must not start with "www." (the canonical domain is the bare name, so one company is one row)';
  return null;
}

function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

const utcDay = (date: Date): string => date.toISOString().slice(0, 10);

/** Checks the keys of one object: unknown members and missing required ones. Returns whether to go on. */
function keyIssues(value: Record<string, unknown>, path: string, allowed: readonly string[], required: readonly string[], issues: SeedIssue[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) issues.push({ path: `${path}.${key}`, code: 'unknown_key', message: `unknown member "${key.slice(0, 40)}"` });
  }
  for (const key of required) {
    if (!(key in value)) issues.push({ path: `${path}.${key}`, code: 'missing_key', message: `missing member "${key}"` });
  }
}

function validateBoard(board: unknown, path: string, issues: SeedIssue[]): SeedBoard | null {
  if (!isObject(board)) {
    issues.push({ path, code: 'not_object', message: 'a board must be an object' });
    return null;
  }
  const before = issues.length;
  keyIssues(board, path, BOARD_KEYS, BOARD_REQUIRED, issues);

  // ats and slug, against the adapter's own rows
  let row = undefined as (typeof ADAPTER_ROWS)[number] | undefined;
  if ('ats' in board) {
    row = typeof board.ats === 'string' ? ROW_BY_ATS.get(board.ats) : undefined;
    if (row === undefined) issues.push({ path: `${path}.ats`, code: 'unknown_ats', message: `ats must be one of ${ADAPTER_ROWS.map((candidate) => candidate.ats).join(', ')} (a source with an adapter in the registry)` });
  }
  const slug = board.slug;
  let slugOk = false;
  if ('slug' in board) {
    if (typeof slug !== 'string' || (row !== undefined && !row.slugPattern.test(slug))) {
      issues.push({ path: `${path}.slug`, code: 'bad_slug', message: row === undefined ? 'slug must be a string' : `slug does not match the ${row.ats} adapter's slug pattern ${row.slugPattern.source}` });
    } else if (row !== undefined) slugOk = true;
  }

  // host: derived from the adapter's host table, required where it has more than one
  let host: string | null = null;
  if (row !== undefined && slugOk) {
    const allowed = row.hostsFor(slug as string);
    const given = board.host;
    const tenantGate = row.ats === 'bamboohr'
      ? { code: 'bamboohr_tenant_not_listed' as const, label: 'BambooHR', listed: findBambooHrTenant(slug as string) !== undefined }
      : row.ats === 'breezy'
        ? { code: 'breezy_tenant_not_listed' as const, label: 'Breezy', listed: findBreezyTenant(slug as string) !== undefined }
        : null;
    if (given !== undefined && typeof given !== 'string') {
      issues.push({ path: `${path}.host`, code: 'bad_host', message: 'host must be a string when present' });
    } else if (row.ats === 'workday' && allowed.length === 0) {
      issues.push({ path: `${path}.slug`, code: 'workday_tenant_not_listed', message: 'no curated Workday tenant lists this site (pipeline/adapters/workday/tenants.json); a tenant is added by a human, never by this file' });
    } else if (tenantGate !== null && !tenantGate.listed) {
      issues.push({ path: `${path}.slug`, code: tenantGate.code, message: `no curated ${tenantGate.label} tenant lists this site (pipeline/adapters/${row.ats}/tenants.json); a tenant is added by a human, never by this file` });
    } else if (given === undefined) {
      if (allowed.length === 1) host = allowed[0];
      else issues.push({ path: `${path}.host`, code: 'host_required', message: `${row.ats} has more than one host for this slug (${allowed.join(', ')}): name the one the board is on` });
    } else if (!allowed.includes(given)) {
      issues.push(
        row.ats === 'workday'
          ? { path: `${path}.host`, code: 'workday_tenant_not_listed', message: `this host is not a curated Workday tenant for the site (allowed: ${allowed.join(', ')}); a tenant is added by a human, never by this file` }
          : { path: `${path}.host`, code: 'bad_host', message: `host is not one the ${row.ats} adapter accepts for this slug (${allowed.join(', ')})` },
      );
    } else host = given;
  }

  // evidence (principle 9: public machine-readable sources; never LinkedIn)
  const evidence = board.evidence;
  let evidenceOk = false;
  if ('evidence' in board) {
    if (typeof evidence !== 'string' || evidence !== evidence.trim() || evidence === '' || evidence.length > MAX_EVIDENCE || CONTROL.test(evidence)) {
      issues.push({ path: `${path}.evidence`, code: 'bad_evidence', message: `evidence must be trimmed text of 1 to ${MAX_EVIDENCE} characters with no control character: where the board was seen (a public URL or the recorded sample file)` });
    } else if (LINKEDIN.test(evidence)) {
      issues.push({ path: `${path}.evidence`, code: 'linkedin', message: 'a LinkedIn address is never evidence (principle 9: no LinkedIn source of any kind)' });
    } else if (/https?:\/\/[^\s/]*@/i.test(evidence)) {
      issues.push({ path: `${path}.evidence`, code: 'bad_evidence', message: 'an address in the evidence must not carry a user name or password' });
    } else evidenceOk = true;
  }
  if (row?.ats === 'workday' && host !== null && evidenceOk) {
    const text = (evidence as string).toLowerCase();
    if (!text.includes(tenantOf(host)) || !text.includes('tenants.json')) {
      issues.push({ path: `${path}.evidence`, code: 'workday_evidence', message: `a Workday board's evidence must name its tenant ("${tenantOf(host)}") and the curated list (tenants.json): the approval of the tenant (J128 h)` });
    }
  }

  if ('approvedBy' in board && !(APPROVERS as readonly unknown[]).includes(board.approvedBy)) {
    issues.push({ path: `${path}.approvedBy`, code: 'bad_approved_by', message: `approvedBy must be one of ${APPROVERS.join(', ')}` });
  }
  if ('approvedOn' in board && (typeof board.approvedOn !== 'string' || !isRealDay(board.approvedOn))) {
    issues.push({ path: `${path}.approvedOn`, code: 'bad_approved_on', message: 'approvedOn must be a real calendar day, YYYY-MM-DD' });
  }

  if (issues.length !== before || row === undefined || host === null) return null;
  return { ats: row.ats, slug: slug as string, host, evidence: evidence as string, approvedBy: board.approvedBy as Approver, approvedOn: board.approvedOn as string };
}

function validateCompany(company: unknown, path: string, issues: SeedIssue[]): SeedCompany | null {
  if (!isObject(company)) {
    issues.push({ path, code: 'not_object', message: 'a company must be an object' });
    return null;
  }
  const before = issues.length;
  keyIssues(company, path, COMPANY_KEYS, COMPANY_REQUIRED, issues);

  if ('name' in company) {
    const name = company.name;
    if (typeof name !== 'string' || name !== name.trim() || name === '' || name.length > MAX_NAME || CONTROL.test(name)) {
      issues.push({ path: `${path}.name`, code: 'bad_name', message: `name must be trimmed text of 1 to ${MAX_NAME} characters with no control character` });
    }
  }
  if ('canonicalDomain' in company) {
    const fault = canonicalDomainFault(company.canonicalDomain);
    if (fault !== null) issues.push({ path: `${path}.canonicalDomain`, code: 'bad_domain', message: `canonicalDomain ${fault}` });
  }
  if ('country' in company && company.country !== null && (typeof company.country !== 'string' || !/^[A-Z]{2}$/.test(company.country))) {
    issues.push({ path: `${path}.country`, code: 'bad_country', message: 'country must be an ISO 3166-1 alpha-2 code in capitals, or null when unknown' });
  }
  let website: string | null = null;
  if ('website' in company && company.website !== null) {
    const value = company.website;
    if (typeof value !== 'string' || value !== value.trim() || value.length > MAX_WEBSITE || CONTROL.test(value)) {
      issues.push({ path: `${path}.website`, code: 'bad_website', message: `website must be an http(s) address of at most ${MAX_WEBSITE} characters` });
    } else if (LINKEDIN.test(value)) {
      issues.push({ path: `${path}.website`, code: 'linkedin', message: 'a LinkedIn address is never a website (principle 9)' });
    } else {
      let url: URL | null = null;
      try {
        url = new URL(value);
      } catch {
        url = null;
      }
      if (url === null || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '') {
        issues.push({ path: `${path}.website`, code: 'bad_website', message: 'website must be an http(s) address with no user name or password' });
      } else website = value;
    }
  }

  const boards: SeedBoard[] = [];
  let boardsOk = true;
  if ('boards' in company) {
    if (!Array.isArray(company.boards)) {
      issues.push({ path: `${path}.boards`, code: 'not_array', message: 'boards must be an array' });
      boardsOk = false;
    } else if (company.boards.length === 0) {
      issues.push({ path: `${path}.boards`, code: 'no_boards', message: 'a company with no board is not a seed entry' });
      boardsOk = false;
    } else if (company.boards.length > MAX_BOARDS_PER_COMPANY) {
      issues.push({ path: `${path}.boards`, code: 'too_many', message: `at most ${MAX_BOARDS_PER_COMPANY} boards per company` });
      boardsOk = false;
    } else {
      for (const [index, board] of company.boards.entries()) {
        const valid = validateBoard(board, `${path}.boards[${index}]`, issues);
        if (valid === null) boardsOk = false;
        else boards.push(valid);
      }
    }
  }

  if (issues.length !== before || !boardsOk) return null;
  return { name: company.name as string, canonicalDomain: company.canonicalDomain as string, country: (company.country as string | null) ?? null, website, boards };
}

/**
 * Validates a parsed seed file. Collects every issue (at most `MAX_ISSUES`, then stops) so one run shows the whole list. On success the boards carry their resolved host.
 * Duplicates are checked across the whole file on what is valid so far (a company that failed its own rules is not counted twice).
 */
export function validateSeed(input: unknown, options: ValidateOptions = {}): SeedResult {
  const issues: SeedIssue[] = [];
  if (!isObject(input)) return { ok: false, issues: [{ path: '$', code: 'not_object', message: 'the seed file must be a JSON object' }] };
  keyIssues(input, '$', ['version', 'companies'], ['version', 'companies'], issues);
  if ('version' in input && input.version !== SEED_VERSION) issues.push({ path: '$.version', code: 'bad_version', message: `version must be ${SEED_VERSION}` });
  const companies: SeedCompany[] = [];
  if ('companies' in input) {
    if (!Array.isArray(input.companies)) issues.push({ path: '$.companies', code: 'not_array', message: 'companies must be an array' });
    else if (input.companies.length > MAX_COMPANIES) issues.push({ path: '$.companies', code: 'too_many', message: `at most ${MAX_COMPANIES} companies per file` });
    else {
      const domains = new Map<string, string>();
      const boardKeys = new Map<string, string>();
      for (const [index, entry] of input.companies.entries()) {
        const path = `$.companies[${index}]`;
        const company = validateCompany(entry, path, issues);
        // duplicates read the raw members too, so a company with another fault still reports its repeated key
        const rawDomain = isObject(entry) && typeof entry.canonicalDomain === 'string' ? entry.canonicalDomain : null;
        if (rawDomain !== null && canonicalDomainFault(rawDomain) === null) {
          const first = domains.get(rawDomain);
          if (first !== undefined) issues.push({ path: `${path}.canonicalDomain`, code: 'duplicate_domain', message: `repeats the canonical domain of ${first}: one company, one entry (boards of one company go in its boards array)` });
          else domains.set(rawDomain, path);
        }
        if (company !== null) {
          for (const [boardIndex, board] of company.boards.entries()) {
            const key = `${board.ats}\u0000${board.host}\u0000${board.slug.toLowerCase()}`;
            const first = boardKeys.get(key);
            const boardPath = `${path}.boards[${boardIndex}]`;
            if (first !== undefined) issues.push({ path: boardPath, code: 'duplicate_board', message: `repeats the (ats, host, slug) of ${first} (slugs compare case-insensitively)` });
            else boardKeys.set(key, boardPath);
          }
          companies.push(company);
        }
        if (issues.length >= MAX_ISSUES) break;
      }
    }
  }
  if (options.today !== undefined && issues.length === 0) {
    const limit = utcDay(options.today);
    for (const [index, company] of companies.entries()) {
      for (const [boardIndex, board] of company.boards.entries()) {
        if (board.approvedOn > limit) issues.push({ path: `$.companies[${index}].boards[${boardIndex}].approvedOn`, code: 'bad_approved_on', message: 'approvedOn is in the future' });
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues: issues.slice(0, MAX_ISSUES) };
  return { ok: true, seed: { version: SEED_VERSION, companies } };
}

/** The first issue as one line, for a CLI's stderr. */
export function describeIssues(issues: readonly SeedIssue[], limit = 5): string {
  const shown = issues.slice(0, limit).map((issue) => `${issue.path} [${issue.code}] ${issue.message}`);
  const more = issues.length > limit ? ` (+${issues.length - limit} more)` : '';
  return `${shown.join('; ')}${more}`;
}
