// Row D22, part B: the query layer on a REAL local PostgreSQL (`npm run test:db`), on the five recorded feeds run through the real runner. The sample reads `visible_postings` ONLY: a hidden,
// closed, stale-board, blocked-company, robots-blocked or not-active posting is never drawn (hand-mutated rows, the view's own clock `jb_as_of()`); nothing is written (the `xmin` and position of
// every row of every table, and every sequence, are the same before and after); the window and the UTC reading do not depend on the session's time zone; the statements are a constant number.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { digestEverything, HOUR, MINUTE } from '../report/testing/db.ts';
import { beginStatement, loadSample, type SampleClient } from './sampling.ts';
import { isoWeek } from './shuffle.ts';
import { cloneVisible, populate, visibleIds, type Populated } from './testing/db.ts';

let fx: Populated;
beforeAll(async () => {
  fx = await populate();
}, 240_000);
afterAll(async () => {
  await fx?.rig.close();
});

/** A client that records every statement text. */
function spy(): { client: SampleClient; statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    client: {
      query: (text, values) => {
        statements.push(text);
        return fx.rig.session.query(text, values) as never;
      },
    },
  };
}

const ids = (rows: readonly { postingId: number }[]): number[] => rows.map((row) => row.postingId).sort((a, b) => a - b);

describe('the sample reads the view and nothing else', () => {
  test('the fixture has visible postings from the five sources (the oracle is the view itself)', async () => {
    const visible = await visibleIds(fx.rig, fx.now);
    expect(visible.length).toBeGreaterThanOrEqual(5);
    const sources = (await fx.rig.rows(`SELECT DISTINCT source FROM visible_postings ORDER BY source`)).map((row) => row.source);
    expect(sources).toEqual(['ashby', 'greenhouse', 'lever', 'personio', 'recruitee']);
  });

  test('fewer than 50 visible: every visible posting and no other, with what is needed to re-check it', async () => {
    const visible = await visibleIds(fx.rig, fx.now);
    const sample = await loadSample(fx.rig.session, { now: fx.now, seed: 's' });
    expect(sample.sampledAll).toBe(true);
    expect(sample.visibleCount).toBe(visible.length);
    expect(ids(sample.rows)).toEqual(visible);
    for (const row of sample.rows) {
      expect(row.externalId).not.toBe('');
      expect(row.host).toMatch(/\./);
      expect(row.slug).not.toBe('');
      expect(Date.parse(row.lastSeenAt)).not.toBeNaN();
      expect(Date.parse(row.boardLastHealthyAt)).toBeLessThanOrEqual(fx.now.getTime());
    }
    const oracle = await fx.rig.rows(`SELECT v.posting_id::int AS id, p.external_id, b.host, b.slug FROM visible_postings v JOIN postings p ON p.id = v.posting_id JOIN boards b ON b.id = v.board_id ORDER BY 1`);
    expect(sample.rows.map((row) => [row.postingId, row.externalId, row.host, row.slug])).toEqual(oracle.map((row) => [Number(row.id), row.external_id, row.host, row.slug]));
  });

  test('a row carries no title and no description: its keys are the re-check fields only', async () => {
    const sample = await loadSample(fx.rig.session, { now: fx.now, seed: 's' });
    expect(Object.keys(sample.rows[0] as object).sort()).toEqual(['applyHost', 'applyUrl', 'ats', 'boardId', 'boardLastHealthyAt', 'boardLastJobCount', 'externalId', 'host', 'lastSeenAt', 'postingId', 'slug']);
    const titles = (await fx.rig.rows(`SELECT title_raw FROM postings`)).map((row) => String(row.title_raw));
    expect(JSON.stringify(sample.rows)).not.toContain(titles[0] as string);
  });

  test('the apply link is public: https, no query string, no fragment, and its host is the host of the link', async () => {
    const sample = await loadSample(fx.rig.session, { now: fx.now, seed: 's' });
    for (const row of sample.rows) {
      if (row.applyUrl !== null) {
        expect(row.applyUrl).toMatch(/^https:\/\//);
        expect(row.applyUrl).not.toMatch(/[?#]/);
        expect(new URL(row.applyUrl).hostname).toBe(row.applyHost);
      }
    }
    expect(sample.rows.some((row) => row.applyUrl !== null)).toBe(true);
  });

  test('the default seed is the ISO week of the sample\'s clock', async () => {
    expect((await loadSample(fx.rig.session, { now: fx.now })).seed).toBe(isoWeek(fx.now));
    expect((await loadSample(fx.rig.session, { now: fx.now, seed: 'mine' })).seed).toBe('mine');
  });

  test('the same seed and data give the same sample, another seed another one; every source is in a sample of 10', async () => {
    const a = await loadSample(fx.rig.session, { now: fx.now, seed: 'a', size: 10 });
    const b = await loadSample(fx.rig.session, { now: fx.now, seed: 'a', size: 10 });
    const c = await loadSample(fx.rig.session, { now: fx.now, seed: 'zzz', size: 10 });
    expect(ids(a.rows)).toEqual(ids(b.rows));
    expect(a.rows).toHaveLength(10);
    expect(a.sampledAll).toBe(false);
    expect(new Set(a.rows.map((row) => row.ats)).size).toBe(5);
    expect(ids(c.rows)).not.toEqual(ids(a.rows));
  });
});

describe('what the view hides is never sampled (rows changed by hand, the view\'s own clock)', () => {
  const sampledIds = async (at: Date = fx.now): Promise<number[]> => ids((await loadSample(fx.rig.session, { now: at, seed: 'h' })).rows);

  test.each([
    ['a closed posting', `UPDATE postings SET lifecycle = 'closed', closed_at = '2026-12-22T10:00:00Z', desc_excerpt = NULL WHERE id = $1`],
    ['a missing posting', `UPDATE postings SET lifecycle = 'missing' WHERE id = $1`],
    ['a posting whose classification is not the current input (an edited posting)', `UPDATE postings SET input_hash = repeat('f', 64) WHERE id = $1`],
  ])('%s', async (_name, hide) => {
    const visible = await visibleIds(fx.rig, fx.now);
    const victim = visible[0] as number;
    const saved = (await fx.rig.rows(`SELECT lifecycle, closed_at, desc_excerpt, input_hash FROM postings WHERE id = $1`, [victim]))[0] as Record<string, unknown>;
    await fx.rig.session.query(hide, [victim]);
    try {
      expect(await visibleIds(fx.rig, fx.now)).not.toContain(victim);
      expect(await sampledIds()).not.toContain(victim);
      expect(await sampledIds()).toEqual(await visibleIds(fx.rig, fx.now));
    } finally {
      await fx.rig.session.query(`UPDATE postings SET lifecycle = $2, closed_at = $3, desc_excerpt = $4, input_hash = $5 WHERE id = $1`, [victim, saved.lifecycle, saved.closed_at, saved.desc_excerpt, saved.input_hash]);
    }
    expect(await sampledIds()).toContain(victim);
  });

  test.each([
    ['a board whose last healthy fetch is older than 8 hours', `UPDATE boards SET last_healthy_fetch_at = $2::timestamptz - interval '9 hours' WHERE id = $1`],
    ['a board that is no longer active', `UPDATE boards SET tier = 'dormant' WHERE id = $1`],
    ['a board blocked by robots.txt', `UPDATE boards SET blocked_by_robots = true WHERE id = $1`],
    ['a blocked company', `UPDATE companies SET blocked = true WHERE id = $1`],
  ])('%s: none of its postings is sampled', async (_name, hide) => {
    const before = await visibleIds(fx.rig, fx.now);
    const boardId = Number((await fx.rig.rows(`SELECT board_id FROM postings WHERE id = $1`, [before[0]]))[0]?.board_id);
    const snapshot = await fx.rig.rows(`SELECT b.last_healthy_fetch_at, b.tier, b.blocked_by_robots, c.blocked FROM boards b JOIN companies c ON c.id = b.company_id WHERE b.id = $1`, [boardId]);
    await fx.rig.session.query(hide, hide.includes('$2') ? [boardId, fx.now.toISOString()] : [boardId]);
    try {
      const of = (await fx.rig.rows(`SELECT id::int FROM postings WHERE board_id = $1`, [boardId])).map((row) => Number(row.id));
      const sampled = await sampledIds();
      expect(sampled.filter((id) => of.includes(id))).toEqual([]);
      expect(sampled).toEqual(await visibleIds(fx.rig, fx.now));
      expect(sampled.length).toBeLessThan(before.length);
    } finally {
      const s = snapshot[0] as Record<string, unknown>;
      await fx.rig.session.query(`UPDATE boards SET last_healthy_fetch_at = $2, tier = $3, blocked_by_robots = $4 WHERE id = $1`, [boardId, s.last_healthy_fetch_at, s.tier, s.blocked_by_robots]);
      await fx.rig.session.query(`UPDATE companies SET blocked = $2 WHERE id = (SELECT company_id FROM boards WHERE id = $1)`, [boardId, s.blocked]);
    }
    expect(await sampledIds()).toEqual(before);
  });

  test('the visibility is judged at the sample\'s own clock: 8 h after the last healthy fetch nothing is visible and nothing is sampled', async () => {
    const lastHealthy = Number((await fx.rig.rows(`SELECT max(extract(epoch FROM last_healthy_fetch_at) * 1000)::bigint AS ms FROM boards`))[0]?.ms);
    expect(await sampledIds(new Date(lastHealthy + 8 * HOUR - 1))).not.toHaveLength(0); // the freshest board is still inside 8 h by a millisecond
    const none = await loadSample(fx.rig.session, { now: new Date(lastHealthy + 8 * HOUR + MINUTE), seed: 's' });
    expect(none).toMatchObject({ rows: [], visibleCount: 0, sampledAll: true });
  });
});

describe('it reads one snapshot, writes nothing, and says the same in any time zone', () => {
  test('not a row of any table (xmin and position) and not a sequence changed, and the statements are the same few whatever the sample', async () => {
    const before = await digestEverything(fx.rig.session);
    const seen = spy();
    await loadSample(seen.client, { now: fx.now, seed: 's' });
    const small = spy();
    await loadSample(small.client, { now: fx.now, seed: 's', size: 3 });
    const none = spy();
    await loadSample(none.client, { now: new Date(fx.now.getTime() + 30 * HOUR), seed: 's' });
    expect(await digestEverything(fx.rig.session)).toEqual(before);
    expect(seen.statements).toHaveLength(4); // BEGIN (+ the SETs, one simple query), candidates, details, ROLLBACK
    expect(small.statements).toHaveLength(4);
    expect(none.statements).toHaveLength(3); // nothing visible: no details
    for (const statements of [seen.statements, small.statements, none.statements]) {
      expect(statements[0]).toMatch(/^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL TIME ZONE 'UTC'/);
      expect(statements.at(-1)).toBe('ROLLBACK');
      for (const statement of statements) expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|ALTER)\b/i);
    }
  });

  test('the transaction it opens is read only: a write inside it is refused by the database itself', async () => {
    await fx.rig.session.query(beginStatement(fx.now.toISOString()));
    try {
      await expect(fx.rig.session.query(`UPDATE boards SET tier = tier`)).rejects.toThrow(/read-only transaction/);
    } finally {
      await fx.rig.session.query('ROLLBACK');
    }
    expect((await fx.rig.rows(`SELECT current_setting('transaction_read_only') AS ro`))[0]?.ro).toBe('off'); // and the session is back to normal
  });

  test('a session in Europe/Madrid (and one on another side of the date line) gives the same sample, with the same instants', async () => {
    const utc = await loadSample(fx.rig.session, { now: fx.now, seed: 's', size: 12 });
    try {
      for (const zone of ['Europe/Madrid', 'Pacific/Kiritimati', 'America/Los_Angeles']) {
        await fx.rig.session.query(`SET TIME ZONE '${zone}'`);
        const local = await loadSample(fx.rig.session, { now: fx.now, seed: 's', size: 12 });
        expect(local.rows).toEqual(utc.rows);
        expect(local.visibleCount).toBe(utc.visibleCount);
      }
    } finally {
      await fx.rig.session.query(`SET TIME ZONE 'UTC'`);
    }
  });

  test('a sample taken in Madrid at 23:30 local on the last day of a week keeps the ISO week of UTC', async () => {
    await fx.rig.session.query(`SET TIME ZONE 'Europe/Madrid'`);
    try {
      const at = new Date('2026-12-27T22:59:00.000Z'); // Sunday 23:59 in Madrid, 22:59 UTC: still week 52
      expect((await loadSample(fx.rig.session, { now: at })).seed).toBe('2026-W52');
      expect((await loadSample(fx.rig.session, { now: new Date('2026-12-27T23:30:00.000Z') })).seed).toBe('2026-W52'); // Monday 00:30 in Madrid, still Sunday in UTC
    } finally {
      await fx.rig.session.query(`SET TIME ZONE 'UTC'`);
    }
  });
});

describe('a population of more than 50 (every visible posting copied 15 times)', () => {
  beforeAll(async () => {
    await cloneVisible(fx.rig, 15);
  }, 60_000);

  test('50 are drawn, every source at least once, in the proportions of the quotas, all of them visible', async () => {
    const visible = await visibleIds(fx.rig, fx.now);
    expect(visible.length).toBeGreaterThan(300);
    const sample = await loadSample(fx.rig.session, { now: fx.now, seed: 'big' });
    expect(sample.rows).toHaveLength(50);
    expect(sample).toMatchObject({ sampledAll: false, visibleCount: visible.length });
    expect(ids(sample.rows).every((id) => visible.includes(id))).toBe(true);
    expect(new Set(ids(sample.rows)).size).toBe(50);
    const bySource = Object.fromEntries([...new Set(sample.rows.map((row) => row.ats))].map((ats) => [ats, sample.rows.filter((row) => row.ats === ats).length]));
    expect(Object.keys(bySource).sort()).toEqual(['ashby', 'greenhouse', 'lever', 'personio', 'recruitee']);
    const population = Object.fromEntries((await fx.rig.rows(`SELECT source, count(*)::int AS n FROM visible_postings GROUP BY 1`)).map((row) => [String(row.source), Number(row.n)]));
    // proportional: within one of the ideal share (+/-1 for the floor of one and the remainder)
    for (const [ats, n] of Object.entries(bySource)) expect(Math.abs(n - (50 * (population[ats] as number)) / visible.length)).toBeLessThanOrEqual(1.01);
  });

  test('the same seed and data give the same 50 postings in the same order; another seed gives another draw', async () => {
    const a = await loadSample(fx.rig.session, { now: fx.now, seed: 'big' });
    const b = await loadSample(fx.rig.session, { now: fx.now, seed: 'big' });
    const c = await loadSample(fx.rig.session, { now: fx.now, seed: 'other' });
    expect(a.rows).toEqual(b.rows);
    expect(ids(c.rows)).not.toEqual(ids(a.rows));
  });

  test('postings hidden by hand are not in a draw of 50 either (200 of them closed)', async () => {
    const visible = await visibleIds(fx.rig, fx.now);
    const doomed = visible.filter((_, index) => index % 2 === 0).slice(0, 200);
    await fx.rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = '2026-12-22T10:00:00Z', desc_excerpt = NULL WHERE id = ANY($1::bigint[])`, [doomed]);
    const sample = await loadSample(fx.rig.session, { now: fx.now, seed: 'big' });
    expect(ids(sample.rows).filter((id) => doomed.includes(id))).toEqual([]);
    expect(sample.visibleCount).toBe(visible.length - doomed.length);
    expect(sample.rows).toHaveLength(50);
  });

  test('the statements are the same four as for a population of 22', async () => {
    const seen = spy();
    await loadSample(seen.client, { now: fx.now, seed: 'big' });
    expect(seen.statements).toHaveLength(4);
  });
});
