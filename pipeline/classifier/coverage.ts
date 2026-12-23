/**
 * Which roles of a taxonomy have no include rule (row D10a, neutrality). A role added to `ROLES` without a rule
 * is reported here as `uncovered` and fails a test, so a new role cannot silently never be classified.
 */
import { TAXONOMY, type Taxonomy } from '../../lib/taxonomy.ts';
import { RULES } from './rules/index.ts';
import { AMBIGUOUS, EXCLUDE, type RoleKey, type RuleRow } from './types.ts';

/** Role keys of `taxonomy` that no include row names. */
export function uncoveredRoles(taxonomy: Taxonomy = TAXONOMY, rules: readonly RuleRow[] = RULES): RoleKey[] {
  const named = new Set(rules.filter((row) => row.role !== EXCLUDE && row.role !== AMBIGUOUS).map((row) => row.role));
  return taxonomy.roles.map((role) => role.key).filter((key) => !named.has(key));
}

/** Role keys the rule tables name that `taxonomy` does not have (a typo, or a role removed from the taxonomy). */
export function unknownRoles(taxonomy: Taxonomy = TAXONOMY, rules: readonly RuleRow[] = RULES): RoleKey[] {
  const known = new Set(taxonomy.roles.map((role) => role.key));
  const named = rules.filter((row) => row.role !== EXCLUDE && row.role !== AMBIGUOUS).map((row) => row.role);
  return [...new Set(named)].filter((key) => !known.has(key));
}
