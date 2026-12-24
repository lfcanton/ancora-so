/**
 * Text normalisation for MATCHING (row D10b). The stored text is never changed: these functions only produce the forms the rules read.
 *
 * The package keeps its own copy of the small pieces it needs (the classifier's `normalise.ts` and the core's title cleaner are NOT imported:
 * the two guards stay independent), and their ideas are the same: NFKC (full-width letters and Roman-numeral glyphs become ASCII), lower case,
 * diacritics folded for matching only, invisible characters removed, gender markers (`(m/w/d)`, `(f/m/x)`, `(all genders)`, `m/w/d` at the
 * end) removed.
 *
 * BOUNDED: every public function is total and linear in the input length; the text rules read at most `MAX_TEXT_CHARS` characters of a value
 * (`readable`), a longer value is "no input" for them (no rule fires: a feed gone wrong is not evidence).
 */

/** A title or a location text longer than this is not read. The core refuses a title above 500 characters, so this is twice the largest legal value. */
export const MAX_TEXT_CHARS = 1000;

/** `true` for a string the rules may read: a string, not blank, within `MAX_TEXT_CHARS`. */
export function readable(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_TEXT_CHARS && value.trim() !== '';
}

const COMBINING_MARKS = /\p{M}+/gu;
/** Soft hyphen, zero-width characters, word joiner and BOM carry no meaning. */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/gu;
const APOSTROPHES = /['\u2018\u2019\u02BC\u00B4`]/gu;
/** Latin letters NFD does not fold (the same set as the place fold, which this package builds on). */
const SPECIAL_LATIN = /[ßøæœłđı]/gu;
const SPECIAL_LATIN_EXPANSIONS: Readonly<Record<string, string>> = { ß: 'ss', ø: 'o', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd', ı: 'i' };

/**
 * The folded form of a text: NFKC, lower case (`toLowerCase`, never a locale variant), diacritics and invisible characters removed, apostrophes
 * removed, every other character kept. Punctuation is kept on purpose: the grammar of a title reads brackets and separators.
 */
export function foldText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(SPECIAL_LATIN, (char) => SPECIAL_LATIN_EXPANSIONS[char] ?? char)
    .replace(INVISIBLE, '')
    .replace(APOSTROPHES, '');
}

const NON_WORD_RUN = /[^\p{L}\p{N}]+/gu;

/** The words of a text: runs of letters and digits of its folded form. `Mid-level` is `mid`, `level`; `Sr.` is `sr`; `Srinagar` is one word. */
export function wordsOf(text: string): string[] {
  const folded = foldText(text);
  const words = folded.split(NON_WORD_RUN);
  return words.filter((word) => word !== '');
}

/** The folded form with every non-word run as ONE space, trimmed: the key form of a phrase table. */
export function phraseKey(text: string): string {
  return wordsOf(text).join(' ');
}

// ---------------------------------------------------------------------------------------
// Gender markers
// ---------------------------------------------------------------------------------------

/** Letters used in gender markers: m, w, f, d, x, h, v, n. At least one of m, w, f, h, v is required (so `(UX/UI)` and `(A/B)` stay). */
const MARKER_PART = /^(?:[mwfdxhvn]\*?|\*|divers\*?|diverse|non-?binary)$/;
const MARKER_ANCHOR = /^(?:[mwfhv]\*?)$/;
const MARKER_WORDS = /^(?:all genders?|alle geschlechter|gn|gender[- ]neutral|tous genres)$/;
const BRACKET_GROUP = /\(([^()]*)\)|\[([^[\]]*)\]/g;
/** A marker with no brackets at the very end: `Product Manager m/w/d`, `Chef de projet H/F`. */
const BARE_TRAILING_MARKER = /(?:^|\s)([a-z*]+(?:[ ]?[/／][ ]?[a-z*]+){1,4})\s*$/i;

/** `true` for the inside of `(m/f/d)`, `[w/m/divers]`, `(all genders)` and their cousins. */
export function isGenderGroup(content: string): boolean {
  const value = content.trim().toLowerCase().replace(/\s+/g, ' ');
  if (MARKER_WORDS.test(value)) return true;
  const parts = value.split(/\s*[/／,]\s*/);
  if (parts.length < 2 || parts.length > 5) return false;
  return parts.every((part) => MARKER_PART.test(part)) && parts.some((part) => MARKER_ANCHOR.test(part));
}

/** The text without its gender markers (each replaced by one space). */
export function stripGenderMarkers(text: string): string {
  const normal = text.normalize('NFKC');
  let result = normal.replace(BRACKET_GROUP, (whole, round: string | undefined, square: string | undefined) => (isGenderGroup(round ?? square ?? '') ? ' ' : whole));
  const bare = BARE_TRAILING_MARKER.exec(result);
  if (bare && isGenderGroup(bare[1].replace(/\s+/g, ''))) result = result.slice(0, bare.index);
  return result;
}

// ---------------------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------------------

/** One segment of a title or a location text: the text of a bracket group (`group`), or a run of text between separators. */
export interface Segment {
  readonly text: string;
  readonly group: boolean;
  /** What stood in front of the segment: the start of the text, a bracket group (`group`), a comma, a dash or slash, or another separator (`|`, `;`, a bullet). */
  readonly lead: 'start' | 'group' | 'comma' | 'dash' | 'other';
}

const SEPARATOR_CHARS = new Set([',', '|', ';', '•', '·', '–', '—']);
const leadOf = (char: string): Segment['lead'] => (char === ',' ? 'comma' : char === '–' || char === '—' || char === '-' || char === '/' ? 'dash' : 'other');

const isSpace = (char: string | undefined): boolean => char === undefined || char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\u00A0';

/**
 * The segments of a text, in order: every bracket group `( ... )` or `[ ... ]` is one `group` segment (its content, no nesting: the first closer of
 * either kind ends it); the rest is cut at `,` `|` `;` `•` `·` `–` `—` and at a hyphen or a slash with a space on both sides (`Designer - Remote`,
 * `Designer / Remote`; `Mid-level` and `UX/UI` stay whole). Blank segments are dropped. Linear: an opener with no closer is a plain character, and a
 * missing closer is looked for once.
 */
export function splitSegments(text: string): Segment[] {
  const segments: Segment[] = [];
  let buffer = '';
  let noCloserAfter = Number.POSITIVE_INFINITY;
  let lead: Segment['lead'] = 'start';
  const flush = (): void => {
    const piece = buffer.trim();
    if (piece !== '') segments.push({ text: piece, group: false, lead });
    buffer = '';
  };
  let closerAt = -1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if ((char === '(' || char === '[') && index < noCloserAfter) {
      if (closerAt < index) {
        closerAt = -1;
        for (let scan = index + 1; scan < text.length; scan += 1) {
          if (text[scan] === ')' || text[scan] === ']') {
            closerAt = scan;
            break;
          }
        }
        if (closerAt < 0) noCloserAfter = index;
      }
      if (closerAt > index) {
        flush();
        const inner = text.slice(index + 1, closerAt).trim();
        if (inner !== '') segments.push({ text: inner, group: true, lead: 'group' });
        lead = 'group';
        index = closerAt;
        continue;
      }
    }
    if (SEPARATOR_CHARS.has(char) || ((char === '-' || char === '/') && isSpace(text[index - 1]) && isSpace(text[index + 1]))) {
      flush();
      lead = leadOf(char);
      continue;
    }
    buffer += char;
  }
  flush();
  return segments;
}
