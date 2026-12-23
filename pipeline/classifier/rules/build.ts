/**
 * Row builders for the per-language rule tables (row D10a). One call, one rule: the id is
 * generated (`<language>-<role>-<slug>`, `<language>-x-<slug>` for excludes, `<language>-a-<slug>` for ambiguous),
 * and the cases (`yes`, `no`) travel with the row so a test can be generated from the table.
 */
import { EXCLUDE_GROUP_KINDS } from '../precedence.ts';
import { DIGITAL_EVIDENCE } from './evidence.ts';
import { AMBIGUOUS, EXCLUDE, type Language, type RoleKey, type RuleRow, SLUG_HYPHENS } from '../types.ts';

interface Options {
  readonly no?: readonly string[];
  readonly loose?: true;
  readonly group?: string;
  readonly note?: string;
  readonly phrase?: RoleKey;
}

function row(
  language: Language,
  role: RuleRow['role'],
  prefix: string,
  slug: string,
  pattern: string,
  yes: readonly string[],
  options: Options,
): RuleRow {
  return {
    id: `${language}-${prefix}-${slug}`,
    role,
    language,
    pattern,
    note: options.note ?? slug.replace(SLUG_HYPHENS, ' '),
    ...(options.loose ? { loose: true as const } : {}),
    ...(options.group ? { group: options.group } : {}),
    ...(options.phrase ? { phrase: options.phrase } : {}),
    yes,
    ...(options.no ? { no: options.no } : {}),
  };
}

/** An include rule: a title that matches names this role. */
export const inc = (language: Language, role: RoleKey, slug: string, pattern: string, yes: readonly string[], options: Options = {}): RuleRow =>
  row(language, role, role, slug, pattern, yes, options);

/** An exclude rule: a title that matches is clearly not a design role of the taxonomy. */
export const exc = (language: Language, group: string, slug: string, pattern: string, yes: readonly string[], options: Options = {}): RuleRow => {
  const kind = EXCLUDE_GROUP_KINDS[group];
  // A new exclude group needs a placement in `EXCLUDE_GROUP_KINDS` (R4): the design stems of other languages read it.
  if (kind === undefined) throw new Error(`exclude group "${group}" has no kind in EXCLUDE_GROUP_KINDS`);
  return { ...row(language, EXCLUDE, 'x', slug, pattern, yes, { ...options, group }), kind };
};

/** An ambiguous rule: the title could be a design job, the rules cannot name the role. */
export const amb = (language: Language, slug: string, pattern: string, yes: readonly string[], options: Options = {}): RuleRow =>
  row(language, AMBIGUOUS, 'a', slug, pattern, yes, options);

/** Wildcard prefix for compound-word languages: matches a whole word that CONTAINS the stem. */
export const WORD = '\\p{L}*';

/**
 * The acronym side of a UX/UI title: `ux`, `ui`, or the two DIFFERENT sides together (`ux/ui`, `ui/ux`). The same side
 * twice (`ui/ui`) is not a UX/UI pair (D10a-1), so a pattern uses this and never `(?:ux|ui)(?:/(?:ui|ux))?`.
 */
export const UXUI = '(?:ux/ui|ui/ux|ux|ui)';

/**
 * After a `component` word: not when it is followed by a UI or design word (`Components Library`, `componentes de interfaz`).
 * Together with a lookbehind for the same words in front, a `component` is physical evidence only when it is not a UI component.
 */
export const NOT_UI_AFTER = '(?!(?: de| di| do| da| du| des| van| for| of)? (?:ui|ux|interf\\p{L}*|design|system\\p{L}*|librar\\p{L}*))';

/**
 * R3: a plain product-design phrase of a non-English language is AMBIGUOUS (a bare one is `uncertain`: most often a designer of physical
 * goods) and an include row (`product`, loose, 0.85) only next to digital evidence: `UX`/`UI`/`UX/UI` or a word of `DIGITAL_EVIDENCE`,
 * before or after the phrase. `role` is the role the phrase names (passed by the data files: the engine names no role key) and `phrase` is the
 * regex source of the product phrase of the language.
 */
export function productPhraseRows(
  language: Language,
  role: RoleKey,
  slug: string,
  phrase: string,
  bare: readonly string[],
  withEvidence: readonly string[],
  options: { readonly no?: readonly string[]; readonly note?: string } = {},
): RuleRow[] {
  const evidence = `(?:${[UXUI, ...DIGITAL_EVIDENCE[language]].join('|')})`;
  const product = `(?:${phrase})`;
  return [
    amb(language, slug, phrase, bare, { phrase: role, note: options.note ?? 'a plain product-design phrase: most often physical goods, a role only with digital evidence', ...(options.no ? { no: options.no } : {}) }),
    inc(language, role, `${slug}-digital`, `${product}[ ,/|(]+${evidence}|${evidence}[ ,/|)]+${product}`, withEvidence, { loose: true, no: ['x' + withEvidence[0], ...bare] }),
  ];
}
