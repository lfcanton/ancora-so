// Row D27a, fix round (Checker D27a-1, D27a-2, D27a-4): the snapshot builder applies the per-source off switch to EVERY file it generates, on a real local PostgreSQL (npm run test:db). A source that is switched
// off leaves no title and no company in `tombstones.json`, no board in `companies.json` and no line in `health.json`; a board that commits after the flip and closes a posting adds no tombstone; switching on
// restores them (inside the 7-day window). The shape of every generated file is the strict schema of `lib/data`, unchanged.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createMemoryStore, type SnapshotStore } from './store.ts';
import { AS_OF, HOUR, LABEL, agoOf, createSnapshotRig, type SnapshotRig } from './testing/rig.ts';
import { generationBytes, loadSource } from './testing/source.ts';

let rig: SnapshotRig;
beforeAll(async () => {
  rig = await createSnapshotRig();
});
afterAll(async () => {
  await rig?.close();
});

const MIN = 60_000;

/**
 * Company 1 is on TWO sources (greenhouse board 10, lever board 11); company 2 only on greenhouse (board 20). Every title says whose it is. Visible: 1 (GH), 2 (lever), 4 (GH), 6 (GH, company 2).
 * Closed inside the window: 3 (GH), 5 (lever): two tombstones (group b, classified under the label).
 */
async function seed(): Promise<void> {
  await rig.addCompany(1, { industry: 'Software & SaaS', country: 'DE' });
  await rig.addCompany(2, { industry: 'Fintech', country: 'US' });
  await rig.addBoard(10, 1, { hoursAgo: 1 });
  await rig.addBoard(11, 1, { ats: 'lever', host: 'api.lever.co', hoursAgo: 2 });
  await rig.addBoard(20, 2, { hoursAgo: 1 });
  await rig.setActive(LABEL);
  await rig.addPosting({ id: 1, boardId: 10, title: 'GH Open Designer' });
  await rig.addPosting({ id: 2, boardId: 11, title: 'Lever Open Designer' });
  await rig.addPosting({ id: 3, boardId: 10, title: 'GH Closed Designer', lifecycle: 'closed', closedAt: agoOf(2 * HOUR) });
  await rig.addPosting({ id: 4, boardId: 10, title: 'GH Soon Closed Designer' });
  await rig.addPosting({ id: 5, boardId: 11, title: 'Lever Closed Designer', lifecycle: 'closed', closedAt: agoOf(2 * HOUR) });
  await rig.addPosting({ id: 6, boardId: 20, title: 'GH Other Company Designer' });
}

beforeEach(async () => {
  await rig.reset();
  await seed();
});

const switchOff = (ats: string) => rig.session.query(`UPDATE ats_terms SET enabled = false, disabled_at = $2::timestamptz, disabled_reason = 'an employer asked' WHERE ats = $1`, [ats, AS_OF]);
const switchOn = (ats: string) => rig.session.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = $1`, [ats]);
const ids = (entries: readonly { id: string }[]): string[] => entries.map((entry) => entry.id).sort();

/** Every byte of every file of a generation as one string (the details too), for "nothing of the source is in it". */
async function everything(store: SnapshotStore, g: number): Promise<string> {
  return Object.values(await generationBytes(store, g)).join('\n');
}

describe('a switched-off source leaves every file of the generation (D27a-1, D27a-2, D27a-4)', () => {
  test('tombstones: the closed postings of the source are gone from tombstones.json with their title and company, in both groups (a: carried from the previous generation, b: closed and eligible); the other source keeps its own', async () => {
    const store = createMemoryStore();
    await rig.build({}, store); // g1: 1, 2, 4, 6 published; tombstones 3 (GH), 5 (lever)
    expect(ids((await loadSource(store, 1)).tombstones.entries)).toEqual(['3', '5']);
    await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 4`, [agoOf(10 * MIN)]); // a posting the previous generation PUBLISHED closes: group (a)
    const before = await rig.build({}, store);
    const open = await loadSource(store, before.g);
    expect(ids(open.tombstones.entries)).toEqual(['3', '4', '5']);
    expect(JSON.stringify(open.tombstones)).toContain('GH Soon Closed Designer');

    await switchOff('greenhouse');
    const report = await rig.build({}, store);
    const off = await loadSource(store, report.g);
    expect(ids(off.tombstones.entries)).toEqual(['5']);
    expect(report.tombstones).toBe(1);
    const text = await everything(store, report.g);
    for (const gone of ['GH Open Designer', 'GH Closed Designer', 'GH Soon Closed Designer', 'GH Other Company Designer', 'Company 2', 'greenhouse']) expect(text, gone).not.toContain(gone);
    expect(text).toContain('Lever Closed Designer'); // the enabled source is untouched
    expect(text).toContain('Lever Open Designer');
  });

  test('a board that commits AFTER the flip and closes a posting adds no tombstone (the commit is fine; the builder does not publish it); switching on restores every tombstone inside the window', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    await switchOff('greenhouse');
    await rig.build({}, store);
    // the board of the disabled source was mid-run: its commit closes posting 1 after the flip (this is what the commit writes)
    await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 1`, [agoOf(5 * MIN)]);
    const after = await rig.build({}, store);
    expect(ids((await loadSource(store, after.g)).tombstones.entries)).toEqual(['5']);
    expect(await everything(store, after.g)).not.toContain('GH Open Designer');

    await switchOn('greenhouse');
    const back = await rig.build({}, store);
    const restored = await loadSource(store, back.g);
    expect(ids(restored.tombstones.entries)).toEqual(['1', '3', '5']); // 1 closed while off, 3 closed before: back inside the 7-day window
    expect(ids(restored.results.rows)).toEqual(['2', '4', '6']);
  });

  test('companies.json: a company on two sources (one off) lists only the enabled board and its attribution (tier, cadence) is that board\'s; a company whose only board is off lists none; the check time of the receipts comes from the enabled board only', async () => {
    const store = createMemoryStore();
    const first = await rig.build({}, store);
    const both = (await loadSource(store, first.g)).companies.companies.find((company) => company.id === '1');
    expect(both?.boards.map((board) => [board.id, board.ats])).toEqual([['10', 'greenhouse'], ['11', 'lever']]);

    await switchOff('greenhouse');
    const report = await rig.build({}, store);
    const source = await loadSource(store, report.g);
    const one = source.companies.companies.find((company) => company.id === '1');
    expect(one?.boards).toEqual([{ id: '11', ats: 'lever', tier: 'active', cadence: expect.any(String) }]);
    expect(source.companies.companies.find((company) => company.id === '2')).toBeUndefined(); // its only members were greenhouse's: it is not published at all
    expect(Object.keys(source.receipts.boards)).toEqual(['11']); // the receipts are the enabled board's alone
  });

  test('health.json: the switched-off source is ABSENT (no boards, no cadence claim, nothing to alert on); the other sources are listed as before', async () => {
    const store = createMemoryStore();
    const first = await rig.build({}, store);
    expect(Object.keys((await loadSource(store, first.g)).health.sources)).toEqual(['greenhouse', 'lever']);
    await switchOff('greenhouse');
    const report = await rig.build({}, store);
    const health = (await loadSource(store, report.g)).health;
    expect(Object.keys(health.sources)).toEqual(['lever']);
    expect(health.sources.lever).toMatchObject({ boards_active: 1, boards_healthy: 1 });
    await switchOn('greenhouse');
    expect(Object.keys((await loadSource(store, (await rig.build({}, store)).g)).health.sources)).toEqual(['greenhouse', 'lever']);
  });

  test('a source with NO ats_terms row is on in the snapshot too (the view\'s default), and every generated file still passes its strict schema with a source off (loadSource parses them all)', async () => {
    await rig.session.query(`DELETE FROM ats_terms WHERE ats = 'lever'`);
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    expect(ids((await loadSource(store, report.g)).tombstones.entries)).toEqual(['3', '5']);
    await switchOff('greenhouse');
    await switchOff('lever').catch(() => undefined); // no row: nothing to switch (a row is written by the CLI)
    const second = await rig.build({}, store);
    await loadSource(store, second.g); // throws when a file does not match its schema or its hash
  });
});
