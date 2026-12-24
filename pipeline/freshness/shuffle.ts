/**
 * The seeded shuffle and the ISO week (row D22). PURE: no clock, no environment, no `Math.random`. The same seed string and the same items give the same order, on every
 * machine: the sample is reproducible from its seed and the data (a test pins the exact order).
 *
 * `xmur3` (a 32-bit string hash) feeds `mulberry32` (a 32-bit generator); a Fisher-Yates pass uses its draws. Neither is cryptographic: the seed is not a secret, the point is that
 * nobody (not even the pipeline) chooses which postings are checked.
 */

/** A string to a 32-bit unsigned seed (the `xmur3` hash, one output). */
export function hashSeed(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let index = 0; index < text.length; index += 1) {
    h = Math.imul(h ^ text.charCodeAt(index), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A generator of numbers in [0, 1) from a 32-bit seed (`mulberry32`). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A copy of `items` in an order decided by `seed` alone (Fisher-Yates). The caller gives the items in a STABLE order (sorted by id): the shuffle is a function of that order
 * and the seed. A different `stream` gives an independent order from the same seed (the checklist draws with its own).
 */
export function seededShuffle<T>(items: readonly T[], seed: string, stream = ''): T[] {
  const out = [...items];
  const next = rng(hashSeed(`${seed}|${stream}`));
  for (let index = out.length - 1; index > 0; index -= 1) {
    const pick = Math.floor(next() * (index + 1));
    const held = out[index] as T;
    out[index] = out[pick] as T;
    out[pick] = held;
  }
  return out;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** The ISO 8601 week of an instant, in UTC: `2026-W52`. Weeks start on Monday; week 1 holds the first Thursday. */
export function isoWeek(at: Date): string {
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const weekday = day.getUTCDay() === 0 ? 7 : day.getUTCDay();
  day.setUTCDate(day.getUTCDate() + 4 - weekday); // the Thursday of this week decides its year
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${pad2(week)}`;
}
