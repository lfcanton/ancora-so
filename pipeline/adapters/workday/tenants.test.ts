// Row D26d, W-AC1: the curated tenants file. The shape is proven here with zod, INDEPENDENTLY of the hand-written checker in `tenants.ts`
// (production code in pipeline/adapters may import no schema library), and the checker is proven fault by fault.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { findTenant, parseTenants, SITE_PATTERN, TENANT_HOST_PATTERN, TENANT_KEYS, TENANTS, tenantOf } from './tenants.ts';

const file: unknown = JSON.parse(readFileSync(new URL('./tenants.json', import.meta.url), 'utf8'));

const entrySchema = z.strictObject({
  host: z.string().regex(/^[a-z0-9-]+\.wd[0-9]{1,3}\.myworkdayjobs\.com$/),
  site: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  company: z.string().min(1),
  checkedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  evidence: z.string().refine((value) => value.trim() !== '', 'evidence is blank'),
});

describe('tenants.json (W-AC1)', () => {
  test('the committed file has the shape of the brief (zod): a list of { host, site, company, checkedAt, evidence }', () => {
    expect(() => z.array(entrySchema).parse(file)).not.toThrow();
  });

  test('every host matches ^[a-z0-9-]+\\.wd[0-9]{1,3}\\.myworkdayjobs\\.com$ and no entry has an empty evidence', () => {
    for (const entry of z.array(entrySchema).parse(file)) {
      expect(entry.host).toMatch(/^[a-z0-9-]+\.wd[0-9]{1,3}\.myworkdayjobs\.com$/);
      expect(entry.evidence.trim().length).toBeGreaterThan(0);
    }
  });

  test('it is seeded with Philips ONLY (NVIDIA answered a challenge and is not there), checked on 2026-12-24, with the evidence of research §2.1c S3i', () => {
    expect(file).toEqual([
      expect.objectContaining({ host: 'philips.wd3.myworkdayjobs.com', site: 'jobs-and-careers', company: 'Philips', checkedAt: '2026-12-24' }),
    ]);
    expect(TENANTS).toHaveLength(1);
    expect(TENANTS[0].evidence).toContain('research §2.1c S3i');
    expect(JSON.stringify(file)).not.toMatch(/nvidia/i);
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

const GOOD = { host: 'acme.wd3.myworkdayjobs.com', site: 'careers', company: 'Acme', checkedAt: '2026-12-24', evidence: 'seen by hand' };

describe('parseTenants: every fault is refused, naming the index and the member and never a value', () => {
  test('a good list is accepted and frozen', () => {
    const parsed = parseTenants([GOOD]);
    expect(parsed).toEqual([GOOD]);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  test('an empty list is a valid (and empty) list', () => {
    expect(parseTenants([])).toEqual([]);
  });

  test.each([
    { name: 'not an array', value: {}, message: 'tenants is not an array' },
    { name: 'an entry that is not an object', value: ['x'], message: 'tenants[0] is not an object' },
    { name: 'an array entry', value: [[]], message: 'tenants[0] is not an object' },
    { name: 'a null entry', value: [null], message: 'tenants[0] is not an object' },
    { name: 'an unknown member', value: [{ ...GOOD, notes: 'x' }], message: 'tenants[0] has the unknown member "notes"' },
    { name: 'a missing evidence', value: [{ ...GOOD, evidence: undefined }], message: 'tenants[0].evidence is not a non-blank string' },
    { name: 'an empty evidence', value: [{ ...GOOD, evidence: '' }], message: 'tenants[0].evidence is not a non-blank string' },
    { name: 'a blank evidence', value: [{ ...GOOD, evidence: '  \t ' }], message: 'tenants[0].evidence is not a non-blank string' },
    { name: 'a blank company', value: [{ ...GOOD, company: ' ' }], message: 'tenants[0].company is not a non-blank string' },
    { name: 'a numeric site', value: [{ ...GOOD, site: 5 }], message: 'tenants[0].site is not a non-blank string' },
    { name: 'a host that is not a wd host', value: [{ ...GOOD, host: 'acme.myworkdayjobs.com' }], message: 'tenants[0].host is not {tenant}.wd{N}.myworkdayjobs.com' },
    { name: 'an upper-case host', value: [{ ...GOOD, host: 'Acme.wd3.myworkdayjobs.com' }], message: 'tenants[0].host is not {tenant}.wd{N}.myworkdayjobs.com' },
    { name: 'a host with four digits after wd', value: [{ ...GOOD, host: 'acme.wd1000.myworkdayjobs.com' }], message: 'tenants[0].host is not {tenant}.wd{N}.myworkdayjobs.com' },
    { name: 'a host with a port', value: [{ ...GOOD, host: 'acme.wd3.myworkdayjobs.com:443' }], message: 'tenants[0].host is not {tenant}.wd{N}.myworkdayjobs.com' },
    { name: 'a host on another domain', value: [{ ...GOOD, host: 'acme.wd3.myworkdayjobs.com.evil.example' }], message: 'tenants[0].host is not {tenant}.wd{N}.myworkdayjobs.com' },
    { name: 'the myworkdaysite.com form (UNVERIFIED, not supported)', value: [{ ...GOOD, host: 'wd3.myworkdaysite.com' }], message: 'tenants[0].host is not {tenant}.wd{N}.myworkdayjobs.com' },
    { name: 'a site with a slash', value: [{ ...GOOD, site: 'a/b' }], message: 'tenants[0].site is not 1 to 100 letters, digits, "_" or "-"' },
    { name: 'a site with a dot', value: [{ ...GOOD, site: '..' }], message: 'tenants[0].site is not 1 to 100 letters, digits, "_" or "-"' },
    { name: 'a site of 101 characters', value: [{ ...GOOD, site: 'a'.repeat(101) }], message: 'tenants[0].site is not 1 to 100 letters, digits, "_" or "-"' },
    { name: 'a checkedAt that is not a day', value: [{ ...GOOD, checkedAt: '24/12/2026' }], message: 'tenants[0].checkedAt is not a real YYYY-MM-DD day' },
    { name: 'an impossible day', value: [{ ...GOOD, checkedAt: '2026-02-30' }], message: 'tenants[0].checkedAt is not a real YYYY-MM-DD day' },
    { name: 'a date-time as checkedAt', value: [{ ...GOOD, checkedAt: '2026-12-24T10:00:00Z' }], message: 'tenants[0].checkedAt is not a real YYYY-MM-DD day' },
    { name: 'the same host and site twice', value: [GOOD, { ...GOOD, company: 'Again' }], message: 'tenants[1] repeats an earlier host and site' },
    { name: 'the second entry is the bad one', value: [GOOD, { ...GOOD, site: 'other', evidence: '' }], message: 'tenants[1].evidence is not a non-blank string' },
  ])('$name', ({ value, message }) => {
    expect(() => parseTenants(value)).toThrow(new TypeError(message));
  });

  test('the same host with another site is a different tenant entry', () => {
    expect(parseTenants([GOOD, { ...GOOD, site: 'other' }])).toHaveLength(2);
  });

  test('a message never carries the value that was wrong', () => {
    expect(() => parseTenants([{ ...GOOD, host: 'secret-token.example' }])).toThrow(/^(?!.*secret-token)/);
  });
});

describe('findTenant and tenantOf', () => {
  test.each([
    { host: 'philips.wd3.myworkdayjobs.com', site: 'jobs-and-careers', found: true },
    { host: 'philips.wd3.myworkdayjobs.com', site: 'Jobs-And-Careers', found: false }, // exact match: no case folding
    { host: 'philips.wd3.myworkdayjobs.com', site: 'other-site', found: false },
    { host: 'philips.wd5.myworkdayjobs.com', site: 'jobs-and-careers', found: false }, // another datacenter is another tenant: never guessed
    { host: 'PHILIPS.wd3.myworkdayjobs.com', site: 'jobs-and-careers', found: false },
    { host: 'philips.wd3.myworkdayjobs.com.', site: 'jobs-and-careers', found: false }, // no trailing dot
    { host: 'nvidia.wd5.myworkdayjobs.com', site: 'NVIDIAExternalCareerSite', found: false },
  ])('$host / $site is listed: $found', ({ host, site, found }) => {
    expect(findTenant(host, site) !== undefined).toBe(found);
  });

  test('the tenant is the first label of the host', () => {
    expect(tenantOf('philips.wd3.myworkdayjobs.com')).toBe('philips');
    expect(tenantOf('my-tenant.wd103.myworkdayjobs.com')).toBe('my-tenant');
  });

  test('the exported patterns are the brief\'s', () => {
    expect(TENANT_HOST_PATTERN.source).toBe('^[a-z0-9-]+\\.wd[0-9]{1,3}\\.myworkdayjobs\\.com$');
    expect(SITE_PATTERN.test('NVIDIAExternalCareerSite')).toBe(true);
  });
});
