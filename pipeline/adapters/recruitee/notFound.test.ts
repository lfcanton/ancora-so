// Row D8c: isDefinitiveNotFound. Only a 404 whose media type is exactly application/json, whose body is exactly
// `{"error":"Not Found"}` AND that carries the origin headers of the capture (`server: Cowboy` and a non-empty
// `x-request-id`) counts toward `gone` (D8c-3 and D8c-9). The table in notFound.ts is the whole rule, so tightening it
// means editing a row. The adapter-level provenance cases (the final URL, the 2,000-character cap, the raw BOM) are
// in recruitee.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound, NOT_FOUND_RULE, PROBE_BODY_LIMIT } from './notFound.ts';

const real = readFileSync(new URL('./fixtures/real-board-404.json', import.meta.url), 'utf8');
const generic = readFileSync(new URL('./fixtures/synthetic-generic-404.html', import.meta.url), 'utf8');
const otherJson = readFileSync(new URL('./fixtures/synthetic-404-other-json.json', import.meta.url), 'utf8');

const JSON_TYPE = 'application/json';
/** What the capture carries (docs/briefs/row-d8c-samples/not-found.headers.txt): the server and a request id. */
const ORIGIN = new Headers({ server: 'Cowboy', 'x-request-id': 'GPOmiye9_oqRx_gCQ4rE' });
const BODY = '{"error":"Not Found"}';

const BODY_CASES: ReadonlyArray<readonly [string, NotFoundProbe, boolean]> = [
  ['the real 404 (as captured: application/json; charset=utf-8, the 21-byte body)', { status: 404, contentType: 'application/json; charset=utf-8', bodyText: real }, true],
  ['the real body is exactly 21 characters', { status: 404, contentType: JSON_TYPE, bodyText: BODY }, true],
  ['the same without a charset', { status: 404, contentType: JSON_TYPE, bodyText: real }, true],
  ['the content type in capitals', { status: 404, contentType: 'Application/JSON', bodyText: real }, true],
  ['a content type with extra parameters and spaces', { status: 404, contentType: 'application/json ; charset=UTF-8; x=y', bodyText: real }, true],
  ['a comma-separated list of media types is not application/json (D8c-2)', { status: 404, contentType: 'application/json; charset=utf-8, text/html', bodyText: real }, false],
  ['a list with the JSON type last is not application/json either', { status: 404, contentType: 'text/html, application/json', bodyText: real }, false],
  ['a trailing newline is trimmed', { status: 404, contentType: JSON_TYPE, bodyText: `${BODY}\n` }, true],
  ['ASCII white space around the body is trimmed (CRLF, tab, vertical tab, form feed, space)', { status: 404, contentType: JSON_TYPE, bodyText: `\u000b \f\t${BODY}\r\n ` }, true],
  ['JSON white space inside the object is fine', { status: 404, contentType: JSON_TYPE, bodyText: '{ "error" :\n\t"Not Found" }' }, true],
  ['a body of exactly the probe cap (the text and white space up to 2,000 characters) is still read whole', { status: 404, contentType: JSON_TYPE, bodyText: `${BODY}${' '.repeat(PROBE_BODY_LIMIT - BODY.length)}` }, true],
  ['a 410 with the same body is not definitive', { status: 410, contentType: JSON_TYPE, bodyText: real }, false],
  ['a 403 with the same body (an employer switching the API off: UNVERIFIED, never definitive)', { status: 403, contentType: JSON_TYPE, bodyText: real }, false],
  ['a 200 with the same body', { status: 200, contentType: JSON_TYPE, bodyText: real }, false],
  ['a 500 with the same body', { status: 500, contentType: JSON_TYPE, bodyText: real }, false],
  ['a proxy 404 with an HTML body', { status: 404, contentType: 'text/html', bodyText: generic }, false],
  ['an HTML body served as application/json', { status: 404, contentType: JSON_TYPE, bodyText: generic }, false],
  ['a 404 with an empty body', { status: 404, contentType: JSON_TYPE, bodyText: '' }, false],
  ['a 404 with only white space', { status: 404, contentType: JSON_TYPE, bodyText: ' \n ' }, false],
  ['a 404 whose body was not handed over (not complete, or not the URL we asked)', { status: 404, contentType: JSON_TYPE, bodyText: null }, false],
  ['a 404 with no content type', { status: 404, contentType: null, bodyText: real }, false],
  ['a 404 with an empty content type', { status: 404, contentType: '', bodyText: real }, false],
  ['a 404 with a text/plain content type and the JSON body', { status: 404, contentType: 'text/plain', bodyText: real }, false],
  ['a 404 with an HTML content type and the JSON body', { status: 404, contentType: 'text/html; charset=utf-8', bodyText: real }, false],
  ['application/json whose parameter mentions another type', { status: 404, contentType: 'text/html; profile=application/json', bodyText: real }, false],
  ['a vendor type: application/problem+json', { status: 404, contentType: 'application/problem+json', bodyText: real }, false],
  ['application/jsonx', { status: 404, contentType: 'application/jsonx', bodyText: real }, false],
  ['a media type that only ends like it (x-application/json)', { status: 404, contentType: 'x-application/json', bodyText: real }, false],
  ['other JSON with the same error member and another one', { status: 404, contentType: JSON_TYPE, bodyText: otherJson }, false],
  ['another error text', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"not found"}' }, false],
  ['another error text: Document not found (Lever\'s)', { status: 404, contentType: JSON_TYPE, bodyText: '{"ok":false,"error":"Document not found"}' }, false],
  ['a message member instead of error', { status: 404, contentType: JSON_TYPE, bodyText: '{"message":"Not Found"}' }, false],
  ['the error text in an array', { status: 404, contentType: JSON_TYPE, bodyText: '["Not Found"]' }, false],
  ['a bare string', { status: 404, contentType: JSON_TYPE, bodyText: '"Not Found"' }, false],
  ['the plain text Not Found', { status: 404, contentType: JSON_TYPE, bodyText: 'Not Found' }, false],
  ['a duplicate member (a parser keeps the last one: checked on the raw text)', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"Gone","error":"Not Found"}' }, false],
  ['a duplicate member the other way round', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"Not Found","error":"Gone"}' }, false],
  ['the same member twice with the same value', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"Not Found","error":"Not Found"}' }, false],
  ['an extra member before', { status: 404, contentType: JSON_TYPE, bodyText: '{"x":1,"error":"Not Found"}' }, false],
  ['an extra member after', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"Not Found","x":1}' }, false],
  ['an escaped spelling of the text', { status: 404, contentType: JSON_TYPE, bodyText: '{"error":"Not\\u0020Found"}' }, false],
  ['an escaped spelling of the key', { status: 404, contentType: JSON_TYPE, bodyText: '{"\\u0065rror":"Not Found"}' }, false],
  ['trailing text after the object', { status: 404, contentType: JSON_TYPE, bodyText: `${BODY} trailing` }, false],
  ['the object twice', { status: 404, contentType: JSON_TYPE, bodyText: `${BODY}${BODY}` }, false],
  ['a BOM before the body (the raw bytes are checked)', { status: 404, contentType: JSON_TYPE, bodyText: `\uFEFF${BODY}` }, false],
  ['a non-breaking space before the body is not ASCII white space', { status: 404, contentType: JSON_TYPE, bodyText: `\u00a0${BODY}` }, false],
  ['a body one character past the probe cap', { status: 404, contentType: JSON_TYPE, bodyText: `${BODY}${' '.repeat(PROBE_BODY_LIMIT - BODY.length + 1)}` }, false],
];

describe('isDefinitiveNotFound: the status, the media type and the body (with the real origin headers)', () => {
  test.each(BODY_CASES)('%s', (_name, probe, expected) => {
    expect(isDefinitiveNotFound({ ...probe, headers: ORIGIN })).toBe(expected);
  });

  test('the rule as a table: a 404, application/json, and two origin headers', () => {
    expect(NOT_FOUND_RULE).toEqual({ status: 404, mediaType: 'application/json', originHeaders: [{ name: 'server', value: 'cowboy' }, { name: 'x-request-id', value: null }] });
  });
});

describe('isDefinitiveNotFound: the origin headers (D8c-9): the body is not enough', () => {
  const PROBE: NotFoundProbe = { status: 404, contentType: 'application/json; charset=utf-8', bodyText: real };
  const CASES: ReadonlyArray<readonly [string, { get(name: string): string | null } | undefined, boolean]> = [
    ['both headers of the capture', ORIGIN, true],
    ['the server in upper case and the id in any case', new Headers({ server: 'COWBOY', 'x-request-id': 'abc' }), true],
    ['the server with spaces around it', new Headers({ server: '  Cowboy ', 'x-request-id': 'abc' }), true],
    ['no headers handed over at all', undefined, false],
    ['no headers set (a proxy answering the exact URL with the same JSON)', new Headers(), false],
    ['the request id only', new Headers({ 'x-request-id': 'abc' }), false],
    ['the server only', new Headers({ server: 'Cowboy' }), false],
    ['an empty request id', new Headers({ server: 'Cowboy', 'x-request-id': '' }), false],
    ['a blank request id', new Headers({ server: 'Cowboy', 'x-request-id': '   ' }), false],
    ['another server (nginx)', new Headers({ server: 'nginx', 'x-request-id': 'abc' }), false],
    ['another server (cloudflare)', new Headers({ server: 'cloudflare', 'x-request-id': 'abc' }), false],
    ['a server that only contains the word (Cowboy/2.9)', new Headers({ server: 'Cowboy/2.9', 'x-request-id': 'abc' }), false],
    ['a server that only starts like it (cowboys)', new Headers({ server: 'cowboys', 'x-request-id': 'abc' }), false],
    ['another vendor\'s id header (x-ashby-request-id)', new Headers({ server: 'Cowboy', 'x-ashby-request-id': 'abc' }), false],
    ['an empty server', new Headers({ server: '', 'x-request-id': 'abc' }), false],
    ['via only', new Headers({ via: '1.1 google' }), false],
  ];

  test.each(CASES)('a 404 with the real type and body and %s', (_name, headers, expected) => {
    expect(isDefinitiveNotFound(headers === undefined ? PROBE : { ...PROBE, headers })).toBe(expected);
  });

  test('a 404 that fails the body rule is not definitive whatever the headers say', () => {
    expect(isDefinitiveNotFound({ ...PROBE, bodyText: generic, headers: ORIGIN })).toBe(false);
  });
});
