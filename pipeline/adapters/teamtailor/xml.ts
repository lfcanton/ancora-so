/**
 * The XML layer of the Teamtailor adapter (D26b): text in, a small plain object tree out, built from `saxes` events WITH namespaces (`xmlns: true`: the feed's `tt:` prefix is bound to
 * `https://teamtailor.com/locations`, and an element is matched by its namespace URI and local name, never by the prefix the sender chose). PURE: no request, no clock, no randomness.
 *
 * The hardening is the Personio one (J115) and it is REUSED, not copied: `personio/xml.ts` is the one file that imports `saxes`; it exports the parser factory with the DOCTYPE / processing-instruction /
 * encoding / version refusals installed (`createStrictParser`), the text and attribute guards (`guardText`, `guardAttributes`: a node over 2 MiB, a control character XML 1.0 does not allow), the strict
 * UTF-8 decoder and the `Refusal` type. What differs here, and only because the shape differs, is the tree builder below (an RSS channel with items, namespaced children).
 *
 * STRICT, never partial. Any of these makes the body `malformed` and nothing else is read from it: a well-formedness error of `saxes` (a truncated body, a mismatched tag, an undefined
 * entity such as `&nbsp;`, an undeclared namespace prefix, a duplicate attribute), a DOCTYPE (a billion-laughs body is refused before anything expands), a processing instruction other
 * than the XML declaration, a declaration naming another encoding than UTF-8 or a version other than 1.0, a second leading byte order mark, a control character, a well-formed document whose root is
 * `html` in any case (an XHTML error page), and the guards below (each a named constant with its own test). Only the five predefined entities and numeric references are expanded.
 *
 * The tree keeps ONLY the elements the adapter reads (`SCHEMA`): every other element, with its whole subtree, is counted for the guards and thrown away. What is kept is bounded even for a
 * malformed shape: a known singleton that starts a second time is NOT kept (it is recorded on its parent in `repeated`, its subtree ignored), a kept leaf that gets a child element is marked
 * (`stray`), and an `item` start tag anywhere but directly under the channel (inside an ignored wrapper too) is marked on the nearest kept ancestor (`misplaced`): the schema pass
 * (`parse.ts`) turns these into `schema_changed` after the whole body has proven well-formed (a malformed body is `malformed` first).
 */
import { createStrictParser, guardAttributes, guardText, MAX_NESTING_DEPTH, MAX_NODE_TEXT_CHARS, Refusal, whereOf } from '../personio/xml.ts';

export { decodeUtf8 } from '../personio/xml.ts';

/** The namespace of `tt:locations`, `tt:location`, `tt:name`, `tt:address`, `tt:zip`, `tt:city`, `tt:country`, `tt:department`, `tt:role` (declared by the feed's root as `xmlns:tt`). */
export const TT_NAMESPACE = 'https://teamtailor.com/locations';

/** The most `<item>` start tags accepted in one body, anywhere. A page is asked at 100; 10,000 is a feed gone wrong (the adapter's own page-size rule is in `parse.ts`). */
export const MAX_ITEMS = 10_000;

export const ROOT_NAME = 'rss';
export const CHANNEL_NAME = 'channel';
export const ITEM_NAME = 'item';
export { MAX_NESTING_DEPTH, MAX_NODE_TEXT_CHARS };

/** What a kept element is. A kind with an entry in `SCHEMA` is a CONTAINER (it holds elements); `leaf` holds text. */
type Kind = 'rss' | 'channel' | 'item' | 'locations' | 'location' | 'leaf';

/** The qualified name the schema is written in: `tt:` for the Teamtailor namespace, the bare local name for no namespace, `{uri}local` for any other (never a kept child). */
export const qualified = (uri: string, local: string): string => (uri === TT_NAMESPACE ? `tt:${local}` : uri === '' ? local : `{${uri}}${local}`);

/** Which children each kept kind keeps, and what each becomes. The document node is `''`. A kind that is not a key has no kept children (a leaf). */
const SCHEMA: Readonly<Record<string, Readonly<Record<string, Kind>>>> = {
  '': { [ROOT_NAME]: 'rss' },
  rss: { [CHANNEL_NAME]: 'channel' },
  channel: { [ITEM_NAME]: 'item' },
  item: {
    title: 'leaf',
    description: 'leaf',
    pubDate: 'leaf',
    link: 'leaf',
    guid: 'leaf',
    remoteStatus: 'leaf',
    'tt:locations': 'locations',
    'tt:department': 'leaf',
    'tt:role': 'leaf',
  },
  locations: { 'tt:location': 'location' },
  location: { 'tt:name': 'leaf', 'tt:address': 'leaf', 'tt:zip': 'leaf', 'tt:city': 'leaf', 'tt:country': 'leaf' },
};

/** The one child (per kind) that may repeat; every other kept child is a singleton (a second one is `repeated`, never kept). */
const REPEATABLE: ReadonlySet<string> = new Set([ITEM_NAME, 'tt:location']);

export interface XmlNode {
  /** The qualified name (`item`, `tt:city`). */
  readonly name: string;
  readonly kind: Kind;
  /**
   * The text and CDATA directly inside the element, concatenated in document order. A CONTAINER keeps only text that is not XML white space, so the indentation between a hundred
   * items never adds up to a guard.
   */
  text: string;
  readonly container: boolean;
  readonly children: XmlNode[];
  /** A kept LEAF received a child element (the feed puts text there): the schema pass refuses it where the field is read. */
  stray: boolean;
  /** An `item` start tag opened beneath this node although an item belongs directly under the channel only (this node, or an ignored element inside it, at any depth). */
  misplaced: boolean;
  /** Names of the known singleton children that started a second time: only the first was kept. */
  readonly repeated: Set<string>;
  /** The value of the `version` attribute (only on the root), else null. */
  version: string | null;
}

export type XmlResult =
  | { readonly kind: 'ok'; readonly root: XmlNode }
  /** Well-formed, but the root element is not `rss` (the caller says `schema_changed`). */
  | { readonly kind: 'wrong_root' }
  | { readonly kind: 'malformed'; readonly message: string };

const node = (name: string, kind: Kind): XmlNode => ({ name, kind, text: '', container: SCHEMA[kind] !== undefined, children: [], stray: false, misplaced: false, repeated: new Set(), version: null });

const XML_BLANK = /^[ \t\r\n]*$/;

export function readXml(text: string): XmlResult {
  // `decodeUtf8` dropped one BOM; `saxes` would drop a second one silently, so a leading U+FEFF is refused here (D8d-7).
  if (text.charCodeAt(0) === 0xfeff) return { kind: 'malformed', message: 'the body starts with a second byte order mark' };
  const parser = createStrictParser({ xmlns: true });
  const stack: XmlNode[] = [];
  /** The text and CDATA length summed so far for each OPEN element, kept or ignored: the 2 MiB guard of one node. */
  const textLengths: number[] = [];
  const found: { root: XmlNode | null; wrongRoot: string | null } = { root: null, wrongRoot: null };
  let depth = 0;
  /** Greater than 0 while inside an ignored subtree: how many ignored elements are open. */
  let ignored = 0;
  let items = 0;

  const add = (value: string): void => {
    guardText(value);
    const index = textLengths.length - 1;
    if (index < 0) return;
    const top = ignored > 0 ? undefined : stack[stack.length - 1];
    if (top !== undefined && top.container && XML_BLANK.test(value)) return;
    textLengths[index] += value.length;
    if (textLengths[index] > MAX_NODE_TEXT_CHARS) throw new Refusal(`a text node is longer than ${MAX_NODE_TEXT_CHARS} characters`);
    if (top !== undefined) top.text += value;
  };

  parser.on('text', add);
  parser.on('cdata', add);
  parser.on('opentag', (tag) => {
    depth += 1;
    if (depth > MAX_NESTING_DEPTH) throw new Refusal(`the body is nested deeper than ${MAX_NESTING_DEPTH} levels`);
    guardAttributes(tag.attributes);
    const name = qualified(tag.uri, tag.local);
    textLengths.push(0);
    if (depth === 1) {
      if (name !== ROOT_NAME) {
        found.wrongRoot = tag.local;
        ignored = 1;
        return;
      }
      const root = node(name, 'rss');
      root.version = tag.attributes.version?.value ?? null;
      found.root = root;
      stack.push(root);
      return;
    }
    // EVERY `item` start tag counts, wherever it is: under an unknown wrapper it is not kept, it is still an item.
    if (name === ITEM_NAME) {
      items += 1;
      if (items > MAX_ITEMS) throw new Refusal(`the body has more than ${MAX_ITEMS} items`);
    }
    const nearest = stack[stack.length - 1];
    if (ignored > 0) {
      ignored += 1;
      if (name === ITEM_NAME && nearest !== undefined) nearest.misplaced = true;
      return;
    }
    const kept = SCHEMA[nearest.kind];
    // An own key only: an element called `constructor` or `__proto__` must never read a member of Object.prototype.
    const childKind = kept !== undefined && Object.hasOwn(kept, name) ? kept[name] : undefined;
    if (childKind !== undefined) {
      // A known singleton that starts a second time is not kept: recorded here, its subtree ignored.
      if (!REPEATABLE.has(name) && nearest.children.some((child) => child.name === name)) {
        nearest.repeated.add(name);
        ignored = 1;
        return;
      }
      const child = node(name, childKind);
      nearest.children.push(child);
      stack.push(child);
      return;
    }
    if (kept === undefined) nearest.stray = true;
    if (name === ITEM_NAME) nearest.misplaced = true;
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
  // A well-formed XHTML page (an error page) is not the feed's shape changing: it is not the feed at all.
  if (found.wrongRoot !== null) return found.wrongRoot.toLowerCase() === 'html' ? { kind: 'malformed', message: 'the body is an HTML document (root element html), not the feed' } : { kind: 'wrong_root' };
  if (found.root === null) return { kind: 'malformed', message: 'the body has no root element' };
  return { kind: 'ok', root: found.root };
}
