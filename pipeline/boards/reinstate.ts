/**
 * Reinstate a `gone` board (row D27b; the human step `applyObservation` always promised: "a human reinstates a `gone` board"). The statements behind
 * `npm run board -- reinstate`, over a structural client (a `pg.Client` satisfies it; nothing here imports `pg`, reads the environment or the clock: `now` is an argument).
 *
 * THE STATE MACHINE. A `gone` board goes to tier `candidate` with `not_found_count` 0, `first_not_found_at` NULL, `consecutive_failures` 0, no lease, and `next_due_at` = now, so the next
 * run claims it (the candidate rules of D15c decide its place in the order); its first healthy fetch makes it `watching` or `active` as for any new board. Everything else of the row stays as it
 * was (`last_fetch_at`, `last_healthy_fetch_at`, `last_job_count`, `cadence_seconds`, `blocked_by_robots`, the suspect cache): a board that was `gone` by mistake keeps its history. A board that is
 * NOT `gone` is a no-op that says so (so the command is idempotent: the second run changes nothing). One transaction, one `UPDATE … WHERE tier = 'gone'`; it writes `boards` and nothing else
 * (no posting, company, fetch row or `ats_terms`).
 *
 * THE AUDIT. The project has no audit table for operator actions on boards (`policy_activations` is the pointer's; `ats_terms.disabled_*` is the source switch's own row), and a migration was not
 * wanted. So the audit is the result itself: the CLI prints, for every board it touched, the PREVIOUS state (tier, counts, first sighting, last fetch, due time) and the reason, as one JSON line.
 * It is the Lead's call whether that stays a printed line or becomes a table.
 */
import { checkReason } from '../sources/switch.ts';

export interface BoardClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/** `--all-gone-of` reinstates at most this many boards in one transaction: more is refused (nothing is written), so a mistake cannot take a whole large source back at once. */
export const REINSTATE_CAP = 500;

export type ReinstateTarget =
  | { readonly kind: 'id'; readonly id: number }
  | { readonly kind: 'board'; readonly ats: string; readonly slug: string; readonly host?: string }
  | { readonly kind: 'allGoneOf'; readonly ats: string };

export interface ReinstateInput {
  readonly target: ReinstateTarget;
  /** Required for `allGoneOf`, optional otherwise; at most 500 characters. Printed with the result. */
  readonly reason: string | null;
  readonly now: Date;
}

export interface BoardLine {
  readonly id: number;
  readonly ats: string;
  readonly slug: string;
  readonly host: string;
  /** True when this board was `gone` and is now a candidate; false when it was not `gone` (nothing written). */
  readonly reinstated: boolean;
  /** The state BEFORE the command (the audit). */
  readonly previous: {
    readonly tier: string;
    readonly notFoundCount: number;
    readonly firstNotFoundAt: string | null;
    readonly consecutiveFailures: number;
    readonly lastFetchAt: string | null;
    readonly lastHealthyFetchAt: string | null;
    readonly nextDueAt: string | null;
  };
}

export interface ReinstateResult {
  readonly command: 'reinstate';
  /** False when nothing was written (no board was `gone`). */
  readonly changed: boolean;
  readonly reinstated: number;
  readonly unchanged: number;
  readonly reason: string | null;
  readonly at: string;
  readonly boards: readonly BoardLine[];
  readonly message: string;
}

const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);
const shown = (value: string): string => JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);

const COLUMNS = `id::text AS id, ats, slug, host, tier, not_found_count, first_not_found_at, consecutive_failures, last_fetch_at, last_healthy_fetch_at, next_due_at`;

function lineOf(row: Record<string, unknown>, reinstated: boolean): BoardLine {
  return {
    id: Number(row.id),
    ats: row.ats as string,
    slug: row.slug as string,
    host: row.host as string,
    reinstated,
    previous: {
      tier: row.tier as string,
      notFoundCount: Number(row.not_found_count),
      firstNotFoundAt: iso(row.first_not_found_at),
      consecutiveFailures: Number(row.consecutive_failures),
      lastFetchAt: iso(row.last_fetch_at),
      lastHealthyFetchAt: iso(row.last_healthy_fetch_at),
      nextDueAt: iso(row.next_due_at),
    },
  };
}

/** Validates the reason the way the source switch does (trimmed, 1 to 500 characters); optional unless `required`. */
export function checkBoardReason(reason: unknown, required: boolean): string | null {
  if (reason === undefined || reason === null) {
    if (required) throw new RangeError('--reason is required with --all-gone-of and must not be blank');
    return null;
  }
  return checkReason(reason);
}

/** Reinstates the target in ONE transaction. Throws a `RangeError` that names the problem (an unknown board, an ambiguous slug, more than the cap); a refusal writes nothing. */
export async function reinstateBoards(client: BoardClient, input: ReinstateInput): Promise<ReinstateResult> {
  const reason = checkBoardReason(input.reason, input.target.kind === 'allGoneOf');
  await client.query('BEGIN');
  try {
    let rows: Record<string, unknown>[];
    const { target } = input;
    if (target.kind === 'id') {
      rows = (await client.query(`SELECT ${COLUMNS} FROM boards WHERE id = $1 FOR UPDATE`, [target.id])).rows;
      if (rows.length === 0) throw new RangeError(`unknown board: no board with id ${target.id}`);
    } else if (target.kind === 'board') {
      rows = (
        await client.query(`SELECT ${COLUMNS} FROM boards WHERE ats = $1 AND slug = $2 AND ($3::text IS NULL OR host = $3) ORDER BY id FOR UPDATE`, [target.ats, target.slug, target.host ?? null])
      ).rows;
      if (rows.length === 0) throw new RangeError(`unknown board: no ${target.ats} board ${shown(target.slug)}${target.host === undefined ? '' : ` on host ${shown(target.host)}`}`);
      if (rows.length > 1) throw new RangeError(`ambiguous board: ${rows.length} ${target.ats} boards are called ${shown(target.slug)} (hosts: ${rows.map((row) => shown(String(row.host))).join(', ')}); give --host`);
    } else {
      rows = (await client.query(`SELECT ${COLUMNS} FROM boards WHERE ats = $1 AND tier = 'gone' ORDER BY id LIMIT $2 FOR UPDATE`, [target.ats, REINSTATE_CAP + 1])).rows;
      if (rows.length > REINSTATE_CAP) throw new RangeError(`more than ${REINSTATE_CAP} gone ${target.ats} boards: refused, nothing was written (reinstate them in smaller groups, by board)`);
    }
    const gone = rows.filter((row) => row.tier === 'gone');
    if (gone.length > 0) {
      const written = await client.query(
        `UPDATE boards
            SET tier = 'candidate', not_found_count = 0, first_not_found_at = NULL, consecutive_failures = 0,
                lease_owner = NULL, lease_token = NULL, lease_until = NULL, next_due_at = $2::timestamptz
          WHERE id = ANY($1::bigint[]) AND tier = 'gone'`,
        [gone.map((row) => row.id), input.now.toISOString()],
      );
      if (written.rowCount !== gone.length) throw new Error(`reinstate wrote ${String(written.rowCount)} rows, expected ${gone.length}`);
    }
    await client.query('COMMIT');
    const boards = rows.map((row) => lineOf(row, row.tier === 'gone'));
    const subject = target.kind === 'allGoneOf' ? `${target.ats} boards` : 'board';
    return {
      command: 'reinstate',
      changed: gone.length > 0,
      reinstated: gone.length,
      unchanged: rows.length - gone.length,
      reason,
      at: input.now.toISOString(),
      boards,
      message:
        gone.length > 0
          ? `${gone.length} ${subject} reinstated as candidate (next run fetches ${gone.length === 1 ? 'it' : 'them'})`
          : target.kind === 'allGoneOf'
            ? `no ${target.ats} board is gone: nothing changed`
            : `the board is not gone (tier ${String(rows[0]?.tier)}): nothing changed`,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
