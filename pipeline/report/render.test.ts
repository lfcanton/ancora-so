// Row D20, part A: the Markdown renderer. Goldens (plain English, short tables), every `unavailable` reason on the page, every failed section says its code.
import { describe, expect, test } from 'vitest';
import { buildReport } from './build.ts';
import { fmtAge, fmtBytes, fmtInt, fmtUsd, renderMarkdown } from './render.ts';
import { boards, convergingInput, emptyInput, failedInput, fleetGuardInput, input, quietInput, switchedOffInput } from './testing/inputs.ts';

function reasons(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(reasons);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (record.state === 'unavailable' && typeof record.reason === 'string') return [record.reason];
    return Object.values(record).flatMap(reasons);
  }
  return [];
}

describe('renderMarkdown', () => {
  test('golden: a busy week', async () => {
    await expect(renderMarkdown(buildReport(input()))).toMatchFileSnapshot('./testing/busy.golden.md');
  });

  test('golden: a quiet week', async () => {
    await expect(renderMarkdown(buildReport(quietInput()))).toMatchFileSnapshot('./testing/quiet.golden.md');
  });

  test('golden: an empty database (nothing drained, no model call, no boards)', async () => {
    await expect(renderMarkdown(buildReport(emptyInput()))).toMatchFileSnapshot('./testing/empty.golden.md');
  });

  test('golden: a busy week with one source switched off (D27a): the one new needs-a-human line and the switch table are the only difference from the busy golden', async () => {
    await expect(renderMarkdown(buildReport(switchedOffInput()))).toMatchFileSnapshot('./testing/switched-off.golden.md');
  });

  test('the switched-off golden differs from the busy one only by the needs-a-human line and the switch table; a `|` in the reason cannot break the table', () => {
    const busy = renderMarkdown(buildReport(input())).split('\n');
    const off = renderMarkdown(buildReport(switchedOffInput())).split('\n');
    const added = off.filter((line) => !busy.includes(line));
    expect(added.filter((line) => !/source|Source|\| (ashby|greenhouse|lever|workday) \||Switch/.test(line))).toEqual([]);
    expect(busy.filter((line) => !off.includes(line))).toEqual([]);
    expect(off.join('\n')).toContain('| lever | off | 2026-12-27 08:30 UTC | an employer asked us to stop listing / their jobs | 41 |');
  });

  test('golden: a busy week with the fleet guard holding boards and boards gone in the last 7 days (D27b): two needs-a-human lines and one table are the only difference from the busy golden', async () => {
    await expect(renderMarkdown(buildReport(fleetGuardInput()))).toMatchFileSnapshot('./testing/fleet-guard.golden.md');
    const busy = renderMarkdown(buildReport(input())).split('\n');
    const held = renderMarkdown(buildReport(fleetGuardInput())).split('\n');
    expect(busy.filter((line) => !held.includes(line))).toEqual([]);
    expect(held.filter((line) => !busy.includes(line)).filter((line) => !/workday|lever|[Ff]leet guard|Source \| Boards held|---/.test(line))).toEqual([]);
  });

  test('golden: a busy week with converging boards (D27d): the converging table and ONE needs-a-human line (the stalled workday boards) are the only difference from the busy golden', async () => {
    await expect(renderMarkdown(buildReport(convergingInput()))).toMatchFileSnapshot('./testing/converging.golden.md');
    const busy = renderMarkdown(buildReport(input())).split('\n');
    const converging = renderMarkdown(buildReport(convergingInput())).split('\n');
    expect(busy.filter((line) => !converging.includes(line))).toEqual([]);
    const added = converging.filter((line) => !busy.includes(line));
    expect(added.filter((line) => !/[Cc]onverging|slice at a time|greenhouse \| 2|workday \| 3|Source \| Converging|---/.test(line))).toEqual([]);
    expect(added.filter((line) => line.startsWith('- **'))).toHaveLength(1);
  });

  test('the converging table cell: the details owed, "not known" when no board knows, and how many boards do not', () => {
    const rows = (converging: readonly { ats: string; boards: number; stalled: number; owed: number; owedUnknown: number }[]) => renderMarkdown(buildReport(input({ boards: { ok: true, data: { ...boards(), converging } } })));
    expect(rows([{ ats: 'workday', boards: 2, stalled: 0, owed: 1_200, owedUnknown: 0 }])).toContain('| workday | 2 | 0 | 1,200 |');
    expect(rows([{ ats: 'workday', boards: 2, stalled: 2, owed: 0, owedUnknown: 2 }])).toContain('| workday | 2 | 2 | not known |');
    expect(rows([{ ats: 'workday', boards: 2, stalled: 0, owed: 500, owedUnknown: 1 }])).toContain('| workday | 2 | 0 | 500 (not known for 1 of 2 boards) |');
  });

  test('the fleet guard table cell reads "1 day" for one day left and "4.8 days" for more (row D27c)', () => {
    const held = (oldestAgeSeconds: number) => input({ boards: { ok: true, data: { ...boards(), fleetHolds: [{ ats: 'workday', boards: 1, oldestAgeSeconds }] } } });
    expect(renderMarkdown(buildReport(held(6 * 86_400)))).toContain('| workday | 1 | 6.0 days | 1 day |');
    expect(renderMarkdown(buildReport(held(54 * 3600)))).toContain('| workday | 1 | 2.3 days | 4.8 days |');
    expect(renderMarkdown(buildReport(held(6 * 86_400)))).not.toContain('| 1 days |');
  });

  test('golden: sections that failed', async () => {
    await expect(renderMarkdown(buildReport(failedInput()))).toMatchFileSnapshot('./testing/failed.golden.md');
  });

  test('every `unavailable` slot says why on the page (the full and the empty report), and so does the static list', () => {
    for (const source of [input(), emptyInput(), quietInput()]) {
      const report = buildReport(source);
      const markdown = renderMarkdown(report);
      const all = [...reasons(report), ...report.unavailable.map((item) => item.reason)];
      expect(all.length).toBeGreaterThan(5);
      for (const reason of all) expect(markdown, reason).toContain(reason);
    }
  });

  test('a failed section says `error <code>` and the other sections still render', () => {
    const markdown = renderMarkdown(buildReport(failedInput()));
    expect(markdown).toContain('error 42703');
    expect(markdown).toContain('error 57014');
    expect(markdown).toContain('error connection_lost');
    expect(markdown).toContain('## Ingest health');
    expect(markdown).toContain('| active | 65 |');
    expect(markdown).toContain('Could not check: uncertain model-call holds');
  });

  test('"Needs a human" comes first, with attention before the checks that are fine', () => {
    const markdown = renderMarkdown(buildReport(input()));
    expect(markdown.indexOf('## Needs a human')).toBeLessThan(markdown.indexOf('## Views, clicks'));
    expect(markdown).toMatch(/- \*\*2 uncertain model-call holds older than 1 h keep \$0\.031 reserved/);
    expect(renderMarkdown(buildReport(quietInput()))).toContain('Nothing needs a human this week.');
  });

  test('no URL, no hash, no title; no raw JSON; pipes in values cannot break a table', () => {
    const markdown = renderMarkdown(buildReport(input()));
    expect(markdown).not.toMatch(/https?:\/\//);
    expect(markdown).not.toContain('{');
    for (const line of markdown.split('\n').filter((row) => row.startsWith('|'))) expect(line.endsWith('|')).toBe(true);
  });

  test('a deterministic function of the report', () => {
    const report = buildReport(input());
    expect(renderMarkdown(report)).toBe(renderMarkdown(report));
    expect(renderMarkdown(report).endsWith('\n')).toBe(true);
  });

  test('formats', () => {
    expect(fmtInt(1234567)).toBe('1,234,567');
    expect(fmtInt(-12000)).toBe('-12,000');
    expect(fmtUsd(500_000)).toBe('$0.5');
    expect(fmtUsd(1_234_567)).toBe('$1.234567');
    expect(fmtUsd(0)).toBe('$0');
    expect(fmtBytes(1536)).toBe('1.5 KiB');
    expect(fmtBytes(214_958_080)).toBe('205.0 MiB');
    expect(fmtAge(30)).toBe('30 h');
    expect(fmtAge(216)).toBe('9.0 days');
  });
});
