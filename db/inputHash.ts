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
 * Rules:
 * - values are hashed exactly as stored (no trimming, no case or Unicode folding): the
 *   adapter owns normalisation, and an edit that only changes whitespace is a change;
 * - `null`, `undefined` and `''` all mean "absent" and hash alike, so an adapter that
 *   switches between null and empty does not trigger a reclassification;
 * - every field is length-prefixed in bytes, so ("ab", "c") never collides with ("a", "bc");
 * - the algorithm is versioned. Changing the field list or the encoding means a new
 *   `INPUT_HASH_VERSION`, a staged migration that rehashes, and a classification version bump.
 */
export const INPUT_HASH_VERSION = 1;

/** Names follow the `postings` columns, in hash order. */
export const INPUT_HASH_FIELDS = [
  'titleRaw',
  'locationRaw',
  'workplaceRaw',
  'employmentTypeRaw',
  'salaryRaw',
  'departmentRaw',
  'descHash',
] as const;

export type InputHashField = (typeof INPUT_HASH_FIELDS)[number];
export type InputHashInput = { readonly [K in InputHashField]?: string | null };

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
