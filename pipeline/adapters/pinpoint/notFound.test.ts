// Row D28a: isDefinitiveNotFound (decision 4). The rule is a table; every row of it is one case, and the real capture is the only positive one.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound, NOT_FOUND_RULE, PROBE_BODY_LIMIT } from './notFound.ts';

const real = readFileSync(new URL('./fixtures/real-tenant-404.html', import.meta.url), 'utf8');
const generic = readFileSync(new URL('./fixtures/synthetic-404-generic.html', import.meta.url), 'utf8');

const HEADERS = { 'x-pinpoint-version': 'ae5da66d5bd7a1c086ce1ed4eb3b8dd0b13dd6da-1798148959', 'x-request-id': '598f1be6-3560-4e99-8325-079745e40f13' };
const headersOf = (values: Record<string, string>) => {
  const lower = new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name: string): string | null => lower.get(name.toLowerCase()) ?? null };
};
const probe = (change: Partial<Omit<NotFoundProbe, 'headers'>> & { headers?: Record<string, string> | null } = {}): NotFoundProbe => {
  const { headers, ...rest } = change;
  return { status: 404, contentType: 'text/html; charset=utf-8', bodyText: real, ...(headers === null ? {} : { headers: headersOf(headers ?? HEADERS) }), ...rest };
};
const TITLE = '<title>404 Not Found | Pinpoint</title>';
const page = (body: string): string => `<!DOCTYPE html><html><head>${body}</head><body></body></html>`;

describe('the real capture of an unknown tenant is definitive', () => {
  test('the capture: 404 text/html, the vendor title once in its <title>, x-pinpoint-version, a UUID request id, 11,990 bytes', () => {
    expect(real.length).toBeLessThan(PROBE_BODY_LIMIT);
    expect(Buffer.byteLength(real)).toBe(11_990);
    expect(real.split(NOT_FOUND_RULE.title)).toHaveLength(2);
    expect(isDefinitiveNotFound(probe())).toBe(true);
  });

  test('the rule is the one in the table: 404, text/html, the title, the version header and a UUID request id; the body limit is 20,000 bytes (the page is 12 kB)', () => {
    expect(NOT_FOUND_RULE.status).toBe(404);
    expect(NOT_FOUND_RULE.mediaType).toBe('text/html');
    expect(NOT_FOUND_RULE.title).toBe('404 Not Found | Pinpoint');
    expect(NOT_FOUND_RULE.versionHeader).toBe('x-pinpoint-version');
    expect(NOT_FOUND_RULE.requestIdHeader.name).toBe('x-request-id');
    expect(PROBE_BODY_LIMIT).toBe(20_000);
  });
});

describe('every other answer is not definitive', () => {
  const CASES: [string, NotFoundProbe][] = [
    ['a 403 with the real page', probe({ status: 403 })],
    ['a 410 with the real page', probe({ status: 410 })],
    ['a 429 with the real page', probe({ status: 429 })],
    ['a 500 with the real page', probe({ status: 500 })],
    ['a 503 with the real page', probe({ status: 503 })],
    ['a 301 with the real page', probe({ status: 301 })],
    ['a 302 with the real page', probe({ status: 302 })],
    ['a 200 with the real page', probe({ status: 200 })],
    ['no content type', probe({ contentType: null })],
    ['application/json', probe({ contentType: 'application/json' })],
    ['text/plain', probe({ contentType: 'text/plain' })],
    ['application/xhtml+xml', probe({ contentType: 'application/xhtml+xml' })],
    ['a list of content types', probe({ contentType: 'text/html, application/json' })],
    ['no body (it was too long, or unread)', probe({ bodyText: null })],
    ['an empty body', probe({ bodyText: '' })],
    ['a proxy\'s 404 page (no vendor title)', probe({ bodyText: generic })],
    ['a body over 20,000 characters (never judged by halves)', probe({ bodyText: `${real}${' '.repeat(PROBE_BODY_LIMIT)}` })],
    ['no headers handed over (nothing proves who answered)', probe({ headers: null })],
    ['no x-pinpoint-version', probe({ headers: { 'x-request-id': HEADERS['x-request-id'] } })],
    ['an empty x-pinpoint-version', probe({ headers: { ...HEADERS, 'x-pinpoint-version': '  ' } })],
    ['no x-request-id', probe({ headers: { 'x-pinpoint-version': HEADERS['x-pinpoint-version'] } })],
    ['an x-request-id that is not a UUID', probe({ headers: { ...HEADERS, 'x-request-id': 'abc123' } })],
    ['an x-request-id with a UUID and more', probe({ headers: { ...HEADERS, 'x-request-id': `${HEADERS['x-request-id']}-1` } })],
    ['an x-request-id of 36 non-hex characters', probe({ headers: { ...HEADERS, 'x-request-id': 'zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz' } })],
    ['the vendor title with another case', probe({ bodyText: real.replace(NOT_FOUND_RULE.title, '404 not found | pinpoint') })],
    ['the vendor title twice', probe({ bodyText: real.replace('</head>', `${TITLE}</head>`) })],
    ['the vendor title in the <title> and again in a heading', probe({ bodyText: real.replace('We cannot find that page.', '404 Not Found | Pinpoint') })],
  ];
  test.each(CASES)('%s', (_name, input) => {
    expect(isDefinitiveNotFound(input)).toBe(false);
  });
});

describe('the one occurrence must BE the page\'s <title> element (the D27c rule)', () => {
  const ok = (bodyText: string) => isDefinitiveNotFound(probe({ bodyText }));
  test.each([
    ['a title element', page(TITLE), true],
    ['a title element in capitals', page('<TITLE>404 Not Found | Pinpoint</TITLE>'), true],
    ['white space before the closing >', page('<title >404 Not Found | Pinpoint</title >'), true],
    ['the string only in a heading', page('<h1>404 Not Found | Pinpoint</h1>'), false],
    ['the string only in an HTML comment', page('<!-- 404 Not Found | Pinpoint --><title>Error</title>'), false],
    ['the string in a comment that hides a second title', page('<!-- <title>x</title> -->' + TITLE), true],
    ['the string only in a script', page('<script>var t = "404 Not Found | Pinpoint";</script><title>Error</title>'), false],
    ['the string in the body text and a different title', page('<title>Error</title>') + '<p>404 Not Found | Pinpoint</p>', false],
    ['two title elements (one with the string)', page(TITLE + '<title>Other</title>'), false],
    ['a title element with an attribute (strict)', page('<title lang="en">404 Not Found | Pinpoint</title>'), false],
    ['a title element holding markup', page('<title><b>404 Not Found | Pinpoint</b></title>'), false],
    ['a title element with the string in a longer text (the one occurrence is inside it)', page('<title>Oops: 404 Not Found | Pinpoint (careers)</title>'), true],
    ['an unclosed comment that swallows the title', page('<!-- ' + TITLE), false],
    ['no title element at all', page(''), false],
  ])('%s', (_name, bodyText, expected) => {
    expect(ok(bodyText)).toBe(expected);
  });

  test('a body of multi-byte characters is measured by characters here (the adapter measures bytes before it hands the text over)', () => {
    expect(ok(page(TITLE) + 'é'.repeat(PROBE_BODY_LIMIT))).toBe(false);
  });
});
