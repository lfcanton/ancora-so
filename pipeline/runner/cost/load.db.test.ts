// Row D15b (A): the read-only statements of the cost model on a REAL local PostgreSQL (npm run test:db): the history of durations, the peek of the next due boards, the plan's input
// and the carry-over count. Each is ONE statement, writes nothing, and its plan is pinned (no sequential scan of `fetches`; the index range scan of `fetches_started_at_idx`).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { buildDueQuery } from '../../claim/dueSql.ts';
import { claimBoards } from '../../claim/claimBoards.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../../scheduling/policy.ts';
import { createRig, HOUR, MINUTE, T0, type Rig } from '../testing/rig.ts';
import { loadCostHistory, loadPlanBoards, buildPeekQuery, peekDue, PlanTooLargeError, readCarryOver, HISTORY_SQL, CARRY_OVER_SQL, PLAN_BOARDS_SQL } from './load.ts';
import { estimateBoardCost } from './estimate.ts';
import { HISTORY_SAMPLES, MAX_SAMPLE_MS } from './constants.ts';

let rig: Rig;
beforeAll(async () => {
  rig = await createRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});

/** A counting, read-through `CostDb` over the test session (the rig's counted pool has `connect`, not `query`). */
const counted = (): { query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>; statements: number } => {
  const db = {
    statements: 0,
    async query(text: string, values?: unknown[]) {
      db.statements += 1;
      return (await rig.session.query(text, values)) as never;
    },
  };
  return db;
};

const iso = (date: Date): string => date.toISOString();
const at = (ms: number): Date => new Date(T0.getTime() + ms);

/** A board whose newest fetch started at `startedAt` and finished `durationMs` later (`boards.last_fetch_at`, the observation's instant). */
async function boardWithFetch(id: number, ats: string, startedAt: Date, durationMs: number, extra: { older?: { startedAt: Date }[]; outcome?: string } = {}): Promise<void> {
  await rig.addCompany(id);
  await rig.addBoard({ id, feed: { ats, slug: `s${id}`, host: ats === 'greenhouse' ? 'boards-api.greenhouse.io' : `h${id}.example` }, tier: 'active', extra: { last_fetch_at: iso(new Date(startedAt.getTime() + durationMs)), next_due_at: iso(at(2 * HOUR)) } });
  for (const old of extra.older ?? []) {
    await rig.session.query(`INSERT INTO fetches (board_id, poll_id, run_id, started_at, outcome) VALUES ($1, gen_random_uuid(), 'old', $2, 'healthy')`, [id, iso(old.startedAt)]);
  }
  await rig.session.query(`INSERT INTO fetches (board_id, poll_id, run_id, started_at, outcome) VALUES ($1, gen_random_uuid(), 'new', $2, $3)`, [id, iso(startedAt), extra.outcome ?? 'healthy']);
}

const digest = async (): Promise<unknown> => (await rig.rows(`SELECT (SELECT count(*) FROM boards) AS b, (SELECT count(*) FROM fetches) AS f, (SELECT count(*) FROM scheduled_polls) AS p, (SELECT coalesce(sum(extract(epoch FROM last_fetch_at)), 0) FROM boards) AS t`))[0];

describe('loadCostHistory: the duration of each board\'s newest fetch, by ATS', () => {
  test('one statement, no write; only the newest fetch of a board is a duration; a bound drops what cannot be one', async () => {
    const now = at(30 * HOUR);
    await boardWithFetch(1, 'lever', at(20 * HOUR), 4_000, { older: [{ startedAt: at(18 * HOUR) }, { startedAt: at(16 * HOUR) }] }); // the two older fetches are 2 h and 4 h before last_fetch_at: not durations
    await boardWithFetch(2, 'lever', at(21 * HOUR), 6_000);
    await boardWithFetch(3, 'lever', at(22 * HOUR), 8_000);
    await boardWithFetch(4, 'greenhouse', at(23 * HOUR), 90_000);
    await boardWithFetch(5, 'lever', at(24 * HOUR), 31 * MINUTE); // longer than a lease: not a duration
    await boardWithFetch(6, 'lever', at(1 * HOUR), 5_000); // outside the 3-day window? 29 h before `now`: INSIDE; kept
    const before = await digest();
    const db = counted();
    const history = await loadCostHistory(db, { now });
    expect(db.statements).toBe(1);
    expect(await digest()).toEqual(before);
    expect(history.lever).toEqual({ samples: 4, medianMs: 5_500, p90Ms: 8_000 }); // 4, 6, 8 and 5 seconds
    expect(history.greenhouse).toEqual({ samples: 1, medianMs: 90_000, p90Ms: 90_000 });
    expect(history.workday).toBeUndefined();
    // fewer than 5 samples: the default table still decides
    expect(estimateBoardCost(history, 'lever')).toBe(2_000);
  });

  test('a fetch older than the 3-day window is not read', async () => {
    await boardWithFetch(1, 'lever', at(0), 4_000);
    expect((await loadCostHistory(counted(), { now: at(3 * 24 * HOUR - MINUTE) })).lever?.samples).toBe(1);
    expect((await loadCostHistory(counted(), { now: at(3 * 24 * HOUR + MINUTE) })).lever).toBeUndefined();
  });

  test('at most the 50 newest per ATS, and a board of another ATS is never mixed in', async () => {
    for (let id = 1; id <= 60; id += 1) await boardWithFetch(id, 'lever', at(id * MINUTE), id <= 10 ? 100_000 : 1_000); // the ten OLDEST are slow
    await boardWithFetch(100, 'ashby', at(2 * HOUR), 7_000);
    const history = await loadCostHistory(counted(), { now: at(10 * HOUR) });
    expect(history.lever).toEqual({ samples: HISTORY_SAMPLES, medianMs: 1_000, p90Ms: 1_000 }); // the ten slow ones are the 51st to 60th newest
    expect(history.ashby?.samples).toBe(1);
  });

  test('every outcome that wrote a fetch row counts (a capped Workday run is a failed fetch and the longest of them)', async () => {
    await boardWithFetch(1, 'workday', at(1 * HOUR), 600_000, { outcome: 'failed' });
    expect((await loadCostHistory(counted(), { now: at(2 * HOUR) })).workday).toEqual({ samples: 1, medianMs: 600_000, p90Ms: 600_000 });
  });

  test('the bound is the lease: MAX_SAMPLE_MS', () => {
    expect(MAX_SAMPLE_MS).toBe(30 * MINUTE);
  });
});

describe('the plan of the history statement (pinned, D15b-4)', () => {
  interface PlanNode {
    'Node Type': string;
    'Relation Name'?: string;
    'Index Name'?: string;
    'Actual Loops'?: number;
    Plans?: PlanNode[];
  }
  const walk = (node: PlanNode, visit: (node: PlanNode) => void): void => {
    visit(node);
    for (const child of node.Plans ?? []) walk(child, visit);
  };

  test('2,000 boards and 72,000 fetches over 3 days: a probe of fetches_board_id_started_at_idx per board READ, a few hundred in all (the first version made 288,000), never a sequential scan of fetches; a rare ATS costs one probe per board it has', async () => {
    await rig.session.query(`INSERT INTO companies (id, name, canonical_domain) SELECT g, 'C' || g, 'c' || g || '.example' FROM generate_series(1, 2000) g`);
    // 2,000 boards: 6 ATS, but workday has 3 boards and ashby none (the rare cases), the rest share the other four
    await rig.session.query(
      `INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at, last_fetch_at, next_due_at)
       SELECT g, g, CASE WHEN g <= 3 THEN 'workday' ELSE (ARRAY['greenhouse','lever','recruitee','personio'])[1 + g % 4] END, 's' || g, 'h' || (g % 50) || '.example', 'active', $1::timestamptz,
              $1::timestamptz + interval '71 hours' + (g % 600) * interval '1 second' + interval '5 seconds', $1::timestamptz + interval '73 hours'
         FROM generate_series(1, 2000) g`,
      [iso(T0)],
    );
    // every board has 36 fetches, one every 2 h; the newest of each starts 5 seconds before the board's last_fetch_at
    await rig.session.query(
      `INSERT INTO fetches (board_id, poll_id, run_id, started_at, outcome)
       SELECT b.id, gen_random_uuid(), 'r', b.last_fetch_at - interval '5 seconds' - (h * interval '2 hours'), 'healthy'
         FROM boards b, generate_series(0, 35) h`,
    );
    await rig.session.query('ANALYZE boards');
    await rig.session.query('ANALYZE fetches');
    const atsList = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio', 'workday'];
    const since = new Date(T0.getTime() - 12 * HOUR);
    const result = await rig.session.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${HISTORY_SQL}`, [atsList, iso(since), HISTORY_SAMPLES, MAX_SAMPLE_MS]);
    const root = (result.rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] })['QUERY PLAN'][0]?.Plan as PlanNode;
    let probes = 0;
    let fetchesSeqScan = false;
    let usesIndex = false;
    walk(root, (node) => {
      if (node['Relation Name'] === 'fetches' && node['Node Type'] === 'Seq Scan') fetchesSeqScan = true;
      if (node['Index Name'] === 'fetches_board_id_started_at_idx') {
        usesIndex = true;
        probes += node['Actual Loops'] ?? 1;
      }
    });
    console.info(`HISTORY_SQL at 2,000 boards and 72,000 fetches: ${probes} probes of fetches_board_id_started_at_idx, ${String((root as unknown as Record<string, unknown>)['Actual Total Time'])} ms`);
    expect(fetchesSeqScan).toBe(false);
    expect(usesIndex).toBe(true);
    // 4 busy ATS x about 50 valid boards, workday 3 boards, ashby 0: bounded by the samples, not by the 72,000 fetches
    expect(probes).toBeLessThanOrEqual(5 * HISTORY_SAMPLES + 3 + 20);
    expect(probes).toBeLessThan(1_000);
    // and it answers: the five ATS that have boards, each with at most the 50 newest, the rare one with its three
    const history = await loadCostHistory(counted(), { now: at(72 * HOUR) });
    expect(Object.keys(history).sort()).toEqual(['greenhouse', 'lever', 'personio', 'recruitee', 'workday']);
    for (const [key, value] of Object.entries(history)) expect(value.samples, key).toBeLessThanOrEqual(key === 'workday' ? 3 : HISTORY_SAMPLES);
    expect(history.workday?.samples).toBe(3);
    expect(history.greenhouse?.samples).toBe(HISTORY_SAMPLES);
  });
});

describe('peekDue: the next due boards in the claim\'s own order, without the lock', () => {
  const now = at(10 * HOUR);

  test('the text is the claim\'s due query without its select list and its lock (the same WHERE, the same ORDER BY, the same values)', () => {
    const input = { now, shardCount: 4, shardIndex: 2, limit: 17 };
    const peek = buildPeekQuery(input);
    const due = buildDueQuery({ now, shardCount: 4, shardIndex: 2, maxBoards: 17 });
    const tail = (text: string): string => text.slice(text.indexOf('\n WHERE'));
    expect(tail(peek.text)).toBe(tail(due.text).replace('\n FOR UPDATE OF boards SKIP LOCKED', ''));
    expect(peek.values).toEqual(due.values);
    expect(peek.text).not.toMatch(/FOR\s+UPDATE|SKIP\s+LOCKED/i);
  });

  test('the peek names the boards the claim then takes, in the same order, for a population with every tier, a never-scheduled board and ties', async () => {
    let id = 0;
    for (const [tier, dueAgoH] of [['active', 5], ['active', 1], ['watching', 30], ['candidate', 0], ['dormant', 200], ['active', 3], ['watching', 2], ['active', 5]] as const) {
      id += 1;
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: id % 2 === 0 ? 'lever' : 'greenhouse', slug: `s${id}`, host: id % 2 === 0 ? 'api.lever.co' : 'boards-api.greenhouse.io' }, tier, extra: tier === 'candidate' ? {} : { next_due_at: iso(new Date(now.getTime() - dueAgoH * HOUR)), last_fetch_at: iso(new Date(now.getTime() - (dueAgoH + 2) * HOUR)), last_healthy_fetch_at: id % 3 === 0 ? null : iso(new Date(now.getTime() - 6 * HOUR)) } });
    }
    const peeked = await peekDue(counted(), { now, shardCount: 1, shardIndex: 0, limit: 6 });
    const claimed = await claimBoards(rig.pool, { runId: 'r', shardIndex: 0, maxBoards: 6, claimPolicy: { leaseMs: 30 * MINUTE, minRemainingLeaseMs: MINUTE, shardCount: 1, pollReuseWindowMs: 6 * HOUR, maxBoardsDefault: 60 }, schedulePolicy: DEFAULT_SCHEDULE_POLICY, clock: () => now });
    expect(peeked.map((board) => board.id)).toEqual(claimed.map((board) => board.id));
    expect(peeked.map((board) => board.ats)).toEqual(claimed.map((board) => board.ats));
    expect(peeked.length).toBe(6);
    const before = await digest();
    await peekDue(counted(), { now, shardCount: 1, shardIndex: 0, limit: 6 });
    expect(await digest()).toEqual(before);
  });

  test('it takes no lock: a board another claim holds FOR UPDATE is still named (the claim skips it, the peek is advisory)', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: { ats: 'lever', slug: 's', host: 'api.lever.co' }, tier: 'active', extra: { next_due_at: iso(new Date(now.getTime() - HOUR)), last_fetch_at: iso(new Date(now.getTime() - 3 * HOUR)) } });
    await rig.session.query('BEGIN');
    try {
      await rig.session.query('SELECT id FROM boards WHERE id = 1 FOR UPDATE');
      const other = await rig.pool.connect();
      try {
        await other.query(`SET lock_timeout = '500ms'`);
        const result = await other.query(buildPeekQuery({ now, shardCount: 1, shardIndex: 0, limit: 5 }).text, buildPeekQuery({ now, shardCount: 1, shardIndex: 0, limit: 5 }).values);
        expect(result.rows).toHaveLength(1);
      } finally {
        other.release();
      }
    } finally {
      await rig.session.query('ROLLBACK');
    }
  });
});

describe('loadPlanBoards and readCarryOver', () => {
  test('the plan counts the boards due now and those due within 2 h, not a gone board, not a board later than that', async () => {
    const now = at(10 * HOUR);
    const specs: [number, string, number | null][] = [[1, 'active', -HOUR], [2, 'active', 90 * MINUTE], [3, 'active', 3 * HOUR], [4, 'gone', -HOUR], [5, 'candidate', null]];
    for (const [id, tier, dueIn] of specs) {
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: 'lever', slug: `s${id}`, host: 'api.lever.co' }, tier, extra: dueIn === null ? {} : { next_due_at: iso(new Date(now.getTime() + dueIn)), last_fetch_at: iso(new Date(now.getTime() - 3 * HOUR)) } });
    }
    const boards = await loadPlanBoards(counted(), { now });
    expect(boards.map((board) => board.id)).toEqual([1, 2, 5]);
    expect(PLAN_BOARDS_SQL).not.toMatch(/FOR\s+UPDATE/i);
    expect(boards.map((board) => board.tier)).toEqual(['active', 'active', 'candidate']);
  });

  test('the plan\'s read is capped and FAILS LOUDLY beyond the cap (a truncated list would plan from the wrong world)', async () => {
    const now = at(10 * HOUR);
    for (let id = 1; id <= 5; id += 1) {
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: 'lever', slug: `s${id}`, host: 'api.lever.co' }, tier: 'active', extra: { next_due_at: iso(new Date(now.getTime() - HOUR)), last_fetch_at: iso(new Date(now.getTime() - 3 * HOUR)) } });
    }
    expect(await loadPlanBoards(counted(), { now, maxBoards: 5 })).toHaveLength(5);
    await expect(loadPlanBoards(counted(), { now, maxBoards: 4 })).rejects.toBeInstanceOf(PlanTooLargeError);
    expect(PLAN_BOARDS_SQL).toMatch(/LIMIT \$2/);
  });

  test('the carry-over: boards of THIS shard that are due, and those more than 8 h overdue; no lease of the run is counted away', async () => {
    const now = at(48 * HOUR);
    const rows: [number, number | null][] = [[1, 1], [2, 7], [3, 9], [4, 30], [5, null]];
    for (const [id, overdueH] of rows) {
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: 'lever', slug: `s${id}`, host: 'api.lever.co' }, tier: 'active', extra: overdueH === null ? { created_at: iso(new Date(now.getTime() - 20 * HOUR)) } : { next_due_at: iso(new Date(now.getTime() - overdueH * HOUR)), last_fetch_at: iso(new Date(now.getTime() - (overdueH + 2) * HOUR)) } });
    }
    expect(await readCarryOver(counted(), { now, shardCount: 1, shardIndex: 0 })).toEqual({ due: 5, overdue8h: 3 }); // 9 h, 30 h and the never-scheduled board created 20 h ago
    await rig.session.query(`UPDATE boards SET lease_owner = 'x', lease_token = gen_random_uuid(), lease_until = $1 WHERE id = 3`, [iso(new Date(now.getTime() + HOUR))]);
    expect(await readCarryOver(counted(), { now, shardCount: 1, shardIndex: 0 })).toEqual({ due: 4, overdue8h: 2 });
    const [one, two] = await Promise.all([readCarryOver(counted(), { now, shardCount: 2, shardIndex: 0 }), readCarryOver(counted(), { now, shardCount: 2, shardIndex: 1 })]);
    expect(one.due + two.due).toBe(4);
    expect(CARRY_OVER_SQL).not.toMatch(/FOR\s+UPDATE/i);
  });
});
