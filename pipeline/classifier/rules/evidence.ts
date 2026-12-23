/**
 * Digital evidence per language (R3): the words that turn a plain product-design phrase of a non-English language
 * (`Produktdesigner`, `Diseñador de producto`, `Concepteur produit`) from ambiguous into a role. In German, Spanish, French,
 * Italian, Polish, Portuguese and Swedish such a phrase most often names a designer of PHYSICAL goods (as the Dutch
 * `Productontwerper` always did), so it is `uncertain` alone and `in_scope` only next to one of these words or next to
 * `UX`/`UI`/`UX/UI` (the acronym side of the UX/UI include rows). Regex sources, folded form (`numérique` is `numerique`).
 *
 * G3: every entry is a WHOLE WORD or an explicit list of inflections, never a prefix (`mobil\\p{L}*` made `mobilkranar`, mobile cranes, digital;
 * `cyfrow\\p{L}*` and `aplikacj\\p{L}*` had the same flaw). A compound that is not listed (`Digitaldruck`, `Smart Home`) is no evidence: the phrase stays
 * ambiguous and the model reads it. The table is best effort: `Produktdesigner Digital - <a physical good that is not in the physical-evidence table>`
 * can still be `in_scope` when the good is in a later segment (the head is closed by the grammar, the tail is not).
 *
 * `software` is NOT listed although it is digital evidence: every language has a `software` exclude row (a design phrase next to
 * a software head names the subject, D10a-1), so `Produktdesigner Software` is `uncertain` by the written include-plus-exclude rule
 * and a `software` word here could never lift a title. Dutch is absent: `Digitale productontwerper` is its own include row.
 */
export const DIGITAL_EVIDENCE: Readonly<Record<string, readonly string[]>> = {
  es: ['digital(?:es)?', 'apps?', 'web', 'mobile', 'movil(?:es)?'],
  de: ['digital(?:e|er|es|en|em)?', 'apps?', 'web', 'mobile', 'mobil'],
  fr: ['numeriques?', 'digital(?:e|es|s)?', 'apps?', 'web', 'mobile'],
  it: ['digital[ei]', 'apps?', 'web', 'mobile'],
  pt: ['digital', 'digitais', 'apps?', 'web', 'mobile'],
  pl: ['cyfrow(?:y|a|e|ego|ej|ych|ym|ymi)', 'apps?', 'aplikacj(?:a|e|i|ami|om|ach)', 'web', 'mobiln(?:y|a|e|ego|ej|ych|ym|ymi)', 'mobile'],
  sv: ['digital(?:a|t)?', 'apps?', 'appar', 'webb?', 'webbapp(?:ar)?', 'webbplats(?:er)?', 'mobil(?:a|en|app|appar)?', 'mobile'],
};
