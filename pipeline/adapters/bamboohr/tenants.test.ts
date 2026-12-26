// Row D28b, decision 1 (W-AC1 of the J124 conditions): the curated tenants file. The shape is proven here with zod, INDEPENDENTLY of the hand-written checker in `tenants.ts` (production code in pipeline/adapters
// may import no schema library), and the checker is proven fault by fault. The adapter's precondition throw is proven in `bamboohr.test.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { BAMBOOHR_DOMAIN, bamboohrHost, findTenant, parseTenants, RESERVED_LABELS, SLUG_PATTERN, TENANT_KEYS, TENANTS } from './tenants.ts';

const file: unknown = JSON.parse(readFileSync(new URL('./tenants.json', import.meta.url), 'utf8'));

const entrySchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
  company: z.string().min(1),
  checkedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  evidence: z.string().refine((value) => value.trim() !== '', 'evidence is blank'),
});

describe('tenants.json (W-AC1)', () => {
  test('the committed file has the shape of the brief (zod): a list of { slug, company, checkedAt, evidence }', () => {
    expect(() => z.array(entrySchema).parse(file)).not.toThrow();
  });

  test('every slug is a DNS label that is not one of the vendor\'s own, and no entry has an empty evidence', () => {
    for (const entry of z.array(entrySchema).parse(file)) {
      expect(entry.slug).toMatch(SLUG_PATTERN);
      expect(RESERVED_LABELS).not.toContain(entry.slug);
      expect(entry.evidence.trim().length).toBeGreaterThan(0);
    }
  });

  test('it is seeded with avolution ONLY (storyofams redirected and is not there), checked on 2026-12-25, with the evidence of research §2.1e S3j-2', () => {
    expect(file).toEqual([{ slug: 'avolution', company: 'Avolution', checkedAt: '2026-12-25', evidence: 'research §2.1e S3j-2: robots allow, live 200' }]);
    expect(TENANTS).toHaveLength(1);
    expect(JSON.stringify(file)).not.toMatch(/storyofams/i);
  });

  test('the loaded list is the file, frozen', () => {
    expect(TENANTS).toEqual(file);
    expect(Object.isFrozen(TENANTS)).toBe(true);
    expect(Object.isFrozen(TENANTS[0])).toBe(true);
  });

  test('the member list of the checker is the schema\'s', () => {
    expect([...TENANT_KEYS].sort()).toEqual(Object.keys(entrySchema.shape).sort());
  });
});

const GOOD = { slug: 'acme', company: 'Acme', checkedAt: '2026-12-25', evidence: 'seen by hand' };

describe('parseTenants: every fault is refused, naming the index and the member and never a value', () => {
  test('a good list is accepted and frozen', () => {
    const parsed = parseTenants([GOOD]);
    expect(parsed).toEqual([GOOD]);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  test('an empty list is a valid (and empty) list', () => {
    expect(parseTenants([])).toEqual([]);
  });

  const BAD_SLUG = 'tenants[0].slug is not a lower-case DNS label (1 to 63 letters, digits or "-") or is one of the vendor\'s own labels';
  test.each([
    { name: 'not an array', value: {}, message: 'tenants is not an array' },
    { name: 'an entry that is not an object', value: ['x'], message: 'tenants[0] is not an object' },
    { name: 'an array entry', value: [[]], message: 'tenants[0] is not an object' },
    { name: 'a null entry', value: [null], message: 'tenants[0] is not an object' },
    { name: 'an unknown member', value: [{ ...GOOD, notes: 'x' }], message: 'tenants[0] has the unknown member "notes"' },
    { name: 'a host member (the host is derived from the slug)', value: [{ ...GOOD, host: 'acme.bamboohr.com' }], message: 'tenants[0] has the unknown member "host"' },
    { name: 'a missing evidence', value: [{ ...GOOD, evidence: undefined }], message: 'tenants[0].evidence is not a non-blank string' },
    { name: 'an empty evidence', value: [{ ...GOOD, evidence: '' }], message: 'tenants[0].evidence is not a non-blank string' },
    { name: 'a blank evidence', value: [{ ...GOOD, evidence: '  \t ' }], message: 'tenants[0].evidence is not a non-blank string' },
    { name: 'a blank company', value: [{ ...GOOD, company: ' ' }], message: 'tenants[0].company is not a non-blank string' },
    { name: 'a numeric slug', value: [{ ...GOOD, slug: 5 }], message: 'tenants[0].slug is not a non-blank string' },
    { name: 'an upper-case slug', value: [{ ...GOOD, slug: 'Acme' }], message: BAD_SLUG },
    { name: 'a slug with a dot (it would change the host)', value: [{ ...GOOD, slug: 'acme.evil' }], message: BAD_SLUG },
    { name: 'a slug with a slash', value: [{ ...GOOD, slug: 'a/b' }], message: BAD_SLUG },
    { name: 'a slug with an underscore', value: [{ ...GOOD, slug: 'a_b' }], message: BAD_SLUG },
    { name: 'a slug that starts with a hyphen', value: [{ ...GOOD, slug: '-acme' }], message: BAD_SLUG },
    { name: 'a slug of 64 characters', value: [{ ...GOOD, slug: 'a'.repeat(64) }], message: BAD_SLUG },
    { name: 'a vendor label: www', value: [{ ...GOOD, slug: 'www' }], message: BAD_SLUG },
    { name: 'a vendor label: api', value: [{ ...GOOD, slug: 'api' }], message: BAD_SLUG },
    { name: 'a vendor label: documentation', value: [{ ...GOOD, slug: 'documentation' }], message: BAD_SLUG },
    { name: 'a checkedAt that is not a day', value: [{ ...GOOD, checkedAt: '25/12/2026' }], message: 'tenants[0].checkedAt is not a real YYYY-MM-DD day' },
    { name: 'an impossible day', value: [{ ...GOOD, checkedAt: '2026-02-30' }], message: 'tenants[0].checkedAt is not a real YYYY-MM-DD day' },
    { name: 'a date-time as checkedAt', value: [{ ...GOOD, checkedAt: '2026-12-25T10:00:00Z' }], message: 'tenants[0].checkedAt is not a real YYYY-MM-DD day' },
    { name: 'the same slug twice', value: [GOOD, { ...GOOD, company: 'Again' }], message: 'tenants[1] repeats an earlier slug' },
    { name: 'the second entry is the bad one', value: [GOOD, { ...GOOD, slug: 'other', evidence: '' }], message: 'tenants[1].evidence is not a non-blank string' },
  ])('$name', ({ value, message }) => {
    expect(() => parseTenants(value)).toThrow(new TypeError(message));
  });

  test('a slug of 63 characters and a single character are labels', () => {
    expect(parseTenants([{ ...GOOD, slug: 'a'.repeat(63) }, { ...GOOD, slug: 'b' }])).toHaveLength(2);
  });

  test('a message never carries the value that was wrong', () => {
    expect(() => parseTenants([{ ...GOOD, slug: 'Secret-Token.example' }])).toThrow(/^(?!.*Secret)/i);
    expect(() => parseTenants([{ ...GOOD, bank: 'secret-token' }])).toThrow(/^(?!.*secret-token)/);
  });
});

describe('findTenant, the host and the slug pattern', () => {
  test.each([
    { slug: 'avolution', found: true },
    { slug: 'Avolution', found: false }, // exact match: no case folding
    { slug: 'avolution.', found: false }, // no trailing dot
    { slug: 'avolution ', found: false },
    { slug: 'storyofams', found: false }, // redirected on 2026-12-25: never seeded
    { slug: 'ancoranosuchtenant98765', found: false },
  ])('$slug is listed: $found', ({ slug, found }) => {
    expect(findTenant(slug) !== undefined).toBe(found);
  });

  test('the host of a board is {slug}.bamboohr.com', () => {
    expect(BAMBOOHR_DOMAIN).toBe('bamboohr.com');
    expect(bamboohrHost('avolution')).toBe('avolution.bamboohr.com');
  });

  test('the reserved labels are the six this build knows, and the pattern refuses them (and only them) as a whole label', () => {
    expect([...RESERVED_LABELS]).toEqual(['www', 'api', 'app', 'documentation', 'help', 'marketplace']);
    for (const label of RESERVED_LABELS) expect(SLUG_PATTERN.test(label), label).toBe(false);
    for (const label of ['wwwx', 'xapi', 'app1', 'my-help', 'documentations']) expect(SLUG_PATTERN.test(label), label).toBe(true);
  });

  test.each([
    ['avolution', true],
    ['a', true],
    ['a-b-1', true],
    ['a'.repeat(63), true],
    ['a'.repeat(64), false],
    ['Avolution', false],
    ['-a', false],
    ['a-', false],
    ['a_b', false],
    ['a.b', false],
    ['a@b', false],
    ['', false],
  ])('the slug %j is a label: %s', (slug, ok) => {
    expect(SLUG_PATTERN.test(slug)).toBe(ok);
  });
});
