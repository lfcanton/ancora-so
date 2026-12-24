import { describe, expect, test } from 'vitest';
import { REMOTE_REGIONS, SENIORITIES, WORK_MODES } from '../../pipeline/fields/types.ts';
import { LANGUAGES } from '../../pipeline/classifier/types.ts';
import { ROLES } from '../../lib/taxonomy.ts';
import { canonicalJson, isSyntheticRef, labelSchema, looksLikeUrl, partialLabelSchema, prelabelLineSchema, recordSchema, refKey, refKindOf, ROLE_KEYS } from './schema.ts';
import { makeRecord } from './testing/fixtures.ts';

const accepts = (value: unknown) => recordSchema.safeParse(value).success;
const messages = (value: unknown) => {
  const result = recordSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('the gold record schema', () => {
  test('accepts the fixtures: a dev record from the recorded corpus and a test record that is fresh', () => {
    expect(accepts(makeRecord(1, 'dev'))).toBe(true);
    expect(accepts(makeRecord(2, 'test'))).toBe(true);
  });

  test('accepts every label value of the closed lists, "none", "not_stated" and null; the optional AC-Q3b fields may be absent or present', () => {
    for (const role of [...ROLES.map((item) => item.key), 'none', null]) expect(accepts(makeRecord(1, 'dev', { label: { role, seniority: null, workMode: null, remoteRegion: null } })), String(role)).toBe(true);
    for (const seniority of [...SENIORITIES, 'not_stated']) expect(labelSchema.safeParse({ role: null, seniority, workMode: null, remoteRegion: null }).success, seniority).toBe(true);
    for (const workMode of [...WORK_MODES, 'not_stated']) expect(labelSchema.safeParse({ role: null, seniority: null, workMode, remoteRegion: null }).success, workMode).toBe(true);
    for (const remoteRegion of [...REMOTE_REGIONS, 'not_stated']) expect(labelSchema.safeParse({ role: null, seniority: null, workMode: null, remoteRegion }).success, remoteRegion).toBe(true);
    const extras = { role: 'product', seniority: 'senior', workMode: 'remote', remoteRegion: 'eu', track: 'ic', industry: 'fintech', facts: { visa: true, tools: ['figma'] }, tags: ['b2b'], remoteCountries: ['DE', 'FR'] };
    expect(labelSchema.safeParse(extras).success).toBe(true);
    for (const language of LANGUAGES) expect(accepts(makeRecord(1, 'dev', { languageHint: language })), language).toBe(true);
  });

  test('rejects an unknown role, seniority, work mode, region, language, track and country code', () => {
    const base = { role: null, seniority: null, workMode: null, remoteRegion: null };
    expect(accepts(makeRecord(1, 'dev', { label: { ...base, role: 'wizard' } }))).toBe(false);
    expect(messages(makeRecord(1, 'dev', { label: { ...base, role: 'wizard' } })).join()).toContain('label.role');
    expect(labelSchema.safeParse({ ...base, seniority: 'god' }).success).toBe(false);
    expect(labelSchema.safeParse({ ...base, workMode: 'sometimes' }).success).toBe(false);
    expect(labelSchema.safeParse({ ...base, remoteRegion: 'mars' }).success).toBe(false);
    expect(labelSchema.safeParse({ ...base, track: 'cto' }).success).toBe(false);
    expect(labelSchema.safeParse({ ...base, remoteCountries: ['de'] }).success).toBe(false);
    expect(accepts(makeRecord(1, 'dev', { languageHint: 'tlh' as never }))).toBe(false);
    expect(labelSchema.safeParse({ role: null }).success).toBe(false); // the four AC-Q3 keys must be present
  });

  test('rejects a URL in any field (title, location, notes, ref, a fact, a pre-label)', () => {
    const cases: Record<string, unknown> = {
      title: makeRecord(1, 'dev', { title: 'Designer https://example.com/jobs/1' }),
      www: makeRecord(1, 'dev', { location: 'see www.example.com' }),
      mailto: makeRecord(1, 'dev', { notes: 'mail mailto:a@b.co' }),
      bareDomain: makeRecord(1, 'dev', { department: 'example.com/careers' }),
      ref: makeRecord(1, 'dev', { ref: { ats: 'greenhouse', board: 'acme', externalId: 'https://x.io/1' } }),
      fact: makeRecord(1, 'dev', { label: { role: null, seniority: null, workMode: null, remoteRegion: null, facts: { link: 'https://x.io' } } }),
      prelabel: makeRecord(1, 'dev', { prelabels: [{ by: 'https://x.io', label: {} }] }),
    };
    for (const [name, value] of Object.entries(cases)) expect(messages(value).join(' '), name).toContain('URL');
    expect(looksLikeUrl('Product Designer (Remote // EU)')).toBe(false);
    expect(looksLikeUrl('Designer, UX.Research')).toBe(false);
  });

  test('rejects notes over 200 characters (a description does not belong here) and control characters', () => {
    expect(accepts(makeRecord(1, 'dev', { notes: 'x'.repeat(200) }))).toBe(true);
    expect(accepts(makeRecord(1, 'dev', { notes: 'x'.repeat(201) }))).toBe(false);
    expect(accepts(makeRecord(1, 'dev', { title: 'a\nb' }))).toBe(false);
  });

  test('rejects a bad id and an extra key', () => {
    for (const id of ['g001', 'g00001', 'G0001', 'x0001', '0001', '']) expect(accepts(makeRecord(1, 'dev', { id })), id).toBe(false);
    expect(accepts({ ...makeRecord(1, 'dev'), url: 'x' })).toBe(false);
    expect(accepts({ ...makeRecord(1, 'dev'), description: 'x' })).toBe(false);
  });

  test('rejects a contaminated record in test, a recorded-corpus record that is not contaminated, and a recorded-corpus record in test', () => {
    expect(messages(makeRecord(1, 'test', { contaminated: true })).join(' ')).toContain('contaminated record may only be in dev');
    expect(accepts(makeRecord(1, 'test', { source: 'recorded-corpus', contaminated: true }))).toBe(false);
    expect(messages(makeRecord(1, 'dev', { contaminated: false })).join(' ')).toContain('contaminated');
    expect(accepts(makeRecord(1, 'dev', { source: 'fresh', contaminated: true }))).toBe(true); // a fresh posting may still be contaminated (dev only)
  });

  test('a pre-label line names an id, a labeller and any subset of the labels', () => {
    expect(prelabelLineSchema.safeParse({ id: 'g0001', by: 'labeller-a', label: { role: 'product' } }).success).toBe(true);
    expect(prelabelLineSchema.safeParse({ id: 'g0001', by: '', label: {} }).success).toBe(false);
    expect(prelabelLineSchema.safeParse({ id: 'g1', by: 'a', label: {} }).success).toBe(false);
    expect(prelabelLineSchema.safeParse({ id: 'g0001', by: 'a', label: { role: 'wizard' } }).success).toBe(false);
  });

  describe('no description text in a public file (D11a-2)', () => {
    const base = { role: null, seniority: null, workMode: null, remoteRegion: null };
    const description = 'We are looking for a designer who will own the whole onboarding journey of our mobile app.'; // 91 characters

    test('every free label string is at most 80 characters, an array holds at most 12 items, a facts object at most 12 keys', () => {
      expect(labelSchema.safeParse({ ...base, industry: 'x'.repeat(80) }).success).toBe(true);
      expect(labelSchema.safeParse({ ...base, industry: 'x'.repeat(81) }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, industry: description }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, tags: [description] }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, tags: Array.from({ length: 12 }, (_, n) => `t${n}`) }).success).toBe(true);
      expect(labelSchema.safeParse({ ...base, tags: Array.from({ length: 13 }, (_, n) => `t${n}`) }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, remoteCountries: Array.from({ length: 13 }, () => 'DE') }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, facts: { visa: description } }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, facts: { tools: Array.from({ length: 13 }, (_, n) => `t${n}`) } }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, facts: Object.fromEntries(Array.from({ length: 13 }, (_, n) => [`k${n}`, true])) }).success).toBe(false);
      expect(labelSchema.safeParse({ ...base, facts: { visa: true, tools: ['figma', 'sketch'], years: 5 } }).success).toBe(true);
    });

    test('the whole serialised label is at most 600 characters, for a label and for a pre-label alike', () => {
      const wide = { tags: Array.from({ length: 12 }, () => 'x'.repeat(60)), industry: 'y'.repeat(80) }; // 12 x 60 + 80 is over 600
      expect(labelSchema.safeParse({ ...base, ...wide }).success).toBe(false);
      expect(partialLabelSchema.safeParse(wide).success).toBe(false);
      expect(partialLabelSchema.safeParse({ tags: Array.from({ length: 12 }, () => 'x'.repeat(40)) }).success).toBe(true); // 12 x 40 is under 600
    });

    test('a pre-label goes through the same bounds and the same URL rule; a pre-label of the probe (20 facts of 100 characters) is rejected', () => {
      const probe = { facts: Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`fact${n}`, 'd'.repeat(100)])), tags: Array.from({ length: 20 }, () => 'e'.repeat(40)), industry: 'f'.repeat(80) };
      expect(JSON.stringify(probe).length).toBeGreaterThan(2000);
      expect(partialLabelSchema.safeParse(probe).success).toBe(false);
      expect(prelabelLineSchema.safeParse({ id: 'g0001', by: 'a', label: probe }).success).toBe(false);
      expect(recordSchema.safeParse(makeRecord(1, 'dev', { prelabels: [{ by: 'a', label: probe as never }] })).success).toBe(false);
      expect(partialLabelSchema.safeParse({ industry: 'see https://example.com/a' }).success).toBe(false);
      expect(messages(makeRecord(1, 'dev', { prelabels: [{ by: 'a', label: { tags: ['https://example.com/a'] } }] })).join(' ')).toContain('URL');
    });

    test('a whole serialised record line over 4,000 characters fails', () => {
      const wide = Array.from({ length: 10 }, (_, n) => ({ by: `labeller-${n}`, label: { tags: Array.from({ length: 12 }, () => 'z'.repeat(40)) } }));
      const record = makeRecord(1, 'dev', { prelabels: wide });
      expect(JSON.stringify(record).length).toBeGreaterThan(4000);
      expect(messages(record).join(' ')).toContain('serialised record');
      expect(accepts(makeRecord(1, 'dev', { prelabels: wide.slice(0, 2) }))).toBe(true);
    });
  });

  test('refKind: a fixture-made id or slug is synthetic, never in test, and must match the ref (D11a-4)', () => {
    expect(isSyntheticRef({ ats: 'lever', board: 'acme', externalId: 'title-12' })).toBe(true);
    expect(isSyntheticRef({ ats: 'lever', board: 'lever-board', externalId: '9f2a' })).toBe(true);
    expect(refKindOf({ ats: 'lever', board: 'palantir', externalId: '9f2a1c' })).toBe('real');
    const synthetic = { ats: 'greenhouse', board: 'greenhouse-board', externalId: 'title-3' };
    expect(accepts(makeRecord(1, 'dev', { ref: synthetic, refKind: 'synthetic' }))).toBe(true);
    expect(messages(makeRecord(1, 'dev', { ref: synthetic, refKind: 'real' })).join(' ')).toContain('refKind does not match');
    expect(messages(makeRecord(1, 'dev', { refKind: 'synthetic' })).join(' ')).toContain('refKind does not match');
    expect(messages(makeRecord(1, 'test', { ref: synthetic, refKind: 'synthetic' })).join(' ')).toContain('synthetic ref');
  });

  test('refKey and canonicalJson are unambiguous and stable', () => {
    expect(refKey({ ats: 'a', board: 'b', externalId: 'c' })).toBe('["a","b","c"]');
    expect(refKey({ ats: 'a', board: 'b,c', externalId: 'd' })).not.toBe(refKey({ ats: 'a', board: 'b', externalId: 'c,d' }));
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
    expect(ROLE_KEYS).toEqual(ROLES.map((role) => role.key));
  });
});
