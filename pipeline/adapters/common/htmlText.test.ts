// Row D7b: decodeEntities and htmlToText. Tables of cases in data; the hostile inputs prove the
// scan is linear (a quadratic one needs minutes on 1 MB, the limit here is one second).
import { describe, expect, test } from 'vitest';
import { decodeEntities, htmlToText } from './htmlText.ts';

const DECODE: ReadonlyArray<readonly [string, string, string]> = [
  ['the five named references', '&lt;a&gt; &amp; &quot;b&quot; &apos;c&apos;', '<a> & "b" \'c\''],
  ['&nbsp; is a no-break space', 'a&nbsp;b', 'a b'],
  ['decimal', '&#39; &#8212; &#128512;', "' — \u{1F600}"],
  ['hex, either case of x', '&#x27; &#X2014;', "' —"],
  ['one pass: &amp;lt; stays &lt;', '&amp;lt;b&amp;gt;', '&lt;b&gt;'],
  ['an unknown name stays as written', '&copy; &hellip; &AMP;', '&copy; &hellip; &AMP;'],
  ['a reference without its semicolon stays', '&amp &lt', '&amp &lt'],
  ['NUL stays as written', '&#0; &#x0;', '&#0; &#x0;'],
  ['a surrogate half stays as written', '&#xD800; &#55357;', '&#xD800; &#55357;'],
  ['above U+10FFFF stays as written', '&#1114112; &#x110000;', '&#1114112; &#x110000;'],
  ['a huge number stays as written', '&#99999999999;', '&#99999999999;'],
  ['a lone ampersand and an empty reference', 'R&D &; &#; &#x;', 'R&D &; &#; &#x;'],
  ['no ampersand is returned as is', 'plain text', 'plain text'],
  ['decimal with leading zeros (D7b-3)', '&#000000065; &#0065; &#00000000000000000000000039;', "A A '"],
  ['hex with leading zeros', '&#x000000041; &#X0000000000000000000000027;', "A '"],
  ['zeros only is NUL and stays as written', '&#000000000; &#x0000000;', '&#000000000; &#x0000000;'],
  ['leading zeros do not rescue a number above U+10FFFF', '&#0001114112; &#x00110000;', '&#0001114112; &#x00110000;'],
  ['the largest code point decodes, with or without zeros', '&#1114111; &#x10FFFF; &#x0010FFFF;', '\u{10FFFF} \u{10FFFF} \u{10FFFF}'],
  ['a long run of digits without its semicolon stays', '&#' + '1'.repeat(50) + ' x', '&#' + '1'.repeat(50) + ' x'],
  ['Object.prototype names are not entities', '&constructor; &toString; &__proto__;', '&constructor; &toString; &__proto__;'],
];

describe('decodeEntities', () => {
  test.each(DECODE)('%s', (_name, input, expected) => {
    expect(decodeEntities(input)).toBe(expected);
  });
});

const TEXT: ReadonlyArray<readonly [string, string, string]> = [
  ['tags are removed', '<p>Hello <b>big</b> world</p>', 'Hello big world'],
  ['br is a line break, two are a blank line', 'a<br>b<br/><br />c', 'a\nb\n\nc'],
  ['block closes are line breaks and never stack', '<div><p>one</p></div><p>two</p>', 'one\ntwo'],
  ['headings and table rows end a line (table cells do not: a limit, reported)', '<h2>Title</h2><table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>', 'Title\nab\nc'],
  ['an opening li starts a line with "- "', '<ul><li>one</li><li>two</li></ul>', '- one\n- two'],
  ['a li right after text starts its own line', 'intro<ul><li>one</li></ul>', 'intro\n- one'],
  ['nested lists', '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>', '- a\n- b\n- c'],
  ['script and style blocks are dropped with their content', 'a<style>p>b{x:1}</style>b<SCRIPT type="x">if (a<b) {}</SCRIPT>c', 'abc'],
  ['an unterminated script drops the rest', 'a<script>never closed', 'a'],
  ['a comment is dropped', 'a<!-- hidden <b> -->b', 'ab'],
  ['an unterminated comment is plain text', 'a<!-- never closed', 'a<!-- never closed'],
  ['a doctype and an xml declaration are dropped', '<!doctype html><?xml version="1"?>x', 'x'],
  ['attributes are dropped, whatever they hold', '<a href="https://x.example/?a=1&b=2" title="t">link</a>', 'link'],
  ['a less-than that opens no tag is text', 'a < b and 3<4 and x<$5', 'a < b and 3<4 and x<$5'],
  ['a tag that never closes leaves the rest as text', 'a <b never closed', 'a <b never closed'],
  ['a > inside a double-quoted attribute value is not the end of the tag (D7b-3)', '<a title="x > y">link</a>', 'link'],
  ['a > inside a single-quoted attribute value', "<a title='x > y'>link</a>", 'link'],
  ['a quoted value with a space around the =', '<a title = "x > y" href=\'>\'>link</a>', 'link'],
  ['a > inside the value of an end tag', '<p>a</p title="x > y">b', 'a\nb'],
  ['a < inside a quoted value is not a tag', '<img alt="a<b>c">x', 'x'],
  ['an unquoted value ends at white space or >', '<a href=x>link</a><a href=y z>two</a>', 'linktwo'],
  ['a quote in the middle of an unquoted value is not a quote', "<a title=don't>link</a>", 'link'],
  ['attributes with no value, and a slash', '<input disabled/ checked>x', 'x'],
  ['a quote that never ends: the tag never closes and the rest is text', '<a title="x>link</a>', '<a title="x>link</a>'],
  ['text before an unterminated quote is kept', 'a <b title=\'x> b', 'a <b title=\'x> b'],
  ['script text is dropped, a > in a quoted attribute of the script tag included', '<script data-x="a > b">alert(1)</script>after', 'after'],
  ['</script-extra> does not end a script', '<script>var a = 1; </script-extra> still script</script>after', 'after'],
  ['</scripts> does not end a script, the rest is dropped', 'a<script>x</scripts>y', 'a'],
  ['</script followed by white space, / or > ends it', '<script>x</script >1<script>x</script/>2<script>x</script\n>3<script>x</SCRIPT>4', '1234'],
  ['</script at the very end of the input is not a closer', 'a<script>x</script', 'a'],
  ['<script-custom> is an ordinary unknown tag: its text is visible (D7b-3)', '<script-custom>visible</script-custom>', 'visible'],
  ['<scripts> and <script2> are ordinary tags too', '<scripts>one</scripts><script2>two</script2>', 'onetwo'],
  ['<style-x> is not a style, </style-x> does not end one', '<style-x>seen</style-x><style>a{}</style-x>b{}</style>after', 'seenafter'],
  ['</style> followed by white space ends a style', '<style>a{}</style \n>x', 'x'],
  ['script and style names in any case', '<ScRiPt>x</sCrIpT>a<STYLE>y</STYLE>b', 'ab'],
  ['an unknown long tag name is an ordinary tag', '<' + 'a'.repeat(40) + '>x</' + 'a'.repeat(40) + '>', 'x'],
  ['br with a slash and attributes, and a block close with attributes', 'a<br class="x"/>b<p>c</p >d', 'a\nbc\nd'],
  ['<li-x> is not a list item and <br-x> is not a break', '<li-x>a</li-x><br-x>b', 'ab'],
  ['entities decode AFTER the tags go: an escaped tag is text, not a tag', '&lt;b&gt;bold&lt;/b&gt; &amp;lt;i&amp;gt;', '<b>bold</b> &lt;i&gt;'],
  ['spaces, tabs, no-break spaces and CRLF are normalised', 'a \t  b&nbsp;&nbsp;c\r\nd', 'a b c\nd'],
  ['spaces around a line break go', 'a   <br>   b', 'a\nb'],
  ['no run of more than one blank line', 'a<br><br><br><br>b', 'a\n\nb'],
  ['trimmed', '  <p>  x  </p>  ', 'x'],
  ['empty and markup-only inputs', '<div><p></p></div>', ''],
  ['an empty string', '', ''],
];

describe('htmlToText', () => {
  test.each(TEXT)('%s', (_name, input, expected) => {
    expect(htmlToText(input)).toBe(expected);
  });

  test('the Greenhouse flow is decode, strip, decode: Tom &amp;amp; Jerry ends as Tom & Jerry', () => {
    expect(htmlToText(decodeEntities('&lt;p&gt;Tom &amp;amp; Jerry&lt;/p&gt;'))).toBe('Tom & Jerry');
  });

  test('a feed that wrote the literal text <b> (escaped twice) ends as the text, not as a tag', () => {
    expect(htmlToText(decodeEntities('&lt;p&gt;Use &amp;lt;b&amp;gt;&lt;/p&gt;'))).toBe('Use <b>');
  });

  test('a real description is a few clean paragraphs', () => {
    const text = htmlToText(decodeEntities('&lt;div class=&quot;content-intro&quot;&gt;&lt;p&gt;Figma’s platform helps teams—whether you&#39;re brainstorming&lt;/p&gt;&lt;/div&gt;&lt;p&gt;'));
    expect(text).toBe('Figma’s platform helps teams—whether you\'re brainstorming');
  });
});

const HOSTILE: ReadonlyArray<readonly [string, string]> = [
  ['1 MB of <', '<'.repeat(1_000_000)],
  ['1 MB of "<a " (a tag that never closes)', '<a '.repeat(333_334)],
  ['1 MB of &', '&'.repeat(1_000_000)],
  ['1 MB of "&#" (numeric references that never end)', '&#1'.repeat(333_334)],
  ['1 MB of "<a >" (a million tags)', '<a >'.repeat(250_000)],
  ['1 MB of "<script>" (a million raw-text blocks that never close)', '<script>'.repeat(125_000)],
  ['1 MB of "<!--" (comments that never close)', '<!--'.repeat(250_000)],
  ['an unterminated attribute quote: <a title=" (D7b-3)', '<a title="'],
  ['1 MB of "<a title=\"" (a quote that never ends, then more of the same)', '<a title="'.repeat(100_000)],
  ['<a title=" and then 1 MB of text and no quote', '<a title="' + 'x'.repeat(1_000_000)],
  ['1 MB of "<a title=\"x\">" (a million quoted values that close)', '<a title="x">'.repeat(77_000)],
  ['1 MB of "', '"'.repeat(1_000_000)],
  ['1 MB of \'', "'".repeat(1_000_000)],
  ['<a followed by 1 MB of quotes', '<a ' + '"'.repeat(1_000_000)],
  ['1 MB of "<a b=" (an = then a quote, no end)', '<a b="'.repeat(166_667)],
  ['1 MB of "<a =" and "<a ="" ', '<a ="'.repeat(200_000)],
  ['1 MB of "<script" (a raw-text tag that never closes)', '<script'.repeat(142_858)],
  ['1 MB of "<script " (attributes that never end)', '<script '.repeat(125_000)],
  ['1 MB of "<script x=\"" (a script tag whose quote never ends)', '<script x="'.repeat(90_910)],
  ['1 MB of "</script" (closers with nothing to close)', '</script'.repeat(125_000)],
  ['<script> then 1 MB of "</scripty>" (closers that are not closers)', '<script>' + '</scripty>'.repeat(100_000)],
  ['<script> then 1 MB of "</script-x " ', '<script>' + '</script-x '.repeat(90_910)],
  ['1 MB of "<script></script >" (a million closed scripts)', '<script></script >'.repeat(55_556)],
  ['1 MB of "<style></style/>"', '<style></style/>'.repeat(62_500)],
  ['1 MB of "<script-custom>"', '<script-custom>'.repeat(66_667)],
  ['1 MB of "<script>" then one closer far away', '<script>'.repeat(125_000) + '</script>'],
  ['1 MB of "&#0" (numeric references that are all zeros)', '&#0'.repeat(333_334)],
  ['one "&#" and 1 MB of zeros', '&#' + '0'.repeat(1_000_000)],
  ['one "&#x" and 1 MB of zeros then a semicolon', '&#x' + '0'.repeat(1_000_000) + ';'],
  ['one "&#" and 1 MB of nines', '&#' + '9'.repeat(1_000_000) + ';'],
  ['1 MB of spaces', ' '.repeat(1_000_000)],
  ['1 MB of line breaks', '\n'.repeat(1_000_000)],
];

describe('htmlToText is linear', () => {
  test.each(HOSTILE)('%s finishes under a second', (_name, input) => {
    const started = performance.now();
    const output = htmlToText(input);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(output.length).toBeLessThanOrEqual(input.length);
  });
});
