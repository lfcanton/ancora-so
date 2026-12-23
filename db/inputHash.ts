import { createHash } from 'node:crypto';

/**
 * `postings.input_hash` (C6): a posting is reclassified when this changes, and
 * `visible_postings` hides an edited posting until its classification carries the new hash.
 *
 * C6 lists title, location, workplace, employment, salary and description hash. The list
 * here ALSO covers the department (`department_raw`): marketing rules read it, so a changed
 * department must trigger reclassification (research-marketing §5.6, D1a check 5). The
 * Lead amends C6's list accordingly.
 *
 * Version history. 1: title, location, workplace, employment, salary, department, description hash.
 * 2 (D8a, backlog 167): `teamRaw` joins the list, right after `departmentRaw`, because Lever's
 * `categories.team` is a field of its own (marketing rules may read it) and the department is not a
 * stand-in for it. The field list changed, so the version changed: a hash computed at version 1
 * never equals one computed at version 2, even for a posting with no team.
 *
 * What happens to existing rows (prelaunch: there is NO deployed data, local only until L1). Migration
 * 0006 does not touch `input_hash`, so a row keeps its stored version 1 hash until its next FULL write
 * (an inserted or content-updating commit). The first version 2 write of an existing posting therefore
 * changes its `input_hash`, and `visible_postings` (which compares the stored posting hash with the stored
 * classification hash) hides it until it is reclassified. That one-time refresh is intentional and costs
 * nothing prelaunch. A stamp-only listing (Greenhouse's unchanged entries) writes no content, so it keeps
 * its version 1 hash until a full write. This lazy transition is NOT how a change to a DEPLOYED hash is
 * made: once data is live, a field-list or encoding change needs the staged rollout of C6 (a migration that
 * rehashes, a classification version bump, and no posting hidden while it runs).
 *
 * 3 (D9a, review D9a-1): the structured pay (`salaryStruct`) and the stored location list (`locationsRaw`) join the
 * list, at its END (after `descHash`). Reason: `visible_postings` shows the CLASSIFIED salary, and `salary_raw` (hashed
 * since version 1) is either the feed's text or a rendering of the numbers, so a numeric change under unchanged feed
 * text (Ashby keeps its summary, Recruitee has none and a minimum-only pay becomes maximum-only) left the old amount
 * on screen with an unchanged hash. The list is what D9b and D10b read, and `location_raw` (the join with " | ")
 * cannot tell `["A", "B"]` from `["A | B"]`. The two values come from `canonicalSalary` and `canonicalLocations`
 * below (one canonical text each, so the same data always hashes alike). `postings.requisition_id` stays OUTSIDE the
 * hash: it is an identity hint for clustering (C4), not a classifier input; a change in it still triggers a content
 * write (`pipeline/commit/postingWrites.ts`), never a reclassification.
 * The field list changed, so the version changed: a hash computed at version 2 never equals one computed at version 3.
 * Existing rows (prelaunch, nothing deployed): migration 0007 does not touch `input_hash`, so a row keeps its stored
 * hash until its next FULL write, which rehashes it at version 3; `visible_postings` then hides it until it is
 * reclassified. Same lazy transition as version 2 and the same limit: never how a DEPLOYED hash changes.
 *
 * Rules:
 * - values are hashed exactly as stored (no trimming, no case or Unicode folding): the
 *   adapter owns normalisation, and an edit that only changes whitespace is a change;
 * - `null`, `undefined` and `''` all mean "absent" and hash alike, so an adapter that
 *   switches between null and empty does not trigger a reclassification;
 * - every field is length-prefixed in bytes, so ("ab", "c") never collides with ("a", "bc");
 * - the algorithm is versioned. Changing the field list or the encoding means a new
 *   `INPUT_HASH_VERSION`; for deployed data that also means the staged rollout of C6 (see above).
 */
export const INPUT_HASH_VERSION = 3;

/** Names follow the `postings` columns, in hash order. */
export const INPUT_HASH_FIELDS = [
  'titleRaw',
  'locationRaw',
  'workplaceRaw',
  'employmentTypeRaw',
  'salaryRaw',
  'departmentRaw',
  'teamRaw',
  'descHash',
  'salaryStruct',
  'locationsRaw',
] as const;

export type InputHashField = (typeof INPUT_HASH_FIELDS)[number];
export type InputHashInput = { readonly [K in InputHashField]?: string | null };

/** The structured pay as the core validates it (`pipeline/core/rawPosting.ts`); declared here so `db/` imports nothing from `pipeline/`. */
export interface HashableSalary {
  readonly min: number | null;
  readonly max: number | null;
  readonly currency: string | null;
  readonly period: string | null;
}

const canonicalNumber = (value: number | null): string | null => (value === null ? null : String(Number(value)));

/**
 * The text of the structured pay that is hashed (`salaryStruct`): null for no pay, else the four members in fixed
 * order as JSON, numbers as `String(Number(n))` (`1e3` and `1000` agree, `-0` is `0`), absent members null.
 */
export function canonicalSalary(salary: HashableSalary | null): string | null {
  if (salary === null) return null;
  return JSON.stringify([canonicalNumber(salary.min), canonicalNumber(salary.max), salary.currency ?? null, salary.period ?? null]);
}

/**
 * The text of the stored location list that is hashed (`locationsRaw`): null for an empty list, else the list as JSON.
 * Order and every entry matter (`['A | B']` and `['A', 'B']` differ; so do entries that differ only in whitespace).
 */
export function canonicalLocations(list: readonly string[]): string | null {
  return list.length === 0 ? null : JSON.stringify(list);
}

export function computeInputHash(input: InputHashInput): string {
  const hash = createHash('sha256');
  hash.update(`ancora.posting-input.v${INPUT_HASH_VERSION}\n`);
  for (const field of INPUT_HASH_FIELDS) {
    const value = input[field];
    if (value === null || value === undefined || value === '') {
      hash.update(`${field}:-\n`);
    } else {
      hash.update(`${field}:${Buffer.byteLength(value, 'utf8')}:`);
      hash.update(value, 'utf8');
      hash.update('\n');
    }
  }
  return hash.digest('hex');
}
