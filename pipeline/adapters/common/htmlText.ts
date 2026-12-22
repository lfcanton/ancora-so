/**
 * HTML to plain text for the adapters (D7b). Greenhouse is the first user; Lever, Ashby and the others
 * reuse it. Pure, deterministic, LINEAR in the length of the input: no regular expression here has a
 * nested quantifier, and the tag scanner only ever moves forward (a tag that never closes, an
 * attribute value whose quote never ends included, ends the scan and the rest is plain text), so a
 * hostile 1 MB body of `<`, `<a `, `<a title="`, `"` or `&` finishes in milliseconds.
 *
 * It is not an HTML parser and does not try to be one: it is a text extractor for job descriptions.
 * Tag scanning follows the HTML rules that matter for text: a `>` inside a quoted attribute value
 * (`<a title="x > y">`) does not end the tag; the tag NAME is read whole (up to white space, `/` or
 * `>`), so `<script-custom>` is an ordinary unknown tag and only a tag named exactly `script` or
 * `style` opens a raw-text block, which only `</script` or `</style` followed by white space, `/` or
 * `>` closes (case-insensitive).
 * What it does, in this order: drops `<script>` and `<style>` blocks, turns `<br>` and the CLOSE of
 * p, div, li, h1 to h6, tr, ul and ol into line breaks (a close right after a line break adds none, so
 * nested closes never stack; an opening `<li>` starts a line with `- `),
 * removes every other tag, decodes character references, normalises white space and trims.
 */

const NAMED: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
};

/**
 * `&name;`, `&#123;` and `&#x1F;`. The digits are unbounded so a valid reference with any number of
 * leading zeros (`&#000000065;`) decodes; the callback strips the zeros and refuses a number that is
 * too long to be a code point. Linear: each `&` starts at most one scan of its own run of digits and
 * a run belongs to one `&`.
 */
const REFERENCE = /&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]{1,31}));/g;

/** Longest digit run (after the leading zeros) that can still be a code point: 1114111 is 7 digits, 10FFFF is 6. */
const MAX_DECIMAL_DIGITS = 7;
const MAX_HEX_DIGITS = 6;

function numericValue(digits: string, radix: 10 | 16): number {
  let start = 0;
  while (start < digits.length - 1 && digits.charCodeAt(start) === 0x30) start += 1;
  const significant = digits.length - start;
  if (significant > (radix === 10 ? MAX_DECIMAL_DIGITS : MAX_HEX_DIGITS)) return Number.NaN;
  return Number.parseInt(digits.slice(start), radix);
}

/** A code point a text may hold: not NUL, not a surrogate half, not beyond Unicode. */
function isUsableCodePoint(code: number): boolean {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
}

/**
 * Decodes `&lt; &gt; &amp; &quot; &#39; &apos; &nbsp;` and numeric references (decimal and hex).
 * One pass: `&amp;lt;` becomes `&lt;` and stays that way (decoding twice is the caller's choice).
 * An unknown name, an invalid code point (0, a surrogate half, above U+10FFFF) and a reference
 * without its `;` stay exactly as written. Leading zeros are free (`&#000000065;` is `A`).
 */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(REFERENCE, (whole, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return Object.hasOwn(NAMED, name) ? NAMED[name] : whole;
    const code = decimal !== undefined ? numericValue(decimal, 10) : numericValue(hex as string, 16);
    return isUsableCodePoint(code) ? String.fromCodePoint(code) : whole;
  });
}

const BLOCK_CLOSE = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'ul', 'ol']);

/** What closes a raw-text element: `</script` or `</style` and then white space, `/` or `>` (HTML: not a longer name). */
const RAW_TEXT_CLOSER: Readonly<Record<string, RegExp>> = {
  script: /<\/script(?=[\t\n\f\r />])/gi,
  style: /<\/style(?=[\t\n\f\r />])/gi,
};

/** A `<` opens a tag only when a name, `/`, `!` or `?` follows; `a < b` stays text. */
function startsTag(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x2f || code === 0x21 || code === 0x3f;
}

/** HTML white space: tab, line feed, form feed, carriage return, space. */
function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d;
}

/** Longest tag name that is looked up; a longer one is an unknown tag and is not even lower-cased. */
const MAX_NAME = 16;

interface TagScan {
  /** The index of the closing `>`. */
  readonly end: number;
  /** The lower-cased tag name, or '' when there is none or it is longer than `MAX_NAME`. */
  readonly name: string;
}

/**
 * Scans the tag that starts at `html[from]` (just after `<` or `</`) to its `>`, or returns null when
 * it never closes. The name is read whole (up to white space, `/` or `>`). In the attributes, a value
 * that follows `=` and starts with a quote runs to the matching quote, so a `>` inside it is text of
 * the value; a quote that never ends means the tag never closes. Forward only: every character is
 * visited once.
 */
function scanTag(html: string, from: number): TagScan | null {
  const length = html.length;
  let at = from;
  while (at < length) {
    const code = html.charCodeAt(at);
    if (isSpace(code) || code === 0x2f || code === 0x3e) break;
    at += 1;
  }
  const name = at - from <= MAX_NAME ? html.slice(from, at).toLowerCase() : '';
  while (at < length) {
    const code = html.charCodeAt(at);
    if (code === 0x3e) return { end: at, name };
    if (isSpace(code) || code === 0x2f) {
      at += 1;
      continue;
    }
    // An attribute name runs to white space, `/`, `>` or `=`; it always takes at least one character, so the scan advances.
    at += 1;
    while (at < length) {
      const inName = html.charCodeAt(at);
      if (isSpace(inName) || inName === 0x2f || inName === 0x3e || inName === 0x3d) break;
      at += 1;
    }
    let lookahead = at;
    while (lookahead < length && isSpace(html.charCodeAt(lookahead))) lookahead += 1;
    if (html.charCodeAt(lookahead) !== 0x3d) continue; // no value: the next attribute (or the end) starts here
    lookahead += 1;
    while (lookahead < length && isSpace(html.charCodeAt(lookahead))) lookahead += 1;
    const quote = html.charCodeAt(lookahead);
    if (quote === 0x22 || quote === 0x27) {
      const close = html.indexOf(quote === 0x22 ? '"' : "'", lookahead + 1);
      if (close === -1) return null; // a quote that never ends: the tag never closes
      at = close + 1;
    } else {
      at = lookahead;
      while (at < length && !isSpace(html.charCodeAt(at)) && html.charCodeAt(at) !== 0x3e) at += 1; // an unquoted value
    }
  }
  return null;
}

/** Tags removed, block ends turned into line breaks. Entities are NOT decoded here. */
function stripTags(html: string): string {
  const out: string[] = [];
  let last = '';
  const emit = (piece: string) => {
    if (piece === '') return;
    out.push(piece);
    last = piece[piece.length - 1];
  };
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open === -1 || open + 1 >= html.length) break;
    if (!startsTag(html.charCodeAt(open + 1))) {
      emit(html.slice(at, open + 1));
      at = open + 1;
      continue;
    }
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end === -1) break; // an unterminated comment: the rest is plain text
      emit(html.slice(at, open));
      at = end + 3;
      continue;
    }
    const code = html.charCodeAt(open + 1);
    if (code === 0x21 || code === 0x3f) {
      // `<!doctype ...>` and `<?xml ...?>`: dropped up to the first `>`.
      const end = html.indexOf('>', open + 2);
      if (end === -1) break;
      emit(html.slice(at, open));
      at = end + 1;
      continue;
    }
    const closing = code === 0x2f;
    const tag = scanTag(html, open + (closing ? 2 : 1));
    if (tag === null) break; // a tag that never closes: the rest is plain text
    emit(html.slice(at, open));
    at = tag.end + 1;
    const { name } = tag;
    if (!closing && Object.hasOwn(RAW_TEXT_CLOSER, name)) {
      const closer = RAW_TEXT_CLOSER[name];
      closer.lastIndex = at;
      const found = closer.exec(html);
      if (found === null) {
        at = html.length;
      } else {
        const after = scanTag(html, found.index + 2 + name.length);
        at = after === null ? html.length : after.end + 1;
      }
      continue;
    }
    if (name === 'br') emit('\n');
    else if (closing && BLOCK_CLOSE.has(name)) emit(last === '\n' ? '' : '\n');
    else if (!closing && name === 'li') emit(last === '\n' || last === '' ? '- ' : '\n- ');
  }
  emit(html.slice(at));
  return out.join('');
}

/** NFC is left to the core (`normalizeDescription`); here only white space is normalised. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Plain text of an HTML fragment (see the file header). Entities are decoded AFTER the tags are
 * removed, so an escaped `&lt;b&gt;` ends as the text `<b>` and never as a tag.
 */
export function htmlToText(html: string): string {
  return tidy(decodeEntities(stripTags(html)));
}
