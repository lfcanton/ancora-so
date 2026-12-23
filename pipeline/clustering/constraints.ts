/**
 * The constraints that must hold ON TOP of an identity edge (row D9b, contracts C4: "same work mode and same salary", and
 * AC-R6: no empty description). Pure. Each function returns a canonical STRING key, so "equal" is plain string equality and
 * therefore transitive: a connected set of edges can never join two members with different keys.
 */
import { ATS_REVISION_BLANK_PATTERN } from '../../db/schema/postings.ts';
import { normaliseText } from './text.ts';
import type { ClusterMember } from './types.ts';

/**
 * The work mode key: the normalised text, or `'N'` for "not stated" (null, empty or blank after normalisation: equal to each
 * other and to nothing else; the core stores a blank value as null, so this matches the data). A stated value never equals
 * a not-stated one.
 */
export function workModeKey(member: Pick<ClusterMember, 'workMode'>): string {
  if (member.workMode === null) return 'N';
  const text = normaliseText(member.workMode);
  return text === '' ? 'N' : `V${text}`;
}

/**
 * The pay key of a posting that has NO structured `salary` (a NULL column): its `salary_raw` after `normaliseText`, or `'N'`
 * for no pay at all. The structured key starts with `S` and is built in SQL (`recompute.ts`); `T`, `S` and `N` are three
 * families that cannot collide: structured versus text-only, or pay versus none, is never equal.
 */
export function salaryTextKey(salaryRaw: string | null): string {
  const text = salaryRaw === null ? '' : normaliseText(salaryRaw);
  return text === '' ? 'N' : JSON.stringify(['T', text]);
}

/** Rule (a)'s value: trimmed, exact and case-sensitive; null when absent or blank. */
export function requisitionKey(member: Pick<ClusterMember, 'requisitionId'>): string | null {
  if (member.requisitionId === null) return null;
  const trimmed = member.requisitionId.trim();
  return trimmed === '' ? null : trimmed;
}

const BLANK = new RegExp(ATS_REVISION_BLANK_PATTERN, 'u');

/**
 * Whether a stored description counts (AC-R6): a hash AND an excerpt that is not blank. Blank is `ATS_REVISION_BLANK_PATTERN`
 * of `db/schema/postings.ts` (the set equal to JS `trim()`; NOT copied here), the same pattern the SQL of `recompute.ts` applies
 * to `desc_excerpt` (a NULL excerpt is empty too). The database computes the flag in SQL so that the excerpts are never sent;
 * this is the same rule for the pure side and the oracle the database test compares with.
 */
export function hasDescriptionText(descHash: string | null, descExcerpt: string | null): boolean {
  return descHash !== null && descExcerpt !== null && !BLANK.test(descExcerpt);
}
