// Row D28c, decision 4: isDefinitiveNotFound. The rule is a table; every row of it is one case, and the real capture is the only positive one.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound, NOT_FOUND_RULE, PROBE_BODY_LIMIT } from './notFound.ts';

const real = readFileSync(new URL('./fixtures/real-tenant-404.html', import.meta.url), 'utf8');
const generic = readFileSync(new URL('./fixtures/synthetic-404-generic.html', import.meta.url), 'utf8');

const headersOf = (values: Record<string, string>) => {
  const lower = new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name: string): string | null => lower.get(name.toLowerCase()) ?? null };
};
const SERVER = { server: 'envoy' };
const probe = (change: Partial<Omit<NotFoundProbe, 'headers'>> & { headers?: Record<string, string> | null } = {}): NotFoundProbe => {
  const { headers, ...rest } = change;
  return { status: 404, contentType: 'text/html; charset=utf-8', bodyText: real, ...(headers === null ? {} : { headers: headersOf(headers ?? SERVER) }), ...rest };
};
const TITLE = '<title>Career portal not found | Breezy HR</title>';
const page = (body: string): string => `<!DOCTYPE html><html><head>${body}</head><body></body></html>`;

describe('the real capture of an unknown tenant is definitive', () => {
  test('the capture: 404 text/html, server envoy, the vendor title once in its <title>, 3,265 bytes', () => {
    expect(Buffer.byteLength(real)).toBe(3_265);
    expect(real.length).toBeLessThan(PROBE_BODY_LIMIT);
    expect(real.split(NOT_FOUND_RULE.title)).toHaveLength(2);
    expect(isDefinitiveNotFound(probe())).toBe(true);
  });

  test('the rule is the one in the table: 404, text/html, the vendor title, server envoy; the body limit is 20,000 bytes (the page is 3.3 kB)', () => {
    expect(NOT_FOUND_RULE.status).toBe(404);
    expect(NOT_FOUND_RULE.mediaType).toBe('text/html');
    expect(NOT_FOUND_RULE.title).toBe('Career portal not found | Breezy HR');
    expect(NOT_FOUND_RULE.serverHeader.name).toBe('server');
    expect(NOT_FOUND_RULE.serverHeader.value.test('envoy')).toBe(true);
    expect(NOT_FOUND_RULE.serverHeader.value.test('ENVOY')).toBe(true);
    expect(NOT_FOUND_RULE.serverHeader.value.test('envoyproxy')).toBe(false);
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
    ['no server header', probe({ headers: {} })],
    ['an empty server header', probe({ headers: { server: '  ' } })],
    ['another server header (cloudflare)', probe({ headers: { server: 'cloudflare' } })],
    ['server with a suffix (envoyproxy)', probe({ headers: { server: 'envoyproxy' } })],
    ['the vendor title with another case', probe({ bodyText: real.replace(NOT_FOUND_RULE.title, 'Career Portal Not Found | Breezy HR') })],
    ['the vendor title twice', probe({ bodyText: real.replace('</head>', `${TITLE}</head>`) })],
    ['the vendor title in the <title> and again in a heading', probe({ bodyText: real.replace('There\'s no career portal here', 'Career portal not found | Breezy HR') })],
  ];
  test.each(CASES)('%s', (_name, input) => {
    expect(isDefinitiveNotFound(input)).toBe(false);
  });
});

describe('the one occurrence must BE the page\'s <title> element (the D27c rule)', () => {
  const ok = (bodyText: string) => isDefinitiveNotFound(probe({ bodyText }));
  test.each([
    ['a title element', page(TITLE), true],
    ['a title element in capitals', page('<TITLE>Career portal not found | Breezy HR</TITLE>'), true],
    ['white space before the closing >', page('<title >Career portal not found | Breezy HR</title >'), true],
    ['the string only in a heading', page('<h1>Career portal not found | Breezy HR</h1>'), false],
    ['the string only in an HTML comment', page('<!-- Career portal not found | Breezy HR --><title>Error</title>'), false],
    ['the string in a comment that hides a second title', page('<!-- <title>x</title> -->' + TITLE), true],
    ['the string only in a script', page('<script>var t = "Career portal not found | Breezy HR";</script><title>Error</title>'), false],
    ['the string in the body text and a different title', page('<title>Error</title>') + '<p>Career portal not found | Breezy HR</p>', false],
    ['two title elements (one with the string)', page(TITLE + '<title>Other</title>'), false],
    ['a title element with an attribute (strict)', page('<title lang="en">Career portal not found | Breezy HR</title>'), false],
    ['a title element holding markup', page('<title><b>Career portal not found | Breezy HR</b></title>'), false],
    ['a title element with the string in a longer text (the one occurrence is inside it)', page('<title>Oops: Career portal not found | Breezy HR (careers)</title>'), true],
    ['an unclosed comment that swallows the title', page('<!-- ' + TITLE), false],
    ['no title element at all', page(''), false],
  ])('%s', (_name, bodyText, expected) => {
    expect(ok(bodyText)).toBe(expected);
  });

  test('a body of multi-byte characters is measured by characters here (the adapter measures bytes before it hands the text over)', () => {
    expect(ok(page(TITLE) + 'é'.repeat(PROBE_BODY_LIMIT))).toBe(false);
  });
});
