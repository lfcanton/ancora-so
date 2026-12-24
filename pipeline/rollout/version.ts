/**
 * The label the rollout stores in `classifications.version` and `classification_negatives.version` (row D10c, contract C6, amendment bh):
 * the COMPOSITION of the two rule sets' labels, `${ROLE_RULES_VERSION}+${FIELD_RULES_VERSION}` (for example `rules-role-1+fields-1`).
 * Each half is guarded by its own package (`rules.versioning.test.ts` in `pipeline/classifier` and `pipeline/fields` fail when a rule, a
 * behaviour or a production token changes without a new label), so editing either rule set without bumping its label breaks THAT guard
 * first; `version.test.ts` of this folder pins the composition to the last entries of the two history files, so the composed label can
 * never name rules that are not the ones in the tree.
 *
 * Pure: it imports the two constants and nothing else.
 */
import { ROLE_RULES_VERSION } from '../classifier/version.ts';
import { FIELD_RULES_VERSION } from '../fields/version.ts';

export { FIELD_RULES_VERSION, ROLE_RULES_VERSION };

/** The version label of one rules classification (role + fields). */
export const RULES_VERSION = `${ROLE_RULES_VERSION}+${FIELD_RULES_VERSION}`;
