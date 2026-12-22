/**
 * `loadKnownPostings` (D7a, backlog 185): the board's stored postings an index-then-detail adapter
 * may report as UNCHANGED, as external id to the stored `postings.ats_revision`. The runner (D15a)
 * calls it before the fetch and passes the map as `FetchContext.known`; the adapter (D7b) reads it.
 *
 * ONLY postings that are not `closed` and have a revision are in it:
 * - a `closed` row lost its description when it closed, so if its id returns it must arrive as a
 *   full posting (`descriptionNeeded`), never as presence only;
 * - a row with no stamp (stored before the stamp existed, or by a feed that has none) has nothing
 *   to compare with, so it is fetched in full.
 * A posting with an EMPTY description still has its revision and is in the map: there is nothing to
 * refetch. A `missing` row is in it (its description is intact; being listed again reopens it).
 *
 * Structural pool like the rest of `pipeline/commit/` (no `pg` import): a `pg.Pool` or `pg.Client`
 * satisfies it. One parameterised statement, scoped to the board.
 */
export interface KnownPostingsDb {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export async function loadKnownPostings(db: KnownPostingsDb, boardId: number | string): Promise<ReadonlyMap<string, string>> {
  const valid = typeof boardId === 'number' ? Number.isSafeInteger(boardId) : /^[0-9]{1,18}$/.test(boardId);
  if (!valid) throw new RangeError(`loadKnownPostings: board id ${String(boardId)} is not an integer`);
  const result = await db.query(
    `SELECT external_id, ats_revision FROM postings
      WHERE board_id = $1::bigint AND lifecycle <> 'closed' AND ats_revision IS NOT NULL`,
    [boardId],
  );
  const known = new Map<string, string>();
  for (const row of result.rows) known.set(row.external_id as string, row.ats_revision as string);
  return known;
}
