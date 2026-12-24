/**
 * A HINT of the language of a posting title (row D11a), pure and deterministic. It is NOT language detection: the rules read titles of nine languages and have no detector, so the sampler needs
 * a stratum key and this is it. Order of evidence: (1) a script that is not Latin is `xx`; (2) the unambiguous characters and function words below, whichever language scores at least 2
 * (ties go to the language earlier in `LANGUAGES`); (3) otherwise `en`. The rule rows are NOT used: an exclude row of one language fires on words the languages share (`software`, `manager`).
 * A title with no marker (`Buchhalter`, `Produktdesigner` before the lists grow) reads `en`. A wrong hint costs a stratum, never a label: a human may correct `language` while a record is
 * not `reviewed`, and the row report says the field is a weak hint that D11b must replace (a detector, or the language of the posting page) before it reports per-language numbers.
 */
import { LANGUAGES, type Language } from '../../pipeline/classifier/types.ts';

/** Characters that belong (almost) only to one language of the nine. Each match adds 1 to that language. */
const CHARACTERS: Readonly<Partial<Record<Language, RegExp>>> = {
  es: /[ñ¿¡]/giu,
  de: /[ßü]/giu,
  fr: /[œçèêëâîôû]/giu,
  pt: /[ãõ]/giu,
  pl: /[ąęłńśźżć]/giu,
  sv: /å/giu,
  it: /[ìò]/giu,
};

/** Words (folded to lower case) that are not English and not shared by the other eight languages. Each match adds 2. */
const WORDS: Readonly<Partial<Record<Language, readonly string[]>>> = {
  es: ['para', 'los', 'las', 'del', 'diseñador', 'diseñadora', 'desarrollador', 'responsable', 'ingeniero', 'ingeniera', 'investigador', 'investigadora', 'gerente', 'jefe', 'jefa'],
  de: ['und', 'für', 'fuer', 'der', 'die', 'das', 'mit', 'leiter', 'leiterin', 'entwickler', 'entwicklerin', 'berater', 'beraterin', 'werkstudent', 'praktikum', 'mitarbeiter', 'gestalter', 'gestalterin', 'm/w/d', 'w/m/d', 'm/w/x', 'sachbearbeiter', 'sachbearbeiterin', 'kaufmann', 'kauffrau', 'fachkraft', 'buchhalter', 'buchhalterin'],
  fr: ['pour', 'chez', 'les', 'des', 'du', 'chef', 'responsable', 'ingénieur', 'ingénieure', 'concepteur', 'conceptrice', 'alternance', 'stage', 'h/f', 'f/h', 'chargé', 'chargée', 'directrice', 'conseiller', 'conseillère', 'comptable'],
  nl: ['voor', 'het', 'een', 'medewerker', 'ontwerper', 'ontwikkelaar', 'stagiair', 'adviseur', 'm/v/x', 'm/v', 'met', 'beheerder', 'monteur', 'verkoper', 'leidinggevende', 'directeur', 'secretarieel', 'administratief', 'administratieve', 'boekhouder', 'verkoopmedewerker', 'medewerkster'],
  pt: ['para', 'os', 'as', 'do', 'da', 'engenheiro', 'engenheira', 'estágio', 'desenvolvedor', 'desenvolvedora', 'gerente'],
  it: ['per', 'il', 'gli', 'responsabile', 'sviluppatore', 'sviluppatrice', 'tirocinio', 'stagista', 'progettista'],
  pl: ['dla', 'specjalista', 'kierownik', 'projektant', 'projektantka', 'stażysta', 'młodszy', 'starszy'],
  sv: ['och', 'för', 'ansvarig', 'utvecklare', 'praktikant', 'formgivare'],
};

/** A letter of a script other than Latin (Cyrillic, Greek, Hebrew, Arabic, Devanagari, Thai, CJK, ...). */
const NON_LATIN = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Thai}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** The language hint of a title. */
export function languageHint(title: string): Language {
  if (NON_LATIN.test(title)) return 'xx';
  const lower = title.toLowerCase();
  const tokens = new Set(lower.split(/[\s,;:|()[\]{}\-–—]+/u).filter((token) => token !== ''));
  const score = new Map<Language, number>();
  for (const language of LANGUAGES) {
    let points = 0;
    const pattern = CHARACTERS[language];
    if (pattern) points += (lower.match(pattern) ?? []).length;
    for (const word of WORDS[language] ?? []) if (word.includes(' ') ? lower.includes(word) : tokens.has(word)) points += 2;
    if (points > 0) score.set(language, points);
  }
  let best: Language = 'en';
  let bestPoints = 1;
  for (const language of LANGUAGES) {
    const points = score.get(language) ?? 0;
    if (points > bestPoints) {
      best = language;
      bestPoints = points;
    }
  }
  return best;
}
