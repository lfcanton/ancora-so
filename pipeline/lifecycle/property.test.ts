/**
 * Property test (D5a): seeded, fake clock. Random sequences of observations (mode, presence,
 * unlisted entries, new ids, now and then an OLDER observation replayed) over 20 postings run
 * through `planLifecycle` and an in-memory persister. After every observation, against an
 * independent oracle (the count of applied misses since the posting was last seen):
 *
 *  - the `postings` CHECKs hold for every posting;
 *  - the lifecycle is exactly what the miss count says: 0 misses open, 1 missing, 2 or more closed
 *    (so a posting is never closed with fewer than two applied misses, and never survives two);
 *  - no miss is ever applied in `seen_only` or `none` mode, and `none` changes nothing at all;
 *  - `seen_only` (D5a-3) only inserts and refreshes OPEN postings: a missing or closed posting is
 *    left exactly as it is, even when the body lists it;
 *  - a miss needs an observation STRICTLY later than `lastSeenAt` (and `closedAt`), D5a-1;
 *  - an older observation changes nothing for a posting that is newer than it;
 *  - ids never change, `firstSeenAt` never changes, nothing is deleted.
 */
import { describe, expect, test } from 'vitest';
import { applyPlan, checkViolations, fakePosting, FIRST_SEEN, type StoredPosting } from './fakes.ts';
import { planLifecycle } from './plan.ts';
import type { LifecycleMode, SeenPosting } from './types.ts';

const HOUR = 3_600_000;
const SEQUENCES = 500;
const OBSERVATIONS = 40;
const POSTINGS = 20;
const NO_MISS_TRANSITIONS = new Set(['open>open', 'missing>missing', 'closed>closed', 'missing>open', 'closed>open']);
/** `seen_only` also never reopens (D5a-3): every posting keeps its lifecycle. */
const SEEN_ONLY_TRANSITIONS = new Set(['open>open', 'missing>missing', 'closed>closed']);

/** mulberry32: a fixed pseudo-random sequence (the tests never use Math.random). */
function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Tally {
  sequences: number;
  observations: number;
  byMode: Record<LifecycleMode, number>;
  transitions: Record<string, number>;
  olderReplays: number;
  sameInstant: number;
}

function runSequence(seed: number, tally: Tally, problems: string[]): void {
  const rand = mulberry32(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const presentRate = pick([0.05, 0.3, 0.6, 0.9, 1]);

  let store: StoredPosting[] = Array.from({ length: POSTINGS }, (_, index) => fakePosting(`job-${index + 1}`));
  // Oracle: applied misses since last seen, per externalId, and the time the second one landed.
  const misses = new Map<string, number>(store.map((posting) => [posting.externalId, 0]));
  const closedAtOracle = new Map<string, number | null>();
  let clock = FIRST_SEEN.getTime();
  let nextNew = POSTINGS + 1;

  for (let n = 0; n < OBSERVATIONS; n++) {
    const older = rand() < 0.1;
    clock += older ? -Math.floor(rand() * 12) * HOUR : (1 + Math.floor(rand() * 6)) * HOUR;
    const observedAt = new Date(clock);
    if (older) tally.olderReplays += 1;
    const mode = pick(['full', 'full', 'seen_only', 'none'] as const);
    tally.byMode[mode] += 1;

    const seen: SeenPosting[] = [];
    const stateOf = new Map(store.map((posting) => [posting.externalId, posting]));
    for (const posting of store) {
      if (rand() < presentRate) seen.push({ externalId: posting.externalId, listed: rand() < 0.9 });
    }
    if (rand() < 0.3) seen.push({ externalId: `job-${nextNew++}`, listed: rand() < 0.8 });
    const listedIds = new Set(seen.filter((entry) => entry.listed).map((entry) => entry.externalId));
    const isPresent = (externalId: string) => listedIds.has(externalId);

    const before = store;
    const plan = planLifecycle(store, seen, mode, observedAt);
    store = applyPlan(store, plan);
    tally.observations += 1;

    // Oracle update, per posting that existed before (an independent statement of the rules).
    for (const prior of before) {
      const known = Math.max(prior.lastSeenAt.getTime(), prior.closedAt?.getTime() ?? Number.NEGATIVE_INFINITY);
      const stale = observedAt.getTime() < known;
      const strictlyLater = observedAt.getTime() > known;
      if (!stale && observedAt.getTime() === known) tally.sameInstant += 1;
      if (mode !== 'none' && !stale) {
        if (isPresent(prior.externalId)) {
          // seen_only refreshes only OPEN postings (nothing the oracle tracks changes for them);
          // a missing or closed one is left alone until a full observation sees it.
          if (mode === 'full') {
            misses.set(prior.externalId, 0);
            closedAtOracle.set(prior.externalId, null);
          }
        } else if (mode === 'full' && strictlyLater && (misses.get(prior.externalId) ?? 0) < 2) {
          const count = (misses.get(prior.externalId) ?? 0) + 1;
          misses.set(prior.externalId, count);
          if (count === 2) closedAtOracle.set(prior.externalId, observedAt.getTime());
        }
      }
    }
    for (const insert of plan.inserts) misses.set(insert.externalId, 0);

    // Checks (collected, not asserted one by one: there are millions of them).
    const check = (ok: boolean, message: string) => {
      if (!ok) problems.push(message);
    };
    if (mode === 'none') check(store.length === before.length && store.every((posting, index) => posting === before[index]), `seed ${seed} obs ${n}: none changes nothing`);
    check(store.length === before.length + plan.inserts.length, `seed ${seed} obs ${n}: nothing is deleted, only new ids are added`);
    check(new Set(store.map((posting) => posting.externalId)).size === store.length, `seed ${seed} obs ${n}: ids stay unique`);
    for (const posting of store) {
      const where = `seed ${seed} obs ${n} (${mode}) ${posting.externalId}`;
      const violations = checkViolations(posting);
      check(violations.length === 0, `${where}: ${violations.join(',')}`);
      const count = misses.get(posting.externalId) ?? 0;
      check(posting.lifecycle === (count === 0 ? 'open' : count === 1 ? 'missing' : 'closed'), `${where}: ${posting.lifecycle} with ${count} applied misses`);
      check(posting.missCount === Math.min(count, 2), `${where}: missCount ${posting.missCount} with ${count} applied misses`);
      if (posting.lifecycle === 'closed') {
        check(posting.closedAt?.getTime() === closedAtOracle.get(posting.externalId), `${where}: closedAt is not the second miss's time`);
        check(posting.descExcerpt === null, `${where}: excerpt not cleared on closing`);
      }
      const was = stateOf.get(posting.externalId);
      if (was !== undefined) {
        check(posting.id === was.id, `${where}: id changed`);
        check(posting.firstSeenAt.getTime() === was.firstSeenAt.getTime(), `${where}: firstSeenAt changed`);
        check(posting.lastSeenAt.getTime() >= was.lastSeenAt.getTime(), `${where}: lastSeenAt moved back`);
        const transition = `${was.lifecycle}>${posting.lifecycle}`;
        tally.transitions[transition] = (tally.transitions[transition] ?? 0) + 1;
        if (mode !== 'full') check(NO_MISS_TRANSITIONS.has(transition), `${where}: a miss outside full mode (${transition})`);
        if (mode === 'seen_only') {
          check(SEEN_ONLY_TRANSITIONS.has(transition), `${where}: seen_only changed the lifecycle (${transition})`);
          if (was.lifecycle !== 'open') check(posting === was, `${where}: seen_only touched a ${was.lifecycle} posting`);
        }
        check(transition !== 'open>closed', `${where}: open to closed in one observation`);
      }
    }
    for (const event of plan.events) {
      if (event.kind === 'missing' || event.kind === 'closed') check(mode === 'full', `seed ${seed} obs ${n}: a ${event.kind} event outside full mode`);
    }
  }
}

describe('lifecycle property: random observation sequences', () => {
  const tally: Tally = { sequences: 0, observations: 0, byMode: { full: 0, seen_only: 0, none: 0 }, transitions: {}, olderReplays: 0, sameInstant: 0 };

  test(`${SEQUENCES} seeded sequences of ${OBSERVATIONS} observations over ${POSTINGS}+ postings never break a rule`, () => {
    const problems: string[] = [];
    for (let seed = 1; seed <= SEQUENCES; seed++) {
      runSequence(seed, tally, problems);
      tally.sequences += 1;
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(tally.sequences).toBe(SEQUENCES);
    // The run really exercised everything it claims to: all modes, older replays, every transition.
    expect(tally.byMode.full).toBeGreaterThan(0);
    expect(tally.byMode.seen_only).toBeGreaterThan(0);
    expect(tally.byMode.none).toBeGreaterThan(0);
    expect(tally.olderReplays).toBeGreaterThan(0);
    expect(tally.sameInstant).toBeGreaterThan(0);
    for (const transition of ['open>missing', 'missing>closed', 'missing>open', 'closed>open', 'open>open', 'closed>closed']) {
      expect(tally.transitions[transition] ?? 0, transition).toBeGreaterThan(0);
    }
    console.info(
      `lifecycle property: ${tally.sequences} sequences, ${tally.observations} observations ` +
        `(full ${tally.byMode.full}, seen_only ${tally.byMode.seen_only}, none ${tally.byMode.none}), ` +
        `${tally.olderReplays} older-observation replays, ${tally.sameInstant} same-instant posting observations, transitions ${JSON.stringify(tally.transitions)}`,
    );
  }, 60_000);
});
