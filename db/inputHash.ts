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
 * Rules:
 * - values are hashed exactly as stored (no trimming, no case or Unicode folding): the
 *   adapter owns normalisation, and an edit that only changes whitespace is a change;
 * - `null`, `undefined` and `''` all mean "absent" and hash alike, so an adapter that
 *   switches between null and empty does not trigger a reclassification;
 * - every field is length-prefixed in bytes, so ("ab", "c") never collides with ("a", "bc");
 * - the algorithm is versioned. Changing the field list or the encoding means a new
 *   `INPUT_HASH_VERSION`; for deployed data that also means the staged rollout of C6 (see above).
 */
export const INPUT_HASH_VERSION = 2;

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
