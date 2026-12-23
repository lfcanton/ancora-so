/**
 * Text normalisation and location keys for clustering (row D9b, contracts C4). Pure: no clock, no randomness, no I/O.
 *
 * ONE function compares text everywhere in this folder (`normaliseText`): NFKC, lower case, every run of white
 * space (the engine's `\s`, which after NFKC includes the no-break and ideographic spaces) to one space, trimmed.
 * It does NOT fold accents ("Zürich" and "Zurich" differ: a guess would merge two postings on a spelling) and it
 * does not strip invisible characters (a zero-width space inside a word keeps two spellings apart: conservative).
 */
import { createHash } from 'node:crypto';

export function normaliseText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Length of `loc_hash`, in hex characters (C4: "first 12 hex of SHA-256"). */
export const LOC_HASH_LENGTH = 12;

/**
 * `{memberId}:{loc_hash}` (C4; the member id is `bigint` TEXT, never a number: D9b-3): `loc_hash` is the first 12 hex characters of SHA-256 over the normalised location text
 * (UTF-8). INFORMATIONAL: `/out/{id}?loc={n}` is an INDEX into `locations_raw` in the order of the facts page (C1), not
 * this key, so a reader must not resolve a click-out by the hash. The key only names a location stably across a reorder.
 * Returns null for a blank location (no key for nothing).
 */
export function locationKey(memberId: string, text: string): string | null {
  const normalised = normaliseText(text);
  if (normalised === '') return null;
  return `${memberId}:${createHash('sha256').update(normalised, 'utf8').digest('hex').slice(0, LOC_HASH_LENGTH)}`;
}

/**
 * One key per location of one posting, in the order of `locations_raw`. Entries whose normalised text is equal collapse to
 * one key (the first is kept, the order of the rest is preserved); blank entries have no key. A Greenhouse location string
 * that holds several places ("A • B • C") is ONE entry and gets ONE key: nothing here splits it (backlog line: an
 * adapter must split first; guessing a separator would invent locations).
 */
export function locationKeys(memberId: string, locationsRaw: readonly string[]): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const text of locationsRaw) {
    const key = locationKey(memberId, text);
    if (key !== null && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}
