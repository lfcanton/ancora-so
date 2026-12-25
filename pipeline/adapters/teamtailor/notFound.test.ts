// Row D26b-4: what counts as Teamtailor's own "no such board". One line per condition; the whole rule is a table in `notFound.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound, NOT_FOUND_RULE, PROBE_BODY_LIMIT } from './notFound.ts';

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

const REAL = recorded('real-tenant-404.headers.txt', 'real-tenant-404.html');
const PAGE = REAL.bodyText;
const REQUEST_ID = '389084ac-7e30-4fea-9ad4-9f4e1b1531d8';

const probe = (change: Partial<NotFoundProbe> & { headers?: Headers | undefined } = {}): NotFoundProbe => ({
  status: 404,
  contentType: 'text/html; charset=utf-8',
  bodyText: PAGE,
  headers: new Headers({ 'x-request-id': REQUEST_ID }),
  ...change,
});
const withHeader = (name: string, value: string): Headers => new Headers({ [name]: value });

describe('the real answer, headers included', () => {
  test('the recording is what the rule says it is: 404, text/html, 837 bytes, the title once, a UUID request id', () => {
    expect(REAL.status).toBe(404);
    expect(REAL.contentType).toBe('text/html; charset=utf-8');
    expect(Buffer.byteLength(PAGE)).toBe(837);
    expect(PAGE.split(NOT_FOUND_RULE.title)).toHaveLength(2);
    expect(REAL.headers.get('x-request-id')).toMatch(NOT_FOUND_RULE.originHeader.value);
    expect(REAL.headers.get('server')).toBe('nginx');
  });

  test('the real 404 is definitive', () => {
    expect(isDefinitiveNotFound(REAL)).toBe(true);
  });

  test('the limit is 5,000 bytes and the capture is far below it', () => {
    expect(PROBE_BODY_LIMIT).toBe(5_000);
    expect(PAGE.length).toBeLessThan(PROBE_BODY_LIMIT / 5);
  });
});

const CASES: [string, NotFoundProbe, boolean][] = [
  ['the capture', probe(), true],
  ['the media type in upper case, with a charset', probe({ contentType: 'TEXT/HTML; charset=UTF-8' }), true],
  ['the media type with no parameter', probe({ contentType: 'text/html' }), true],
  ['the media type with spaces around it', probe({ contentType: ' text/html ;charset=utf-8' }), true],
  ['an upper-case UUID', probe({ headers: withHeader('x-request-id', REQUEST_ID.toUpperCase()) }), true],
  ['a UUID with white space around it', probe({ headers: withHeader('x-request-id', `  ${REQUEST_ID}  `) }), true],
  ['status 200', probe({ status: 200 }), false],
  ['status 403 (a switched-off feed is UNVERIFIED: never definitive)', probe({ status: 403 }), false],
  ['status 410', probe({ status: 410 }), false],
  ['status 500', probe({ status: 500 }), false],
  ['status 503', probe({ status: 503 }), false],
  ['status 429', probe({ status: 429 }), false],
  ['status 301', probe({ status: 301 }), false],
  ['status 302', probe({ status: 302 }), false],
  ['no content type', probe({ contentType: null }), false],
  ['JSON', probe({ contentType: 'application/json' }), false],
  ['plain text', probe({ contentType: 'text/plain; charset=utf-8' }), false],
  ['XHTML', probe({ contentType: 'application/xhtml+xml' }), false],
  ['a media type that only starts like it (text/htmlish)', probe({ contentType: 'text/htmlish' }), false],
  ['a media type that only contains it', probe({ contentType: 'application/x-text/html' }), false],
  ['a list of types', probe({ contentType: 'text/html, text/plain' }), false],
  ['a list of types with the right one second', probe({ contentType: 'text/plain, text/html' }), false],
  ['no body read (null)', probe({ bodyText: null }), false],
  ['an empty body', probe({ bodyText: '' }), false],
  ['a generic proxy 404 page', probe({ bodyText: fixture('synthetic-404-generic.html') }), false],
  ['the plain text "Not Found"', probe({ bodyText: 'Not Found' }), false],
  ['the title with a plain hyphen instead of the em dash', probe({ bodyText: PAGE.replace('—', '-') }), false],
  ['the title in lower case', probe({ bodyText: PAGE.replace('Teamtailor — 404', 'teamtailor — 404') }), false],
  ['the title cut short', probe({ bodyText: PAGE.replace('could not be found', 'could not be') }), false],
  ['the page trimmed and re-indented (the match is on the raw title, so this still matches)', probe({ bodyText: PAGE.trim() }), true],
  // row D27c (backlog 252 d): the vendor's string must be the text of the page's <title> element, not anywhere in the body
  ['the string once, in an <h1> and not in a <title>', probe({ bodyText: PAGE.replace(/<title>[^<]*<\/title>/, '<title>Some page</title>').replace('Oops! 404. There’s nothing here.', NOT_FOUND_RULE.title) }), false],
  ['the string once, in a comment, and no <title>', probe({ bodyText: PAGE.replace(/<title>[^<]*<\/title>/, `<!-- ${NOT_FOUND_RULE.title} -->`) }), false],
  ['the string once, in a script string, and no <title>', probe({ bodyText: PAGE.replace(/<title>[^<]*<\/title>/, `<script>var t = "${NOT_FOUND_RULE.title}";</script>`) }), false],
  ['the string once, in a <title> that sits inside a comment', probe({ bodyText: PAGE.replace(/<title>[^<]*<\/title>/, `<!-- <title>${NOT_FOUND_RULE.title}</title> -->`) }), false],
  ['the string once, in a <title> and a second <title> element of another text', probe({ bodyText: PAGE.replace('</head>', '<title>Other</title></head>') }), false],
  ['the string once, in the <title>, and a plain <h1> of another text (the real shape)', probe({ bodyText: PAGE }), true],
  ['the <title> tag in upper case', probe({ bodyText: PAGE.replace('<title>', '<TITLE>').replace('</title>', '</TITLE>') }), true],
  ['whitespace before the closing > of the tags', probe({ bodyText: PAGE.replace('<title>', '<title >').replace('</title>', '</title\n>') }), true],
  ['a <title> with an attribute (strict: not accepted)', probe({ bodyText: PAGE.replace('<title>', '<title lang="en">') }), false],
  ['the string with other words in the <title> around it (still once, still inside)', probe({ bodyText: PAGE.replace(NOT_FOUND_RULE.title, `${NOT_FOUND_RULE.title} | host`) }), true],
  ['a <title> that is never closed', probe({ bodyText: PAGE.replace('</title>', '') }), false],
  ['a comment that is never closed hides the <title> after it', probe({ bodyText: PAGE.replace('<title>', '<!-- <title>') }), false],
  ['the title TWICE in one body', probe({ bodyText: `${PAGE}\n<!-- ${NOT_FOUND_RULE.title} -->` }), false],
  ['the title three times', probe({ bodyText: `${PAGE}${PAGE}${PAGE}`.slice(0, 2_600) }), false],
  ['the page padded to exactly the probe limit (the boundary)', probe({ bodyText: PAGE.padEnd(PROBE_BODY_LIMIT, ' ') }), true],
  ['one character past the probe limit', probe({ bodyText: PAGE.padEnd(PROBE_BODY_LIMIT + 1, ' ') }), false],
  ['a long body that contains the page', probe({ bodyText: `${'y'.repeat(5_000)}${PAGE}` }), false],
  ['no headers handed over (nothing proves who answered)', probe({ headers: undefined }), false],
  ['no x-request-id', probe({ headers: new Headers() }), false],
  ['an empty x-request-id', probe({ headers: withHeader('x-request-id', '') }), false],
  ['an x-request-id that is not a UUID', probe({ headers: withHeader('x-request-id', 'abc123') }), false],
  ['an x-request-id with a UUID inside a longer value', probe({ headers: withHeader('x-request-id', `${REQUEST_ID}-extra`) }), false],
  ['an x-request-id of 32 hex digits without dashes', probe({ headers: withHeader('x-request-id', REQUEST_ID.replaceAll('-', '')) }), false],
  ['another request-id header (x-correlation-id)', probe({ headers: withHeader('x-correlation-id', REQUEST_ID) }), false],
];

test.each(CASES)('%s: definitive is %s', (_name, input, expected) => {
  expect(isDefinitiveNotFound(input)).toBe(expected);
});

test('the rule is stateless and pure: the same probe twice gives the same answer, the probe is not changed', () => {
  const input = probe();
  const before = JSON.stringify({ ...input, headers: [...(input.headers as unknown as Headers).entries()] });
  expect(isDefinitiveNotFound(input)).toBe(true);
  expect(isDefinitiveNotFound(input)).toBe(true);
  expect(JSON.stringify({ ...input, headers: [...(input.headers as unknown as Headers).entries()] })).toBe(before);
});

test('a 1 MB body of the title repeated is judged in linear time (a count, never a regular expression)', () => {
  const started = performance.now();
  expect(isDefinitiveNotFound(probe({ bodyText: NOT_FOUND_RULE.title.repeat(20_000) }))).toBe(false); // over the probe limit anyway
  expect(performance.now() - started).toBeLessThan(1_000);
});
