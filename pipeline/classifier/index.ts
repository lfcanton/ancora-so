/** Rules role classifier v1 (row D10a, contracts C6 label `ROLE_RULES_VERSION`). Pure: see `classify.ts`. */
/** The classifier's decision invariant (the lowest confidence an `in_scope` result carries), NOT the visibility policy: that is `visibility_settings.min_role_confidence` in the database, read by D10c. */
export { MIN_ROLE_CONFIDENCE } from './confidence.ts';
export { classifyRole, matchRules } from './classify.ts';
export { uncoveredRoles, unknownRoles } from './coverage.ts';
export { hasContent, MAX_MATCH_CHARS, normaliseForMatching } from './normalise.ts';
export { GENERIC_ROLES, PRECEDENCE, ROLE_PRIORITY } from './precedence.ts';
export { RULES } from './rules/index.ts';
export { serialiseRuleTables } from './serialise.ts';
export { DECISIONS, LANGUAGES, type RoleDecision, type RoleInput, type RoleKey, type RoleResult, type RuleRow } from './types.ts';
export { ROLE_RULES_VERSION } from './version.ts';
