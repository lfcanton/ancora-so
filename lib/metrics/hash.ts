/**
 * Deterministic 16-hex filter hash for beacon alert interest (W6, AC-M3).
 *
 * FNV-1a 64-bit over the UTF-8 bytes of a canonical key: pure, synchronous
 * and identical in the browser and Node, so the client can compute it without
 * `crypto.subtle` or any async step. Never hashes raw input or free text: the
 * caller passes a canonical key built from the validated filter state, and
 * `alertFilterHash` deliberately drops `q` (the free-text query).
 */
import type { FilterState, Region } from '../filters';
import type { Scope } from '../scope';
import type { Taxonomy } from '../taxonomy';
import { alertInterestKey } from '../roles-page/alertKey';

const FNV_OFFSET_BASIS = BigInt('0xcbf29ce484222325');
const FNV_PRIME = BigInt('0x100000001b3');
const UINT64_MASK = BigInt('0xffffffffffffffff');

/** UTF-8 bytes of a string, including surrogate pairs (no TextEncoder/Node APIs). */
function utf8Bytes(input: string): number[] {
  const bytes: number[] = [];
  for (let index = 0; index < input.length; index += 1) {
    let code = input.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < input.length) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

/** FNV-1a 64-bit of a UTF-8 string as exactly 16 lowercase hex characters. */
export function fnv1a64Hex(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (const byte of utf8Bytes(input)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, '0');
}

/** Hash of the canonical filter key: 16 lowercase hex characters. */
export function filterHash(canonicalFilterKey: string): string {
  return fnv1a64Hex(canonicalFilterKey);
}

export interface AlertFilterHashInput {
  scope: Scope;
  filters: FilterState;
  /** Accepted for call-site convenience and ignored: free text is never hashed. */
  q?: string;
  /** Effective region bucket (one of the six values). */
  region: Region | string;
  taxonomy?: Taxonomy;
}

/**
 * Canonical filter key without the free-text query `q`: the same canonical
 * scope, every validated filter and the effective region that the alert key
 * uses, with `q` always empty.
 */
export function alertFilterCanonicalKey(input: AlertFilterHashInput): string {
  return alertInterestKey({
    scope: input.scope,
    filters: input.filters,
    q: '',
    region: input.region,
    taxonomy: input.taxonomy,
  });
}

/**
 * 16 lowercase hex hash of the canonical, validated filter set for alert
 * interest. A state with `q` is counted under the hash of its filters without
 * `q`, so two free-text queries over the same filters share one counter and
 * free text never enters the hash.
 */
export function alertFilterHash(input: AlertFilterHashInput): string {
  return filterHash(alertFilterCanonicalKey(input));
}
