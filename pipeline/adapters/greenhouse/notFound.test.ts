// Row D7b: isDefinitiveNotFound. Only a 404 with the API's own JSON body counts toward `gone`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NotFoundProbe } from '../../core/adapter.ts';
import { isDefinitiveNotFound } from './notFound.ts';

const real = readFileSync(new URL('./fixtures/real-board-404.json', import.meta.url), 'utf8');
const generic = readFileSync(new URL('./fixtures/synthetic-generic-404.html', import.meta.url), 'utf8');

const JSON_TYPE = 'application/json';
const CASES: ReadonlyArray<readonly [string, NotFoundProbe, boolean]> = [
  ['the real 404 (as captured)', { status: 404, contentType: JSON_TYPE, bodyText: real }, true],
  ['the real 404 with a charset on the content type', { status: 404, contentType: 'application/json; charset=utf-8', bodyText: real }, true],
  ['the same body compact, content type in capitals', { status: 404, contentType: 'Application/JSON', bodyText: '{"status":404,"error":"Job not found"}' }, true],
  ['a 410 with the same body is not definitive', { status: 410, contentType: JSON_TYPE, bodyText: real }, false],
  ['a 200 with the same body', { status: 200, contentType: JSON_TYPE, bodyText: real }, false],
  ['a 500 with the same body', { status: 500, contentType: JSON_TYPE, bodyText: real }, false],
  ['a proxy 404 with an HTML body', { status: 404, contentType: 'text/html', bodyText: generic }, false],
  ['an HTML body served as JSON', { status: 404, contentType: JSON_TYPE, bodyText: generic }, false],
  ['a 404 with an empty body', { status: 404, contentType: JSON_TYPE, bodyText: '' }, false],
  ['a 404 whose body could not be read', { status: 404, contentType: JSON_TYPE, bodyText: null }, false],
  ['a 404 with no content type', { status: 404, contentType: null, bodyText: real }, false],
  ['a 404 with a text content type and the right body', { status: 404, contentType: 'text/plain', bodyText: real }, false],
  ['a comma-separated list of media types is not application/json (D8c-2)', { status: 404, contentType: 'application/json; charset=utf-8, text/html', bodyText: real }, false],
  ['other JSON', { status: 404, contentType: JSON_TYPE, bodyText: '{"message":"Not Found"}' }, false],
  ['the right error with the wrong status field', { status: 404, contentType: JSON_TYPE, bodyText: '{"status":410,"error":"Job not found"}' }, false],
  ['the right status with another error', { status: 404, contentType: JSON_TYPE, bodyText: '{"status":404,"error":"Not found"}' }, false],
  ['a status field that is a string', { status: 404, contentType: JSON_TYPE, bodyText: '{"status":"404","error":"Job not found"}' }, false],
  ['an array', { status: 404, contentType: JSON_TYPE, bodyText: '[{"status":404,"error":"Job not found"}]' }, false],
  ['null', { status: 404, contentType: JSON_TYPE, bodyText: 'null' }, false],
  ['a body cut in the middle', { status: 404, contentType: JSON_TYPE, bodyText: '{"status":404,"error":"Job no' }, false],
];

describe('isDefinitiveNotFound', () => {
  test.each(CASES)('%s', (_name, probe, expected) => {
    expect(isDefinitiveNotFound(probe)).toBe(expected);
  });
});
