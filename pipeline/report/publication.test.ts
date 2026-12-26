// Row D14b-4, AC-PUB-22: the publication lines of the weekly report, pure (no database). A table of cases in data: every figure is a number or `unavailable` with its reason, never a made-up zero.
import { describe, expect, test } from 'vitest';
import { BLOB_WINDOW_MS as LEDGER_WINDOW_MS } from '../publish/ledger.ts';
import { GOVERNOR_LINES } from '../publish/governor.ts';
import { buildPublication, buildReport } from './build.ts';
import { BLOB_ADVANCED_ALLOWANCE, BLOB_LINES, BLOB_SIMPLE_PER_DAY, BLOB_WINDOW_MS, DEGRADED_NOT_RECORDED, MONTHLY_CHECKLIST, NO_BLOBGET, NO_BLOBS, NO_BLOB_CALLS, NO_GENERATIONS, SKIPPED_NOT_RECORDED } from './constants.ts';
import { publicationLines, renderMarkdown } from './render.ts';
import { deepFreeze, emptyInput, NOW, quietInput, WINDOW } from './testing/inputs.ts';
import type { PublicationRaw } from './types.ts';

const EMPTY: PublicationRaw = {
  firstCallAt: null,
  windowByOp: { put: 0, list: 0, del: 0 },
  weekByOp: { put: 0, list: 0, del: 0 },
  failedCalls: 0,
  blobRows: 0,
  live: { blobs: 0, bytes: 0 },
  uploadedInWeek: { blobs: 0, bytes: 0 },
  blobgetDays: [],
  generationRows: 0,
  servedInWeek: 0,
  abandonedInWeek: 0,
};
const raw = (extra: Partial<PublicationRaw>): PublicationRaw => ({ ...EMPTY, ...extra });
const un = (reason: string) => ({ state: 'unavailable', reason });

describe('the constants the report copies are the ledger\'s and the governor\'s', () => {
  test('the 31-day window and the allowance', () => {
    expect(BLOB_WINDOW_MS).toBe(LEDGER_WINDOW_MS);
    expect(BLOB_ADVANCED_ALLOWANCE).toBe(2_000);
    expect(BLOB_LINES).toEqual(GOVERNOR_LINES);
    expect(BLOB_SIMPLE_PER_DAY).toBe(322);
  });
});

describe('NO data: every line reads unavailable with its reason, never 0', () => {
  const report = buildPublication(deepFreeze({ ...EMPTY }), WINDOW);
  test.each([
    ['window', NO_BLOB_CALLS],
    ['projection', NO_BLOB_CALLS],
    ['uploaded', NO_BLOBS],
    ['storage', NO_BLOBS],
    ['readerFetches', NO_BLOBGET],
    ['served', NO_GENERATIONS],
    ['abandoned', NO_GENERATIONS],
    ['skipped', SKIPPED_NOT_RECORDED],
    ['degraded', DEGRADED_NOT_RECORDED],
    ['degradedNow', NO_BLOB_CALLS],
  ] as const)('%s', (key, reason) => {
    expect(report[key]).toEqual(un(reason));
  });
  test('the rendered lines say so and never print a zero figure for them', () => {
    const lines = publicationLines(report).join('\n');
    expect(lines).toContain(`unavailable (${NO_BLOB_CALLS})`);
    expect(lines).toContain(`unavailable (${NO_BLOBGET})`);
    expect(lines).not.toMatch(/\b0 of 2,000\b/);
    expect(lines).toContain(MONTHLY_CHECKLIST);
  });
});

describe('with data', () => {
  const data = raw({
    firstCallAt: '2026-12-01T00:00:00.000Z',
    windowByOp: { put: 400, list: 3, del: 380 },
    weekByOp: { put: 98, list: 1, del: 90 },
    failedCalls: 2,
    blobRows: 450,
    live: { blobs: 60, bytes: 20_971_520 },
    uploadedInWeek: { blobs: 99, bytes: 7_340_032 },
    blobgetDays: [
      { day: '2026-12-22', n: 20 },
      { day: '2026-12-24', n: 41 },
    ],
    generationRows: 500,
    servedInWeek: 84,
    abandonedInWeek: 3,
  });
  const report = buildPublication(deepFreeze(data), WINDOW);

  test('the window is puts plus lists; deletes are shown beside and never added', () => {
    expect(report.window).toEqual({ state: 'ok', value: { advanced: 403, allowance: 2_000, byOp: { put: 400, list: 3 }, deletes: 380, failedCalls: 2, alert: false, degraded: false, hardCap: 1_600 } });
  });
  test('the projection scales the week to 31 days by op, from 7 days of data', () => {
    expect(report.projection).toEqual({ state: 'ok', value: { basedOnDays: 7, byOp: { put: Math.round(98 * (31 / 7)), list: Math.round(1 * (31 / 7)) }, advanced: 434 + 4, deletes: Math.round(90 * (31 / 7)), overAllowance: false } });
  });
  test('uploaded bytes, the storage estimate and the reader fetches a day (average over the days WITH data)', () => {
    expect(report.uploaded).toEqual({ state: 'ok', value: { blobs: 99, bytes: 7_340_032 } });
    expect(report.storage).toEqual({ state: 'ok', value: { blobs: 60, bytes: 20_971_520 } });
    expect(report.readerFetches).toEqual({ state: 'ok', value: { perDayAverage: 30.5, maxDay: 41, days: 2, allowancePerDay: 322 } });
  });
  test('publishes served and abandoned are numbers; skipped and degraded say why they are not counted; degraded now is a fact of the window', () => {
    expect(report.served).toEqual({ state: 'ok', value: 84 });
    expect(report.abandoned).toEqual({ state: 'ok', value: 3 });
    expect(report.skipped).toEqual(un(SKIPPED_NOT_RECORDED));
    expect(report.degraded).toEqual(un(DEGRADED_NOT_RECORDED));
    expect(report.degradedNow).toEqual({ state: 'ok', value: false });
  });
  test('a zero that the tables really gave stays a zero (rows exist, none in the week)', () => {
    const quiet = buildPublication(raw({ firstCallAt: '2026-10-01T00:00:00.000Z', blobRows: 5, generationRows: 5, windowByOp: { put: 0, list: 0, del: 0 } }), WINDOW);
    expect(quiet.served).toEqual({ state: 'ok', value: 0 });
    expect(quiet.window).toMatchObject({ state: 'ok', value: { advanced: 0 } });
    expect(quiet.uploaded).toEqual({ state: 'ok', value: { blobs: 0, bytes: 0 } });
    expect(quiet.readerFetches.state).toBe('unavailable'); // counters stay unavailable: a day with no data is not a day with 0
  });
});

describe('the lines of the governor and the projection', () => {
  test.each([
    { name: 'under the alert line', advanced: 1_200, alert: false, degraded: false, text: undefined },
    { name: 'over the alert line', advanced: 1_201, alert: true, degraded: false, text: 'over the alert line (1,200)' },
    { name: 'over the degrade line', advanced: 1_451, alert: true, degraded: true, text: 'OVER the degrade line (1,450)' },
  ])('$name', ({ advanced, alert, degraded, text }) => {
    const report = buildPublication(raw({ firstCallAt: '2026-12-01T00:00:00.000Z', windowByOp: { put: advanced, list: 0, del: 0 } }), WINDOW);
    expect(report.window).toMatchObject({ state: 'ok', value: { alert, degraded } });
    expect(report.degradedNow).toEqual({ state: 'ok', value: degraded });
    const line = publicationLines(report)[0] as string;
    if (text === undefined) expect(line).not.toMatch(/alert line|degrade line/);
    else expect(line).toContain(text);
  });

  test.each([
    { name: 'first call 2 days before the end of the week: 2 days of data', first: new Date(WINDOW.end).getTime() - 2 * 86_400_000 + 1, days: 2 },
    { name: 'first call a month ago: 7 days', first: new Date(WINDOW.end).getTime() - 30 * 86_400_000, days: 7 },
    { name: 'first call 1 hour before the end: 1 day (never a division by a fraction)', first: new Date(WINDOW.end).getTime() - 3_600_000, days: 1 },
  ])('the projection $name', ({ first, days }) => {
    const report = buildPublication(raw({ firstCallAt: new Date(first).toISOString(), weekByOp: { put: 14, list: 0, del: 0 } }), WINDOW);
    expect(report.projection).toMatchObject({ state: 'ok', value: { basedOnDays: days, byOp: { put: Math.round(14 * (31 / days)) } } });
  });

  test('a projection over the 2,000 allowance is flagged; a first call after the week has no data to project from', () => {
    const heavy = buildPublication(raw({ firstCallAt: '2026-12-01T00:00:00.000Z', weekByOp: { put: 500, list: 0, del: 0 } }), WINDOW);
    expect(heavy.projection).toMatchObject({ state: 'ok', value: { overAllowance: true } });
    expect(publicationLines(heavy)[1]).toContain('OVER the 2,000 allowance');
    const late = buildPublication(raw({ firstCallAt: new Date(Date.parse(WINDOW.end) + 1).toISOString() }), WINDOW);
    expect(late.projection.state).toBe('unavailable');
  });
});

describe('inside the report: an optional section, absent unless asked for; existing lines unchanged', () => {
  test('without the input the report has no `publication` key and renders exactly what it did', () => {
    const base = quietInput();
    const report = buildReport(base);
    expect('publication' in report).toBe(false);
    expect(renderMarkdown(report)).not.toContain('Blob publication');
  });

  test('with the input the section is built beside the others and the other sections are byte for byte the same', () => {
    const base = quietInput();
    const without = buildReport(base);
    const withIt = buildReport({ ...base, publication: { ok: true, data: raw({ firstCallAt: '2026-12-01T00:00:00.000Z', windowByOp: { put: 10, list: 1, del: 0 }, blobRows: 3, generationRows: 3, servedInWeek: 2 }) } });
    const { publication, ...rest } = withIt;
    expect(publication?.status).toBe('ok');
    expect(rest).toEqual(without);
    const markdown = renderMarkdown(withIt);
    expect(markdown).toContain('## Blob publication (D14b)');
    expect(markdown).toContain('**Advanced Blob operations, rolling 31 days:** 11 of 2,000');
    expect(markdown).toContain(MONTHLY_CHECKLIST);
    // everything the report said before is still there, in the same order
    expect(markdown.replace(/\n## Blob publication \(D14b\)\n[\s\S]*?(?=\n## )/, '')).toBe(renderMarkdown(without));
  });

  test('a section that failed says its code and the rest renders', () => {
    const report = buildReport({ ...emptyInput(), publication: { ok: false, code: '42P01' } });
    expect(report.publication).toEqual({ status: 'error', code: '42P01' });
    expect(renderMarkdown(report)).toContain('error 42P01');
    expect(report.engagement.status).toBe('ok');
  });

  test('the builder does not change its input and is deterministic', () => {
    const data = deepFreeze(raw({ firstCallAt: '2026-12-01T00:00:00.000Z', windowByOp: { put: 10, list: 1, del: 2 }, blobgetDays: [{ day: '2026-12-22', n: 3 }] }));
    expect(buildPublication(data, WINDOW)).toEqual(buildPublication(data, WINDOW));
    expect(NOW.toISOString()).toBe(WINDOW.now);
  });
});
