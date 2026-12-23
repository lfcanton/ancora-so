// Row D8d: isDefinitiveNotFound. Only a 404 whose media type is exactly text/html, whose body (at most 8,000 characters)
// holds Personio's page title AND its asset host, and that carries the origin header of the capture (a CSP naming
// personio.de) counts toward `gone`. The evidence is WEAKER than Lever's and Greenhouse's (an HTML page, not a JSON error).
// The table in notFound.ts is the whole rule, so tightening it means editing a row. The adapter-level provenance cases (the
// final URL, the probe cap, the raw BOM) are in personio.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound, NOT_FOUND_RULE, PROBE_BODY_LIMIT } from './notFound.ts';
import { PERSONIO_CSP } from './testing/support.ts';

const real = readFileSync(new URL('./fixtures/real-board-404.html', import.meta.url), 'utf8');
const generic = readFileSync(new URL('./fixtures/synthetic-generic-404.html', import.meta.url), 'utf8');

const HTML_TYPE = 'text/html; charset=utf-8';
/** What the capture carries (docs/briefs/row-d8d-samples/not-found.headers.txt): a CSP that names personio.de. */
const ORIGIN = new Headers({ 'content-security-policy': PERSONIO_CSP });
const pad = (body: string, length: number): string => body + ' '.repeat(length - body.length);

const BODY_CASES: ReadonlyArray<readonly [string, NotFoundProbe, boolean]> = [
  ['the real 404 (as captured: text/html; charset=utf-8, the 2.4 KB page)', { status: 404, contentType: HTML_TYPE, bodyText: real }, true],
  ['a fragment of the page (5 characters) has no markers', { status: 404, contentType: HTML_TYPE, bodyText: real.slice(0, 5) }, false],
  ['the same without a charset', { status: 404, contentType: 'text/html', bodyText: real }, true],
  ['the content type in capitals', { status: 404, contentType: 'TEXT/HTML; Charset=UTF-8', bodyText: real }, true],
  ['a content type with extra parameters and spaces', { status: 404, contentType: 'text/html ; charset=UTF-8; x=y', bodyText: real }, true],
  ['a comma-separated list of media types is not text/html (D8c-13)', { status: 404, contentType: 'text/html; charset=utf-8, application/json', bodyText: real }, false],
  ['a list with text/html last is not text/html either', { status: 404, contentType: 'application/json, text/html', bodyText: real }, false],
  ['a body of exactly the probe cap is still read whole', { status: 404, contentType: HTML_TYPE, bodyText: pad(real, PROBE_BODY_LIMIT) }, true],
  ['a body one character past the probe cap', { status: 404, contentType: HTML_TYPE, bodyText: pad(real, PROBE_BODY_LIMIT + 1) }, false],
  ['a 410 with the same page is not definitive', { status: 410, contentType: HTML_TYPE, bodyText: real }, false],
  ['a 403 with the same page (a switched-off feed: UNVERIFIED, never definitive)', { status: 403, contentType: HTML_TYPE, bodyText: real }, false],
  ['a 200 with the same page', { status: 200, contentType: HTML_TYPE, bodyText: real }, false],
  ['a 500 with the same page', { status: 500, contentType: HTML_TYPE, bodyText: real }, false],
  ['a proxy 404 with another HTML page', { status: 404, contentType: 'text/html', bodyText: generic }, false],
  ['the title only (no asset host)', { status: 404, contentType: HTML_TYPE, bodyText: '<html><head><title>Page Not Found</title></head></html>' }, false],
  ['the asset host only (no title)', { status: 404, contentType: HTML_TYPE, bodyText: '<html><head><title>Oops</title><link href="https://assets.cdn.personio.de/x.svg"></head></html>' }, false],
  ['the title in another case', { status: 404, contentType: HTML_TYPE, bodyText: real.replace('<title>Page Not Found</title>', '<title>page not found</title>') }, false],
  ['the title with another text', { status: 404, contentType: HTML_TYPE, bodyText: real.replace('Page Not Found', 'Not here') }, false],
  ['the asset host spelled differently', { status: 404, contentType: HTML_TYPE, bodyText: real.replaceAll('assets.cdn.personio.de', 'assets.cdn.example.com') }, false],
  ['a 404 with an empty body', { status: 404, contentType: HTML_TYPE, bodyText: '' }, false],
  ['a 404 with only white space', { status: 404, contentType: HTML_TYPE, bodyText: ' \n ' }, false],
  ['a 404 whose body was not handed over (not complete, or not the URL we asked)', { status: 404, contentType: HTML_TYPE, bodyText: null }, false],
  ['a 404 with no content type', { status: 404, contentType: null, bodyText: real }, false],
  ['a 404 with an empty content type', { status: 404, contentType: '', bodyText: real }, false],
  ['a 404 with a text/plain content type and the HTML page', { status: 404, contentType: 'text/plain', bodyText: real }, false],
  ['a 404 with a JSON content type and the HTML page', { status: 404, contentType: 'application/json', bodyText: real }, false],
  ['an XHTML content type', { status: 404, contentType: 'application/xhtml+xml', bodyText: real }, false],
  ['text/html whose parameter mentions another type', { status: 404, contentType: 'application/json; profile=text/html', bodyText: real }, false],
  ['a vendor type: text/html-sandboxed', { status: 404, contentType: 'text/html-sandboxed', bodyText: real }, false],
  ['a media type that only ends like it (x-text/html)', { status: 404, contentType: 'x-text/html', bodyText: real }, false],
  ['an XML body of the feed under a 404', { status: 404, contentType: 'text/xml', bodyText: '<workzag-jobs/>' }, false],
];

describe('isDefinitiveNotFound: the status, the media type and the body (with the real origin header)', () => {
  test.each(BODY_CASES)('%s', (_name, probe, expected) => {
    expect(isDefinitiveNotFound({ ...probe, headers: ORIGIN })).toBe(expected);
  });

  test('the rule as a table: a 404, text/html, two body markers and one origin header', () => {
    expect(NOT_FOUND_RULE).toEqual({
      status: 404,
      mediaType: 'text/html',
      bodyMarkers: ['<title>Page Not Found</title>', 'assets.cdn.personio.de'],
      originHeaders: [{ name: 'content-security-policy', contains: 'personio.de' }],
    });
    expect(PROBE_BODY_LIMIT).toBe(8_000);
  });

  test('the real capture is well inside the cap (2,472 bytes) and has both markers', () => {
    expect(real.length).toBeGreaterThan(2_000);
    expect(real.length).toBeLessThan(PROBE_BODY_LIMIT);
    expect(real).toContain('<title>Page Not Found</title>');
    expect(real).toContain('assets.cdn.personio.de');
  });
});

describe('isDefinitiveNotFound: the origin header: the body is not enough (D8b-3, D8c-9)', () => {
  const PROBE: NotFoundProbe = { status: 404, contentType: HTML_TYPE, bodyText: real };
  const CASES: ReadonlyArray<readonly [string, { get(name: string): string | null } | undefined, boolean]> = [
    ['the CSP of the capture', ORIGIN, true],
    ['the CSP in upper case', new Headers({ 'content-security-policy': PERSONIO_CSP.toUpperCase() }), true],
    ['a CSP that names only the .de host', new Headers({ 'content-security-policy': "default-src 'self' https://*.personio.de" }), true],
    ['a CSP with spaces around it', new Headers({ 'content-security-policy': `   ${PERSONIO_CSP}  ` }), true],
    ['no headers handed over at all', undefined, false],
    ['no headers set (a proxy answering the exact URL with a copy of the page)', new Headers(), false],
    ['x-powered-by: Express only', new Headers({ 'x-powered-by': 'Express' }), false],
    ['a CSP that does not name personio.de', new Headers({ 'content-security-policy': "default-src 'self' https://example.com" }), false],
    ['an empty CSP', new Headers({ 'content-security-policy': '' }), false],
    ['a blank CSP', new Headers({ 'content-security-policy': '   ' }), false],
    ['a CSP that names only .com (the captures never show it alone)', new Headers({ 'content-security-policy': "default-src 'self' https://*.personio.com" }), false],
    ['the report-only header instead of the CSP', new Headers({ 'content-security-policy-report-only': PERSONIO_CSP }), false],
    ['via only', new Headers({ via: '1.1 e60f5392688a493c986cdfbb77ae77ce.cloudfront.net (CloudFront)' }), false],
    ['another vendor\'s header (x-ashby-request-id)', new Headers({ 'x-ashby-request-id': 'abc' }), false],
  ];

  test.each(CASES)('a 404 with the real type and body and %s', (_name, headers, expected) => {
    expect(isDefinitiveNotFound(headers === undefined ? PROBE : { ...PROBE, headers })).toBe(expected);
  });

  test('a 404 that fails the body rule is not definitive whatever the headers say', () => {
    expect(isDefinitiveNotFound({ ...PROBE, bodyText: generic, headers: ORIGIN })).toBe(false);
  });
});
