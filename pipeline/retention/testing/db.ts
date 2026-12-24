/**
 * Fixtures of the retention tests (row D19): plain SQL inserts into a REAL local PostgreSQL with explicit ages, so each boundary is stated as a duration before `NOW`.
 * Test support only: production code never imports it.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { DAY_MS } from '../constants.ts';

export const NOW = new Date('2026-12-24T12:00:00.000Z');
export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export { DAY_MS };
export const HASH = 'a'.repeat(64);
export const IP_HASH = 'deadbeefdeadbeef';

/** The instant `ms` before `NOW`, as the text Postgres reads. */
export const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();

type Client = Pick<pg.Client, 'query'>;

export async function resetTables(client: Client): Promise<void> {
  await client.query(
    `TRUNCATE company_cluster_state, policy_activations, recheck_requests, suggestions, classification_negatives, classifications, postings, scheduled_polls, fetches, host_permits, robots_cache, boards, companies, role_taxonomy RESTART IDENTITY CASCADE`,
  );
  await client.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('design', 'product', true)`);
  await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
  await client.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'greenhouse', 'acme', 'boards-api.greenhouse.io', 'active', '2026-01-01T00:00:00Z')`);
}

export async function addBoard(client: Client, id: number, companyId = id): Promise<void> {
  await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [companyId, `Company ${companyId}`, `c${companyId}.example`]);
  await client.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES ($1, $2, 'greenhouse', $3, 'boards-api.greenhouse.io', 'active', '2026-01-01T00:00:00Z')`, [id, companyId, `b${id}`]);
}

export async function addFetch(client: Client, ageMs: number, boardId = 1, pollId: string = randomUUID()): Promise<number> {
  const result = await client.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome) VALUES ($1, $2, $3::timestamptz, 'healthy') RETURNING id::int AS id`, [boardId, pollId, ago(ageMs)]);
  return Number(result.rows[0]?.id);
}

export async function addPoll(client: Client, ageMs: number, boardId = 1, pollId: string = randomUUID()): Promise<string> {
  await client.query(`INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at, created_at) VALUES ($1, $2, 'cadence', $3::timestamptz, $3::timestamptz)`, [pollId, boardId, ago(ageMs)]);
  return pollId;
}

export interface PostingSpec {
  readonly boardId?: number;
  readonly externalId?: string;
  readonly lifecycle?: 'open' | 'missing' | 'closed';
  /** Age of `closed_at`; required for a closed posting. */
  readonly closedAgo?: number;
  readonly clusterKey?: string | null;
}

let sequence = 0;

export async function addPosting(client: Client, spec: PostingSpec = {}): Promise<number> {
  const lifecycle = spec.lifecycle ?? 'open';
  sequence += 1;
  const closedAt = lifecycle === 'closed' ? ago(spec.closedAgo ?? 0) : null;
  const result = await client.query(
    `INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, lifecycle, closed_at, desc_excerpt, cluster_key, first_seen_at, last_seen_at)
     VALUES ($1, $2, 'https://acme.example/job', 'Product Designer', $3, $4, $5::timestamptz, $6, $7, $8::timestamptz, $8::timestamptz) RETURNING id::int AS id`,
    [spec.boardId ?? 1, spec.externalId ?? `job-${sequence}`, HASH, lifecycle, closedAt, lifecycle === 'closed' ? null : 'An excerpt.', spec.clusterKey ?? null, ago(200 * DAY_MS)],
  );
  return Number(result.rows[0]?.id);
}

/** A classification and a negative marker for the posting, under two versions (so the cascade has rows in both tables). */
export async function addClassifications(client: Client, postingId: number): Promise<void> {
  await client.query(`INSERT INTO classifications (posting_id, version, input_hash, status) VALUES ($1, 'v1', $2, 'pending')`, [postingId, HASH]);
  await client.query(`INSERT INTO classification_negatives (posting_id, version, input_hash) VALUES ($1, 'v2', $2)`, [postingId, HASH]);
}

export async function addRecheck(client: Client, postingId: number, requestedAgo: number, opts: { ipHash?: string | null; concludedFetchId?: number } = {}): Promise<number> {
  const concluded = opts.concludedFetchId !== undefined;
  const result = await client.query(
    `INSERT INTO recheck_requests (posting_id, status, requested_at, concluded_at, concluded_fetch_id, ip_hash)
     VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5, $6) RETURNING id::int AS id`,
    [postingId, concluded ? 'concluded' : 'pending', ago(requestedAgo), concluded ? ago(requestedAgo - MINUTE) : null, opts.concludedFetchId ?? null, opts.ipHash === undefined ? IP_HASH : opts.ipHash],
  );
  return Number(result.rows[0]?.id);
}

export async function addSuggestion(client: Client, createdAgo: number, ipHash: string | null = IP_HASH): Promise<number> {
  sequence += 1;
  const result = await client.query(
    `INSERT INTO suggestions (name, careers_url, created_at, ip_hash) VALUES ($1, $2, $3::timestamptz, $4) RETURNING id::int AS id`,
    [`Suggested ${sequence}`, `https://careers.example/${sequence}`, ago(createdAgo), ipHash],
  );
  return Number(result.rows[0]?.id);
}

export async function count(client: Client, sql: string, values: unknown[] = []): Promise<number> {
  return Number((await client.query(`SELECT count(*)::int AS n FROM (${sql}) q`, values)).rows[0]?.n);
}

/** Every row of the table with its `xmin`: equal before and after means no row was written (not even rewritten with the same values). */
export async function xminDigest(client: Client, table: string, key: string): Promise<string> {
  return String((await client.query(`SELECT coalesce(string_agg(${key}::text || ':' || xmin::text, ',' ORDER BY ${key}), '') AS d FROM ${table}`)).rows[0]?.d);
}

/** `xminDigest` of several tables, one after the other (a pg client runs one statement at a time). */
export async function xminDigests(client: Client, tables: readonly (readonly [string, string])[]): Promise<string[]> {
  const out: string[] = [];
  for (const [table, key] of tables) out.push(await xminDigest(client, table, key));
  return out;
}
