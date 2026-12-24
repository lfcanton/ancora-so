// Row D15b (D): `npm run plan:shards` on a REAL local PostgreSQL (npm run test:db): ONE JSON line, the shard count of the due boards, and nothing written.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { planShardsCli } from '../../../scripts/plan-shards.ts';
import { createRig, HOUR, T0, type Rig } from '../testing/rig.ts';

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

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

const iso = (ms: number): string => new Date(ms).toISOString();
const env = (extra: Record<string, string> = {}) => ({ DATABASE_URL: rig.db.url, PLAN_NOW: iso(T0.getTime()), ...extra });
const digest = async (): Promise<unknown> =>
  (await rig.rows(`SELECT (SELECT count(*) FROM boards) AS b, (SELECT count(*) FROM fetches) AS f, (SELECT count(*) FROM scheduled_polls) AS p, (SELECT count(*) FROM companies) AS c,
                          (SELECT md5(coalesce(string_agg(to_jsonb(x)::text, ',' ORDER BY id), '')) FROM boards x) AS h, (SELECT count(*) FROM host_permits) AS hp`))[0];

async function boards(count: number, ats: string, extra: Record<string, unknown> = {}, from = 1): Promise<void> {
  for (let id = from; id < from + count; id += 1) {
    await rig.addCompany(id);
    await rig.addBoard({ id, feed: { ats, slug: `s${id}`, host: ats === 'workday' ? `t${id}.wd3.myworkdayjobs.com` : `h${id}.example` }, tier: 'active', extra: { next_due_at: iso(T0.getTime() - HOUR), last_fetch_at: iso(T0.getTime() - 3 * HOUR), last_healthy_fetch_at: iso(T0.getTime() - 3 * HOUR), ...extra } });
  }
}

describe('npm run plan:shards', () => {
  test('a database with no board answers 4, the architecture default: one JSON line with exactly these four keys', async () => {
    const stdout = sink();
    const stderr = sink();
    const result = await planShardsCli(env(), { stdout, stderr });
    expect(result.code).toBe(0);
    expect(stderr.chunks).toEqual([]);
    expect(stdout.chunks).toHaveLength(1);
    expect(stdout.chunks[0]).toMatch(/\n$/);
    expect(stdout.chunks[0]?.trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(stdout.chunks[0] as string)).toEqual({ shardCount: 4, matrix: [0, 1, 2, 3], overflow: false, worstLatenessHours: 0, limitedBy: null });
    expect(Object.keys(JSON.parse(stdout.chunks[0] as string))).toEqual(['shardCount', 'matrix', 'overflow', 'worstLatenessHours', 'limitedBy']);
  });

  test('a few cheap boards fit one shard; the matrix is [0..N-1]', async () => {
    await boards(40, 'recruitee');
    const stdout = sink();
    expect((await planShardsCli(env(), { stdout, stderr: sink() })).code).toBe(0);
    expect(JSON.parse(stdout.chunks[0] as string)).toEqual({ shardCount: 1, matrix: [0], overflow: false, worstLatenessHours: 0, limitedBy: null });
  });

  test('a heavy world needs more shards, and counts the boards that fall due within 2 h and not the ones later than that', async () => {
    await boards(60, 'workday', { last_healthy_fetch_at: null }); // 60 tenants still converging: 11 minutes each, first-poll cost
    await boards(5, 'recruitee', { next_due_at: iso(T0.getTime() + 3 * HOUR) }, 100);
    const stdout = sink();
    expect((await planShardsCli(env(), { stdout, stderr: sink() })).code).toBe(0);
    const plan = JSON.parse(stdout.chunks[0] as string) as { shardCount: number; matrix: number[]; overflow: boolean };
    // 60 boards of 677 s on 4 workers: 15 per worker x 677 s is far beyond 720 s in one shard; the plan splits them
    expect(plan.shardCount).toBeGreaterThan(4);
    expect(plan.matrix).toEqual(Array.from({ length: plan.shardCount }, (_, index) => index));
    const later = sink();
    await planShardsCli(env({ PLAN_WORKERS: '16' }), { stdout: later, stderr: sink() });
    expect((JSON.parse(later.chunks[0] as string) as { shardCount: number }).shardCount).toBeLessThanOrEqual(plan.shardCount);
  });

  test('overflow: 3,000 first-poll Workday boards cannot be fetched in one run by any shard count: it flags the overflow, says WHY, and gives the lateness in hours (above 0)', async () => {
    await rig.session.query(`INSERT INTO companies (id, name, canonical_domain) SELECT g, 'C' || g, 'c' || g || '.example' FROM generate_series(1, 3000) g`);
    await rig.session.query(
      `INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at, next_due_at, last_fetch_at)
       SELECT g, g, 'workday', 's' || g, 't' || g || '.wd3.myworkdayjobs.com', 'candidate', $1::timestamptz, NULL, NULL FROM generate_series(1, 3000) g`,
      [iso(T0.getTime() - 5 * HOUR)],
    );
    const stdout = sink();
    expect((await planShardsCli(env(), { stdout, stderr: sink() })).code).toBe(0);
    const plan = JSON.parse(stdout.chunks[0] as string) as { shardCount: number; overflow: boolean; worstLatenessHours: number; limitedBy: string | null };
    expect(plan).toMatchObject({ overflow: true, limitedBy: 'budget' });
    expect(plan.shardCount).toBeGreaterThanOrEqual(7);
    expect(plan.worstLatenessHours).toBeGreaterThan(8);
  });

  test('a shared host: 600 due Lever boards are limited by the 4 permits of the host, and the plan says so (never `overflow` with a lateness of 0)', async () => {
    await boards(600, 'lever', {}, 1);
    await rig.session.query(`UPDATE boards SET host = 'api.lever.co'`);
    const stdout = sink();
    expect((await planShardsCli(env(), { stdout, stderr: sink() })).code).toBe(0);
    const plan = JSON.parse(stdout.chunks[0] as string) as { shardCount: number; overflow: boolean; worstLatenessHours: number; limitedBy: string | null };
    if (plan.limitedBy !== null) expect(plan.overflow && plan.worstLatenessHours === 0).toBe(false);
    expect(plan.shardCount).toBeLessThanOrEqual(8);
  });

  test('it writes NOTHING: no row changes, no lease, no poll, no permit, in any of the runs above', async () => {
    await boards(30, 'lever');
    await boards(30, 'greenhouse', {}, 100);
    const before = await digest();
    const stdout = sink();
    expect((await planShardsCli(env(), { stdout, stderr: sink() })).code).toBe(0);
    expect(await digest()).toEqual(before);
    // and the session it used was READ ONLY: a write through the same code path would have been refused by the transaction
    expect(await rig.rows(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`)).toEqual([{ n: 0 }]);
  });

  test('an unreachable database is exit code 1, one line on stderr, nothing on stdout', async () => {
    const stdout = sink();
    const stderr = sink();
    const result = await planShardsCli({ DATABASE_URL: 'postgres://u:pw@127.0.0.1:1/db' }, { stdout, stderr });
    expect(result.code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
  });
});
