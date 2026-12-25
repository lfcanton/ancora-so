/**
 * The per-source OFF switch (row D27a, J134 c; `ats_terms.enabled`): the three statements behind `npm run source -- list | disable | enable`, over a structural client (a `pg.Client` satisfies it;
 * nothing here imports `pg`, reads the environment or the clock: `now` is an argument).
 *
 * What the switch does is written in SQL elsewhere: `visible_postings` (migration 0015) hides every posting of a source that is off, and the due rule (`pipeline/claim/dueSql.ts`) never
 * takes, plans or prices a board of it. What THIS module does is the audit trail: `disable` writes `enabled = false`, `disabled_at` and the human's REASON into the one `ats_terms` row
 * of the source and nothing else, in ONE transaction; `enable` clears the three. No posting, board, classification or fetch row is touched either way (a test compares checksums), and no
 * tier or due time is reset. A source with no `ats_terms` row gets one on `disable` (`allow_summary` false, no terms date, a note saying it was made by the switch).
 *
 * Idempotent: `disable` of a source that is already off changes nothing and KEEPS the first reason and time (the audit trail is the first act; to change it, enable and disable again);
 * `enable` of a source that is not off changes nothing and says so.
 */
import { DISABLED_REASON_MAX } from '../../db/schema/atsTerms.ts';

export interface SwitchClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export { DISABLED_REASON_MAX };

/** The note of a row the switch had to create (the source had no `ats_terms` row): said in the row itself, so a later reader knows no terms check stands behind it. */
export const CREATED_BY_SWITCH_NOTE = 'Row created by `npm run source -- disable` (D27a): the source had no ats_terms row. allow_summary is false and no terms check is recorded (terms_checked_at is NULL): read the source\'s terms (docs/research.md) before anything else is switched on.';

/** Whole code points, the unit of `char_length`. */
const length = (value: string): number => [...value].length;

/**
 * Characters a reason may not contain (row D27c): a line break or any other C0 or C1 control (it would break the report's bullet and the one JSON line of the CLI), and the zero-width characters
 * U+200B to U+200D, U+2060 and U+FEFF (a reason made only of them would look blank and be accepted). A tab is a C0 control and is refused inside the text: a reason is one line of plain words.
 */
const FORBIDDEN_IN_REASON = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\u2060\uFEFF]/u;

/**
 * The reason as it will be stored: trimmed at both edges (whitespace, a trailing newline included); a `RangeError` (never the text) when it is blank, has a line break, a control or a zero-width
 * character inside, or is longer than the column allows. A reason made only of zero-width characters is refused for them, by name. The error names the problem and never echoes the reason.
 */
export function checkReason(reason: unknown): string {
  if (typeof reason !== 'string' || reason.trim() === '') throw new RangeError('--reason is required and must not be blank');
  const trimmed = reason.trim();
  if (FORBIDDEN_IN_REASON.test(trimmed)) throw new RangeError('--reason must not contain a line break, a control character or a zero-width character');
  if (length(trimmed) > DISABLED_REASON_MAX) throw new RangeError(`--reason must be at most ${DISABLED_REASON_MAX} characters (got ${length(trimmed)})`);
  return trimmed;
}

export interface SourceLine {
  readonly ats: string;
  /** False only when an `ats_terms` row says so; a source with no row is on. */
  readonly enabled: boolean;
  /** Whether the source has an `ats_terms` row at all. */
  readonly termsRow: boolean;
  readonly allowSummary: boolean;
  readonly disabledAt: string | null;
  readonly disabledReason: string | null;
  readonly boards: number;
  /** Rows of `visible_postings` of the source at the database's clock (0 for a source that is off, by construction). */
  readonly visiblePostings: number;
}

const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);
const num = (value: unknown): number => {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new RangeError('column is not a count');
  return n;
};

/** One line per source of `sources` (the registry), in the order given, from three read-only statements. */
export async function listSources(client: SwitchClient, sources: readonly string[]): Promise<SourceLine[]> {
  const terms = await client.query(`SELECT ats, enabled, allow_summary, disabled_at, disabled_reason FROM ats_terms WHERE ats = ANY($1::text[])`, [[...sources]]);
  const boards = await client.query(`SELECT ats, count(*)::int AS n FROM boards WHERE ats = ANY($1::text[]) GROUP BY ats`, [[...sources]]);
  const visible = await client.query(`SELECT source, count(*)::int AS n FROM visible_postings WHERE source = ANY($1::text[]) GROUP BY source`, [[...sources]]);
  return sources.map((ats): SourceLine => {
    const row = terms.rows.find((candidate) => candidate.ats === ats);
    return {
      ats,
      enabled: row === undefined ? true : row.enabled === true,
      termsRow: row !== undefined,
      allowSummary: row === undefined ? false : row.allow_summary === true,
      disabledAt: row === undefined ? null : iso(row.disabled_at),
      disabledReason: row === undefined || typeof row.disabled_reason !== 'string' ? null : row.disabled_reason,
      boards: num(boards.rows.find((candidate) => candidate.ats === ats)?.n ?? 0),
      visiblePostings: num(visible.rows.find((candidate) => candidate.source === ats)?.n ?? 0),
    };
  });
}

export interface SwitchResult {
  readonly command: 'disable' | 'enable';
  readonly ats: string;
  /** False when nothing was written (already off, or not off). */
  readonly changed: boolean;
  /** The row the switch created, on `disable` of a source that had none. */
  readonly createdRow: boolean;
  readonly enabled: boolean;
  readonly disabledAt: string | null;
  readonly disabledReason: string | null;
  /** On `enable`: the time and reason that were cleared (the audit trail leaves with the row: this line is where it is kept). */
  readonly clearedDisabledAt: string | null;
  readonly clearedDisabledReason: string | null;
  readonly message: string;
}

/**
 * Switches `ats` OFF with `reason` in ONE transaction: a single upsert of the `ats_terms` row that only fires when the source is not already off. `xmax = 0` tells an inserted row from an
 * updated one. The CHECK of the table is the last word on the reason (1 to 500 characters, not blank): the caller validates first with `checkReason`.
 */
export async function disableSource(client: SwitchClient, input: { readonly ats: string; readonly reason: string; readonly now: Date }): Promise<SwitchResult> {
  const reason = checkReason(input.reason);
  await client.query('BEGIN');
  try {
    const written = await client.query(
      `INSERT INTO ats_terms (ats, allow_summary, notes, enabled, disabled_at, disabled_reason)
       VALUES ($1, false, $2, false, $3::timestamptz, $4)
       ON CONFLICT (ats) DO UPDATE SET enabled = false, disabled_at = EXCLUDED.disabled_at, disabled_reason = EXCLUDED.disabled_reason
         WHERE ats_terms.enabled
       RETURNING (xmax = 0) AS inserted, disabled_at, disabled_reason`,
      [input.ats, CREATED_BY_SWITCH_NOTE, input.now.toISOString(), reason],
    );
    const row = written.rows[0];
    if (row !== undefined) {
      await client.query('COMMIT');
      return {
        command: 'disable',
        ats: input.ats,
        changed: true,
        createdRow: row.inserted === true,
        enabled: false,
        disabledAt: iso(row.disabled_at),
        disabledReason: typeof row.disabled_reason === 'string' ? row.disabled_reason : null,
        clearedDisabledAt: null,
        clearedDisabledReason: null,
        message: row.inserted === true ? `${input.ats} switched off (an ats_terms row was created: allow_summary false)` : `${input.ats} switched off`,
      };
    }
    // The conflict branch did not fire: the row exists and is already off. Nothing was written; read it for the answer.
    const current = await client.query(`SELECT disabled_at, disabled_reason FROM ats_terms WHERE ats = $1`, [input.ats]);
    await client.query('COMMIT');
    return {
      command: 'disable',
      ats: input.ats,
      changed: false,
      createdRow: false,
      enabled: false,
      disabledAt: iso(current.rows[0]?.disabled_at),
      disabledReason: typeof current.rows[0]?.disabled_reason === 'string' ? (current.rows[0].disabled_reason as string) : null,
      clearedDisabledAt: null,
      clearedDisabledReason: null,
      message: `${input.ats} was already switched off: nothing changed, the first reason and time are kept`,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

/** Switches `ats` back ON in ONE transaction. A source that is not off (or has no row) is a no-op that says so. Nothing else is written: boards come back in the normal due order, no tier is reset. */
export async function enableSource(client: SwitchClient, input: { readonly ats: string }): Promise<SwitchResult> {
  await client.query('BEGIN');
  try {
    const before = await client.query(`SELECT enabled, disabled_at, disabled_reason FROM ats_terms WHERE ats = $1 FOR UPDATE`, [input.ats]);
    const row = before.rows[0];
    if (row === undefined || row.enabled === true) {
      await client.query('COMMIT');
      return {
        command: 'enable',
        ats: input.ats,
        changed: false,
        createdRow: false,
        enabled: true,
        disabledAt: null,
        disabledReason: null,
        clearedDisabledAt: null,
        clearedDisabledReason: null,
        message: `${input.ats} was not switched off: nothing changed`,
      };
    }
    await client.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = $1`, [input.ats]);
    await client.query('COMMIT');
    return {
      command: 'enable',
      ats: input.ats,
      changed: true,
      createdRow: false,
      enabled: true,
      disabledAt: null,
      disabledReason: null,
      clearedDisabledAt: iso(row.disabled_at),
      clearedDisabledReason: typeof row.disabled_reason === 'string' ? row.disabled_reason : null,
      message: `${input.ats} switched on again: its boards are due in the normal order, its postings are visible as far as the other rules allow (the 8 h freshness rule among them)`,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
