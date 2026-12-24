// Row D20: the windows are ELAPSED time (never a calendar interval), whatever the time zone and whichever side of a daylight-saving change.
import { describe, expect, test } from 'vitest';
import { computeWindow } from './window.ts';
import { parseReportEnv } from './env.ts';

describe('computeWindow', () => {
  test('the week is the 168 elapsed hours before now; the previous week the 168 before that', () => {
    expect(computeWindow(new Date('2026-12-28T06:00:00.000Z'))).toEqual({
      now: '2026-12-28T06:00:00.000Z',
      start: '2026-12-21T06:00:00.000Z',
      end: '2026-12-28T06:00:00.000Z',
      previousStart: '2026-12-14T06:00:00.000Z',
      counterFrom: '2026-12-21',
      counterTo: '2026-12-28',
      counterPreviousFrom: '2026-12-14',
      monthFrom: '2026-11-28',
    });
  });

  test.each([
    ['after the spring change in Madrid (29 March 2026, 01:00 UTC)', '2026-03-30T10:00:00.000Z', '2026-03-23T10:00:00.000Z'],
    ['after the autumn change in Madrid (25 October 2026, 01:00 UTC)', '2026-10-26T10:00:00.000Z', '2026-10-19T10:00:00.000Z'],
    ['after the spring change in New York (8 March 2026)', '2026-03-12T04:00:00.000Z', '2026-03-05T04:00:00.000Z'],
  ])('%s: the start is exactly 168 h earlier (a calendar week would be an hour off)', (_name, now, start) => {
    const w = computeWindow(new Date(now));
    expect(w.start).toBe(start);
    expect(Date.parse(w.end) - Date.parse(w.start)).toBe(168 * 3_600_000);
    expect(Date.parse(w.start) - Date.parse(w.previousStart)).toBe(168 * 3_600_000);
  });

  test('the counter days are the seven COMPLETE UTC days before the UTC day of the end (the day in progress is not counted)', () => {
    for (const now of ['2026-03-30T00:00:00.000Z', '2026-03-30T23:59:59.999Z']) {
      const w = computeWindow(new Date(now));
      expect(w.counterTo).toBe('2026-03-30');
      expect(w.counterFrom).toBe('2026-03-23');
      expect(w.counterPreviousFrom).toBe('2026-03-16');
    }
    // a Madrid-local 00:30 on 30 March is still 29 March in UTC: the day bucket is the UTC date
    expect(computeWindow(new Date('2026-03-29T23:30:00.000Z')).counterTo).toBe('2026-03-29');
  });

  test('a pinned week start ends 168 h later and must not end after now', () => {
    const w = computeWindow(new Date('2026-12-28T06:00:00.000Z'), new Date('2026-12-14T00:00:00.000Z'));
    expect([w.start, w.end, w.previousStart, w.counterFrom, w.counterTo]).toEqual(['2026-12-14T00:00:00.000Z', '2026-12-21T00:00:00.000Z', '2026-12-07T00:00:00.000Z', '2026-12-14', '2026-12-21']);
    expect(() => computeWindow(new Date('2026-12-28T06:00:00.000Z'), new Date('2026-12-21T06:00:00.001Z'))).toThrow(/ends after now/);
    expect(() => computeWindow(new Date('nope'))).toThrow(RangeError);
    expect(() => computeWindow(new Date('2026-12-28T06:00:00.000Z'), new Date('nope'))).toThrow(RangeError);
  });

  test('the month window of the cost per view is the 30 complete UTC days before the counter end', () => {
    expect(computeWindow(new Date('2026-03-30T10:00:00.000Z')).monthFrom).toBe('2026-02-28');
  });
});

describe('parseReportEnv', () => {
  const url = 'postgres://u:hunter2@localhost:5432/db';
  test('a minimal environment', () => {
    expect(parseReportEnv({ DATABASE_URL: url })).toEqual({ databaseUrl: url, allowRemote: false, now: null, monthlyCostEur: null, json: false, freshnessFile: null });
  });
  test('every option', () => {
    expect(parseReportEnv({ DATABASE_URL: ` ${url} `, ALLOW_REMOTE_DB: '1', REPORT_NOW: '2026-12-28T06:00:00Z', REPORT_MONTHLY_COST_EUR: '3.5' }, ['--json'])).toEqual({
      databaseUrl: url,
      allowRemote: true,
      now: new Date('2026-12-28T06:00:00.000Z'),
      monthlyCostEur: 3.5,
      json: true,
      freshnessFile: null,
    });
    expect(parseReportEnv({ DATABASE_URL: url, REPORT_NOW: '2026-12-28T08:00:00+02:00' }).now?.toISOString()).toBe('2026-12-28T06:00:00.000Z');
    expect(parseReportEnv({ DATABASE_URL: url, REPORT_NOW: '', REPORT_MONTHLY_COST_EUR: '' }).now).toBeNull();
  });
  test.each([
    [{}, 'DATABASE_URL is required'],
    [{ DATABASE_URL: ' ' }, 'DATABASE_URL is required'],
    [{ DATABASE_URL: url, ALLOW_REMOTE_DB: 'yes' }, 'ALLOW_REMOTE_DB must be 1 or absent'],
    [{ DATABASE_URL: url, REPORT_NOW: '2026-12-28' }, 'REPORT_NOW must be an ISO 8601 instant'],
    [{ DATABASE_URL: url, REPORT_NOW: '2026-13-45T00:00:00Z' }, 'REPORT_NOW must be an ISO 8601 instant'],
    [{ DATABASE_URL: url, REPORT_NOW: 'yesterday' }, 'REPORT_NOW must be an ISO 8601 instant'],
    [{ DATABASE_URL: url, REPORT_MONTHLY_COST_EUR: '-3' }, 'REPORT_MONTHLY_COST_EUR must be a decimal'],
    [{ DATABASE_URL: url, REPORT_MONTHLY_COST_EUR: '1e3' }, 'REPORT_MONTHLY_COST_EUR must be a decimal'],
  ])('%j is refused with a message that names the variable and never the value', (env, message) => {
    let thrown = '';
    try {
      parseReportEnv(env as Record<string, string>);
    } catch (error) {
      thrown = (error as Error).message;
    }
    expect(thrown).toContain(message);
    expect(thrown).not.toContain('hunter2');
  });
  test('an unknown argument is refused', () => {
    expect(() => parseReportEnv({ DATABASE_URL: url }, ['--markdown'])).toThrow('the arguments are --json and --freshness <file>');
  });
  test('--freshness takes one file path (row D22): given once, with a value that is not another flag', () => {
    expect(parseReportEnv({ DATABASE_URL: url }, ['--freshness', 'freshness.json', '--json'])).toMatchObject({ freshnessFile: 'freshness.json', json: true });
    for (const args of [['--freshness'], ['--freshness', '--json'], ['--freshness', ''], ['--freshness', 'a.json', '--freshness', 'b.json']]) {
      expect(() => parseReportEnv({ DATABASE_URL: url }, args)).toThrow(/--freshness/);
    }
  });
});
