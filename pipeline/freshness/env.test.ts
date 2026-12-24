// Row D22: the environment and arguments of one run (no database needed), and the plan the dry mode prints.
import { describe, expect, test } from 'vitest';
import { DEFAULT_CHECKLIST_FILE, parseFreshnessEnv } from './env.ts';
import { planChecks, renderPlan } from './plan.ts';
import { posting } from './testing/support.ts';

const url = 'postgres://u:hunter2@localhost:5432/db';

describe('parseFreshnessEnv', () => {
  test('a minimal environment is a dry run with the default checklist file and the system clock', () => {
    expect(parseFreshnessEnv({ DATABASE_URL: url })).toEqual({ databaseUrl: url, allowRemote: false, now: null, seed: null, live: false, out: null, markdown: null, checklist: DEFAULT_CHECKLIST_FILE });
    expect(DEFAULT_CHECKLIST_FILE).toBe('freshness-checklist.md');
  });

  test('every option', () => {
    expect(parseFreshnessEnv({ DATABASE_URL: ` ${url} `, ALLOW_REMOTE_DB: '1', FRESHNESS_NOW: '2026-12-28T06:00:00Z', FRESHNESS_SEED: 'week-53' }, ['--live', '--out', 'r.json', '--markdown', 'r.md', '--checklist', 'c.md'])).toEqual({
      databaseUrl: url,
      allowRemote: true,
      now: new Date('2026-12-28T06:00:00.000Z'),
      seed: 'week-53',
      live: true,
      out: 'r.json',
      markdown: 'r.md',
      checklist: 'c.md',
    });
    expect(parseFreshnessEnv({ DATABASE_URL: url, FRESHNESS_NOW: '2026-12-28T08:00:00+02:00' }).now?.toISOString()).toBe('2026-12-28T06:00:00.000Z');
    expect(parseFreshnessEnv({ DATABASE_URL: url, FRESHNESS_NOW: '', FRESHNESS_SEED: '' })).toMatchObject({ now: null, seed: null });
  });

  test.each([
    [{}, [], 'DATABASE_URL is required'],
    [{ DATABASE_URL: ' ' }, [], 'DATABASE_URL is required'],
    [{ DATABASE_URL: url, ALLOW_REMOTE_DB: 'yes' }, [], 'ALLOW_REMOTE_DB must be 1 or absent'],
    [{ DATABASE_URL: url, FRESHNESS_NOW: '2026-12-28' }, [], 'FRESHNESS_NOW must be an ISO 8601 instant'],
    [{ DATABASE_URL: url, FRESHNESS_NOW: 'soon' }, [], 'FRESHNESS_NOW must be an ISO 8601 instant'],
    [{ DATABASE_URL: url, FRESHNESS_SEED: 'a b' }, [], 'FRESHNESS_SEED must be'],
    [{ DATABASE_URL: url, FRESHNESS_SEED: 'x'.repeat(65) }, [], 'FRESHNESS_SEED must be'],
    [{ DATABASE_URL: url }, ['--html'], 'the arguments are --live'],
    [{ DATABASE_URL: url }, ['live'], 'the arguments are --live'],
    [{ DATABASE_URL: url }, ['--out'], '--out needs a file path'],
    [{ DATABASE_URL: url }, ['--out', '--live'], '--out needs a file path'],
    [{ DATABASE_URL: url }, ['--markdown', ''], '--markdown needs a file path'],
    [{ DATABASE_URL: url }, ['--checklist', 'a.md', '--checklist', 'b.md'], '--checklist is given twice'],
  ])('%j with %j is refused with a message that names the variable or flag and never the value', (env, args, message) => {
    let thrown = '';
    try {
      parseFreshnessEnv(env as Record<string, string>, args);
    } catch (error) {
      thrown = (error as Error).message;
    }
    expect(thrown).toContain(message);
    expect(thrown).not.toContain('hunter2');
  });
});

describe('the plan (dry mode: no request, no URL)', () => {
  const rows = [
    posting({ postingId: 1, boardId: 1, ats: 'greenhouse' }),
    posting({ postingId: 2, boardId: 1, ats: 'greenhouse', externalId: '6203089004' }),
    posting({ postingId: 3, boardId: 2, ats: 'lever', host: 'api.lever.co', slug: 'palantir', externalId: 'a' }),
    posting({ postingId: 4, boardId: 2, ats: 'lever', host: 'api.lever.co', slug: 'palantir', externalId: 'b' }),
    posting({ postingId: 5, boardId: 3, ats: 'lever', host: 'api.lever.co', slug: 'other', externalId: 'c' }),
    posting({ postingId: 6, boardId: 4, ats: 'workable', host: 'x.example', slug: 'x', externalId: 'd' }),
    posting({ postingId: 7, boardId: 5, ats: 'workday', host: 'philips.wd3.myworkdayjobs.com', slug: 'jobs-and-careers', externalId: 'R-1', applyUrl: null }),
  ];

  test('which method each posting would use, what is shared, and what cannot be checked', () => {
    expect(planChecks(rows).map((p) => [p.postingId, p.method, p.sharedBy, p.reason])).toEqual([
      [1, 'single_job', 1, null],
      [2, 'single_job', 1, null],
      [3, 'board_list', 2, null],
      [4, 'board_list', 2, null],
      [5, 'board_list', 1, null],
      [6, 'none', 1, 'no_method'],
      [7, 'single_job', 1, 'no_check_url'],
    ]);
  });

  test('the text counts the requests the plan implies: one per single_job posting, one per board_list board, and says nothing about a URL', () => {
    const text = renderPlan(planChecks(rows));
    expect(text).toContain('7 postings; 4 requests would be made (2 single_job, 2 board_list), plus one robots.txt per host.');
    expect(text).toContain('board_list: one request for the board\'s public list, shared by 2 sampled postings');
    expect(text).toContain('cannot be checked (no_method)');
    expect(text).toContain('cannot be checked (no_check_url)');
    expect(text).not.toMatch(/https?:\/\//);
  });

  test('an empty sample has an empty plan', () => {
    expect(renderPlan(planChecks([]))).toContain('0 postings; 0 requests would be made');
  });
});
