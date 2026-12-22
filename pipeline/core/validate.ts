/**
 * Validation of the postings one fetch returned (C2: "body validates (required fields, unique
 * external ids ...)"). Pure.
 *
 * It is ALL-OR-NOTHING per observation, on purpose: if one posting is dropped because it is
 * malformed, it is absent from the observation, and the lifecycle machine would count a miss
 * for a posting that is still on the board (principle 1). So any invalid posting, and any
 * duplicate `externalId`, makes the whole observation `failed` (validation); nothing changes
 * until the feed is fixed or the adapter is.
 */
import { cleanTitle, locationTexts } from './normalize.ts';
import type { UnchangedPosting } from './adapter.ts';
import { rawPostingSchema, unchangedPostingSchema, type RawPosting } from './rawPosting.ts';

/** The report names at most this many issues, then counts the rest. */
export const MAX_ISSUES_REPORTED = 50;
const MAX_DUPLICATE_INDEXES = 10;

export type ValidationIssue =
  | {
      readonly code: 'invalid_posting';
      readonly index: number;
      readonly externalId: string | null;
      /** Dotted path of the failing field, for example `url` or `postedAt.value`. */
      readonly path: string;
      readonly message: string;
    }
  /**
   * `indexes` number the postings first and the unchanged entries after them: entry `i` of
   * `unchanged` is index `postings.length + i`, so a duplicate ACROSS the two lists is named too.
   */
  | { readonly code: 'duplicate_external_id'; readonly externalId: string; readonly indexes: readonly number[] }
  /** An `unchanged` entry that is not `{ externalId, revision }` (strict). `index` is its position in `unchanged`. */
  | {
      readonly code: 'invalid_unchanged';
      readonly index: number;
      readonly externalId: string | null;
      readonly path: string;
      readonly message: string;
    }
  | { readonly code: 'source_mismatch'; readonly index: number; readonly expected: string; readonly actual: string }
  | {
      readonly code: 'title_clean_mismatch';
      readonly index: number;
      readonly externalId: string;
      readonly expected: string;
      readonly actual: string;
    };

export interface ValidationResult {
  readonly ok: boolean;
  /** At most MAX_ISSUES_REPORTED, in input order (duplicates last). */
  readonly issues: readonly ValidationIssue[];
  /** The real number of issues, also when the list is truncated. */
  readonly issueCount: number;
  /** The checked postings (all of them, listed or not) when `ok`, else empty. */
  readonly postings: readonly RawPosting[];
  /** The checked `unchanged` entries (presence only) when `ok`, else empty. */
  readonly unchanged: readonly UnchangedPosting[];
}

function externalIdOf(value: unknown): string | null {
  if (typeof value === 'object' && value !== null && 'externalId' in value) {
    const id = (value as { externalId: unknown }).externalId;
    return typeof id === 'string' ? id : null;
  }
  return null;
}

/**
 * Checks every posting against `rawPostingSchema`, that `source` is the board's own source
 * key, that `titleClean` is what the shared `cleanTitle` returns, and that `externalId` is
 * unique within the feed (every duplicate is named). The optional third argument is the
 * index-then-detail `unchanged` list (presence only): each entry must be exactly
 * `{ externalId, revision }`, and its id must be unique across BOTH lists.
 */
export function validatePostings(
  postings: readonly unknown[],
  expected: { readonly source: string },
  unchanged: readonly unknown[] = [],
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const valid: RawPosting[] = [];
  const validUnchanged: UnchangedPosting[] = [];
  const indexesById = new Map<string, number[]>();

  // A plain `for` over the length, never `forEach`: `forEach` skips the holes of a sparse array, and a
  // skipped slot would vanish from the observation (a hole is `undefined`, which the schema rejects).
  for (let index = 0; index < postings.length; index += 1) {
    // OWN entries only (D7a-3): an inherited entry (on the prototype) never stands in for a missing slot.
    const candidate: unknown = Object.hasOwn(postings, index) ? postings[index] : undefined;
    const id = externalIdOf(candidate);
    if (id !== null) {
      const seen = indexesById.get(id);
      if (seen) seen.push(index);
      else indexesById.set(id, [index]);
    }
    const parsed = rawPostingSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push({
          code: 'invalid_posting',
          index,
          externalId: id,
          path: issue.path.map(String).join('.'),
          message: issue.message,
        });
      }
      continue;
    }
    const posting = parsed.data;
    if (posting.source !== expected.source) {
      issues.push({ code: 'source_mismatch', index, expected: expected.source, actual: posting.source });
    }
    const cleaned = cleanTitle(posting.titleRaw, locationTexts(posting));
    if (cleaned !== posting.titleClean) {
      issues.push({
        code: 'title_clean_mismatch',
        index,
        externalId: posting.externalId,
        expected: cleaned,
        actual: posting.titleClean,
      });
    }
    valid.push(posting);
  }

  for (let offset = 0; offset < unchanged.length; offset += 1) {
    const candidate: unknown = Object.hasOwn(unchanged, offset) ? unchanged[offset] : undefined;
    const id = externalIdOf(candidate);
    if (id !== null) {
      const index = postings.length + offset;
      const seen = indexesById.get(id);
      if (seen) seen.push(index);
      else indexesById.set(id, [index]);
    }
    const parsed = unchangedPostingSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push({ code: 'invalid_unchanged', index: offset, externalId: id, path: issue.path.map(String).join('.'), message: issue.message });
      }
      continue;
    }
    validUnchanged.push(parsed.data);
  }

  for (const [externalId, indexes] of indexesById) {
    if (indexes.length > 1) {
      issues.push({ code: 'duplicate_external_id', externalId, indexes: indexes.slice(0, MAX_DUPLICATE_INDEXES) });
    }
  }

  const ok = issues.length === 0;
  return {
    ok,
    issues: issues.slice(0, MAX_ISSUES_REPORTED),
    issueCount: issues.length,
    postings: ok ? valid : [],
    unchanged: ok ? validUnchanged : [],
  };
}

/** The postings that count as on the board: `listed: false` ones are returned but not present. */
export function listedPostings(postings: readonly RawPosting[]): RawPosting[] {
  return postings.filter((posting) => posting.listed);
}
