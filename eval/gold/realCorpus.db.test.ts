// Row D11a: the sampler on the RECORDED feeds (about 950 real postings of the five ATS) through a real local PostgreSQL, exactly as `realData.db.test.ts` loads them (the adapters' own mapping, the
// core's `normalizePosting`, a board per ATS), and then through the CLI's own reader (`loadRows`). The stats are printed: they are what the row report quotes. The recorded corpus is contaminated by
// definition, so every candidate here is dev, and a candidate set of 300 cannot be filled from it alone.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { addBoard, addCompany, insertPosting, resetRolloutDb } from '../../pipeline/rollout/testing/db.ts';
import { realNormalizedPostings } from '../../pipeline/rollout/testing/realPostings.ts';
import { goldCandidates, loadRows } from '../../scripts/gold-candidates.ts';
import { GOLD_DIR } from '../../scripts/gold-check.ts';
import { parseContaminated } from './contaminated.ts';
import { parseRecords } from './jsonl.ts';
import { checkGold } from './check.ts';
import { sampleCandidates, statsText } from './sample.ts';
import { EMPTY_LOCK } from './testing/fixtures.ts';

const LIST = parseContaminated(readFileSync(new URL('./contaminated.json', import.meta.url), 'utf8'));
if (!LIST.ok) throw new Error('contaminated.json is invalid');

const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;
const posts = realNormalizedPostings();
let db: TestDatabase;
let client: pg.Client;
let out = '';

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
  await resetRolloutDb(client);
  for (const [index, ats] of ATS.entries()) {
    await addCompany(client, index + 1);
    await addBoard(client, index + 1, index + 1, { ats, slug: `${ats}-board`, host: `${ats}.example.com` });
  }
  // The posting's own id in its ATS, as the commit would have stored it (insertPosting's default suffixes a row number to keep test ids apart).
  for (const [index, post] of posts.entries()) await insertPosting(client, index + 1, ATS.indexOf(post.ats as (typeof ATS)[number]) + 1, post.normalized, { external_id: post.normalized.externalId });
  out = mkdtempSync(path.join(tmpdir(), 'gold-real-'));
  copyFileSync(path.join(GOLD_DIR, 'contaminated.json'), path.join(out, 'contaminated.json'));
});
afterAll(async () => {
  await db?.drop();
  if (out) rmSync(out, { recursive: true, force: true });
});

describe('the sampler on the recorded feeds', () => {
  test('loadRows reads every open posting with its ATS, board and own id', async () => {
    const rows = await loadRows(db.url, 'recorded-corpus');
    expect(rows.length).toBe(posts.length);
    expect(new Set(rows.map((row) => row.ats))).toEqual(new Set(ATS));
    expect(rows.every((row) => row.board === `${row.ats}-board` && row.contaminated && row.source === 'recorded-corpus')).toBe(true);
    expect(new Set(rows.map((row) => `${row.ats}/${row.externalId}`)).size).toBe(rows.length); // the refs are unique
    expect(rows.some((row) => row.locationsRaw.length > 0)).toBe(true);
  });

  test('a candidate set of 300 from the recorded corpus: deterministic, all dev, contaminated and synthetic where the fixture made them; one candidate per posting; stats printed', async () => {
    const rows = await loadRows(db.url, 'recorded-corpus');
    const options = { seed: 1, size: 300, existingRefs: [], contaminatedKeys: LIST.ok ? LIST.entries : new Set<string>(), minPerLanguage: 5 } as const;
    const one = sampleCandidates(rows, options);
    expect(statsText(sampleCandidates(rows, options).stats)).toBe(statsText(one.stats));
    expect(one.records.every((record) => record.split === 'dev' && record.contaminated && record.source === 'recorded-corpus')).toBe(true);
    expect(one.stats.contaminatedByList).toBe(0); // the CLI flag already said so
    expect(one.stats.skipped.contaminatedTestSplit).toBeGreaterThan(rows.length / 5); // about a third of the corpus pins to test
    expect(one.stats.skipped.duplicatePosting).toBeGreaterThan(0); // the corpus repeats titles: one candidate per posting key
    expect(one.stats.selected.total).toBeLessThanOrEqual(200);
    expect(one.stats.selected.total + one.stats.shortfall).toBe(300);
    // One candidate per posting, whatever the slug: no id key and no title key repeats in the output.
    const idKeys = one.records.map((record) => `${record.ref.ats}|${record.ref.externalId}`);
    const titleKeys = one.records.map((record) => `${record.ref.ats}|${record.title.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()}`);
    expect(new Set(idKeys).size).toBe(idKeys.length);
    expect(new Set(titleKeys).size).toBe(titleKeys.length);
    for (const record of one.records) expect(record.refKind).toBe(record.ref.externalId.startsWith('title-') || record.ref.board.endsWith('-board') ? 'synthetic' : 'real');
    // Everything the rules read as in scope or uncertain is in, as far as the dev places allow.
    const positives = (one.stats.eligible.byDecision.in_scope ?? 0) + (one.stats.eligible.byDecision.uncertain ?? 0);
    expect((one.stats.selected.byDecision.in_scope ?? 0) + (one.stats.selected.byDecision.uncertain ?? 0)).toBe(Math.min(positives, 200));
    console.info(`D11a candidate stats on the recorded feeds (seed 1, size 300, ${rows.length} rows):\n${JSON.stringify(JSON.parse(statsText(one.stats)), null, 2)}`);
  });

  test('the same postings fetched LATER under their real board slug and flagged fresh are still contaminated: never test, and the title-only fixture ids are never offered as fresh', async () => {
    const rows = (await loadRows(db.url, 'fresh')).map((row) => ({ ...row, board: `real-${row.ats}-company` }));
    expect(rows.every((row) => !row.contaminated)).toBe(true);
    const { records, stats } = sampleCandidates(rows, { seed: 1, size: 300, existingRefs: [], contaminatedKeys: LIST.ok ? LIST.entries : new Set<string>(), minPerLanguage: 5 });
    const real = rows.filter((row) => !/^title-\d+$/.test(row.externalId));
    expect(stats.skipped.syntheticFresh).toBe(rows.length - real.length);
    expect(stats.contaminatedByList).toBe(real.length); // every full recorded posting is on the list by id and by title
    expect(records.length).toBeGreaterThan(0);
    expect(records.every((record) => record.contaminated && record.split === 'dev' && record.refKind === 'real' && record.source === 'fresh')).toBe(true);
    expect(stats.selected.bySplit.test ?? 0).toBe(0);
    console.info(`Later fetch under real slugs, flagged fresh: ${JSON.stringify({ rows: rows.length, flagged: stats.contaminatedByList, syntheticFresh: stats.skipped.syntheticFresh, contaminatedTestSplit: stats.skipped.contaminatedTestSplit, selected: stats.selected.total })}`);
  });

  test('the CLI end to end: stats on stdout and no file without --out; with --out a file that is valid records and passes gold:check as a dev set', async () => {
    const stdout: string[] = [];
    const env = { DATABASE_URL: db.url };
    const quiet = { write: () => true };
    const none = await goldCandidates(['--source', 'recorded-corpus', '--gold-dir', out], env, { stdout: { write: (text) => stdout.push(text) }, stderr: quiet });
    expect(none.code).toBe(0);
    expect(readdirSync(out)).toEqual(['contaminated.json']);
    const total = JSON.parse(stdout.join('')).selected.total as number;
    expect(total).toBeGreaterThan(0);

    const file = path.join(out, 'candidates.jsonl');
    const written = await goldCandidates(['--source', 'recorded-corpus', '--out', file, '--gold-dir', out], env, { stdout: quiet, stderr: quiet });
    expect(written.code).toBe(0);
    expect(readdirSync(out).sort()).toEqual(['candidates.jsonl', 'contaminated.json']);
    const text = readFileSync(file, 'utf8');
    const parsed = parseRecords(text, 'candidates.jsonl');
    expect(parsed.problems).toEqual([]);
    expect(parsed.items).toHaveLength(total);
    expect(checkGold({ dev: text, test: '', lock: EMPTY_LOCK, contaminated: readFileSync(path.join(out, 'contaminated.json'), 'utf8') })).toMatchObject({ problems: [], dev: total, test: 0 });
  });
});
