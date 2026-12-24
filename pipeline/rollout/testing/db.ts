/**
 * Database fixtures for the rollout tests (row D10c): plain SQL through the structural `RolloutClient`, so this file imports neither `pg` nor `vitest`.
 * The role taxonomy is the REAL seed (`seedReferenceData`: every design role enabled, as the seed does today). Postings go through the core's own
 * `normalizePosting`, so their `input_hash` is the one the commit would have written. The controlled clock is `jb.as_of`, never a wait.
 * Test support only.
 */
import { seedReferenceData } from '../../../db/seed.ts';
import { normalizePosting, type NormalizedPosting } from '../../core/normalize.ts';
import { makePosting } from '../../core/fixtures/postings.ts';
import type { RawPostingInput } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { addBoard, addCompany, AS_OF, insertRow, setClock } from '../../clustering/testing/support.ts';
import type { ActivationEvidence } from '../activate.ts';
import type { RolloutClient } from '../types.ts';

export { addBoard, addCompany, AS_OF, insertRow, setClock };

/** Empties every table the rollout reads or writes, re-seeds the REAL taxonomy and `ats_terms`, and puts the pointer and the settings at their start values. */
export async function resetRolloutDb(client: RolloutClient): Promise<void> {
  await client.query(`TRUNCATE policy_activations, classifications, classification_negatives, postings, boards, companies, role_taxonomy, ats_terms RESTART IDENTITY CASCADE`);
  await seedReferenceData(client as never);
  await client.query(`UPDATE active_policy_version SET version = '0', field_policy = '{}'::jsonb, activated_at = '2026-12-01T00:00:00Z'`);
  await client.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
  await setClock(client, AS_OF);
}

/** Inserts one normalised posting (the columns the commit writes) with an explicit id. */
export async function insertPosting(client: RolloutClient, id: number | string, boardId: number, normalized: NormalizedPosting, extra: Record<string, unknown> = {}): Promise<void> {
  await insertRow(client, 'postings', {
    id,
    board_id: boardId,
    external_id: `${normalized.externalId}#${id}`,
    url: normalized.url,
    apply_url: normalized.applyUrl,
    title_raw: normalized.titleRaw,
    location_raw: normalized.locationRaw,
    workplace_raw: normalized.workplaceRaw,
    employment_type_raw: normalized.employmentTypeRaw,
    salary_raw: normalized.salaryRaw,
    department_raw: normalized.departmentRaw,
    team_raw: normalized.teamRaw,
    requisition_id: normalized.requisitionId,
    locations_raw: normalized.locationsRaw,
    salary: normalized.salary === null ? null : JSON.stringify(normalized.salary),
    desc_excerpt: normalized.descExcerpt,
    desc_hash: normalized.descHash,
    input_hash: normalized.inputHash,
    ...extra,
  });
}

/** A synthetic posting number `n` with the given overrides, inserted with id `n` on `boardId`. */
export async function addSynthetic(client: RolloutClient, n: number, boardId: number, overrides: Partial<RawPostingInput> = {}, extra: Record<string, unknown> = {}): Promise<NormalizedPosting> {
  const normalized = normalizePosting(makePosting(n, overrides));
  await insertPosting(client, n, boardId, normalized, extra);
  return normalized;
}

export const normalizeRaw = (raw: RawPosting): NormalizedPosting => normalizePosting(raw);

/** `{ posting_id: input_hash }` of a table for a version, as text keys (the digest of what a sweep wrote). */
export async function rowsOf(client: RolloutClient, table: 'classifications' | 'classification_negatives', version: string): Promise<Record<string, unknown>[]> {
  return (await client.query(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE version = $1 ORDER BY posting_id`, [version])).rows.map((row) => row.row as Record<string, unknown>);
}

/** The rows of both tables for a version, with the volatile `id` and `created_at` kept (a replay must change neither). */
export async function snapshotOf(client: RolloutClient, version: string): Promise<{ classifications: Record<string, unknown>[]; negatives: Record<string, unknown>[] }> {
  return { classifications: await rowsOf(client, 'classifications', version), negatives: await rowsOf(client, 'classification_negatives', version) };
}

/** How many postings are in BOTH tables for a version (an invariant: always 0). */
export async function inBothTables(client: RolloutClient, version: string): Promise<number> {
  const result = await client.query(
    `SELECT count(*)::int AS n FROM classifications c JOIN classification_negatives n ON n.posting_id = c.posting_id AND n.version = c.version WHERE c.version = $1`,
    [version],
  );
  return result.rows[0]?.n as number;
}

/** The pointer row. */
export async function pointer(client: RolloutClient): Promise<{ version: string; field_policy: Record<string, boolean>; activated_at: Date; activated_us: string }> {
  // `activated_us` is the timestamp at MICROSECOND precision as sortable text: a JS Date keeps milliseconds only, so two writes in one millisecond would look equal.
  return (await client.query(`SELECT version, field_policy, activated_at, to_char(activated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS activated_us FROM active_policy_version`)).rows[0] as never;
}

/** A client that counts and can intercept queries (a test double over a real connection). */
export function interceptor(inner: RolloutClient, before: (text: string, values: unknown[] | undefined, nth: number) => void | Promise<void>): RolloutClient & { readonly log: string[] } {
  const log: string[] = [];
  return {
    log,
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/\s+/).slice(0, 3).join(' '));
      await before(text, values, log.length);
      return inner.query(text, values);
    },
  };
}

/** Synthetic held-out evidence BOUND to the candidate (D11b does not exist yet: in production no real activation can happen until it does). */
export const evidenceFor = (version: string): ActivationEvidence => ({ eval: { passed: true, goldSet: 'gold-synthetic-1', split: 'held-out', version, note: 'synthetic: D11b does not exist yet' } });

/** The label the pointer holds now (what a caller that just validated would pass back as `expectedActive`). */
export async function activeLabel(client: RolloutClient): Promise<string> {
  return (await client.query(`SELECT version FROM active_policy_version`)).rows[0]?.version as string;
}

/**
 * Waits until another session is blocked on a LOCK and its statement matches `pattern` (an ILIKE pattern), polling `pg_stat_activity` from `probe`. Bounded (about 10 s):
 * a test that expects a writer to be blocked and sees none fails here instead of hanging. Test support only.
 */
export async function waitUntilBlocked(probe: RolloutClient, pattern: string, attempts = 2000): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const rows = (await probe.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock' AND query ILIKE $1`, [pattern])).rows;
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`no session was blocked on a lock with a statement like ${pattern}`);
}

/** An edit of posting `id` as the commit makes it: the new title and the hash of the new content. Returns the new hash. */
export async function editPosting(client: RolloutClient, id: number, titleRaw: string): Promise<string> {
  const normalized = normalizePosting(makePosting(id, { titleRaw, locationRaw: 'Berlin, Germany', workplaceRaw: id % 2 === 0 ? 'remote' : 'hybrid' }));
  await client.query(`UPDATE postings SET title_raw = $1, input_hash = $2 WHERE id = $3`, [normalized.titleRaw, normalized.inputHash, id]);
  return normalized.inputHash;
}

/** The audit rows, oldest first. */
export async function auditRows(client: RolloutClient): Promise<Record<string, unknown>[]> {
  return (await client.query(`SELECT id::int AS id, version, previous_version, kind, evidence, report FROM policy_activations ORDER BY id`)).rows;
}
