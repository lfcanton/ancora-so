/**
 * The label C6 stores in `classifications.version` for the rules that read the OTHER fields of a posting (row D10b): seniority and
 * track, employment type, work mode, locations (countries, cities, remote region and countries) and salary. ONE constant, bumped on ANY rule or
 * behaviour change: `rules.history.json` chains the digest of the rule tables, of the behaviour over a pinned corpus, of the production
 * source tokens and of the place file to it, and `rules.versioning.test.ts` fails when they disagree (its message says how to update).
 *
 * `fields-1` stays until the first commit of row D10b: nothing was ever stored or published under it. From the first commit on, every token
 * change of any production file under `pipeline/fields/` (places included) and every change of `places/cities.tsv` needs `fields-2`, and so on.
 * FIX ROUND (D10b-1 to D10b-8): the Checker's fix round changed behaviour and tables and the label STAYS `fields-1`, because the row has not been committed: nothing was ever stored or
 * published under it, so no `classifications` row carries it. The digest entry of `rules.history.json` was rewritten ONLY for that reason. After the first commit every change needs `fields-2`.
 * D10c composes the stored version label from this one and `ROLE_RULES_VERSION` (`pipeline/classifier/version.ts`).
 */
export const FIELD_RULES_VERSION = 'fields-1';
