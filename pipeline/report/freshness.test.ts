// Row D22: the freshness sample in the weekly report. No database. A sample of this week fills its own section; absent, stale, malformed or unreadable it reads "unavailable" with its reason
// and shows no figure, never a crash and never a made-up number. Everything else of the report is unchanged by it (the existing goldens do not move).
import { describe, expect, test } from 'vitest';
import { fifty, resultOf } from '../freshness/testing/results.ts';
import { buildReport, FRESHNESS_MALFORMED, FRESHNESS_STALE, FRESHNESS_UNREADABLE, UNAVAILABLE } from './build.ts';
import { renderMarkdown } from './render.ts';
import { input, WINDOW } from './testing/inputs.ts';
import { computeWindow } from './window.ts';
import type { FreshnessInput } from './types.ts';

const given = (value: unknown): FreshnessInput => ({ state: 'given', value });
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
/** A sample taken `generatedAt`, as the sampler writes it (the week field follows the instant). */
const taken = (generatedAt: string, week: string, open = 49, closed = 1) => json(fifty(open, closed, { generatedAt, finishedAt: generatedAt, week }));

describe('without a freshness input: today\'s report, unchanged', () => {
  const report = buildReport(input());

  test('the slot is unavailable with the reason it always had, and the list of what is not available keeps it', () => {
    expect(report.freshness).toEqual({ state: 'unavailable', reason: 'the sampler is row D22' });
    expect(report.unavailable).toEqual(UNAVAILABLE);
    expect(report.unavailable.find((item) => item.id === 'freshness_sample')?.reason).toBe('the sampler is row D22');
  });

  test('the Markdown has no freshness section, and says it is not available in its list', () => {
    const text = renderMarkdown(report);
    expect(text).not.toContain('## Freshness sample');
    expect(text).toContain('- **Automated freshness sample (AC-F5):** unavailable (the sampler is row D22).');
  });
});

describe('with a sample of this week', () => {
  const sample = taken('2026-12-24T10:00:00.000Z', '2026-W52');
  const report = buildReport(input({ freshness: given(sample) }));

  test('the slot holds the validated result and its figures', () => {
    expect(report.freshness.state).toBe('ok');
    if (report.freshness.state !== 'ok') return;
    expect(report.freshness.value.result.week).toBe('2026-W52');
    expect(report.freshness.value.summary).toMatchObject({ sampled: 50, verified: 50, open: 49, closed: 1, headline: { state: 'ok', openPercent: 98, met: true } });
  });

  test('it leaves the "not available" list (it has its own section) and no other item moves', () => {
    expect(report.unavailable.map((item) => item.id)).toEqual(UNAVAILABLE.filter((item) => item.id !== 'freshness_sample').map((item) => item.id));
  });

  test('golden: the busy week with its freshness section', async () => {
    await expect(renderMarkdown(report)).toMatchFileSnapshot('./testing/busy-freshness.golden.md');
  });

  test('the section says met / not met, lists every closed posting and names the weaker method', () => {
    const text = renderMarkdown(report);
    expect(text).toContain('## Freshness sample (AC-F5)');
    expect(text).toContain('Headline: 98 % open (49 open of 50 verified). Target 98 %: met.');
    expect(text).toContain('### Closed postings');
    expect(text).toContain('board_list check is weaker');
    expect(text).not.toContain('Automated freshness sample (AC-F5):** unavailable');
  });

  test('a sample that misses the target says "not met"', () => {
    const worse = buildReport(input({ freshness: given(taken('2026-12-24T10:00:00.000Z', '2026-W52', 48, 2)) }));
    expect(renderMarkdown(worse)).toContain('Headline: 96 % open (48 open of 50 verified). Target 98 %: not met.');
  });

  test('the report\'s other sections are exactly what they were without it', () => {
    const without = buildReport(input());
    const strip = (value: typeof report): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'freshness' && key !== 'unavailable'));
    expect(strip(report)).toEqual(strip(without));
  });
});

describe('a sample that cannot be shown', () => {
  const stale = (value: unknown, window = WINDOW) => buildReport(input({ window, freshness: given(value) }));

  test.each([
    ['taken the week before', taken('2026-12-18T10:00:00.000Z', '2026-W51')],
    ['taken a month ago', taken('2026-11-20T10:00:00.000Z', '2026-W47')],
    ['taken just before the week started', taken('2026-12-21T05:59:59.000Z', '2026-W52')],
    ['dated in the future (a clock that is wrong)', taken('2026-12-29T10:00:00.000Z', '2026-W53')],
  ])('%s reads "unavailable: stale sample", with no figure from it', (_name, sample) => {
    const report = stale(sample);
    expect(report.freshness).toEqual({ state: 'unavailable', reason: FRESHNESS_STALE });
    expect(FRESHNESS_STALE).toBe('stale sample');
    expect(report.unavailable.find((item) => item.id === 'freshness_sample')?.reason).toBe('stale sample');
    const text = renderMarkdown(report);
    expect(text).not.toContain('## Freshness sample');
    expect(text).not.toContain('% open');
    expect(text).toContain('- **Automated freshness sample (AC-F5):** unavailable (stale sample).');
  });

  test('the edges of the week are inside it: taken at its start and at its end', () => {
    expect(stale(taken('2026-12-21T06:00:00.000Z', '2026-W52')).freshness.state).toBe('ok');
    expect(stale(taken('2026-12-28T06:00:00.000Z', '2026-W53')).freshness.state).toBe('ok');
  });

  test('a pinned older week: a sample of today is not that week\'s, and one older than 8 days before the report is stale even inside its week', () => {
    const pinned = computeWindow(new Date('2026-12-28T06:00:00.000Z'), new Date('2026-12-07T00:00:00.000Z')); // 7 to 14 December, reported on the 28th
    expect(stale(taken('2026-12-27T10:00:00.000Z', '2026-W52'), pinned).freshness).toEqual({ state: 'unavailable', reason: 'stale sample' });
    expect(stale(taken('2026-12-10T10:00:00.000Z', '2026-W50'), pinned).freshness).toEqual({ state: 'unavailable', reason: 'stale sample' }); // inside the pinned week, 18 days old
    const recent = computeWindow(new Date('2026-12-28T06:00:00.000Z'), new Date('2026-12-20T00:00:00.000Z')); // 20 to 27 December
    expect(stale(taken('2026-12-21T10:00:00.000Z', '2026-W52'), recent).freshness.state).toBe('ok'); // 7 days old
    expect(stale(taken('2026-12-19T10:00:00.000Z', '2026-W51'), recent).freshness).toEqual({ state: 'unavailable', reason: 'stale sample' }); // outside the pinned week
  });

  test.each([
    ['an empty object', {}],
    ['null', null],
    ['a list', []],
    ['a number', 42],
    ['a string', '{"schema":1}'],
    ['another schema', { ...(taken('2026-12-24T10:00:00.000Z', '2026-W52') as object), schema: 2 }],
    ['a result with a verdict that does not exist', (() => { const t = taken('2026-12-24T10:00:00.000Z', '2026-W52') as { postings: Record<string, unknown>[] }; t.postings[0] = { ...t.postings[0], verdict: 'maybe' }; return t; })()],
    ['a result whose counts disagree', { ...(taken('2026-12-24T10:00:00.000Z', '2026-W52') as object), visibleCount: 3 }],
    ['a result with a week that is not its instant\'s', taken('2026-12-24T10:00:00.000Z', '2026-W40')],
    ['a deeply nested object', JSON.parse(`${'{"a":'.repeat(500)}1${'}'.repeat(500)}`)],
  ])('%s reads "unavailable: malformed freshness file", never a crash and never a number', (_name, value) => {
    const report = buildReport(input({ freshness: given(value) }));
    expect(report.freshness).toEqual({ state: 'unavailable', reason: FRESHNESS_MALFORMED });
    expect(FRESHNESS_MALFORMED).toBe('malformed freshness file');
    expect(report.unavailable.find((item) => item.id === 'freshness_sample')?.reason).toBe('malformed freshness file');
    const text = renderMarkdown(report);
    expect(text).not.toContain('% open');
    expect(text).toContain('unavailable (malformed freshness file)');
  });

  test('an unreadable file (not found, too big, not JSON) reads "could not be read", never "malformed" (row D27c)', () => {
    const report = buildReport(input({ freshness: { state: 'unreadable' } }));
    expect(report.freshness).toEqual({ state: 'unavailable', reason: FRESHNESS_UNREADABLE });
    expect(FRESHNESS_UNREADABLE).toBe('freshness file could not be read');
    expect(report.unavailable.find((item) => item.id === 'freshness_sample')?.reason).toBe('freshness file could not be read');
    expect(renderMarkdown(report)).not.toContain('malformed');
  });

  test('an empty sample of this week (no visible posting) is a section with an unavailable headline, not a number', () => {
    const empty = json(resultOf([], { generatedAt: '2026-12-24T10:00:00.000Z', finishedAt: '2026-12-24T10:00:00.000Z', week: '2026-W52', visibleCount: 0, sampledAll: true }));
    const text = renderMarkdown(buildReport(input({ freshness: given(empty) })));
    expect(text).toContain('Headline: unavailable: nothing was sampled: no posting was visible.');
    expect(text).not.toContain('% open');
  });
});
