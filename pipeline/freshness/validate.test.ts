// Row D22: reading a result back. The weekly report trusts nothing in the file: a clean object or "malformed", never a half-read one. Pure.
import { describe, expect, test } from 'vitest';
import { parseFreshnessResult } from './validate.ts';
import { fifty, resultOf } from './testing/results.ts';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- a file read back from disk: any shape
const good = (): Loose => JSON.parse(JSON.stringify(fifty(48, 1)));

describe('parseFreshnessResult', () => {
  test('a result written by the sampler reads back to the same value (through JSON)', () => {
    const result = fifty(48, 1);
    expect(parseFreshnessResult(JSON.parse(JSON.stringify(result)))).toEqual({ ok: true, value: result });
  });

  test('an extra key is dropped, never carried on (only the known fields come out)', () => {
    const file = good();
    file.note = '<script>alert(1)</script>';
    file.postings[0].title = 'a title that must never reach the report';
    const parsed = parseFreshnessResult(file);
    expect(parsed.ok).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain('script');
    expect(JSON.stringify(parsed)).not.toContain('title');
  });

  test.each([
    ['a non-object', 'text'],
    ['null', null],
    ['a list', []],
  ])('%s is malformed', (_name, value) => {
    expect(parseFreshnessResult(value).ok).toBe(false);
  });

  test.each<[string, (file: Loose) => void]>([
    ['another schema', (f) => (f.schema = 2)],
    ['no schema', (f) => delete f.schema],
    ['a generatedAt that is not ISO', (f) => (f.generatedAt = 'yesterday')],
    ['a generatedAt without a zone', (f) => (f.generatedAt = '2026-12-22T10:30:00')],
    ['a sample that finished before it started', (f) => (f.finishedAt = '2026-12-22T10:00:00.000Z')],
    ['a week that is not the ISO week of the instant', (f) => (f.week = '2026-W51')],
    ['a seed with spaces and markup', (f) => (f.seed = '<b>x</b> y')],
    ['a sample size of 51', (f) => (f.sampleSize = 51)],
    ['a sample size of 0', (f) => (f.sampleSize = 0)],
    ['a fractional visible count', (f) => (f.visibleCount = 3.5)],
    ['sampledAll that disagrees with the counts', (f) => (f.sampledAll = true)],
    ['a budget of 0', (f) => (f.budgetMs = 0)],
    ['budgetExhausted as text', (f) => (f.budgetExhausted = 'no')],
    ['more check requests than network requests', (f) => (f.checkRequests = f.networkRequests + 1)],
    ['postings that are not a list', (f) => (f.postings = {})],
    ['fewer postings than the counts say', (f) => f.postings.pop()],
    ['a repeated posting id', (f) => (f.postings[1].postingId = f.postings[0].postingId)],
    ['a negative id', (f) => (f.postings[0].postingId = -1)],
    ['an ats with capitals', (f) => (f.postings[0].ats = 'Greenhouse')],
    ['a host with a path', (f) => (f.postings[0].host = 'example.com/x')],
    ['an external id with a space', (f) => (f.postings[0].externalId = 'a b')],
    ['a method that does not exist', (f) => (f.postings[0].method = 'headless_browser')],
    ['a verdict that does not exist', (f) => (f.postings[0].verdict = 'maybe')],
    ['an unverifiable posting with no reason', (f) => ((f.postings[49].verdict = 'unverifiable'), (f.postings[49].reason = null))],
    ['an unverifiable posting with a reason that is not in the enum', (f) => ((f.postings[49].verdict = 'unverifiable'), (f.postings[49].reason = 'because'))],
    ['an open posting that carries a reason', (f) => (f.postings[0].reason = 'network')],
    ['a closed posting with no method', (f) => (f.postings[0].method = 'none')],
    ['a last-seen time that is not an instant', (f) => (f.postings[0].lastSeenAt = 'recently')],
  ])('%s is malformed', (_name, break_) => {
    const file = good();
    break_(file);
    expect(parseFreshnessResult(file).ok).toBe(false);
  });

  test('fewer than 50 visible: all of them, sampledAll true, and the counts must say so', () => {
    const few = resultOf([{ verdict: 'open' }, { verdict: 'closed' }, { verdict: 'unverifiable', reason: 'budget' }], { visibleCount: 3, sampledAll: true });
    expect(parseFreshnessResult(JSON.parse(JSON.stringify(few))).ok).toBe(true);
    expect(parseFreshnessResult({ ...JSON.parse(JSON.stringify(few)), sampledAll: false }).ok).toBe(false);
    expect(parseFreshnessResult({ ...JSON.parse(JSON.stringify(few)), visibleCount: 2 }).ok).toBe(false);
  });

  test('zero visible postings is a valid, empty result', () => {
    const none = resultOf([], { visibleCount: 0, sampledAll: true });
    expect(parseFreshnessResult(JSON.parse(JSON.stringify(none))).ok).toBe(true);
  });

  test('a method of none is valid only for a posting that could not be checked at all (no_method)', () => {
    const file = good();
    file.postings[0] = { ...file.postings[0], method: 'none', verdict: 'unverifiable', reason: 'no_method' };
    expect(parseFreshnessResult(file).ok).toBe(true);
    file.postings[0].reason = 'network';
    expect(parseFreshnessResult(file).ok).toBe(false);
  });
});
