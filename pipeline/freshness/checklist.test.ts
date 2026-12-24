// Row D22: the human checklist. Pure: 10 postings by the same seeded shuffle (its own stream), a plain Markdown file nothing reads back.
import { describe, expect, test } from 'vitest';
import { CHECKLIST_STREAM, drawChecklist, renderChecklist } from './checklist.ts';
import { posting } from './testing/support.ts';
import { hostOfUrl, isLinkedInHost, publicApplyUrl } from './url.ts';
import type { SampledPosting } from './types.ts';

const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'];
const sample = (n = 50): SampledPosting[] =>
  Array.from({ length: n }, (_, i) => posting({ postingId: i + 1, boardId: i + 1, ats: ATS[i % ATS.length] as string, slug: `board${i + 1}`, applyUrl: `https://jobs.example.com/${i + 1}/apply`, applyHost: 'jobs.example.com' }));

describe('publicApplyUrl', () => {
  test.each([
    ['https://boards.greenhouse.io/figma/jobs/1?gh_jid=1', 'https://boards.greenhouse.io/figma/jobs/1'],
    ['https://jobs.lever.co/palantir/abc/apply?lever-source=ancora#top', 'https://jobs.lever.co/palantir/abc/apply'],
    ['https://example.com/a?', 'https://example.com/a'],
    ['https://example.com/a?x=1&y=2', 'https://example.com/a'],
  ])('%s keeps its path and loses its query and fragment', (raw, expected) => {
    expect(publicApplyUrl(raw)).toBe(expected);
  });

  test.each([
    ['http://example.com/a', 'a plain http link'],
    ['https://user:pw@example.com/a', 'credentials in the URL'],
    ['https://www.linkedin.com/jobs/view/1', 'LinkedIn'],
    ['https://LinkedIn.com/jobs/view/1', 'LinkedIn in capitals'],
    ['https://uk.linkedin.com/jobs/view/1', 'a LinkedIn subdomain'],
    ['https://lnkd.in/abc', 'LinkedIn\'s short link'],
    ['ftp://example.com/a', 'another scheme'],
    ['not a url', 'text'],
    ['', 'an empty string'],
    [null, 'null'],
  ] as [string | null, string][])('%s is refused (%s)', (...[raw]) => {
    expect(publicApplyUrl(raw)).toBeNull();
  });

  test('LinkedIn is told by host, not by a substring: notlinkedin.com is not LinkedIn, linkedin.com.evil.example is not either', () => {
    expect(isLinkedInHost('linkedin.com')).toBe(true);
    expect(isLinkedInHost('notlinkedin.com')).toBe(false);
    expect(isLinkedInHost('linkedin.com.evil.example')).toBe(false);
    expect(publicApplyUrl('https://notlinkedin.com/x')).toBe('https://notlinkedin.com/x');
  });

  test('the host of a link, lower case, or null', () => {
    expect(hostOfUrl('https://Jobs.Example.COM/a?b=1')).toBe('jobs.example.com');
    expect(hostOfUrl('http://example.com')).toBe('example.com');
    expect(hostOfUrl('mailto:a@b.c')).toBeNull();
    expect(hostOfUrl(null)).toBeNull();
  });
});

describe('drawChecklist', () => {
  test('10 of the 50, in the order of the seeded shuffle of the stream "checklist", the same every time', () => {
    const a = drawChecklist(sample(), '2026-W52');
    expect(a.chosen).toHaveLength(10);
    expect(a.chosen.map((p) => p.postingId)).toEqual(drawChecklist(sample(), '2026-W52').chosen.map((p) => p.postingId));
    expect(new Set(a.chosen.map((p) => p.postingId)).size).toBe(10);
    expect(drawChecklist(sample(), '2026-W53').chosen.map((p) => p.postingId)).not.toEqual(a.chosen.map((p) => p.postingId));
    expect(CHECKLIST_STREAM).toBe('checklist');
  });

  test('the order the sample arrives in does not matter', () => {
    expect(drawChecklist([...sample()].reverse(), 's').chosen).toEqual(drawChecklist(sample(), 's').chosen);
  });

  test('a posting with no public apply link is never drawn, and is counted', () => {
    const rows = sample(12).map((p, i) => (i < 5 ? { ...p, applyUrl: null } : p));
    const draw = drawChecklist(rows, 's');
    expect(draw.withoutLink).toBe(5);
    expect(draw.chosen).toHaveLength(7);
    expect(draw.chosen.every((p) => p.applyUrl !== null)).toBe(true);
  });

  test('fewer than 10 sampled: all of them; none: an empty draw', () => {
    expect(drawChecklist(sample(4), 's').chosen).toHaveLength(4);
    expect(drawChecklist([], 's').chosen).toEqual([]);
  });
});

describe('renderChecklist', () => {
  const input = { sample: sample(), seed: '2026-W52', week: '2026-W52', generatedAt: '2026-12-22T10:30:00.000Z' };

  test('golden: the checklist of a 50-posting sample', async () => {
    await expect(renderChecklist(input)).toMatchFileSnapshot('./testing/checklist.golden.md');
  });

  test('10 checkbox lines, each with the ATS, the board and the question; each with its link and blanks to fill in', () => {
    const text = renderChecklist(input);
    const lines = text.split('\n').filter((line) => line.startsWith('- [ ] '));
    expect(lines).toHaveLength(10);
    for (const line of lines) expect(line).toMatch(/^- \[ \] (greenhouse|lever|ashby|recruitee|personio) board board\d+: open the apply link, is it still open\? \(yes \/ no \/ cannot tell\)$/);
    expect(text.match(/ {2}- Apply link: https:\/\/jobs\.example\.com\/\d+\/apply$/gm)).toHaveLength(10);
    expect(text.match(/ {2}- Result: ______$/gm)).toHaveLength(10);
    expect(text.match(/ {2}- Date checked: ____-__-__$/gm)).toHaveLength(10);
  });

  test('the query string is stripped, a LinkedIn link is never printed, and no title or description exists to print', () => {
    const rows = sample(10).map((p, i) => ({ ...p, applyUrl: publicApplyUrl(i === 0 ? 'https://www.linkedin.com/jobs/view/9?utm=1' : `https://jobs.example.com/${i}/apply?token=SECRET${i}`) }));
    const text = renderChecklist({ ...input, sample: rows });
    expect(text.toLowerCase()).not.toContain('linkedin');
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('token=');
    expect(text).toContain('1 sampled posting has no public apply link');
    expect(text.split('\n').filter((line) => line.includes('Apply link:'))).toHaveLength(9);
  });

  test('the footer computes nothing: it is blanks for the person, and the file says nothing reads it back', () => {
    const text = renderChecklist(input);
    expect(text).toContain('Still open, by hand: ___ of ___');
    expect(text).toContain('nothing reads this file back');
  });

  test('no sampled posting has a link: the file says so and has no checkbox', () => {
    const text = renderChecklist({ ...input, sample: sample(3).map((p) => ({ ...p, applyUrl: null })) });
    expect(text).toContain('nothing to check by hand this week');
    expect(text).not.toContain('- [ ]');
  });
});
