/**
 * The English base of the include rules: one row per alias of `lib/taxonomy.ts` (the taxonomy's own
 * aliases, row D10a decision 3), except the aliases the rules DEMOTE to ambiguous, each with a reason.
 */
import { TAXONOMY, type Taxonomy } from '../../../lib/taxonomy.ts';
import { normaliseForMatching, REGEX_SPECIALS } from '../normalise.ts';
import type { RuleRow } from '../types.ts';

/**
 * Taxonomy aliases that are NOT an include rule. A bare `researcher`, `research` or `copywriter` names a
 * design role only in a design company: elsewhere it is an AI researcher, a market researcher or a
 * marketing copywriter. Principle 1 (nothing on screen may be false) says "uncertain", so each of them
 * is an ambiguous rule (`en-a-researcher`, `en-a-research`, `en-a-copywriter`) and the model decides (D13).
 * The test `taxonomy aliases` fails when an alias is neither covered nor listed here.
 */
export const ALIAS_DEMOTIONS: Readonly<Record<string, string>> = {
  researcher: 'also AI, data and market researchers',
  research: 'also research scientists and market research',
  copywriter: 'marketing copy, not content design',
};


/** One exact (0.95) include row per taxonomy alias that is not demoted. Ids follow the alias order. */
export function aliasRows(taxonomy: Taxonomy = TAXONOMY): RuleRow[] {
  const rows: RuleRow[] = [];
  for (const role of taxonomy.roles) {
    (role.aliases ?? []).forEach((alias, index) => {
      if (alias in ALIAS_DEMOTIONS) return;
      rows.push({
        id: `en-${role.key}-alias-${index}`,
        role: role.key,
        language: 'en',
        pattern: normaliseForMatching(alias).replace(REGEX_SPECIALS, '\\$&'),
        note: `taxonomy alias "${alias}"`,
        yes: [alias],
      });
    });
  }
  return rows;
}
