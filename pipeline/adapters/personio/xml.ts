/**
 * The XML layer of the Personio adapter (D8d, J115 O1): text in, a small plain object tree out, built from `saxes`
 * events. PURE: no request, no clock, no randomness, and the parser never leaves this file (the tree holds no reference
 * to it). `saxes` is a direct dependency (`package.json`, exact version).
 *
 * STRICT, never partial. Any of these makes the body `malformed` and nothing else is read from it:
 * - a well-formedness error of `saxes` (a truncated body, an unclosed or mismatched tag, an undefined entity such as
 *   `&nbsp;` in plain text, a disallowed character, text outside the root, a second root, a duplicate attribute);
 * - a DOCTYPE (it is how entities are declared: a billion-laughs body is refused before anything expands);
 * - a processing instruction other than the XML declaration;
 * - an XML declaration that names an encoding other than UTF-8 (the adapter decodes the bytes as UTF-8) or a version other
 *   than 1.0 (XML 1.1 would allow control characters; D8d-7);
 * - a second leading byte order mark (the decoder strips exactly one; this layer is handed text and strips none: D8d-7);
 * - a control character other than tab, line feed and carriage return, or U+FFFE or U+FFFF, in any text or attribute value
 *   (`hasForbiddenCharacter`; with version 1.0 enforced `saxes` refuses them too, this is the end-state guard: D8d-7);
 * - a well-formed document whose root is `html` in any case (an XHTML error page: D8d-8);
 * - one of the guards below. Each is a named constant with its own test.
 * Only the five predefined entities and numeric character references are ever expanded (`saxes` expands nothing else).
 *
 * The tree keeps ONLY the elements the adapter reads (`KEPT`): every other element, with its whole subtree, is counted for
 * the guards and thrown away, so a body of a million tiny unknown elements costs time, not memory. What is kept is bounded
 * even for a malformed shape (D8d-3): a known singleton that starts a second time is NOT kept (it is recorded on its parent in
 * `repeated` and its subtree is ignored), so 200,000 repeated leaves retain one. A kept leaf that gets a child element is
 * marked (`stray`), and a `position` start tag anywhere but directly under the root, in an ignored subtree too, is marked on
 * the nearest kept ancestor (`misplaced`; D8d-4): the schema pass (`parse.ts`) turns these into `schema_changed`, after the
 * whole body has proven well-formed (a malformed body is `malformed` first, whatever else it holds).
 *
 * The 2 MiB limit of one node is summed per element for EVERY open element, ignored ones included, over text and CDATA
 * events. NOT enforced before `saxes` buffers one text event (D8d-3, Lead downgrade to backlog): the 32 MiB body cap of the
 * adapter already bounds that buffer (measured 162 ms for one 30 MiB CDATA block), so a single event can be that long, never
 * longer, and the guard trips as soon as the event is delivered.
 */
import { SaxesParser } from 'saxes';

/** The deepest nesting accepted (the real feed is 5 deep: workzag-jobs > position > jobDescriptions > jobDescription > value). */
export const MAX_NESTING_DEPTH = 12;
/** The most `<position>` elements accepted. A real board has tens or hundreds; 100,000 is a feed gone wrong. */
export const MAX_POSITIONS = 100_000;
/** The longest text of one node, in characters (UTF-16 units): about 30 KB per real position; a single node of 2 MiB is not a job. */
export const MAX_NODE_TEXT_CHARS = 2 * 1024 * 1024;

export const ROOT_NAME = 'workzag-jobs';
export const POSITION_NAME = 'position';

/** Which children each KEPT path keeps. A path that is not a key has no kept children (a leaf). The root path is `''`. */
const KEPT: Readonly<Record<string, readonly string[]>> = {
  '': [ROOT_NAME],
  [ROOT_NAME]: [POSITION_NAME],
  [`${ROOT_NAME}/${POSITION_NAME}`]: ['id', 'name', 'office', 'department', 'recruitingCategory', 'employmentType', 'seniority', 'schedule', 'createdAt', 'applyUrl', 'jobDescriptions', 'jobDescriptionCombined'],
  [`${ROOT_NAME}/${POSITION_NAME}/jobDescriptions`]: ['jobDescription'],
  [`${ROOT_NAME}/${POSITION_NAME}/jobDescriptions/jobDescription`]: ['name', 'value'],
};

export interface XmlNode {
  readonly name: string;
  /**
   * The text and CDATA directly inside the element, concatenated in document order (child elements split nothing: their
   * text is not here). A CONTAINER (it has kept children: root, position, jobDescriptions, jobDescription) keeps only
   * text that is not XML white space, so the indentation between a thousand positions never adds up to a guard.
   */
  text: string;
  /** True for an element that holds elements (a path with kept children), false for a leaf that holds text. */
  readonly container: boolean;
  readonly children: XmlNode[];
  /** A kept LEAF received a child element (the feed puts text there): the schema pass refuses it. */
  stray: boolean;
  /**
   * A `position` start tag opened beneath this node although a position belongs directly under the root only: inside this
   * node, or inside an ignored (unknown) element inside it, at any depth (D8d-4). The nearest kept ancestor carries the mark.
   */
  misplaced: boolean;
  /** Names of the known singleton children that started a second time (D8d-3): only the first was kept. */
  readonly repeated: Set<string>;
}

export type XmlResult =
  | { readonly kind: 'ok'; readonly root: XmlNode }
  /** Well-formed, but the root element is not `workzag-jobs` (the caller says `schema_changed`). */
  | { readonly kind: 'wrong_root' }
  | { readonly kind: 'malformed'; readonly message: string };

/** A guard or a policy refusal thrown from inside an event handler; never a `saxes` error. Exported for the other XML adapter (Teamtailor, D26b). */
export class Refusal extends Error {}

/** The one child name per kept path that may repeat (the rest are singletons: a second one is `repeated`, never kept). */
const REPEATABLE: Readonly<Record<string, string>> = {
  [ROOT_NAME]: POSITION_NAME,
  [`${ROOT_NAME}/${POSITION_NAME}/jobDescriptions`]: 'jobDescription',
};

const node = (name: string, path: string): XmlNode => ({ name, text: '', container: KEPT[path] !== undefined, children: [], stray: false, misplaced: false, repeated: new Set() });

const XML_BLANK = /^[ \t\r\n]*$/;

/** `saxes` messages start with `line:column: `; the rest may name a tag or an attribute of the feed, so only the position is kept. */
export function whereOf(error: unknown): string {
  const match = error instanceof Error ? /^(\d+):(\d+): /.exec(error.message) : null;
  return match === null ? '' : ` at line ${match[1]}, column ${match[2]}`;
}

/**
 * True when the value holds a character XML 1.0 does not allow in text (a C0 control other than tab, line feed and carriage
 * return) or a noncharacter the feed must never carry (U+FFFE, U+FFFF). One linear pass; no regular expression.
 */
export function hasForbiddenCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0xfffe || code === 0xffff) return true;
  }
  return false;
}

/**
 * The hardening shared by every XML adapter (Personio D8d, Teamtailor D26b), in ONE place so it is reused and never copied: a DOCTYPE, a processing
 * instruction other than the XML declaration, a declaration naming another encoding than UTF-8 or a version other than 1.0 are refused (each throws a `Refusal`,
 * which the caller's `try` around `parser.write` turns into `malformed`). Installed by `createStrictParser` below, for a parser with or without namespaces.
 */
function refuseUnsupportedDeclarations(parser: Pick<SaxesParser, 'on'>): void {
  parser.on('doctype', () => {
    throw new Refusal('the body has a DOCTYPE');
  });
  parser.on('processinginstruction', () => {
    throw new Refusal('the body has a processing instruction');
  });
  parser.on('xmldecl', (declaration) => {
    // Version 1.0 only: 1.1 allows control characters as references and `saxes` changes its rules for it (D8d-7).
    if (declaration.version !== '1.0') throw new Refusal('the XML declaration names a version other than 1.0');
    const encoding = declaration.encoding;
    if (encoding !== undefined && encoding.toLowerCase() !== 'utf-8') throw new Refusal('the XML declaration names an encoding other than UTF-8');
  });
}

/**
 * THE one place a `saxes` parser is constructed (J115 O1: `saxes` is imported by this file and by no other, a scan in `pipeline/core/neutral.test.ts` pins it): never a fragment, with or without namespaces, the declarations
 * refusal already installed. The Teamtailor reader (D26b) builds its own tree on the parser this returns; it never imports `saxes` itself.
 */
export function createStrictParser(options: { readonly xmlns: true }): SaxesParser<{ xmlns: true; fragment: false }>;
export function createStrictParser(options: { readonly xmlns: false }): SaxesParser<{ xmlns: false; fragment: false }>;
export function createStrictParser(options: { readonly xmlns: boolean }): SaxesParser<{ xmlns: true; fragment: false }> | SaxesParser<{ xmlns: false; fragment: false }> {
  const parser = options.xmlns ? new SaxesParser({ xmlns: true, fragment: false }) : new SaxesParser({ xmlns: false, fragment: false });
  refuseUnsupportedDeclarations(parser as SaxesParser);
  return parser;
}

/** One text or CDATA event: longer than `MAX_NODE_TEXT_CHARS` or holding a character XML 1.0 does not allow is a `Refusal`. */
export function guardText(value: string): void {
  if (value.length > MAX_NODE_TEXT_CHARS) throw new Refusal(`a text node is longer than ${MAX_NODE_TEXT_CHARS} characters`);
  if (hasForbiddenCharacter(value)) throw new Refusal('the body has a control character that XML 1.0 does not allow');
}

/** The attribute values of one start tag (strings with `xmlns: false`, `{ value }` objects with `xmlns: true`): a forbidden character is a `Refusal`. */
export function guardAttributes(attributes: Readonly<Record<string, string | { readonly value: string }>>): void {
  for (const attribute of Object.values(attributes)) {
    const value = typeof attribute === 'string' ? attribute : attribute.value;
    if (typeof value === 'string' && hasForbiddenCharacter(value)) throw new Refusal('the body has a control character that XML 1.0 does not allow');
  }
}

/** Decodes bytes as strict UTF-8, dropping exactly ONE leading BOM (XML allows one; a second stays in the text and `readXml` refuses it). Null for bytes that are not valid UTF-8. */
export function decodeUtf8(bytes: ArrayBuffer | Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function readXml(text: string): XmlResult {
  // `decodeUtf8` dropped one BOM; `saxes` would drop a second one silently, so a leading U+FEFF is refused here (D8d-7).
  if (text.charCodeAt(0) === 0xfeff) return { kind: 'malformed', message: 'the body starts with a second byte order mark' };
  const parser = createStrictParser({ xmlns: false });
  const stack: XmlNode[] = [];
  /** The text and CDATA length summed so far for each OPEN element, kept or ignored (D8d-3): the 2 MiB guard of one node. */
  const textLengths: number[] = [];
  /** Held in an object: the handlers assign it, and a plain `let` would be narrowed to `null` by the compiler after them. */
  const found: { root: XmlNode | null; wrongRoot: string | null } = { root: null, wrongRoot: null };
  let depth = 0;
  /** Greater than 0 while inside an ignored subtree: how many ignored elements are open. */
  let ignored = 0;
  let positions = 0;

  const textTooLong = (): Refusal => new Refusal(`a text node is longer than ${MAX_NODE_TEXT_CHARS} characters`);

  const add = (value: string): void => {
    guardText(value);
    const index = textLengths.length - 1;
    if (index < 0) return;
    // Inside an ignored subtree the top of the stack is not the open element: nothing is kept, everything is counted.
    const top = ignored > 0 ? undefined : stack[stack.length - 1];
    if (top !== undefined && top.container && XML_BLANK.test(value)) return;
    textLengths[index] += value.length;
    if (textLengths[index] > MAX_NODE_TEXT_CHARS) throw textTooLong();
    if (top !== undefined) top.text += value;
  };

  parser.on('text', add);
  parser.on('cdata', add);
  parser.on('opentag', (tag) => {
    depth += 1;
    if (depth > MAX_NESTING_DEPTH) throw new Refusal(`the body is nested deeper than ${MAX_NESTING_DEPTH} levels`);
    guardAttributes(tag.attributes);
    const name = tag.name;
    textLengths.push(0);
    if (depth === 1) {
      if (name !== ROOT_NAME) {
        found.wrongRoot = name;
        ignored = 1;
        return;
      }
      found.root = node(name, ROOT_NAME);
      stack.push(found.root);
      return;
    }
    // EVERY `position` start tag counts, wherever it is (D8d-4): under an unknown wrapper it is not kept, it is still a position.
    if (name === POSITION_NAME) {
      positions += 1;
      if (positions > MAX_POSITIONS) throw new Refusal(`the body has more than ${MAX_POSITIONS} positions`);
    }
    const nearest = stack[stack.length - 1];
    if (ignored > 0) {
      ignored += 1;
      if (name === POSITION_NAME && nearest !== undefined) nearest.misplaced = true;
      return;
    }
    const path = stack.map((item) => item.name).join('/');
    const kept = KEPT[path];
    if (kept?.includes(name)) {
      // A known singleton that starts a second time is not kept: recorded here, its subtree ignored (D8d-3).
      if (REPEATABLE[path] !== name && nearest.children.some((child) => child.name === name)) {
        nearest.repeated.add(name);
        ignored = 1;
        return;
      }
      const child = node(name, `${path}/${name}`);
      nearest.children.push(child);
      stack.push(child);
      return;
    }
    if (kept === undefined) nearest.stray = true;
    if (name === POSITION_NAME) nearest.misplaced = true;
    ignored = 1;
  });
  parser.on('closetag', () => {
    depth -= 1;
    textLengths.pop();
    if (ignored > 0) ignored -= 1;
    else stack.pop();
  });

  try {
    parser.write(text).close();
  } catch (error) {
    if (error instanceof Refusal) return { kind: 'malformed', message: error.message };
    return { kind: 'malformed', message: `the body is not well-formed XML${whereOf(error)}` };
  }
  // A well-formed XHTML page (an error page) is not the feed's shape changing: it is not the feed at all (D8d-8).
  if (found.wrongRoot !== null) return found.wrongRoot.toLowerCase() === 'html' ? { kind: 'malformed', message: 'the body is an HTML document (root element html), not the feed' } : { kind: 'wrong_root' };
  if (found.root === null) return { kind: 'malformed', message: 'the body has no root element' };
  return { kind: 'ok', root: found.root };
}
