/**
 * State-table tests for `planLifecycle` (D5a): one table of cases in data per concern.
 *
 * Decision (brief)  ->  where it is proved
 *   2 presence (listed, duplicates)   -> "presence" tables
 *   3 misses, AC-F1                   -> "AC-F1" tables
 *   4 seen, AC-F4, empty replay       -> "AC-F4" tables, "idempotency"
 *   5 events and counts               -> "AC-F1", "AC-F4", "events and counts"
 *   6 never deleted, match by id      -> "identity"
 *   7 time                            -> "time", "misses need a strictly later observation"
 *   seen_only is stricter (D5a-3)     -> "seen_only"
 *   dates validated (D5a-4)           -> "stored dates"
 *   descriptionNeeded (D5a-2)         -> "descriptionNeeded"
 * (decision 1, the mode, is `mode.test.ts`.)
 */
import { describe, expect, test } from 'vitest';
import { applyPlan, checkViolations, fakePosting, FIRST_SEEN, type StoredPosting } from './fakes.ts';
import { isEmptyPlan, planLifecycle } from './plan.ts';
import { MISSES_TO_CLOSED, MISSES_TO_MISSING, type LifecycleMode, type SeenPosting } from './types.ts';

const HOUR = 3_600_000;
const T0 = FIRST_SEEN;
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const present = (...ids: string[]): SeenPosting[] => ids.map((externalId) => ({ externalId, listed: true }));

function step(store: readonly StoredPosting[], seen: readonly SeenPosting[], mode: LifecycleMode, observedAt: Date) {
  const plan = planLifecycle(store, seen, mode, observedAt);
  const next = applyPlan(store, plan);
  for (const posting of next) expect(checkViolations(posting), `${posting.externalId} after ${observedAt.toISOString()}`).toEqual([]);
  return { plan, next };
}

describe('the miss constants', () => {
  test('one miss to missing, two to closed (architecture §4.2)', () => {
    expect([MISSES_TO_MISSING, MISSES_TO_CLOSED]).toEqual([1, 2]);
  });
});

describe('AC-F1: open, missing, closed over two healthy observations, whatever the classification status', () => {
  test.each([['classified'], ['pending'], [undefined]])('classification status %s is ignored', (classificationStatus) => {
    const start = [fakePosting('job-1', { classificationStatus }), fakePosting('job-2', { classificationStatus })];
    // Observation 1 (T0+2 h): job-1 is gone, job-2 is still there.
    const first = step(start, present('job-2'), 'full', at(2));
    expect(first.plan.updates).toEqual([
      { id: 1, externalId: 'job-1', patch: { lifecycle: 'missing', missCount: 1 } },
      { id: 2, externalId: 'job-2', patch: { lastSeenAt: at(2) } },
    ]);
    expect(first.next[0]).toMatchObject({ lifecycle: 'missing', missCount: 1, closedAt: null, descExcerpt: 'An excerpt of the description.' });
    // Observation 2 (T0+4 h): still gone. `closedAt` is THIS (the second) observation's time.
    const second = step(first.next, present('job-2'), 'full', at(4));
    expect(second.plan.updates[0]).toEqual({
      id: 1,
      externalId: 'job-1',
      patch: { lifecycle: 'closed', missCount: 2, closedAt: at(4), clearDescription: true },
    });
    expect(second.next[0]).toMatchObject({ lifecycle: 'closed', missCount: 2, closedAt: at(4), descExcerpt: null, descHash: null });
    expect(second.next[1]).toMatchObject({ lifecycle: 'open', missCount: 0, lastSeenAt: at(4) });
    // Observation 3: a closed posting that is still absent changes nothing and is not deleted.
    const third = step(second.next, present('job-2'), 'full', at(6));
    expect(third.plan.updates.map((update) => update.externalId)).toEqual(['job-2']);
    expect(third.next).toHaveLength(2);
    expect(third.next[0]).toEqual(second.next[0]);
  });

  test('one observation applies at most one miss: an open posting is missing after one, never closed', () => {
    const { plan, next } = step([fakePosting('job-1')], [], 'full', at(2));
    expect(next[0]?.lifecycle).toBe('missing');
    expect(plan.counts).toEqual({ opened: 0, missing: 1, closed: 0, reopened: 0 });
  });

  test('an empty body in full mode (a healthy empty board) misses every non-closed posting', () => {
    const store = [fakePosting('job-1'), fakePosting('job-2', { lifecycle: 'missing', missCount: 1 }), fakePosting('job-3', { lifecycle: 'closed', missCount: 2, closedAt: at(-5), descExcerpt: null })];
    const { plan } = step(store, [], 'full', at(2));
    expect(plan.events.map((event) => [event.kind, event.externalId])).toEqual([['missing', 'job-1'], ['closed', 'job-2']]);
    expect(plan.updates.map((update) => update.externalId)).toEqual(['job-1', 'job-2']);
  });

  test('a stored miss count is not trusted: the new count is the named constant', () => {
    const { plan } = step([fakePosting('job-1', { lifecycle: 'missing', missCount: 7 })], [], 'full', at(2));
    expect(plan.updates[0]?.patch).toMatchObject({ lifecycle: 'closed', missCount: MISSES_TO_CLOSED });
  });
});

describe('AC-F4: seen again after missing or closed', () => {
  interface Case {
    readonly name: string;
    readonly stored: Partial<StoredPosting>;
    readonly patch: object;
    readonly event: object;
  }
  const cases: Case[] = [
    {
      name: 'from missing',
      stored: { lifecycle: 'missing', missCount: 1, lastSeenAt: at(1) },
      patch: { lifecycle: 'open', missCount: 0, lastSeenAt: at(5) },
      event: { kind: 'reopened', previous: 'missing', next: 'open', previousClosedAt: null, awayMs: 4 * HOUR, observedAt: at(5) },
    },
    {
      name: 'from closed',
      stored: { lifecycle: 'closed', missCount: 2, lastSeenAt: at(1), closedAt: at(3), descExcerpt: null, descHash: null },
      patch: { lifecycle: 'open', missCount: 0, closedAt: null, lastSeenAt: at(5), descriptionNeeded: true },
      event: { kind: 'reopened', previous: 'closed', next: 'open', previousClosedAt: at(3), awayMs: 4 * HOUR, observedAt: at(5) },
    },
  ];

  test.each(cases)('$name: same id, closedAt cleared, firstSeenAt untouched, one reopened event', ({ stored, patch, event }) => {
    const store = [fakePosting('job-9', { ...stored, firstSeenAt: at(-100) })];
    const { plan, next } = step(store, present('job-9'), 'full', at(5));
    expect(plan.updates).toEqual([{ id: 9, externalId: 'job-9', patch }]);
    expect(plan.inserts).toEqual([]);
    expect(plan.events).toEqual([{ ...event, externalId: 'job-9' }]);
    expect(plan.counts).toEqual({ opened: 0, missing: 0, closed: 0, reopened: 1 });
    expect(next[0]).toMatchObject({ id: 9, lifecycle: 'open', missCount: 0, closedAt: null, firstSeenAt: at(-100), lastSeenAt: at(5) });
    expect('firstSeenAt' in plan.updates[0]!.patch).toBe(false);
  });

  test('a reopen happens in full mode (seen_only never reopens: see the "seen_only" tests)', () => {
    const store = [fakePosting('job-1', { lifecycle: 'missing', missCount: 1 })];
    expect(step(store, present('job-1'), 'full', at(2)).next[0]).toMatchObject({ lifecycle: 'open', missCount: 0 });
  });

  test('reopen, miss again, close again: the second closure has a NEW closedAt, and every state satisfies the CHECKs', () => {
    let store: StoredPosting[] = [fakePosting('job-1')];
    const history: [string, SeenPosting[], number][] = [
      ['missing', [], 1],
      ['closed', [], 2],
      ['open', present('job-1'), 3],
      ['missing', [], 4],
      ['closed', [], 5],
    ];
    const closedAts: (Date | null)[] = [];
    for (const [expected, seen, hours] of history) {
      store = step(store, seen, 'full', at(hours)).next;
      expect(store[0]?.lifecycle).toBe(expected);
      closedAts.push(store[0]?.closedAt ?? null);
    }
    expect(closedAts).toEqual([null, at(2), null, null, at(5)]);
    expect(store[0]?.id).toBe(1);
    expect(store[0]?.firstSeenAt).toEqual(FIRST_SEEN);
    // The excerpt was cleared at the first closure and stays null until D5b refills it: still valid.
    expect(store[0]?.descExcerpt).toBeNull();
  });

  test('a closing patch always carries clearDescription, and no other patch does', () => {
    const states: Partial<StoredPosting>[] = [{}, { lifecycle: 'missing', missCount: 1 }, { lifecycle: 'closed', missCount: 2, closedAt: at(-1), descExcerpt: null }];
    for (const stored of states) {
      for (const seen of [[], present('job-1')]) {
        for (const mode of ['full', 'seen_only', 'none'] as const) {
          const plan = planLifecycle([fakePosting('job-1', stored)], seen, mode, at(2));
          for (const update of plan.updates) {
            expect('clearDescription' in update.patch, `${JSON.stringify(stored)} ${mode}`).toBe(update.patch.lifecycle === 'closed');
          }
        }
      }
    }
  });
});

describe('presence', () => {
  test('listed: false is absent: it is missed and closed like any other, and never inserted', () => {
    const unlisted: SeenPosting[] = [{ externalId: 'job-1', listed: false }, { externalId: 'job-new', listed: false }];
    const first = step([fakePosting('job-1')], unlisted, 'full', at(2));
    expect(first.plan.inserts).toEqual([]);
    expect(first.next).toHaveLength(1);
    expect(first.next[0]).toMatchObject({ lifecycle: 'missing', missCount: 1 });
    expect(first.plan.events.map((event) => event.kind)).toEqual(['missing']);
    expect(step(first.next, unlisted, 'full', at(4)).next[0]).toMatchObject({ lifecycle: 'closed', closedAt: at(4) });
  });

  test('a posting that turns unlisted is not refreshed: its lastSeenAt stays', () => {
    const { plan } = step([fakePosting('job-1')], [{ externalId: 'job-1', listed: false }], 'seen_only', at(2));
    expect(isEmptyPlan(plan)).toBe(true);
  });

  test('an unlisted entry of a closed posting does not reopen it', () => {
    const closed = fakePosting('job-1', { lifecycle: 'closed', missCount: 2, closedAt: at(1), descExcerpt: null });
    expect(isEmptyPlan(step([closed], [{ externalId: 'job-1', listed: false }], 'full', at(5)).plan)).toBe(true);
  });

  test('an id the store does not know is an insert: open, miss 0, first and last seen = observedAt', () => {
    const { plan, next } = step([fakePosting('job-1')], present('job-1', 'job-7', 'job-8'), 'full', at(3));
    expect(plan.inserts).toEqual([
      { externalId: 'job-7', lifecycle: 'open', missCount: 0, closedAt: null, firstSeenAt: at(3), lastSeenAt: at(3) },
      { externalId: 'job-8', lifecycle: 'open', missCount: 0, closedAt: null, firstSeenAt: at(3), lastSeenAt: at(3) },
    ]);
    expect(plan.events.filter((event) => event.kind === 'opened').map((event) => [event.externalId, event.previous, event.next])).toEqual([
      ['job-7', null, 'open'],
      ['job-8', null, 'open'],
    ]);
    expect(next).toHaveLength(3);
  });

  test('seen_only inserts and refreshes open postings, and never misses or reopens; an empty body changes nothing', () => {
    const store = [fakePosting('job-1'), fakePosting('job-2'), fakePosting('job-3', { lifecycle: 'missing', missCount: 1 })];
    const { plan, next } = step(store, present('job-1', 'job-9'), 'seen_only', at(2));
    expect(plan.counts).toEqual({ opened: 1, missing: 0, closed: 0, reopened: 0 });
    expect(plan.updates).toEqual([{ id: 1, externalId: 'job-1', patch: { lastSeenAt: at(2) } }]);
    expect(next[1]).toEqual(store[1]); // absent, untouched
    expect(next[2]).toEqual(store[2]); // missing and absent: no second miss
    expect(isEmptyPlan(step(store, [], 'seen_only', at(2)).plan)).toBe(true);
  });

  test.each(['full', 'seen_only', 'none'] as const)('mode %s with a duplicate id in seen throws, naming it', (mode) => {
    const seen: SeenPosting[] = [...present('job-1', 'job-2'), { externalId: 'job-2', listed: false }];
    expect(() => planLifecycle([], seen, mode, at(1))).toThrow(new RangeError('duplicate externalId in seen: job-2'));
    expect(() => planLifecycle([], seen, mode, at(1))).toThrow(RangeError);
  });

  test('mode none never inserts and never touches a posting, not even lastSeenAt', () => {
    const plan = planLifecycle([fakePosting('job-1'), fakePosting('job-2', { lifecycle: 'closed', missCount: 2, closedAt: at(1), descExcerpt: null })], present('job-1', 'job-2', 'job-3'), 'none', at(5));
    expect(isEmptyPlan(plan)).toBe(true);
    expect(plan.counts).toEqual({ opened: 0, missing: 0, closed: 0, reopened: 0 });
  });
});

describe('seen_only is stricter than full (D5a-3): a suspect body may be a stale cache or a partial outage', () => {
  const missing = { lifecycle: 'missing', missCount: 1, lastSeenAt: at(1) } as const;
  const closed = { lifecycle: 'closed', missCount: 2, lastSeenAt: at(1), closedAt: at(3), descExcerpt: null, descHash: null } as const;

  test.each([
    ['missing', missing],
    ['closed', closed],
  ] as const)('a %s posting that the body lists is left exactly as it is', (_name, stored) => {
    const store = [fakePosting('job-9', stored)];
    const { plan, next } = step(store, present('job-9'), 'seen_only', at(5));
    expect(isEmptyPlan(plan)).toBe(true);
    expect(plan.counts).toEqual({ opened: 0, missing: 0, closed: 0, reopened: 0 });
    expect(next).toEqual(store);
  });

  test.each([
    ['missing', missing, undefined],
    ['closed', closed, at(3)],
  ] as const)('the same %s posting reopens on the next full observation, with the right event', (_name, stored, previousClosedAt) => {
    const store = [fakePosting('job-9', stored)];
    const suspect = step(store, present('job-9'), 'seen_only', at(5));
    const full = step(suspect.next, present('job-9'), 'full', at(6));
    expect(full.plan.events).toEqual([
      { kind: 'reopened', externalId: 'job-9', previous: stored.lifecycle, next: 'open', observedAt: at(6), previousClosedAt: previousClosedAt ?? null, awayMs: 5 * HOUR },
    ]);
    expect(full.next[0]).toMatchObject({ lifecycle: 'open', missCount: 0, closedAt: null, lastSeenAt: at(6) });
  });

  test('an open posting is refreshed and keeps miss count 0; a new id is inserted', () => {
    const { plan, next } = step([fakePosting('job-1')], present('job-1', 'job-2'), 'seen_only', at(2));
    expect(plan.updates).toEqual([{ id: 1, externalId: 'job-1', patch: { lastSeenAt: at(2) } }]);
    expect(plan.inserts.map((insert) => insert.externalId)).toEqual(['job-2']);
    expect(next[0]).toMatchObject({ lifecycle: 'open', missCount: 0, lastSeenAt: at(2) });
  });

  test('nothing is ever missed or closed in seen_only, whatever is stored and absent', () => {
    const store = [fakePosting('job-1'), fakePosting('job-2', missing), fakePosting('job-3', closed)];
    const { plan, next } = step(store, [], 'seen_only', at(9));
    expect(isEmptyPlan(plan)).toBe(true);
    expect(next).toEqual(store);
  });
});

describe('identity: only externalId matches', () => {
  test('a repost with a changed id is a NEW posting; the old one is missed, never matched or deleted (C4, D19)', () => {
    const { plan, next } = step([fakePosting('job-1')], present('job-1-repost'), 'full', at(2));
    expect(plan.inserts.map((insert) => insert.externalId)).toEqual(['job-1-repost']);
    expect(next.map((posting) => [posting.externalId, posting.lifecycle])).toEqual([['job-1', 'missing'], ['job-1-repost', 'open']]);
  });

  test('ids are compared exactly: case and whitespace differ', () => {
    const { plan } = step([fakePosting('Job-1')], present('job-1', 'Job-1 '), 'seen_only', at(2));
    expect(plan.inserts.map((insert) => insert.externalId)).toEqual(['job-1', 'Job-1 ']);
  });

  test('a duplicate id in the store throws (the table is unique per board)', () => {
    expect(() => planLifecycle([fakePosting('job-1'), fakePosting('job-1', { id: 2 })], [], 'full', at(1))).toThrow(/duplicate externalId in existing: job-1/);
  });

  test('an unknown lifecycle in the store throws', () => {
    expect(() => planLifecycle([fakePosting('job-1', { lifecycle: 'gone' as never })], [], 'full', at(1))).toThrow(/unknown lifecycle/);
  });
});

describe('idempotency: a replay changes nothing', () => {
  test('the same feed with the same observedAt gives an empty second plan', () => {
    const store = [fakePosting('job-1'), fakePosting('job-2', { lifecycle: 'closed', missCount: 2, closedAt: at(1), descExcerpt: null })];
    const seen = present('job-1', 'job-3');
    const first = step(store, seen, 'full', at(4));
    expect(isEmptyPlan(first.plan)).toBe(false);
    const second = step(first.next, seen, 'full', at(4));
    expect(isEmptyPlan(second.plan)).toBe(true);
    expect(second.next).toEqual(first.next);
  });

  test('a later observedAt with the same feed yields only lastSeenAt, for open postings with miss 0', () => {
    const seen = present('job-1', 'job-2');
    const first = step([fakePosting('job-1'), fakePosting('job-2')], seen, 'full', at(2));
    const later = step(first.next, seen, 'full', at(4));
    expect(later.plan.updates).toEqual([
      { id: 1, externalId: 'job-1', patch: { lastSeenAt: at(4) } },
      { id: 2, externalId: 'job-2', patch: { lastSeenAt: at(4) } },
    ]);
    expect(later.plan.events).toEqual([]);
  });
});

describe('time (decision 7)', () => {
  interface Case {
    readonly name: string;
    readonly stored: Partial<StoredPosting>;
    readonly seen: SeenPosting[];
    readonly mode: LifecycleMode;
    readonly observedAt: Date;
    readonly empty: boolean;
  }
  const closed = { lifecycle: 'closed', missCount: 2, lastSeenAt: at(1), closedAt: at(10), descExcerpt: null } as const;
  const cases: Case[] = [
    { name: 'older and seen: lastSeenAt never moves backwards', stored: { lastSeenAt: at(10) }, seen: present('job-1'), mode: 'full', observedAt: at(5), empty: true },
    { name: 'older and absent: no miss is applied from the past', stored: { lastSeenAt: at(10) }, seen: [], mode: 'full', observedAt: at(5), empty: true },
    { name: 'older, missing and seen: does not reopen', stored: { lifecycle: 'missing', missCount: 1, lastSeenAt: at(10) }, seen: present('job-1'), mode: 'full', observedAt: at(5), empty: true },
    { name: 'older than the closure (closedAt), newer than the last sighting: does not reopen', stored: closed, seen: present('job-1'), mode: 'full', observedAt: at(5), empty: true },
    { name: 'older than the closure and absent: nothing', stored: closed, seen: [], mode: 'full', observedAt: at(5), empty: true },
    { name: 'exactly the closure time and seen: it is not older, so it reopens', stored: closed, seen: present('job-1'), mode: 'full', observedAt: at(10), empty: false },
    { name: 'exactly lastSeenAt and seen: nothing differs', stored: { lastSeenAt: at(10) }, seen: present('job-1'), mode: 'full', observedAt: at(10), empty: true },
    { name: 'exactly lastSeenAt and absent: no miss (a miss needs a strictly later observation)', stored: { lastSeenAt: at(10) }, seen: [], mode: 'full', observedAt: at(10), empty: true },
    { name: 'a missing posting exactly at lastSeenAt and absent: no closing', stored: { lifecycle: 'missing', missCount: 1, lastSeenAt: at(10) }, seen: [], mode: 'full', observedAt: at(10), empty: true },
    { name: 'a millisecond after lastSeenAt and absent: the miss applies', stored: { lastSeenAt: at(10) }, seen: [], mode: 'full', observedAt: new Date(at(10).getTime() + 1), empty: false },
    { name: 'newer and seen: refreshed', stored: { lastSeenAt: at(10) }, seen: present('job-1'), mode: 'full', observedAt: at(11), empty: false },
  ];

  test.each(cases)('$name', ({ stored, seen, mode, observedAt, empty }) => {
    const plan = planLifecycle([fakePosting('job-1', stored)], seen, mode, observedAt);
    expect(isEmptyPlan(plan)).toBe(empty);
  });

  test('an older observation does not stop OTHER postings, and still inserts new ids', () => {
    const store = [fakePosting('job-1', { lastSeenAt: at(10) }), fakePosting('job-2', { lastSeenAt: at(1) })];
    const { plan } = step(store, present('job-3'), 'full', at(5));
    expect(plan.updates.map((update) => update.externalId)).toEqual(['job-2']);
    expect(plan.inserts.map((insert) => insert.externalId)).toEqual(['job-3']);
  });

  test.each([[new Date(Number.NaN)], [new Date('nope')]])('an invalid observedAt (%s) throws', (bad) => {
    expect(() => planLifecycle([], [], 'full', bad)).toThrow(RangeError);
    expect(() => planLifecycle([], [], 'none', bad)).toThrow(RangeError);
  });

  test('a non-Date observedAt throws', () => {
    expect(() => planLifecycle([], [], 'full', '2026-12-22T00:00:00Z' as unknown as Date)).toThrow(RangeError);
  });

  test('the plan keeps the injected time and an insert is stamped with exactly that instant', () => {
    const observedAt = at(2);
    const plan = planLifecycle([], present('job-1'), 'full', observedAt);
    expect(plan.observedAt).toBe(observedAt);
    expect(plan.inserts[0]?.firstSeenAt.getTime()).toBe(observedAt.getTime());
  });
});

describe('misses need a strictly later observation (D5a-1)', () => {
  test('two absent observations at the same observedAt as lastSeenAt close nothing', () => {
    let store: StoredPosting[] = [fakePosting('job-1', { lastSeenAt: at(10) })];
    for (let n = 0; n < 2; n++) {
      const { plan, next } = step(store, [], 'full', at(10));
      expect(isEmptyPlan(plan), `observation ${n + 1}`).toBe(true);
      store = next;
    }
    expect(store[0]).toMatchObject({ lifecycle: 'open', missCount: 0, closedAt: null });
  });

  test('one observedAt 1 ms later applies a miss, and the next later one closes', () => {
    const store = [fakePosting('job-1', { lastSeenAt: at(10) })];
    const later = new Date(at(10).getTime() + 1);
    const first = step(store, [], 'full', later);
    expect(first.next[0]).toMatchObject({ lifecycle: 'missing', missCount: 1 });
    const second = step(first.next, [], 'full', new Date(later.getTime() + 1));
    expect(second.next[0]).toMatchObject({ lifecycle: 'closed', missCount: 2 });
  });

  test('the same holds against closedAt: a miss never lands at or before it', () => {
    const odd = fakePosting('job-1', { lifecycle: 'missing', missCount: 1, lastSeenAt: at(1), closedAt: at(5) });
    expect(isEmptyPlan(planLifecycle([odd], [], 'full', at(5)))).toBe(true);
    expect(isEmptyPlan(planLifecycle([odd], [], 'full', at(4)))).toBe(true);
  });

  test('a posting that is seen is still refreshed at exactly lastSeenAt or closedAt (only misses are strict)', () => {
    const closed = fakePosting('job-1', { lifecycle: 'closed', missCount: 2, lastSeenAt: at(1), closedAt: at(5), descExcerpt: null });
    expect(planLifecycle([closed], present('job-1'), 'full', at(5)).counts.reopened).toBe(1);
  });
});

describe('stored dates are validated (D5a-4)', () => {
  const closedRow = { lifecycle: 'closed', missCount: 2, lastSeenAt: at(1), closedAt: at(3), descExcerpt: null } as const;

  test.each(['firstSeenAt', 'lastSeenAt', 'closedAt'] as const)('an Invalid Date in %s throws RangeError naming the posting and the field', (field) => {
    const bad = fakePosting('job-42', { ...closedRow, [field]: new Date(Number.NaN) });
    for (const mode of ['full', 'seen_only', 'none'] as const) {
      for (const seen of [[], present('job-42')]) {
        const attempt = () => planLifecycle([bad], seen, mode, at(5));
        expect(attempt, `${mode}`).toThrow(RangeError);
        expect(attempt, `${mode}`).toThrow(new RegExp(`job-42.*${field}|${field}.*job-42`));
      }
    }
  });

  test.each(['firstSeenAt', 'lastSeenAt', 'closedAt'] as const)('a non-Date %s throws RangeError too', (field) => {
    const bad = fakePosting('job-42', { ...closedRow, [field]: '2026-12-01T00:00:00Z' as unknown as Date });
    expect(() => planLifecycle([bad], [], 'full', at(5))).toThrow(RangeError);
  });

  test('a null closedAt is fine (open and missing postings have none)', () => {
    expect(() => planLifecycle([fakePosting('job-1')], [], 'full', at(5))).not.toThrow();
  });
});

describe('descriptionNeeded (D5a-2): D5b must refill the excerpt after a reopen from closed', () => {
  test('present on a reopen from closed, even though input_hash may be unchanged', () => {
    const closed = fakePosting('job-1', { lifecycle: 'closed', missCount: 2, lastSeenAt: at(1), closedAt: at(3), descExcerpt: null, descHash: null });
    const plan = planLifecycle([closed], present('job-1'), 'full', at(5));
    expect(plan.updates[0]?.patch.descriptionNeeded).toBe(true);
    expect('clearDescription' in plan.updates[0]!.patch).toBe(false);
  });

  test('absent on a reopen from missing', () => {
    const plan = planLifecycle([fakePosting('job-1', { lifecycle: 'missing', missCount: 1 })], present('job-1'), 'full', at(5));
    expect(plan.updates[0]?.patch).toEqual({ lifecycle: 'open', missCount: 0, lastSeenAt: at(5) });
    expect('descriptionNeeded' in plan.updates[0]!.patch).toBe(false);
  });

  test('absent everywhere else: for every stored state, mode and presence the flag appears only with a reopen from closed', () => {
    const states: Partial<StoredPosting>[] = [{}, { lifecycle: 'missing', missCount: 1 }, { lifecycle: 'closed', missCount: 2, closedAt: at(-1), descExcerpt: null }];
    for (const stored of states) {
      for (const seen of [[], present('job-1')]) {
        for (const mode of ['full', 'seen_only', 'none'] as const) {
          const plan = planLifecycle([fakePosting('job-1', stored)], seen, mode, at(2));
          for (const update of plan.updates) {
            const reopenFromClosed = stored.lifecycle === 'closed' && update.patch.lifecycle === 'open';
            expect('descriptionNeeded' in update.patch, `${JSON.stringify(stored)} ${mode}`).toBe(reopenFromClosed);
          }
        }
      }
    }
  });

  test('reopen, close and reopen: each reopen from closed carries it, a closing patch never does', () => {
    let store: StoredPosting[] = [fakePosting('job-1')];
    const flags: boolean[] = [];
    for (const [seen, hours] of [[[], 1], [[], 2], [present('job-1'), 3], [[], 4], [[], 5], [present('job-1'), 6]] as const) {
      const result = step(store, seen, 'full', at(hours));
      flags.push(result.plan.updates.some((update) => 'descriptionNeeded' in update.patch));
      store = result.next;
    }
    expect(flags).toEqual([false, false, true, false, false, true]);
  });
});

describe('events and counts', () => {
  test('one observation that opens, misses, closes and reopens counts each once', () => {
    const store = [
      fakePosting('job-1'), // open, absent: missing
      fakePosting('job-2', { lifecycle: 'missing', missCount: 1 }), // missing, absent: closed
      fakePosting('job-3', { lifecycle: 'closed', missCount: 2, closedAt: at(-3), lastSeenAt: at(-9), descExcerpt: null }), // closed, seen: reopened
      fakePosting('job-4'), // open, seen
    ];
    const { plan } = step(store, present('job-3', 'job-4', 'job-5'), 'full', at(2));
    expect(plan.counts).toEqual({ opened: 1, missing: 1, closed: 1, reopened: 1 });
    expect(plan.events.map((event) => [event.kind, event.externalId, event.previous, event.next])).toEqual([
      ['missing', 'job-1', 'open', 'missing'],
      ['closed', 'job-2', 'missing', 'closed'],
      ['reopened', 'job-3', 'closed', 'open'],
      ['opened', 'job-5', null, 'open'],
    ]);
    for (const event of plan.events) expect(event.observedAt).toEqual(at(2));
  });
});
