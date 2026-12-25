/**
 * THE ONE HOME of the source switch's SQL (row D27a, fix round). A LEAF: pure, no import, so the snapshot cut and the rollout copy (both import-restricted by `pipeline/core/neutral.test.ts`) can use it.
 *
 * `sourceEnabledSql(boardAlias)` is `NOT EXISTS (… ats_terms … NOT enabled)` for the board whose alias is `boardAlias` (a fixed identifier written in code, never data). It is the same rule as the view's
 * `coalesce(t.enabled, true)` on `t.ats = b.ats` (exact equality, no row means on). Every reader outside the view that publishes or counts postings through `boards` states the switch with THIS function:
 * the due rule (`SOURCE_ENABLED_SQL` in `pipeline/claim/dueSql.ts`), the snapshot cut (`pipeline/snapshot/cut.ts`) and the rollout copy (`pipeline/rollout/candidateSql.ts`).
 * `pipeline/sources/readers.test.ts` fails when a reader of `postings` has neither the switch nor a reason on its allow-list.
 */
export function sourceEnabledSql(boardAlias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(boardAlias)) throw new RangeError('boardAlias must be a plain SQL identifier');
  return `NOT EXISTS (SELECT 1 FROM ats_terms WHERE ats_terms.ats = ${boardAlias}.ats AND NOT ats_terms.enabled)`;
}
