// Row D8a: isDefinitiveNotFound. Only a 404 with the API's own JSON body counts toward `gone`.
// The adapter-level provenance cases (the final URL, the 2,000-character cap) are in lever.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';

const real = readFileSync(new URL('./fixtures/real-board-404.json', import.meta.url), 'utf8');
const generic = readFileSync(new URL('./fixtures/synthetic-generic-404.html', import.meta.url), 'utf8');

const JSON_TYPE = 'application/json';
const CASES: ReadonlyArray<readonly [string, NotFoundProbe, boolean]> = [
  ['the real 404 (compact, as the brief records it)', { status: 404, contentType: JSON_TYPE, bodyText: real }, true],
  ['the capture file\'s spaced form of the same JSON', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok": false, "error": "Document not found"}' }, true],
  ['the real 404 with a charset on the content type (as captured)', { status: 404, contentType: 'application/json; charset=utf-8', bodyText: real }, true],
  ['the same body, content type in capitals', { status: 404, contentType: 'Application/JSON', bodyText: real }, true],
  ['the keys in the other order', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"Document not found","ok":false}' }, true],
  ['a 410 with the same body is not definitive', { status: 410, contentType: JSON_TYPE, bodyText: real }, false],
  ['a 200 with the same body', { status: 200, contentType: JSON_TYPE, bodyText: real }, false],
  ['a 500 with the same body', { status: 500, contentType: JSON_TYPE, bodyText: real }, false],
  ['a proxy 404 with an HTML body', { status: 404, contentType: 'text/html', bodyText: generic }, false],
  ['an HTML body served as JSON', { status: 404, contentType: JSON_TYPE, bodyText: generic }, false],
  ['a 404 with an empty body', { status: 404, contentType: JSON_TYPE, bodyText: '' }, false],
  ['a 404 whose body was not handed over (not complete, or not the URL we asked)', { status: 404, contentType: JSON_TYPE, bodyText: null }, false],
  ['a 404 with no content type', { status: 404, contentType: null, bodyText: real }, false],
  ['a 404 with a text content type and the right body', { status: 404, contentType: 'text/plain', bodyText: real }, false],
  ['other JSON', { status: 404, contentType: JSON_TYPE, bodyText: '{"message":"Not Found"}' }, false],
  ['Greenhouse\'s 404 body (another vendor\'s shape)', { status: 404, contentType: JSON_TYPE, bodyText: '{"status":404,"error":"Job not found"}' }, false],
  ['ok true with the same error', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":true,"error":"Document not found"}' }, false],
  ['ok as a string', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":"false","error":"Document not found"}' }, false],
  ['another error text', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Not found"}' }, false],
  ['the right body with a third key (the shape is exactly two keys)', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document not found","hint":"x"}' }, false],
  ['only one of the two keys', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"Document not found"}' }, false],
  ['an array', { status: 404, contentType: JSON_TYPE, bodyText: '[{"ok":false,"error":"Document not found"}]' }, false],
  ['null', { status: 404, contentType: JSON_TYPE, bodyText: 'null' }, false],
  ['the JSON followed by text', { status: 404, contentType: JSON_TYPE, bodyText: `${real} trailing` }, false],
  ['a body cut in the middle', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document no' }, false],
  // D8a-1: the media type is exactly application/json (parameters allowed), the type token only.
  ['a JSON media type with a charset and extra parameters', { status: 404, contentType: 'application/json ; charset=UTF-8; x=y', bodyText: real }, true],
  ['a comma-separated list of media types is not application/json (D8c-2)', { status: 404, contentType: 'application/json; charset=utf-8, text/html', bodyText: real }, false],
  ['text/html whose profile parameter mentions application/json', { status: 404, contentType: 'text/html; profile=application/json', bodyText: real }, false],
  ['application/jsonp', { status: 404, contentType: 'application/jsonp', bodyText: real }, false],
  ['application/json-seq', { status: 404, contentType: 'application/json-seq', bodyText: real }, false],
  ['application/problem+json', { status: 404, contentType: 'application/problem+json', bodyText: real }, false],
  ['a media type that only ends like JSON (x-application/json)', { status: 404, contentType: 'x-application/json', bodyText: real }, false],
  ['a content type of only parameters', { status: 404, contentType: '; application/json', bodyText: real }, false],
  ['an empty content type', { status: 404, contentType: '', bodyText: real }, false],
  // D8a-1: the body is judged on the RAW text: one strict two-member pattern, nothing parsed.
  ['the body with JSON white space between every token', { status: 404, contentType: JSON_TYPE, bodyText: '{\n\t"ok" :\r\nfalse ,\t"error"\n:  "Document not found"\n}' }, true],
  ['the other member order with white space', { status: 404, contentType: JSON_TYPE, bodyText: '{ "error" : "Document not found" , "ok" : false }' }, true],
  ['ASCII white space around the body is trimmed (a trailing newline, a form feed, a vertical tab)', { status: 404, contentType: JSON_TYPE, bodyText: '\u000b \f' + real + '\r\n\t ' }, true],
  ['a duplicate ok member whose parsed value would be false (true first)', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":true,"ok":false,"error":"Document not found"}' }, false],
  ['a duplicate ok member (false, then true)', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"ok":true,"error":"Document not found"}' }, false],
  ['a duplicate error member', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"x","error":"Document not found"}' }, false],
  ['both members and the pair repeated', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document not found","ok":false,"error":"Document not found"}' }, false],
  ['the right members and a third one (null)', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document not found","x":null}' }, false],
  ['a third member first', { status: 404, contentType: JSON_TYPE, bodyText: '{"x":1,"ok":false,"error":"Document not found"}' }, false],
  ['a different error text', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document not found."}' }, false],
  ['the error text in another case', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"document not found"}' }, false],
  ['ok as the number 0', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":0,"error":"Document not found"}' }, false],
  ['the error text spelled with an escape (not literal)', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document\\u0020not found"}' }, false],
  ['a trailing comma', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document not found",}' }, false],
  ['a leading BOM (not ASCII white space)', { status: 404, contentType: JSON_TYPE, bodyText: '\uFEFF' + real }, false],
  ['a non-breaking space between tokens (not JSON white space)', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":\u00a0false,"error":"Document not found"}' }, false],
  ['a body over the probe cap even when it is the right JSON', { status: 404, contentType: JSON_TYPE, bodyText: real.trimEnd() + ' '.repeat(PROBE_BODY_LIMIT) }, false],
];

describe('isDefinitiveNotFound', () => {
  test.each(CASES)('%s', (_name, probe, expected) => {
    expect(isDefinitiveNotFound(probe)).toBe(expected);
  });

  test('the probe cap is 2,000 characters', () => {
    expect(PROBE_BODY_LIMIT).toBe(2_000);
  });
});
