// Row D22: the Markdown of a freshness result, as goldens (`testing/*.golden.md`), and the sentences it must carry. Pure.
import { describe, expect, test } from 'vitest';
import { fmtSeconds, freshnessLines, renderFreshnessMarkdown } from './render.ts';
import { WEAK_METHOD_SENTENCE } from './types.ts';
import { fifty, repeat, resultOf } from './testing/results.ts';

/** A mixed week: every source, a closed posting, several reasons. */
const mixed = () =>
  resultOf(
    [
      ...repeat(14, { ats: 'greenhouse', verdict: 'open' }),
      { ats: 'greenhouse', verdict: 'closed', boardId: 41, lastSeenAt: '2026-12-22T01:30:00.000Z', boardLastHealthyAt: '2026-12-22T09:55:00.000Z' },
      { ats: 'greenhouse', verdict: 'unverifiable', reason: 'rate_limited' },
      ...repeat(9, { ats: 'lever', verdict: 'open' }),
      { ats: 'lever', verdict: 'unverifiable', reason: 'empty_list' },
      ...repeat(10, { ats: 'ashby', verdict: 'open' }),
      ...repeat(5, { ats: 'recruitee', verdict: 'open' }),
      { ats: 'recruitee', verdict: 'unverifiable', reason: 'timeout' },
      ...repeat(2, { ats: 'personio', verdict: 'open' }),
      ...repeat(4, { ats: 'workday', verdict: 'open' }),
      ...repeat(2, { ats: 'workday', verdict: 'unverifiable', reason: 'not_found_unconfirmed' }),
    ],
    { visibleCount: 612, checkRequests: 33, networkRequests: 38 },
  );

describe('renderFreshnessMarkdown', () => {
  test('golden: a mixed week (one closed posting, the target not met)', async () => {
    await expect(renderFreshnessMarkdown(mixed())).toMatchFileSnapshot('./testing/mixed.golden.md');
  });

  test('golden: too few verified (the headline is unavailable and says so)', async () => {
    await expect(renderFreshnessMarkdown(fifty(30, 1, { budgetExhausted: true }))).toMatchFileSnapshot('./testing/too-few.golden.md');
  });

  test('golden: every posting open, 50 of 50 (met), no closed posting', async () => {
    await expect(renderFreshnessMarkdown(fifty(50, 0))).toMatchFileSnapshot('./testing/all-open.golden.md');
  });

  test('golden: fewer than 50 visible, so every one was checked', async () => {
    const small = resultOf([...repeat(6, { ats: 'greenhouse', verdict: 'open' }), { ats: 'lever', verdict: 'open' }, { ats: 'lever', verdict: 'open' }], { visibleCount: 8, sampledAll: true });
    await expect(renderFreshnessMarkdown(small)).toMatchFileSnapshot('./testing/small.golden.md');
  });

  test('the weaker method is named in one sentence, always', () => {
    for (const result of [mixed(), fifty(50, 0), resultOf([], { visibleCount: 0, sampledAll: true })]) expect(renderFreshnessMarkdown(result)).toContain(WEAK_METHOD_SENTENCE);
  });

  test('met, not met and unavailable are each said in words, and the unverifiable ones are never folded into open or closed', () => {
    expect(renderFreshnessMarkdown(fifty(50, 0))).toContain('Target 98 %: met.');
    expect(renderFreshnessMarkdown(fifty(39, 1))).toContain('Target 98 %: not met.');
    const few = renderFreshnessMarkdown(fifty(38, 1));
    expect(few).toContain('Headline: unavailable: too few verified (39 of 50).');
    expect(few).toContain('11 could not be verified and are counted neither as open nor as closed (network 11)');
  });

  test('every closed posting is listed with its board, source, method, ATS id and the two ages', () => {
    const text = renderFreshnessMarkdown(mixed());
    expect(text).toContain('| 41 (board41) | greenhouse | single_job | 6000015 | 9 h ago | 35 min ago |');
    expect(renderFreshnessMarkdown(fifty(50, 0))).toContain('None: no sampled posting was found closed.');
  });

  test('no URL, no title and no description anywhere in it', () => {
    const text = renderFreshnessMarkdown(mixed());
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/title|description/i);
  });

  test('a section for the weekly report uses the level it is given', () => {
    expect(freshnessLines(fifty(50, 0), 2).join('\n')).toContain('### Closed postings');
    expect(freshnessLines(fifty(50, 0), 1).join('\n')).toContain('## Closed postings');
  });

  test('ages in plain units', () => {
    expect([fmtSeconds(0), fmtSeconds(90), fmtSeconds(5399), fmtSeconds(5400), fmtSeconds(86_400), fmtSeconds(47 * 3600), fmtSeconds(48 * 3600), fmtSeconds(100 * 3600)]).toEqual(['0 min', '2 min', '90 min', '1.5 h', '24 h', '47 h', '2 days', '4.2 days']);
  });
});
