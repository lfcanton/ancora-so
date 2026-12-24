// Row D26d, W-AC3: what counts as a bot challenge (and what does not). Pure.
import { describe, expect, test } from 'vitest';
import { challengeSign, CHALLENGE_SIGNS, looksLikeMarkup } from './challenge.ts';

const facts = (status: number, headers: Record<string, string> = {}, bodyText: string | null = null) => ({
  status,
  header: (name: string) => headers[name.toLowerCase()] ?? null,
  bodyText,
});

describe('challengeSign', () => {
  const challenges: readonly { readonly name: string; readonly facts: ReturnType<typeof facts> }[] = [
    { name: '429 with cf-mitigated: challenge (the real one, seen on a tenant)', facts: facts(429, { 'cf-mitigated': 'challenge' }) },
    { name: '429 with cf-mitigated of ANY value', facts: facts(429, { 'cf-mitigated': 'block' }) },
    { name: '429 with an EMPTY cf-mitigated header (present, any value)', facts: facts(429, { 'cf-mitigated': '' }) },
    { name: 'cf-mitigated on a 403', facts: facts(403, { 'cf-mitigated': 'challenge' }) },
    { name: 'cf-mitigated on a 503', facts: facts(503, { 'cf-mitigated': 'challenge' }) },
    { name: 'cf-mitigated on a 200 (a mitigation is a mitigation)', facts: facts(200, { 'cf-mitigated': 'challenge', 'content-type': 'application/json' }, '{}') },
    { name: 'a 403', facts: facts(403) },
    { name: 'a 403 with a JSON body', facts: facts(403, { 'content-type': 'application/json' }, '{"error":"forbidden"}') },
    { name: 'a 200 under text/html', facts: facts(200, { 'content-type': 'text/html; charset=UTF-8' }, '<html></html>') },
    { name: 'a 200 under application/xhtml+xml', facts: facts(200, { 'content-type': 'application/xhtml+xml' }, '<html/>') },
    { name: 'a 200 under text/html with a body that is JSON-looking (the type says HTML)', facts: facts(200, { 'content-type': 'text/html' }, '{"total":0}') },
    { name: 'a 200 under a JSON content type whose body is an HTML page', facts: facts(200, { 'content-type': 'application/json' }, '<!DOCTYPE html><html>Just a moment...</html>') },
    { name: 'a 200 under a JSON content type whose body is HTML after white space', facts: facts(200, { 'content-type': 'application/json' }, '\n  \t<html>') },
  ];

  test.each(challenges)('$name is a challenge, named without a value', ({ facts: given }) => {
    const sign = challengeSign(given);
    expect(sign).not.toBeNull();
    expect(sign).not.toMatch(/Just a moment|<html/i);
  });

  const notChallenges: readonly { readonly name: string; readonly facts: ReturnType<typeof facts> }[] = [
    { name: '429 WITHOUT cf-mitigated (the ordinary rate limit)', facts: facts(429, { 'retry-after': '60' }) },
    { name: '429 with no header at all', facts: facts(429) },
    { name: '503 with Retry-After', facts: facts(503, { 'retry-after': '120' }) },
    { name: '500', facts: facts(500, { 'content-type': 'text/html' }, '<html>error</html>') },
    { name: '404 under text/html (an HTML 404 is not a challenge)', facts: facts(404, { 'content-type': 'text/html' }, '<html>') },
    { name: '404 and 422 JSON', facts: facts(422, { 'content-type': 'application/json' }, '{}') },
    { name: 'a 200 JSON body', facts: facts(200, { 'content-type': 'application/json' }, '{"total":0,"jobPostings":[]}') },
    { name: 'a 200 JSON body of the WRONG shape (a schema change, not a challenge)', facts: facts(200, { 'content-type': 'application/json' }, '{"error":"unexpected"}') },
    { name: 'a 200 under text/plain (malformed, not a challenge)', facts: facts(200, { 'content-type': 'text/plain' }, 'hello') },
    { name: 'a 200 with no content type and no body read', facts: facts(200) },
    { name: 'a 200 JSON body that merely contains a < later', facts: facts(200, { 'content-type': 'application/json' }, '{"a":"<b>"}') },
  ];

  test.each(notChallenges)('$name is not a challenge', ({ facts: given }) => {
    expect(challengeSign(given)).toBeNull();
  });

  test('looksLikeMarkup', () => {
    expect(looksLikeMarkup('<html>')).toBe(true);
    expect(looksLikeMarkup('  \n<!doctype html>')).toBe(true);
    expect(looksLikeMarkup('{"a":1}')).toBe(false);
    expect(looksLikeMarkup('')).toBe(false);
    expect(looksLikeMarkup('x<')).toBe(false);
  });

  test('the signs are a one-line table', () => {
    expect([...CHALLENGE_SIGNS]).toEqual(['cf-mitigated header', 'status 403', 'HTML where JSON was expected']);
  });
});
