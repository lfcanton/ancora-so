/**
 * Place-name folding shared by the data build, the seed and lookups (D10g).
 * Pure and total: no I/O, no clock, no randomness, linear time.
 *
 * Steps, in order: NFKC; lowercase (`toLowerCase`, never a locale variant);
 * NFD and strip combining marks; fold the Latin letters NFD does not fold;
 * drop apostrophes; turn every other run of non-letter, non-digit characters
 * into one space; trim. Letters and digits of other scripts pass through
 * unchanged, so a non-Latin name never matches a Latin alias by accident.
 */

/** Combining marks (`\p{M}`): built from a string so TS target ES2017 does not parse the property escape. */
const COMBINING_MARKS = new RegExp('\\p{M}+', 'gu');
/** Any run that is not a Unicode letter or digit. */
const NON_LETTER_DIGIT_RUN = new RegExp('[^\\p{L}\\p{N}]+', 'gu');
const APOSTROPHES = /['\u2019\u02bc]/g;
const SPECIAL_LATIN = /[ßøæœłđı]/g;
const SPECIAL_LATIN_EXPANSIONS: Readonly<Record<string, string>> = {
  ß: 'ss',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ł: 'l',
  đ: 'd',
  ı: 'i',
};

export function foldPlaceName(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(SPECIAL_LATIN, (char) => SPECIAL_LATIN_EXPANSIONS[char] ?? char)
    .replace(APOSTROPHES, '')
    .replace(NON_LETTER_DIGIT_RUN, ' ')
    .trim();
}
