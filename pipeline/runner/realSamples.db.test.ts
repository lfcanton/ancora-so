// Row D15a, report (1): the runner over the REAL recorded feeds of the five ATS (`docs/briefs/row-d7-samples` to `row-d8d-samples`) on a real local PostgreSQL, one board per
// run so every number belongs to one board: requests, bytes, postings, written rows, wall time (DB and CPU only: the network is a fake) and the NUMBER OF STATEMENTS, with an UPPER
// BOUND per board so that a per-row query (a regression to N+1) fails the test. Three polls per board: the FIRST, a REPEAT with identical content (a new poll id: nothing changed, so
// no cluster mark and no recompute), and a REPLAY of the first poll (the same poll id: known before any request). Recorded numbers are printed; the bounds are the assertions.
// And the cost of one board of 25, 1,200 and 5,000 postings, and the PLAN of the detection query on the 5,000 (D15a-4).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { claimBoards } from '../claim/claimBoards.ts';
import type { ClaimedBoard } from '../claim/types.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { addSynthetic } from '../rollout/testing/db.ts';
import { RULES_VERSION } from '../rollout/version.ts';
import { GAP_BOARDS_SQL } from './classification.ts';
import { FEED_BOARDS } from './testing/feeds.ts';
import { createRig, HOUR, LABEL, MINUTE, type Rig } from './testing/rig.ts';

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
afterEach(() => {
  expect(rig.pool.waitingCount).toBe(0);
  expect(rig.pool.idleCount).toBe(rig.pool.totalCount);
});

const BOUNDS = {
  /** A first poll of a board: known, claim, the commit with the mark inside it, the targets, the sweeps (active and candidate), the recompute, the settle. */
  firstPollPerBoard: 60,
  /** A repeat poll, same content: no mark, no recompute, the cheap precheck of each version. */
  repeatPollPerBoard: 32,
  /** A replay of an applied poll: the applied check and the release. Nothing is requested. */
  replayPerBoard: 12,
};

describe('the real samples of the five ATS through the runner', () => {
  test('counts, requests, bytes, timings and statements per board, first poll, repeat poll and replay, with an upper bound per board', async () => {
    for (const [index, feed] of FEED_BOARDS.entries()) {
      await rig.addCompany(index + 1);
      await rig.addBoard({ id: index + 1, feed });
      Object.assign(rig.routes, feed.routes());
    }
    await rig.setActive(LABEL);
    const places = loadPlaceIndex();
    const rulesB = { version: 'rules-b', map: rulesMapper.map };
    const deps = rig.deps({ mappers: [rulesMapper, rulesB] });
    // nothing is due: the cost of a shard that claims no board (the claim, the labels, the two detection drains, the repair query)
    await rig.session.query(`UPDATE boards SET next_due_at = '2099-01-01T00:00:00Z'`);
    rig.counted.reset();
    await rig.shard({ runId: 'empty' }, deps);
    const overhead = rig.counted.counts.statements;

    const recorded = new Map<number, ClaimedBoard>();
    const rows: Record<string, unknown>[] = [];
    for (const [round, label] of [[1, 'first poll'], [2, 'repeat poll']] as const) {
      for (const [index, feed] of FEED_BOARDS.entries()) {
        await rig.session.query(`UPDATE boards SET next_due_at = CASE WHEN id = $1 THEN '2026-12-22T00:00:00Z'::timestamptz ELSE '2099-01-01T00:00:00Z'::timestamptz END`, [index + 1]);
        rig.counted.reset();
        const started = performance.now();
        const summary = await rig.shard({ runId: `run-${round}-${feed.ats}`, maxBoards: 1 }, { ...deps, claim: async (pool, input) => { const boards = await claimBoards(pool, input); if (round === 1) for (const board of boards) recorded.set(board.id, board); return boards; } });
        const ms = Math.round(performance.now() - started);
        expect(summary).toMatchObject({ claimed: 1, committed: 1, failed: [] });
        const statements = rig.counted.counts.statements;
        const bound = round === 1 ? BOUNDS.firstPollPerBoard : BOUNDS.repeatPollPerBoard;
        expect(statements - overhead, `${feed.ats} ${label}: statements beyond the shard overhead`).toBeLessThanOrEqual(bound);
        if (round === 1) expect(summary.lifecycle.inserted, `${feed.ats} inserts its sample`).toBe(feed.postings);
        if (round === 2) expect(summary.clusters.recomputed, `${feed.ats} repeat: nothing changed, nothing recomputed`).toBe(0);
        rows.push({ ats: feed.ats, poll: label, postings: feed.postings, requests: summary.requests, bytes: summary.bytes, inserted: summary.lifecycle.inserted, swept: summary.classification.swept, written: summary.classification.written, statements, perBoard: statements - overhead, ms });
      }
      rig.clock.advance(25 * HOUR);
      if (round === 1) await sweepVersion(rig.session, { version: 'rules-b', places, mapper: rulesB }); // stage a candidate for real now that postings exist: round 2 keeps it current
    }
    // the replay of each board's FIRST poll: the same poll id, claimed again
    for (const [id, board] of recorded) {
      const leased = (await rig.rows(`UPDATE boards SET lease_owner = 'replay', lease_token = gen_random_uuid(), lease_until = $2::timestamptz WHERE id = $1 RETURNING lease_token::text AS token, lease_until`, [id, new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString()]))[0] as { token: string; lease_until: Date };
      rig.counted.reset();
      const started = performance.now();
      const summary = await rig.shard({ runId: 'replay' }, { ...deps, claim: async () => [{ ...board, lease: { owner: 'replay', token: leased.token, until: leased.lease_until } }] });
      const ms = Math.round(performance.now() - started);
      expect(summary).toMatchObject({ claimed: 1, alreadyApplied: 1, committed: 0, requests: 0, bytes: 0 });
      expect(rig.counted.counts.statements - overhead).toBeLessThanOrEqual(BOUNDS.replayPerBoard);
      rows.push({ ats: board.ats, poll: 'replay', postings: 0, requests: 0, bytes: 0, statements: rig.counted.counts.statements, perBoard: rig.counted.counts.statements - overhead, ms });
    }
    console.log(`REAL SAMPLES (shard overhead with nothing due: ${overhead} statements, label ${RULES_VERSION})\n${JSON.stringify(rows)}`);
    expect(rows).toHaveLength(15);
    expect(rows.slice(0, 5).reduce((sum, row) => sum + (row.inserted as number), 0)).toBe(25);
  });

  test('the cost per board does not grow with the number of postings, and the detection query is an index probe per posting (25, 1,200 and 5,000 postings)', async () => {
    const { leverBody, leverUrl, JSON_OK } = await import('./testing/lever.ts');
    const rulesB = { version: 'rules-b', map: rulesMapper.map };
    const titles = (n: number) => Array.from({ length: n }, (_, index) => (index % 3 === 0 ? 'Senior Product Designer (m/f/d)' : index % 3 === 1 ? 'Account Executive' : `Content Designer ${index}`));
    const measure = async (n: number): Promise<{ statements: number; ms: number }> => {
      await rig.reset();
      await rig.addCompany(1);
      await rig.addBoard({ id: 1, feed: { ats: 'lever', slug: 'big', host: 'api.lever.co' } });
      rig.routes[leverUrl('big')] = { status: 200, headers: JSON_OK, body: leverBody('big', titles(n)) };
      await rig.setActive(LABEL);
      // a staged candidate with rows (one earlier posting of the board, swept for it) so that both versions are kept current for the new postings
      await addSynthetic(rig.session, 999_999, 1, { titleRaw: 'Product Designer' });
      await sweepVersion(rig.session, { version: 'rules-b', places: loadPlaceIndex(), mapper: rulesB });
      rig.counted.reset();
      const started = performance.now();
      const summary = await rig.shard({ runId: `big-${n}` }, rig.deps({ mappers: [rulesMapper, rulesB] }));
      const ms = Math.round(performance.now() - started);
      expect(summary).toMatchObject({ committed: 1, failed: [], lifecycle: { inserted: n }, classification: { uncoveredAfter: 0 }, versions: { active: LABEL, candidates: ['rules-b'] } });
      return { statements: rig.counted.counts.statements, ms };
    };
    const small = await measure(25);
    const mid = await measure(1200);
    const big = await measure(5000);
    console.log(`SCALE first poll, one Lever-shaped board: ${JSON.stringify({ postings25: small, postings1200: mid, postings5000: big })}`);
    // the commit writes 500 rows per statement and each sweep takes 500 postings per batch: 5,000 postings add about two hundred statements, never one per row
    expect(mid.statements - small.statements).toBeLessThanOrEqual(60);
    expect(big.statements - small.statements).toBeLessThanOrEqual(250); // measured 201: ten batches of 500 for each of two versions, ten commit chunks; 0.04 per posting, not 1
    expect(big.statements).toBeLessThanOrEqual(330);

    // the plan of the detection query on the 5,000-posting board, with a gap in each of 200 postings (their rows removed), WITHOUT any ANALYZE (the worst case for a planner)
    await rig.session.query(`DELETE FROM classifications WHERE version = $1 AND posting_id IN (SELECT id FROM postings ORDER BY id LIMIT 200)`, [LABEL]);
    await rig.session.query(`DELETE FROM classification_negatives WHERE version = $1 AND posting_id IN (SELECT id FROM postings ORDER BY id LIMIT 200)`, [LABEL]);
    const explain = async (analyze: boolean) => (await rig.session.query(`EXPLAIN (${analyze ? 'ANALYZE, ' : ''}FORMAT TEXT) ${GAP_BOARDS_SQL.replace(/\$4::int/, '25').replace(/\$1::text/g, `'${LABEL}'`).replace(/\$2/, '1').replace(/\$3::numeric/, '0::numeric')}`)).rows.map((row) => row['QUERY PLAN'] as string).join('\n');
    const plan = await explain(true);
    console.log(`PLAN of the detection query on 5,000 postings (no ANALYZE)\n${plan}`);
    expect(plan).toMatch(/classifications_posting_version_uq/); // one probe into each outcome table per posting, through its unique key
    expect(plan).toMatch(/classification_negatives_pk/);
    expect(plan).not.toMatch(/Rows Removed by Join Filter/); // no quadratic pairing
    expect(Number(/Execution Time: ([0-9.]+) ms/.exec(plan)?.[1])).toBeLessThan(500);
    const found = (await rig.session.query(`SELECT count(DISTINCT p.board_id)::int AS n FROM postings p WHERE NOT EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = $1 AND c.input_hash = p.input_hash) AND NOT EXISTS (SELECT 1 FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $1 AND n.input_hash = p.input_hash)`, [LABEL])).rows[0]?.n;
    expect(found).toBe(1); // the one board with a gap, which the drain finds
    // the same plan after an ANALYZE (what autovacuum does in production) is no worse
    await rig.session.query('ANALYZE postings, classifications, classification_negatives');
    expect(Number(/Execution Time: ([0-9.]+) ms/.exec(await explain(true))?.[1])).toBeLessThan(500);
  });
});
