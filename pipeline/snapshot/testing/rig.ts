/**
 * The database rig of the snapshot tests (row D14a): a REAL local PostgreSQL (`npm run test:db`), the migrated schema, the real taxonomy seed, a handful of places and
 * plain SQL helpers that write a posting and its classification exactly as the pipeline would (same columns, a matching `input_hash`), so `visible_postings` shows
 * it. The controlled clock is `jb.as_of` (GB-12), never a wait. Test support only: production code never imports it.
 */
import { createHash } from 'node:crypto';
import pg from 'pg';
import { migrateTo } from '../../../db/migrate.ts';
import { seedReferenceData } from '../../../db/seed.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler } from '../../core/checkout.ts';
import { createMemoryStore, type SnapshotStore } from '../store.ts';
import { buildGeneration, type BuildDeps } from '../build.ts';
import type { BuildReport, SnapshotConn, SnapshotDb } from '../types.ts';
import { AMSTERDAM, BERLIN, LONDON, NEW_YORK } from './rows.ts';

export type Row = Record<string, unknown>;
export const HOUR = 3_600_000;
/** The cut of every test unless it says otherwise: `jb.as_of`. */
export const AS_OF = '2026-12-24T12:00:00.000Z';
export const agoOf = (ms: number, base: string = AS_OF): string => new Date(Date.parse(base) - ms).toISOString();
export const LABEL = 'rules-snap-1';

const hash = (text: string): string => createHash('sha256').update(text).digest('hex');

export interface PostingSpec {
  readonly id: number | string;
  readonly boardId: number;
  readonly title?: string;
  readonly url?: string;
  readonly applyUrl?: string | null;
  readonly lifecycle?: 'open' | 'missing' | 'closed';
  readonly closedAt?: string | null;
  readonly clusterKey?: string | null;
  readonly atsPostedAt?: string | null;
  readonly firstSeenAt?: string;
  /** Classification (version = LABEL unless `version`). `status: 'pending'` writes no role. */
  readonly version?: string;
  readonly status?: 'classified' | 'pending';
  readonly role?: string;
  readonly roleFamily?: string;
  readonly confidence?: number;
  readonly seniority?: string | null;
  readonly employmentType?: string | null;
  readonly workMode?: string | null;
  readonly remoteRegions?: string[] | null;
  readonly remoteCountries?: string[] | null;
  readonly countries?: string[] | null;
  readonly cityIds?: number[] | null;
  readonly salary?: { min: number | null; max: number | null; currency: string | null; period: string | null } | null;
  readonly fieldMeta?: Row;
  /** Extra columns of the classifications row. */
  readonly classification?: Row;
  /** Extra columns of the postings row. */
  readonly posting?: Row;
  /** Write no classification row at all. */
  readonly unclassified?: boolean;
}

/** A counting pool: every statement of every connection it hands out, the way the runner tests count. */
export interface CountingDb extends SnapshotDb {
  readonly counts: { statements: number; connections: number };
  reset(): void;
}

/** A connection of the pool with the rig's controlled clock (`jb.as_of` is a session setting: every connection needs it). */
async function clockedClient(pool: pg.Pool, clock: () => string): Promise<pg.PoolClient> {
  const client = await pool.connect();
  await client.query(`SELECT set_config('jb.as_of', $1, false)`, [clock()]);
  return client;
}

function countingDb(pool: pg.Pool, clock: () => string): CountingDb {
  const counts = { statements: 0, connections: 0 };
  return {
    counts,
    reset() {
      counts.statements = 0;
      counts.connections = 0;
    },
    async connect(): Promise<SnapshotConn> {
      const client = await clockedClient(pool, clock);
      counts.connections += 1;
      return {
        query: async (text, values) => {
          counts.statements += 1;
          return (await client.query(text, values)) as never;
        },
        release: (destroy) => client.release(destroy),
        // the wrapper forwards the error events too, so the checkout guard of the builder listens on the REAL client
        on: (event, listener) => client.on(event, listener),
        removeListener: (event, listener) => client.removeListener(event, listener),
      };
    },
  };
}

export interface SnapshotRig {
  readonly db: TestDatabase;
  readonly session: pg.Client;
  readonly pool: pg.Pool;
  readonly counted: CountingDb;
  reset(): Promise<void>;
  /** A raw connection of the pool with the controlled clock applied (not counted). */
  connect(): Promise<pg.PoolClient>;
  setClock(iso: string): Promise<void>;
  setActive(label: string, fieldPolicy?: Record<string, unknown>): Promise<void>;
  addCompany(id: number, extra?: Row): Promise<void>;
  addBoard(id: number, companyId: number, extra?: Row & { stale?: boolean; hoursAgo?: number }): Promise<void>;
  addPosting(spec: PostingSpec): Promise<void>;
  /** Builds a generation over the rig's pool with the given store (a fresh memory store by default). */
  build(overrides?: Partial<BuildDeps>, store?: SnapshotStore): Promise<BuildReport>;
  rows(sql: string, values?: unknown[]): Promise<Row[]>;
  close(): Promise<void>;
}

export async function createSnapshotRig(): Promise<SnapshotRig> {
  const db = await createTestDatabase();
  const session = await db.connect();
  await migrateTo(session, 'latest');
  const pool = attachPoolErrorHandler(new pg.Pool({ connectionString: db.url, max: 6 }));
  let clock = AS_OF;
  const counted = countingDb(pool, () => clock);

  const rig: SnapshotRig = {
    db,
    session,
    pool,
    counted,
    async reset() {
      await session.query(`TRUNCATE policy_activations, company_cluster_state, classification_negatives, classifications, postings, scheduled_polls, fetches, host_permits, boards, companies, role_taxonomy, ats_terms, geo_cities RESTART IDENTITY CASCADE`);
      await seedReferenceData(session);
      await session.query(`ALTER SEQUENCE snapshot_generation_seq RESTART WITH 1`);
      await session.query(`UPDATE active_policy_version SET version = '0', field_policy = '{}'::jsonb, activated_at = '2026-12-01T00:00:00Z'`);
      await session.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
      for (const [id, name, country] of [[BERLIN, 'Berlin', 'DE'], [LONDON, 'London', 'GB'], [NEW_YORK, 'New York City', 'US'], [AMSTERDAM, 'Amsterdam', 'NL'], [1, 'Nowhere Base', 'AQ']] as const) {
        await session.query(`INSERT INTO geo_cities (geoname_id, name, ascii_name, country_code) VALUES ($1, $2, $2, $3)`, [id, name, country]);
      }
      await rig.setClock(AS_OF);
      counted.reset();
    },
    connect: () => clockedClient(pool, () => clock),
    async setClock(iso) {
      clock = iso;
      await session.query(`SELECT set_config('jb.as_of', $1, false)`, [iso]);
    },
    async setActive(label, fieldPolicy = {}) {
      await session.query(`UPDATE active_policy_version SET version = $1, field_policy = $2::jsonb, activated_at = clock_timestamp()`, [label, JSON.stringify(fieldPolicy)]);
    },
    async addCompany(id, extra = {}) {
      await insert(session, 'companies', { id, name: `Company ${id}`, canonical_domain: `c${id}.example`, ...extra });
    },
    async addBoard(id, companyId, extra = {}) {
      const { stale, hoursAgo, ...rest } = extra;
      await insert(session, 'boards', {
        id,
        company_id: companyId,
        ats: 'greenhouse',
        slug: `b${id}`,
        host: 'boards-api.greenhouse.io',
        tier: 'active',
        last_healthy_fetch_at: agoOf((stale === true ? 9 : (hoursAgo ?? 1)) * HOUR),
        ...rest,
      });
    },
    async addPosting(spec) {
      const title = spec.title ?? `Senior Product Designer ${spec.id}`;
      const version = spec.version ?? LABEL;
      const lifecycle = spec.lifecycle ?? 'open';
      const inputHash = hash(`${spec.id}:${title}`);
      await insert(session, 'postings', {
        id: spec.id,
        board_id: spec.boardId,
        external_id: `e${spec.id}`,
        url: spec.url ?? `https://boards.example.com/c${spec.boardId}/jobs/${spec.id}`,
        apply_url: spec.applyUrl === undefined ? `https://boards.example.com/c${spec.boardId}/jobs/${spec.id}/apply` : spec.applyUrl,
        title_raw: title,
        desc_excerpt: lifecycle === 'closed' ? null : 'A description.',
        desc_hash: hash('d'),
        input_hash: inputHash,
        lifecycle,
        closed_at: lifecycle === 'closed' ? (spec.closedAt ?? agoOf(2 * HOUR)) : null,
        cluster_key: spec.clusterKey ?? null,
        ats_posted_at: spec.atsPostedAt === undefined ? agoOf(30 * HOUR) : spec.atsPostedAt,
        first_seen_at: spec.firstSeenAt ?? agoOf(40 * HOUR),
        ...spec.posting,
      });
      if (spec.unclassified === true) return;
      const status = spec.status ?? 'classified';
      const salary = spec.salary === undefined ? { min: 75000, max: 90000, currency: 'EUR', period: 'year' } : spec.salary;
      const meta = (confidence: number) => ({ source: 'rule', confidence, via: 'structured', rules: [] });
      const fieldMeta = spec.fieldMeta ?? Object.fromEntries(['seniority', 'track', 'employment_type', 'work_mode', 'remote_regions', 'remote_countries', 'countries', 'city_ids', 'salary'].map((key) => [key, meta(0.9)]));
      await insert(session, 'classifications', {
        posting_id: spec.id,
        version,
        input_hash: inputHash,
        status,
        role_family: status === 'classified' ? (spec.roleFamily ?? 'design') : null,
        role: status === 'classified' ? (spec.role ?? 'product') : null,
        role_confidence: status === 'classified' ? String(spec.confidence ?? 0.9) : null,
        seniority: spec.seniority === undefined ? 'senior' : spec.seniority,
        employment_type: spec.employmentType === undefined ? 'full_time' : spec.employmentType,
        work_mode: spec.workMode === undefined ? 'hybrid' : spec.workMode,
        remote_regions: spec.remoteRegions ?? null,
        remote_countries: spec.remoteCountries ?? null,
        countries: spec.countries === undefined ? ['DE'] : spec.countries,
        city_ids: spec.cityIds === undefined ? [BERLIN] : spec.cityIds,
        salary_min: salary?.min ?? null,
        salary_max: salary?.max ?? null,
        salary_currency: salary?.currency ?? null,
        salary_period: salary?.period ?? null,
        field_meta: JSON.stringify(fieldMeta),
        ...spec.classification,
      });
    },
    async build(overrides = {}, store = createMemoryStore()) {
      return buildGeneration({ db: counted, store, clock: () => performance.now(), ...overrides });
    },
    async rows(sql, values) {
      return (await session.query(sql, values)).rows;
    },
    async close() {
      await pool.end();
      await db.drop();
    },
  };
  return rig;
}

async function insert(client: pg.Client, table: string, row: Row): Promise<void> {
  const keys = Object.keys(row);
  await client.query(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
}
