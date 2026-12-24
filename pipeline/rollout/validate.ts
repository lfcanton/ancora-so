/**
 * `validateVersion` (row D10c, contract C6): the candidate report of a version that was swept alongside. A plain report: NO side effect (it only
 * reads), so the Lead reads it before an activation and the activation computes the same numbers again inside its own transaction.
 *
 * COVERAGE. An open posting is COVERED when the candidate has a row for it, in `classifications` or in `classification_negatives`, whose
 * `input_hash` equals the posting's CURRENT hash (an edited posting is not covered until it is swept again). Coverage counts DISTINCT postings; `missing` = open
 * postings with neither; `duplicates` = open postings with a current row in BOTH tables (a state the sweep repairs, never creates). Activation needs `missing = 0`
 * and `duplicates = 0`.
 *
 * THE VISIBLE-COUNT DELTA is computed over ONE fixed comparison set: every posting that is `open` at validation time on a board (and a company)
 * that satisfies the view's board conditions (`active` tier, not blocked by robots, last healthy fetch younger than `board_max_age` at `jb_as_of()`,
 * company not blocked). "Visible under a version" is `visiblePostingIdsSql` (a parameterised copy of the `visible_postings` WHERE, proved equal at the
 * active version in `candidateSql.db.test.ts`). So `delta = visible(candidate) - visible(baseline)` is a change over the same postings, never a change of
 * which postings are eligible. `deltaPct = delta / max(visible(baseline), 1)`, a FRACTION (0.05 = 5 %). RULE FOR A ZERO BASELINE: the divisor is 1, so
 * 0 -> 0 is 0 (allowed), and 0 -> n is n (a ratio of at least 1, that is, at least 100 %: refused by the 5 % rule). Only the bootstrap pointer ('0',
 * nothing was ever visible) is exempt from the delta rule, and that is stated in `deltaRule`, not hidden in the number.
 *
 * ALL THE GATING NUMBERS (coverage, the three class counts, both visible counts, the comparison set) come from ONE statement, so they are one snapshot
 * of the database even under READ COMMITTED. The per-role counts are a second read, for the report only.
 *
 * It needs a connected client; inside a transaction (activation) or not (the Lead's read).
 */
import { BOARD_CONDITIONS_SQL, COMPARISON_SET_SQL, visiblePostingIdsSql } from './candidateSql.ts';
import { RolloutError } from './errors.ts';
import { BOOTSTRAP_VERSION, MAX_VISIBLE_DELTA, type RolloutClient } from './types.ts';

export type DeltaRule = 'bootstrap' | 'within-limit' | 'exceeds-limit';

export interface ValidationReport {
  readonly candidate: string;
  /**
   * The version the visible count is compared with: the active one unless the caller names another. A caller that goes on to activate passes THIS label back as
   * `expectedActive`: the activation only goes through while the pointer still holds it (D10c-2).
   */
  readonly baselineVersion: string;
  readonly activeVersion: string;
  /** `covered` counts DISTINCT open postings with a current row in either table; `duplicates` counts those with a current row in BOTH (activation refuses while it is above 0). */
  readonly coverage: { readonly openPostings: number; readonly covered: number; readonly missing: number; readonly duplicates: number };
  /** Open postings with a current row of the candidate, by class (a posting is in one class only). */
  readonly classes: { readonly classified: number; readonly pending: number; readonly negative: number };
  /** Classified rows of open postings (current hash), by role key. */
  readonly roles: Readonly<Record<string, number>>;
  readonly visible: { readonly baseline: number; readonly candidate: number };
  /** The size of the comparison set: open postings on a board and company that satisfy the view's board conditions. */
  readonly comparisonSet: number;
  readonly comparisonSetDefinition: string;
  readonly delta: number;
  readonly deltaPct: number;
  readonly maxDelta: number;
  readonly deltaRule: DeltaRule;
  /** `pending / covered` over open postings (0 when none): the workload of the model (D13). */
  readonly pendingShare: number;
  readonly minRoleConfidence: number;
  /** Classified rows (open, current hash) whose confidence is below `visibility_settings.min_role_confidence`: hidden by the threshold (backlog 227). */
  readonly inScopeBelowThreshold: number;
  /** Classified rows (open, current hash) whose role is not enabled in `role_taxonomy`: hidden by the taxonomy. */
  readonly inScopeRoleDisabled: number;
}

/** The gating numbers in ONE statement. `$1` the candidate, `$2` the baseline. */
export const REPORT_SQL = `
  WITH open_p AS NOT MATERIALIZED (SELECT p.id, p.input_hash FROM postings p WHERE p.lifecycle = 'open'),
  cand_c AS NOT MATERIALIZED (SELECT o.id, c.status, c.role_family, c.role, c.role_confidence FROM open_p o JOIN classifications c ON c.posting_id = o.id AND c.version = $1::text AND c.input_hash = o.input_hash),
  cand_n AS NOT MATERIALIZED (SELECT o.id FROM open_p o JOIN classification_negatives n ON n.posting_id = o.id AND n.version = $1::text AND n.input_hash = o.input_hash)
  SELECT
    (SELECT count(*) FROM open_p)::int AS open_postings,
    (SELECT count(*) FROM (SELECT id FROM cand_c UNION SELECT id FROM cand_n) u)::int AS covered,
    (SELECT count(*) FROM classifications c JOIN classification_negatives n ON n.posting_id = c.posting_id AND n.version = c.version JOIN postings p ON p.id = c.posting_id
      WHERE c.version = $1::text AND p.lifecycle = 'open' AND c.input_hash = p.input_hash AND n.input_hash = p.input_hash)::int AS duplicates,
    (SELECT count(*) FROM cand_c WHERE status = 'classified')::int AS classified,
    (SELECT count(*) FROM cand_c WHERE status = 'pending')::int AS pending,
    (SELECT count(*) FROM cand_n)::int AS negative,
    (SELECT count(*) FROM (${visiblePostingIdsSql('$1')}) v)::int AS visible_candidate,
    (SELECT count(*) FROM (${visiblePostingIdsSql('$2')}) v)::int AS visible_baseline,
    (SELECT count(*) FROM (${COMPARISON_SET_SQL}) v)::int AS comparison_set,
    (SELECT min_role_confidence::float8 FROM visibility_settings) AS min_role_confidence,
    (SELECT count(*) FROM cand_c, visibility_settings s WHERE cand_c.status = 'classified' AND cand_c.role_confidence < s.min_role_confidence)::int AS below_threshold,
    (SELECT count(*) FROM cand_c LEFT JOIN role_taxonomy rt ON rt.family = cand_c.role_family AND rt.role = cand_c.role WHERE cand_c.status = 'classified' AND NOT coalesce(rt.enabled, false))::int AS role_disabled,
    (SELECT version FROM active_policy_version) AS active_version`;

export const ROLES_SQL = `
  SELECT c.role, count(*)::int AS n
  FROM postings p JOIN classifications c ON c.posting_id = p.id AND c.version = $1::text AND c.input_hash = p.input_hash
  WHERE p.lifecycle = 'open' AND c.status = 'classified'
  GROUP BY c.role ORDER BY c.role`;

export const COMPARISON_SET_TEXT = `open postings on a board (tier active, not blocked by robots, last healthy fetch younger than board_max_age at jb_as_of()) of a company that is not blocked: the board conditions of visible_postings (migration 0003)`;

/** The fraction `(candidate - baseline) / max(baseline, 1)`; see the rule for a zero baseline in the header. */
export const deltaFraction = (candidate: number, baseline: number): number => (candidate - baseline) / Math.max(baseline, 1);

/** Builds the report on a client that may already be in a transaction. `baseline` defaults to the active version. */
export async function buildReport(client: RolloutClient, candidate: string, baseline?: string): Promise<ValidationReport> {
  if (typeof candidate !== 'string' || candidate === '') throw new RolloutError('invalid_argument', 'a candidate version label is needed');
  // The active version is read first only to default the baseline; the gating statement reads the pointer again itself (`active_version`).
  const first = baseline ?? ((await client.query(`SELECT version FROM active_policy_version`)).rows[0]?.version as string);
  const row = (await client.query(REPORT_SQL, [candidate, first])).rows[0] as Record<string, unknown>;
  const rolesRows = (await client.query(ROLES_SQL, [candidate])).rows;
  const roles: Record<string, number> = {};
  for (const r of rolesRows) roles[r.role as string] = r.n as number;
  const open = row.open_postings as number;
  const covered = row.covered as number;
  const visibleCandidate = row.visible_candidate as number;
  const visibleBaseline = row.visible_baseline as number;
  const activeVersion = row.active_version as string;
  const delta = visibleCandidate - visibleBaseline;
  const deltaPct = deltaFraction(visibleCandidate, visibleBaseline);
  const deltaRule: DeltaRule = (baseline ?? activeVersion) === BOOTSTRAP_VERSION ? 'bootstrap' : Math.abs(deltaPct) <= MAX_VISIBLE_DELTA ? 'within-limit' : 'exceeds-limit';
  const pending = row.pending as number;
  return Object.freeze({
    candidate,
    baselineVersion: first,
    activeVersion,
    coverage: Object.freeze({ openPostings: open, covered, missing: open - covered, duplicates: row.duplicates as number }),
    classes: Object.freeze({ classified: row.classified as number, pending, negative: row.negative as number }),
    roles: Object.freeze(roles),
    visible: Object.freeze({ baseline: visibleBaseline, candidate: visibleCandidate }),
    comparisonSet: row.comparison_set as number,
    comparisonSetDefinition: COMPARISON_SET_TEXT,
    delta,
    deltaPct,
    maxDelta: MAX_VISIBLE_DELTA,
    deltaRule,
    pendingShare: covered === 0 ? 0 : pending / covered,
    minRoleConfidence: row.min_role_confidence as number,
    inScopeBelowThreshold: row.below_threshold as number,
    inScopeRoleDisabled: row.role_disabled as number,
  });
}

/** The Lead's read: a plain report in one read-only, repeatable-read transaction (one snapshot for both statements). No side effect. */
export async function validateVersion(client: RolloutClient, options: { candidate: string; baseline?: string }): Promise<ValidationReport> {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const report = await buildReport(client, options.candidate, options.baseline);
    await client.query('COMMIT');
    return report;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export { BOARD_CONDITIONS_SQL };
