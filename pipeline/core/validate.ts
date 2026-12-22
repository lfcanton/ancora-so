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
import { rawPostingSchema, type RawPosting } from './rawPosting.ts';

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
  | { readonly code: 'duplicate_external_id'; readonly externalId: string; readonly indexes: readonly number[] }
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
 * unique within the feed (every duplicate is named).
 */
export function validatePostings(postings: readonly unknown[], expected: { readonly source: string }): ValidationResult {
  const issues: ValidationIssue[] = [];
  const valid: RawPosting[] = [];
  const indexesById = new Map<string, number[]>();

  postings.forEach((candidate, index) => {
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
      return;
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
  });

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
  };
}

/** The postings that count as on the board: `listed: false` ones are returned but not present. */
export function listedPostings(postings: readonly RawPosting[]): RawPosting[] {
  return postings.filter((posting) => posting.listed);
}
