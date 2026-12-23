/**
 * Database fixtures for the clustering tests (row D9b): plain SQL through the structural `ClusterClient`, so this file imports
 * neither `pg` nor `vitest`. A company has boards, a board has postings; a posting may get a current classification so that
 * `visible_postings` shows it. The controlled clock is `jb.as_of` (GB-12), never a wait. Family-neutral: the role family is a parameter.
 */
import type { ClusterClient } from '../types.ts';

/** The controlled clock of every test unless it says otherwise. */
export const AS_OF = '2026-03-10T12:00:00.000Z';
export const HOUR = 3_600_000;
export const agoOf = (ms: number): string => new Date(Date.parse(AS_OF) - ms).toISOString();
/** Any 64-hex string satisfies `postings_input_hash_check`; the classification must carry the same one for the view. */
export const INPUT_HASH = 'a'.repeat(64);
export const DESC_HASH = 'b'.repeat(64);

export type Row = Record<string, unknown>;

export async function insertRow(client: ClusterClient, table: string, row: Row): Promise<void> {
  const keys = Object.keys(row);
  await client.query(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
}

export const setClock = (client: ClusterClient, value: string) => client.query(`SELECT set_config('jb.as_of', $1, false)`, [value]);

/** Tables emptied between tests, and the single-row settings the view reads. */
export async function resetDatabase(client: ClusterClient, roles: readonly (readonly [string, string])[]): Promise<void> {
  await client.query(`TRUNCATE postings, boards, companies, role_taxonomy, ats_terms RESTART IDENTITY CASCADE`);
  for (const [family, role] of roles) await insertRow(client, 'role_taxonomy', { family, role, enabled: true });
  await client.query(`UPDATE active_policy_version SET version = 'v1'`);
  await client.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
  await setClock(client, AS_OF);
}

export const addCompany = (client: ClusterClient, id: number, extra: Row = {}) =>
  insertRow(client, 'companies', { id, name: `Company ${id}`, canonical_domain: `c${id}.example`, ...extra });

/** An active board whose last healthy fetch is one hour before `AS_OF` unless overridden (`stale: true` puts it 9 hours back). */
export const addBoard = (client: ClusterClient, id: number, companyId: number, extra: Row & { stale?: boolean } = {}) => {
  const { stale, ...rest } = extra;
  return insertRow(client, 'boards', {
    id,
    company_id: companyId,
    ats: 'greenhouse',
    slug: `b${id}`,
    host: 'boards-api.greenhouse.io',
    tier: 'active',
    last_healthy_fetch_at: agoOf(stale === true ? 9 * HOUR : HOUR),
    ...rest,
  });
};

/** An open posting with a description, its own apply link and its own title unless overridden. */
export const addPosting = (client: ClusterClient, id: number | string, boardId: number, extra: Row = {}) =>
  insertRow(client, 'postings', {
    id,
    board_id: boardId,
    external_id: `e${id}`,
    url: `https://c${boardId}.example/jobs/${id}`,
    apply_url: `https://jobs.example.com/apply/${id}`,
    title_raw: `Marketing Manager ${id}`,
    desc_excerpt: 'We are hiring a marketing manager.',
    desc_hash: DESC_HASH,
    input_hash: INPUT_HASH,
    ...extra,
  });

/** A current, classified, 0.9-confidence row at `v1`, so the view shows the posting (while its board is fresh). */
export const classify = (client: ClusterClient, postingId: number | string, role: { family: string; role: string } = { family: 'marketing', role: 'growth' }) =>
  insertRow(client, 'classifications', {
    posting_id: postingId,
    version: 'v1',
    input_hash: INPUT_HASH,
    status: 'classified',
    role_family: role.family,
    role: role.role,
    role_confidence: '0.900',
    work_mode: 'hybrid',
    countries: ['DE'],
  });

/** `{id: cluster_key}` of every posting; the id is the `bigint` text (an object key is text anyway), never a number. */
export async function readKeys(client: ClusterClient): Promise<Record<string, string | null>> {
  const result = await client.query(`SELECT id::text AS id, cluster_key FROM postings ORDER BY id`);
  return Object.fromEntries(result.rows.map((row) => [row.id as string, row.cluster_key as string | null]));
}
