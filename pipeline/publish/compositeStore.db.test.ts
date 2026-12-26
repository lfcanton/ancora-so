// Row D14b-2: the `CompositeStore` (`compositeStore.ts`) on a REAL local PostgreSQL (npm run test:db).
//   AC-PUB-8: a build on an EMPTY local directory, with the previous generation's sidecars only in Postgres, gives the same known ids, tombstones and bytes as a build over the full store;
//   AC-PUB-9: nothing but the three sidecars ever reaches Postgres (a spy on every statement, a table of routed paths, the table's own CHECK) and the sidecars of generations older than the last 5 go.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { generationPath } from '../snapshot/blobs.ts';
import { readPrevious } from '../snapshot/build.ts';
import { createFileStore } from '../snapshot/fsStore.ts';
import { createMemoryStore, type SnapshotStore } from '../snapshot/store.ts';
import { AMSTERDAM, LONDON, NEW_YORK } from '../snapshot/testing/rows.ts';
import { AS_OF, HOUR, LABEL, agoOf, createSnapshotRig, type SnapshotRig } from '../snapshot/testing/rig.ts';
import { generationBytes, loadSource } from '../snapshot/testing/source.ts';
import { createCompositeStore, type CompositeStore } from './compositeStore.ts';
import { LedgerError, createLedger, isSidecarPath, type Ledger, type LedgerDb } from './ledger.ts';

let rig: SnapshotRig;
let ledger: Ledger;
const dirs: string[] = [];
beforeAll(async () => {
  rig = await createSnapshotRig();
  ledger = createLedger(rig.pool);
});
afterAll(async () => {
  await rig?.close();
});
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The contract dataset of D14a (as `pack.db.test.ts` seeds it): 11 rows in the view, a closed posting, a stale board, a pending classification. */
async function seed(): Promise<void> {
  await rig.addCompany(1, { logo_path: 'logos/acme.png', industry: 'Software & SaaS', country: 'DE', website: 'acme.example', founded: 2011, hq: 'Berlin', size_band: '51-200' });
  await rig.addCompany(2, { industry: 'Fintech', country: 'US' });
  await rig.addBoard(10, 1);
  await rig.addBoard(11, 1, { ats: 'lever', host: 'api.lever.co', hoursAgo: 8 - 1 / 60 });
  await rig.addBoard(20, 2, { ats: 'ashby', host: 'api.ashbyhq.com' });
  await rig.addBoard(12, 2, { stale: true });
  await rig.setActive(LABEL);
  await rig.addPosting({ id: 1, boardId: 10, clusterKey: 'c1' });
  await rig.addPosting({ id: 2, boardId: 10, clusterKey: 'c1', cityIds: [LONDON, 2950159], countries: ['GB', 'DE'], seniority: 'mid' });
  await rig.addPosting({ id: 4, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], salary: { min: null, max: 95000, currency: 'EUR', period: 'year' } });
  await rig.addPosting({ id: 5, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], workMode: 'remote', remoteRegions: ['eu'] });
  await rig.addPosting({ id: 6, boardId: 20, role: 'research', seniority: 'staff', employmentType: 'contract', cityIds: [NEW_YORK], countries: ['US'], salary: { min: 150000, max: 180000, currency: 'USD', period: 'year' }, workMode: 'onsite' });
  await rig.addPosting({ id: 8, boardId: 11, role: 'systems' });
  await rig.addPosting({ id: 10, boardId: 12 });
  await rig.addPosting({ id: 11, boardId: 10, lifecycle: 'closed', closedAt: agoOf(2 * HOUR) });
  await rig.addPosting({ id: 12, boardId: 10, status: 'pending' });
  await rig.addPosting({ id: 13, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], employmentType: 'temp' });
}

beforeEach(async () => {
  await rig.reset();
  await rig.session.query(`TRUNCATE snapshot_sidecars`);
  await seed();
});

const restartAt = (g: number): Promise<unknown> => rig.session.query(`ALTER SEQUENCE snapshot_generation_seq RESTART WITH ${g}`);

function emptyDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'jb-composite-'));
  dirs.push(dir);
  return dir;
}

const composite = (dir: string, db: Ledger = ledger): CompositeStore => createCompositeStore({ ledger: db, local: createFileStore(dir), now: () => new Date('2026-12-24T12:00:00.000Z') });

/** Moves the dataset on: a closure, a new posting, a board whose receipt runs out, and the clock 10 minutes. */
async function moveOn(): Promise<void> {
  await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 5`, [agoOf(30 * 60_000)]);
  await rig.addPosting({ id: 15, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'] });
  await rig.setClock(new Date(Date.parse(AS_OF) + 10 * 60_000).toISOString());
}

const decoder = new TextDecoder();
const bytesOf = async (store: SnapshotStore, file: string): Promise<string> => decoder.decode((await store.get(file)) as Uint8Array);

describe('AC-PUB-8: the previous generation lives only in Postgres', () => {
  test('a build on an EMPTY local directory equals a build over the full local store: readPrevious, known ids, tombstones, every generation file byte for byte, every detail', async () => {
    // generation 1, twice: into a memory store (the reference) and into a composite over directory A
    const memory = createMemoryStore();
    await restartAt(1);
    const reference1 = await rig.build({}, memory);
    const dirA = emptyDir();
    await restartAt(1);
    const composite1 = await rig.build({}, composite(dirA));
    expect(composite1.g).toBe(1);
    expect(await generationBytes(composite(dirA), 1)).toEqual(await generationBytes(memory, 1)); // same bytes, sidecars from Postgres and the rest from disk
    expect(composite1.files).toEqual(reference1.files);

    await moveOn();

    // generation 2: the reference reads its previous from the memory store; the composite on a FRESH EMPTY directory reads it from Postgres alone
    await restartAt(2);
    const reference2 = await rig.build({}, memory);
    const dirB = emptyDir();
    expect(readdirSync(dirB)).toEqual([]);
    await restartAt(2);
    const empty = composite(dirB);
    const previous = await readPrevious(empty, 2);
    const referencePrevious = await readPrevious(memory, 2);
    expect(previous.generation).toBe(1);
    expect(previous).toEqual(referencePrevious); // the same members, departed ids and known-id entries
    expect(previous.entries.length + previous.members.size).toBeGreaterThan(0);
    const composite2 = await rig.build({}, empty);
    expect(composite2.previousGeneration).toBe(1);
    expect(composite2.previousGeneration).toBe(reference2.previousGeneration);
    expect(composite2.knownIds).toBe(reference2.knownIds);
    expect(composite2.tombstones).toBe(reference2.tombstones);
    expect(composite2.knownIds).toBeGreaterThan(0); // 8 left the view when its board's receipt ran out
    expect(composite2.tombstones).toBeGreaterThan(0); // 5 closed
    expect(composite2.unknownCounts).toEqual(reference2.unknownCounts);
    expect(composite2.unknownCounts['previous.unreadable']).toBeUndefined();
    expect(composite2.files).toEqual(reference2.files);
    expect(await generationBytes(empty, 2)).toEqual(await generationBytes(memory, 2));
    // the parsed generation is the same through the reader of the tests, details included (every detail was written to the local half)
    expect(await loadSource(empty, 2)).toEqual(await loadSource(memory, 2));
    expect(composite2.detailsWritten).toBe(composite2.postings); // an empty directory has no detail blob yet: all are written, locally
    expect(readdirSync(path.join(dirB, 'd')).length).toBe(composite2.postings);
    // the listing the builder reads is the union of both halves, in code point order: this runner's own generation whole, the previous one only by its sidecars
    expect(await empty.list('g2/')).toEqual(await memory.list('g2/'));
    expect(await empty.list('g1/')).toEqual(['g1/details-index.json', 'g1/manifest.candidate.json', 'g1/policy.json']);
    const listed = await empty.list('g');
    expect(listed).toEqual([...listed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(new Set(listed).size).toBe(listed.length);
  });

  test('the control: without the sidecars in Postgres the same empty directory has no previous generation, and the known ids differ (the test above is not vacuous)', async () => {
    await restartAt(1);
    await rig.build({}, composite(emptyDir()));
    await moveOn();
    await restartAt(2);
    const withPrevious = await rig.build({}, composite(emptyDir()));
    await rig.session.query(`DELETE FROM snapshot_sidecars WHERE g = 1`);
    await restartAt(2);
    const without = await rig.build({}, composite(emptyDir()));
    expect(withPrevious.previousGeneration).toBe(1);
    expect(without.previousGeneration).toBeNull();
    expect(without.knownIds).toBeLessThan(withPrevious.knownIds);
  });

  test('a sidecar-named file that is left in the local directory is invisible: the store answers from Postgres only (a stale directory cannot change a build)', async () => {
    const dir = emptyDir();
    const local = createFileStore(dir);
    await local.put('g9/policy.json', new TextEncoder().encode('stale'));
    await local.put('g9/results.json', new TextEncoder().encode('kept'));
    const store = createCompositeStore({ ledger, local });
    expect(await store.has('g9/policy.json')).toBe(false);
    expect(await store.get('g9/policy.json')).toBeNull();
    expect(await store.list('g9')).toEqual(['g9/results.json']);
    expect(await bytesOf(store, 'g9/results.json')).toBe('kept');
  });
});

/** A database that records every statement and its values, then forwards it. */
function spyDb(): { db: LedgerDb; statements: { text: string; values: unknown[] }[] } {
  const statements: { text: string; values: unknown[] }[] = [];
  const db: LedgerDb = {
    async connect() {
      const client = await rig.pool.connect();
      return {
        query: async (text: string, values?: unknown[]) => {
          statements.push({ text, values: values ?? [] });
          return (await client.query(text, values)) as never;
        },
        release: (destroy?: boolean) => client.release(destroy),
        on: (event: 'error', listener: (error: Error) => void) => client.on(event, listener),
        removeListener: (event: 'error', listener: (error: Error) => void) => client.removeListener(event, listener),
      };
    },
  };
  return { db, statements };
}

describe('AC-PUB-9: only sidecars reach Postgres', () => {
  test('across a real build, every statement the store sends is about a sidecar path, the three sidecars are the only rows, and everything else is on disk', async () => {
    const spy = spyDb();
    const dir = emptyDir();
    await restartAt(1);
    const store = composite(dir, createLedger(spy.db));
    const report = await rig.build({}, store);
    expect(report.postings).toBeGreaterThan(0);

    const written = spy.statements.filter((statement) => /INSERT INTO snapshot_sidecars/.test(statement.text));
    expect(written.map((statement) => statement.values[0]).sort()).toEqual(['g1/details-index.json', 'g1/manifest.candidate.json', 'g1/policy.json']);
    for (const statement of spy.statements) {
      const everything = `${statement.text} ${JSON.stringify(statement.values.map((value) => (value instanceof Buffer ? `<${value.byteLength} bytes>` : value)))}`;
      // nothing the builder writes elsewhere is named in any statement: no generation blob, no detail path, no other table
      for (const forbidden of ['results.json', 'receipts.json', 'companies.json', 'tombstones.json', 'health.json', 'd/', 'snapshot_details', 'snapshot_blobs', 'blob_ops']) expect(everything, forbidden).not.toContain(forbidden);
      expect(/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config|SELECT [\s\S]* FROM snapshot_sidecars|INSERT INTO snapshot_sidecars|SELECT 1 FROM snapshot_sidecars|SELECT bytes FROM snapshot_sidecars|SELECT path FROM snapshot_sidecars)/.test(statement.text), statement.text).toBe(true);
    }
    expect((await rig.rows(`SELECT path FROM snapshot_sidecars ORDER BY path`)).map((row) => row.path)).toEqual(['g1/details-index.json', 'g1/manifest.candidate.json', 'g1/policy.json']);
    // the disk has everything else and none of the sidecars
    const onDisk = (await createFileStore(dir).list('')).sort();
    expect(onDisk.filter((file) => isSidecarPath(file))).toEqual([]);
    expect(onDisk).toEqual(expect.arrayContaining(['g1/results.json', 'g1/receipts.json', 'g1/companies.json', 'g1/tombstones.json', 'g1/health.json']));
    expect(onDisk.filter((file) => file.startsWith('d/')).length).toBe(report.postings);
    // and the stored bytes are the builder's bytes: sha256 and bytes agree with what the build reported
    for (const name of ['details-index.json', 'manifest.candidate.json', 'policy.json']) {
      const row = (await rig.rows(`SELECT sha256, length(bytes)::int AS n FROM snapshot_sidecars WHERE path = $1`, [`g1/${name}`]))[0];
      expect(row).toEqual({ sha256: report.files[generationPath(1, name)]?.sha256, n: report.files[generationPath(1, name)]?.bytes });
    }
  });

  test('routing, as a table: each call reaches exactly one side, by the name alone', async () => {
    const calls: string[] = [];
    const fakeLedger = {
      putSidecar: async (p: string) => void calls.push(`ledger.put ${p}`),
      putSidecarIfAbsent: async (p: string) => (calls.push(`ledger.putIfAbsent ${p}`), true),
      getSidecar: async (p: string) => (calls.push(`ledger.get ${p}`), null),
      hasSidecar: async (p: string) => (calls.push(`ledger.has ${p}`), false),
      listSidecars: async (p: string) => (calls.push(`ledger.list ${p}`), []),
      pruneSidecars: async () => ({ removedGenerations: [], removedFiles: 0 }),
    };
    const local: SnapshotStore = {
      has: async (p) => (calls.push(`local.has ${p}`), false),
      put: async (p) => void calls.push(`local.put ${p}`),
      putIfAbsent: async (p) => (calls.push(`local.putIfAbsent ${p}`), true),
      list: async (p) => (calls.push(`local.list ${p}`), []),
      get: async (p) => (calls.push(`local.get ${p}`), null),
    };
    const store = createCompositeStore({ ledger: fakeLedger, local });
    const sha = 'a'.repeat(64);
    const table: [string, 'ledger' | 'local'][] = [
      ['g1/details-index.json', 'ledger'],
      ['g1/policy.json', 'ledger'],
      ['g1/manifest.candidate.json', 'ledger'],
      ['g120/policy.json', 'ledger'],
      ['g1/results.json', 'local'],
      ['g1/receipts.json', 'local'],
      ['g1/companies.json', 'local'],
      ['g1/tombstones.json', 'local'],
      ['g1/health.json', 'local'],
      [`d/12/${sha}.json`, 'local'],
      ['g1/policy.json.bak', 'local'],
      ['g1/details-index.json.tmp-1', 'local'],
      ['g01/policy.json', 'local'], // not a canonical generation number: never a sidecar
      ['g0/policy.json', 'local'],
      ['x/g1/policy.json', 'local'],
      ['policy.json', 'local'],
    ];
    for (const [file, side] of table) {
      for (const [method, run] of [
        ['has', () => store.has(file)],
        ['put', () => store.put(file, new Uint8Array([1]))],
        ['putIfAbsent', () => store.putIfAbsent(file, new Uint8Array([1]))],
        ['get', () => store.get(file)],
      ] as const) {
        calls.length = 0;
        await run();
        const name = method === 'put' ? 'put' : method;
        expect(calls, `${method} ${file}`).toEqual([`${side}.${name} ${file}`]);
      }
    }
    // the unsafe names are refused before either side sees them
    calls.length = 0;
    for (const unsafe of ['../g1/policy.json', '/g1/policy.json', 'g1//policy.json', 'g1/policy json']) await expect(store.put(unsafe, new Uint8Array([1])), unsafe).rejects.toBeInstanceOf(TypeError);
    expect(calls).toEqual([]);
  });

  test('the ledger refuses a path that is not a sidecar before it sends anything, and the table refuses it too', async () => {
    await expect(ledger.putSidecar('g1/results.json', new Uint8Array([1]), new Date())).rejects.toBeInstanceOf(LedgerError);
    await expect(ledger.putSidecar(`d/1/${'a'.repeat(64)}.json`, new Uint8Array([1]), new Date())).rejects.toMatchObject({ code: 'invalid' });
    await expect(rig.session.query(`INSERT INTO snapshot_sidecars (path, bytes, sha256, g) VALUES ('g1/results.json', 'x', $1, 1)`, ['2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881'])).rejects.toMatchObject({ constraint: 'snapshot_sidecars_path_check' });
    expect((await rig.rows(`SELECT count(*)::int AS n FROM snapshot_sidecars`))[0]?.n).toBe(0);
  });

  const generationsInTable = async (): Promise<number[]> => (await rig.rows(`SELECT DISTINCT g::int AS g FROM snapshot_sidecars ORDER BY g`)).map((row) => row.g as number);
  const writeSet = async (g: number, files: string[] = ['details-index.json', 'policy.json', 'manifest.candidate.json']): Promise<void> => {
    for (const file of files) await ledger.putSidecar(`g${g}/${file}`, new TextEncoder().encode(`${g} ${file}`), new Date());
  };

  test('retention: the sidecars of the last 5 generations stay and the 6th newest goes; with 5 or fewer nothing goes; a different keep moves the line', async () => {
    for (const g of [1, 2, 3, 4, 5]) await writeSet(g);
    expect(await ledger.pruneSidecars()).toEqual({ removedGenerations: [], removedFiles: 0 });
    await writeSet(6);
    expect(await ledger.pruneSidecars()).toEqual({ removedGenerations: [1], removedFiles: 3 });
    expect(await generationsInTable()).toEqual([2, 3, 4, 5, 6]);
    expect(await ledger.pruneSidecars()).toEqual({ removedGenerations: [], removedFiles: 0 }); // idempotent
    await writeSet(9);
    await writeSet(10); // generations need not be consecutive: the newest five NUMBERS stay
    expect(await ledger.pruneSidecars(3)).toEqual({ removedGenerations: [2, 3, 4, 5], removedFiles: 12 });
    expect(await generationsInTable()).toEqual([6, 9, 10]);
    await expect(ledger.pruneSidecars(0)).rejects.toMatchObject({ code: 'invalid' });
  });

  test('retention never removes the newest COMPLETE generation (the one `readPrevious` reads), even under five newer incomplete ones; an incomplete older one goes', async () => {
    await writeSet(1); // complete
    await writeSet(2, ['details-index.json']);
    await writeSet(3, ['details-index.json', 'policy.json']);
    for (const g of [4, 5, 6, 7]) await writeSet(g, ['details-index.json']);
    expect(await ledger.pruneSidecars()).toEqual({ removedGenerations: [2], removedFiles: 1 });
    expect(await generationsInTable()).toEqual([1, 3, 4, 5, 6, 7]);
    await writeSet(8); // a complete one: the old complete g1 is now removable
    expect((await ledger.pruneSidecars()).removedGenerations).toEqual([1, 3]);
    expect(await generationsInTable()).toEqual([4, 5, 6, 7, 8]);
  });

  test('after real builds: seven generations, the publisher prunes, the oldest two are gone and the next build still reads its previous generation', async () => {
    for (let g = 1; g <= 7; g += 1) {
      await restartAt(g);
      await rig.build({}, composite(emptyDir())); // every run is a fresh ephemeral directory: the previous generation is Postgres's
    }
    expect(await generationsInTable()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const store = composite(emptyDir());
    expect(await store.pruneSidecars()).toEqual({ removedGenerations: [1, 2], removedFiles: 6 });
    expect(await generationsInTable()).toEqual([3, 4, 5, 6, 7]);
    expect((await readPrevious(store, 8)).generation).toBe(7);
    await restartAt(8);
    expect((await rig.build({}, store)).previousGeneration).toBe(7);
  });
});
