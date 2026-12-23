/**
 * The label C6 stores in `classifications.version` for a rules role decision (row D10a). ONE constant,
 * bumped on ANY rule or behaviour change: `rules.history.json` chains the digest of the rule tables and of the
 * classifier's behaviour over a pinned corpus to it, and `rules.versioning.test.ts` fails when they disagree
 * (its message says how to update).
 *
 * `rules-role-1` stays after ALL NINE D10a fix rounds: the row has not been committed, so nothing was ever stored or
 * published under this label and no `classifications` row carries it (a bump would only leave a gap in the history).
 * From the first commit on, every token change of any production file under `pipeline/classifier/` (the digest holds a source hash, no exceptions) needs `rules-role-2`, and so on.
 */
export const ROLE_RULES_VERSION = 'rules-role-1';
