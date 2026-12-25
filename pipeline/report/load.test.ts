// Row D20, part B without a database: the loader's transaction, savepoints and error codes against a stub client. The real queries are in `load.db.test.ts`.
import { describe, expect, test } from 'vitest';
import { failureCode, loadReportInput, type ReportClient } from './load.ts';
import { HEALTHY_STATEMENTS, HOLD_MIN_AGE_MS, MAX_STATEMENTS, REPORT_SECTIONS } from './constants.ts';
import { STALE_SENT_MS } from '../spend/reconcile.ts';
import { BOARD_TIERS } from '../../db/schema/boards.ts';
import { TIERS } from './constants.ts';
import { SPEND_KINDS } from '../spend/types.ts';
import { SPEND_KINDS as REPORT_SPEND_KINDS } from './constants.ts';

const NOW = new Date('2026-12-28T06:00:00.000Z');
type Row = Record<string, unknown>;

function stub(handler: (text: string, call: number) => Row[] | Error = () => []): { client: ReportClient; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    client: {
      async query(text) {
        calls.push(text.trim().replace(/\s+/g, ' '));
        const out = handler(text, calls.length);
        if (out instanceof Error) throw out;
        return { rows: out };
      },
    },
  };
}

describe('the transaction', () => {
  test('one read-only repeatable-read transaction in UTC, with the report clock as `jb.as_of`, ended by a rollback', async () => {
    const { client, calls } = stub();
    await loadReportInput(client, { now: NOW });
    expect(calls[0]).toBe(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL TIME ZONE 'UTC'; SET LOCAL statement_timeout = 30000; SET LOCAL lock_timeout = 2000; SET LOCAL jb.as_of = '2026-12-28T06:00:00.000Z'`);
    expect(calls.at(-1)).toBe('ROLLBACK');
    expect(calls.filter((text) => /^BEGIN/.test(text))).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(HEALTHY_STATEMENTS);
  });

  test('every statement is a read: only SELECT, WITH and the transaction and savepoint commands', async () => {
    const { client, calls } = stub();
    await loadReportInput(client, { now: NOW });
    for (const text of calls) expect(text, text).toMatch(/^(SELECT|WITH|BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;|SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK)/);
  });

  test('each section runs under its own savepoint, released when it ends', async () => {
    const { client, calls } = stub();
    await loadReportInput(client, { now: NOW });
    expect(calls.filter((text) => text === 'SAVEPOINT report_section')).toHaveLength(7);
    expect(calls.filter((text) => text === 'RELEASE SAVEPOINT report_section')).toHaveLength(7);
  });

  test('a failing section is rolled back to its savepoint and the next one runs; its error code is the SQLSTATE and never the message', async () => {
    const { client, calls } = stub((text) => {
      if (/FROM counters/.test(text)) return Object.assign(new Error('relation "counters" has title Senior Product Designer'), { code: '42P01' });
      return [];
    });
    const input = await loadReportInput(client, { now: NOW });
    expect(input.engagement).toEqual({ ok: false, code: '42P01' });
    expect(JSON.stringify(input)).not.toContain('Senior Product Designer');
    expect(calls).toContain('ROLLBACK TO SAVEPOINT report_section');
    expect(input.fetches.ok).toBe(true);
    expect(input.money.ok).toBe(true);
  });

  test('a section whose rows do not have the shape the report reads fails ITS section (a stub with no rows: no settings row, no visible row, no size)', async () => {
    const input = await loadReportInput(stub().client, { now: NOW });
    expect(input.engagement).toEqual({ ok: true, data: { rows: [], monthViews: null } });
    expect(input.boards).toEqual({ ok: false, code: 'visibility_settings_missing' });
    expect(input.postings).toEqual({ ok: false, code: 'RangeError' });
    expect(input.retention).toEqual({ ok: false, code: 'RangeError' });
    expect(input.policy).toEqual({ ok: false, code: 'RangeError' });
    expect(input.money.ok).toBe(true);
  });

  // Row D27c (backlog 254 c): the loader's statement count is a constant of the code, pinned from both sides. The stub answers every statement a section needs to reach its last one.
  const reaching = (fail: RegExp | null): ((text: string) => Row[] | Error) => (text) => {
    if (fail !== null && fail.test(text)) return new Error('stub: this statement fails');
    if (/FROM visibility_settings/.test(text)) return [{ secs: 8 * 3600 }];
    if (/^SELECT ats, enabled, disabled_at/.test(text)) return [{ ats: 'lever', enabled: false, disabled_at: new Date('2026-12-27T08:30:00Z'), disabled_reason: 'a reason' }];
    if (/FROM visible_postings/.test(text)) return [{ visible: 0, cards: 0, fresh: 0 }];
    if (/pg_database_size/.test(text)) return [{ bytes: 1024 }];
    if (/FROM active_policy_version/.test(text)) return [{ version: 'rules-1', activated_at: new Date('2026-12-01T00:00:00Z') }];
    return [];
  };
  // the LAST statement of each of the seven sections
  const LAST_OF_EACH_SECTION = /FROM counters WHERE kind = 'view'|CROSS JOIN LATERAL|AND f\.outcome = 'healthy'|SELECT 'first_seen' AS what|ORDER BY a\.created_at, a\.attempt_id LIMIT|pg_database_size|FROM policy_activations/;

  test('the healthy path (a source switched off included) runs EXACTLY HEALTHY_STATEMENTS: a new statement is a deliberate change of that number', async () => {
    const { client, calls } = stub(reaching(null));
    const input = await loadReportInput(client, { now: NOW });
    for (const section of [input.engagement, input.boards, input.fetches, input.postings, input.money, input.retention, input.policy]) expect(section.ok).toBe(true);
    expect(calls.filter((text) => text === 'SAVEPOINT report_section')).toHaveLength(REPORT_SECTIONS);
    expect(calls).toHaveLength(HEALTHY_STATEMENTS);
  });

  test('every section failing at its LAST statement runs exactly MAX_STATEMENTS (one rollback to the savepoint more per section), and never more', async () => {
    const lastStatements: string[] = [];
    const base = reaching(LAST_OF_EACH_SECTION);
    const { client, calls } = stub((text) => {
      if (LAST_OF_EACH_SECTION.test(text)) lastStatements.push(text);
      return base(text);
    });
    const input = await loadReportInput(client, { now: NOW });
    for (const section of [input.engagement, input.boards, input.fetches, input.postings, input.money, input.retention, input.policy]) expect(section.ok).toBe(false);
    expect(lastStatements).toHaveLength(REPORT_SECTIONS);
    expect(calls.filter((text) => text === 'ROLLBACK TO SAVEPOINT report_section')).toHaveLength(REPORT_SECTIONS);
    expect(calls).toHaveLength(MAX_STATEMENTS);
    expect(MAX_STATEMENTS).toBe(HEALTHY_STATEMENTS + REPORT_SECTIONS);
  });

  test('a connection that dies at a savepoint leaves every later section `connection_lost`, and the loader still answers', async () => {
    const { client, calls } = stub((text) => (/^SAVEPOINT/.test(text) && calls_ >= 3 ? new Error('Connection terminated') : []));
    let calls_ = 0;
    const counting: ReportClient = { query: (text, values) => ((calls_ += 1), client.query(text, values)) };
    const input = await loadReportInput(counting, { now: NOW });
    expect(input.engagement.ok).toBe(true);
    for (const section of [input.boards, input.fetches, input.postings, input.money, input.retention, input.policy]) expect(section).toEqual({ ok: false, code: 'connection_lost' });
    expect(calls.at(-1)).toBe('ROLLBACK');
  });

  test('a transaction that cannot start is an error, not a report', async () => {
    await expect(loadReportInput(stub(() => new Error('no')).client, { now: NOW })).rejects.toThrow('no');
  });

  test('a rollback that fails does not hide the report', async () => {
    const { client } = stub((text) => (text === 'ROLLBACK' ? new Error('gone') : []));
    await expect(loadReportInput(client, { now: NOW })).resolves.toMatchObject({ monthlyCostEur: null });
  });

  test('bad options are refused before any statement', async () => {
    const { client, calls } = stub();
    await expect(loadReportInput(client, { now: new Date('nope') })).rejects.toThrow(RangeError);
    await expect(loadReportInput(client, { now: NOW, monthlyCostEur: -1 })).rejects.toThrow(RangeError);
    await expect(loadReportInput(client, { now: NOW, monthlyCostEur: Number.NaN })).rejects.toThrow(RangeError);
    await expect(loadReportInput(client, { now: NOW, weekStart: new Date('2026-12-25T00:00:00Z') })).rejects.toThrow(/ends after now/);
    expect(calls).toEqual([]);
  });
});

describe('failureCode', () => {
  test('an SQLSTATE, a plain error name, or a generic word; never a message', () => {
    expect(failureCode(Object.assign(new Error('secret'), { code: '57014' }))).toBe('57014');
    expect(failureCode(Object.assign(new Error('secret'), { code: 'ECONNRESET' }))).toBe('query_failed');
    expect(failureCode(new TypeError('secret'))).toBe('TypeError');
    expect(failureCode(new Error('secret'))).toBe('query_failed');
    expect(failureCode('a string')).toBe('query_failed');
    expect(failureCode(null)).toBe('query_failed');
    class Weird extends Error {
      override name = 'has spaces and a title: Product Designer';
    }
    expect(failureCode(new Weird('x'))).toBe('query_failed');
  });
});

describe('constants that must equal the code they mirror', () => {
  test('the hold window is the guard stale-sent window; the tiers and kinds are the schema and the guard lists', () => {
    expect(HOLD_MIN_AGE_MS).toBe(STALE_SENT_MS);
    expect([...TIERS]).toEqual([...BOARD_TIERS]);
    expect([...REPORT_SPEND_KINDS]).toEqual([...SPEND_KINDS]);
  });
});
