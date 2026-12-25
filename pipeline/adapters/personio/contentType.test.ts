// Row D8d: the content type rules (decision 3): the feed is text/xml or application/xml, case-insensitive, with at most a
// UTF-8 charset; lists, XHTML, HTML and every other type are not it.
import { describe, expect, test } from 'vitest';
import { isContentTypeOf, isXmlContentType, mediaTypeOf, XML_MEDIA_TYPES } from './contentType.ts';

describe('isXmlContentType', () => {
  test.each([
    ['text/xml (the capture: no charset)', 'text/xml', true],
    ['application/xml', 'application/xml', true],
    ['text/xml; charset=utf-8 (the brief)', 'text/xml; charset=utf-8', true],
    ['the type in capitals', 'TEXT/XML; CHARSET=UTF-8', true],
    ['a quoted charset', 'text/xml; charset="UTF-8"', true],
    ['spaces around the type and the parameter', '  application/xml ; charset = utf-8 ', true],
    ['another parameter and no charset', 'application/xml; version=1', true],
    ['a charset of another encoding', 'text/xml; charset=iso-8859-1', false],
    ['a charset utf-16', 'application/xml; charset=utf-16', false],
    // D8d-8: a charset parameter, when present, has a value and that value is utf-8, once.
    ['a charset with no value', 'text/xml; charset=', false],
    ['a charset with an empty quoted value', 'text/xml; charset=""', false],
    ['a charset with only spaces as its value', 'text/xml; charset=   ', false],
    ['a bare charset parameter with no equals sign', 'text/xml; charset', false],
    ['a duplicate charset, both utf-8', 'text/xml; charset=utf-8; charset=utf-8', false],
    ['a quoted parameter whose text looks like another charset', 'text/xml; profile="a;charset=iso-8859-1"', true],
    ['a quoted parameter whose text looks like charset text beside a real utf-8', 'text/xml; profile="a;charset=utf-8;b"; charset=utf-8', true],
    ['a quoted parameter with an escaped quote', 'text/xml; profile="a\\";charset=iso-8859-1"; charset=utf-8', true],
    ['a duplicate charset after a quoted parameter', 'text/xml; charset="utf-8"; profile="x"; charset=latin1', false],
    ['a second, different charset after utf-8', 'text/xml; charset=utf-8; charset=iso-8859-1', false],
    ['a second charset utf-8 after a different first one', 'text/xml; charset=iso-8859-1; charset=utf-8', false],
    ['a duplicate charset in another case', 'text/xml; charset=utf-8; CHARSET="UTF-8"', false],
    ['a charset with an unbalanced quote', 'text/xml; charset="utf-8', false],
    ['an unterminated quote in another parameter', 'text/xml; profile="a;charset=utf-8', false],
    ['a charset utf8 (no hyphen) is not utf-8', 'text/xml; charset=utf8', false],
    ['an empty charset beside a utf-8 one', 'text/xml; charset=; charset=utf-8', false],
    ['another parameter between, one utf-8 charset', 'text/xml; version=1; charset=UTF-8; q=1', true],
    ['a quoted utf-8 with spaces around the parameter', 'text/xml ; charset = "utf-8" ', true],
    ['a parameter whose name only ends like charset', 'text/xml; xcharset=latin1', true],
    ['application/xhtml+xml is not accepted', 'application/xhtml+xml', false],
    ['text/html is not accepted', 'text/html; charset=utf-8', false],
    ['application/json', 'application/json', false],
    ['text/plain', 'text/plain', false],
    ['a +xml vendor type', 'application/atom+xml', false],
    ['image/svg+xml', 'image/svg+xml', false],
    ['a type that only starts like it (text/xml-external-parsed-entity)', 'text/xml-external-parsed-entity', false],
    ['a type that only ends like it (x-text/xml)', 'x-text/xml', false],
    ['a list of types (D8c-13), the first being xml', 'text/xml, text/html', false],
    ['a list of types, the last being xml', 'text/html, application/xml', false],
    ['xml named in a parameter only', 'text/html; profile=text/xml', false],
    ['an empty value', '', false],
    ['no header', null, false],
  ])('%s', (_name, value, expected) => {
    expect(isXmlContentType(value)).toBe(expected);
  });

  test('the accepted types are a one-line table', () => {
    expect(XML_MEDIA_TYPES).toEqual(['text/xml', 'application/xml']);
  });
});

describe('mediaTypeOf', () => {
  test.each([
    ['text/html; charset=utf-8', 'text/html'],
    ['TEXT/HTML', 'text/html'],
    [' text/html ;x=y', 'text/html'],
    ['text/html, application/json', ''],
    ['', ''],
  ])('%s', (value, expected) => {
    expect(mediaTypeOf(value)).toBe(expected);
  });
});

// D26b: the same tokenizer for ANY list of accepted media types (Teamtailor adds application/rss+xml); exported so it is reused, never copied.
describe('isContentTypeOf', () => {
  const RSS = ['application/rss+xml', 'application/xml', 'text/xml'];
  test.each([
    ['the capture of the Teamtailor feed', 'application/rss+xml; charset=utf-8', true],
    ['no charset', 'application/rss+xml', true],
    ['upper case', 'APPLICATION/RSS+XML', true],
    ['application/xml', 'application/xml', true],
    ['text/xml with a quoted utf-8', 'text/xml; charset="utf-8"', true],
    ['another charset', 'application/rss+xml; charset=iso-8859-1', false],
    ['a duplicate charset', 'application/rss+xml; charset=utf-8; charset=utf-8', false],
    ['a list', 'application/rss+xml, text/html', false],
    ['atom', 'application/atom+xml', false],
    ['html', 'text/html', false],
    ['a type that only contains the token', 'application/x-application/rss+xml', false],
    ['an empty value', '', false],
  ])('%s', (_name, value, expected) => {
    expect(isContentTypeOf(value, RSS)).toBe(expected);
  });

  test('null is not a type; the Personio list is unchanged and does not accept the RSS type', () => {
    expect(isContentTypeOf(null, RSS)).toBe(false);
    expect(isXmlContentType('application/rss+xml')).toBe(false);
    expect(isContentTypeOf('text/xml', XML_MEDIA_TYPES)).toBe(isXmlContentType('text/xml'));
  });
});
