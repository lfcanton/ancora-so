// Row D8d: the XML layer (decision 1): strict well-formedness, the refusals (DOCTYPE, processing instruction, encoding), the
// three guards (nesting depth, number of positions, text length of one node) and adversarial bodies that must finish fast and
// within the guards. Tables of cases in data; `performance.now()` only in tests (never in adapter code).
import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, test } from 'vitest';
import { decodeUtf8, hasForbiddenCharacter, MAX_NESTING_DEPTH, MAX_NODE_TEXT_CHARS, MAX_POSITIONS, readXml, ROOT_NAME, type XmlNode } from './xml.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const DECL = '<?xml version="1.0" encoding="UTF-8"?>\n';
const wrap = (inner: string): string => `${DECL}<workzag-jobs>${inner}</workzag-jobs>`;

function ok(text: string): XmlNode {
  const read = readXml(text);
  if (read.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(read)}`);
  return read.root;
}

describe('readXml: well-formed bodies', () => {
  test('the real feed: the root, 2 positions, the kept children only', () => {
    const root = ok(fixture('real-feed.xml'));
    expect(root.name).toBe(ROOT_NAME);
    expect(root.children.map((child) => child.name)).toEqual(['position', 'position']);
    const first = root.children[0];
    expect(first.children.map((child) => child.name)).toEqual(['id', 'office', 'department', 'recruitingCategory', 'name', 'jobDescriptions', 'jobDescriptionCombined', 'employmentType', 'seniority', 'schedule', 'createdAt', 'applyUrl']);
    // yearsOfExperience, keywords, occupation and occupationCategory are not kept: the adapter does not read them.
    expect(first.children.find((child) => child.name === 'id')?.text).toBe('2924629');
    expect(first.children.find((child) => child.name === 'jobDescriptions')?.children).toHaveLength(10);
  });

  test.each([
    ['the five predefined entities', '<a>&lt;&gt;&amp;&quot;&apos;</a>', '<>&"\''],
    ['a decimal and a hex character reference', '<a>&#039; &#x20AC;</a>', "' €"],
    ['a CDATA block is text as it is (no entity decoding inside)', '<a><![CDATA[x &amp; <b>y</b>]]></a>', 'x &amp; <b>y</b>'],
    ['a CDATA block with ]] and ]> inside', '<a><![CDATA[a[b[0]] ]> ]]]></a>', 'a[b[0]] ]> ]'],
    ['text and CDATA together, in order', '<a> x <![CDATA[y]]> z </a>', ' x y z '],
    ['CRLF and a lone CR become LF (XML line-end normalisation)', '<a>x\r\ny\rz</a>', 'x\ny\nz'],
    ['a comment between texts splits nothing that is lost', '<a>x<!-- c -->y</a>', 'xy'],
  ])('%s', (_name, body, expected) => {
    const root = ok(`${DECL}<workzag-jobs><position><name>${body.replace(/^<a>|<\/a>$/g, '')}</name></position></workzag-jobs>`);
    expect(root.children[0].children[0].text).toBe(expected);
  });

  test('a UTF-8 BOM before the declaration is accepted by the bytes decoder', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(`${DECL}<workzag-jobs/>`)]);
    const text = decodeUtf8(bytes);
    expect(text).not.toBeNull();
    expect(readXml(text as string).kind).toBe('ok');
  });

  test('an unknown element and its whole subtree are dropped from the tree; a kept leaf with an element inside is marked stray', () => {
    const root = ok(wrap('<position><id>1</id><extra><deep><deeper/></deep></extra><office>Be<b>r</b>lin</office></position>'));
    const position = root.children[0];
    expect(position.children.map((child) => child.name)).toEqual(['id', 'office']);
    expect(position.children[1].stray).toBe(true);
    expect(position.children[1].text).toBe('Belin');
    expect(position.children[0].stray).toBe(false);
  });

  test('a position inside another one is marked on its parent, never kept', () => {
    const root = ok(wrap('<position><id>1</id><position><id>2</id></position></position>'));
    expect(root.children).toHaveLength(1);
    expect(root.children[0].misplaced).toBe(true);
    expect(root.children[0].children.map((child) => child.name)).toEqual(['id']);
  });

  // D8d-4: placement is checked at every `position` start tag, in an ignored subtree too; the nearest KEPT ancestor carries the mark.
  test.each([
    ['inside an unknown wrapper inside a position', '<position><id>1</id><wrap><position><id>2</id></position></wrap></position>', ['position']],
    ['inside a deeply nested unknown wrapper inside a position', '<position><a><b><c><position/></c></b></a></position>', ['position']],
    ['inside an unknown wrapper at the root level (the root is marked)', '<holder><position/></holder><position/>', []],
    ['inside a known container that has no position child (jobDescriptions)', '<position><jobDescriptions><position/></jobDescriptions></position>', ['position', 'jobDescriptions']],
  ])('a position %s is marked on the nearest kept ancestor and never kept', (_name, inner, markedPath) => {
    const root = ok(wrap(inner));
    const marked: string[] = [];
    const walk = (current: XmlNode, path: string[]): void => {
      if (current.misplaced) marked.push(path.join('/'));
      for (const child of current.children) walk(child, [...path, child.name]);
    };
    walk(root, []);
    expect(marked).toEqual([markedPath.join('/')]);
    expect(root.children.every((child) => child.children.every((grandchild) => grandchild.name !== 'position'))).toBe(true);
  });

  // D8d-3: a known singleton that starts a second time is not kept (recorded in `repeated`), so a repeated leaf builds no tree.
  test('a known singleton that appears again is recorded on its parent and only the first is kept; a position and a jobDescription may repeat', () => {
    const root = ok(wrap('<position><office>a</office><office>b</office><office><x/></office><id>1</id><id>2</id><jobDescriptions><jobDescription><name>n</name><name>m</name></jobDescription><jobDescription/></jobDescriptions></position><position/>'));
    expect(root.children).toHaveLength(2);
    expect(root.repeated.size).toBe(0);
    const position = root.children[0];
    expect([...position.repeated].sort()).toEqual(['id', 'office']);
    expect(position.children.filter((child) => child.name === 'office').map((child) => child.text)).toEqual(['a']);
    expect(position.children.find((child) => child.name === 'id')?.text).toBe('1');
    const sections = position.children.find((child) => child.name === 'jobDescriptions');
    expect(sections?.children).toHaveLength(2);
    expect([...(sections?.children[0].repeated ?? [])]).toEqual(['name']);
  });

  test('the root of a well-formed document that is not workzag-jobs is reported as wrong_root (D8d-8: except an html root)', () => {
    expect(readXml(`${DECL}<feed><entry/></feed>`)).toEqual({ kind: 'wrong_root' });
    expect(readXml(`${DECL}<htmlish/>`)).toEqual({ kind: 'wrong_root' });
    expect(readXml(`${DECL}<xhtml><body/></xhtml>`)).toEqual({ kind: 'wrong_root' });
  });

  // D8d-8: an XHTML error page that happens to be well-formed is not the feed at all: malformed, not a schema change.
  test.each([
    ['html', '<html><body>hello</body></html>'],
    ['HTML in capitals', '<HTML><BODY>hello</BODY></HTML>'],
    ['Html in mixed case', '<Html lang="en"><head><title>Not found</title></head></Html>'],
    ['an XHTML page with a namespace and a declaration', `${DECL}<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Error</p></body></html>`],
    ['an empty html element', '<html/>'],
  ])('a well-formed document whose root is %s is malformed (body_malformed), never wrong_root', (_name, body) => {
    expect(readXml(body)).toEqual({ kind: 'malformed', message: 'the body is an HTML document (root element html), not the feed' });
  });

  test('an html root that is not well-formed is malformed with the well-formedness message first', () => {
    const read = readXml('<html><body></html>');
    expect(read.kind).toBe('malformed');
    if (read.kind === 'malformed') expect(read.message).toMatch(/^the body is not well-formed XML/);
  });

  test('a document without an XML declaration is fine, and an encoding declared as utf-8 in any case too', () => {
    expect(readXml('<workzag-jobs/>').kind).toBe('ok');
    expect(readXml('<?xml version="1.0" encoding="utf-8"?><workzag-jobs/>').kind).toBe('ok');
    expect(readXml("<?xml version='1.0' encoding='UTF-8' standalone='yes'?><workzag-jobs/>").kind).toBe('ok');
  });
});

describe('readXml: everything else is malformed, never partial data', () => {
  test.each([
    ['an empty body', ''],
    ['white space only', ' \n '],
    ['plain text', 'Not Found'],
    ['a truncated body', fixture('synthetic-truncated.xml')],
    ['an unclosed root', `${DECL}<workzag-jobs><position>`],
    ['a mismatched close tag', wrap('<position></positon>')],
    ['an undefined entity (&nbsp;) in plain text', wrap('<position><name>a &nbsp; b</name></position>')],
    ['an entity in an attribute', '<workzag-jobs a="&nbsp;"/>'],
    ['a bare ampersand', wrap('<position><name>Q & A</name></position>')],
    ['a bare less-than in text', wrap('<position><name>1 < 2</name></position>')],
    ['a control character', wrap('<position><name>a\u0001b</name></position>')],
    ['a numeric reference to a disallowed character', wrap('<position><name>&#0;</name></position>')],
    ['a numeric reference to a lone surrogate', wrap('<position><name>&#xD800;</name></position>')],
    ['text before the root', 'hello<workzag-jobs/>'],
    ['text after the root', '<workzag-jobs/>hello'],
    ['a second root', '<workzag-jobs/><workzag-jobs/>'],
    ['a duplicate attribute', '<workzag-jobs a="1" a="2"/>'],
    ['an unquoted attribute', '<workzag-jobs a=1/>'],
    ['a stray close tag', '</workzag-jobs>'],
    ['an HTML page (DOCTYPE)', fixture('synthetic-html-200.html')],
    ['a DOCTYPE', fixture('synthetic-doctype-plain.xml')],
    ['a DOCTYPE with internal entities (billion laughs)', fixture('synthetic-doctype-entities.xml')],
    ['a processing instruction other than the declaration', fixture('synthetic-processing-instruction.xml')],
    ['a declaration naming another encoding', fixture('synthetic-encoding-latin1.xml')],
    ['an unterminated CDATA block', wrap('<position><name><![CDATA[x</name></position>')],
    ['an unterminated comment', wrap('<!-- x')],
    ['a doubled declaration', `${DECL}${DECL}<workzag-jobs/>`],
  ])('%s', (_name, body) => {
    expect(readXml(body).kind).toBe('malformed');
  });

  test('the message names a position at most and never a value of the feed', () => {
    const read = readXml(wrap('<position><SECRET-NAME></position>'));
    expect(read.kind).toBe('malformed');
    if (read.kind !== 'malformed') return;
    expect(read.message).toMatch(/^the body is not well-formed XML( at line \d+, column \d+)?$/);
    expect(read.message).not.toContain('SECRET');
  });

  test('a DOCTYPE with entities is refused before anything expands, in a few milliseconds', () => {
    const start = performance.now();
    expect(readXml(fixture('synthetic-doctype-entities.xml'))).toEqual({ kind: 'malformed', message: 'the body has a DOCTYPE' });
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('D8d-7: XML version, byte order marks and control characters', () => {
  test.each([
    ['version 1.0 in double quotes', '<?xml version="1.0"?>', true],
    ['version 1.0 in single quotes, with an encoding', "<?xml version='1.0' encoding='UTF-8'?>", true],
    ['no declaration at all', '', true],
    ['version 1.1', '<?xml version="1.1"?>', false],
    ['version 1.1 with an encoding', '<?xml version="1.1" encoding="UTF-8"?>', false],
    ['version 1.2', '<?xml version="1.2"?>', false],
    ['version 2.0', '<?xml version="2.0"?>', false],
    ['version 1.10', '<?xml version="1.10"?>', false],
  ])('%s', (_name, declaration, accepted) => {
    expect(readXml(`${declaration}<workzag-jobs/>`).kind).toBe(accepted ? 'ok' : 'malformed');
  });

  test('a version other than 1.0 says so, and nothing else is read from the body', () => {
    expect(readXml('<?xml version="1.1"?><workzag-jobs><position><name>a&#1;b</name></position></workzag-jobs>')).toEqual({ kind: 'malformed', message: 'the XML declaration names a version other than 1.0' });
  });

  test('exactly one leading BOM is stripped by the decoder; a second U+FEFF is malformed, and so is a BOM handed to readXml as text', () => {
    const bom = [0xef, 0xbb, 0xbf];
    const body = new TextEncoder().encode(`${DECL}<workzag-jobs/>`);
    const one = decodeUtf8(new Uint8Array([...bom, ...body])) as string;
    const two = decodeUtf8(new Uint8Array([...bom, ...bom, ...body])) as string;
    expect(readXml(one).kind).toBe('ok');
    expect(readXml(two)).toEqual({ kind: 'malformed', message: 'the body starts with a second byte order mark' });
    expect(readXml(`\uFEFF${DECL}<workzag-jobs/>`).kind).toBe('malformed');
    // A U+FEFF anywhere else is ordinary text, as XML says (a zero width no-break space inside a title).
    expect(ok(wrap('<position><name>a\uFEFFb</name></position>')).children[0].children[0].text).toBe('a\uFEFFb');
  });

  test.each([
    ['U+0001 as a numeric reference', '<position><name>a&#1;b</name></position>'],
    ['U+0001 as a hex reference', '<position><name>a&#x1;b</name></position>'],
    ['U+0008 in text', '<position><name>a\u0008b</name></position>'],
    ['U+001F in text', '<position><name>a\u001fb</name></position>'],
    ['U+FFFE in text', '<position><name>a\uFFFEb</name></position>'],
    ['U+FFFF as a reference', '<position><name>a&#xFFFF;b</name></position>'],
    ['U+0001 in CDATA', '<position><name><![CDATA[a\u0001b]]></name></position>'],
    ['U+0001 in an ignored element', '<position><ignored>a\u0001b</ignored></position>'],
    ['U+0001 in an attribute value', '<position x="a\u0001b"/>'],
    ['U+0001 as a reference in an attribute value', '<position x="a&#1;b"/>'],
  ])('%s is malformed (version 1.0 declared)', (_name, inner) => {
    expect(readXml(wrap(inner)).kind).toBe('malformed');
  });

  test.each([
    ['tab, line feed and carriage return are allowed', '<position><name>a\tb\nc\r\nd</name></position>', 'ok'],
    ['U+007F and U+0080 are allowed (not C0)', '<position><name>a\u007f\u0080b</name></position>', 'ok'],
    ['an astral character is allowed', '<position><name>a\u{1F600}b</name></position>', 'ok'],
  ])('%s', (_name, inner, kind) => {
    expect(readXml(wrap(inner)).kind).toBe(kind);
  });

  // The guard itself, as a table (with version 1.0 enforced `saxes` already refuses these, so this proves the end-state rule).
  test.each([
    ['empty', '', false],
    ['plain text', 'Product Designer (m/w/d)', false],
    ['tab, LF, CR', 'a\tb\nc\rd', false],
    ['NUL', 'a\u0000b', true],
    ['U+0001', '\u0001', true],
    ['U+0008', 'x\u0008', true],
    ['U+000B (vertical tab)', 'x\u000b', true],
    ['U+000C (form feed)', 'x\u000c', true],
    ['U+000E', 'x\u000e', true],
    ['U+001F', 'x\u001f', true],
    ['U+0020 (space)', ' ', false],
    ['U+007F', '\u007f', false],
    ['U+FFFD (the replacement character is not forbidden here)', '\uFFFD', false],
    ['U+FFFE', 'x\uFFFE', true],
    ['U+FFFF', 'x\uFFFF', true],
  ])('hasForbiddenCharacter: %s', (_name, value, expected) => {
    expect(hasForbiddenCharacter(value)).toBe(expected);
  });
});

describe('decodeUtf8: strict', () => {
  test.each([
    ['plain ASCII', new Uint8Array([0x61, 0x62]), 'ab'],
    ['a two-byte letter', new Uint8Array([0xc3, 0xa4]), 'ä'],
    ['a BOM is dropped', new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), 'a'],
    ['an empty body', new Uint8Array([]), ''],
  ])('%s', (_name, bytes, expected) => {
    expect(decodeUtf8(bytes)).toBe(expected);
  });

  test.each([
    ['a lone continuation byte', new Uint8Array([0x61, 0x80, 0x62])],
    ['an invalid start byte (0xff)', new Uint8Array([0xff, 0xfe])],
    ['a truncated multi-byte sequence', new Uint8Array([0x61, 0xc3])],
    ['an overlong encoding', new Uint8Array([0xc0, 0xaf])],
    ['an encoded surrogate half (CESU-8)', new Uint8Array([0xed, 0xa0, 0x80])],
    ['Latin-1 text with a high byte', new Uint8Array([0x4b, 0xf6, 0x6c, 0x6e])],
  ])('%s is null', (_name, bytes) => {
    expect(decodeUtf8(bytes)).toBeNull();
  });
});

describe('the guards (decision 1): each a named constant with its own test', () => {
  test('the constants are the ones of the brief', () => {
    expect(MAX_NESTING_DEPTH).toBe(12);
    expect(MAX_POSITIONS).toBe(100_000);
    expect(MAX_NODE_TEXT_CHARS).toBe(2 * 1024 * 1024);
  });

  /** An unknown chain of `depth` nested elements INSIDE the root (so the whole document is `depth + 1` deep). */
  const nested = (depth: number): string => wrap(`${'<x>'.repeat(depth)}${'</x>'.repeat(depth)}`);

  test('nesting: the root and 11 more levels (12 deep) pass, 13 deep is malformed', () => {
    expect(readXml(nested(MAX_NESTING_DEPTH - 1)).kind).toBe('ok');
    expect(readXml(nested(MAX_NESTING_DEPTH))).toEqual({ kind: 'malformed', message: `the body is nested deeper than ${MAX_NESTING_DEPTH} levels` });
  });

  test('nesting: a body nested a million levels deep stops at the guard, quickly (never a stack overflow)', () => {
    const depth = 1_000_000;
    const body = `${'<x>'.repeat(depth)}${'</x>'.repeat(depth)}`;
    const start = performance.now();
    expect(readXml(body).kind).toBe('malformed');
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  test('positions: exactly MAX_POSITIONS pass, one more is malformed', () => {
    const body = (count: number): string => wrap('<position/>'.repeat(count));
    const start = performance.now();
    const root = ok(body(MAX_POSITIONS));
    expect(root.children).toHaveLength(MAX_POSITIONS);
    expect(readXml(body(MAX_POSITIONS + 1))).toEqual({ kind: 'malformed', message: `the body has more than ${MAX_POSITIONS} positions` });
    expect(performance.now() - start).toBeLessThan(4_000);
  });

  test('text: a text node of exactly MAX_NODE_TEXT_CHARS passes, one character more is malformed', () => {
    const body = (length: number): string => wrap(`<position><name>${'a'.repeat(length)}</name></position>`);
    expect(ok(body(MAX_NODE_TEXT_CHARS)).children[0].children[0].text).toHaveLength(MAX_NODE_TEXT_CHARS);
    expect(readXml(body(MAX_NODE_TEXT_CHARS + 1))).toEqual({ kind: 'malformed', message: `a text node is longer than ${MAX_NODE_TEXT_CHARS} characters` });
  });

  test('text: white space between the elements of a container never adds up to the guard (3 x 1.5 million blanks inside the root)', () => {
    const blanks = ' '.repeat(1_500_000);
    const root = ok(wrap(`${blanks}<!-- a --><position/>${blanks}<!-- b --><position/>${blanks}`));
    expect(root.children).toHaveLength(2);
    expect(root.text).toBe('');
  });

  test('text (D8d-3): text and CDATA events of ONE ignored element are summed too; sibling ignored elements are counted apart', () => {
    const piece = 'a'.repeat(1_500_000);
    expect(readXml(wrap(`<position><ignored>${piece}<![CDATA[${piece}]]></ignored></position>`))).toEqual({ kind: 'malformed', message: `a text node is longer than ${MAX_NODE_TEXT_CHARS} characters` });
    expect(readXml(wrap(`<position><ignored>${piece}<!-- c -->${piece}</ignored></position>`)).kind).toBe('malformed');
    const rest = MAX_NODE_TEXT_CHARS - piece.length;
    // 1.5M, 1.5M, then 1.5M + the rest of the limit around an element (their text counts together): exactly the limit passes, one more does not.
    expect(readXml(wrap(`<position><a>${piece}</a><b>${piece}</b><a>${piece}<c/>${'a'.repeat(rest)}</a></position>`)).kind).toBe('ok');
    expect(readXml(wrap(`<position><a>${piece}<c/>${'a'.repeat(rest + 1)}</a></position>`)).kind).toBe('malformed');
  });

  test('text: the guard counts CDATA and text of one node together, and also applies inside an ignored element', () => {
    const half = 'a'.repeat(MAX_NODE_TEXT_CHARS / 2 + 1);
    expect(readXml(wrap(`<position><name>${half}<![CDATA[${half}]]></name></position>`)).kind).toBe('malformed');
    expect(readXml(wrap(`<position><ignored>${'a'.repeat(MAX_NODE_TEXT_CHARS + 1)}</ignored></position>`)).kind).toBe('malformed');
  });
});

describe('D8d-3: what the tree retains of a malformed shape is bounded by the guards', () => {
  /** A real collection: the flag is set at run time and the function is read from a fresh context (the supported way to get `gc`). */
  function collector(): () => void {
    v8.setFlagsFromString('--expose-gc');
    return vm.runInNewContext('gc') as () => void;
  }

  test('200,000 repeated known leaves fail fast, retain one of them, and hold under 8 MiB more than the baseline', () => {
    const gc = collector();
    const body = wrap(`<position><id>1</id>${'<office>x</office>'.repeat(200_000)}</position>`);
    gc();
    const baseline = process.memoryUsage().heapUsed;
    const start = performance.now();
    const read = readXml(body);
    const elapsed = performance.now() - start;
    gc();
    const retained = process.memoryUsage().heapUsed - baseline;
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    const position = read.root.children[0];
    expect(position.children.filter((child) => child.name === 'office')).toHaveLength(1);
    expect([...position.repeated]).toEqual(['office']);
    expect(elapsed).toBeLessThan(1_000);
    expect(retained).toBeLessThan(8 * 1024 * 1024);
  });

  test('200,000 repeated known leaves with an element inside each retain one too (the second start tag is already ignored)', () => {
    const read = readXml(wrap(`<position>${'<office><b>x</b></office>'.repeat(200_000)}</position>`));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.root.children[0].children).toHaveLength(1);
    expect(read.root.children[0].children[0].stray).toBe(true);
    expect(read.root.children[0].repeated.has('office')).toBe(true);
  });

  test('positions: wherever a position start tag is, it counts toward the guard (inside a wrapper, inside a position, inside a leaf)', () => {
    const message = { kind: 'malformed', message: `the body has more than ${MAX_POSITIONS} positions` };
    const many = '<position/>'.repeat(MAX_POSITIONS + 1);
    expect(readXml(wrap(`<holder>${many}</holder>`))).toEqual(message);
    expect(readXml(wrap(`<position><holder>${many}</holder></position>`))).toEqual(message);
    expect(readXml(wrap(`<position><office>${many}</office></position>`))).toEqual(message);
    expect(readXml(wrap(`<position>${'<position/>'.repeat(MAX_POSITIONS)}</position>`))).toEqual(message); // the outer one counts too
  });
});

describe('adversarial bodies finish in under 2 seconds and within the guards', () => {
  const BOUND_MS = 2_000;
  function timed(body: string): { kind: string; ms: number } {
    const start = performance.now();
    const read = readXml(body);
    return { kind: read.kind, ms: performance.now() - start };
  }

  test('a 5 MB text node is malformed (past the 2 MiB guard)', () => {
    const { kind, ms } = timed(wrap(`<position><name>${'x'.repeat(5_000_000)}</name></position>`));
    expect(kind).toBe('malformed');
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('a 5 MB text node split into 2 MB pieces by comments is still read in under 2 seconds', () => {
    const piece = 'x'.repeat(1_500_000);
    const { kind, ms } = timed(wrap(`<position><name>${piece}<!-- a -->${piece}</name></position>`));
    expect(kind).toBe('malformed'); // 3,000,000 characters of one node: past the guard
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('a million tiny unknown elements pass the guards (nothing is kept) in under 2 seconds', () => {
    const { kind, ms } = timed(wrap('<x/>'.repeat(1_000_000)));
    expect(kind).toBe('ok');
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('a million tiny elements inside one position are ignored too', () => {
    const { kind, ms } = timed(wrap(`<position>${'<x/>'.repeat(1_000_000)}</position>`));
    expect(kind).toBe('ok');
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('a million tiny positions stop at the position guard, in under 2 seconds', () => {
    const { kind, ms } = timed(wrap('<position/>'.repeat(1_000_000)));
    expect(kind).toBe('malformed');
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('10,000 attributes on one element', () => {
    const attributes = Array.from({ length: 10_000 }, (_, i) => `a${i}="v"`).join(' ');
    const { kind, ms } = timed(wrap(`<position ${attributes}><id>1</id></position>`));
    expect(kind).toBe('ok');
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('10,000 attributes with one duplicate at the end is malformed', () => {
    const attributes = [...Array.from({ length: 10_000 }, (_, i) => `a${i}="v"`), 'a0="w"'].join(' ');
    const { kind, ms } = timed(wrap(`<position ${attributes}/>`));
    expect(kind).toBe('malformed');
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('a long run of valid numeric references (one million) is text, in under 2 seconds', () => {
    const { kind, ms } = timed(wrap(`<position><name>${'&#65;'.repeat(1_000_000)}</name></position>`));
    expect(kind).toBe('ok'); // 1,000,000 characters of one node: inside the 2 MiB guard
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test.each([
    ['a run of "&#" with no digits', '&#'.repeat(500_000)],
    ['a run of "&#x" with no digits', '&#x'.repeat(500_000)],
    ['a run of "&" with no name', '&'.repeat(500_000)],
    ['a numeric reference with a million digits and no semicolon', `&#${'1'.repeat(1_000_000)}`],
    ['a numeric reference with a million digits that overflows', `&#${'9'.repeat(1_000_000)};`],
  ])('%s is malformed, in under 2 seconds', (_name, text) => {
    const { kind, ms } = timed(wrap(`<position><name>${text}</name></position>`));
    expect(kind).toBe('malformed');
    expect(ms).toBeLessThan(BOUND_MS);
  });

  test('a million "<" characters and a million "<a " fragments are malformed, in under 2 seconds', () => {
    for (const hostile of ['<'.repeat(1_000_000), '<a '.repeat(300_000), '<![CDATA['.repeat(100_000), '<!--'.repeat(250_000)]) {
      const { kind, ms } = timed(wrap(hostile));
      expect(kind).toBe('malformed');
      expect(ms).toBeLessThan(BOUND_MS);
    }
  });

  test('an element name of a million characters is ok or malformed, never slow', () => {
    const name = 'n'.repeat(1_000_000);
    const { ms } = timed(wrap(`<position><${name}/></position>`));
    expect(ms).toBeLessThan(BOUND_MS);
  });
});
