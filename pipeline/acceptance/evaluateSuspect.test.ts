// Row D5b: suspect acceptance as a state table (contracts C2 row 2, architecture §4.3). Tests are
// tables of cases in data; time comes only from the values below, never from a clock.
import { describe, expect, test } from 'vitest';
import { DEFAULT_POLICY, makePolicy } from '../core/policy.ts';
import { evaluateSuspect, type PreviousFetch, type StoredOutcome } from './evaluateSuspect.ts';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const T0 = new Date('2026-12-22T00:00:00.000Z').getTime();
/** A time `hours` after T0 (a number of hours, fractional allowed). */
const at = (hours: number) => new Date(T0 + hours * HOUR);

/** `[hoursAfterT0, outcome, jobCount, reportedTotal]` rows, in any order: the function sorts. */
type Row = readonly [number, StoredOutcome, number | null, number | null];
const rows = (list: readonly Row[]): PreviousFetch[] => list.map(([hours, outcome, jobCount, reportedTotal]) => ({ at: at(hours), outcome, jobCount, reportedTotal }));

interface Case {
  readonly name: string;
  readonly current: { count: number; total: number | null; hours: number };
  readonly previous: readonly Row[];
  readonly accepted: boolean;
  readonly streak: number;
  /** Hours after T0 of `suspectSince`, or null. */
  readonly since: number | null;
}

const CASES: readonly Case[] = [
  { name: 'three over 6 h accepts', current: { count: 0, total: null, hours: 6 }, previous: [[3, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: true, streak: 0, since: null },
  { name: 'exactly 6 h accepts', current: { count: 0, total: null, hours: 6 }, previous: [[3, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: true, streak: 0, since: null },
  { name: 'three over 5 h 59 min does not accept', current: { count: 0, total: null, hours: 6 - 1 / 60 }, previous: [[3, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 3, since: 0 },
  { name: 'three observations 6 h and 1 ms apart accept (start to start)', current: { count: 2, total: 9, hours: 6 + 1 / 3_600_000 }, previous: [[3, 'suspect', 2, 9], [0, 'suspect', 2, 9]], accepted: true, streak: 0, since: null },
  { name: 'two observations never accept, however far apart', current: { count: 0, total: null, hours: 10 }, previous: [[0, 'suspect', 0, null]], accepted: false, streak: 2, since: 0 },
  { name: 'the first suspect observation: streak 1', current: { count: 0, total: null, hours: 0 }, previous: [], accepted: false, streak: 1, since: 0 },
  { name: 'four over 9 h accept (more than the minimum)', current: { count: 3, total: null, hours: 9 }, previous: [[6, 'suspect', 3, null], [3, 'suspect', 3, null], [0, 'suspect', 3, null]], accepted: true, streak: 0, since: null },
  { name: 'a conflicting count resets the streak', current: { count: 0, total: null, hours: 6 }, previous: [[3, 'suspect', 1, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 6 },
  { name: 'a conflicting count older in the chain stops the walk there', current: { count: 0, total: null, hours: 6 }, previous: [[3, 'suspect', 0, null], [0, 'suspect', 2, null]], accepted: false, streak: 2, since: 3 },
  { name: 'a changed pagination total resets the streak', current: { count: 0, total: 5, hours: 6 }, previous: [[3, 'suspect', 0, 4], [0, 'suspect', 0, 4]], accepted: false, streak: 1, since: 6 },
  { name: 'a total that appears (null to a number) is a different total', current: { count: 0, total: 4, hours: 6 }, previous: [[3, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 6 },
  { name: 'a failed row in between is skipped', current: { count: 0, total: null, hours: 6 }, previous: [[4, 'failed', null, null], [3, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: true, streak: 0, since: null },
  { name: 'failed rows at the end of the chain are skipped too', current: { count: 0, total: null, hours: 6 }, previous: [[5, 'failed', null, null], [3, 'suspect', 0, null], [1, 'failed', null, null], [0, 'suspect', 0, null], [-1, 'failed', null, null]], accepted: true, streak: 0, since: null },
  { name: 'only failed rows: the streak is just the current one', current: { count: 0, total: null, hours: 6 }, previous: [[3, 'failed', null, null], [0, 'failed', null, null]], accepted: false, streak: 1, since: 6 },
  { name: 'a healthy row in between resets', current: { count: 0, total: null, hours: 6 }, previous: [[4, 'healthy', 0, null], [3, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 6 },
  { name: 'a healthy row with the same count still resets', current: { count: 0, total: null, hours: 6 }, previous: [[4, 'healthy', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 6 },
  { name: 'a not_found row in between resets', current: { count: 0, total: null, hours: 6 }, previous: [[4, 'not_found', null, null], [3, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 6 },
  { name: 'a gap of more than 12 h resets (between two counted rows)', current: { count: 0, total: null, hours: 25 }, previous: [[12.5, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 25 },
  { name: 'a gap of exactly 12 h still counts', current: { count: 0, total: null, hours: 24 }, previous: [[12, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: true, streak: 0, since: null },
  { name: 'the gap is measured across a failed row (counted observations only)', current: { count: 0, total: null, hours: 13.5 }, previous: [[7, 'failed', null, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 13.5 },
  { name: 'a long gap in the middle ends the walk, the newer part keeps its streak', current: { count: 0, total: null, hours: 40 }, previous: [[37, 'suspect', 0, null], [10, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 2, since: 37 },
  { name: 'a row after the current one (disordered history) cannot extend the streak', current: { count: 0, total: null, hours: 3 }, previous: [[4, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: false, streak: 1, since: 3 },
  { name: 'two rows at the same instant both count (a tie is not a gap)', current: { count: 0, total: null, hours: 6 }, previous: [[0, 'suspect', 0, null], [0, 'suspect', 0, null]], accepted: true, streak: 0, since: null },
  { name: 'rows given oldest first are read newest first', current: { count: 0, total: null, hours: 6 }, previous: [[0, 'suspect', 0, null], [3, 'suspect', 0, null]], accepted: true, streak: 0, since: null },
  { name: 'a 1-job board returning 0 once: streak 1, nothing accepted', current: { count: 0, total: null, hours: 0 }, previous: [[-3, 'healthy', 1, null]], accepted: false, streak: 1, since: 0 },
];

describe('evaluateSuspect', () => {
  test.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const verdict = evaluateSuspect({ count: c.current.count, totalReported: c.current.total, at: at(c.current.hours) }, rows(c.previous), DEFAULT_POLICY);
    expect(verdict.accepted).toBe(c.accepted);
    expect(verdict.streak).toBe(c.streak);
    expect(verdict.suspectSince?.getTime() ?? null).toBe(c.since === null ? null : at(c.since).getTime());
  });

  test('acceptance resets the cache values: streak 0 and suspectSince null', () => {
    const verdict = evaluateSuspect({ count: 0, totalReported: null, at: at(6) }, rows([[3, 'suspect', 0, null], [0, 'suspect', 0, null]]), DEFAULT_POLICY);
    expect(verdict).toEqual({ accepted: true, streak: 0, suspectSince: null });
  });

  test('a streak that is not accepted names its oldest observation as suspectSince', () => {
    const verdict = evaluateSuspect({ count: 0, totalReported: null, at: at(3) }, rows([[0, 'suspect', 0, null]]), DEFAULT_POLICY);
    expect(verdict).toEqual({ accepted: false, streak: 2, suspectSince: at(0) });
  });

  test('the policy decides: 2 observations over 1 h, or 3 over 12 h', () => {
    const quick = makePolicy({ suspectAcceptObservations: 2, suspectAcceptSpanMs: HOUR });
    expect(evaluateSuspect({ count: 0, totalReported: null, at: at(1) }, rows([[0, 'suspect', 0, null]]), quick).accepted).toBe(true);
    expect(evaluateSuspect({ count: 0, totalReported: null, at: at(1 - 1 / 60) }, rows([[0, 'suspect', 0, null]]), quick).accepted).toBe(false);
    const slow = makePolicy({ suspectAcceptSpanMs: 12 * HOUR });
    expect(evaluateSuspect({ count: 0, totalReported: null, at: at(6) }, rows([[3, 'suspect', 0, null], [0, 'suspect', 0, null]]), slow).accepted).toBe(false);
    expect(evaluateSuspect({ count: 0, totalReported: null, at: at(12) }, rows([[6, 'suspect', 0, null], [0, 'suspect', 0, null]]), slow).accepted).toBe(true);
  });

  test('it does not mutate its input', () => {
    const previous = rows([[0, 'suspect', 0, null], [3, 'suspect', 0, null]]);
    const copy = previous.map((row) => ({ ...row }));
    evaluateSuspect({ count: 0, totalReported: null, at: at(6) }, previous, DEFAULT_POLICY);
    expect(previous).toEqual(copy);
  });

  test('an invalid date is a RangeError', () => {
    expect(() => evaluateSuspect({ count: 0, totalReported: null, at: new Date('x') }, [], DEFAULT_POLICY)).toThrow(RangeError);
    expect(() => evaluateSuspect({ count: 0, totalReported: null, at: at(0) }, [{ at: new Date('x'), outcome: 'suspect', jobCount: 0, reportedTotal: null }], DEFAULT_POLICY)).toThrow(RangeError);
  });
});

describe('the policy field of the gap', () => {
  test('the default is 12 h and the acceptance default can be reached with it', () => {
    expect(DEFAULT_POLICY.suspectStreakMaxGapMs).toBe(12 * HOUR);
    expect(DEFAULT_POLICY.suspectStreakMaxGapMs * (DEFAULT_POLICY.suspectAcceptObservations - 1)).toBeGreaterThanOrEqual(DEFAULT_POLICY.suspectAcceptSpanMs);
  });

  test('makePolicy refuses a gap that makes acceptance impossible, and a nonsensical one', () => {
    expect(() => makePolicy({ suspectStreakMaxGapMs: 2 * HOUR })).toThrow(/too small/);
    expect(() => makePolicy({ suspectStreakMaxGapMs: 0 })).toThrow(RangeError);
    expect(() => makePolicy({ suspectStreakMaxGapMs: 3 * HOUR })).not.toThrow();
  });

  test('a 3 h refetch cadence (suspectRefetchMs) fits inside the 12 h gap, so three observations span 6 h', () => {
    expect(DEFAULT_POLICY.suspectRefetchMs * 2).toBeGreaterThanOrEqual(DEFAULT_POLICY.suspectAcceptSpanMs);
    expect(DEFAULT_POLICY.suspectRefetchMs + 30 * MINUTE).toBeLessThan(DEFAULT_POLICY.suspectStreakMaxGapMs);
  });
});
