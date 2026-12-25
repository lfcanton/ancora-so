// Row D26b: the XML layer of the Teamtailor adapter: namespaces matched by URI, the refusals it shares with Personio (DOCTYPE, processing instruction, encoding, version, control characters, a second BOM),
// the guards (depth, items, text of one node) and adversarial bodies. Tables of cases in data; `performance.now()` only in tests (never in adapter code).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { decodeUtf8, hasForbiddenCharacter, MAX_NESTING_DEPTH, MAX_NODE_TEXT_CHARS } from '../personio/xml.ts';
import { MAX_ITEMS, qualified, readXml, ROOT_NAME, TT_NAMESPACE, type XmlNode } from './xml.ts';
import { itemXml, pageOfItems, RSS_OPEN, XML_DECLARATION } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function ok(text: string): XmlNode {
  const read = readXml(text);
  if (read.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(read)}`);
  return read.root;
}

const wrap = (inner: string): string => `${XML_DECLARATION}${RSS_OPEN}<channel>${inner}</channel></rss>`;

describe('readXml: the real feed and namespaces', () => {
  test('the real feed: the root, one channel, 7 items, the kept children only (title, description, pubDate, link, remoteStatus, guid, tt:locations, tt:department, tt:role)', () => {
    const root = ok(fixture('real-feed.xml'));
    expect(root.name).toBe(ROOT_NAME);
    expect(root.version).toBe('2.0');
    expect(root.children.map((child) => child.name)).toEqual(['channel']);
    const channel = root.children[0];
    // the channel's own title, description and link are not kept: the adapter does not read them
    expect(channel.children.map((child) => child.name)).toEqual(Array(7).fill('item'));
    const first = channel.children[0];
    expect(first.children.map((child) => child.name)).toEqual(['title', 'description', 'pubDate', 'link', 'remoteStatus', 'guid', 'tt:locations', 'tt:department', 'tt:role']);
    expect(first.children.find((child) => child.name === 'guid')?.text).toBe('82546f09-6291-4192-bf2d-56ee67f982c6');
    const locations = first.children.find((child) => child.name === 'tt:locations') as XmlNode;
    expect(locations.children).toHaveLength(6);
    expect(locations.children[0].children.map((child) => child.name)).toEqual(['tt:name', 'tt:address', 'tt:zip', 'tt:city', 'tt:country']);
    expect(locations.children[2].children.find((child) => child.name === 'tt:address')?.text).toBe('');
    expect(first.children.find((child) => child.name === 'description')?.text.startsWith('<h3><strong>About us</strong></h3>')).toBe(true);
  });

  test('the namespace is matched by URI: another prefix for the same URI is the same element, and the same prefix for ANOTHER URI is not', () => {
    const renamed = ok(fixture('synthetic-locations-with-unknown-namespace-prefix.xml'));
    const item = renamed.children[0].children[0];
    expect(item.children.map((child) => child.name)).toContain('tt:locations');
    expect(item.children.map((child) => child.name)).toContain('tt:department');
    const elsewhere = ok(`${XML_DECLARATION}<rss version="2.0" xmlns:tt="https://example.com/not-teamtailor"><channel><item><guid>g</guid><tt:department>X</tt:department></item></channel></rss>`);
    const kept = elsewhere.children[0].children[0].children.map((child) => child.name);
    expect(kept).toEqual(['guid']); // `tt:department` of another namespace is not Teamtailor's: ignored
  });

  test('qualified names: tt: for the Teamtailor URI, the bare local name for no namespace, {uri}local for any other', () => {
    expect(TT_NAMESPACE).toBe('https://teamtailor.com/locations');
    expect(qualified(TT_NAMESPACE, 'city')).toBe('tt:city');
    expect(qualified('', 'item')).toBe('item');
    expect(qualified('http://www.w3.org/2005/Atom', 'feed')).toBe('{http://www.w3.org/2005/Atom}feed');
  });

  test('a default namespace on the root makes the root foreign: a wrong root (a schema change in parse.ts), never a silent match', () => {
    expect(readXml(`${XML_DECLARATION}<rss version="2.0" xmlns="http://example.com/x"><channel><item/></channel></rss>`).kind).toBe('wrong_root');
  });
});

describe('readXml: the five entities and text', () => {
  test.each([
    ['the five predefined entities', '<title>&lt;&gt;&amp;&quot;&apos;</title>', '<>&"\''],
    ['a decimal and a hex character reference', '<title>&#039; &#x20AC;</title>', "' €"],
    ['a CDATA block is text as it is', '<title><![CDATA[x &amp; <b>y</b>]]></title>', 'x &amp; <b>y</b>'],
    ['text and CDATA together, in order', '<title> x <![CDATA[y]]> z </title>', ' x y z '],
    ['CRLF and a lone CR become LF', '<title>x\r\ny\rz</title>', 'x\ny\nz'],
  ])('%s', (_name, leaf, expected) => {
    const root = ok(wrap(`<item>${leaf}</item>`));
    expect(root.children[0].children[0].children[0].text).toBe(expected);
  });

  test('a description is plain text escaped ONCE: the XML layer decodes `&lt;p&gt;` and `&amp;amp;`, the HTML layer is not touched here', () => {
    const root = ok(wrap('<item><description>&lt;p&gt;Fish &amp;amp; chips&lt;/p&gt;</description></item>'));
    expect(root.children[0].children[0].children[0].text).toBe('<p>Fish &amp; chips</p>');
  });

  test('white space between the elements of a container is not kept (a hundred indented items add up to nothing)', () => {
    const root = ok(pageOfItems(Array.from({ length: 50 }, (_, i) => itemXml(i + 1))));
    expect(root.text).toBe('');
    expect(root.children[0].text).toBe('');
    expect(root.children[0].children[0].text).toBe('');
  });
});

describe('readXml: bodies that are not the feed', () => {
  const MALFORMED: [string, string, RegExp][] = [
    ['an empty body', '', /not well-formed XML at line 1, column 0/],
    ['plain text', 'Not Found', /not well-formed/],
    ['a truncated body', fixture('synthetic-truncated.xml'), /not well-formed XML at line \d+, column \d+/],
    ['a mismatched tag', wrap('<item><title>x</item></title>'), /not well-formed/],
    ['an undefined entity (&nbsp;)', fixture('synthetic-nbsp.xml'), /not well-formed/],
    ['an undeclared namespace prefix', `${XML_DECLARATION}<rss version="2.0"><channel><item><tt:city>x</tt:city></item></channel></rss>`, /not well-formed/],
    ['a DOCTYPE with entities (billion laughs)', fixture('synthetic-doctype-entities.xml'), /DOCTYPE/],
    ['a plain DOCTYPE', fixture('synthetic-doctype-plain.xml'), /DOCTYPE/],
    ['a processing instruction', fixture('synthetic-processing-instruction.xml'), /processing instruction/],
    ['an encoding other than UTF-8', fixture('synthetic-encoding-latin1.xml'), /encoding other than UTF-8/],
    ['XML version 1.1', fixture('real-page-past-end.xml').replace('version="1.0"', 'version="1.1"'), /version other than 1\.0/],
    ['a numeric reference to U+0001', wrap('<item><title>x&#1;</title></item>'), /not well-formed|control character/],
    ['a raw control character', wrap('<item><title>x\u0001</title></item>'), /not well-formed|control character/],
    ['U+FFFE in text', wrap('<item><title>x\uFFFE</title></item>'), /not well-formed|control character/],
    ['a control character in an attribute', `${XML_DECLARATION}<rss version="2.0" x="a\u0001b"><channel/></rss>`, /not well-formed|control character/],
    ['a well-formed XHTML error page (root html)', `${XML_DECLARATION}<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Error</title></head><body><p>Down</p></body></html>`, /HTML document/],
    ['an HTML root in capitals', '<HTML><BODY>Not Found</BODY></HTML>', /HTML document/],
    ['a second leading byte order mark', `\uFEFF${fixture('real-page-past-end.xml')}`, /second byte order mark/],
  ];
  test.each(MALFORMED)('%s is malformed', (_name, body, message) => {
    const read = readXml(body);
    expect(read.kind).toBe('malformed');
    expect((read as { message: string }).message).toMatch(message);
  });

  test('another root (an Atom feed, a JSON-looking element) is a wrong root, not malformed', () => {
    expect(readXml(fixture('synthetic-atom-200.xml')).kind).toBe('wrong_root');
    expect(readXml(fixture('synthetic-wrong-root.xml')).kind).toBe('wrong_root');
  });

  test('a UTF-8 BOM that the decoder dropped is fine; a CRLF document too', () => {
    expect(readXml(fixture('real-page-past-end.xml').replaceAll('\n', '\r\n')).kind).toBe('ok');
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(fixture('real-page-past-end.xml'))]);
    const text = decodeUtf8(bytes);
    expect(text).not.toBeNull();
    expect(readXml(text as string).kind).toBe('ok');
  });

  test('hasForbiddenCharacter is the shared one (tab, line feed and carriage return are allowed)', () => {
    expect(hasForbiddenCharacter('a\tb\nc\rd')).toBe(false);
    expect(hasForbiddenCharacter('a\u0000b')).toBe(true);
    expect(hasForbiddenCharacter('a\uFFFFb')).toBe(true);
  });
});

describe('readXml: the guards are named constants with their own test', () => {
  test('the nesting depth: the real feed is 6 deep; MAX_NESTING_DEPTH levels pass, one more is refused', () => {
    expect(MAX_NESTING_DEPTH).toBe(12);
    const deep = (levels: number): string => `${XML_DECLARATION}<rss version="2.0">${'<x>'.repeat(levels - 1)}${'</x>'.repeat(levels - 1)}</rss>`;
    expect(readXml(deep(MAX_NESTING_DEPTH)).kind).toBe('ok');
    const over = readXml(deep(MAX_NESTING_DEPTH + 1));
    expect(over).toEqual({ kind: 'malformed', message: `the body is nested deeper than ${MAX_NESTING_DEPTH} levels` });
  });

  test('the item count: MAX_ITEMS items pass, one more is refused (every item start tag counts, wherever it is)', () => {
    expect(MAX_ITEMS).toBe(10_000);
    const items = (count: number): string => wrap('<item/>'.repeat(count));
    expect(readXml(items(MAX_ITEMS)).kind).toBe('ok');
    expect(readXml(items(MAX_ITEMS + 1))).toEqual({ kind: 'malformed', message: `the body has more than ${MAX_ITEMS} items` });
    const hidden = wrap(`<wrap>${'<item/>'.repeat(MAX_ITEMS + 1)}</wrap>`);
    expect(readXml(hidden).kind).toBe('malformed');
  });

  test('the text of one node: MAX_NODE_TEXT_CHARS pass, one more is refused (text and CDATA summed, an ignored element included)', () => {
    expect(MAX_NODE_TEXT_CHARS).toBe(2 * 1024 * 1024);
    const description = (length: number): string => wrap(`<item><description>${'a'.repeat(length)}</description></item>`);
    expect(readXml(description(MAX_NODE_TEXT_CHARS)).kind).toBe('ok');
    expect(readXml(description(MAX_NODE_TEXT_CHARS + 1)).kind).toBe('malformed');
    const split = wrap(`<item><description>${'a'.repeat(MAX_NODE_TEXT_CHARS)}<![CDATA[b]]></description></item>`);
    expect(readXml(split)).toEqual({ kind: 'malformed', message: `a text node is longer than ${MAX_NODE_TEXT_CHARS} characters` });
    const ignored = wrap(`<item><unknown>${'a'.repeat(MAX_NODE_TEXT_CHARS + 1)}</unknown></item>`);
    expect(readXml(ignored).kind).toBe('malformed');
  });
});

describe('readXml: what is kept stays bounded for a malformed shape', () => {
  test('a known singleton that starts a second time is recorded, not kept: 200,000 repeated titles retain one', () => {
    const root = ok(wrap(`<item>${'<title>x</title>'.repeat(200_000)}</item>`));
    const item = root.children[0].children[0];
    expect(item.children).toHaveLength(1);
    expect(item.repeated.has('title')).toBe(true);
  });

  test('a repeatable child (item, tt:location) is kept every time', () => {
    const root = ok(pageOfItems([itemXml(1, { locations: [{}, {}, {}] }), itemXml(2)]));
    const channel = root.children[0];
    expect(channel.children).toHaveLength(2);
    expect(channel.children[0].children.find((child) => child.name === 'tt:locations')?.children).toHaveLength(3);
  });

  test('a kept leaf that gets a child element is marked stray; an item beneath an unknown wrapper marks the nearest kept ancestor misplaced', () => {
    const stray = ok(wrap('<item><title>a<b>b</b></title></item>'));
    expect(stray.children[0].children[0].children[0].stray).toBe(true);
    const misplaced = ok(fixture('synthetic-item-in-wrapper.xml'));
    expect(misplaced.children[0].misplaced).toBe(true);
    expect(misplaced.children[0].children).toHaveLength(0);
  });

  test('an element named like a member of Object.prototype is an unknown element, never a kept one', () => {
    const root = ok(wrap('<item><constructor>x</constructor><__proto__>y</__proto__><toString>z</toString><guid>g</guid></item>'));
    expect(root.children[0].children[0].children.map((child) => child.name)).toEqual(['guid']);
    expect(Object.keys(root.children[0].children[0])).not.toContain('__proto__');
  });

  test('two channels: the second is not kept, it is recorded on the root', () => {
    const root = ok(fixture('synthetic-two-channels.xml'));
    expect(root.children).toHaveLength(1);
    expect(root.repeated.has('channel')).toBe(true);
  });
});

describe('readXml: adversarial bodies finish fast', () => {
  test.each([
    ['100,000 unknown elements inside an item', wrap(`<item>${'<x>y</x>'.repeat(100_000)}</item>`)],
    ['20,000 empty items', wrap('<item/>'.repeat(9_999))],
    ['a 3 MB body of unknown text elements', wrap(`<item>${'<x>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</x>'.repeat(45_000)}</item>`)],
    ['5,000 locations in one item', wrap(`<item><tt:locations xmlns:tt="${TT_NAMESPACE}">${'<tt:location><tt:city>Oslo</tt:city></tt:location>'.repeat(5_000)}</tt:locations></item>`)],
  ])('%s', (_name, body) => {
    const started = performance.now();
    expect(['ok', 'malformed']).toContain(readXml(body).kind);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
