/**
 * The committed read cut of the snapshot builder (row D14a, contract C1 "Generation g"). ONE `REPEATABLE READ, READ ONLY` transaction: everything the generation
 * needs is read inside it, so the blobs describe ONE instant of the database and `jb_as_of()` (the transaction's own clock, `jb.as_of` in tests) is the cut.
 *
 * Read order (the brief's): `cut_at`, the active policy row, `visible_postings` in keyset batches by `posting_id` (bounded memory), then the places, companies and
 * boards the rows need, the health aggregates, the closed postings of the last 7 days and the state of the ids that left the previous generation. Nothing is read
 * outside the transaction. The one thing that cannot be read inside it is the version FENCE (`readPolicyFence`): a re-read in a repeatable-read transaction sees the
 * snapshot, never a later change, so the fence is one fresh statement after the cut has ended.
 *
 * Principle 6: `visible_postings` is the only way a posting enters a snapshot. The rest are lookups BY KEY for what the view's rows reference (a place, a company, a
 * board) and the lifecycle of ids the previous generation already published; the tombstone query reads closed postings, which the view never holds.
 */
import { RECEIPT_TTL_MS, KNOWN_ID_TTL_MS } from '../../lib/data/schema.ts';
import { sourceEnabledSql } from '../core/sourceEnabledSql.ts';
import {
  SnapshotError,
  type ClosedPosting,
  type CutBoard,
  type CutCompany,
  type CutPlace,
  type CutPolicy,
  type CutRow,
  type DepartedPosting,
  type HealthSource,
  type SnapshotConn,
} from './types.ts';

/**
 * THE one TTL rule of closed postings (tombstones here, the known-id index and the manifest schema in `blobs.ts` and `lib/data/schema.ts`): a closure is inside the window while its age is
 * AT MOST 7 days (inclusive: `now - closed_at <= 7 d`, exactly like `isOutsideKnownIdWindow` of the reader: outside is `> 7 d`) and not in the future. Both instants are cut to
 * milliseconds first, the precision the generated ISO text has, so SQL and the JavaScript checks can never disagree about a sub-millisecond edge. The bound is in ELAPSED
 * HOURS (`interval '168 hours'`), never `'7 days'`: on a `timestamptz` a day interval is a LOCAL calendar day, which is 167 or 169 elapsed hours across a clock change in a session time
 * zone such as Europe/Madrid (the re-check of D14a-3). The cut also pins its own transaction to UTC (`SET LOCAL TIME ZONE`), so no text it reads depends on the server's zone.
 */
export const CLOSED_WINDOW = `date_trunc('milliseconds', p.closed_at) >= date_trunc('milliseconds', jb_as_of()) - interval '${KNOWN_ID_TTL_MS / 3_600_000} hours' AND date_trunc('milliseconds', p.closed_at) <= date_trunc('milliseconds', jb_as_of())`;

/** An instant as ISO text in UTC with milliseconds (what the schema's `iso.datetime` reads). */
/** An instant at MICROSECOND precision as UTC text, whatever the session time zone (the identity of the policy the fence compares and `policy.json` carries). */
const instant = (expression: string): string => `to_char((${expression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const iso = (expression: string): string => `to_char((${expression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** `visible_postings` columns, in the order `toCutRow` reads them. Ids are text, instants are ISO text, the date is text. */
export const POSTING_COLUMNS = `
  posting_id::text AS posting_id, board_id::text AS board_id, company_id::text AS company_id, policy_version, title, url, apply_url, department,
  ${iso('ats_posted_at')} AS ats_posted_at, ${iso('first_seen_at')} AS first_seen_at, cluster_key, source, allow_summary, company_name, company_logo_path, company_industry,
  ${iso('verified_at')} AS verified_at, ${iso('expires_at')} AS expires_at, role_family, role, seniority, employment_type, work_mode, remote_regions, remote_countries,
  countries, city_ids, salary_min, salary_max, salary_currency, salary_period, experience_min, experience_max, languages, visa, relocation, tools, remote_hours,
  key_skills, reports_to, portfolio, interview_process, equity, apply_by::text AS apply_by, summary, focus_tags, field_meta`;

/**
 * One keyset batch is an id WINDOW: `(from, to]`. A `LIMIT` on the view lets the planner hash-join every classification of the version for each batch (measured at 100,000
 * postings: more than 26 s a batch, a plan of O(N) per batch); a two-sided range on `posting_id` keeps it an index range scan of the posting primary key (16 ms for 2,000 rows).
 * The upper bound comes from `WINDOW_SQL`, an index-only walk of the primary key that reads no posting content.
 */
export const BATCH_SQL = `SELECT ${POSTING_COLUMNS} FROM visible_postings WHERE posting_id > $1::bigint AND posting_id <= $2::bigint ORDER BY posting_id`;
export const WINDOW_SQL = `SELECT max(id)::text AS hi FROM (SELECT id FROM postings WHERE id > $1::bigint ORDER BY id LIMIT $2::int) w`;

type Row = Record<string, unknown>;
const text = (value: unknown): string => String(value);
const nullableText = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const nullableNumber = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const list = <T,>(value: unknown): T[] | null => (Array.isArray(value) ? (value as T[]) : null);

export function toCutRow(r: Row): CutRow {
  return {
    postingId: text(r.posting_id),
    boardId: text(r.board_id),
    companyId: text(r.company_id),
    policyVersion: text(r.policy_version),
    title: text(r.title),
    url: text(r.url),
    applyUrl: nullableText(r.apply_url),
    department: nullableText(r.department),
    atsPostedAt: nullableText(r.ats_posted_at),
    firstSeenAt: text(r.first_seen_at),
    clusterKey: nullableText(r.cluster_key),
    source: text(r.source),
    allowSummary: r.allow_summary === true,
    companyName: text(r.company_name),
    companyLogoPath: nullableText(r.company_logo_path),
    companyIndustry: nullableText(r.company_industry),
    verifiedAt: text(r.verified_at),
    expiresAt: text(r.expires_at),
    roleFamily: text(r.role_family),
    role: text(r.role),
    seniority: nullableText(r.seniority),
    employmentType: nullableText(r.employment_type),
    workMode: nullableText(r.work_mode),
    remoteRegions: list<string>(r.remote_regions),
    remoteCountries: list<string>(r.remote_countries),
    countries: list<string>(r.countries),
    cityIds: list<number>(r.city_ids),
    salaryMin: nullableNumber(r.salary_min),
    salaryMax: nullableNumber(r.salary_max),
    salaryCurrency: nullableText(r.salary_currency),
    salaryPeriod: nullableText(r.salary_period),
    experienceMin: nullableNumber(r.experience_min),
    experienceMax: nullableNumber(r.experience_max),
    languages: list<string>(r.languages),
    visa: text(r.visa),
    relocation: text(r.relocation),
    tools: list<string>(r.tools),
    remoteHours: nullableText(r.remote_hours),
    keySkills: list<string>(r.key_skills),
    reportsTo: nullableText(r.reports_to),
    portfolio: text(r.portfolio),
    interviewProcess: nullableText(r.interview_process),
    equity: text(r.equity),
    applyBy: nullableText(r.apply_by),
    summary: nullableText(r.summary),
    focusTags: list<string>(r.focus_tags),
    fieldMeta: typeof r.field_meta === 'object' && r.field_meta !== null && !Array.isArray(r.field_meta) ? (r.field_meta as Record<string, unknown>) : {},
  };
}

const POLICY_SQL = `SELECT ${iso('jb_as_of()')} AS cut_at, a.version, a.field_policy, ${instant('a.activated_at')} AS activated_at,
  (SELECT ${instant('max(activated_at)')} FROM policy_activations) AS last_activation_at,
  (extract(epoch FROM s.board_max_age) * 1000)::float8 AS ttl_ms, s.min_role_confidence::float8 AS min_role_confidence
  FROM active_policy_version a CROSS JOIN visibility_settings s`;

const FENCE_SQL = `SELECT a.version, ${instant('a.activated_at')} AS activated_at, (SELECT ${instant('max(activated_at)')} FROM policy_activations) AS last_activation_at FROM active_policy_version a`;

/** The policy as the database holds it NOW (a fresh statement, outside any cut). */
export async function readPolicyFence(conn: Pick<SnapshotConn, 'query'>): Promise<Pick<CutPolicy, 'label' | 'activatedAt' | 'lastActivationAt'>> {
  const row = (await conn.query(FENCE_SQL)).rows[0];
  if (row === undefined) throw new SnapshotError('no_active_policy', 'active_policy_version has no row');
  return { label: text(row.version), activatedAt: text(row.activated_at), lastActivationAt: nullableText(row.last_activation_at) };
}

/** True when the pointer is exactly what the cut read: the same label, the same activation instant (a field-policy change moves it), the same audit tail. */
export function samePolicy(cut: CutPolicy, now: Pick<CutPolicy, 'label' | 'activatedAt' | 'lastActivationAt'>): boolean {
  return cut.label === now.label && cut.activatedAt === now.activatedAt && cut.lastActivationAt === now.lastActivationAt;
}

/** The next generation number: a Postgres sequence (C1). It runs outside any cut (a sequence is not transactional and a read-only transaction may not advance it). */
export async function nextGeneration(conn: Pick<SnapshotConn, 'query'>): Promise<number> {
  const g = Number((await conn.query(`SELECT nextval('snapshot_generation_seq')::text AS g`)).rows[0]?.g);
  if (!Number.isSafeInteger(g) || g < 1) throw new SnapshotError('invariant', 'the generation sequence returned no usable number');
  return g;
}

export interface Cut {
  readonly cutAt: string;
  readonly policy: CutPolicy;
  readonly minRoleConfidence: number;
  /** Statements run so far in this cut. */
  statements(): number;
  postings(batchSize: number): AsyncGenerator<CutRow[], void, void>;
  places(ids: readonly number[]): Promise<Map<number, CutPlace>>;
  companies(ids: readonly string[]): Promise<CutCompany[]>;
  boardsOfCompanies(ids: readonly string[]): Promise<CutBoard[]>;
  health(): Promise<HealthSource[]>;
  closedOfPrevious(ids: readonly string[]): Promise<ClosedPosting[]>;
  closedEligible(excluded: readonly string[], limit: number): Promise<{ rows: ClosedPosting[]; total: number }>;
  departed(ids: readonly string[]): Promise<Map<string, DepartedPosting>>;
  /** Ends the transaction: `COMMIT` on success, `ROLLBACK` after a failure. Safe to call twice. */
  end(success: boolean): Promise<void>;
}

const CHUNK = 5_000;
const chunks = <T,>(items: readonly T[], size = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
  return out;
};

/** Opens the cut on a connection the caller owns. The caller ends it with `end` and releases the connection. */
export async function readCut(conn: Pick<SnapshotConn, 'query'>): Promise<Cut> {
  let count = 0;
  const query = async (sql: string, values?: unknown[]): Promise<Row[]> => {
    count += 1;
    return (await conn.query(sql, values)).rows;
  };
  let open = true;
  await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await query(`SET LOCAL TIME ZONE 'UTC'`);
  try {
    const head = (await query(POLICY_SQL))[0];
    if (head === undefined) throw new SnapshotError('no_active_policy', 'active_policy_version or visibility_settings has no row');
    const policy: CutPolicy = {
      label: text(head.version),
      fieldPolicy: typeof head.field_policy === 'object' && head.field_policy !== null && !Array.isArray(head.field_policy) ? (head.field_policy as Record<string, unknown>) : {},
      activatedAt: text(head.activated_at),
      lastActivationAt: nullableText(head.last_activation_at),
    };
    // Principle 1 and C6: with the bootstrap pointer nothing was ever activated, so there is nothing true to publish.
    if (policy.label === '0' || policy.label === '') throw new SnapshotError('no_active_policy', 'no policy version has been activated (the pointer holds the bootstrap label)');
    // `expires_at = verified_at + board_max_age` is the view's; the C1 schema pins it to 8 h. The two must agree or every receipt would be a lie.
    if (Math.round(Number(head.ttl_ms)) !== RECEIPT_TTL_MS) throw new SnapshotError('ttl_mismatch', 'visibility_settings.board_max_age is not the contract receipt TTL', { databaseMs: Math.round(Number(head.ttl_ms)), contractMs: RECEIPT_TTL_MS });

    return {
      cutAt: text(head.cut_at),
      policy,
      minRoleConfidence: Number(head.min_role_confidence),
      statements: () => count,

      async *postings(batchSize) {
        let last = '0';
        for (;;) {
          const hi = (await query(WINDOW_SQL, [last, batchSize]))[0]?.hi;
          if (hi === null || hi === undefined) return;
          const rows = await query(BATCH_SQL, [last, text(hi)]);
          last = text(hi);
          if (rows.length > 0) yield rows.map(toCutRow);
        }
      },

      async places(ids) {
        const out = new Map<number, CutPlace>();
        for (const part of chunks([...new Set(ids)])) {
          for (const row of await query(`SELECT geoname_id, name, country_code FROM geo_cities WHERE geoname_id = ANY($1::int[])`, [part])) {
            out.set(Number(row.geoname_id), { name: text(row.name), country: text(row.country_code) });
          }
        }
        return out;
      },

      async companies(ids) {
        const out: CutCompany[] = [];
        for (const part of chunks([...new Set(ids)])) {
          for (const row of await query(
            `SELECT id::text AS id, name, CASE WHEN logo_blocked THEN NULL ELSE logo_path END AS logo_path, country, industry, founded, hq, size_band, website FROM companies WHERE id = ANY($1::bigint[])`,
            [part],
          )) {
            out.push({ id: text(row.id), name: text(row.name), logoPath: nullableText(row.logo_path), country: nullableText(row.country), industry: nullableText(row.industry), founded: nullableNumber(row.founded), hq: nullableText(row.hq), sizeBand: nullableText(row.size_band), website: nullableText(row.website) });
          }
        }
        return out;
      },

      async boardsOfCompanies(ids) {
        const out: CutBoard[] = [];
        for (const part of chunks([...new Set(ids)])) {
          for (const row of await query(
            `SELECT id::text AS id, company_id::text AS company_id, ats, tier, ${iso('last_healthy_fetch_at')} AS last_healthy_fetch_at FROM boards WHERE company_id = ANY($1::bigint[]) AND ${sourceEnabledSql('boards')}`,
            [part],
          )) {
            out.push({ id: text(row.id), companyId: text(row.company_id), ats: text(row.ats), tier: text(row.tier), lastHealthyFetchAt: nullableText(row.last_healthy_fetch_at) });
          }
        }
        return out;
      },

      // Per source that is ON (row D27a: a source that is switched off is not a source with boards to watch: it is absent, never listed with a cadence it does not have), from `boards` (the state at the cut) and the last 24 h of `fetches` (HTTP 429 answers). `host_permits` holds only the current parks, never a count.
      async health() {
        const rows = await query(
          `SELECT b.ats AS source,
             count(*) FILTER (WHERE b.tier = 'active')::int AS boards_active,
             count(*) FILTER (WHERE b.tier = 'active' AND b.last_healthy_fetch_at > jb_as_of() - s.board_max_age)::int AS boards_healthy,
             ${iso("min(b.last_healthy_fetch_at) FILTER (WHERE b.tier = 'active')")} AS oldest_active_receipt_at,
             count(*) FILTER (WHERE b.blocked_by_robots)::int AS robots_blocked,
             coalesce(sum(r.n), 0)::int AS count_429
           FROM boards b CROSS JOIN visibility_settings s
           LEFT JOIN LATERAL (SELECT count(*) AS n FROM fetches f WHERE f.board_id = b.id AND f.http_status = 429 AND f.started_at > jb_as_of() - interval '24 hours' AND f.started_at <= jb_as_of()) r ON true
           WHERE ${sourceEnabledSql('b')}
           GROUP BY b.ats ORDER BY b.ats`,
        );
        return rows.map((row) => ({
          source: text(row.source),
          boardsActive: Number(row.boards_active),
          boardsHealthy: Number(row.boards_healthy),
          oldestActiveReceiptAt: nullableText(row.oldest_active_receipt_at),
          count429: Number(row.count_429),
          robotsBlocked: Number(row.robots_blocked),
        }));
      },

      // (a) Closed within the TTL and in the previous generation's id index (published before, or carried in its known-id index): a CONFIRMED closure that needs no classification,
      // so a label that does not cover closed postings (D10c sweeps only non-closed ones) never takes a tombstone away. Title and company only; the role comes from the carried index.
      async closedOfPrevious(ids) {
        const out: ClosedPosting[] = [];
        for (const part of chunks([...new Set(ids)], 50_000)) {
          for (const row of await query(
            `SELECT p.id::text AS id, b.company_id::text AS company_id, co.name AS company_name, p.title_raw AS title, ${iso('p.closed_at')} AS closed_at
             FROM postings p JOIN boards b ON b.id = p.board_id JOIN companies co ON co.id = b.company_id
             WHERE p.id = ANY($1::bigint[]) AND p.lifecycle = 'closed' AND ${CLOSED_WINDOW} AND NOT co.blocked AND ${sourceEnabledSql('b')}
             ORDER BY p.closed_at DESC, p.id`,
            [part],
          )) {
            out.push({ id: text(row.id), companyId: text(row.company_id), companyName: text(row.company_name), title: text(row.title), role: null, closedAt: text(row.closed_at) });
          }
        }
        return out;
      },

      // (b) Closed within the TTL and eligible while open under the CURRENT label: classified for the posting's current hash, role enabled, confidence at the floor, company not
      // blocked. The cap is applied HERE (`LIMIT`), never after an uncapped fetch; `total` counts every eligible row so the overflow is known. `excluded` are the ids of group (a).
      async closedEligible(excluded, limit) {
        const from = `postings p
           JOIN boards b ON b.id = p.board_id
           JOIN companies co ON co.id = b.company_id
           JOIN active_policy_version a ON true
           JOIN visibility_settings s ON true
           JOIN classifications c ON c.posting_id = p.id AND c.version = a.version AND c.input_hash = p.input_hash AND c.status = 'classified'
           JOIN role_taxonomy rt ON rt.family = c.role_family AND rt.role = c.role AND rt.enabled
           WHERE p.lifecycle = 'closed' AND ${CLOSED_WINDOW} AND c.role_confidence >= s.min_role_confidence AND NOT co.blocked AND ${sourceEnabledSql('b')} AND NOT (p.id = ANY($1::bigint[]))`;
        const total = Number((await query(`SELECT count(*)::int AS n FROM ${from}`, [[...new Set(excluded)]]))[0]?.n ?? 0);
        if (limit <= 0 || total === 0) return { rows: [], total };
        const rows = await query(
          `SELECT p.id::text AS id, b.company_id::text AS company_id, co.name AS company_name, p.title_raw AS title, c.role, ${iso('p.closed_at')} AS closed_at FROM ${from} ORDER BY p.closed_at DESC, p.id LIMIT $2::int`,
          [[...new Set(excluded)], limit],
        );
        return {
          rows: rows.map((row) => ({ id: text(row.id), companyId: text(row.company_id), companyName: text(row.company_name), title: text(row.title), role: text(row.role), closedAt: text(row.closed_at) })),
          total,
        };
      },

      async departed(ids) {
        const out = new Map<string, DepartedPosting>();
        for (const part of chunks([...new Set(ids)])) {
          for (const row of await query(
            `SELECT p.id::text AS id, p.lifecycle, ${iso('p.closed_at')} AS closed_at, ${iso('b.last_healthy_fetch_at')} AS last_healthy_fetch_at FROM postings p JOIN boards b ON b.id = p.board_id WHERE p.id = ANY($1::bigint[])`,
            [part],
          )) {
            out.set(text(row.id), { id: text(row.id), lifecycle: text(row.lifecycle), closedAt: nullableText(row.closed_at), lastHealthyFetchAt: nullableText(row.last_healthy_fetch_at) });
          }
        }
        return out;
      },

      async end(success) {
        if (!open) return;
        open = false;
        await query(success ? 'COMMIT' : 'ROLLBACK');
      },
    };
  } catch (error) {
    open = false;
    await query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
