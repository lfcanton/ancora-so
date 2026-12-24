/**
 * The inputs of the rollout tests (row D10c): every REAL sample record (the five ATS, about 950 postings, from `pipeline/fields/testing/realSamples.ts`)
 * as a `RolloutPosting`, and a seeded random corpus assembled from the same real pieces plus hostile ones. Pure and deterministic: a fixed seed, no clock.
 * Test support only.
 */
import { REAL_SAMPLES } from '../../fields/testing/realSamples.ts';
import type { RolloutPosting } from '../toClassification.ts';

/** mulberry32: a fixed pseudo-random sequence (the tests never use Math.random). */
export function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stand-in 64-hex hash for a posting that has not been written to a database. */
export const fakeHash = (n: number): string => n.toString(16).padStart(64, '0');

export interface RealPosting extends RolloutPosting {
  readonly ats: string;
}

export const realPostings = (): RealPosting[] =>
  REAL_SAMPLES.map(([ats, titleRaw, locationRaw, locationsRaw, workplaceRaw, employmentTypeRaw, salary], index) => ({
    ats,
    titleRaw,
    departmentRaw: null,
    teamRaw: null,
    locationRaw,
    locationsRaw: [...locationsRaw],
    workplaceRaw,
    employmentTypeRaw,
    salary,
    inputHash: fakeHash(index + 1),
  }));

const DEPARTMENTS = [null, 'Design', 'Engineering', 'Product Design', 'Brand', 'Sales', 'UX Research', 'People'];
const TEAMS = [null, null, 'Growth', 'Core Experience', 'Platform'];
const WORKPLACES = [null, null, 'remote', 'hybrid', 'onsite', 'Remote', 'unspecified', 'flexible', '???'];
const EMPLOYMENT = [null, null, 'Full-time', 'Part-time', 'Contract', 'Internship', 'Temporary', 'x'];
const SALARIES: RolloutPosting['salary'][] = [
  null,
  null,
  null,
  { min: 60000, max: 80000, currency: 'EUR', period: 'year' },
  { min: null, max: 4500, currency: 'USD', period: 'month' },
  { min: 800, max: null, currency: 'GBP', period: 'week' },
  { min: 30, max: 45, currency: 'EUR', period: 'hour' },
  { min: 99999999999, max: 5, currency: 'ZZZ', period: 'fortnight' },
  { min: -5, max: 10, currency: 'eur', period: 'year' },
  { min: 1.5, max: 2.5, currency: 'EUR', period: 'day' },
];
const HOSTILE_TITLES = ['', '   ', 'Ü'.repeat(300), '\u0000', 'Designer', '<script>', 'a'.repeat(5000), '设计师', 'Senior Product Designer (m/f/d) - Remote', 'Head of Design', 'Account Executive'];

/** `count` postings drawn from real titles and locations, hostile strings and every salary shape, with a fixed `seed`. */
export function randomCorpus(count: number, seed: number): RolloutPosting[] {
  const next = mulberry32(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
  const reals = REAL_SAMPLES;
  const out: RolloutPosting[] = [];
  for (let n = 0; n < count; n += 1) {
    const a = pick(reals);
    const b = pick(reals);
    const title = next() < 0.1 ? pick(HOSTILE_TITLES) : next() < 0.5 ? a[1] : `${a[1].split(' ').slice(0, 2).join(' ')} ${b[1].split(' ').slice(-2).join(' ')}`;
    const locations = next() < 0.3 ? [] : next() < 0.7 ? [...a[3]] : [...a[3], ...b[3]];
    out.push({
      titleRaw: title,
      departmentRaw: pick(DEPARTMENTS),
      teamRaw: pick(TEAMS),
      locationRaw: next() < 0.15 ? null : (a[2] ?? b[2]),
      locationsRaw: locations,
      workplaceRaw: pick(WORKPLACES),
      employmentTypeRaw: pick(EMPLOYMENT),
      salary: pick(SALARIES),
      inputHash: fakeHash(10_000 + n),
    });
  }
  return out;
}
