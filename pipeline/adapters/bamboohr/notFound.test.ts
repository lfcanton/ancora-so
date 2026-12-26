// Row D28b, decision 6: the not-found rules. The board-level rule is ALWAYS FALSE (a list 404 was never seen and proves nothing); the posting-level rule is the vendor's own "no such id" answer
// (404, application/json, a complete body whose `type` is `not_found`). Tables of cases in data; the real 404 and the real 302 are the recorded files.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveJobNotFound, isDefinitiveNotFound, JOB_NOT_FOUND_RULE, PROBE_BODY_LIMIT } from './notFound.ts';
import { headersFrom } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const REAL_BODY = fixture('real-detail-404.json');
const REAL_HEADERS = headersFrom(fixture('real-detail-404.headers.txt'));
const probe = (change: Partial<NotFoundProbe> = {}): NotFoundProbe => ({ status: 404, contentType: REAL_HEADERS['content-type'], bodyText: REAL_BODY, headers: new Headers(REAL_HEADERS), ...change });

describe('the real answers', () => {
  test('the captured 404 is application/json with the vendor\'s not_found body', () => {
    expect(REAL_HEADERS['content-type']).toBe('application/json');
    expect(JSON.parse(REAL_BODY)).toMatchObject({ type: 'not_found', title: 'Resource not found.' });
    expect(REAL_BODY.length).toBeLessThan(PROBE_BODY_LIMIT);
  });

  test('the captured 404 is the posting-level answer, and NOT the board-level one', () => {
    expect(isDefinitiveJobNotFound(probe())).toBe(true);
    expect(isDefinitiveNotFound(probe())).toBe(false);
  });

  test('the captured 302 of an unknown tenant (and of a switched-off careers page) is neither', () => {
    const headers = headersFrom(fixture('real-tenant-302.headers.txt'));
    expect(headers.location).toBe('https://www.bamboohr.com');
    const redirect = probe({ status: 302, contentType: headers['content-type'], bodyText: fixture('real-tenant-302.txt'), headers: new Headers(headers) });
    expect(isDefinitiveJobNotFound(redirect)).toBe(false);
    expect(isDefinitiveNotFound(redirect)).toBe(false);
  });
});

describe('isDefinitiveJobNotFound: one line per condition of the rule', () => {
  test('the rule is the table of decision 6', () => {
    expect(JOB_NOT_FOUND_RULE).toEqual({ status: 404, mediaType: 'application/json', type: 'not_found' });
    expect(PROBE_BODY_LIMIT).toBe(2_000);
  });

  const CASES: readonly { readonly name: string; readonly probe: NotFoundProbe; readonly definitive: boolean }[] = [
    { name: 'the real answer', probe: probe(), definitive: true },
    { name: 'the same with a charset parameter', probe: probe({ contentType: 'application/json; charset=utf-8' }), definitive: true },
    { name: 'the media type in another case', probe: probe({ contentType: 'Application/JSON' }), definitive: true },
    { name: 'no headers handed over (the rule reads none)', probe: probe({ headers: undefined }), definitive: true },
    { name: 'a 403 with the same body', probe: probe({ status: 403 }), definitive: false },
    { name: 'a 410 with the same body', probe: probe({ status: 410 }), definitive: false },
    { name: 'a 400 with the same body', probe: probe({ status: 400 }), definitive: false },
    { name: 'a 429 with the same body', probe: probe({ status: 429 }), definitive: false },
    { name: 'a 500 with the same body', probe: probe({ status: 500 }), definitive: false },
    { name: 'a 200 with the same body', probe: probe({ status: 200 }), definitive: false },
    { name: 'a 302 with the same body', probe: probe({ status: 302 }), definitive: false },
    { name: 'text/html', probe: probe({ contentType: 'text/html; charset=UTF-8' }), definitive: false },
    { name: 'text/plain', probe: probe({ contentType: 'text/plain' }), definitive: false },
    { name: 'a +json type', probe: probe({ contentType: 'application/problem+json' }), definitive: false },
    { name: 'a list of types', probe: probe({ contentType: 'application/json, text/html' }), definitive: false },
    { name: 'no content type', probe: probe({ contentType: null }), definitive: false },
    { name: 'no body (it was not complete or was not read)', probe: probe({ bodyText: null }), definitive: false },
    { name: 'an empty body', probe: probe({ bodyText: '' }), definitive: false },
    { name: 'a body that is not JSON', probe: probe({ bodyText: '<html>not found</html>' }), definitive: false },
    { name: 'truncated JSON', probe: probe({ bodyText: REAL_BODY.slice(0, 40) }), definitive: false },
    { name: 'a JSON array', probe: probe({ bodyText: '[{"type":"not_found"}]' }), definitive: false },
    { name: 'JSON null', probe: probe({ bodyText: 'null' }), definitive: false },
    { name: 'another type', probe: probe({ bodyText: fixture('synthetic-detail-404-type-other.json') }), definitive: false },
    { name: 'no type', probe: probe({ bodyText: fixture('synthetic-detail-404-other-shape.json') }), definitive: false },
    { name: 'the type in another case', probe: probe({ bodyText: '{"type":"Not_Found"}' }), definitive: false },
    { name: 'the type with white space', probe: probe({ bodyText: '{"type":" not_found"}' }), definitive: false },
    { name: 'the type not a string', probe: probe({ bodyText: '{"type":["not_found"]}' }), definitive: false },
    { name: 'a body of exactly the probe limit', probe: probe({ bodyText: `{"type":"not_found","pad":"${'x'.repeat(PROBE_BODY_LIMIT - 30)}"}`.padEnd(PROBE_BODY_LIMIT, ' ') }), definitive: true },
    { name: 'a body one character over the probe limit (never judged by halves)', probe: probe({ bodyText: `{"type":"not_found","pad":"${'x'.repeat(PROBE_BODY_LIMIT)}"}` }), definitive: false },
    { name: 'the stock HTML 404 of a proxy', probe: probe({ contentType: 'text/html', bodyText: fixture('synthetic-404-generic.html') }), definitive: false },
  ];

  test.each(CASES)('$name: $definitive', ({ probe: input, definitive }) => {
    expect(isDefinitiveJobNotFound(input)).toBe(definitive);
  });

  test('the board-level rule is false for every one of these probes, whatever they say', () => {
    for (const { probe: input } of CASES) expect(isDefinitiveNotFound(input)).toBe(false);
  });
});
