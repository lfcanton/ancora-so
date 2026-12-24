/**
 * The DISCIPLINE phrases the people-manager rule and the numeral rule tie to (row D10b, fix round D10b-4 and D10b-6), DERIVED at module load from the taxonomy (`lib/taxonomy.ts`,
 * the only production module that names a field or a role; the one outside file the fields guard allows, and it must stay self-contained). The words are the folded labels and
 * aliases of `ROLES` and the labels of `FIELDS`. This file names no family and no role: the words come in as data and are SERIALISED INTO THE DIGEST (`serialise.ts`), so changing the
 * taxonomy changes the digest and needs a new `FIELD_RULES_VERSION`.
 *
 * - `DISCIPLINE_PHRASES`: the phrases a `manager` may be tied to (`<phrase> manager`, `manager of <phrase>`, `manager, <phrase>`). A phrase whose last word is an agent noun
 *   (`designer`, `researcher`, `copywriter`) names a PERSON, not a discipline, and is left out.
 * - `DISCIPLINE_WORDS`: every word of every label and alias (agent nouns included): they are role nouns for the numeral rule (`Product Designer II`).
 */
import { FIELDS, ROLES } from '../../lib/taxonomy.ts';
import { phraseKey } from './normalise.ts';

const AGENT_NOUN_END = /(?:er|ers|or|ors)$/u;

const phrases = new Set<string>();
const words = new Set<string>();
const add = (text: string): void => {
  for (const piece of text.split('/')) {
    const key = phraseKey(piece);
    if (key === '') continue;
    const tokens = key.split(' ');
    for (const token of tokens) words.add(token);
    if (!AGENT_NOUN_END.test(tokens[tokens.length - 1])) phrases.add(key);
  }
};
for (const field of FIELDS) {
  add(field.label);
  add(field.copy.noun);
}
for (const role of ROLES) {
  add(role.label);
  for (const alias of role.aliases ?? []) add(alias);
}

export const DISCIPLINE_PHRASES: readonly string[] = [...phrases].sort();
export const DISCIPLINE_WORDS: readonly string[] = [...words].sort();
