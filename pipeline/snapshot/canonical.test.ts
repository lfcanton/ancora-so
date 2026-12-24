import { describe, expect, test } from 'vitest';
import { canonicalBytes, canonicalJson, sha256Hex } from './canonical.ts';

describe('canonical JSON (D14a)', () => {
  test('keys are sorted at every depth, no whitespace, one line feed at the end, arrays keep their order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1, 2], c: null } })).toBe('{"a":{"c":null,"d":[3,1,2]},"b":1}\n');
    expect(canonicalJson([])).toBe('[]\n');
  });

  test('the same value gives the same bytes whatever the order of insertion', () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
    expect(sha256Hex(canonicalBytes({ x: 1, y: 2 }))).toBe(sha256Hex(canonicalBytes({ y: 2, x: 1 })));
  });

  test('keys sort by code point, not by locale; non-ASCII text is kept as is', () => {
    expect(canonicalJson({ Z: 1, a: 2, é: 3, B: 4 })).toBe('{"B":4,"Z":1,"a":2,"é":3}\n');
    expect(canonicalJson({ title: 'Zürich — 日本' })).toBe('{"title":"Zürich — 日本"}\n');
  });

  test('undefined members are left out, an undefined array item is null, and what cannot be read back is refused', () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}\n');
    expect(canonicalJson([undefined])).toBe('[null]\n');
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(/finite/);
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow(/finite/);
    expect(() => canonicalJson({ a: () => 1 })).toThrow(/function/);
    expect(() => canonicalJson({ a: BigInt(1) })).toThrow(/bigint/);
  });

  test('sha256 is the standard one (known vectors) over bytes or UTF-8 text', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(sha256Hex('abc'));
  });
});
