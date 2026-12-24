// Row D26d: the JSON content-type rule (token compared exactly, charset only utf-8, a list is never accepted).
import { describe, expect, test } from 'vitest';
import { isHtmlContentType, isJsonContentType, JSON_MEDIA_TYPES, mediaTypeOf } from './contentType.ts';

describe('isJsonContentType', () => {
  test.each([
    ['application/json', true],
    ['application/json; charset=utf-8', true],
    ['application/json;charset=UTF-8', true],
    ['Application/JSON', true],
    ['  application/json  ', true],
    ['application/json; charset="utf-8"', true],
    ['application/json; charset=utf-8; profile=x', true],
    ['application/json; profile=x', true],
    // not JSON by token
    ['application/jsonp', false],
    ['application/json5', false],
    ['application/ld+json', false],
    ['application/problem+json', false],
    ['text/json', false],
    ['text/plain', false],
    ['text/html', false],
    ['text/html; profile=application/json', false],
    ['application/xml', false],
    ['', false],
    ['json', false],
    ['application/', false],
    // lists are never one type
    ['application/json, text/html', false],
    ['text/html, application/json', false],
    ['application/json; charset=utf-8, text/html', false],
    // charset rules
    ['application/json; charset=iso-8859-1', false],
    ['application/json; charset=utf-16', false],
    ['application/json; charset=', false],
    ['application/json; charset', false],
    ['application/json; charset=utf-8; charset=utf-8', false],
    ['application/json; charset=utf-8; charset=latin1', false],
    ['application/json; charset="utf-8', false],
  ])('%j is JSON: %s', (value, expected) => {
    expect(isJsonContentType(value)).toBe(expected);
  });

  test('a missing header is not JSON', () => {
    expect(isJsonContentType(null)).toBe(false);
  });

  test('the accepted types are a one-line table', () => {
    expect([...JSON_MEDIA_TYPES]).toEqual(['application/json']);
  });
});

describe('mediaTypeOf and isHtmlContentType', () => {
  test.each([
    ['application/json; charset=utf-8', 'application/json'],
    ['TEXT/HTML', 'text/html'],
    [' text/plain ;x=y', 'text/plain'],
    ['a/b, c/d', ''],
    ['', ''],
  ])('the media type of %j is %j', (value, expected) => {
    expect(mediaTypeOf(value)).toBe(expected);
  });

  test.each([
    ['text/html', true],
    ['text/html; charset=UTF-8', true],
    ['application/xhtml+xml', true],
    ['application/json', false],
    ['text/plain', false],
    ['text/html, application/json', false],
    [null, false],
  ])('%j is HTML: %s', (value, expected) => {
    expect(isHtmlContentType(value)).toBe(expected);
  });
});
