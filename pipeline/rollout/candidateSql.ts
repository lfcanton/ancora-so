/**
 * The visibility rule of `visible_postings`, as a PARAMETERISED COPY that takes the version as a parameter (row D10c; principle 6).
 *
 * WHY A COPY: the view reads the active version from the pointer, so it cannot answer "what would be visible under a candidate?". The rollout
 * needs exactly that to compute the visible-count delta. Extracting a function into the view would change the one place the web reads, so the
 * rule is copied here, next to this comment, and `candidateSql.db.test.ts` PROVES the copy: with `version = active` it returns exactly the rows
 * of `SELECT posting_id FROM visible_postings` on a populated fixture, and it reads the view's own definition so that a later migration that
 * changes the view makes that test fail until this copy follows.
 *
 * THE COPY OF: `db/migrations/0003_visible_postings.sql` as REPLACED by `0015_source_switch.sql` (row D27a), the `WHERE` and the joins of the view (the `LEFT JOIN ats_terms`
 * feeds `allow_summary`, a column, and, since 0015, the source's off switch, which IS a row filter: the copy states it as a `NOT EXISTS`, the same rule). Conditions, in the view's own order:
 *   lifecycle = 'open'; status 'classified'; the (role_family, role) pair enabled in `role_taxonomy`; `role_confidence >= min_role_confidence`;
 *   the board's last healthy fetch younger than `board_max_age` at `jb_as_of()`; the board `active` and not blocked by robots; the company not blocked; the board's source not switched off (`ats_terms.enabled`, no row counts as on, 0015);
 *   and the classification joined only when its `input_hash` equals the posting's current one.
 *
 * Pure: strings only.
 */
import { sourceEnabledSql } from '../core/sourceEnabledSql.ts';

/** The conditions of the board and of the company (everything in the view's WHERE that is not about the classification or the posting). */
export const BOARD_CONDITIONS_SQL = `b.last_healthy_fetch_at > jb_as_of() - s.board_max_age
    AND b.tier = 'active'
    AND NOT b.blocked_by_robots
    AND NOT co.blocked
    AND ${sourceEnabledSql('b')}`;

/**
 * The posting ids visible under the version in the placeholder `versionParam` (for example `'$1'`; the caller casts it with `::text` where it needs to).
 * One row per visible posting: `classifications` is unique on `(posting_id, version)` and every other join is on a primary key.
 */
export function visiblePostingIdsSql(versionParam: string): string {
  return `SELECT p.id AS posting_id
  FROM visibility_settings s
  JOIN classifications c ON c.version = ${versionParam}::text
  JOIN postings p ON p.id = c.posting_id AND p.input_hash = c.input_hash
  JOIN boards b ON b.id = p.board_id
  JOIN companies co ON co.id = b.company_id
  JOIN role_taxonomy rt ON rt.family = c.role_family AND rt.role = c.role
  WHERE p.lifecycle = 'open'
    AND c.status = 'classified'
    AND rt.enabled
    AND c.role_confidence >= s.min_role_confidence
    AND ${BOARD_CONDITIONS_SQL}`;
}

/**
 * The FIXED COMPARISON SET of the visible-count delta: every posting that is `open` at validation time on a board (and a company) that satisfies
 * the view's board conditions. A posting is visible under a version only if it is in this set (the conditions above are a superset of these), so
 * `visible(candidate) - visible(active)` is a change over ONE set of postings and never a change of what is eligible.
 */
export const COMPARISON_SET_SQL = `SELECT p.id AS posting_id
  FROM visibility_settings s
  CROSS JOIN postings p
  JOIN boards b ON b.id = p.board_id
  JOIN companies co ON co.id = b.company_id
  WHERE p.lifecycle = 'open'
    AND ${BOARD_CONDITIONS_SQL}`;
