/** All rule rows, in order: the taxonomy-alias rows first, then the language tables. */
import { TAXONOMY, type Taxonomy } from '../../../lib/taxonomy.ts';
import { aliasRows } from './aliases.ts';
import { DE_RULES } from './de.ts';
import { EN_RULES } from './en.ts';
import { ES_RULES } from './es.ts';
import { FR_RULES } from './fr.ts';
import { IT_RULES } from './it.ts';
import { NL_RULES } from './nl.ts';
import { PL_RULES } from './pl.ts';
import { PT_RULES } from './pt.ts';
import { SV_RULES } from './sv.ts';
import { XX_RULES } from './xx.ts';
import type { RuleRow } from '../types.ts';

export const LANGUAGE_RULES: readonly RuleRow[] = [
  ...EN_RULES,
  ...ES_RULES,
  ...DE_RULES,
  ...FR_RULES,
  ...NL_RULES,
  ...PT_RULES,
  ...IT_RULES,
  ...PL_RULES,
  ...SV_RULES,
  ...XX_RULES,
];

/** Every rule: the aliases of `taxonomy` (default: production) then the hand-written tables. */
export function buildRules(taxonomy: Taxonomy = TAXONOMY): readonly RuleRow[] {
  return [...aliasRows(taxonomy), ...LANGUAGE_RULES];
}

export const RULES: readonly RuleRow[] = buildRules();
