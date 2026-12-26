// Row L1-ACT (J184 O1): the staging waiver on a REAL local PostgreSQL (npm run test:db). A waiver is an evidence kind for `activateVersion`: it replaces the held-out
// evaluation ONLY, only when the caller passes `allowStagingWaiver: true`, and it never skips another gate (coverage, duplicates, comparison set, the 5 % delta, the lock
// fence, `expectedActive`). The evidence is stored as given, so the audit trail shows it.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import type { PlaceIndex } from '../fields/places/index.ts';
import { activateVersion, rollbackVersion, type ActivationEvidence } from './activate.ts';
import { RolloutError } from './errors.ts';
import { rulesMapper, type Mapper } from './mapper.ts';
import { sweepVersion } from './sweep.ts';
import { toClassification, type Mapped, type RolloutPosting } from './toClassification.ts';
import { activeLabel, addBoard, addCompany, addSynthetic, auditRows, evidenceFor, pointer, resetRolloutDb } from './testing/db.ts';
import { activeWaiver } from './status.ts';

const places = loadPlaceIndex();
const N = 40;
const WAIVER = { kind: 'staging_waiver', reason: 'staging behind Vercel SSO until the held-out evidence exists (D11b, L4)', by: 'founder' } as const;
const waived: ActivationEvidence = { waiver: WAIVER };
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
beforeEach(async () => {
  await resetRolloutDb(client);
  await addCompany(client, 1);
  await addBoard(client, 1, 1);
  for (let n = 1; n <= N; n += 1) await addSynthetic(client, n, 1, { titleRaw: `Product Designer, Team ${n}` });
});

const hiding =
  (count: number) =>
  (posting: RolloutPosting, index: PlaceIndex): Mapped =>
    Array.from({ length: count }, (_, i) => i + 1).some((n) => posting.titleRaw === `Product Designer, Team ${n}`) ? { kind: 'negative', row: { inputHash: posting.inputHash } } : toClassification(posting, index);
const sweep = (version: string, map?: (p: RolloutPosting, i: PlaceIndex) => Mapped) => sweepVersion(client, { version, places, batchSize: 15, mapper: { version, map: map ?? rulesMapper.map } satisfies Mapper });
const waive = async (candidate: string, extra: Record<string, unknown> = {}) => activateVersion(client, { candidate, expectedActive: await activeLabel(client), evidence: waived, allowStagingWaiver: true, ...extra });
const visible = async (): Promise<number> => (await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n;
const refusal = async (promise: Promise<unknown>): Promise<RolloutError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(RolloutError);
    return error as RolloutError;
  }
  throw new Error('expected a refusal');
};

describe('the staging waiver is an evidence kind behind an explicit option', () => {
  test('without the option a waiver is missing_evidence and nothing is written', async () => {
    await sweep('v1');
    const before = await pointer(client);
    expect((await refusal(activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence: waived }))).code).toBe('missing_evidence');
    expect((await refusal(activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence: waived, allowStagingWaiver: false }))).code).toBe('missing_evidence');
    expect(await pointer(client)).toEqual(before);
    expect(await auditRows(client)).toEqual([]);
    expect(await visible()).toBe(0);
  });

  test('with the option it activates, the view shows the rows, and the audit row holds the waiver as given', async () => {
    await sweep('v1');
    const result = await waive('v1');
    expect(result).toMatchObject({ previous: '0', version: 'v1', deltaRule: 'bootstrap', waived: true });
    expect(await visible()).toBe(N);
    const rows = await auditRows(client);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: 'v1', previous_version: '0', kind: 'bootstrap', evidence: { waiver: WAIVER } });
    expect((rows[0]?.report as Record<string, unknown>).coverage).toMatchObject({ missing: 0, duplicates: 0 });
    expect(await activeWaiver(client)).toMatchObject({ active: 'v1', waived: true, waiver: 'yes', evidence: 'waiver', kind: 'bootstrap' });
    expect(JSON.stringify(await activeWaiver(client))).not.toContain(WAIVER.reason); // the free text stays in the audit table, never in what status reads
  });

  test('an activation with the held-out evaluation reports waived: false and stores no waiver (the option changes nothing for it)', async () => {
    await sweep('v1');
    const result = await activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1'), allowStagingWaiver: true });
    expect(result.waived).toBe(false);
    expect((await auditRows(client))[0]?.evidence).toEqual(evidenceFor('v1'));
    expect(await activeWaiver(client)).toMatchObject({ active: 'v1', waived: false, waiver: 'no', evidence: 'eval' });
  });

  test('a waiver AND an evaluation together are refused as ambiguous, nothing written', async () => {
    await sweep('v1');
    const error = await refusal(activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence: { ...evidenceFor('v1'), waiver: WAIVER }, allowStagingWaiver: true }));
    expect(error.code).toBe('invalid_argument');
    expect((await pointer(client)).version).toBe('0');
    expect(await auditRows(client)).toEqual([]);
  });
});

describe('a waiver never skips another gate: each case fails with its own code and writes nothing', () => {
  test('coverage: an unswept posting is incomplete_coverage', async () => {
    await sweep('v1');
    await addSynthetic(client, 200, 1, { titleRaw: 'Product Designer, Late' });
    const error = await refusal(waive('v1'));
    expect(error.code).toBe('incomplete_coverage');
    expect(error.details).toMatchObject({ missing: 1 });
    expect((await pointer(client)).version).toBe('0');
    expect(await auditRows(client)).toEqual([]);
  });

  test('duplicates: a posting with a current row in both tables is duplicate_outcome', async () => {
    await sweep('v1');
    const hash = (await client.query(`SELECT input_hash FROM postings WHERE id = 1`)).rows[0].input_hash;
    await client.query(`INSERT INTO classification_negatives (posting_id, version, input_hash) VALUES (1, 'v1', $1)`, [hash]);
    expect((await refusal(waive('v1'))).code).toBe('duplicate_outcome');
    expect((await pointer(client)).version).toBe('0');
  });

  test('comparison set: every board stale is empty_comparison_set, and so is an empty database', async () => {
    await sweep('v1', hiding(N));
    await client.query(`UPDATE boards SET last_healthy_fetch_at = last_healthy_fetch_at - interval '1 day'`);
    expect((await refusal(waive('v1'))).code).toBe('empty_comparison_set');
    await client.query(`TRUNCATE postings, boards, companies RESTART IDENTITY CASCADE`);
    expect((await refusal(waive('anything'))).code).toBe('empty_comparison_set');
    expect((await pointer(client)).version).toBe('0');
  });

  test('the bootstrap case is the only waived delta: with a non-bootstrap active version a waiver over 5 % is delta_too_large, like an evaluation', async () => {
    await sweep('v1');
    await waive('v1');
    await sweep('v2', hiding(3)); // 3 of 40 hidden: 7.5 %
    await sweep('v3', hiding(2)); // 2 of 40: exactly 5 %
    const before = await pointer(client);
    const refused = await refusal(waive('v2'));
    expect(refused.code).toBe('delta_too_large');
    expect(refused.details).toMatchObject({ baseline: N, candidate: N - 3, deltaRule: 'exceeds-limit' });
    expect(await pointer(client)).toEqual(before);
    expect(await visible()).toBe(N);
    // within the limit the waiver goes through, and the audit row is an ordinary `activate` that carries it
    await expect(waive('v3')).resolves.toMatchObject({ previous: 'v1', version: 'v3', deltaRule: 'within-limit', waived: true });
    const rows = await auditRows(client);
    expect(rows.map((row) => [row.version, row.kind, (row.evidence as { waiver?: unknown }).waiver])).toEqual([['v1', 'bootstrap', WAIVER], ['v3', 'activate', WAIVER]]);
    expect(await visible()).toBe(N - 2);
  });

  test('expectedActive: a stale baseline is stale_baseline', async () => {
    await sweep('v1');
    await sweep('v2');
    await waive('v1');
    expect((await refusal(activateVersion(client, { candidate: 'v2', expectedActive: '0', evidence: waived, allowStagingWaiver: true }))).code).toBe('stale_baseline');
  });

  test('a waiver for the candidate that is already active is already_active, and the bootstrap label is never a candidate', async () => {
    await sweep('v1');
    await waive('v1');
    const before = await pointer(client);
    expect((await refusal(waive('v1'))).code).toBe('already_active');
    expect((await refusal(waive('0'))).code).toBe('bootstrap_label');
    expect(await pointer(client)).toEqual(before);
    expect(await auditRows(client)).toHaveLength(1);
  });

  test('the lock fence still holds: pointer FOR UPDATE, then LOCK TABLE ... IN SHARE MODE, and only then the gate numbers (statement order)', async () => {
    await sweep('v1');
    const statements: string[] = [];
    const spy = { query: (text: string, values?: unknown[]) => (statements.push(text), client.query(text, values)) };
    await activateVersion(spy as never, { candidate: 'v1', expectedActive: '0', evidence: waived, allowStagingWaiver: true });
    const pointerLock = statements.findIndex((text) => /FROM active_policy_version FOR UPDATE/.test(text));
    const tableLock = statements.findIndex((text) => /^\s*LOCK TABLE .* IN SHARE MODE/.test(text));
    const gate = statements.findIndex((text) => /WITH open_p/.test(text));
    expect(pointerLock).toBeGreaterThan(-1);
    expect(tableLock).toBeGreaterThan(pointerLock);
    expect(gate).toBeGreaterThan(tableLock);
    expect(statements[statements.length - 1]).toMatch(/^COMMIT/);
  });
});

describe('rollback after a waived activation', () => {
  test('back to the earlier live label: the view is the earlier version again, the rollback row carries no evidence, and the waiver of the earlier label still shows in status', async () => {
    await sweep('v1');
    await waive('v1');
    await sweep('v2', hiding(2));
    await waive('v2');
    expect(await visible()).toBe(N - 2);
    await expect(rollbackVersion(client, { to: 'v1', expectedActive: 'v2' })).resolves.toMatchObject({ previous: 'v2', version: 'v1' });
    expect(await visible()).toBe(N);
    const rows = await auditRows(client);
    expect(rows.map((row) => row.kind)).toEqual(['bootstrap', 'activate', 'rollback']);
    expect(rows[2]?.evidence).toBeNull();
    expect(await activeWaiver(client)).toMatchObject({ active: 'v1', waived: true, waiver: 'yes', kind: 'bootstrap' });
  });

  test("the bootstrap label '0' is NOT a rollback target (the audit table forbids it, no schema change in this row): the way back to an empty site is a family switch or a rollback to an earlier label", async () => {
    await sweep('v1');
    await waive('v1');
    const error = await refusal(rollbackVersion(client, { to: '0', expectedActive: 'v1' }));
    expect(error.code).toBe('bootstrap_label');
    expect(await visible()).toBe(N);
    // what hides everything today: the family flag the error message names (role_taxonomy.enabled), not the pointer
    await client.query(`UPDATE role_taxonomy SET enabled = false`);
    expect(await visible()).toBe(0);
  });
});

describe('activeWaiver (what `rollout status` prints)', () => {
  test('the bootstrap pointer has no waiver; a waived label does; a later non-waived label does not', async () => {
    expect(await activeWaiver(client)).toMatchObject({ active: '0', waived: false, waiver: 'no', evidence: 'none', kind: null, fieldPolicy: {} });
    await sweep('v1');
    await waive('v1');
    expect(await activeWaiver(client)).toMatchObject({ active: 'v1', waived: true });
    await sweep('v2');
    await activateVersion(client, { candidate: 'v2', expectedActive: 'v1', evidence: evidenceFor('v2') });
    expect(await activeWaiver(client)).toMatchObject({ active: 'v2', waived: false, waiver: 'no', evidence: 'eval', kind: 'activate' });
  });

  test.each([
    ['a pre-change row: a passing evaluation plus a waiver-shaped property', { eval: { passed: true, goldSet: 'g', split: 'held-out', version: 'v1' }, waiver: { kind: 'staging_waiver', reason: 'x', by: 'founder' } }, { waiver: 'no', evidence: 'eval' }],
    ['empty evidence', {}, { waiver: 'unknown', evidence: 'unknown' }],
    ['a malformed waiver without an evaluation', { waiver: { kind: 'staging_waiver' } }, { waiver: 'unknown', evidence: 'unknown' }],
    ['exactly a waiver', { waiver: WAIVER }, { waiver: 'yes', evidence: 'waiver' }],
  ])('status reads a row the way classifyEvidence does: %s', async (_name, evidence, expected) => {
    await client.query(`INSERT INTO policy_activations (version, previous_version, kind, evidence) VALUES ('v1', '0', 'bootstrap', $1::jsonb)`, [JSON.stringify(evidence)]);
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    expect(await activeWaiver(client)).toMatchObject({ active: 'v1', ...expected });
  });

  test('an activation with a NULL evidence column (never written by the code, but possible by hand) reads unknown', async () => {
    await client.query(`INSERT INTO policy_activations (version, previous_version, kind, evidence) VALUES ('v1', '0', 'bootstrap', NULL)`);
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    expect(await activeWaiver(client)).toMatchObject({ waiver: 'unknown', evidence: 'unknown' });
  });

  test('the evidence the audit row holds is exactly the validated waiver: a Proxy whose get trap lies, and the reason with spaces, are stored as validated', async () => {
    await sweep('v1');
    const reason = '  staging, with spaces around it  ';
    const lying = new Proxy({ kind: 'staging_waiver', reason, by: 'founder' }, { get: (target, key) => (key === 'reason' ? 'changed by the get trap' : Reflect.get(target, key)) });
    await activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence: { waiver: lying as never }, allowStagingWaiver: true });
    const row = (await client.query(`SELECT evidence::text AS text, evidence FROM policy_activations`)).rows[0];
    expect(row.evidence).toEqual({ waiver: { kind: 'staging_waiver', reason, by: 'founder' } });
    expect(JSON.parse(row.text)).toEqual({ waiver: { kind: 'staging_waiver', reason, by: 'founder' } });
  });

  test('an inherited waiver or a getter is refused BEFORE anything is written (no audit row with empty evidence)', async () => {
    await sweep('v1');
    for (const evidence of [Object.create({ waiver: WAIVER }), Object.defineProperty({}, 'waiver', { get: () => WAIVER, enumerable: true })]) {
      const error = await refusal(activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence, allowStagingWaiver: true }));
      expect(error.code).toBe('missing_evidence');
    }
    expect((await pointer(client)).version).toBe('0');
    expect(await auditRows(client)).toEqual([]);
  });
});
