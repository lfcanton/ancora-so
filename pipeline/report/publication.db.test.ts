// Row D14b-4, AC-PUB-22 on a REAL local PostgreSQL (`npm run test:db`): the publication lines read from the ledger tables and `counters`, in a read-only transaction, only when asked.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { buildReport } from './build.ts';
import { loadReportInput } from './load.ts';
import { MONTHLY_CHECKLIST, NO_BLOBGET, NO_BLOBS, NO_BLOB_CALLS, NO_GENERATIONS } from './constants.ts';
import { renderMarkdown } from './render.ts';
import { addCounter, DAY, HOUR, iso } from './testing/db.ts';
import { computeWindow } from './window.ts';

let db: TestDatabase;
let session: pg.Client;
const now = new Date('2026-12-28T06:00:00.000Z');
const WINDOW = computeWindow(now);

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(async () => {
  await session.query(`TRUNCATE blob_ops, snapshot_blob_refs, snapshot_blobs, snapshot_details, snapshot_sidecars, snapshot_generations, counters RESTART IDENTITY CASCADE`);
});

const hex = (n: number): string => n.toString(16).padStart(64, '0');
async function blobRow(n: number, state: 'uploaded' | 'deleted' | 'orphan', bytes: number, uploadedAgeMs: number | null): Promise<void> {
  const at = uploadedAgeMs === null ? null : iso(now, uploadedAgeMs);
  await session.query(
    `INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, detail_count, staged_at, uploaded_at, deleted_at) VALUES ($1, 'pack', $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9::timestamptz)`,
    [`s/v1/pack/${hex(n)}.json.gz`, hex(n), bytes, state, state === 'orphan' ? null : 1, state === 'orphan' || state === 'deleted' ? null : 5, iso(now, 40 * DAY), state === 'uploaded' ? at : null, state === 'deleted' ? iso(now, DAY) : null],
  );
}
async function op(op: 'put' | 'list' | 'del' | 'get', n: number, ageMs: number, outcome = 'ok'): Promise<void> {
  await session.query(`INSERT INTO blob_ops ("at", op, n, outcome) VALUES ($1::timestamptz, $2, $3, $4)`, [iso(now, ageMs), op, n, outcome]);
}
async function generation(g: number, state: 'fenced' | 'served' | 'abandoned', cutAgeMs: number, fencedAgeMs: number | null): Promise<void> {
  const hash = hex(1000 + g);
  await session.query(
    `INSERT INTO snapshot_generations (g, cut_at, core_path, core_sha256, core_bytes_gz, core_bytes_raw, pointer, state, fenced_at, served_at) VALUES ($1, $2::timestamptz, $3, $4, 10, 20, '{}', $5, $6::timestamptz, $7::timestamptz)`,
    [g, iso(now, cutAgeMs), `s/v1/core/${hash}.json.gz`, hash, state, fencedAgeMs === null ? null : iso(now, fencedAgeMs), state === 'served' ? iso(now, fencedAgeMs ?? 0) : null],
  );
}

describe('the publication section, read from the tables', () => {
  test('it is not loaded unless asked for: the input has no publication key and the report no section', async () => {
    const input = await loadReportInput(session, { now });
    expect('publication' in input).toBe(false);
    expect('publication' in buildReport(input)).toBe(false);
  });

  test('empty tables (the migration applied, nothing published): every line reads unavailable, never 0', async () => {
    const input = await loadReportInput(session, { now, publication: true });
    expect(input.publication?.ok).toBe(true);
    const report = buildReport(input);
    expect(report.publication?.status).toBe('ok');
    if (report.publication?.status !== 'ok') return;
    const section = report.publication.data;
    expect(section.window).toEqual({ state: 'unavailable', reason: NO_BLOB_CALLS });
    expect(section.projection).toEqual({ state: 'unavailable', reason: NO_BLOB_CALLS });
    expect(section.uploaded).toEqual({ state: 'unavailable', reason: NO_BLOBS });
    expect(section.storage).toEqual({ state: 'unavailable', reason: NO_BLOBS });
    expect(section.readerFetches).toEqual({ state: 'unavailable', reason: NO_BLOBGET });
    expect(section.served).toEqual({ state: 'unavailable', reason: NO_GENERATIONS });
    expect(renderMarkdown(report)).toContain(MONTHLY_CHECKLIST);
  });

  test('seeded tables: the window, the projection by op, uploaded bytes, the storage estimate, the reader fetches and the publishes of the week', async () => {
    // blob_ops: the window is 31 days ending at `now`; the week is the last 7 days
    await op('put', 5, 40 * DAY); // before the window: not in it
    await op('put', 100, 10 * DAY); // in the window, not in the week
    await op('put', 14, 2 * DAY); // in the week
    await op('list', 1, 3 * DAY, 'ok');
    await op('put', 1, 2 * DAY, 'failed'); // a failed call counts and is counted as failed
    await op('del', 60, DAY); // free: shown, never added
    await op('get', 9, DAY); // a simple operation: not part of these lines
    // blobs: 3 live (uploaded 2 d, 3 d and 20 d ago), a deleted one and an orphan
    await blobRow(1, 'uploaded', 1_000, 2 * DAY);
    await blobRow(2, 'uploaded', 2_000, 3 * DAY);
    await blobRow(3, 'uploaded', 4_000, 20 * DAY);
    await blobRow(4, 'deleted', 8_000, 30 * DAY);
    await blobRow(5, 'orphan', 16_000, null);
    // generations: 1 served inside the week, 1 fenced and never served inside it, 1 served outside, 1 abandoned (cut inside the week)
    await generation(1, 'served', 20 * DAY, 20 * DAY);
    await generation(2, 'fenced', 3 * DAY, 3 * DAY); // fenced inside the week and NEVER served: not a publish that readers saw (D14b-4-2)
    await generation(3, 'served', 1 * DAY, 1 * DAY);
    await generation(4, 'abandoned', 2 * DAY, null);
    // counters: blobget on two of the seven complete UTC days (the days before 2026-12-28)
    await addCounter(session, '2026-12-22', 'blobget', 'total', 30);
    await addCounter(session, '2026-12-25', 'blobget', 'total', 50);
    await addCounter(session, '2026-12-28', 'blobget', 'total', 999); // today: not a complete day
    await addCounter(session, '2026-12-25', 'view', 'europe', 7); // another kind
    const input = await loadReportInput(session, { now, publication: true });
    expect(input.publication).toEqual({
      ok: true,
      data: {
        firstCallAt: iso(now, 40 * DAY),
        windowByOp: { put: 115, list: 1, del: 60 },
        weekByOp: { put: 15, list: 1, del: 60 },
        failedCalls: 1,
        blobRows: 5,
        live: { blobs: 4, bytes: 23_000 }, // everything that is not deleted: 1 000 + 2 000 + 4 000 + the orphan 16 000
        uploadedInWeek: { blobs: 2, bytes: 3_000 },
        blobgetDays: [{ day: '2026-12-22', n: 30 }, { day: '2026-12-25', n: 50 }],
        generationRows: 4,
        servedInWeek: 1,
        abandonedInWeek: 1,
      },
    });
    const report = buildReport(input);
    if (report.publication?.status !== 'ok') throw new Error('no publication section');
    const section = report.publication.data;
    expect(section.window).toMatchObject({ state: 'ok', value: { advanced: 116, deletes: 60, failedCalls: 1 } });
    expect(section.projection).toMatchObject({ state: 'ok', value: { basedOnDays: 7, byOp: { put: Math.round(15 * (31 / 7)), list: Math.round(31 / 7) } } });
    expect(section.readerFetches).toEqual({ state: 'ok', value: { perDayAverage: 40, maxDay: 50, days: 2, allowancePerDay: 322 } });
    expect(section.served).toEqual({ state: 'ok', value: 1 });
    expect(section.abandoned).toEqual({ state: 'ok', value: 1 });
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('## Blob publication (D14b)');
    expect(markdown).toContain('116 of 2,000 (puts 115, lists 1); deletes 60 are not advanced operations; 1 failed calls counted');
  });

  test('the window boundaries: a call exactly 31 days old is outside (strictly after), one just inside is in', async () => {
    await op('put', 7, 31 * DAY);
    await op('put', 3, 31 * DAY - 1);
    const input = await loadReportInput(session, { now, publication: true });
    expect(input.publication).toMatchObject({ ok: true, data: { windowByOp: { put: 3 } } });
  });

  test('read-only: the loader writes nothing (the ledger tables are untouched, xmin included) and the section costs a constant number of statements', async () => {
    await op('put', 1, DAY);
    await blobRow(1, 'uploaded', 1, DAY);
    const digest = async (): Promise<string> =>
      JSON.stringify((await session.query(`SELECT (SELECT array_agg(xmin::text ORDER BY id) FROM blob_ops) AS ops, (SELECT array_agg(xmin::text ORDER BY path) FROM snapshot_blobs) AS blobs`)).rows);
    const before = await digest();
    const statements: string[] = [];
    const recording = { query: async (text: string, values?: unknown[]) => (statements.push(text), session.query(text, values)) };
    await loadReportInput(recording, { now, publication: true });
    expect(await digest()).toBe(before);
    const plain: string[] = [];
    await loadReportInput({ query: async (text: string, values?: unknown[]) => (plain.push(text), session.query(text, values)) }, { now });
    // 4 queries, a SAVEPOINT and a RELEASE
    expect(statements.length - plain.length).toBe(6);
    expect(WINDOW.now).toBe(now.toISOString());
    expect(HOUR).toBe(3_600_000);
  });

  test('a section whose table is missing fails alone with its code and the others still load', async () => {
    await session.query(`ALTER TABLE snapshot_generations RENAME TO snapshot_generations_gone`);
    try {
      const input = await loadReportInput(session, { now, publication: true });
      expect(input.publication).toEqual({ ok: false, code: '42P01' });
      expect(input.engagement.ok).toBe(true);
    } finally {
      await session.query(`ALTER TABLE snapshot_generations_gone RENAME TO snapshot_generations`);
    }
  });
});
