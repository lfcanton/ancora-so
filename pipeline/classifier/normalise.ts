/**
 * The matching normaliser (row D10a, decision 3): turns a stored title or department into the string
 * the rules are matched against. For matching ONLY: the stored title is never changed.
 *
 * Steps: NFKC (full-width letters become ASCII), lower case, Latin diacritics folded (kana and Hangul
 * keep their marks), gender markers and work-mode tails removed (`(m/w/d)`, `(f/m/x)`, `*in`, `:in`,
 * `/in`, `(all genders)`, `(Remote)`), hyphens and dashes become spaces, seniority words dropped.
 *
 * A bracketed group that holds a work-mode word keeps every OTHER word of the group (D10a-3): only the work-mode
 * tokens and the separators next to them go, so `(Remote - Industrial Equipment)` leaves `industrial equipment`.
 *
 * K3: every Unicode normalisation call of the matching and the segmentation forms is preceded by `capMarkRuns` (a run of more than four combining marks is cut to four).
 *
 * Pure and linear (D10a-6): no regex here can retry an unbounded whitespace match at every position of a run
 * (the slash and whitespace cleanup is a single pass); `scaling.test.ts` checks every regex of the package on runs of
 * spaces, tabs, slashes, `(`, `-`, `/ ` and single letters, at 1,000 and 8,000 characters.
 */
import {
  FOLD_MAP,
  GENDER_LETTER,
  SENIORITY_PHRASES,
  SENIORITY_WORDS,
  WORK_MODE_WORDS,
} from './normalisationData.ts';

const NOT_ALNUM_BEFORE = '(?<![\\p{L}\\p{N}])';
const NOT_ALNUM_AFTER = '(?![\\p{L}\\p{N}])';

/** `(m/w/d)`, `[f/m/x]`, `(all genders)`, `(gn)`, `(m/w/divers)`, with an optional star after the bracket. */
export const GENDER_GROUP = new RegExp(
  `[(\\[]\\s*(?:(?:all|alle) genders?|alle geschlechter|gn|${GENDER_LETTER}(?:\\s*[/|,-]\\s*(?:${GENDER_LETTER}|divers|diverse|non ?binary))+)\\s*[)\\]]\\*?`,
  'gu',
);
/** A marker with no brackets at the very end: "Product Manager m/w/d", "Chef de projet H/F". */
export const BARE_GENDER_TAIL = new RegExp(`(?:^|\\s)${GENDER_LETTER}(?:\\s*/\\s*${GENDER_LETTER}){1,3}\\s*$`, 'u');
/** A work-mode word or a pay-basis percentage (`80-100%`), on word boundaries: `remote` is one, `remoteville` is not. */
const WORK_MODE_SOURCE = `${NOT_ALNUM_BEFORE}(?:${WORK_MODE_WORDS.join('|')}|[0-9]{1,3}(?:\\s*[-–]\\s*[0-9]{1,3})?\\s*%)${NOT_ALNUM_AFTER}`;
export const WORK_MODE_TOKEN = new RegExp(WORK_MODE_SOURCE, 'gu');
export const WORK_MODE_PRESENT = new RegExp(WORK_MODE_SOURCE, 'u');
/** A bracket group with no bracket inside: `[^()\[\]]*` stops at the next bracket, so the scan is linear (disjoint ranges). */
export const BRACKET_GROUP = /[(\[]([^()\[\]]*)[)\]]/gu;
/** Characters that separate the parts of a bracket group: they go with the work-mode token they sit next to. */
export const GROUP_SEPARATOR = /[\s,;|/\u00B7\u2022\u2010-\u2015\u2212-]/u;

/** German inclusive forms: `Designer*in`, `Designer:in`, `Designer_in`, `Designer/in`, `Designer/-in`, `Designer*innen`. */
export const INCLUSIVE_SUFFIX = new RegExp(`(?<=\\p{L})[*:_/]-?(?:in|innen)${NOT_ALNUM_AFTER}`, 'gu');
export const INCLUSIVE_BRACKET = /(?<=\p{L})\((?:in|innen)\)/gu;
/** Romance gender endings: `diseñador/a`, `diseñador(a)`, `investigador/ra`, `designer/essa`. */
export const ROMANCE_ENDING = new RegExp(`(?<=\\p{L})(?:/|\\()(?:a|as|ra|ora|essa|trice)\\)?${NOT_ALNUM_AFTER}`, 'gu');

export const SENIORITY_PHRASE_RE = new RegExp(`${NOT_ALNUM_BEFORE}(?:${SENIORITY_PHRASES.join('|')})${NOT_ALNUM_AFTER}`, 'gu');
/** The characters of a string that are special in a regular expression source (escaped with a backslash). */
export const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;
const escape = (value: string): string => value.replace(REGEX_SPECIALS, '\\$&');
export const SENIORITY_WORD_RE = new RegExp(
  `${NOT_ALNUM_BEFORE}(?:${[...SENIORITY_WORDS].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(escape).join('|')})${NOT_ALNUM_AFTER}`,
  'gu',
);

export const FOLDED_SCRIPT_MARKS = /([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu;
export const FOLD_CHARS = new RegExp(`[${Object.keys(FOLD_MAP).join('')}]`, 'gu');
export const APOSTROPHES = /[\u2018\u2019\u00B4`]/gu;
/** A dash with a space on a side separates two parts of a title ("Product Design - Systems"): phrases never span it. */
export const SPACED_DASH = /\s[\u2010-\u2015\u2212-]\s|\s[\u2010-\u2015\u2212]|[\u2010-\u2015\u2212]\s/gu;
/** Any other dash or joiner ("UX-Designer", "Produkt-Designer", "design_systems") is a space. */
export const DASHES = /[\u2010-\u2015\u2212_\u00B7\u2022-]/gu;
/** A run of stars (a gender star or a footnote mark) becomes a space. */
export const STAR_RUN = /\*+/gu;
/** An opening and a closing bracket: for the grammar the opener is a delimiter and the closer a space. */
export const OPEN_BRACKET = /[(\[]/gu;
export const CLOSE_BRACKET = /[)\]]/gu;
/** A run of whitespace collapses to one space. */
export const WHITESPACE_RUN = /\s+/gu;
/** A letter or a digit: a normal form that has one has content. */
export const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** What separates the words of a normal form. */
export const NON_ALNUM_RUN = /[^\p{L}\p{N}]+/u;

/**
 * K3: a run of more than `MAX_MARK_RUN` combining marks (`\p{M}`) is cut to `MAX_MARK_RUN`, BEFORE every Unicode normalisation call of the matching and the
 * segmentation forms. Canonical reordering of a long run of marks with different combining classes is quadratic inside `String.prototype.normalize` (0.080 /
 * 0.227 / 0.817 ms at 250 / 500 / 1,000 units), and no real title has such a run (a letter takes one to three marks). Only the MATCHING copy is cut: the
 * stored title is never changed. A single linear regex pass (`(\p{M}{4})\p{M}+` consumes the whole run the first time it matches).
 */
export const MAX_MARK_RUN = 4;
export const MARK_RUN = new RegExp(`(\\p{M}{${MAX_MARK_RUN}})\\p{M}+`, 'gu');
export function capMarkRuns(text: string): string {
  return text.replace(MARK_RUN, '$1');
}

/** Longest string the matcher looks at; a longer title is not a title (`classifyRole` answers `uncertain` first). */
export const MAX_MATCH_CHARS = 1000;

const isSeparator = (char: string): boolean => GROUP_SEPARATOR.test(char);

/** `text` without the separators and spaces at its end. A plain loop: one pass, no regex retry. */
function trimSeparatorsEnd(text: string): string {
  let end = text.length;
  while (end > 0 && isSeparator(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/** The index of the first character at or after `from` that is not a separator or a space. */
function skipSeparators(text: string, from: number): number {
  let index = from;
  while (index < text.length && isSeparator(text[index])) index += 1;
  return index;
}

/**
 * D10a-3: a bracket group that holds a work-mode word loses ONLY the work-mode tokens and the separators next
 * to them; every other word of the group stays as plain text (the brackets go, the words are kept). A group
 * without a work-mode word (`(UX/UI)`, `(Tel Aviv, Israel)`, `(Remoteville)`) is returned unchanged.
 */
function dropWorkModeFromGroup(group: string, inner: string, segmented: boolean): string {
  if (!WORK_MODE_PRESENT.test(inner)) return group;
  let kept = ' ';
  let from = 0;
  for (const token of inner.matchAll(WORK_MODE_TOKEN)) {
    kept += `${trimSeparatorsEnd(inner.slice(from, token.index))} `;
    from = skipSeparators(inner, token.index + token[0].length);
  }
  // For the grammar (`segmentsForMatching`) the group is a segment of its own, so the words it keeps never join the head.
  return segmented ? ` | ${kept}${inner.slice(from)} | ` : `${kept}${inner.slice(from)} `;
}

/**
 * `a / b` becomes `a/b`: the spaces around every slash go. ONE pass over the characters (D10a-6): the regex
 * `\s*\/\s*` retries an unbounded whitespace match at every position of a space run that does not end in a slash.
 */
function tightenSlashes(text: string): string {
  const out: string[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '/') {
      while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
      out.push('/');
      index += 1;
      while (index < text.length && text[index].trim() === '') index += 1;
    } else {
      out.push(char);
      index += 1;
    }
  }
  return out.join('');
}

/** An en dash, an em dash or a horizontal bar, spaced or not: a delimiter for the grammar (`Acheteur—Product Design`). */
export const LONG_DASH = /[\u2013-\u2015]/gu;
/** A slash with a space on at least one side is a delimiter for the grammar; `UX/UI` is one word. */
export const SPACED_SLASH = /\s\/|\/\s/gu;

/**
 * Everything up to the slash cleanup: case, folding, markers, work-mode groups, dashes and whitespace. Spaced dashes are now
 * ` | `, a spaced slash is still ` / `, commas and colons are untouched, and no whitespace run is left (so a split on a
 * delimiter with ONE optional space on each side is linear). `finish` completes the normal form of a whole title or of one segment.
 *
 * `segmented` prepares the text for the grammar instead of for the rules: every delimiter of the closed grammar becomes ` | ` (an unspaced
 * en or em dash, an opening bracket, a slash with a space on a side, a work-mode group that keeps words) and a closing bracket a space.
 * The rules never see this form: `Product—Designer` still reads as `product designer` for them.
 */
function prepare(raw: string, segmented = false): string {
  let text = capMarkRuns(raw).normalize('NFKC').toLowerCase();
  text = capMarkRuns(text)
    .normalize('NFD')
    .replace(FOLDED_SCRIPT_MARKS, '$1')
    .normalize('NFC')
    .replace(FOLD_CHARS, (ch) => FOLD_MAP[ch] ?? ch);
  text = text.replace(GENDER_GROUP, ' ').replace(BRACKET_GROUP, (group: string, inner: string) => dropWorkModeFromGroup(group, inner, segmented));
  text = text.replace(BARE_GENDER_TAIL, ' ');
  text = text.replace(INCLUSIVE_SUFFIX, '').replace(INCLUSIVE_BRACKET, '').replace(ROMANCE_ENDING, '');
  text = text.replace(STAR_RUN, ' ').replace(APOSTROPHES, "'").replace(SPACED_DASH, ' | ');
  if (segmented) text = text.replace(LONG_DASH, ' | ').replace(OPEN_BRACKET, ' | ').replace(CLOSE_BRACKET, ' ');
  text = text.replace(DASHES, ' ').replace(WHITESPACE_RUN, ' ');
  return segmented ? text.replace(SPACED_SLASH, ' | ').replace(WHITESPACE_RUN, ' ') : text;
}

/**
 * The slash cleanup, the seniority words and the last whitespace pass: the end of the normal form. The grammar (H1) passes
 * `stripSeniority = false`: it reads `Chief of Staff`, `Chef de programme`, `Head Chef` as the words they are, and the rules never see that form.
 */
function finish(text: string, stripSeniority = true): string {
  const tight = tightenSlashes(text);
  const kept = stripSeniority ? tight.replace(SENIORITY_PHRASE_RE, ' ').replace(SENIORITY_WORD_RE, ' ') : tight;
  return kept.replace(WHITESPACE_RUN, ' ').trim();
}

/**
 * The whole normalisation of a string of ANY length, no cut. Exported for the scaling test only: callers use
 * `normaliseForMatching`, which cuts the input at `MAX_MATCH_CHARS` first.
 */
export function normaliseWholeText(raw: string): string {
  return finish(prepare(raw));
}

/**
 * The delimiters of the closed grammar (G1) once `prepare(raw, true)` has run: a comma, a colon and `|` (the form every other delimiter
 * took: a spaced hyphen, an en or em dash, a bracket, a slash with a space on a side). At most one optional space per side:
 * `prepare` left no whitespace run, so no position can retry an unbounded match.
 */
export const SEGMENT_DELIMITER = / ?[,:|] ?/u;

/**
 * The form of every SEGMENT of a title that has content, in order, for the grammar (G1, H1). The FIRST is the head. Seniority and leadership words
 * are NOT stripped here (only gender markers, work-mode words and punctuation are normalised): the grammar must see `Chief of Staff`, `Chef de
 * programme`, `Head Chef` and `Director` as words. A title with no delimiter has one segment. Input is cut at `MAX_MATCH_CHARS` like `normaliseForMatching`.
 */
export function segmentsForMatching(raw: string): string[] {
  const text = prepare(raw.length > MAX_MATCH_CHARS ? raw.slice(0, MAX_MATCH_CHARS) : raw, true);
  return text.split(SEGMENT_DELIMITER).map((segment) => finish(segment, false)).filter(hasContent);
}

/** A pay-basis percentage once the hyphen of a range is a space: `80 100%`, `100%`. */
export const PAY_BASIS = new RegExp(`${NOT_ALNUM_BEFORE}[0-9]{1,3}(?: [0-9]{1,3})? ?%`, 'gu');

/** The `[start, end)` ranges of the work-mode words and pay-basis percentages of `text` (`remote`, `part time`, `80-100%`): never a head word. */
export function workModeSpans(text: string): [number, number][] {
  return [...text.matchAll(WORK_MODE_TOKEN), ...text.matchAll(PAY_BASIS)].map((match): [number, number] => [match.index, match.index + match[0].length]);
}

/**
 * The normal form rules are matched against. Pass a string no longer than `MAX_MATCH_CHARS`
 * (callers check the length first; a longer input is cut, never scanned whole).
 */
export function normaliseForMatching(raw: string): string {
  return normaliseWholeText(raw.length > MAX_MATCH_CHARS ? raw.slice(0, MAX_MATCH_CHARS) : raw);
}

/** True when the normal form has at least one letter or digit (a title of only punctuation or markers has none). */
export function hasContent(normalised: string): boolean {
  return LETTER_OR_DIGIT.test(normalised);
}

/** The words of a normal form, for the "Designer-like" check. */
export function wordsOf(normalised: string): string[] {
  return normalised.split(NON_ALNUM_RUN).filter((word) => word !== '');
}
