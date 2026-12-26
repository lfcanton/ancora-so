// Row D27d: the report copies the classifier's marker and the grammar of the text it writes into `fetches.error` for a capped run (the report package imports nothing of another package). This test pins the copies against the
// classifier's OWN text, for a run that made progress, one that did not, and one whose number owed is only a floor.
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../core/adapter.ts';
import { classifyFetch, DETAILS_DEFERRED_MARKER } from '../core/classifyFetch.ts';
import { observe } from '../core/adapter.ts';
import { fakeBoard } from '../core/fakes.ts';
import { makePostings, parsedBody } from '../core/fixtures/postings.ts';
import { CONVERGING_WINDOW_MS, DAY_MS, DETAILS_DEFERRED_GRAMMAR, DETAILS_DEFERRED_MARKER as REPORT_MARKER, STALLED_MIN_RUNS } from './constants.ts';

const run = (postings: number, deferred: number, floor = false, unchanged = 0): string => {
  const list = makePostings(postings);
  const stored = Array.from({ length: unchanged }, (_, i) => ({ externalId: `known-${i}`, revision: 'r' }));
  const body = parsedBody(0, { postings: list, unchanged: stored, details: { required: postings, succeeded: postings, deferred, ...(floor ? { deferredIsFloor: true } : {}) }, pagination: { totalReported: floor ? null : postings + unchanged + deferred } });
  const result: FetchResult = { kind: 'ok', status: 200, body };
  const classification = classifyFetch(observe({ now: () => new Date('2026-12-28T05:00:00.000Z') } as never, result), fakeBoard({ lastJobCount: null }));
  expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
  return classification.detail;
};

describe('the report reads the classifier\'s text back', () => {
  test('the marker is the classifier\'s', () => {
    expect(REPORT_MARKER).toBe(DETAILS_DEFERRED_MARKER);
  });

  test.each([
    ['progress', run(3, 4, false, 2), ['3', '4', '', '2']],
    ['no progress', run(0, 727), ['0', '727', '', '0']],
    ['a floor (the list did not finish)', run(0, 1, true), ['0', '1', '+', '0']],
  ] as const)('%s: the grammar matches the start of the text and captures added, owed, the floor sign and stored', (_name, text, groups) => {
    const match = new RegExp(DETAILS_DEFERRED_GRAMMAR).exec(text);
    expect(match?.slice(1)).toEqual([...groups]);
    expect(text.startsWith(REPORT_MARKER)).toBe(true);
  });

  test('the windows: a converging board is one with a capped run in the last day; a stall is two runs of it whose latest two made no progress', () => {
    expect(CONVERGING_WINDOW_MS).toBe(DAY_MS);
    expect(STALLED_MIN_RUNS).toBe(2);
  });
});
