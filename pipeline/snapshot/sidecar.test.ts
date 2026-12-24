// Row D14a fix round (D14a-2, D14a-4): the two sidecar files are STRICT checked schemas.
import { describe, expect, test } from 'vitest';
import { canonicalJson, sha256Hex } from './canonical.ts';
import { buildDetailsIndex, buildPolicyFile, detailsIndexSchema, fieldPolicyDigest, policyFileSchema } from './sidecar.ts';

const SHA = 'a'.repeat(64);

describe('details-index.json', () => {
  test('members and departed are sorted by id as numbers, one entry per id, and parse', () => {
    const index = buildDetailsIndex({ g: 3, cutAt: '2026-12-24T12:00:00.000Z', members: [['10', SHA, '5', 'product'], ['9', SHA, '5', 'research']], departed: [['30', '5', 'product'], ['4', '6', 'ops']] });
    expect(index.members.map((entry) => entry[0])).toEqual(['9', '10']);
    expect(index.departed.map((entry) => entry[0])).toEqual(['4', '30']);
    expect(detailsIndexSchema.safeParse(JSON.parse(canonicalJson(index))).success).toBe(true);
  });

  test('anything that is not exactly the shape is refused: extra keys, a bad hash, a non-numeric id, a duplicate id, a wrong version, a missing role', () => {
    const ok = { version: 1, g: 1, cut_at: '2026-12-24T12:00:00.000Z', members: [['1', SHA, '5', 'product']], departed: [['2', '5', 'product']] };
    expect(detailsIndexSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, extra: 1 },
      { ...ok, version: 2 },
      { ...ok, g: 0 },
      { ...ok, members: [['1', 'nothex', '5', 'product']] },
      { ...ok, members: [['x1', SHA, '5', 'product']] },
      { ...ok, members: [['1', SHA, '5', '']] },
      { ...ok, members: [['1', SHA, '5', 'product'], ['1', SHA, '5', 'product']] },
      { ...ok, departed: [['2', '5', 'product'], ['2', '5', 'research']] },
      { ...ok, members: [['1', SHA, '5']] },
      { ...ok, members: [['1', SHA, '5', 'product', 'extra']] },
    ]) expect(detailsIndexSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

describe('policy.json', () => {
  const input = { g: 2, cutAt: '2026-12-24T12:00:00.000Z', label: 'rules-1', activatedAt: '2026-12-24 10:00:00.123456+00', lastActivationAt: null, fieldPolicy: { salary: false, seniority: true }, detailsIndexSha256: SHA };

  test('carries the identity of the cut and the hash of the details index', () => {
    const policy = buildPolicyFile(input);
    expect(policy).toEqual({
      version: 1,
      g: 2,
      cut_at: '2026-12-24T12:00:00.000Z',
      active_label: 'rules-1',
      activated_at: '2026-12-24 10:00:00.123456+00',
      last_activation_at: null,
      field_policy_digest: sha256Hex('{"salary":false,"seniority":true}\n'),
      details_index: { path: 'g2/details-index.json', sha256: SHA },
    });
    expect(policyFileSchema.safeParse(policy).success).toBe(true);
  });

  test('the digest is the SHA-256 of the canonical field policy: key order does not matter, a changed flag does', () => {
    expect(fieldPolicyDigest({ a: true, b: false })).toBe(fieldPolicyDigest({ b: false, a: true }));
    expect(fieldPolicyDigest({ a: true })).not.toBe(fieldPolicyDigest({ a: false }));
    expect(fieldPolicyDigest({})).toBe(sha256Hex('{}\n'));
  });

  test('a file with an extra key, a bad digest or a missing label is not a policy file', () => {
    const policy = buildPolicyFile(input);
    for (const bad of [{ ...policy, extra: 1 }, { ...policy, field_policy_digest: 'x' }, { ...policy, active_label: '' }, { ...policy, details_index: { path: 'p', sha256: 'x' } }, { ...policy, version: 2 }]) {
      expect(policyFileSchema.safeParse(bad).success).toBe(false);
    }
  });
});
