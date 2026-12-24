// Row D26d, D26d-4: Workday NEVER reports a definitive not-found (weak, secondary-sourced evidence: a gone board is never fetched again).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const JSON_TYPE = 'application/json; charset=utf-8';

describe('isDefinitiveNotFound is false for every answer', () => {
  const cases: readonly { readonly name: string; readonly probe: Parameters<typeof isDefinitiveNotFound>[0] }[] = [
    { name: 'a JSON 404 (the invented body)', probe: { status: 404, contentType: JSON_TYPE, bodyText: fixture('json-404.json') } },
    { name: 'a JSON 422 (the invented body)', probe: { status: 422, contentType: JSON_TYPE, bodyText: fixture('json-422.json') } },
    { name: 'a generic validation error under 422', probe: { status: 422, contentType: JSON_TYPE, bodyText: '{"errorCode":"HTTP_422","message":"Invalid request"}' } },
    { name: 'a JSON 404 of any JSON value', probe: { status: 404, contentType: 'application/json', bodyText: '[]' } },
    { name: 'an empty JSON object', probe: { status: 404, contentType: 'application/json', bodyText: '{}' } },
    { name: 'an HTML 404', probe: { status: 404, contentType: 'text/html', bodyText: fixture('html-404.html') } },
    { name: 'a 404 with no body read', probe: { status: 404, contentType: JSON_TYPE, bodyText: null } },
    { name: '410', probe: { status: 410, contentType: JSON_TYPE, bodyText: '{}' } },
    { name: '403', probe: { status: 403, contentType: JSON_TYPE, bodyText: '{}' } },
    { name: '200', probe: { status: 200, contentType: JSON_TYPE, bodyText: '{}' } },
    { name: 'a probe with every header handed over', probe: { status: 404, contentType: JSON_TYPE, bodyText: '{}', headers: new Headers({ server: 'cloudflare' }) } },
  ];

  test.each(cases)('$name', ({ probe }) => {
    expect(isDefinitiveNotFound(probe)).toBe(false);
  });

  test('the probe cap stays one named number', () => {
    expect(PROBE_BODY_LIMIT).toBe(4_000);
  });
});
