// Row D10c decision 4 (and 3b): `sweepVersion` on a REAL local PostgreSQL (npm run test:db). One transaction per batch, set-based, idempotent
// (a replay writes nothing), resumable (a throw in the middle leaves the committed batches valid and a rerun finishes), one sweep per version
// (a second one returns busy and never waits), a posting in at most one of the two tables per version, closed postings skipped, the pointer
// untouched, and every written row passes the REAL constraints of `classifications` (the INSERT itself is the CHECK test).
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { DEFAULT_BATCH_SIZE, EXISTING_SQL, KEYSET_IDS_SQL, LOCK_ROWS_SQL, MAX_BATCH_RETRIES, UPSERT_CLASSIFICATIONS_SQL, UPSERT_NEGATIVES_SQL, sweepVersion as sweepVersionOf, type SweepOptions, type SweepOutcome, type SweepScope } from './sweep.ts';
import { rulesMapper, type Mapper } from './mapper.ts';
import { RolloutError } from './errors.ts';
import { RULES_VERSION } from './version.ts';
import { toClassification, type Mapped } from './toClassification.ts';
import { addBoard, addCompany, addSynthetic, editPosting, inBothTables, insertRow, interceptor, pointer, resetRolloutDb, rowsOf, snapshotOf, waitUntilBlocked } from './testing/db.ts';
import { classifyRole } from '../classifier/classify.ts';

const places = loadPlaceIndex();
const V = RULES_VERSION;
/**
 * D15a part A: EVERY test of this file runs twice, over the whole table and scoped to board 1 (all its postings are on board 1, so the two must behave alike: the same
 * locks, fences, batches, retries and results). `SCOPE` is set per test by the `describe.each` below; a test that passes its own `scope` overrides it.
 */
let SCOPE: SweepScope | undefined;
const sweepVersion = (client: Parameters<typeof sweepVersionOf>[0], options: SweepOptions) => sweepVersionOf(client, { ...(SCOPE === undefined ? {} : { scope: SCOPE }), ...options });
let db: TestDatabase;
let client: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
});
afterAll(async () => {
  await db?.drop();
});
/** The sessions a test opens besides `client` (a writer, a probe, a rival): closed after the test, so the doubled run (full and scoped) never holds more than the local server allows (`max_connections=60`, shared by two test files). */
const extras: pg.Client[] = [];
const extraClient = async (): Promise<pg.Client> => {
  const opened = await db.connect();
  extras.push(opened);
  return opened;
};
afterEach(async () => {
  await Promise.allSettled(extras.splice(0).map((opened) => opened.end()));
});
beforeEach(async () => {
  await resetRolloutDb(client);
  await addCompany(client, 1);
  await addBoard(client, 1, 1);
});

/** Titles with a known answer: classified, classified, negative, pending, classified, negative. */
const TITLES = ['Senior Product Designer (m/f/d)', 'UX Researcher', 'Account Executive', 'Designer', 'Content Designer', 'Marketing Manager (m/f/d)'];
async function seed(count = TITLES.length): Promise<void> {
  for (let n = 1; n <= count; n += 1) await addSynthetic(client, n, 1, { titleRaw: TITLES[(n - 1) % TITLES.length] as string, locationRaw: 'Berlin, Germany', workplaceRaw: n % 2 === 0 ? 'remote' : 'hybrid' });
}
const edit = (id: number, titleRaw: string) => editPosting(client, id, titleRaw);
/** A mapper with its own label. */
const mapperOf = (version: string, map: Mapper['map'] = rulesMapper.map): Mapper => ({ version, map });
const sweep = (extra: Record<string, unknown> = {}, who: pg.Client = client) => sweepVersion(who, { version: V, places, ...extra });
const done = (result: SweepOutcome) => {
  if (result.skipped === 'busy') throw new Error('the sweep was busy');
  return result;
};

describe.each([['over the whole table', undefined], ['scoped to board 1', { boardId: 1 }]] as const)('the sweep %s', (_label, scope) => {
  beforeEach(() => {
    SCOPE = scope;
  });

  describe('what a sweep writes (decision 4, 3, 3b)', () => {
    test('classified and pending rows in classifications, a marker for out_of_scope, by batches of 2; every row passes the real constraints', async () => {
      await seed();
      const result = done(await sweep({ batchSize: 2 }));
      expect(result).toMatchObject({ completed: true, seen: 6, classified: 3, pending: 1, negative: 2, unchanged: 0, vanished: 0 });
      expect(result.role).toEqual({ product: 1, research: 1, content: 1 });
      expect(result.seen).toBe(result.classified + result.pending + result.negative + result.unchanged + result.vanished + result.skippedLocked);

      const rows = await rowsOf(client, 'classifications', V);
      expect(rows.map((row) => [row.posting_id, row.status, row.role])).toEqual([[1, 'classified', 'product'], [2, 'classified', 'research'], [4, 'pending', null], [5, 'classified', 'content']]);
      // The oracle: the table holds exactly what the pure mapper says, column by column.
      const posting = (await client.query(`SELECT title_raw, department_raw, team_raw, location_raw, locations_raw, workplace_raw, employment_type_raw, salary, input_hash FROM postings WHERE id = 1`)).rows[0];
      const mapped = toClassification(
        { titleRaw: posting.title_raw, departmentRaw: posting.department_raw, teamRaw: posting.team_raw, locationRaw: posting.location_raw, locationsRaw: posting.locations_raw, workplaceRaw: posting.workplace_raw, employmentTypeRaw: posting.employment_type_raw, salary: posting.salary, inputHash: posting.input_hash },
        places,
      );
      if (mapped.kind !== 'classified') throw new Error('expected classified');
      expect(rows[0]).toMatchObject({
        version: V,
        input_hash: posting.input_hash,
        role_family: 'design',
        role_confidence: 0.95,
        track: 'ic',
        seniority: 'senior',
        employment_type: 'full_time',
        work_mode: 'hybrid',
        countries: ['DE'],
        cost_usd: 0,
        family_facts: null,
        visa: 'not_stated',
        summary: null,
      });
      expect(rows[0]?.field_meta).toEqual(JSON.parse(JSON.stringify(mapped.row.fieldMeta)));
      // The pending row: no role, NO confidence (never a visibility signal), the fields still written.
      expect(rows[2]).toMatchObject({ status: 'pending', role_family: null, role: null, role_confidence: null, work_mode: 'remote', countries: ['DE'] });
      // The negatives: only the marker, with the hash it was computed from.
      const negatives = await rowsOf(client, 'classification_negatives', V);
      expect(negatives.map((row) => row.posting_id)).toEqual([3, 6]);
      expect(negatives.every((row) => /^[0-9a-f]{64}$/.test(row.input_hash as string))).toBe(true);
      expect(await inBothTables(client, V)).toBe(0);
    });

    test('the sweep reads postings that are not closed, in id order, and never the description excerpt', async () => {
      for (const text of [KEYSET_IDS_SQL, LOCK_ROWS_SQL]) expect(text).not.toMatch(/desc_excerpt|desc_hash/);
      expect(KEYSET_IDS_SQL).toMatch(/ORDER BY p\.id/);
      expect(LOCK_ROWS_SQL).toMatch(/ORDER BY p\.id\s+FOR SHARE/);
      await seed();
      await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 1`);
      await client.query(`UPDATE postings SET lifecycle = 'missing' WHERE id = 2`);
      const result = done(await sweep());
      expect(result.seen).toBe(5); // closed 1 skipped, missing 2 included
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toEqual([2, 4, 5]);
    });

    test('every column of the upsert is a column of the mapper row and the defaults of the other columns are the schema defaults', async () => {
      await seed();
      await sweep();
      const row = (await client.query(`SELECT * FROM classifications WHERE posting_id = 1`)).rows[0];
      expect(row).toMatchObject({ experience_min: null, experience_max: null, languages: null, visa: 'not_stated', relocation: 'not_stated', tools: null, remote_hours: null, key_skills: null, reports_to: null, portfolio: 'not_stated', interview_process: null, equity: 'not_stated', apply_by: null, summary: null, focus_tags: null });
    });

    test('a posting id beyond 2^53 survives (ids travel as text)', async () => {
      await addSynthetic(client, 1, 1, { titleRaw: 'Product Designer' });
      await client.query(`UPDATE postings SET id = 9007199254740993 WHERE id = 1`);
      const result = done(await sweep({ batchSize: 1 }));
      expect(result.classified).toBe(1);
      expect((await client.query(`SELECT posting_id::text AS id FROM classifications`)).rows).toEqual([{ id: '9007199254740993' }]);
    });

    test('it never touches the pointer', async () => {
      await seed();
      await client.query(`UPDATE active_policy_version SET version = 'other', field_policy = '{"summary": false}'::jsonb, activated_at = '2026-12-02T00:00:00Z'`);
      const before = await pointer(client);
      await sweep();
      expect(await pointer(client)).toEqual(before);
    });

    test('it validates its arguments before touching anything', async () => {
      await expect(sweep({ batchSize: 0 })).rejects.toMatchObject({ code: 'invalid_argument' });
      await expect(sweep({ batchSize: 5001 })).rejects.toBeInstanceOf(RolloutError);
      await expect(sweep({ batchSize: 1.5 })).rejects.toMatchObject({ code: 'invalid_argument' });
      await expect(sweepVersion(client, { version: '', places })).rejects.toMatchObject({ code: 'invalid_argument' });
      expect(DEFAULT_BATCH_SIZE).toBe(500);
      expect(await rowsOf(client, 'classifications', V)).toEqual([]);
    });
  });

  describe('idempotent: a replay of the same inputs writes nothing (AC-P4)', () => {
    test('the second sweep writes nothing: every row, created_at and ids included, is exactly as it was', async () => {
      await seed();
      await sweep({ batchSize: 4 });
      const before = await snapshotOf(client, V);
      const second = done(await sweep({ batchSize: 4 }));
      expect(second).toMatchObject({ completed: true, seen: 6, classified: 0, pending: 0, negative: 0, unchanged: 6, vanished: 0 });
      expect(await snapshotOf(client, V)).toEqual(before);
      expect(await inBothTables(client, V)).toBe(0);
    });

    test('at the statement level too: the upserts return no row when the hash is unchanged (the recompute shortcut is not what makes it idempotent)', async () => {
      await seed();
      const rows = (await client.query(`SELECT id::text AS id, title_raw, department_raw, team_raw, location_raw, locations_raw, workplace_raw, employment_type_raw, salary, input_hash FROM postings ORDER BY id`)).rows;
      const mapped = rows.map((p) => ({ id: p.id as string, mapped: toClassification({ titleRaw: p.title_raw, departmentRaw: p.department_raw, teamRaw: p.team_raw, locationRaw: p.location_raw, locationsRaw: p.locations_raw, workplaceRaw: p.workplace_raw, employmentTypeRaw: p.employment_type_raw, salary: p.salary, inputHash: p.input_hash }, places) as Mapped }));
      const negatives = JSON.stringify(mapped.filter((m) => m.mapped.kind === 'negative').map((m) => ({ posting_id: m.id, input_hash: m.mapped.row.inputHash })));
      const first = await client.query(UPSERT_NEGATIVES_SQL, [negatives, V]);
      expect(first.rowCount).toBe(2);
      const again = await client.query(UPSERT_NEGATIVES_SQL, [negatives, V]);
      expect(again.rowCount).toBe(0);
      // and for classifications, through a sweep whose `covered` shortcut cannot apply: delete the row, write it, write it again
      expect(UPSERT_CLASSIFICATIONS_SQL).toMatch(/WHERE classifications\.input_hash IS DISTINCT FROM EXCLUDED\.input_hash/);
      expect(UPSERT_NEGATIVES_SQL).toMatch(/WHERE classification_negatives\.input_hash IS DISTINCT FROM EXCLUDED\.input_hash/);
    });

    test('a changed hash under the same version updates the row (a posting edited since the last sweep), nothing else', async () => {
      await seed();
      await sweep();
      const before = await snapshotOf(client, V);
      const newHash = await edit(1, 'Lead Product Designer');
      const result = done(await sweep());
      expect(result).toMatchObject({ completed: true, seen: 6, classified: 1, pending: 0, negative: 0, unchanged: 5 });
      const after = await snapshotOf(client, V);
      const row1 = after.classifications.find((row) => row.posting_id === 1) as Record<string, unknown>;
      expect(row1.input_hash).toBe(newHash);
      expect(row1.created_at).not.toEqual(before.classifications.find((row) => row.posting_id === 1)?.created_at); // the row was rewritten, the others were not
      // every other pre-existing row is untouched
      for (const row of before.classifications.filter((r) => r.posting_id !== 1)) expect(after.classifications).toContainEqual(row);
    });
  });

  describe('a posting is in at most one of the two tables per version', () => {
    test('classified -> negative for its new hash moves the row; negative -> classified moves it back; the other tables never double up', async () => {
      await seed();
      await sweep();
      expect(await inBothTables(client, V)).toBe(0);
      // posting 1 becomes out of scope (new title, new hash); posting 3 becomes a design role.
      await edit(1, 'Account Executive');
      await edit(3, 'Product Designer');
      const result = done(await sweep());
      expect(result).toMatchObject({ classified: 1, negative: 1, unchanged: 4 });
      expect(await inBothTables(client, V)).toBe(0);
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toContain(3);
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).not.toContain(1);
      expect((await rowsOf(client, 'classification_negatives', V)).map((row) => row.posting_id)).toContain(1);
      expect((await rowsOf(client, 'classification_negatives', V)).map((row) => row.posting_id)).not.toContain(3);
    });

    test('a row left in the wrong table with the SAME hash (a damaged state) is repaired, never double-counted as covered', async () => {
      await seed();
      await sweep();
      // plant a stale marker for posting 1 (which is classified) with the right hash: both tables now hold it
      const hash = (await client.query(`SELECT input_hash FROM postings WHERE id = 1`)).rows[0].input_hash;
      await client.query(`INSERT INTO classification_negatives (posting_id, version, input_hash) VALUES (1, $1, $2)`, [V, hash]);
      expect(await inBothTables(client, V)).toBe(1);
      const result = done(await sweep());
      expect(result.unchanged).toBe(5); // posting 1 was not "covered": it was recomputed ...
      expect(await inBothTables(client, V)).toBe(0); // ... and the stale marker is gone
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toContain(1);
    });

    test('versions are independent: a second label writes its own rows and leaves the first alone', async () => {
      await seed();
      await sweep();
      const first = await snapshotOf(client, V);
      const other = done(await sweepVersion(client, { version: 'rules-b', places, mapper: mapperOf('rules-b') }));
      expect(other.classified + other.pending + other.negative).toBe(6);
      expect(await snapshotOf(client, V)).toEqual(first);
      expect((await client.query(`SELECT count(*)::int AS n FROM classifications`)).rows[0].n).toBe(8);
    });
  });

  describe('resumable: committed batches stay valid and a rerun finishes the rest', () => {
    test('a throw after the second committed batch: four postings are written, the lock is free, a rerun does the remaining two', async () => {
      await seed();
      let committed = 0;
      await expect(
        sweep({
          batchSize: 2,
          onBatch: () => {
            committed += 1;
            if (committed === 2) throw new Error('the process died here');
          },
        }),
      ).rejects.toThrow('the process died here');
      const partial = (await rowsOf(client, 'classifications', V)).length + (await rowsOf(client, 'classification_negatives', V)).length;
      expect(partial).toBe(4 - 0 /* postings 1..4 : 3 classified or pending, 1 negative */);
      // The lock went with the failed run: a new sweep is not busy.
      const rerun = done(await sweep({ batchSize: 2 }));
      expect(rerun).toMatchObject({ completed: true, seen: 6, unchanged: 4, classified: 1, negative: 1, pending: 0 });
      // The end state equals a sweep that never stopped (in a clean schema state).
      const complete = await snapshotOf(client, V);
      await client.query(`TRUNCATE classifications, classification_negatives`);
      await sweep({ batchSize: 6 });
      const strip = (rows: Record<string, unknown>[]) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'id' && key !== 'created_at')));
      const fresh = await snapshotOf(client, V);
      expect(strip(complete.classifications)).toEqual(strip(fresh.classifications));
      expect(strip(complete.negatives)).toEqual(strip(fresh.negatives));
    });

    test('a database error inside the third batch rolls back THAT batch only; the first two stay and a rerun finishes', async () => {
      await seed();
      let writes = 0;
      const flaky = interceptor(client, (text) => {
        if (/INSERT INTO classif/.test(text)) {
          writes += 1;
          // each batch writes at most one classification upsert and one negative upsert; fail the 3rd classification upsert
          if (/INSERT INTO classifications/.test(text) && writes >= 3) throw new Error('disk full');
        }
      });
      // 1+2 | 3+4 | 5+6: the batches write classified rows in the first, second and third; fail at the third write.
      await expect(sweepVersion(flaky, { version: V, places, batchSize: 2 })).rejects.toThrow('disk full');
      const written = (await rowsOf(client, 'classifications', V)).map((row) => row.posting_id);
      expect(written).toEqual([1, 2, 4]); // batches 1 and 2 committed whole (postings 1-4), batch 3 left nothing (5 is absent)
      expect(await inBothTables(client, V)).toBe(0);
      const rerun = done(await sweep({ batchSize: 2 }));
      expect(rerun.completed).toBe(true);
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toEqual([1, 2, 4, 5]);
    });

    test('an aborted signal stops between batches; what committed stays valid and the result says it did not complete', async () => {
      await seed();
      const controller = new AbortController();
      const result = done(await sweep({ batchSize: 2, signal: controller.signal, onBatch: () => controller.abort() }));
      expect(result.completed).toBe(false);
      expect(result.seen).toBe(2);
      const rerun = done(await sweep({ batchSize: 2 }));
      expect(rerun).toMatchObject({ completed: true, unchanged: 2, seen: 6 });
    });

    test('memory is bounded by the batch: no read returns more than batchSize rows, and 1,200 postings take 3 batches of 500, 500 and 200', async () => {
      for (let n = 1; n <= 1200; n += 1) await addSynthetic(client, n, 1, { titleRaw: n % 3 === 0 ? 'Product Designer' : n % 3 === 1 ? 'Account Executive' : 'Designer' });
      let reads = 0;
      let biggest = 0;
      const spy: typeof client = Object.assign(Object.create(client), {
        query: async (text: string, values?: unknown[]) => {
          const result = await client.query(text, values as never);
          if (text === LOCK_ROWS_SQL) {
            reads += 1;
            biggest = Math.max(biggest, result.rows.length);
          }
          return result;
        },
      });
      const result = done(await sweepVersion(spy as never, { version: V, places }));
      expect(result.seen).toBe(1200);
      expect(biggest).toBe(500);
      expect(reads).toBe(3);
    });
  });

  describe('one sweep per version at a time', () => {
    test('a second concurrent sweep of the same version returns busy at once and does not wait; another version is not blocked; the lock frees at the end', async () => {
      await seed();
      const other = await extraClient();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reached!: () => void;
      const atBatch = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const first = sweep({ batchSize: 2, onBatch: async () => { reached(); await gate; } });
      await atBatch; // the first sweep committed batch 1 and holds the lock
      const started = Date.now();
      expect(await sweepVersion(other, { version: V, places })).toEqual({ skipped: 'busy' });
      expect(Date.now() - started).toBeLessThan(2000);
      // a different label is a different lock
      expect(done(await sweepVersion(other, { version: 'rules-b', places, mapper: mapperOf('rules-b') }))).toMatchObject({ completed: true });
      release();
      expect(done(await first)).toMatchObject({ completed: true, seen: 6 });
      // after it ends, the lock is free
      expect(done(await sweepVersion(other, { version: V, places }))).toMatchObject({ completed: true, unchanged: 6 });
    });
  });

  describe('postings that close meanwhile', () => {
    test('a posting closed after the batch picked it and before the batch locked it is skipped, counted as vanished and never written; a closed posting keeps the rows it has', async () => {
      await seed();
      const closer = await extraClient();
      let closedOnce = false;
      const racing = interceptor(client, async (text) => {
        if (!closedOnce && text === LOCK_ROWS_SQL) {
          closedOnce = true;
          await closer.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 2`);
        }
      });
      const result = done(await sweepVersion(racing, { version: V, places }));
      expect(result.vanished).toBe(1);
      expect(result.seen).toBe(6);
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toEqual([1, 4, 5]);
      expect(result.completed).toBe(true); // a closed posting is not "uncovered"
      // closed after it was classified: the rows stay (the purge is AC-P9's)
      await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 1`);
      done(await sweep());
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toEqual([1, 4, 5]);
    });
  });

  describe('the sweep writes only a label it computed (D10c-5)', () => {
    test('the reserved bootstrap label and the empty label are refused and nothing is written', async () => {
      await seed();
      const zero = await sweepVersion(client, { version: '0', places, mapper: mapperOf('0') }).catch((error: unknown) => error);
      expect(zero).toBeInstanceOf(RolloutError);
      expect((zero as RolloutError).code).toBe('bootstrap_label');
      await expect(sweepVersion(client, { version: '', places, mapper: mapperOf('') })).rejects.toMatchObject({ code: 'invalid_argument' });
      // even with the pointer at the bootstrap value, nothing became visible
      expect((await client.query(`SELECT count(*)::int AS n FROM classifications`)).rows[0].n).toBe(0);
      expect((await client.query(`SELECT count(*)::int AS n FROM classification_negatives`)).rows[0].n).toBe(0);
      expect((await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n).toBe(0);
    });

    test('the default mapper (the rules of this tree) under an older label is refused, and so is any label that is not the mapper\'s own', async () => {
      await seed();
      const older = await sweepVersion(client, { version: 'rules-role-0+fields-0', places }).catch((error: unknown) => error);
      expect((older as RolloutError).code).toBe('label_mismatch');
      expect((older as RolloutError).details).toMatchObject({ version: 'rules-role-0+fields-0', mapperVersion: V });
      await expect(sweepVersion(client, { version: V, places, mapper: mapperOf('another') })).rejects.toMatchObject({ code: 'label_mismatch' });
      expect(await rowsOf(client, 'classifications', 'rules-role-0+fields-0')).toEqual([]);
      // the default label with the default mapper is the one that works
      expect(done(await sweepVersion(client, { version: V, places })).completed).toBe(true);
      expect(rulesMapper.version).toBe(V);
    });
  });

  describe('every write is conditional on the state it was computed from (D10c-6, D10c-7)', () => {
    /** Starts `work` on a second connection WITHOUT awaiting it and waits until it is blocked on a lock; returns its promise. */
    async function blockedWriter(work: (writer: pg.Client) => Promise<unknown>, pattern: string): Promise<{ done: Promise<unknown> }> {
      const writer = await extraClient();
      const probe = await extraClient();
      const pending = work(writer).then(
        () => ({ ok: true }),
        (error: unknown) => ({ error }),
      );
      await waitUntilBlocked(probe, pattern);
      return { done: pending }; // wrapped: returning the bare promise would make this function wait for the writer, which waits for us
    }

    test('an edit between the batch read and its write WAITS for the batch (never a stale insert) and the next pass covers it', async () => {
      await seed();
      let edited: Promise<unknown> | null = null;
      let newHash = '';
      const hooked = interceptor(client, async (text) => {
        if (edited === null && text === UPSERT_CLASSIFICATIONS_SQL) {
          // the batch holds its row locks: this edit blocks until the batch commits
          edited = (await blockedWriter(async (writer) => {
            newHash = await editPosting(writer, 1, 'Lead Product Designer');
          }, '%UPDATE postings%')).done;
        }
      });
      const result = done(await sweepVersion(hooked, { version: V, places, batchSize: 3, onBatch: async () => { await edited; } }));
      expect(newHash).not.toBe('');
      // the first batch wrote the OLD hash (computed from what it locked), the edit then committed, the completion loop covered the NEW hash
      expect(result.passes).toBeGreaterThanOrEqual(1);
      expect(result.uncoveredAfter).toBe(0);
      expect(result.completed).toBe(true);
      const row = (await client.query(`SELECT c.input_hash AS row_hash, p.input_hash AS posting_hash FROM classifications c JOIN postings p ON p.id = c.posting_id WHERE c.version = $1 AND c.posting_id = 1`, [V])).rows[0];
      expect(row.row_hash).toBe(newHash);
      expect(row.posting_hash).toBe(newHash);
      // no row of the version anywhere holds a hash its posting does not have
      const stale = await client.query(
        `SELECT count(*)::int AS n FROM (SELECT posting_id, input_hash FROM classifications WHERE version = $1 UNION ALL SELECT posting_id, input_hash FROM classification_negatives WHERE version = $1) r JOIN postings p ON p.id = r.posting_id WHERE p.input_hash <> r.input_hash`,
        [V],
      );
      expect(stale.rows[0].n).toBe(0);
    });

    test('a posting COVERED at read time and edited before the write is covered after the completion loop', async () => {
      await seed();
      done(await sweep()); // everything covered
      let edited: Promise<unknown> | null = null;
      let newHash = '';
      const hooked = interceptor(client, async (text) => {
        if (edited === null && text === 'COMMIT') {
          // the whole batch was "unchanged" (nothing to write): the edit still waits for the batch's row locks
          edited = (await blockedWriter(async (writer) => {
            newHash = await editPosting(writer, 2, 'Principal UX Researcher');
          }, '%UPDATE postings%')).done;
        }
      });
      const result = done(await sweepVersion(hooked, { version: V, places, batchSize: 10, onBatch: async () => { await edited; } }));
      expect(result).toMatchObject({ unchanged: 6 + 0, passes: 1, uncoveredAfter: 0, completed: true });
      expect(result.classified + result.pending + result.negative).toBe(1);
      expect((await client.query(`SELECT input_hash FROM classifications WHERE version = $1 AND posting_id = 2`, [V])).rows[0].input_hash).toBe(newHash);
    });

    test('an inline writer\'s newer row is never overwritten with an older hash', async () => {
      await seed();
      let edited: Promise<unknown> | null = null;
      let newHash = '';
      const hooked = interceptor(client, async (text) => {
        if (edited === null && text === UPSERT_CLASSIFICATIONS_SQL) {
          edited = (await blockedWriter(async (writer) => {
            newHash = await editPosting(writer, 1, 'Staff Product Designer');
          }, '%UPDATE postings%')).done;
        }
      });
      const result = done(
        await sweepVersion(hooked, {
          version: V,
          places,
          batchSize: 3,
          onBatch: async ({ batch }) => {
            if (batch !== 1) return;
            await edited; // the edit committed after the first batch ...
            // ... and an inline writer (D15a, the same label) classified the NEW content at once, with a recognisable row
            await insertRow(client, 'classifications', { posting_id: 1, version: V, input_hash: newHash, status: 'classified', role_family: 'design', role: 'uxui', role_confidence: '0.990' }).catch(async () => {
              await client.query(`UPDATE classifications SET input_hash = $2, role = 'uxui', role_confidence = 0.99 WHERE posting_id = 1 AND version = $1`, [V, newHash]);
            });
          },
        }),
      );
      expect(result.completed).toBe(true);
      const row = (await client.query(`SELECT input_hash, role, role_confidence::float8 AS conf FROM classifications WHERE version = $1 AND posting_id = 1`, [V])).rows[0];
      expect(row).toEqual({ input_hash: newHash, role: 'uxui', conf: 0.99 }); // the inline writer's row survived: the sweep saw it covered and did not recompute
    });

    test('a class change plus a close: the batch is atomic with respect to the close, so the posting keeps exactly the rows of the last committed batch (never "neither")', async () => {
      // RULE: a closed posting keeps the answer of the last batch that committed before the close; the close can never land between the delete of the
      // old class row and the insert of the new one. Here: classified at H1, edited to an out-of-scope title (H2), the sweep moves it to the marker table,
      // and a close that arrives mid-batch waits and lands after the batch.
      await seed();
      done(await sweep());
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toContain(1);
      await edit(1, 'Account Executive');
      let closing: Promise<unknown> | null = null;
      const hooked = interceptor(client, async (text) => {
        if (closing === null && text === UPSERT_NEGATIVES_SQL) {
          // the batch has ALREADY deleted the old classification row and is about to insert the marker: the close must not fit in between
          const writer = await extraClient();
          const probe = await extraClient();
          const pending = writer.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 1`).then(
            () => 'closed',
            (error: unknown) => error,
          );
          closing = pending;
          await Promise.race([pending, waitUntilBlocked(probe, '%UPDATE postings%')]);
        }
      });
      const result = done(await sweepVersion(hooked, { version: V, places }));
      expect(await closing).toBe('closed');
      expect(result.negative).toBe(1);
      expect((await client.query(`SELECT lifecycle FROM postings WHERE id = 1`)).rows[0].lifecycle).toBe('closed');
      // exactly one answer for the closed posting: the marker of the batch (the old classification row is gone with the class change, the new marker is there)
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).not.toContain(1);
      expect((await rowsOf(client, 'classification_negatives', V)).map((row) => row.posting_id)).toContain(1);
      expect(await inBothTables(client, V)).toBe(0);
    });

    test('a deadlock in the TABLE-lock phase is retried: a second connection locking in reverse order makes the batch fail once, then it succeeds', async () => {
      // Row locks can no longer deadlock (they are skipped, see D10c-9); the table locks still can, so that is where the retry is proven for real.
      await seed();
      const rival = await extraClient();
      const probe = await extraClient();
      await rival.query('BEGIN');
      await rival.query(`LOCK TABLE classifications IN SHARE MODE`); // the rival holds the SECOND table of the batch's lock statement
      const running = sweepVersion(client, { version: V, places, batchSize: 6 });
      await waitUntilBlocked(probe, '%LOCK TABLE classification_negatives, classifications IN ROW EXCLUSIVE MODE%'); // the batch holds the first and waits for the second
      // The rival asks a little LATER than the sweep started waiting, so the sweep's deadlock check (one second after it began to wait) is the first to run and
      // the sweep is the victim; the timing only decides WHICH side Postgres aborts, the retry is what is under test.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const reverse = rival.query(`LOCK TABLE classification_negatives IN SHARE MODE`).then(
        () => ({ ok: true }),
        (error: unknown) => ({ error }),
      ); // the rival now wants the first table: a cycle
      const rivalOutcome = await reverse;
      await rival.query('error' in rivalOutcome ? 'ROLLBACK' : 'COMMIT'); // the rival lets go, so the retried batch can run
      const outcome = done(await running);
      expect(outcome.completed).toBe(true);
      expect(outcome.seen).toBe(6);
      expect(rivalOutcome).toEqual({ ok: true });
      expect(outcome.retries).toBe(1); // the batch was rolled back by the deadlock and ran again
      expect(await inBothTables(client, V)).toBe(0);
      expect((await rowsOf(client, 'classifications', V)).length + (await rowsOf(client, 'classification_negatives', V)).length).toBe(6);
    });

    test('after the retries a batch fails loudly with its posting ids (a rival that keeps the deadlock going is simulated by a client whose lock query always deadlocks)', async () => {
      await seed();
      let attempts = 0;
      const failing = interceptor(client, (text) => {
        if (text === LOCK_ROWS_SQL) {
          attempts += 1;
          throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
        }
      });
      const error = await sweepVersion(failing, { version: V, places, batchSize: 4 }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RolloutError);
      expect((error as RolloutError).code).toBe('batch_failed');
      expect((error as RolloutError).details).toMatchObject({ ids: ['1', '2', '3', '4'], sqlState: '40P01', attempts: MAX_BATCH_RETRIES + 1 });
      expect(attempts).toBe(MAX_BATCH_RETRIES + 1);
      expect(await rowsOf(client, 'classifications', V)).toEqual([]);
      // the advisory lock went with the failure
      expect(done(await sweep())).toMatchObject({ completed: true });
    });

    test('the completion loop sweeps a posting that appears BEHIND the cursor, and the result says how many passes it took', async () => {
      for (let n = 10; n <= 15; n += 1) await addSynthetic(client, n, 1, { titleRaw: 'Product Designer' });
      let inserted = false;
      const result = done(
        await sweep({
          batchSize: 2,
          onBatch: async () => {
            if (inserted) return;
            inserted = true;
            await addSynthetic(client, 5, 1, { titleRaw: 'UX Researcher' }); // below the cursor
          },
        }),
      );
      expect(result).toMatchObject({ completed: true, passes: 1, uncoveredAfter: 0, classified: 7 });
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toContain(5);
    });

    test('an uncovered posting is REPORTED, never hidden: a mapper whose rows fail the hash fence leaves it uncovered after the passes and the sweep does not say completed', async () => {
      await seed(3);
      const lying: Mapper = { version: 'lying', map: (posting, index) => rulesMapper.map({ ...posting, inputHash: 'f'.repeat(64) }, index) };
      const result = done(await sweepVersion(client, { version: 'lying', places, mapper: lying }));
      expect(result.completed).toBe(false);
      expect(result.uncoveredAfter).toBeGreaterThan(0);
      expect(result.passes).toBe(3);
      expect(result.vanished).toBeGreaterThan(0);
      expect((await client.query(`SELECT count(*)::int AS n FROM classifications WHERE version = 'lying'`)).rows[0].n).toBe(0); // nothing written from a hash the posting does not have
    });

    test('counts are rows actually written: a replay reports unchanged and writes none; written + unchanged + vanished = seen', async () => {
      await seed();
      const first = done(await sweep());
      const second = done(await sweep());
      for (const result of [first, second]) expect(result.seen).toBe(result.classified + result.pending + result.negative + result.unchanged + result.vanished + result.skippedLocked);
      expect(second).toMatchObject({ classified: 0, pending: 0, negative: 0, unchanged: 6 });
    });
  });

  describe('the sweep never waits for a row lock (D10c-9)', () => {
    test('a row an ingest commit holds is SKIPPED and counted, the others are covered, and the completion loop covers the skipped one once it is free', async () => {
      await seed();
      const writer = await extraClient();
      await writer.query('BEGIN');
      await writer.query(`UPDATE postings SET url = url WHERE id = 2`);
      let released = false;
      const result = done(
        await sweep({
          batchSize: 6,
          onBatch: async () => {
            if (released) return;
            released = true;
            await writer.query('COMMIT'); // the ingest commit ends after the first batch: the completion pass finds the row free
          },
        }),
      );
      expect(result.skippedLocked).toBe(1);
      expect(result.passes).toBe(1);
      expect(result).toMatchObject({ completed: true, uncoveredAfter: 0, vanished: 0 });
      expect(result.seen).toBe(result.classified + result.pending + result.negative + result.unchanged + result.vanished + result.skippedLocked);
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toContain(2);
    });

    test('a row that stays locked for every pass is REPORTED: skippedLocked and uncoveredAfter are not hidden and completed is false; the next run repairs it', async () => {
      await seed();
      const writer = await extraClient();
      await writer.query('BEGIN');
      await writer.query(`UPDATE postings SET url = url WHERE id = 2`);
      const result = done(await sweep({ batchSize: 6 }));
      expect(result).toMatchObject({ completed: false, uncoveredAfter: 1, passes: 3 });
      expect(result.skippedLocked).toBe(4); // the keyset pass and three completion passes
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).not.toContain(2);
      await writer.query('COMMIT');
      expect(done(await sweep())).toMatchObject({ completed: true, uncoveredAfter: 0, unchanged: 5 });
      expect((await rowsOf(client, 'classifications', V)).map((row) => row.posting_id)).toContain(2);
    });

    test('the Checker\'s interleaving, 50 times: the D5b writer updates id 2 (content chunk) then id 1 (presence chunk) while the sweep covers ids 1 to 2: no 40P01 on either side and every posting ends covered', async () => {
      await seed(2);
      const writer = await extraClient();
      const probe = await extraClient();
      const deadlocks: string[] = [];
      for (let round = 0; round < 50; round += 1) {
        await client.query(`TRUNCATE classifications, classification_negatives`);
        await writer.query('BEGIN');
        await writer.query(`UPDATE postings SET url = url WHERE id = 2`); // content chunk: the HIGHER id first
        let presence: Promise<unknown> | null = null;
        /** The presence chunk: the writer asks for the LOWER id. Idempotent: the first caller issues it. */
        const kick = (): Promise<unknown> =>
          (presence ??= writer.query(`UPDATE postings SET url = url WHERE id = 1`).then(
            () => 'ok',
            (error: unknown) => `error:${(error as { code?: string }).code ?? String(error)}`,
          ));
        // With SKIP LOCKED the sweep holds id 1 and has skipped id 2 when this hook runs, so the writer's request for id 1 waits for the batch and no cycle exists.
        // WITHOUT it (the mutation) the sweep would sit in its lock query holding id 1 and waiting for id 2: the timer then makes the writer ask for id 1 and the cycle closes.
        const timer = setTimeout(() => void kick(), 300);
        const hooked = interceptor(client, async (text) => {
          if (text === EXISTING_SQL) {
            const asked = kick();
            await Promise.race([asked, waitUntilBlocked(probe, '%UPDATE postings SET url = url WHERE id = 1%').catch(() => undefined)]);
          }
        });
        let outcome: SweepOutcome | string;
        try {
          outcome = await sweepVersion(hooked, { version: V, places, batchSize: 2 });
        } catch (error) {
          outcome = `error:${(error as { code?: string }).code ?? String(error)}`;
        }
        clearTimeout(timer);
        const writerResult = await kick();
        await writer.query(writerResult === 'ok' ? 'COMMIT' : 'ROLLBACK');
        if (typeof outcome === 'string') deadlocks.push(`round ${round} sweep ${outcome}`);
        if (writerResult !== 'ok') deadlocks.push(`round ${round} writer ${String(writerResult)}`);
        if (typeof outcome !== 'string' && outcome.skipped === undefined && outcome.retries !== 0) deadlocks.push(`round ${round} sweep retried`);
        // every posting ends covered, or the sweep said it was not
        const final = done(await sweep({ batchSize: 2 }));
        expect(final.completed, `round ${round}`).toBe(true);
        expect((await client.query(`SELECT count(*)::int AS n FROM postings p WHERE EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = $1 AND c.input_hash = p.input_hash) OR EXISTS (SELECT 1 FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $1 AND n.input_hash = p.input_hash)`, [V])).rows[0].n).toBe(2);
        if (typeof outcome !== 'string' && outcome.skipped === undefined) expect(outcome.completed || outcome.uncoveredAfter !== 0).toBe(true); // never completed with a missing row
      }
      expect(deadlocks).toEqual([]);
    }, 120_000);
  });

  describe('the classifier and the sweep agree on every kind', () => {
    test('the counts of a sweep over the titles equal the classifier decisions', async () => {
      await seed();
      const result = done(await sweep());
      const kinds = TITLES.map((title) => classifyRole({ titleRaw: title, departmentRaw: null, teamRaw: null }).decision);
      expect(result.classified).toBe(kinds.filter((k) => k === 'in_scope').length);
      expect(result.pending).toBe(kinds.filter((k) => k === 'uncertain').length);
      expect(result.negative).toBe(kinds.filter((k) => k === 'out_of_scope').length);
    });
  });


});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Row D15a, part A: the sweep scoped to ONE board (`scope: { boardId }`). The same locks, fences and batch transaction as the full sweep; only the keyset scan, the
// completion loop and the final `uncoveredAfter` count are restricted to the board. The tests above are the proof of the rest.
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('a sweep scoped to one board (D15a)', () => {
  beforeEach(() => {
    SCOPE = undefined;
  });

  /** Board 1 holds postings 1 to 3 (classified, classified, negative); board 2 holds 11 to 13 (classified, classified, negative). */
  async function twoBoards(): Promise<void> {
    await addBoard(client, 2, 1);
    for (const [n, boardId, title] of [[1, 1, 'Product Designer'], [2, 1, 'UX Researcher'], [3, 1, 'Account Executive'], [11, 2, 'Content Designer'], [12, 2, 'Product Designer'], [13, 2, 'Marketing Manager']] as const) {
      await addSynthetic(client, n, boardId, { titleRaw: title, locationRaw: 'Berlin, Germany' });
    }
  }
  const ids = async (table: 'classifications' | 'classification_negatives') => (await rowsOf(client, table, V)).map((row) => Number(row.posting_id));

  test('only the postings of the board are read, written and counted; the other board has no row and its uncovered postings are not in uncoveredAfter', async () => {
    await twoBoards();
    const result = done(await sweep({ scope: { boardId: 1 } }));
    expect(result).toMatchObject({ completed: true, seen: 3, classified: 2, negative: 1, unchanged: 0, vanished: 0, skippedLocked: 0, uncoveredAfter: 0, passes: 0 });
    expect(await ids('classifications')).toEqual([1, 2]);
    expect(await ids('classification_negatives')).toEqual([3]);
    // the full count of the table still says 3 postings are uncovered: the scope is what made uncoveredAfter 0
    const full = done(await sweep());
    expect(full).toMatchObject({ completed: true, seen: 6, unchanged: 3, classified: 2, negative: 1 });
  });

  test('the scope may be a number or decimal text, and the other board can be swept next with its own counts', async () => {
    await twoBoards();
    expect(done(await sweep({ scope: { boardId: '2' } }))).toMatchObject({ completed: true, seen: 3, classified: 2, negative: 1 });
    expect(await ids('classifications')).toEqual([11, 12]);
    expect(done(await sweep({ scope: { boardId: 1 } }))).toMatchObject({ completed: true, seen: 3 });
    expect(await ids('classifications')).toEqual([1, 2, 11, 12]);
  });

  test('a board with no postings, and a board that does not exist, are complete sweeps of nothing', async () => {
    await twoBoards();
    await addBoard(client, 3, 1);
    expect(done(await sweep({ scope: { boardId: 3 } }))).toEqual(expect.objectContaining({ completed: true, seen: 0, uncoveredAfter: 0 }));
    expect(done(await sweep({ scope: { boardId: 999 } }))).toEqual(expect.objectContaining({ completed: true, seen: 0, uncoveredAfter: 0 }));
    expect(await rowsOf(client, 'classifications', V)).toEqual([]);
  });

  test('a replay of the scoped sweep writes nothing: the rows are byte-identical and every posting is unchanged (AC-P4)', async () => {
    await twoBoards();
    await sweep({ scope: { boardId: 1 } });
    const before = await snapshotOf(client, V);
    const xmins = (await client.query(`SELECT posting_id, xmin::text FROM classifications WHERE version = $1 ORDER BY posting_id`, [V])).rows;
    const replay = done(await sweep({ scope: { boardId: 1 } }));
    expect(replay).toMatchObject({ completed: true, seen: 3, unchanged: 3, classified: 0, pending: 0, negative: 0, vanished: 0 });
    expect(await snapshotOf(client, V)).toEqual(before);
    expect((await client.query(`SELECT posting_id, xmin::text FROM classifications WHERE version = $1 ORDER BY posting_id`, [V])).rows).toEqual(xmins);
  });

  test('closed postings of the board are skipped, and an edit of a posting of the board is written again while the other board stays untouched', async () => {
    await twoBoards();
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 1`);
    expect(done(await sweep({ scope: { boardId: 1 } }))).toMatchObject({ seen: 2 });
    await edit(2, 'Account Executive');
    const after = done(await sweep({ scope: { boardId: 1 } }));
    expect(after).toMatchObject({ completed: true, negative: 1, unchanged: 1 });
    expect(await ids('classifications')).toEqual([]);
    expect(await ids('classification_negatives')).toEqual([2, 3]);
  });

  test('a posting that appears on the board during the sweep is covered, and one that appears on another board is never in this sweep', async () => {
    await twoBoards();
    let inserted = false;
    const result = done(
      await sweep({
        scope: { boardId: 1 },
        batchSize: 2,
        onBatch: async () => {
          if (inserted) return;
          inserted = true;
          await addSynthetic(client, 4, 1, { titleRaw: 'UX Researcher' }); // ahead of the cursor, on the board
          await addSynthetic(client, 5, 2, { titleRaw: 'UX Researcher' }); // another board: never in this sweep
        },
      }),
    );
    expect(result).toMatchObject({ completed: true, uncoveredAfter: 0 });
    expect(await ids('classifications')).toContain(4);
    expect(await ids('classifications')).not.toContain(5);
  });

  test('a posting behind the cursor on the board is found by a completion pass, and the result says so', async () => {
    await addBoard(client, 2, 1);
    for (const n of [10, 11, 12, 13]) await addSynthetic(client, n, 1, { titleRaw: 'Product Designer' });
    let inserted = false;
    const result = done(
      await sweep({
        scope: { boardId: 1 },
        batchSize: 2,
        onBatch: async () => {
          if (inserted) return;
          inserted = true;
          await addSynthetic(client, 5, 1, { titleRaw: 'UX Researcher' }); // below the cursor, same board
          await addSynthetic(client, 6, 2, { titleRaw: 'UX Researcher' }); // below the cursor, another board
        },
      }),
    );
    expect(result).toMatchObject({ completed: true, passes: 1, uncoveredAfter: 0, classified: 5 });
    expect(await ids('classifications')).toEqual([5, 10, 11, 12, 13]);
  });

  test('a row of the board that an ingest commit holds is skipped and reported; a row of ANOTHER board that is locked is never looked at', async () => {
    await twoBoards();
    const writer = await extraClient();
    await writer.query('BEGIN');
    await writer.query(`UPDATE postings SET url = url WHERE id IN (2, 12)`);
    try {
      const result = done(await sweep({ scope: { boardId: 1 }, batchSize: 5 }));
      expect(result).toMatchObject({ completed: false, uncoveredAfter: 1, skippedLocked: 4, passes: 3 }); // the keyset pass and three completion passes each skipped posting 2
      expect(await ids('classifications')).toEqual([1]);
    } finally {
      await writer.query('COMMIT');
    }
    expect(done(await sweep({ scope: { boardId: 1 } }))).toMatchObject({ completed: true, uncoveredAfter: 0, unchanged: 2, classified: 1 });
  });

  test('the lock is per board and version: two boards sweep at once, the same board is busy, and neither excludes the full sweep of the version', async () => {
    await twoBoards();
    const other = await extraClient();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached!: () => void;
    const atBatch = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const first = sweep({ scope: { boardId: 1 }, batchSize: 2, onBatch: async () => { reached(); await gate; } });
    await atBatch; // board 1 holds its lock
    expect(await sweepVersion(other, { version: V, places, scope: { boardId: 1 } })).toEqual({ skipped: 'busy' });
    expect(done(await sweepVersion(other, { version: V, places, scope: { boardId: 2 } }))).toMatchObject({ completed: true, seen: 3 });
    // the full sweep has its own key: not busy, and it covers board 1's remaining postings too
    expect(done(await sweepVersion(other, { version: V, places }))).toMatchObject({ completed: true });
    release();
    expect(done(await first)).toMatchObject({ completed: true });
    // all locks are free again
    expect(done(await sweepVersion(other, { version: V, places, scope: { boardId: 1 } }))).toMatchObject({ completed: true, unchanged: 3 });
    // pg_locks is cluster-wide and every test file's scratch database lives on the same server (files run in parallel): count only THIS database's locks on the keys this test used
    expect(
      (
        await client.query(
          `SELECT count(*)::int AS n FROM pg_locks
            WHERE locktype = 'advisory' AND granted AND pid <> pg_backend_pid() AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND ((classid::bigint << 32) | objid::bigint) IN (
                hashtextextended('ancora.sweep:' || $1::text, 0),
                hashtextextended('ancora.sweep.board:1:' || $1::text, 0),
                hashtextextended('ancora.sweep.board:2:' || $1::text, 0))`,
          [V],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  test('the label rules are the full sweep\'s: a scoped sweep still refuses the bootstrap label and a label that is not its mapper\'s, and writes nothing', async () => {
    await twoBoards();
    await expect(sweepVersion(client, { version: '0', places, scope: { boardId: 1 } })).rejects.toMatchObject({ code: 'bootstrap_label' });
    await expect(sweepVersion(client, { version: 'older', places, scope: { boardId: 1 } })).rejects.toMatchObject({ code: 'label_mismatch' });
    expect(await rowsOf(client, 'classifications', V)).toEqual([]);
    expect(await rowsOf(client, 'classification_negatives', V)).toEqual([]);
  });

  test.each([[0], [-1], [1.5], [Number.NaN], [Number.MAX_SAFE_INTEGER + 2], [''], ['0'], ['01'], ['1e3'], ['abc'], ['1 OR 1=1'], ['9'.repeat(20)]])('a scope of %s is refused before anything is written or locked', async (boardId) => {
    await twoBoards();
    const spy = interceptor(client, () => undefined);
    await expect(sweepVersion(spy, { version: V, places, scope: { boardId: boardId as never } })).rejects.toMatchObject({ code: 'invalid_argument' });
    expect(spy.log).toEqual([]);
    expect(await rowsOf(client, 'classifications', V)).toEqual([]);
  });

  test('a posting id and a board id beyond 2^53 survive as text', async () => {
    await client.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier) VALUES (9007199254740993, 1, 'greenhouse', 'big', 'boards-api.greenhouse.io', 'active')`);
    await addSynthetic(client, 1, 1, { titleRaw: 'Product Designer' });
    await client.query(`UPDATE postings SET board_id = 9007199254740993 WHERE id = 1`);
    const result = done(await sweep({ scope: { boardId: '9007199254740993' } }));
    expect(result).toMatchObject({ completed: true, seen: 1, classified: 1 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Row D15a fix round (D15a-8): a caller's budget bounds the sweep BETWEEN batches (`stopWhen`); the sweep reads no clock.
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('stopWhen: a budget between batches (D15a-8)', () => {
  beforeEach(() => {
    SCOPE = undefined;
  });

  test.each([[undefined], [{ boardId: 1 }]] as const)('scope %j: it stops after the batch in flight, says so, and what committed stays valid; a rerun finishes', async (scope) => {
    await seed();
    let batches = 0;
    const result = done(await sweepVersionOf(client, { version: V, places, batchSize: 2, ...(scope === undefined ? {} : { scope }), stopWhen: () => batches >= 2, onBatch: () => void (batches += 1) }));
    expect(result).toMatchObject({ completed: false, deadlineReached: true, uncoveredAfter: null, seen: 4 });
    expect((await rowsOf(client, 'classifications', V)).length + (await rowsOf(client, 'classification_negatives', V)).length).toBe(4);
    const rest = done(await sweepVersionOf(client, { version: V, places, batchSize: 2, ...(scope === undefined ? {} : { scope }) }));
    expect(rest).toMatchObject({ completed: true, deadlineReached: false, uncoveredAfter: 0, unchanged: 4 });
  });

  test('a budget that is already spent starts nothing: no batch, no row, no lock left behind', async () => {
    await seed();
    const spy = interceptor(client, () => undefined);
    const result = done(await sweepVersionOf(spy, { version: V, places, stopWhen: () => true }));
    expect(result).toMatchObject({ completed: false, deadlineReached: true, seen: 0 });
    expect(await rowsOf(client, 'classifications', V)).toEqual([]);
    expect(spy.log.some((entry) => entry.startsWith('BEGIN'))).toBe(false);
    expect(done(await sweepVersionOf(client, { version: V, places })).completed).toBe(true); // the session lock was released
  });

  test('a stopWhen that never fires changes nothing (deadlineReached false on every result)', async () => {
    await seed();
    expect(done(await sweepVersionOf(client, { version: V, places, stopWhen: () => false }))).toMatchObject({ completed: true, deadlineReached: false, seen: 6 });
  });
});
