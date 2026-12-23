/**
 * What the commit writes to `postings` (D5b decision 4), as pure functions: the content refresh
 * rule, and the set-based statements (never one query per posting). The transaction itself is
 * `commitObservation.ts`.
 *
 * Merge of two sources per posting: the lifecycle plan (`planLifecycle`: lifecycle columns, the
 * two meta instructions) and the validated `NormalizedPosting` (content columns). Rules:
 * - A posting that is `open` AFTER the plan and is listed in this observation gets its content
 *   refreshed (a fresh insert, a refresh, a reopen from `missing` or `closed`), but only when
 *   something differs: `input_hash`, or `url`, `apply_url`, `ats_posted_at`, `requisition_id` (which the hash
 *   does not cover: a changed apply link must not stay stale), `locations_raw` (in order) or `salary` (both are in the
 *   hash from version 3, D9a-1, and are compared as well: a row written before a hash change must still converge, and a
 *   reordered list must reach `/out/{id}?loc={n}`), `ats_revision` (the feed's change stamp, also outside the hash),
 *   or `descriptionNeeded`.
 * - `descriptionNeeded` (a reopen from `closed`) refills `desc_excerpt` and `desc_hash` even when
 *   `input_hash` is unchanged: the closed row lost both (backlog 184b).
 * - `clearDescription` (the closing patch) nulls both columns in the same statement.
 * - A posting the body does not CARRY (an `unchanged` id of an index-then-detail feed is present
 *   for the lifecycle, but travels without content) gets no content write and no description
 *   write: `normalized` simply has no entry for it, so every content column and the stamp stay
 *   byte-identical (D7a, backlog 185).
 * - A posting the plan left `missing` or `closed` (always the case for a non-open one in
 *   `seen_only`) gets NO content update, and neither does one the plan skipped because the
 *   observation is older than what the store already knows (an old observation never overwrites
 *   newer content).
 * - The meta keys of the machines are instructions, not columns: only the keys of the allow-lists
 *   in `columns.ts` are ever read, and an unknown key throws.
 * Pure: no `pg`, no clock.
 */
import type { NormalizedPosting } from '../core/normalize.ts';
import { PATCH_META_KEYS as POSTING_META_KEYS, type LifecyclePlan, type PostingInsert, type PostingPatch, type PostingState } from '../lifecycle/types.ts';
import {
  CHUNK_SIZE,
  POSTING_CONTENT_COLUMNS,
  POSTING_CONTENT_KEYS,
  POSTING_CONTENT_UPDATE_KEYS,
  POSTING_DESCRIPTION_COLUMNS,
  POSTING_DESCRIPTION_KEYS,
  POSTING_PATCH_COLUMNS,
  POSTING_PATCH_KEYS,
  type PgArrayType,
  type PgJsonColumnType,
  type PostingContentKey,
} from './columns.ts';

/** A stored posting: the lifecycle columns plus the few the content comparison reads. */
export interface ExistingPosting extends PostingState {
  readonly inputHash: string;
  readonly url: string;
  readonly applyUrl: string | null;
  readonly atsPostedAt: Date | null;
  /** `postings.requisition_id`, `locations_raw` and `salary` (migration 0007, D9a): compared with the feed's, outside the hash. */
  readonly requisitionId: string | null;
  readonly locationsRaw: readonly string[];
  readonly salary: NormalizedPosting['salary'];
  /** `postings.ats_revision`: compared with the feed's stamp, and what an `unchanged` entry is verified against. */
  readonly atsRevision: string | null;
}

export type DescriptionOp = 'keep' | 'set' | 'clear';

type LifecycleColumns = {
  lifecycle?: PostingPatch['lifecycle'];
  missCount?: PostingPatch['missCount'];
  closedAt?: PostingPatch['closedAt'];
  lastSeenAt?: PostingPatch['lastSeenAt'];
};

export interface PostingRowUpdate {
  readonly id: number;
  readonly externalId: string;
  /** Only the allow-listed lifecycle columns, never a meta key. */
  readonly columns: LifecycleColumns;
  /** When set, the content columns are refreshed from this posting (and so is the stamp: see `revision`). */
  readonly content: NormalizedPosting | null;
  /**
   * When set, `ats_revision` is written (to `value`, which may be null: the feed dropped its stamp).
   * Set whenever `content` is, and ALONE when only the stamp changed: a stamp-only change writes no
   * content column (D7a-4).
   */
  readonly revision: { readonly value: string | null } | null;
  readonly description: DescriptionOp;
}

export interface PostingInsertRow {
  readonly insert: PostingInsert;
  readonly posting: NormalizedPosting;
}

export interface PostingWritePlan {
  readonly inserts: readonly PostingInsertRow[];
  readonly updates: readonly PostingRowUpdate[];
}

const META = new Set<string>(POSTING_META_KEYS);
const PATCH_KEYS = new Set<string>(POSTING_PATCH_KEYS);

/** The allow-listed lifecycle columns of a patch. Throws on a key that is neither a column nor a declared meta key. */
function lifecycleColumnsOf(patch: PostingPatch): LifecycleColumns {
  for (const key of Object.keys(patch)) {
    if (!PATCH_KEYS.has(key) && !META.has(key)) throw new RangeError(`the lifecycle patch carries an unknown key "${key}"`);
  }
  const columns: Record<string, unknown> = {};
  for (const key of POSTING_PATCH_KEYS) {
    if (key in patch && patch[key] !== undefined) columns[key] = patch[key];
  }
  return columns as LifecycleColumns;
}

const sameInstant = (a: Date | null, b: Date | null): boolean => (a === null || b === null ? a === b : a.getTime() === b.getTime());

/** Same list, same order (the order is a contract: `/out/{id}?loc={n}` indexes into it). */
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

/** Same structured pay: both absent, or the four members equal (jsonb does not keep key order, so no JSON text comparison). */
function sameSalary(a: NormalizedPosting['salary'], b: NormalizedPosting['salary']): boolean {
  if (a === null || b === null) return a === b;
  return a.min === b.min && a.max === b.max && a.currency === b.currency && a.period === b.period;
}

/** Does the feed say something the stored content does not? (The stamp is judged apart: `revisionDiffers`.) */
function contentDiffers(stored: ExistingPosting, posting: NormalizedPosting): boolean {
  return (
    stored.inputHash !== posting.inputHash ||
    stored.url !== posting.url ||
    stored.applyUrl !== posting.applyUrl ||
    !sameInstant(stored.atsPostedAt, posting.atsPostedAt) ||
    stored.requisitionId !== posting.requisitionId ||
    !sameList(stored.locationsRaw, posting.locationsRaw) ||
    !sameSalary(stored.salary, posting.salary)
  );
}

/**
 * A new stamp over identical content is written (the next fetch's `known` map must carry it), and
 * ALONE: it is not a reason to rewrite the content columns nor to refresh the description.
 */
const revisionDiffers = (stored: ExistingPosting, posting: NormalizedPosting): boolean => stored.atsRevision !== posting.atsRevision;

/**
 * Merges the lifecycle plan with the validated postings into the row writes. `normalized` is the
 * whole validated body (listed or not); `existing` the rows the plan was computed from.
 */
export function planPostingWrites(
  existing: readonly ExistingPosting[],
  normalized: readonly NormalizedPosting[],
  plan: LifecyclePlan,
): PostingWritePlan {
  const byExternalId = new Map(normalized.map((posting) => [posting.externalId, posting]));
  const planned = new Map(plan.updates.map((update) => [update.id, update]));
  const observed = plan.observedAt.getTime();

  const inserts: PostingInsertRow[] = plan.inserts.map((insert) => {
    const posting = byExternalId.get(insert.externalId);
    if (posting === undefined) throw new RangeError(`the plan inserts ${insert.externalId}, which the body does not carry`);
    return { insert, posting };
  });

  const updates: PostingRowUpdate[] = [];
  for (const stored of existing) {
    const update = planned.get(stored.id);
    const patch: PostingPatch = update?.patch ?? {};
    const columns = lifecycleColumnsOf(patch);
    const posting = byExternalId.get(stored.externalId);

    let content: NormalizedPosting | null = null;
    let revision: PostingRowUpdate['revision'] = null;
    let description: DescriptionOp = patch.clearDescription === true ? 'clear' : 'keep';
    if (plan.mode !== 'none' && posting !== undefined && posting.listed && description !== 'clear') {
      const known = Math.max(stored.lastSeenAt.getTime(), stored.closedAt?.getTime() ?? Number.NEGATIVE_INFINITY);
      const lifecycleAfter = columns.lifecycle ?? stored.lifecycle;
      const needsDescription = patch.descriptionNeeded === true;
      if (observed >= known && lifecycleAfter === 'open') {
        if (needsDescription || contentDiffers(stored, posting)) {
          content = posting;
          revision = { value: posting.atsRevision };
          if (needsDescription || stored.inputHash !== posting.inputHash) description = 'set';
        } else if (revisionDiffers(stored, posting)) {
          revision = { value: posting.atsRevision };
        }
      }
    }

    if (Object.keys(columns).length === 0 && content === null && revision === null && description === 'keep') continue;
    updates.push({ id: stored.id, externalId: stored.externalId, columns, content, revision, description });
  }
  return { inserts, updates };
}

// ---------------------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------------------

export interface Statement {
  readonly text: string;
  readonly values: unknown[];
}

/** A JS value as a node-postgres parameter: instants as ISO strings (cast by the statement), `undefined` as null. */
export function toParam(value: unknown): unknown {
  if (value === undefined) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export function chunk<T>(items: readonly T[], size: number = CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
  return out;
}

interface ArrayColumn {
  readonly name: string;
  readonly type: PgArrayType | 'bool' | 'bigint';
  readonly values: readonly unknown[];
}

/**
 * The value a content column sends: a column that is a Postgres array or jsonb travels as ONE JSON text per row
 * (`columns.ts`), anything else as it is.
 */
function contentValue(key: PostingContentKey, value: unknown): unknown {
  return 'sql' in POSTING_CONTENT_COLUMNS[key] && value !== null && value !== undefined ? JSON.stringify(value) : value;
}

/** The expression that turns what `contentValue` sent back into the column's own type, in order for a list. */
function contentExpression(key: PostingContentKey, name: string): string {
  const spec = POSTING_CONTENT_COLUMNS[key] as { readonly sql?: PgJsonColumnType };
  if (spec.sql === 'text[]') return `ARRAY(SELECT e.t FROM jsonb_array_elements_text(${name}::jsonb) WITH ORDINALITY AS e(t, ord) ORDER BY e.ord)`;
  if (spec.sql === 'jsonb') return `${name}::jsonb`;
  return name;
}

/** `unnest($2::t[], …) AS v(name, …)` and the parameter list for the columns, starting at `$first`. */
function unnestOf(columns: readonly ArrayColumn[], first: number): { sql: string; values: unknown[][] } {
  const arrays = columns.map((column, index) => `$${first + index}::${column.type}[]`).join(', ');
  const names = columns.map((column) => column.name).join(', ');
  return { sql: `unnest(${arrays}) AS v(${names})`, values: columns.map((column) => column.values.map(toParam)) };
}

/**
 * INSERT for up to `CHUNK_SIZE` new postings: `$1` is the board id, the rest are arrays. The
 * lifecycle columns come from the plan's insert (`open`, 0 misses, not closed, first and last
 * seen at the observation), the content from the validated posting.
 */
export function buildInsertStatement(boardId: number, rows: readonly PostingInsertRow[]): Statement {
  const columns: ArrayColumn[] = [
    { name: 'external_id', type: 'text', values: rows.map((row) => row.insert.externalId) },
    { name: POSTING_PATCH_COLUMNS.lifecycle.column, type: 'text', values: rows.map((row) => row.insert.lifecycle) },
    { name: POSTING_PATCH_COLUMNS.missCount.column, type: 'int', values: rows.map((row) => row.insert.missCount) },
    { name: POSTING_PATCH_COLUMNS.closedAt.column, type: 'timestamptz', values: rows.map((row) => row.insert.closedAt) },
    { name: 'first_seen_at', type: 'timestamptz', values: rows.map((row) => row.insert.firstSeenAt) },
    { name: POSTING_PATCH_COLUMNS.lastSeenAt.column, type: 'timestamptz', values: rows.map((row) => row.insert.lastSeenAt) },
    ...POSTING_CONTENT_KEYS.map((key) => ({ name: POSTING_CONTENT_COLUMNS[key].column, type: POSTING_CONTENT_COLUMNS[key].type, values: rows.map((row) => contentValue(key, row.posting[key])) })),
    ...POSTING_DESCRIPTION_KEYS.map((key) => ({ name: POSTING_DESCRIPTION_COLUMNS[key].column, type: POSTING_DESCRIPTION_COLUMNS[key].type, values: rows.map((row) => row.posting[key]) })),
  ];
  const names = columns.map((column) => column.name);
  const expressions = names.map((name) => {
    const key = POSTING_CONTENT_KEYS.find((candidate) => POSTING_CONTENT_COLUMNS[candidate].column === name);
    return key === undefined ? `v.${name}` : contentExpression(key, `v.${name}`);
  });
  const { sql, values } = unnestOf(columns, 2);
  return {
    text: `INSERT INTO postings (board_id, ${names.join(', ')}) SELECT $1::bigint, ${expressions.join(', ')} FROM ${sql}`,
    values: [boardId, ...values],
  };
}

/**
 * UPDATE for up to `CHUNK_SIZE` postings of one board, whatever columns each one changes: every
 * column has a flag array (`set_<column>`) and keeps the stored value where its flag is false, so
 * the number of statements does not depend on how the patches differ. `$1` is the board id.
 */
export function buildUpdateStatement(boardId: number, rows: readonly PostingRowUpdate[]): Statement {
  const columns: ArrayColumn[] = [{ name: 'id', type: 'bigint', values: rows.map((row) => row.id) }];
  const assignments: string[] = [];

  for (const key of POSTING_PATCH_KEYS) {
    const { column, type } = POSTING_PATCH_COLUMNS[key];
    columns.push({ name: `set_${column}`, type: 'bool', values: rows.map((row) => key in row.columns && row.columns[key] !== undefined) });
    columns.push({ name: column, type, values: rows.map((row) => row.columns[key] ?? null) });
    assignments.push(`${column} = CASE WHEN v.set_${column} THEN v.${column} ELSE p.${column} END`);
  }

  // A statement for rows that carry no content at all (a presence-only poll, a lifecycle or stamp change) names no content
  // column, so none of them is TARGETED by the UPDATE (D9a-2: `UPDATE OF requisition_id, locations_raw, salary` triggers,
  // and a row that changes nothing there must not fire them). `commitObservation` sends such rows in a statement of their own.
  if (rows.some((row) => row.content !== null)) {
    columns.push({ name: 'set_content', type: 'bool', values: rows.map((row) => row.content !== null) });
    for (const key of POSTING_CONTENT_UPDATE_KEYS) {
      const { column, type } = POSTING_CONTENT_COLUMNS[key];
      columns.push({ name: column, type, values: rows.map((row) => (row.content === null ? null : contentValue(key, row.content[key]))) });
      assignments.push(`${column} = CASE WHEN v.set_content THEN ${contentExpression(key, `v.${column}`)} ELSE p.${column} END`);
    }
  }

  // The stamp has its own flag: a stamp-only change (content null) writes it and no content column (D7a-4).
  const revision = POSTING_CONTENT_COLUMNS.atsRevision;
  columns.push({ name: 'set_ats_revision', type: 'bool', values: rows.map((row) => row.revision !== null) });
  columns.push({ name: revision.column, type: revision.type, values: rows.map((row) => row.revision?.value ?? null) });
  assignments.push(`${revision.column} = CASE WHEN v.set_ats_revision THEN v.${revision.column} ELSE p.${revision.column} END`);

  columns.push({ name: 'description_op', type: 'text', values: rows.map((row) => row.description) });
  for (const key of POSTING_DESCRIPTION_KEYS) {
    const { column, type } = POSTING_DESCRIPTION_COLUMNS[key];
    columns.push({ name: column, type, values: rows.map((row) => row.content?.[key] ?? null) });
    assignments.push(`${column} = CASE v.description_op WHEN 'set' THEN v.${column} WHEN 'clear' THEN NULL ELSE p.${column} END`);
  }

  const { sql, values } = unnestOf(columns, 2);
  return {
    text: `UPDATE postings AS p SET ${assignments.join(', ')} FROM ${sql} WHERE p.id = v.id AND p.board_id = $1::bigint`,
    values: [boardId, ...values],
  };
}
