/**
 * Seeded random words that NO table of the engine holds (test support, row D10a fix 7): the property tests append them to a team phrase and check that an unknown word never keeps `in_scope`.
 * A word is a few consonant-vowel syllables; one that appears in any digested table, in a rule pattern or in the rule `yes` cases is dropped.
 */
import { DIGEST_MODULES } from '../serialise.ts';
import { RULES } from '../rules/index.ts';

const KNOWN = ((): Set<string> => {
  const known = new Set<string>();
  const collect = (value: unknown): void => {
    if (typeof value === 'string') for (const word of value.toLowerCase().split(/[^a-z0-9]+/u)) known.add(word);
    else if (value instanceof Set || Array.isArray(value)) for (const item of value) collect(item);
    else if (value !== null && typeof value === 'object' && !(value instanceof RegExp)) for (const item of Object.values(value)) collect(item);
  };
  for (const namespace of Object.values(DIGEST_MODULES)) for (const value of Object.values(namespace)) if (typeof value !== 'function') collect(value);
  for (const row of RULES) {
    collect(row.pattern);
    collect(row.yes);
  }
  return known;
})();

/** `count` seeded words (Mulberry32), none of them known to any table. */
export function unknownWords(count: number, seed: number): string[] {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const consonants = 'bdfgklmnprstvz';
  const vowels = 'aeiou';
  const words: string[] = [];
  while (words.length < count) {
    let word = '';
    for (let i = 0, n = 3 + Math.floor(next() * 3); i < n; i += 1) word += consonants[Math.floor(next() * consonants.length)] + vowels[Math.floor(next() * vowels.length)];
    if (!KNOWN.has(word) && !words.includes(word)) words.push(word);
  }
  return words;
}
