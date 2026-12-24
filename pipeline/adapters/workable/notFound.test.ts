// Row D26a-5: what counts as Workable's own "no such board" (the list) and "no such job" (the detail). One line per condition; the whole rule is a table in `notFound.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveJobNotFound, isDefinitiveNotFound, NOT_FOUND_RULES, PROBE_BODY_LIMIT } from './notFound.ts';
import { ORIGIN_HEADERS } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

/** Parses a recorded `*.headers.txt` (status line, then `name: value`) into the bits the rule reads. */
function recorded(headersFile: string, bodyFile: string): { status: number; contentType: string | null; bodyText: string; headers: Headers } {
  const lines = fixture(headersFile).split('\n');
  const headers = new Headers();
  for (const line of lines.slice(1)) {
    const at = line.indexOf(':');
    if (at > 0) headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  return { status: Number(lines[0].split(' ')[1]), contentType: headers.get('content-type'), bodyText: fixture(bodyFile), headers };
}

const REAL_LIST_404 = recorded('real-list-404.headers.txt', 'real-list-404.txt');
const REAL_DETAIL_404 = recorded('real-detail-404.headers.txt', 'real-detail-404.txt');

const ORIGIN = new Headers(Object.entries(ORIGIN_HEADERS));
const probe = (change: Partial<NotFoundProbe> & { headers?: Headers | undefined } = {}, body = 'Not Found'): NotFoundProbe => ({
  status: 404,
  contentType: 'text/plain; charset=utf-8',
  bodyText: body,
  headers: ORIGIN,
  ...change,
});
const without = (name: string): Headers => {
  const headers = new Headers(ORIGIN);
  headers.delete(name);
  return headers;
};
const withValue = (name: string, value: string): Headers => {
  const headers = new Headers(ORIGIN);
  headers.set(name, value);
  return headers;
};

describe('the real answers, headers included', () => {
  test('the recorded headers carry the three origin headers', () => {
    for (const real of [REAL_LIST_404, REAL_DETAIL_404]) {
      expect(real.status).toBe(404);
      expect(real.headers.get('x-sv')).toMatch(/^[0-9a-f]{64}$/);
      expect(real.headers.get('x-kb')).not.toBeNull();
      expect(real.headers.get('x-ts')).not.toBeNull();
    }
    expect(Buffer.byteLength(REAL_LIST_404.bodyText)).toBe(9);
    expect(Buffer.byteLength(REAL_DETAIL_404.bodyText)).toBe(13);
  });

  test('the real list 404 is definitive for the list, and not for a job; the real detail 404 is the reverse', () => {
    expect(isDefinitiveNotFound(REAL_LIST_404)).toBe(true);
    expect(isDefinitiveJobNotFound(REAL_LIST_404)).toBe(false);
    expect(isDefinitiveJobNotFound(REAL_DETAIL_404)).toBe(true);
    expect(isDefinitiveNotFound(REAL_DETAIL_404)).toBe(false);
  });
});

const CASES: [string, NotFoundProbe, boolean][] = [
  ['the capture', probe(), true],
  ['the media type in upper case, with a charset', probe({ contentType: 'TEXT/PLAIN; charset=UTF-8' }), true],
  ['the media type with no parameter', probe({ contentType: 'text/plain' }), true],
  ['the media type with spaces around it', probe({ contentType: ' text/plain ;charset=utf-8' }), true],
  ['status 200', probe({ status: 200 }), false],
  ['status 403', probe({ status: 403 }), false],
  ['status 410', probe({ status: 410 }), false],
  ['status 500', probe({ status: 500 }), false],
  ['status 429', probe({ status: 429 }), false],
  ['status 401', probe({ status: 401 }), false],
  ['no content type', probe({ contentType: null }), false],
  ['JSON', probe({ contentType: 'application/json' }), false],
  ['HTML', probe({ contentType: 'text/html; charset=utf-8' }), false],
  ['a media type that only starts like it (text/plainish)', probe({ contentType: 'text/plainish' }), false],
  ['a media type that only contains it', probe({ contentType: 'application/x-text/plain' }), false],
  ['a list of types', probe({ contentType: 'text/plain, text/html' }), false],
  ['a list of types with the right one second', probe({ contentType: 'text/html, text/plain' }), false],
  ['no body', probe({ bodyText: null }), false],
  ['an empty body', probe({}, ''), false],
  ['the body in lower case', probe({}, 'not found'), false],
  ['the body with a trailing newline', probe({}, 'Not Found\n'), false],
  ['the body with a trailing space', probe({}, 'Not Found '), false],
  ['the body with a leading BOM', probe({}, '\uFEFFNot Found'), false],
  ['the body of the detail answer', probe({}, 'Job not found'), false],
  ['the body twice', probe({}, 'Not FoundNot Found'), false],
  ['a longer sentence', probe({}, 'Not Found: no such company'), false],
  ['a JSON body', probe({}, '{"error":"Not Found"}'), false],
  ['an HTML 404', probe({ contentType: 'text/html' }, '<html><title>404 Not Found</title></html>'), false],
  ['a huge body that starts right', probe({}, `Not Found${' '.repeat(PROBE_BODY_LIMIT)}`), false],
  ['no headers handed over', probe({ headers: undefined }), false],
  ['no x-sv', probe({ headers: without('x-sv') }), false],
  ['no x-kb', probe({ headers: without('x-kb') }), false],
  ['no x-ts', probe({ headers: without('x-ts') }), false],
  ['an empty x-kb', probe({ headers: withValue('x-kb', ' ') }), false],
  ['an empty x-ts', probe({ headers: withValue('x-ts', '') }), false],
  ['x-sv too short', probe({ headers: withValue('x-sv', 'ab'.repeat(31)) }), false],
  ['x-sv too long', probe({ headers: withValue('x-sv', 'ab'.repeat(33)) }), false],
  ['x-sv not hex', probe({ headers: withValue('x-sv', 'g'.repeat(64)) }), false],
  ['x-sv in upper case', probe({ headers: withValue('x-sv', 'AB'.repeat(32)) }), false],
  ['x-sv with a space inside', probe({ headers: withValue('x-sv', `${'a'.repeat(32)} ${'b'.repeat(31)}`) }), false],
  ['another x-sv of the right shape (only the shape is tested, never the value)', probe({ headers: withValue('x-sv', '0'.repeat(64)) }), true],
  ['x-sv with spaces around it', probe({ headers: withValue('x-sv', `  ${'a'.repeat(64)}  `) }), true],
  ['a different x-kb and x-ts value', probe({ headers: new Headers({ ...ORIGIN_HEADERS, 'x-kb': 'true', 'x-ts': '1234' }) }), true],
  ['another server header (only the three names count; `server: cloudflare` is shared)', probe({ headers: new Headers({ ...ORIGIN_HEADERS, server: 'nginx' }) }), true],
  ['the three headers and no server at all', probe({ headers: without('server') }), true],
  ['server cloudflare ALONE is no evidence', probe({ headers: new Headers({ server: 'cloudflare' }) }), false],
];

describe('isDefinitiveNotFound (the list: an unknown slug)', () => {
  test.each(CASES)('%s', (_name, input, expected) => {
    expect(isDefinitiveNotFound(input)).toBe(expected);
  });

  test('a body of exactly the probe limit that is not the sentence is false; the cap itself is 2,000', () => {
    expect(PROBE_BODY_LIMIT).toBe(2_000);
    expect(isDefinitiveNotFound(probe({}, 'x'.repeat(PROBE_BODY_LIMIT)))).toBe(false);
    expect(isDefinitiveNotFound(probe({}, 'x'.repeat(PROBE_BODY_LIMIT + 1)))).toBe(false);
  });
});

describe('isDefinitiveJobNotFound (the detail: an unknown shortcode)', () => {
  /** The same table with the detail sentence: the cells that carried the list sentence carry the detail one and keep their verdict; the cell that already had it is true; every other cell is false. */
  const DETAIL_CASES: [string, NotFoundProbe, boolean][] = CASES.map(([name, input, expected]) => {
    if (input.bodyText === 'Not Found') return [name, { ...input, bodyText: 'Job not found' }, expected];
    return [name, input, input.bodyText === 'Job not found'];
  });

  test.each(DETAIL_CASES)('%s', (_name, input, expected) => {
    expect(isDefinitiveJobNotFound(input)).toBe(expected);
  });

  const BODIES: [string, string, boolean][] = [
    ['the capture', 'Job not found', true],
    ['another case', 'job not found', false],
    ['the list sentence', 'Not Found', false],
    ['a trailing newline', 'Job not found\n', false],
    ['a longer sentence', 'Job not found.', false],
    ['the sentence twice', 'Job not foundJob not found', false],
  ];
  test.each(BODIES)('the body: %s', (_name, body, expected) => {
    expect(isDefinitiveJobNotFound(probe({}, body))).toBe(expected);
  });
});

describe('the rule is one table', () => {
  test('status, media type and body per kind, and the three origin headers', () => {
    expect(NOT_FOUND_RULES.list).toEqual({ status: 404, mediaType: 'text/plain', body: 'Not Found' });
    expect(NOT_FOUND_RULES.detail).toEqual({ status: 404, mediaType: 'text/plain', body: 'Job not found' });
    expect(NOT_FOUND_RULES.originHeaders.map((header) => header.name)).toEqual(['x-sv', 'x-kb', 'x-ts']);
  });
});
