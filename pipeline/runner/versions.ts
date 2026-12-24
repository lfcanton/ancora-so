/**
 * Which classification versions the runner keeps current (row D15a, contract C6, backlog 234d). After a board's commit the view is FAIL-CLOSED: a posting without a
 * current-version row is invisible. So the runner sweeps the board's postings (scoped, `sweepVersion` with `scope: { boardId }`) under
 *
 *  - the ACTIVE version, when this build has a mapper whose label is the active label (a label is written only by its own mapper, D10c-5): that is what makes a new or
 *    edited posting visible; and
 *  - every STAGED CANDIDATE: a label of a mapper this build has, that is not active, that already has rows (somebody staged it with a full `sweepVersion`) and that
 *    was never live (`policy_activations` has no activation to it). Keeping it current is what keeps its coverage at 100 % between the stage and the activation
 *    (`validateVersion`, `activateVersion`). A label that WAS live and was replaced (a rollback target) is not kept current: rolling back to it needs a fresh full sweep
 *    (the rollback keeps its coverage check, so it refuses an out-of-date target rather than show a stale one).
 *
 * At most `maxCandidates` candidates are swept (each costs one scoped sweep per board per run); the rest are named in `overflow` and the summary.
 * Two small queries, read AGAIN for every board's sweep phase and for each drain (D15a-5): the membership of the staged set is not cached, not even by the pointer value, because a candidate can be staged (a full sweep, then rows exist) at any moment while a feed is being fetched.
 */
import type { Mapper } from '../rollout/mapper.ts';

interface Db {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface VersionTargets {
  readonly active: string;
  /** The mapper that writes the active label; null when this build has none (the bootstrap label `'0'`, or rules older than this code). */
  readonly activeMapper: Mapper | null;
  readonly candidates: readonly Mapper[];
  /** Staged candidates beyond the cap: reported, not swept. */
  readonly overflow: readonly string[];
}

export const READ_ACTIVE_SQL = `SELECT version FROM active_policy_version`;

export const CANDIDATE_LABELS_SQL = `
  SELECT l.version AS version,
         (EXISTS (SELECT 1 FROM classifications c WHERE c.version = l.version) OR EXISTS (SELECT 1 FROM classification_negatives n WHERE n.version = l.version)) AS has_rows,
         EXISTS (SELECT 1 FROM policy_activations a WHERE a.version = l.version) AS was_live
  FROM unnest($1::text[]) AS l(version)`;

export async function readActiveVersion(db: Db): Promise<string> {
  const row = (await db.query(READ_ACTIVE_SQL)).rows[0];
  if (row === undefined || typeof row.version !== 'string') throw new Error('active_policy_version has no row');
  return row.version;
}

export async function loadVersionTargets(db: Db, mappers: readonly Mapper[], maxCandidates: number): Promise<VersionTargets> {
  const active = await readActiveVersion(db);
  const others = mappers.filter((mapper) => mapper.version !== active);
  const staged = new Set<string>();
  if (others.length > 0) {
    const rows = (await db.query(CANDIDATE_LABELS_SQL, [others.map((mapper) => mapper.version)])).rows;
    for (const row of rows) if (row.has_rows === true && row.was_live !== true) staged.add(row.version as string);
  }
  const candidates = others.filter((mapper) => staged.has(mapper.version));
  return {
    active,
    activeMapper: mappers.find((mapper) => mapper.version === active) ?? null,
    candidates: candidates.slice(0, maxCandidates),
    overflow: candidates.slice(maxCandidates).map((mapper) => mapper.version),
  };
}
