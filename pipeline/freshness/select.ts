/**
 * The stratified draw of the freshness sample (row D22). PURE: a function of the candidates, the size and the seed.
 *
 * Every ATS that has visible postings is represented in proportion to its share, and at least once when the size allows it, so a small source is never left out of the check
 * by the weight of a big one. Fewer candidates than the size: all of them are drawn and the result says so (`sampledAll`). Within a source the choice is the first `quota` of a
 * seeded shuffle of its postings in id order, so the same seed and data give the same sample.
 */
import { seededShuffle } from './shuffle.ts';

export interface Candidate {
  readonly postingId: number;
  readonly ats: string;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * How many to draw from each stratum: `sizes` is the stratum's candidate count by name. Largest-remainder proportions with a floor of one per stratum, never above the
 * stratum's own size, summing to exactly `total` (or to all candidates when there are fewer). Ties break by name, so the answer is deterministic.
 */
export function quotas(sizes: Readonly<Record<string, number>>, total: number): Record<string, number> {
  const names = Object.keys(sizes).filter((name) => (sizes[name] ?? 0) > 0).sort(byText);
  const population = names.reduce((sum, name) => sum + (sizes[name] as number), 0);
  const out: Record<string, number> = {};
  if (total <= 0) return Object.fromEntries(names.map((name) => [name, 0]));
  if (population <= total) return Object.fromEntries(names.map((name) => [name, sizes[name] as number]));
  if (names.length > total) {
    // More strata than places: the biggest strata get one each ("at least one each when possible").
    const biggest = [...names].sort((a, b) => (sizes[b] as number) - (sizes[a] as number) || byText(a, b)).slice(0, total);
    return Object.fromEntries(names.map((name) => [name, biggest.includes(name) ? 1 : 0]));
  }
  const ideal: Record<string, number> = {};
  for (const name of names) {
    const size = sizes[name] as number;
    ideal[name] = (total * size) / population;
    out[name] = Math.min(size, Math.max(1, Math.floor(ideal[name])));
  }
  let sum = names.reduce((s, name) => s + (out[name] as number), 0);
  while (sum > total) {
    // Take one back from the stratum that is furthest above its ideal share, among those that keep at least one.
    const candidates = names.filter((name) => (out[name] as number) > 1);
    candidates.sort((a, b) => (out[b] as number) - (ideal[b] as number) - ((out[a] as number) - (ideal[a] as number)) || byText(a, b));
    const name = candidates[0] as string;
    out[name] = (out[name] as number) - 1;
    sum -= 1;
  }
  while (sum < total) {
    // Give one to the stratum furthest below its ideal share that still has candidates left.
    const candidates = names.filter((name) => (out[name] as number) < (sizes[name] as number));
    candidates.sort((a, b) => (ideal[b] as number) - (out[b] as number) - ((ideal[a] as number) - (out[a] as number)) || byText(a, b));
    const name = candidates[0] as string;
    out[name] = (out[name] as number) + 1;
    sum += 1;
  }
  return out;
}

export interface Drawn {
  /** The drawn candidates, in posting id order. */
  readonly chosen: readonly Candidate[];
  /** True when there were no more candidates than `total`: every one of them is in `chosen`. */
  readonly sampledAll: boolean;
}

export function stratifiedSample(candidates: readonly Candidate[], total: number, seed: string): Drawn {
  const sorted = [...candidates].sort((a, b) => a.postingId - b.postingId);
  const strata = new Map<string, Candidate[]>();
  for (const candidate of sorted) {
    const list = strata.get(candidate.ats);
    if (list === undefined) strata.set(candidate.ats, [candidate]);
    else list.push(candidate);
  }
  const sizes = Object.fromEntries([...strata].map(([ats, list]) => [ats, list.length]));
  const want = quotas(sizes, total);
  const chosen: Candidate[] = [];
  for (const [ats, list] of [...strata].sort((a, b) => byText(a[0], b[0]))) {
    chosen.push(...seededShuffle(list, seed, `stratum:${ats}`).slice(0, want[ats] ?? 0));
  }
  chosen.sort((a, b) => a.postingId - b.postingId);
  return { chosen, sampledAll: sorted.length <= total };
}
