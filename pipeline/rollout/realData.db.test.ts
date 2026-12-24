// Row D10c decision 7: the whole rollout over the REAL sample postings of the five ATS (about 950, through the adapters' mapping and the core's
// `normalizePosting`), with realistic boards, on a real local PostgreSQL: sweep, validate, activate, the visible set through `visible_postings`,
// and a rules change end to end (a second label with changed results: the delta is computed, refused above 5 %, allowed below, rolled back).
// The role taxonomy is the REAL seed (every design role enabled, as `db/seed.ts` does today). The evidence is SYNTHETIC (D11b does not exist yet).
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import type { PlaceIndex } from '../fields/places/index.ts';
import { activateVersion, rollbackVersion } from './activate.ts';
import { RolloutError } from './errors.ts';
import { sweepVersion } from './sweep.ts';
import { toClassification, type Mapped, type RolloutPosting } from './toClassification.ts';
import { validateVersion } from './validate.ts';
import { RULES_VERSION } from './version.ts';
import { activeLabel, addBoard, addCompany, evidenceFor, insertPosting, pointer, resetRolloutDb, snapshotOf } from './testing/db.ts';
import { checkProblems } from './testing/checks.ts';
import { realNormalizedPostings } from './testing/realPostings.ts';

const places = loadPlaceIndex();
const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;
const posts = realNormalizedPostings();
const KEY = (p: RolloutPosting) => p.inputHash;

let db: TestDatabase;
let client: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
  await resetRolloutDb(client);
  for (const [index, ats] of ATS.entries()) {
    await addCompany(client, index + 1);
    await addBoard(client, index + 1, index + 1, { ats, slug: `${ats}-board`, host: `${ats}.example.com` });
  }
  for (const [index, post] of posts.entries()) await insertPosting(client, index + 1, ATS.indexOf(post.ats as (typeof ATS)[number]) + 1, post.normalized);
});
afterAll(async () => {
  await db?.drop();
});

async function perAts(version: string): Promise<Record<string, Record<string, number>>> {
  const rows = (
    await client.query(
      `SELECT b.ats,
              count(*) FILTER (WHERE c.status = 'classified')::int AS classified,
              count(*) FILTER (WHERE c.status = 'pending')::int AS pending,
              count(*) FILTER (WHERE n.posting_id IS NOT NULL)::int AS negative,
              count(*)::int AS total
       FROM postings p JOIN boards b ON b.id = p.board_id
       LEFT JOIN classifications c ON c.posting_id = p.id AND c.version = $1 AND c.input_hash = p.input_hash
       LEFT JOIN classification_negatives n ON n.posting_id = p.id AND n.version = $1 AND n.input_hash = p.input_hash
       GROUP BY b.ats ORDER BY b.ats`,
      [version],
    )
  ).rows;
  return Object.fromEntries(rows.map((row) => [row.ats as string, { classified: row.classified, pending: row.pending, negative: row.negative, total: row.total }]));
}

describe('the real samples through the whole rollout', () => {
  test('the fixture is the real corpus: about 950 postings, all five ATS, full postings and title pairs', () => {
    expect(posts.length).toBeGreaterThan(900);
    expect(new Set(posts.map((post) => post.ats))).toEqual(new Set(ATS));
    expect(posts.filter((post) => post.full).length).toBeGreaterThanOrEqual(20); // the full feeds: 7 Greenhouse details, the Lever, Ashby, Recruitee and Personio lists
    expect(new Set(posts.map((post) => post.normalized.inputHash)).size).toBe(posts.length); // every posting has its own hash
  });

  test('sweep, validate, activate: counts per ATS, the report, and the visible set seen through visible_postings', async () => {
    const swept = await sweepVersion(client, { version: RULES_VERSION, places });
    if (swept.skipped === 'busy') throw new Error('busy');
    expect(swept).toMatchObject({ completed: true, seen: posts.length, unchanged: 0, vanished: 0 });
    expect(swept.classified + swept.pending + swept.negative).toBe(posts.length);
    const byAts = await perAts(RULES_VERSION);
    for (const ats of ATS) expect(byAts[ats]?.classified + byAts[ats]?.pending + byAts[ats]?.negative, ats).toBe(byAts[ats]?.total);

    const report = await validateVersion(client, { candidate: RULES_VERSION });
    expect(report.coverage).toEqual({ openPostings: posts.length, covered: posts.length, missing: 0, duplicates: 0 });
    expect(report.classes).toEqual({ classified: swept.classified, pending: swept.pending, negative: swept.negative });
    expect(report.deltaRule).toBe('bootstrap');
    expect(report.comparisonSet).toBe(posts.length);

    const result = await activateVersion(client, { candidate: RULES_VERSION, expectedActive: report.baselineVersion, evidence: evidenceFor(RULES_VERSION) });
    expect(result).toMatchObject({ previous: '0', version: RULES_VERSION, deltaRule: 'bootstrap' });

    // The visible set: classified rows of enabled roles at a confidence of at least 0.8 on a fresh active board. The role taxonomy is the REAL seed.
    const enabled = (await client.query(`SELECT role FROM role_taxonomy WHERE enabled ORDER BY role`)).rows.map((row) => row.role);
    expect(enabled).toEqual(['content', 'interaction', 'ops', 'product', 'research', 'service', 'systems', 'uxui']); // every design role is enabled by the seed
    const visible = (await client.query(`SELECT role, source, count(*)::int AS n FROM visible_postings GROUP BY role, source ORDER BY role, source`)).rows;
    const visibleTotal = visible.reduce((sum, row) => sum + (row.n as number), 0);
    expect(visibleTotal).toBe(report.visible.candidate);
    expect(visibleTotal).toBe(swept.classified); // all classified rows are on fresh active boards, enabled roles, at 0.85 or 0.95
    expect(visibleTotal).toBeGreaterThan(0);
    // What the page would read: every visible row carries its fields and its meta, and none has a role outside the taxonomy.
    const sample = (await client.query(`SELECT work_mode, countries, field_meta, role FROM visible_postings LIMIT 50`)).rows;
    for (const row of sample) {
      expect(row.field_meta.role).toMatchObject({ source: 'rule' });
      expect(enabled).toContain(row.role);
    }
    // The counts of THIS label over the recorded samples, pinned: a rule change needs a new label, and then these numbers are re-read on purpose.
    if (RULES_VERSION === 'rules-role-1+fields-1') {
      expect({ posts: posts.length, classified: swept.classified, pending: swept.pending, negative: swept.negative, role: swept.role }).toEqual({ posts: 939, classified: 25, pending: 12, negative: 902, role: { product: 24, systems: 1 } });
      expect(byAts).toEqual({
        ashby: { classified: 3, pending: 6, negative: 171, total: 180 },
        greenhouse: { classified: 9, pending: 6, negative: 137, total: 152 },
        lever: { classified: 13, pending: 0, negative: 302, total: 315 },
        personio: { classified: 0, pending: 0, negative: 2, total: 2 },
        recruitee: { classified: 0, pending: 0, negative: 290, total: 290 },
      });
      expect(visible).toEqual([
        { role: 'product', source: 'ashby', n: 2 },
        { role: 'product', source: 'greenhouse', n: 9 },
        { role: 'product', source: 'lever', n: 13 },
        { role: 'systems', source: 'ashby', n: 1 },
      ]);
    }
  });

  test('every stored row is what the pure mapper says for the stored columns, and passes the CHECKS (the INSERT itself was the constraint test)', async () => {
    const rows = (
      await client.query(
        `SELECT p.title_raw, p.department_raw, p.team_raw, p.location_raw, p.locations_raw, p.workplace_raw, p.employment_type_raw, p.salary, p.input_hash, c.status, c.role, c.role_confidence::float8 AS conf
         FROM postings p LEFT JOIN classifications c ON c.posting_id = p.id AND c.version = $1 ORDER BY p.id`,
        [RULES_VERSION],
      )
    ).rows;
    let checked = 0;
    for (const row of rows) {
      const mapped = toClassification({ titleRaw: row.title_raw, departmentRaw: row.department_raw, teamRaw: row.team_raw, locationRaw: row.location_raw, locationsRaw: row.locations_raw, workplaceRaw: row.workplace_raw, employmentTypeRaw: row.employment_type_raw, salary: row.salary, inputHash: row.input_hash }, places);
      if (mapped.kind === 'negative') {
        expect(row.status).toBeNull();
        continue;
      }
      expect([row.status, row.role, row.conf]).toEqual([mapped.row.status, mapped.row.role, mapped.row.roleConfidence]);
      expect(checkProblems(mapped.row)).toEqual([]);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  test('a replay of the whole corpus writes nothing', async () => {
    const before = await snapshotOf(client, RULES_VERSION);
    const again = await sweepVersion(client, { version: RULES_VERSION, places });
    expect(again).toMatchObject({ completed: true, classified: 0, pending: 0, negative: 0, unchanged: posts.length });
    expect(await snapshotOf(client, RULES_VERSION)).toEqual(before);
  });
});

describe('a rules change end to end on the real corpus', () => {
  test('a second label with one changed result: delta 0 (allowed); with k+1 hidden: above 5 % (refused); with k hidden: within (allowed); rollback restores the first', async () => {
    const baseline = (await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n as number;
    const k = Math.floor(baseline * 0.05);
    expect(k).toBeGreaterThan(0);
    const classifiedHashes = (await client.query(`SELECT input_hash FROM classifications WHERE version = $1 AND status = 'classified' ORDER BY posting_id`, [RULES_VERSION])).rows.map((row) => row.input_hash as string);

    /** The rules read these postings differently under the changed version. */
    const hide = (count: number) => {
      const hidden = new Set(classifiedHashes.slice(0, count));
      return (posting: RolloutPosting, index: PlaceIndex): Mapped => (hidden.has(KEY(posting)) ? { kind: 'negative', row: { inputHash: posting.inputHash } } : toClassification(posting, index));
    };
    const retag = (posting: RolloutPosting, index: PlaceIndex): Mapped => {
      const mapped = toClassification(posting, index);
      return mapped.kind === 'classified' && KEY(posting) === classifiedHashes[0] ? { kind: 'classified', row: { ...mapped.row, role: mapped.row.role === 'research' ? 'product' : 'research' } } : mapped;
    };

    const one = `${RULES_VERSION}~one`;
    const over = `${RULES_VERSION}~over`;
    const within = `${RULES_VERSION}~within`;
    await sweepVersion(client, { version: one, places, mapper: { version: one, map: retag } });
    await sweepVersion(client, { version: over, places, mapper: { version: over, map: hide(k + 1) } });
    await sweepVersion(client, { version: within, places, mapper: { version: within, map: hide(k) } });

    const oneReport = await validateVersion(client, { candidate: one });
    expect(oneReport).toMatchObject({ delta: 0, deltaPct: 0, deltaRule: 'within-limit' });
    expect(oneReport.coverage.missing).toBe(0);

    const overReport = await validateVersion(client, { candidate: over });
    expect(overReport.visible).toEqual({ baseline, candidate: baseline - (k + 1) });
    expect(Math.abs(overReport.deltaPct)).toBeGreaterThan(0.05);
    expect(overReport.deltaRule).toBe('exceeds-limit');
    const before = await pointer(client);
    const refused = await activateVersion(client, { candidate: over, expectedActive: overReport.baselineVersion, evidence: evidenceFor(over) }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RolloutError);
    expect((refused as RolloutError).code).toBe('delta_too_large');
    expect(await pointer(client)).toEqual(before);

    const withinReport = await validateVersion(client, { candidate: within });
    expect(withinReport.visible).toEqual({ baseline, candidate: baseline - k });
    expect(Math.abs(withinReport.deltaPct)).toBeLessThanOrEqual(0.05);
    // activate the single changed result, then the within-limit one
    await expect(activateVersion(client, { candidate: one, expectedActive: await activeLabel(client), evidence: evidenceFor(one) })).resolves.toMatchObject({ previous: RULES_VERSION, version: one, deltaRule: 'within-limit' });
    await expect(activateVersion(client, { candidate: within, expectedActive: await activeLabel(client), evidence: evidenceFor(within) })).resolves.toMatchObject({ previous: one, version: within });
    expect((await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n).toBe(baseline - k);
    // rollback to the first label: the whole baseline is back, nothing was rewritten
    const rows = await snapshotOf(client, RULES_VERSION);
    await expect(rollbackVersion(client, { to: RULES_VERSION, expectedActive: await activeLabel(client) })).resolves.toMatchObject({ previous: within, version: RULES_VERSION });
    expect((await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n).toBe(baseline);
    expect(await snapshotOf(client, RULES_VERSION)).toEqual(rows);
  });
});
