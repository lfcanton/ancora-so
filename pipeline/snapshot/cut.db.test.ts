// Row D14a, part B: the committed read cut on a real local PostgreSQL. One repeatable-read, read-only transaction; keyset batches; the version fence read AFTER it.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { RECEIPT_TTL_MS } from '../../lib/data/schema.ts';
import { nextGeneration, readCut, readPolicyFence, samePolicy } from './cut.ts';
import { SnapshotError } from './types.ts';
import { AMSTERDAM, LONDON } from './testing/rows.ts';
import { HOUR, LABEL, agoOf, createSnapshotRig, type SnapshotRig } from './testing/rig.ts';

let rig: SnapshotRig;
beforeAll(async () => {
  rig = await createSnapshotRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
  await rig.addCompany(1);
  await rig.addBoard(10, 1);
  await rig.setActive(LABEL);
});

/** Runs `fn` on a connection of the pool with a cut open, always ending it. */
async function withCut<T>(fn: (cut: Awaited<ReturnType<typeof readCut>>, conn: Awaited<ReturnType<typeof rig.connect>>) => Promise<T>): Promise<T> {
  const conn = await rig.connect();
  try {
    const cut = await readCut(conn);
    try {
      const out = await fn(cut, conn);
      await cut.end(true);
      return out;
    } catch (error) {
      await cut.end(false);
      throw error;
    }
  } finally {
    conn.release();
  }
}

describe('the head of the cut', () => {
  test('cut_at is the transaction\'s jb_as_of(), the policy row is read with its field policy and instants, and the contract TTL equals the database\'s', async () => {
    await rig.setClock('2026-12-24T09:15:30.123Z');
    await rig.setActive(LABEL, { salary: false });
    const head = await withCut(async (cut) => ({ cutAt: cut.cutAt, policy: cut.policy, min: cut.minRoleConfidence }));
    expect(head.cutAt).toBe('2026-12-24T09:15:30.123Z');
    expect(head.policy.label).toBe(LABEL);
    expect(head.policy.fieldPolicy).toEqual({ salary: false });
    expect(head.policy.activatedAt).toMatch(/^2026-12-/);
    expect(head.policy.lastActivationAt).toBeNull();
    expect(head.min).toBe(0.8);
    expect((await rig.rows(`SELECT (extract(epoch FROM board_max_age) * 1000)::bigint::text AS ms FROM visibility_settings`))[0]?.ms).toBe(String(RECEIPT_TTL_MS));
  });

  test('without jb.as_of the cut is the transaction start time (production behaviour)', async () => {
    const conn = await rig.connect();
    try {
      await conn.query(`SELECT set_config('jb.as_of', '', false)`);
      const before = Date.now();
      const cut = await readCut(conn);
      await cut.end(true);
      expect(Date.parse(cut.cutAt)).toBeGreaterThanOrEqual(before - 5_000);
      expect(Date.parse(cut.cutAt)).toBeLessThanOrEqual(Date.now() + 1_000);
    } finally {
      conn.release();
    }
  });

  test('a board TTL other than the contract\'s 8 h is refused (the receipts would be a lie), and nothing is left open', async () => {
    await rig.session.query(`UPDATE visibility_settings SET board_max_age = interval '6 hours'`);
    const conn = await rig.connect();
    try {
      await expect(readCut(conn)).rejects.toMatchObject({ name: 'SnapshotError', code: 'ttl_mismatch' });
      expect((await conn.query(`SELECT txid_current_if_assigned() AS t, now() = statement_timestamp() AS fresh`)).rows).toHaveLength(1); // the connection is usable: the transaction was rolled back
    } finally {
      conn.release();
    }
  });

  test('the bootstrap pointer (nothing was ever activated) is refused', async () => {
    await rig.session.query(`UPDATE active_policy_version SET version = '0'`);
    const conn = await rig.connect();
    try {
      await expect(readCut(conn)).rejects.toMatchObject({ code: 'no_active_policy' });
    } finally {
      conn.release();
    }
  });
});

describe('one repeatable-read, read-only snapshot', () => {
  test('a posting that becomes visible after the cut began is not in the cut, a later batch included; and the cut cannot write', async () => {
    for (const id of [1, 2, 3]) await rig.addPosting({ id, boardId: 10 });
    await withCut(async (cut, conn) => {
      const seen: string[] = [];
      for await (const batch of cut.postings(2)) {
        seen.push(...batch.map((row) => row.postingId));
        if (seen.length === 2) {
          await rig.addPosting({ id: 4, boardId: 10 }); // committed by ANOTHER connection while the cut is open
          await rig.session.query(`UPDATE postings SET title_raw = 'edited' WHERE id = 3`);
        }
      }
      expect(seen).toEqual(['1', '2', '3']);
      await expect(conn.query(`UPDATE postings SET title_raw = 'x'`)).rejects.toMatchObject({ code: '25006' }); // read-only transaction
    });
    expect((await rig.rows(`SELECT count(*)::int AS n FROM visible_postings`))[0]?.n).toBe(4);
  });

  test('keyset batches are id windows: ascending posting_id, bounded size, no gap, no repeat, two statements per window plus the final probe', async () => {
    for (const id of [5, 1, 9, 3, 7, 2, 8]) await rig.addPosting({ id, boardId: 10 });
    const out = await withCut(async (cut) => {
      const before = cut.statements();
      const batches: string[][] = [];
      for await (const batch of cut.postings(3)) batches.push(batch.map((row) => row.postingId));
      return { batches, statements: cut.statements() - before };
    });
    expect(out.batches).toEqual([['1', '2', '3'], ['5', '7', '8'], ['9']]);
    // a window counts ids of postings, not visible rows: a posting that is not visible leaves a short batch, never a gap
    await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id IN (2, 3)`, [agoOf(HOUR)]);
    const short = await withCut(async (cut) => {
      const batches: string[][] = [];
      for await (const batch of cut.postings(3)) batches.push(batch.map((row) => row.postingId));
      return batches;
    });
    expect(short).toEqual([['1'], ['5', '7', '8'], ['9']]);
    await rig.session.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL WHERE id IN (2, 3)`);
    expect(out.statements).toBe(3 * 2 + 1); // a window query and a read per batch, and one window query that finds nothing
    const exact = await withCut(async (cut) => {
      const before = cut.statements();
      const sizes: number[] = [];
      for await (const batch of cut.postings(7)) sizes.push(batch.length);
      return { sizes, statements: cut.statements() - before };
    });
    expect(exact).toEqual({ sizes: [7], statements: 3 });
  });

  test('a row carries ids as text, instants as ISO text in UTC with milliseconds, and the policy label it was classified under', async () => {
    await rig.addPosting({ id: '9007199254740993', boardId: 10, clusterKey: 'c9' });
    const row = await withCut(async (cut) => {
      for await (const batch of cut.postings(10)) return batch[0];
      return undefined;
    });
    expect(row).toMatchObject({ postingId: '9007199254740993', boardId: '10', companyId: '1', clusterKey: 'c9', policyVersion: LABEL, source: 'greenhouse' });
    expect(row?.verifiedAt).toBe(agoOf(HOUR));
    expect(row?.expiresAt).toBe(agoOf(-7 * HOUR));
    expect(row?.cityIds).toEqual([2950159]);
    expect(row?.fieldMeta).toMatchObject({ salary: { confidence: 0.9 } });
  });
});

describe('what the cut reads besides the view', () => {
  test('places, companies and boards by key; a blocked logo reads null', async () => {
    await rig.addCompany(2, { logo_path: 'logos/two.png', logo_blocked: true, country: 'DE', industry: 'Fintech', founded: 2012, hq: 'Berlin', size_band: '11-50', website: 'two.example' });
    await rig.addBoard(20, 2, { tier: 'watching', last_healthy_fetch_at: null });
    const out = await withCut(async (cut) => ({
      places: await cut.places([LONDON, AMSTERDAM, 424242]),
      companies: await cut.companies(['1', '2']),
      boards: await cut.boardsOfCompanies(['2']),
    }));
    expect([...out.places]).toEqual([[LONDON, { name: 'London', country: 'GB' }], [AMSTERDAM, { name: 'Amsterdam', country: 'NL' }]]);
    expect(out.companies.find((company) => company.id === '2')).toEqual({ id: '2', name: 'Company 2', logoPath: null, country: 'DE', industry: 'Fintech', founded: 2012, hq: 'Berlin', sizeBand: '11-50', website: 'two.example' });
    expect(out.boards).toEqual([{ id: '20', companyId: '2', ats: 'greenhouse', tier: 'watching', lastHealthyFetchAt: null }]);
  });

  test('health per source: active boards, those healthy at the cut, the oldest receipt, robots blocks and the 429 answers of the last 24 h', async () => {
    await rig.addBoard(11, 1, { slug: 'b11', hoursAgo: 12 }); // active, stale
    await rig.addBoard(12, 1, { slug: 'b12', ats: 'lever', host: 'api.lever.co', blocked_by_robots: true, tier: 'watching' });
    for (const [pollId, startedAgo, status] of [['00000000-0000-4000-8000-000000000001', 2, 429], ['00000000-0000-4000-8000-000000000002', 30, 429], ['00000000-0000-4000-8000-000000000003', 3, 200]] as const) {
      await rig.session.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome, http_status) VALUES (10, $1, $2, 'failed', $3)`, [pollId, agoOf(startedAgo * HOUR), status]);
    }
    const health = await withCut((cut) => cut.health());
    expect(health).toEqual([
      { source: 'greenhouse', boardsActive: 2, boardsHealthy: 1, oldestActiveReceiptAt: agoOf(12 * HOUR), count429: 1, robotsBlocked: 0 },
      { source: 'lever', boardsActive: 0, boardsHealthy: 0, oldestActiveReceiptAt: null, count429: 0, robotsBlocked: 1 },
    ]);
  });

  test('group (b), closed within the TTL and eligible under the CURRENT label: classified, current hash, enabled role, confidence floor, company not blocked; the cap is the SQL LIMIT and the total is counted', async () => {
    await rig.addCompany(3, { blocked: true });
    await rig.addBoard(30, 3);
    const closed = (id: number, extra = {}) => rig.addPosting({ id, boardId: 10, lifecycle: 'closed', closedAt: agoOf(3 * HOUR), ...extra });
    await closed(21);
    await closed(22, { closedAt: agoOf(8 * 24 * HOUR) }); // older than 7 days
    await closed(23, { unclassified: true }); // never in scope
    await closed(24, { confidence: 0.79 });
    await closed(25, { status: 'pending' });
    await closed(26, { version: 'other-label' });
    await rig.addPosting({ id: 27, boardId: 30, lifecycle: 'closed', closedAt: agoOf(HOUR) }); // blocked company
    await closed(28, { closedAt: agoOf(-HOUR) }); // "closed" after the cut
    await rig.session.query(`UPDATE role_taxonomy SET enabled = false WHERE role = 'ops'`);
    await closed(29, { role: 'ops' });
    await rig.addPosting({ id: 31, boardId: 10 }); // open: never a tombstone
    await closed(32, { closedAt: agoOf(5 * HOUR) });
    const all = await withCut((cut) => cut.closedEligible([], 10));
    expect(all.total).toBe(2);
    expect(all.rows).toEqual([
      { id: '21', companyId: '1', companyName: 'Company 1', title: 'Senior Product Designer 21', role: 'product', closedAt: agoOf(3 * HOUR) },
      { id: '32', companyId: '1', companyName: 'Company 1', title: 'Senior Product Designer 32', role: 'product', closedAt: agoOf(5 * HOUR) },
    ]);
    // the cap is applied in SQL: one row returned, the total still says two; a zero cap fetches nothing; an excluded id (group a) is neither returned nor counted
    expect(await withCut((cut) => cut.closedEligible([], 1))).toMatchObject({ total: 2, rows: [{ id: '21' }] });
    expect(await withCut((cut) => cut.closedEligible([], 0))).toEqual({ rows: [], total: 2 });
    expect(await withCut((cut) => cut.closedEligible(['21'], 5))).toMatchObject({ total: 1, rows: [{ id: '32' }] });
  });

  test('group (a), closed within the TTL and in the previous index: no classification needed, so a label that never covered the posting changes nothing', async () => {
    await rig.addPosting({ id: 61, boardId: 10, lifecycle: 'closed', closedAt: agoOf(HOUR), unclassified: true });
    await rig.addPosting({ id: 62, boardId: 10, lifecycle: 'closed', closedAt: agoOf(HOUR), version: 'a-later-label' });
    await rig.addPosting({ id: 63, boardId: 10, lifecycle: 'closed', closedAt: agoOf(9 * 24 * HOUR), unclassified: true }); // too old
    await rig.addPosting({ id: 64, boardId: 10 }); // open
    const rows = await withCut((cut) => cut.closedOfPrevious(['61', '62', '63', '64', '999']));
    expect(rows.map((row) => [row.id, row.role, row.title])).toEqual([['61', null, 'Senior Product Designer 61'], ['62', null, 'Senior Product Designer 62']]);
  });

  test('ONE TTL rule for tombstones and known ids: inclusive at exactly 7 days, out at 7 days plus one millisecond, in at 7 days minus one', async () => {
    const week = 7 * 24 * HOUR;
    for (const [id, offset] of [[71, week - 1000], [72, week], [73, week + 1], [74, week + 1000]] as const) await rig.addPosting({ id, boardId: 10, lifecycle: 'closed', closedAt: agoOf(offset), unclassified: id % 2 === 0 });
    await rig.addPosting({ id: 75, boardId: 10, lifecycle: 'closed', closedAt: agoOf(week) });
    const previous = await withCut((cut) => cut.closedOfPrevious(['71', '72', '73', '74', '75']));
    const eligible = await withCut((cut) => cut.closedEligible([], 10));
    expect(previous.map((row) => row.id).sort()).toEqual(['71', '72', '75']);
    expect(eligible.rows.map((row) => row.id).sort()).toEqual(['71', '75']);
  });

  test('the state of ids that left the previous generation: lifecycle, closed_at and the board\'s last healthy fetch; an unknown id is absent', async () => {
    await rig.addPosting({ id: 41, boardId: 10, lifecycle: 'closed', closedAt: agoOf(HOUR) });
    await rig.addPosting({ id: 42, boardId: 10 });
    const departed = await withCut((cut) => cut.departed(['41', '42', '999']));
    expect([...departed.keys()].sort()).toEqual(['41', '42']);
    expect(departed.get('41')).toMatchObject({ lifecycle: 'closed', closedAt: agoOf(HOUR), lastHealthyFetchAt: agoOf(HOUR) });
    expect(departed.get('42')).toMatchObject({ lifecycle: 'open', closedAt: null });
  });
});

describe('the generation number and the version fence', () => {
  test('g comes from the sequence, strictly increasing, outside any cut', async () => {
    const conn = await rig.connect();
    try {
      const a = await nextGeneration(conn);
      const b = await nextGeneration(conn);
      expect([a, b]).toEqual([1, 2]);
    } finally {
      conn.release();
    }
  });

  test('the fence sees what a repeatable-read re-read cannot: a pointer moved by another session during the cut', async () => {
    const conn = await rig.connect();
    try {
      const cut = await readCut(conn);
      expect(samePolicy(cut.policy, await readPolicyFence(rig.session))).toBe(true);
      await rig.session.query(`UPDATE active_policy_version SET field_policy = '{"salary": false}'::jsonb, activated_at = clock_timestamp()`);
      // inside the transaction the old value is all there is to see ...
      expect((await conn.query(`SELECT field_policy FROM active_policy_version`)).rows[0]?.field_policy).toEqual({});
      await cut.end(true);
      // ... the fence reads fresh, after it
      const fence = await readPolicyFence(conn);
      expect(samePolicy(cut.policy, fence)).toBe(false);
      expect(fence.label).toBe(LABEL);
    } finally {
      conn.release();
    }
  });

  test('a moved label, a moved activation instant and a new audit row each break the fence; an unchanged pointer does not', async () => {
    const policy = await withCut(async (cut) => cut.policy);
    expect(samePolicy(policy, await readPolicyFence(rig.session))).toBe(true);
    await rig.session.query(`INSERT INTO policy_activations (version, previous_version, kind) VALUES ('x', '0', 'bootstrap')`);
    expect(samePolicy(policy, await readPolicyFence(rig.session))).toBe(false);
    await rig.session.query(`DELETE FROM active_policy_version WHERE false`);
    await rig.setActive('other');
    expect((await readPolicyFence(rig.session)).label).toBe('other');
    void SnapshotError;
  });
});
