/**
 * The database fixture of the freshness tests (row D22): the five RECORDED feeds run through the REAL runner into a scratch PostgreSQL (fake `fetch`, no network), so `visible_postings`
 * holds real visible postings. Test support only: production code never imports it.
 */
import { seedGeoCities } from '../../../db/seedGeo.ts';
import { loadPlaceIndex } from '../../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../../rollout/mapper.ts';
import { sweepVersion } from '../../rollout/sweep.ts';
import { FEED_BOARDS } from '../../runner/testing/feeds.ts';
import { createRig, LABEL, MINUTE, type Rig } from '../../runner/testing/rig.ts';

export interface Populated {
  readonly rig: Rig;
  /** The sample's clock: 30 minutes after the runs, inside the 8 h window of every board. */
  readonly now: Date;
}

/**
 * Only the Greenhouse feed (Figma) has design titles, so the real runner promotes only its board. The other four boards are made active BY HAND and their postings are given a classification
 * copied from a visible Greenhouse one (same version, the posting's own input hash): the view then shows every source, which is what a sample over five sources needs. Plain SQL inserts.
 */
export async function makeEveryBoardVisible(rig: Rig): Promise<void> {
  const columns = (await rig.rows(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'classifications' AND column_name NOT IN ('id', 'posting_id', 'input_hash') ORDER BY ordinal_position`)).map((row) => `"${String(row.column_name)}"`);
  const model = Number((await rig.rows(`SELECT posting_id FROM visible_postings ORDER BY posting_id LIMIT 1`))[0]?.posting_id);
  if (!Number.isInteger(model)) throw new Error('no visible posting to copy a classification from');
  await rig.session.query(`UPDATE boards SET tier = 'active' WHERE tier <> 'active'`);
  await rig.session.query(
    `INSERT INTO classifications (posting_id, input_hash, ${columns.join(', ')})
     SELECT p.id, p.input_hash, ${columns.map((column) => `c.${column}`).join(', ')}
       FROM postings p CROSS JOIN classifications c
      WHERE c.posting_id = $1 AND p.lifecycle = 'open' AND NOT EXISTS (SELECT 1 FROM classifications x WHERE x.posting_id = p.id AND x.version = c.version)`,
    [model],
  );
}

/**
 * Copies every VISIBLE posting `copies` times (new ids, external id suffixed, the classification copied with it) so that a population is bigger than 50. Plain SQL inserts, test support only.
 */
export async function cloneVisible(rig: Rig, copies: number): Promise<void> {
  const postingColumns = (await rig.rows(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'postings' AND column_name NOT IN ('id', 'external_id', 'cluster_key') ORDER BY ordinal_position`)).map((row) => `"${String(row.column_name)}"`);
  const classColumns = (await rig.rows(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'classifications' AND column_name NOT IN ('id', 'posting_id') ORDER BY ordinal_position`)).map((row) => `"${String(row.column_name)}"`);
  await rig.session.query(`DROP TABLE IF EXISTS clone_map`);
  await rig.session.query(
    `CREATE TEMP TABLE clone_map AS
       SELECT v.posting_id AS old_id, g.n AS n, nextval(pg_get_serial_sequence('postings', 'id')) AS new_id
         FROM visible_postings v CROSS JOIN generate_series(1, $1::int) AS g(n)`,
    [copies],
  );
  await rig.session.query(
    `INSERT INTO postings (id, external_id, ${postingColumns.join(', ')})
     SELECT m.new_id, p.external_id || '-c' || m.n, ${postingColumns.map((column) => `p.${column}`).join(', ')}
       FROM clone_map m JOIN postings p ON p.id = m.old_id`,
  );
  await rig.session.query(
    `INSERT INTO classifications (posting_id, ${classColumns.join(', ')})
     SELECT m.new_id, ${classColumns.map((column) => `c.${column}`).join(', ')}
       FROM clone_map m JOIN classifications c ON c.posting_id = m.old_id`,
  );
  await rig.session.query(`DROP TABLE clone_map`);
}

export async function populate(): Promise<Populated> {
  const rig = await createRig();
  await seedGeoCities(rig.session);
  await rig.reset();
  for (const [index, feed] of FEED_BOARDS.entries()) {
    await rig.addCompany(index + 1);
    await rig.addBoard({ id: index + 1, feed });
    Object.assign(rig.routes, feed.routes());
  }
  await rig.setActive(LABEL);
  await rig.shard({ runId: 'real-1', maxBoards: 10 }, rig.deps({ mappers: [rulesMapper] }));
  await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex(), mapper: rulesMapper });
  await makeEveryBoardVisible(rig);
  return { rig, now: new Date(rig.clock.now().getTime() + 30 * MINUTE) };
}

/** The ids the view shows at `at`, by a plain query (the oracle the sampler is compared with). */
export async function visibleIds(rig: Rig, at: Date): Promise<number[]> {
  await rig.session.query(`SELECT set_config('jb.as_of', $1, false)`, [at.toISOString()]);
  return (await rig.rows(`SELECT posting_id::int AS id FROM visible_postings ORDER BY posting_id`)).map((row) => Number(row.id));
}
