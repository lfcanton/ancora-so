/**
 * `possiblyInScopeSeen` (row D15a, AC-P6, backlog 195): does an observation show a title the rules do not read as `out_of_scope`? The tier machine promotes a board to
 * `active` on it and keeps it active while one was seen in the last 180 days. The verdict is the role classifier's (`classifyRole`: `in_scope` and `uncertain` both
 * count: an uncertain title may be the model's to settle later, and a board that has one must be fetched in full to find out).
 *
 * Two sources of titles, because an index-then-detail feed reports an unchanged posting as presence only (`UnchangedPosting`: an id and a stamp, no title): the
 * titles of the observation's listed postings, and for the unchanged ids the titles already STORED for the board (`loadStoredTitles`). Without the second, a board
 * whose in-scope postings are all unchanged would look like "no sighting" and drift to dormant after 180 days (backlog 195).
 */
import { classifyRole } from '../classifier/classify.ts';
import type { RoleInput } from '../classifier/types.ts';

export function anyPossiblyInScope(inputs: Iterable<RoleInput>): boolean {
  for (const input of inputs) if (classifyRole(input).decision !== 'out_of_scope') return true;
  return false;
}

interface Db {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

/** The stored title, department and team of the board's non-closed postings with these external ids. One parameterised statement. */
export async function loadStoredTitles(db: Db, boardId: number, externalIds: readonly string[]): Promise<RoleInput[]> {
  if (externalIds.length === 0) return [];
  const result = await db.query(
    `SELECT title_raw, department_raw, team_raw FROM postings WHERE board_id = $1::bigint AND external_id = ANY($2::text[]) AND lifecycle <> 'closed'`,
    [boardId, [...externalIds]],
  );
  return result.rows.map((row) => ({ titleRaw: row.title_raw as string, departmentRaw: row.department_raw as string | null, teamRaw: row.team_raw as string | null }));
}
