/**
 * The seed import (row D18, architecture §4.8): `seed/boards.json` into `companies` and `boards`. It reads the file's already-validated content and the database; it never fetches anything,
 * calls no model and reads no environment (the CLI, `scripts/import-seed.ts`, owns the connection and the guard).
 *
 * What it does, per company, in ONE transaction (a company that fails rolls back alone and the next one still goes):
 *   - the company is found by `canonical_domain` (one company, however many ATS boards: §4.8). A new company gets the file's name, country and website. An existing one KEEPS its name and
 *     every other column (a later source may have set them); only a NULL `country` or `website` is filled. `blocked` and `logo_blocked` are never touched.
 *   - a board is found by `(ats, host, lower(slug))`. A new one is `tier = 'candidate'`, `discovered_via = 'seed'`, `next_due_at = NULL` (never scheduled: the due order of C3 and D15c already
 *     puts candidates behind every active board, `DUE_ORDER` is not touched here), `blocked_by_robots = false`. An existing one is left as it is, except that a missing `discovered_via` is
 *     filled. A board that belongs to ANOTHER company is a reported conflict and is not moved.
 *   - the import only ADDS: a board or company in the database that is not in the file is never removed or changed (removal is a human act).
 * Throttle (D15b, backlog 192): at most `maxNew` NEW boards per run (default 50), in file order; the rest are counted as deferred by the cap and picked up by the next run. A company none of whose
 * boards would be created is not created (no empty company).
 * Terms: every ATS in the file must have an `ats_terms` row, read here; one without is refused BEFORE anything is written (`SeedTermsError`). The summary lists each ATS's flag, check date and notes.
 * `dryRun` runs the same reads inside `BEGIN READ ONLY` and writes nothing (the database itself refuses a write there).
 */
import { SEED_VERSION, describeIssues, validateSeed, type SeedCompany, type SeedFile, type SeedIssue } from './schema.ts';

export const DEFAULT_MAX_NEW = 50;
export const MAX_MAX_NEW = 10_000;
export const DISCOVERED_VIA = 'seed';
/**
 * `lock_timeout` of every company transaction (row D27c, backlog 249 d): a lock another writer holds (the ingest, a second import) that is not granted in this time fails THIS company, which is rolled back and
 * listed in `failures` (`55P03`); the others still go and the next run picks it up. The same 2 s as the report and the purge batches, below the rollout's 5 s.
 */
export const IMPORT_LOCK_TIMEOUT_MS = 2_000;
/** The conflicts and failures listed in the summary (the counts are always complete). */
const LISTED = 20;

export interface SeedClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export interface ImportOptions {
  readonly dryRun?: boolean;
  /** The most NEW boards this run creates (whole number, 0 to `MAX_MAX_NEW`); default `DEFAULT_MAX_NEW`. */
  readonly maxNew?: number;
}

/** The file did not validate. Carries the typed issues. */
export class SeedValidationError extends Error {
  readonly issues: readonly SeedIssue[];
  constructor(issues: readonly SeedIssue[]) {
    super(`the seed file is not valid: ${describeIssues(issues)}`);
    this.name = 'SeedValidationError';
    this.issues = issues;
  }
}

/** An ATS in the file has no `ats_terms` row: refused before any write (J102: a source with no terms row counts as not allowed). */
export class SeedTermsError extends Error {
  readonly missing: readonly string[];
  constructor(missing: readonly string[]) {
    super(`no ats_terms row for ${missing.join(', ')}: add its terms row (db seed, after its terms check) or remove its boards from the file; nothing was imported`);
    this.name = 'SeedTermsError';
    this.missing = missing;
  }
}

export interface TermsLine {
  readonly ats: string;
  readonly allowSummary: boolean;
  readonly termsCheckedAt: string | null;
  /** The S3 verdict lives in docs/research.md §2.1a as prose; the row's notes point to it and are printed as they are. */
  readonly notes: string | null;
  readonly boardsInFile: number;
  readonly boardsCreated: number;
}

export type BoardAction = 'create' | 'exists' | 'deferred' | 'conflict';

export interface PlanBoard {
  readonly ats: string;
  readonly host: string;
  readonly slug: string;
  readonly action: BoardAction;
}

export interface PlanCompany {
  readonly canonicalDomain: string;
  readonly company: 'new' | 'existing' | 'not_created';
  readonly boards: readonly PlanBoard[];
}

export interface ImportFailure {
  readonly canonicalDomain: string;
  /** The SQLSTATE when the database gave one, else the error's name. */
  readonly error: string;
  readonly constraint?: string;
}

export interface ImportConflict {
  readonly ats: string;
  readonly host: string;
  readonly slug: string;
  readonly seedDomain: string;
  readonly existingDomain: string;
}

/** What a run reports that is the same in a real run and a dry one. */
interface SummaryCommon {
  readonly maxNew: number;
  readonly companiesInFile: number;
  readonly boardsInFile: number;
  readonly failures: readonly ImportFailure[];
  readonly conflicts: readonly ImportConflict[];
}
interface CompanyCounts {
  readonly existing: number;
  readonly filled: number;
  readonly notCreated: number;
  readonly failed: number;
}
interface BoardCounts {
  readonly existing: number;
  readonly discoveredViaFilled: number;
  readonly deferredByCap: number;
  readonly conflicts: number;
}
type TermsLineCommon = Omit<TermsLine, 'boardsCreated'>;

/**
 * A REAL run: the counts say what was `created`. Row D27c: a DRY run says `wouldCreate` instead and has no `created` anywhere, so a number read off a dry run is never taken for what is in the database.
 */
export interface RealImportSummary extends SummaryCommon {
  readonly dryRun: false;
  readonly companies: CompanyCounts & { readonly created: number };
  readonly boards: BoardCounts & { readonly created: number };
  readonly terms: readonly (TermsLineCommon & { readonly boardsCreated: number })[];
}
export interface DryImportSummary extends SummaryCommon {
  readonly dryRun: true;
  readonly companies: CompanyCounts & { readonly wouldCreate: number };
  readonly boards: BoardCounts & { readonly wouldCreate: number };
  readonly terms: readonly (TermsLineCommon & { readonly boardsWouldCreate: number })[];
  /** Only a dry run lists what it would do, company by company. */
  readonly plan: readonly PlanCompany[];
}
export type ImportSummary = RealImportSummary | DryImportSummary;

type Row = Record<string, unknown>;

interface CompanyTally {
  companyState: 'new' | 'existing' | 'not_created';
  filled: boolean;
  created: Map<string, number>;
  existing: number;
  discoveredViaFilled: number;
  deferred: number;
  conflicts: ImportConflict[];
  plan: PlanBoard[];
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function errorLabel(error: unknown): ImportFailure['error'] {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : error instanceof Error ? error.name : 'error';
}

async function readTerms(client: SeedClient, seed: SeedFile): Promise<Map<string, Row>> {
  const used = [...new Set(seed.companies.flatMap((company) => company.boards.map((board) => board.ats)))].sort();
  const result = await client.query('SELECT ats, allow_summary, terms_checked_at, notes FROM ats_terms WHERE ats = ANY($1::text[])', [used]);
  const byAts = new Map(result.rows.map((row) => [String(row.ats), row]));
  const missing = used.filter((ats) => !byAts.has(ats));
  if (missing.length > 0) throw new SeedTermsError(missing);
  return byAts;
}

/** One company in one transaction. Throws on a database error (the caller rolls back and records it). */
async function importCompany(client: SeedClient, company: SeedCompany, capLeft: number, dryRun: boolean): Promise<CompanyTally> {
  const tally: CompanyTally = { companyState: 'existing', filled: false, created: new Map(), existing: 0, discoveredViaFilled: 0, deferred: 0, conflicts: [], plan: [] };
  const found = await client.query('SELECT id, country, website FROM companies WHERE canonical_domain = $1', [company.canonicalDomain]);
  let companyId: number | null = found.rows[0] === undefined ? null : Number(found.rows[0].id);

  // which boards exist, which belong to another company, which are new (in file order, then the cap)
  const decided: { board: SeedCompany['boards'][number]; existingId: number | null; action: BoardAction; discoveredVia: string | null }[] = [];
  let remaining = capLeft;
  for (const board of company.boards) {
    const existing = await client.query(
      `SELECT b.id, b.discovered_via, c.canonical_domain
         FROM boards b JOIN companies c ON c.id = b.company_id
        WHERE b.ats = $1 AND b.host = $2 AND lower(b.slug) = lower($3)
        ORDER BY b.id LIMIT 1`,
      [board.ats, board.host, board.slug],
    );
    const row = existing.rows[0];
    if (row === undefined) {
      if (remaining > 0) {
        remaining -= 1;
        decided.push({ board, existingId: null, action: 'create', discoveredVia: null });
      } else decided.push({ board, existingId: null, action: 'deferred', discoveredVia: null });
    } else if (String(row.canonical_domain) !== company.canonicalDomain) {
      tally.conflicts.push({ ats: board.ats, host: board.host, slug: board.slug, seedDomain: company.canonicalDomain, existingDomain: String(row.canonical_domain) });
      decided.push({ board, existingId: Number(row.id), action: 'conflict', discoveredVia: null });
    } else decided.push({ board, existingId: Number(row.id), action: 'exists', discoveredVia: text(row.discovered_via) });
  }
  const toCreate = decided.filter((entry) => entry.action === 'create');

  if (companyId === null) {
    if (toCreate.length === 0) tally.companyState = 'not_created';
    else {
      tally.companyState = 'new';
      if (!dryRun) {
        const inserted = await client.query(
          `INSERT INTO companies (name, canonical_domain, country, website) VALUES ($1, $2, $3, $4)
           ON CONFLICT (canonical_domain) DO NOTHING RETURNING id`,
          [company.name, company.canonicalDomain, company.country, company.website],
        );
        if (inserted.rows[0] !== undefined) companyId = Number(inserted.rows[0].id);
        else {
          // another writer created it between our read and our insert: it is an existing company now
          tally.companyState = 'existing';
          companyId = Number((await client.query('SELECT id FROM companies WHERE canonical_domain = $1', [company.canonicalDomain])).rows[0]?.id);
        }
      }
    }
  } else if (company.country !== null || company.website !== null) {
    // an existing company keeps its name and everything else; only a NULL is filled
    const known = found.rows[0] as Row;
    const wouldFill = (known.country === null && company.country !== null) || (known.website === null && company.website !== null);
    if (wouldFill) {
      tally.filled = true;
      if (!dryRun) {
        await client.query(
          `UPDATE companies SET country = COALESCE(country, $2::text), website = COALESCE(website, $3::text)
            WHERE id = $1 AND ((country IS NULL AND $2::text IS NOT NULL) OR (website IS NULL AND $3::text IS NOT NULL))`,
          [companyId, company.country, company.website],
        );
      }
    }
  }

  for (const entry of decided) {
    const { board } = entry;
    let action = entry.action;
    if (action === 'create') {
      if (dryRun) tally.created.set(board.ats, (tally.created.get(board.ats) ?? 0) + 1);
      else {
        const inserted = await client.query(
          `INSERT INTO boards (company_id, ats, slug, host, tier, next_due_at, blocked_by_robots, discovered_via)
           VALUES ($1, $2, $3, $4, 'candidate', NULL, false, $5)
           ON CONFLICT (ats, host, slug) DO NOTHING RETURNING id`,
          [companyId, board.ats, board.slug, board.host, DISCOVERED_VIA],
        );
        if (inserted.rows[0] !== undefined) tally.created.set(board.ats, (tally.created.get(board.ats) ?? 0) + 1);
        else {
          // created by another writer in the meantime: an existing board, left as it is
          action = 'exists';
          tally.existing += 1;
        }
      }
    } else if (action === 'exists') {
      tally.existing += 1;
      if (entry.discoveredVia === null) {
        tally.discoveredViaFilled += 1;
        if (!dryRun) await client.query('UPDATE boards SET discovered_via = $2 WHERE id = $1 AND discovered_via IS NULL', [entry.existingId, DISCOVERED_VIA]);
      }
    } else if (action === 'deferred') tally.deferred += 1;
    tally.plan.push({ ats: board.ats, host: board.host, slug: board.slug, action });
  }
  return tally;
}

/**
 * Imports a validated seed. Returns the summary; throws `SeedValidationError` (the file), `SeedTermsError` (a source with no terms row) or the database's own error when the connection itself
 * fails. A company whose transaction fails is in `failures` and the others are imported. Never writes in a dry run.
 */
export function importSeed(client: SeedClient, seed: SeedFile, options: ImportOptions & { readonly dryRun: true }): Promise<DryImportSummary>;
export function importSeed(client: SeedClient, seed: SeedFile, options?: ImportOptions & { readonly dryRun?: false }): Promise<RealImportSummary>;
export function importSeed(client: SeedClient, seed: SeedFile, options?: ImportOptions): Promise<ImportSummary>;
export async function importSeed(client: SeedClient, seed: SeedFile, options: ImportOptions = {}): Promise<ImportSummary> {
  const dryRun = options.dryRun === true;
  const maxNew = options.maxNew ?? DEFAULT_MAX_NEW;
  if (!Number.isInteger(maxNew) || maxNew < 0 || maxNew > MAX_MAX_NEW) throw new RangeError(`maxNew must be a whole number from 0 to ${MAX_MAX_NEW}`);
  // the importer never trusts what it is handed: the validator is the one gate to the database (a pure call, so it is cheap to repeat)
  const checked = validateSeed({ version: SEED_VERSION, companies: seed.companies });
  if (!checked.ok) throw new SeedValidationError(checked.issues);
  const terms = await readTerms(client, checked.seed);

  const created = new Map<string, number>();
  const inFile = new Map<string, number>();
  const failures: ImportFailure[] = [];
  const conflicts: ImportConflict[] = [];
  const plan: PlanCompany[] = [];
  const totals = { companiesCreated: 0, companiesExisting: 0, filled: 0, notCreated: 0, boardsCreated: 0, boardsExisting: 0, viaFilled: 0, deferred: 0, conflicts: 0 };

  for (const company of checked.seed.companies) {
    for (const board of company.boards) inFile.set(board.ats, (inFile.get(board.ats) ?? 0) + 1);
    await client.query(dryRun ? 'BEGIN READ ONLY' : 'BEGIN');
    try {
      await client.query(`SET LOCAL lock_timeout = ${IMPORT_LOCK_TIMEOUT_MS}`);
      const tally = await importCompany(client, company, maxNew - totals.boardsCreated, dryRun);
      await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
      // only a committed company counts
      const newBoards = [...tally.created.values()].reduce((sum, count) => sum + count, 0);
      for (const [ats, count] of tally.created) created.set(ats, (created.get(ats) ?? 0) + count);
      totals.boardsCreated += newBoards;
      totals.boardsExisting += tally.existing;
      totals.viaFilled += tally.discoveredViaFilled;
      totals.deferred += tally.deferred;
      totals.conflicts += tally.conflicts.length;
      conflicts.push(...tally.conflicts);
      if (tally.filled) totals.filled += 1;
      if (tally.companyState === 'new') totals.companiesCreated += 1;
      else if (tally.companyState === 'existing') totals.companiesExisting += 1;
      else totals.notCreated += 1;
      plan.push({ canonicalDomain: company.canonicalDomain, company: tally.companyState, boards: tally.plan });
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        throw error; // the connection is gone: nothing more can be said or done on it
      }
      const constraint = (error as { constraint?: unknown } | null)?.constraint;
      failures.push({ canonicalDomain: company.canonicalDomain, error: errorLabel(error), ...(typeof constraint === 'string' ? { constraint } : {}) });
    }
  }

  const termsLines = [...inFile.keys()].sort().map((ats) => {
    const row = terms.get(ats) as Row;
    const checkedAt = row.terms_checked_at;
    return {
      ats,
      allowSummary: row.allow_summary === true,
      termsCheckedAt: checkedAt instanceof Date ? checkedAt.toISOString() : text(checkedAt),
      notes: text(row.notes),
      boardsInFile: inFile.get(ats) ?? 0,
      newBoards: created.get(ats) ?? 0,
    };
  });
  const common = {
    maxNew,
    companiesInFile: checked.seed.companies.length,
    boardsInFile: [...inFile.values()].reduce((sum, count) => sum + count, 0),
    failures: failures.slice(0, LISTED),
    conflicts: conflicts.slice(0, LISTED),
  };
  const companyCounts = { existing: totals.companiesExisting, filled: totals.filled, notCreated: totals.notCreated, failed: failures.length };
  const boardCounts = { existing: totals.boardsExisting, discoveredViaFilled: totals.viaFilled, deferredByCap: totals.deferred, conflicts: totals.conflicts };
  const withoutNew = (line: (typeof termsLines)[number]): TermsLineCommon => ({ ats: line.ats, allowSummary: line.allowSummary, termsCheckedAt: line.termsCheckedAt, notes: line.notes, boardsInFile: line.boardsInFile });
  if (dryRun) {
    return {
      ...common,
      dryRun: true,
      companies: { ...companyCounts, wouldCreate: totals.companiesCreated },
      boards: { ...boardCounts, wouldCreate: totals.boardsCreated },
      terms: termsLines.map((line) => ({ ...withoutNew(line), boardsWouldCreate: line.newBoards })),
      plan,
    };
  }
  return {
    ...common,
    dryRun: false,
    companies: { ...companyCounts, created: totals.companiesCreated },
    boards: { ...boardCounts, created: totals.boardsCreated },
    terms: termsLines.map((line) => ({ ...withoutNew(line), boardsCreated: line.newBoards })),
  };
}
