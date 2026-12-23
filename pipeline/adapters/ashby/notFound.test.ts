// Row D8b: isDefinitiveNotFound. Only a 404 whose media type is exactly text/plain, whose body is exactly
// `Not Found` AND that carries Ashby's own `x-ashby-request-id` header counts toward `gone` (D8b-3). The body alone
// is WEAKER than Lever's and Greenhouse's evidence (a plain text body that a proxy could also send): the table in
// notFound.ts is the whole rule, so tightening it means editing a row.
// The adapter-level provenance cases (the final URL, the 200-character cap, the raw BOM) are in ashby.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound, NOT_FOUND_RULE, PROBE_BODY_LIMIT } from './notFound.ts';

const real = readFileSync(new URL('./fixtures/real-board-404.txt', import.meta.url), 'utf8');
const generic = readFileSync(new URL('./fixtures/synthetic-generic-404.html', import.meta.url), 'utf8');

const TEXT = 'text/plain';
const ORIGIN = new Headers({ 'x-ashby-request-id': '01MAFFT62Q1HM72QGB3W9YF1VG' });
const BODY_CASES: ReadonlyArray<readonly [string, NotFoundProbe, boolean]> = [
  ['the real 404 (as captured: text/plain; charset=utf-8, body "Not Found")', { status: 404, contentType: 'text/plain; charset=utf-8', bodyText: real }, true],
  ['the real body is exactly 9 characters', { status: 404, contentType: TEXT, bodyText: 'Not Found' }, true],
  ['the same without a charset', { status: 404, contentType: TEXT, bodyText: real }, true],
  ['the content type in capitals', { status: 404, contentType: 'Text/Plain', bodyText: real }, true],
  ['a content type with extra parameters and spaces', { status: 404, contentType: 'text/plain ; charset=UTF-8; x=y', bodyText: real }, true],
  ['a comma-separated list of media types is not text/plain (D8c-2)', { status: 404, contentType: 'text/plain; charset=utf-8, text/html', bodyText: real }, false],
  ['a trailing newline is trimmed', { status: 404, contentType: TEXT, bodyText: 'Not Found\n' }, true],
  ['ASCII white space around the body is trimmed (CRLF, tab, vertical tab, form feed, space)', { status: 404, contentType: TEXT, bodyText: '\u000b \f\tNot Found\r\n ' }, true],
  ['a body of exactly the probe cap (padded with white space) is still read whole', { status: 404, contentType: TEXT, bodyText: `Not Found${' '.repeat(PROBE_BODY_LIMIT - 9)}` }, true],
  ['a 410 with the same body is not definitive', { status: 410, contentType: TEXT, bodyText: real }, false],
  ['a 200 with the same body', { status: 200, contentType: TEXT, bodyText: real }, false],
  ['a 500 with the same body', { status: 500, contentType: TEXT, bodyText: real }, false],
  ['a 403 with the same body', { status: 403, contentType: TEXT, bodyText: real }, false],
  ['a proxy 404 with an HTML body', { status: 404, contentType: 'text/html', bodyText: generic }, false],
  ['an HTML body served as text/plain', { status: 404, contentType: TEXT, bodyText: generic }, false],
  ['a 404 with an empty body', { status: 404, contentType: TEXT, bodyText: '' }, false],
  ['a 404 with only white space', { status: 404, contentType: TEXT, bodyText: ' \n ' }, false],
  ['a 404 whose body was not handed over (not complete, or not the URL we asked)', { status: 404, contentType: TEXT, bodyText: null }, false],
  ['a 404 with no content type', { status: 404, contentType: null, bodyText: real }, false],
  ['a 404 with an empty content type', { status: 404, contentType: '', bodyText: real }, false],
  ['a 404 with a JSON content type and the plain body (the captured shape is text)', { status: 404, contentType: 'application/json', bodyText: real }, false],
  ['a 404 with an HTML content type and the plain body', { status: 404, contentType: 'text/html; charset=utf-8', bodyText: real }, false],
  ['text/plain whose parameter mentions another type', { status: 404, contentType: 'application/json; profile=text/plain', bodyText: real }, false],
  ['text/plain-ish: text/plainx', { status: 404, contentType: 'text/plainx', bodyText: real }, false],
  ['a media type that only ends like it (x-text/plain)', { status: 404, contentType: 'x-text/plain', bodyText: real }, false],
  ['a content type of only parameters', { status: 404, contentType: '; text/plain', bodyText: real }, false],
  ['the body in lower case', { status: 404, contentType: TEXT, bodyText: 'not found' }, false],
  ['the body with a full stop', { status: 404, contentType: TEXT, bodyText: 'Not Found.' }, false],
  ['the body with another word', { status: 404, contentType: TEXT, bodyText: 'Board Not Found' }, false],
  ['the body with a second line', { status: 404, contentType: TEXT, bodyText: 'Not Found\nNot Found' }, false],
  ['the body twice', { status: 404, contentType: TEXT, bodyText: 'Not FoundNot Found' }, false],
  ['the body with text after a space', { status: 404, contentType: TEXT, bodyText: 'Not Found trailing' }, false],
  ['a double space inside', { status: 404, contentType: TEXT, bodyText: 'Not  Found' }, false],
  ['a non-breaking space inside', { status: 404, contentType: TEXT, bodyText: 'Not Found' }, false],
  ['a non-breaking space around (not ASCII white space)', { status: 404, contentType: TEXT, bodyText: ' Not Found' }, false],
  ['a leading BOM', { status: 404, contentType: TEXT, bodyText: '﻿Not Found' }, false],
  ['JSON with the same words', { status: 404, contentType: TEXT, bodyText: '{"error":"Not Found"}' }, false],
  ['the JSON body of another vendor (Lever)', { status: 404, contentType: 'application/json', bodyText: '{"ok":false,"error":"Document not found"}' }, false],
  ['a body over the probe cap even when it starts with the right text', { status: 404, contentType: TEXT, bodyText: `Not Found${' '.repeat(PROBE_BODY_LIMIT)}` }, false],
];

// Every status, media type and body case above is judged WITH the origin header present: the header never rescues a wrong shape.
const CASES = BODY_CASES.map(([name, probe, expected]): readonly [string, NotFoundProbe, boolean] => [name, { ...probe, headers: ORIGIN }, expected]);

// D8b-3: the same real 404, with the headers that do or do not prove Ashby answered.
const REAL_404 = { status: 404, contentType: 'text/plain; charset=utf-8', bodyText: real } as const;
const HEADER_CASES: ReadonlyArray<readonly [string, NotFoundProbe, boolean]> = [
  ['the real 404 with the real header', { ...REAL_404, headers: ORIGIN }, true],
  ['the real headers of the capture (docs/briefs/row-d8b-samples/not-found.headers.txt, the ones that matter)', { ...REAL_404, headers: new Headers({ 'content-type': 'text/plain; charset=utf-8', 'x-ashby-request-id': '01MAFFT62Q1HM72QGB3W9YF1VG', server: 'cloudflare', 'cf-ray': 'a6e1262cfe06989a-MAD' }) }, true],
  ['the header name in capitals (header names are case-insensitive)', { ...REAL_404, headers: new Headers({ 'X-Ashby-Request-Id': 'abc' }) }, true],
  ['any non-empty value is enough', { ...REAL_404, headers: new Headers({ 'x-ashby-request-id': 'x' }) }, true],
  ['a proxy 404 with the right body and NO origin header', { ...REAL_404, headers: new Headers({ server: 'cloudflare', 'cf-ray': 'a6e1262cfe06989a-MAD' }) }, false],
  ['no headers at all', { ...REAL_404, headers: new Headers() }, false],
  ['the probe carries no headers object (the caller had none)', REAL_404, false],
  ['the origin header present but empty', { ...REAL_404, headers: new Headers({ 'x-ashby-request-id': '' }) }, false],
  ['the origin header present but only white space', { ...REAL_404, headers: new Headers({ 'x-ashby-request-id': '   ' }) }, false],
  ['a different request-id header (another vendor)', { ...REAL_404, headers: new Headers({ 'x-request-id': 'abc' }) }, false],
  ['a header whose name only contains the right one', { ...REAL_404, headers: new Headers({ 'x-ashby-request-id-2': 'abc', 'not-x-ashby-request-id': 'abc' }) }, false],
  ['the origin header does not rescue a wrong body', { status: 404, contentType: 'text/plain', bodyText: 'Board Not Found', headers: ORIGIN }, false],
  ['the origin header does not rescue a 410', { status: 410, contentType: 'text/plain', bodyText: 'Not Found', headers: ORIGIN }, false],
  ['the origin header does not rescue a wrong media type', { status: 404, contentType: 'text/html', bodyText: 'Not Found', headers: ORIGIN }, false],
];

describe('isDefinitiveNotFound', () => {
  test.each([...CASES, ...HEADER_CASES])('%s', (_name, probe, expected) => {
    expect(isDefinitiveNotFound(probe)).toBe(expected);
  });

  test('the probe cap is 200 characters', () => {
    expect(PROBE_BODY_LIMIT).toBe(200);
  });

  test('the whole rule is one table the Lead can tighten: a 404, text/plain, the body "Not Found", the header x-ashby-request-id', () => {
    expect(NOT_FOUND_RULE).toEqual({ status: 404, mediaType: 'text/plain', body: 'Not Found', originHeader: 'x-ashby-request-id' });
  });
});
