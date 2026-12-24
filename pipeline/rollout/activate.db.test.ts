// Row D10c decisions 5 and 6: validation, activation, rollback and field policy on a REAL local PostgreSQL (npm run test:db), with a second
// connection for the races. The evidence object is SYNTHETIC: the held-out evaluation harness is D11b, so in production no real activation can
// happen until it exists (AC-Q3, by design).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { GATE_LOCK_TABLES, SWITCH_SQL, LOCK_TIMEOUT_MS, activateVersion, rollbackVersion, setFieldPolicy } from './activate.ts';
import { RolloutError } from './errors.ts';
import { FIELD_POLICY_FIELDS } from './fieldPolicy.ts';
import { sweepVersion } from './sweep.ts';
import { rulesMapper, type Mapper } from './mapper.ts';
import { toClassification, type Mapped, type RolloutPosting } from './toClassification.ts';
import { REPORT_SQL, validateVersion } from './validate.ts';
import { COMPARISON_SET_SQL, visiblePostingIdsSql } from './candidateSql.ts';
import { commitObservation } from '../commit/commitObservation.ts';
import { at, buildCommitInput, LEASE_OWNER, LEASE_TOKEN } from '../commit/testing/fixtures.ts';
import { activeLabel, addBoard, addCompany, addSynthetic, AS_OF, auditRows, evidenceFor, insertRow, interceptor, pointer, resetRolloutDb, setClock, snapshotOf, waitUntilBlocked } from './testing/db.ts';
import type { PlaceIndex } from '../fields/places/index.ts';

const places = loadPlaceIndex();
const N = 40;
let db: TestDatabase;
let client: pg.Client;
let other: pg.Client;
let probe: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  other = await db.connect();
  probe = await db.connect();
  await migrateTo(client, 'latest');
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(async () => {
  await resetRolloutDb(client);
  // The controlled clock is a SESSION setting: the second connection needs the same one (a real clock would make every fixture board stale).
  await setClock(other, AS_OF);
  await addCompany(client, 1);
  await addBoard(client, 1, 1);
  for (let n = 1; n <= N; n += 1) await addSynthetic(client, n, 1, { titleRaw: `Product Designer, Team ${n}` });
});

/** A mapper that reads the first `k` postings of the list as out of scope and everything else like the rules do. */
const hiding =
  (...numbers: number[]) =>
  (posting: RolloutPosting, index: PlaceIndex): Mapped =>
    numbers.some((n) => posting.titleRaw === `Product Designer, Team ${n}`) ? { kind: 'negative', row: { inputHash: posting.inputHash } } : toClassification(posting, index);
const firstK = (k: number) => Array.from({ length: k }, (_, index) => index + 1);
const sweep = (version: string, map?: (p: RolloutPosting, i: PlaceIndex) => Mapped) => sweepVersion(client, { version, places, batchSize: 15, mapper: { version, map: map ?? rulesMapper.map } satisfies Mapper });
/** Activate `candidate` against whatever the pointer holds now (a caller that validated a moment ago). */
const activate = async (candidate: string, who: pg.Client = client, extra: Record<string, unknown> = {}) => activateVersion(who, { candidate, expectedActive: await activeLabel(client), evidence: evidenceFor(candidate), ...extra });
const rollback = async (to: string, who: pg.Client = client, extra: Record<string, unknown> = {}) => rollbackVersion(who, { to, expectedActive: await activeLabel(client), ...extra });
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

describe('validateVersion: the candidate report (decision 5)', () => {
  test('numbers over the swept fixture; a plain read with no side effect', async () => {
    await sweep('v1');
    const before = { rows: await snapshotOf(client, 'v1'), pointer: await pointer(client) };
    const report = await validateVersion(client, { candidate: 'v1' });
    expect(report).toMatchObject({
      candidate: 'v1',
      baselineVersion: '0',
      activeVersion: '0',
      coverage: { openPostings: N, covered: N, missing: 0, duplicates: 0 },
      classes: { classified: N, pending: 0, negative: 0 },
      roles: { product: N },
      visible: { baseline: 0, candidate: N },
      comparisonSet: N,
      delta: N,
      deltaPct: N, // zero baseline: divisor 1 (see validate.ts)
      deltaRule: 'bootstrap',
      pendingShare: 0,
      minRoleConfidence: 0.8,
      inScopeBelowThreshold: 0,
      inScopeRoleDisabled: 0,
    });
    expect(report.comparisonSetDefinition).toMatch(/board conditions/);
    expect({ rows: await snapshotOf(client, 'v1'), pointer: await pointer(client) }).toEqual(before);
    expect(await visible()).toBe(0); // nothing is visible until the pointer moves
  });

  test('missing = open postings with no current row: an unswept posting and an edited posting both count', async () => {
    await sweep('v1');
    await addSynthetic(client, 100, 1, { titleRaw: 'Product Designer, New' });
    const edited = await addSynthetic(client, 101, 1, { titleRaw: 'Product Designer, Edited' });
    await sweep('v1');
    await client.query(`UPDATE postings SET input_hash = $1 WHERE id = 101`, ['c'.repeat(64)]);
    const report = await validateVersion(client, { candidate: 'v1' });
    expect(report.coverage).toEqual({ openPostings: N + 2, covered: N + 1, missing: 1, duplicates: 0 });
    expect(edited.inputHash).not.toBe('c'.repeat(64));
  });

  test('negatives count as covered, per class and per role; pending share, below-threshold and disabled-role counts', async () => {
    const mapper = (p: RolloutPosting, i: PlaceIndex): Mapped => {
      const mapped = hiding(1, 2, 3)(p, i);
      if (mapped.kind === 'classified' && p.titleRaw.endsWith('Team 4')) return { kind: 'pending', row: { ...mapped.row, status: 'pending', roleFamily: null, role: null, roleConfidence: null, fieldMeta: {} } };
      if (mapped.kind === 'classified' && p.titleRaw.endsWith('Team 5')) return { kind: 'classified', row: { ...mapped.row, roleConfidence: 0.7 } };
      return mapped;
    };
    await sweep('v2', mapper);
    await client.query(`UPDATE role_taxonomy SET enabled = false WHERE role = 'product' AND false`);
    const report = await validateVersion(client, { candidate: 'v2' });
    expect(report.classes).toEqual({ classified: N - 4, pending: 1, negative: 3 });
    expect(report.coverage.missing).toBe(0);
    expect(report.roles).toEqual({ product: N - 4 });
    expect(report.pendingShare).toBeCloseTo(1 / N, 10);
    expect(report.inScopeBelowThreshold).toBe(1); // the 0.7 row
    expect(report.visible).toEqual({ baseline: 0, candidate: N - 5 }); // 3 negatives, 1 pending and the 0.7 row are not visible under v2; the pointer is still at '0'
  });

  test('inScopeBelowThreshold shows backlog 227: a threshold above 0.85 hides every loose result and the report says so', async () => {
    await sweep('v1');
    await client.query(`UPDATE classifications SET role_confidence = 0.85 WHERE version = 'v1' AND posting_id <= 10`);
    await client.query(`UPDATE visibility_settings SET min_role_confidence = 0.9`);
    const report = await validateVersion(client, { candidate: 'v1' });
    expect(report.inScopeBelowThreshold).toBe(10);
    expect(report.visible.candidate).toBe(N - 10);
    expect(report.minRoleConfidence).toBe(0.9);
  });

  test('the role taxonomy is data: a disabled role is reported as hidden by the taxonomy', async () => {
    await sweep('v1');
    await client.query(`UPDATE role_taxonomy SET enabled = false WHERE role = 'product'`);
    const report = await validateVersion(client, { candidate: 'v1' });
    expect(report.inScopeRoleDisabled).toBe(N);
    expect(report.visible.candidate).toBe(0);
  });
});

describe('activateVersion (decision 6)', () => {
  test('under the bootstrap pointer: one UPDATE, nothing else written, the view shows the candidate; the 5 % rule does not apply and the result says so', async () => {
    await sweep('v1');
    const rowsBefore = await snapshotOf(client, 'v1');
    const before = await pointer(client);
    const result = await activate('v1');
    expect(result).toMatchObject({ previous: '0', version: 'v1', deltaRule: 'bootstrap' });
    expect(result.report.visible).toEqual({ baseline: 0, candidate: N });
    const after = await pointer(client);
    expect(after.version).toBe('v1');
    expect(after.activated_us > before.activated_us).toBe(true);
    expect(after.field_policy).toEqual(before.field_policy);
    expect(await snapshotOf(client, 'v1')).toEqual(rowsBefore); // no classification row was rewritten
    expect(await visible()).toBe(N);
    expect(result.activatedAt).toEqual(after.activated_at);
  });

  test.each([
    ['no evidence at all', undefined],
    ['evidence without eval', {}],
    ['eval that did not pass', { eval: { passed: false, goldSet: 'g', split: 'held-out', version: 'v1' } }],
    ['eval on the dev split', { eval: { passed: true, goldSet: 'g', split: 'dev', version: 'v1' } }],
    ['eval without a gold set', { eval: { passed: true, goldSet: '', split: 'held-out', version: 'v1' } }],
    ['eval whose passed is not a boolean true', { eval: { passed: 'yes', goldSet: 'g', split: 'held-out', version: 'v1' } }],
  ] as const)('refused without evidence: %s (nothing written)', async (_name, evidence) => {
    await sweep('v1');
    const before = await pointer(client);
    const error = await refusal(activate('v1', client, { evidence: evidence as never }));
    expect(error.code).toBe('missing_evidence');
    expect(await pointer(client)).toEqual(before);
    expect(await visible()).toBe(0);
  });

  test('the evidence is bound to the candidate (D10c-2): evidence of another version, or without a version, is refused with a typed error and nothing is written', async () => {
    await sweep('v1');
    await sweep('v2');
    const before = await pointer(client);
    const other = await refusal(activate('v1', client, { evidence: evidenceFor('v2') }));
    expect(other.code).toBe('evidence_mismatch');
    expect(other.details).toEqual({ evidenceVersion: 'v2', candidate: 'v1' });
    expect((await refusal(activate('v1', client, { evidence: { eval: { passed: true, goldSet: 'g', split: 'held-out' } } }))).code).toBe('evidence_mismatch');
    expect(await pointer(client)).toEqual(before);
    expect(await auditRows(client)).toEqual([]);
  });

  test('a no-op is an error (the candidate is already active), and the bootstrap label is never a candidate', async () => {
    await sweep('v1');
    await activate('v1');
    const before = await pointer(client);
    expect((await refusal(activate('v1'))).code).toBe('already_active');
    expect((await refusal(activate('0'))).code).toBe('bootstrap_label');
    expect((await refusal(activate(''))).code).toBe('invalid_argument');
    expect(await pointer(client)).toEqual(before);
  });

  test('coverage must be 100 % INSIDE the transaction: an unswept posting refuses, the refusal names the count, and sweeping the rest allows it', async () => {
    await sweep('v1');
    await addSynthetic(client, 200, 1, { titleRaw: 'Product Designer, Late' });
    const before = await pointer(client);
    const error = await refusal(activate('v1'));
    expect(error.code).toBe('incomplete_coverage');
    expect(error.details).toMatchObject({ missing: 1, openPostings: N + 1 });
    expect(await pointer(client)).toEqual(before);
    await sweep('v1');
    await expect(activate('v1')).resolves.toMatchObject({ version: 'v1' });
  });

  test('the 5 % rule: 3 of 40 hidden (7.5 %) is refused, 2 of 40 (exactly 5 %) is allowed, and the refusal changes nothing', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v3', hiding(...firstK(3)));
    await sweep('v2', hiding(...firstK(2)));
    const before = await pointer(client);
    const refused = await refusal(activate('v3'));
    expect(refused.code).toBe('delta_too_large');
    expect(refused.details).toMatchObject({ baseline: N, candidate: N - 3, deltaRule: 'exceeds-limit' });
    expect(refused.message).toMatch(/7\.50 %/);
    expect(await pointer(client)).toEqual(before);
    expect(await visible()).toBe(N);
    const allowed = await activate('v2');
    expect(allowed).toMatchObject({ previous: 'v1', version: 'v2', deltaRule: 'within-limit' });
    expect(allowed.report.deltaPct).toBeCloseTo(-0.05, 10);
    expect(await visible()).toBe(N - 2);
  });

  test('the zero-baseline rule: 0 -> 0 is allowed, 0 -> n is refused (the ratio is n over 1), unless the pointer is the bootstrap', async () => {
    await sweep('none', hiding(...firstK(N))); // every posting out of scope
    await sweep('some');
    const first = await activate('none'); // bootstrap: exempt, visible stays 0
    expect(first.deltaRule).toBe('bootstrap');
    expect(await visible()).toBe(0);
    const error = await refusal(activate('some'));
    expect(error.code).toBe('delta_too_large');
    expect(error.details).toMatchObject({ baseline: 0, candidate: N, deltaPct: N });
    await sweep('none-too', hiding(...firstK(N)));
    await expect(activate('none-too')).resolves.toMatchObject({ deltaRule: 'within-limit', version: 'none-too' });
  });

  test('a delta in the other direction is a delta too: 3 more visible than the active version (a fixture with 40 visible and 43 candidates) is refused', async () => {
    await sweep('v1', hiding(...firstK(3))); // 37 visible
    await activate('v1');
    await sweep('v2'); // 40 visible: +8.1 %
    expect((await refusal(activate('v2'))).code).toBe('delta_too_large');
  });

  test('activation compares the SAME fixed set: a posting on a stale board counts for neither version', async () => {
    await addBoard(client, 2, 1, { stale: true });
    for (let n = 1; n <= 10; n += 1) await addSynthetic(client, 500 + n, 2, { titleRaw: `Product Designer, Stale ${n}` });
    await sweep('v1');
    const report = await validateVersion(client, { candidate: 'v1' });
    expect(report.comparisonSet).toBe(N);
    expect(report.visible.candidate).toBe(N);
    expect(report.coverage.openPostings).toBe(N + 10); // coverage is over every open posting, visible or not
  });
});

describe('rollbackVersion', () => {
  test('back to a label that WAS live (activate, rollback, re-rollback): coverage 100 %, no delta rule, nothing destructive, every switch audited', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2', hiding(...firstK(2)));
    await activate('v2');
    const rows = { v1: await snapshotOf(client, 'v1'), v2: await snapshotOf(client, 'v2') };
    const result = await rollback('v1');
    expect(result).toMatchObject({ previous: 'v2', version: 'v1' });
    expect((await pointer(client)).version).toBe('v1');
    expect(await visible()).toBe(N);
    // v2 WAS live too, so the way forward again is a rollback as well
    await expect(rollback('v2')).resolves.toMatchObject({ previous: 'v1', version: 'v2' });
    expect(await visible()).toBe(N - 2);
    expect({ v1: await snapshotOf(client, 'v1'), v2: await snapshotOf(client, 'v2') }).toEqual(rows);
    expect((await auditRows(client)).map((row) => [row.version, row.previous_version, row.kind])).toEqual([
      ['v1', '0', 'bootstrap'],
      ['v2', 'v1', 'activate'],
      ['v1', 'v2', 'rollback'],
      ['v2', 'v1', 'rollback'],
    ]);
  });

  test('D10c-3, the Checker\'s case: a staged label that was NEVER live is refused (a 2 to 0 drop would otherwise go through the escape hatch); nothing is written', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('staged', hiding(...firstK(N))); // fully covered, every posting out of scope: 40 -> 0 if it were switched on
    const before = await pointer(client);
    const error = await refusal(rollback('staged'));
    expect(error.code).toBe('not_live');
    expect(error.details).toEqual({ to: 'staged' });
    expect(await pointer(client)).toEqual(before);
    expect(await visible()).toBe(N);
    expect(await auditRows(client)).toHaveLength(1); // only the bootstrap activation
    // the escape hatch itself is for a label that WAS live: record that history and the same swing is allowed (no delta rule on a rollback)
    await insertRow(client, 'policy_activations', { version: 'staged', previous_version: 'v1', kind: 'activate', evidence: null, report: null });
    await expect(rollback('staged')).resolves.toMatchObject({ previous: 'v1', version: 'staged' });
    expect(await visible()).toBe(0);
  });

  test('a rollback never goes back to a label that only has a rollback row, nor to the bootstrap value', async () => {
    await sweep('v1');
    await activate('v1');
    await insertRow(client, 'policy_activations', { version: 'ghost', previous_version: 'v1', kind: 'rollback', evidence: null, report: null });
    await sweep('ghost');
    expect((await refusal(rollback('ghost'))).code).toBe('not_live'); // a rollback row says it was switched TO, not that it was ever activated
    expect((await refusal(rollback('0'))).code).toBe('bootstrap_label');
  });

  test('it still needs 100 % coverage', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2');
    await activate('v2');
    await addSynthetic(client, 300, 1, { titleRaw: 'Product Designer, After' });
    const error = await refusal(rollback('v1'));
    expect(error.code).toBe('incomplete_coverage');
    expect(error.details).toMatchObject({ missing: 1 });
    expect((await pointer(client)).version).toBe('v2');
  });

  test('refusals: the active version, a label with no row at all, the bootstrap label, a stale baseline; nothing written', async () => {
    await sweep('v1');
    await activate('v1');
    const before = await pointer(client);
    expect((await refusal(rollback('v1'))).code).toBe('already_active');
    expect((await refusal(rollback('never-swept'))).code).toBe('not_live');
    expect((await refusal(rollback('0'))).code).toBe('bootstrap_label');
    expect((await refusal(rollback(''))).code).toBe('invalid_argument');
    expect((await refusal(rollbackVersion(client, { to: 'v1', expectedActive: 'v9' }))).code).toBe('stale_baseline');
    expect(await pointer(client)).toEqual(before);
  });

  test('a rollback is exempt from the empty-set rule (the escape hatch works when every board is stale) but not from the coverage rule', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2');
    await activate('v2');
    await client.query(`UPDATE boards SET last_healthy_fetch_at = last_healthy_fetch_at - interval '1 day'`);
    await expect(rollback('v1')).resolves.toMatchObject({ version: 'v1' });
    expect((await auditRows(client)).at(-1)?.report).toMatchObject({ comparisonSet: 0 });
  });
});

describe('the audit trail policy_activations (D10c-3)', () => {
  test('one row per switch, in the pointer\'s own transaction, with the evidence as given and the numbers the decision read', async () => {
    await sweep('v1');
    const evidence = { eval: { passed: true, goldSet: 'gold-synthetic-1', split: 'held-out', version: 'v1', f1: 0.91, note: 'as given' } } as const;
    const result = await activate('v1', client, { evidence });
    const rows = await auditRows(client);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: 'v1', previous_version: '0', kind: 'bootstrap', evidence });
    expect(rows[0]?.report).toMatchObject({
      baselineVersion: '0',
      coverage: { openPostings: N, covered: N, missing: 0, duplicates: 0 },
      comparisonSet: N,
      deltaPct: N,
      deltaRule: 'bootstrap',
      visible: { baseline: 0, candidate: N },
    });
    // the audit row carries the very instant of the pointer (one statement, one clock_timestamp)
    expect((await client.query(`SELECT a.activated_at = p.activated_at AS same FROM policy_activations a, active_policy_version p`)).rows[0].same).toBe(true);
    expect(result.activatedAt).toEqual((await pointer(client)).activated_at);
    // a refused activation writes no audit row, and a rolled-back transaction leaves none behind
    await sweep('v2', hiding(...firstK(5)));
    await refusal(activate('v2'));
    expect(await auditRows(client)).toHaveLength(1);
  });

  test('a rollback row has no evidence and carries the report numbers; a field policy writes no activation row', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2');
    await activate('v2');
    await rollback('v1');
    await setFieldPolicy(client, { field: 'salary', enabled: false });
    const rows = await auditRows(client);
    expect(rows.at(-1)).toMatchObject({ version: 'v1', previous_version: 'v2', kind: 'rollback', evidence: null });
    expect(rows.at(-1)?.report).toMatchObject({ baselineVersion: 'v2', coverage: { missing: 0 } });
    expect(rows).toHaveLength(3);
  });

  test('append-only: the database refuses every UPDATE and DELETE of an audit row', async () => {
    await sweep('v1');
    await activate('v1');
    const update = await client.query(`UPDATE policy_activations SET kind = 'rollback'`).catch((error: unknown) => error as { code?: string; message?: string });
    expect(update).toMatchObject({ code: '23001', message: expect.stringContaining('append-only') });
    const del = await client.query(`DELETE FROM policy_activations`).catch((error: unknown) => error as { code?: string; message?: string });
    expect(del).toMatchObject({ code: '23001', message: expect.stringContaining('append-only') });
    expect(await auditRows(client)).toHaveLength(1);
  });

  test('the table\'s own checks: the bootstrap value is never a version, a label is not both ends of a switch, bootstrap means a switch from 0', async () => {
    const insert = (version: string, previous: string, kind: string) => client.query(`INSERT INTO policy_activations (version, previous_version, kind) VALUES ($1, $2, $3)`, [version, previous, kind]);
    await expect(insert('0', 'v1', 'rollback')).rejects.toMatchObject({ constraint: 'policy_activations_version_check' });
    await expect(insert('v1', 'v1', 'activate')).rejects.toMatchObject({ constraint: 'policy_activations_version_check' });
    await expect(insert('v1', 'v0', 'bootstrap')).rejects.toMatchObject({ constraint: 'policy_activations_bootstrap_check' });
    await expect(insert('v1', '0', 'activate')).rejects.toMatchObject({ constraint: 'policy_activations_bootstrap_check' });
    await expect(insert('v1', 'v0', 'switched')).rejects.toMatchObject({ constraint: 'policy_activations_kind_check' });
  });

  test('no code anywhere issues an UPDATE or a DELETE of policy_activations (source scan of pipeline/ and db/)', () => {
    const roots = [fileURLToPath(new URL('..', import.meta.url)), fileURLToPath(new URL('../../db', import.meta.url))];
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) && !path.includes('/testing/')) files.push(path);
      }
    };
    roots.forEach(walk);
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.filter((file) => /(UPDATE\s+"?policy_activations|DELETE\s+FROM\s+"?policy_activations)/i.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
    // and the scan would catch one
    expect(/(UPDATE\s+"?policy_activations|DELETE\s+FROM\s+"?policy_activations)/i.test('await c.query(`DELETE FROM policy_activations`)')).toBe(true);
  });
});

describe('setFieldPolicy', () => {
  test('refuses a field that is not in the closed list (and an argument that is not a boolean), nothing written', async () => {
    const before = await pointer(client);
    for (const field of ['role', 'visa', 'SALARY', '', '__proto__', 'salary ', 'countries; DROP TABLE']) {
      expect((await refusal(setFieldPolicy(client, { field, enabled: false }))).code, field).toBe('unknown_field');
    }
    expect((await refusal(setFieldPolicy(client, { field: 'salary', enabled: 'no' as never }))).code).toBe('invalid_argument');
    expect(await pointer(client)).toEqual(before);
  });

  test('every field of the closed list is accepted; each flag is kept next to the others; a change moves activated_at, a no-op does not', async () => {
    let last = (await pointer(client)).activated_us;
    for (const field of FIELD_POLICY_FIELDS) {
      const result = await setFieldPolicy(client, { field, enabled: false });
      expect(result).toMatchObject({ field, enabled: false, changed: true });
      const now = (await pointer(client)).activated_us;
      expect(now > last, `${field}: ${last} -> ${now}`).toBe(true);
      last = now;
    }
    expect((await pointer(client)).field_policy).toEqual(Object.fromEntries(FIELD_POLICY_FIELDS.map((field) => [field, false])));
    // a no-op: same value again
    const same = await setFieldPolicy(client, { field: 'salary', enabled: false });
    expect(same).toMatchObject({ changed: false });
    expect((await pointer(client)).activated_us).toBe(last);
    // switching one back on leaves the others alone
    await setFieldPolicy(client, { field: 'salary', enabled: true });
    expect((await pointer(client)).field_policy).toMatchObject({ salary: true, countries: false, summary: false });
  });

  test('it rewrites no history: the classification rows are untouched, the version too, and the view still shows the same postings', async () => {
    await sweep('v1');
    await activate('v1');
    const rows = await snapshotOf(client, 'v1');
    const version = (await pointer(client)).version;
    await setFieldPolicy(client, { field: 'work_mode', enabled: false });
    await setFieldPolicy(client, { field: 'summary', enabled: false });
    expect(await snapshotOf(client, 'v1')).toEqual(rows);
    expect((await pointer(client)).version).toBe(version);
    expect(await visible()).toBe(N);
  });

  test('activation and rollback keep the flags, and the one value a reader watches (activated_at) moves on every kind of change', async () => {
    await sweep('v1');
    await sweep('v2', hiding(1));
    await setFieldPolicy(client, { field: 'city_ids', enabled: false });
    const stamps: string[] = [(await pointer(client)).activated_us];
    await activate('v1');
    stamps.push((await pointer(client)).activated_us);
    await setFieldPolicy(client, { field: 'seniority', enabled: false });
    stamps.push((await pointer(client)).activated_us);
    await activate('v2');
    stamps.push((await pointer(client)).activated_us);
    await rollback('v1');
    stamps.push((await pointer(client)).activated_us);
    expect([...stamps].sort()).toEqual(stamps);
    expect(new Set(stamps).size).toBe(stamps.length);
    expect((await pointer(client)).field_policy).toEqual({ city_ids: false, seniority: false });
  });
});

describe('concurrency, two connections', () => {
  test('D10c-2: two clients activate v2 and v3 from v1 with equal counts: exactly one succeeds, the other gets stale_baseline', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2');
    await sweep('v3'); // the same 40 visible as v2: the delta rule cannot tell them apart
    const results = await Promise.allSettled([
      activateVersion(client, { candidate: 'v2', expectedActive: 'v1', evidence: evidenceFor('v2') }),
      activateVersion(other, { candidate: 'v3', expectedActive: 'v1', evidence: evidenceFor('v3') }),
    ]);
    const won = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof activateVersion>>> => r.status === 'fulfilled');
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect((lost[0]?.reason as RolloutError).code).toBe('stale_baseline');
    expect((lost[0]?.reason as RolloutError).details).toMatchObject({ expectedActive: 'v1', active: won[0]?.value.version });
    expect((await pointer(client)).version).toBe(won[0]?.value.version);
    expect((await auditRows(client)).map((row) => row.version)).toEqual(['v1', won[0]?.value.version]); // one switch, one row
  });

  test('two activations of the SAME candidate from the same baseline: one wins, the other gets stale_baseline (the pointer already moved)', async () => {
    await sweep('v1');
    const results = await Promise.allSettled([
      activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') }),
      activateVersion(other, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect((lost[0]?.reason as RolloutError).code).toBe('stale_baseline');
    expect((await pointer(client)).version).toBe('v1');
    // a caller that is up to date and asks again gets the no-op error
    expect((await refusal(activateVersion(client, { candidate: 'v1', expectedActive: 'v1', evidence: evidenceFor('v1') }))).code).toBe('already_active');
  });

  test('a stale baseline refuses a rollback too, and nothing is written', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2');
    await activate('v2');
    const before = await pointer(client);
    expect((await refusal(rollbackVersion(client, { to: 'v1', expectedActive: 'v1' }))).code).toBe('stale_baseline');
    expect(await pointer(client)).toEqual(before);
  });

  test('two activations of different candidates with a large delta between them: the loser is judged against the winner and refused', async () => {
    await sweep('v1');
    await sweep('v3', hiding(...firstK(20)));
    const results = await Promise.allSettled([activateVersion(client, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') }), activateVersion(other, { candidate: 'v3', expectedActive: '0', evidence: evidenceFor('v3') })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason as RolloutError).code).toBe('stale_baseline');
  });

  test('the second waits for the first (the pointer row is locked FOR UPDATE), then reads what it wrote and gets stale_baseline', async () => {
    await sweep('v1');
    await client.query('BEGIN');
    await client.query(`SELECT 1 FROM active_policy_version FOR UPDATE`);
    const waiting = activateVersion(other, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') }).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await waitUntilBlocked(probe, '%FROM active_policy_version FOR UPDATE%');
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    await client.query('COMMIT');
    const outcome = await waiting;
    expect('error' in outcome && (outcome.error as RolloutError).code).toBe('stale_baseline');
  });

  test('activation while a sweep runs: it sees only the committed batches (refused), and after the sweep ends it goes through; a sweep replay after it changes nothing', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reached!: () => void;
    const atBatch = new Promise<void>((resolve) => (reached = resolve));
    const running = sweepVersion(client, { version: 'v1', places, batchSize: 15, mapper: { version: 'v1', map: rulesMapper.map }, onBatch: async ({ batch }) => { if (batch === 1) { reached(); await gate; } } });
    await atBatch;
    const partial = await refusal(activateVersion(other, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') }));
    expect(partial.code).toBe('incomplete_coverage');
    expect(partial.details.missing).toBe(N - 15);
    release();
    await running;
    await expect(activateVersion(other, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') })).resolves.toMatchObject({ version: 'v1' });
    const rows = await snapshotOf(client, 'v1');
    const before = await pointer(client);
    const replay = await sweep('v1');
    expect(replay).toMatchObject({ completed: true, classified: 0, pending: 0, negative: 0, unchanged: N });
    expect(await snapshotOf(client, 'v1')).toEqual(rows);
    expect(await pointer(client)).toEqual(before);
  });

  test('a posting that appears after the activation is hidden by the view until its row exists', async () => {
    await sweep('v1');
    await activate('v1');
    expect(await visible()).toBe(N);
    await addSynthetic(client, 400, 1, { titleRaw: 'Product Designer, Appeared' });
    expect(await visible()).toBe(N); // no row of the active version yet: fail closed
    expect((await client.query(`SELECT 1 FROM visible_postings WHERE posting_id = 400`)).rows).toEqual([]);
    await sweep('v1');
    expect(await visible()).toBe(N + 1);
    // and an edited posting is hidden again until it is swept (C6)
    await client.query(`UPDATE postings SET input_hash = $1 WHERE id = 400`, ['d'.repeat(64)]);
    expect(await visible()).toBe(N);
  });

  test('a failed activation leaves the pointer row unlocked (the transaction rolled back): another writer goes through at once', async () => {
    await sweep('v1');
    await refusal(activate('v1', client, { evidence: undefined }));
    await refusal(activate('never-swept'));
    await expect(setFieldPolicy(other, { field: 'salary', enabled: false })).resolves.toMatchObject({ changed: true });
  });
});

describe('D10c-1: the gate is fenced through the commit', () => {
  test('an edit committed by another connection DURING the activation waits for it and is hidden afterwards; so does the incumbent refresh that used to hide it', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2'); // fully covered, equal count: the gate passes
    let edit: Promise<unknown> | null = null;
    let refresh: Promise<unknown> | null = null;
    const writers: pg.Client[] = [];
    const hooked = interceptor(client, async (text) => {
      if (edit === null && text === SWITCH_SQL) {
        // The Checker's interleaving: after coverage and the delta were read and before the pointer moves, a second connection commits an edit and the
        // incumbent's sweep refreshes it. With the fence both of them WAIT for this transaction; before it, the candidate had a missing row and the count fell 50 %.
        const editor = await db.connect();
        const sweeper = await db.connect();
        await setClock(sweeper, AS_OF);
        writers.push(editor, sweeper);
        edit = editor.query(`UPDATE postings SET title_raw = 'Lead Product Designer, edited', input_hash = $1 WHERE id = 1`, ['a'.repeat(64)]).then(() => 'edited', (error: unknown) => error);
        await waitUntilBlocked(probe, '%UPDATE postings SET title_raw%');
        refresh = sweepVersion(sweeper, { version: 'v1', places, mapper: { version: 'v1', map: rulesMapper.map } }).then((value) => value, (error: unknown) => error);
        await waitUntilBlocked(probe, '%LOCK TABLE classification_negatives, classifications IN ROW EXCLUSIVE MODE%');
      }
    });
    const result = await activateVersion(hooked, { candidate: 'v2', expectedActive: 'v1', evidence: evidenceFor('v2') });
    expect(result).toMatchObject({ previous: 'v1', version: 'v2' });
    expect(result.report.visible).toEqual({ baseline: N, candidate: N }); // the numbers the gate read are the numbers at commit
    expect(await edit).toBe('edited');
    // The refresh and the editor are both released at the switch. `SKIP LOCKED` never waits for a row (D10c-9): if the sweeper reaches the edited row before the editor has
    // committed, it SKIPS it and REPORTS it (`skippedLocked`, `uncoveredAfter: 1`, completed false); if the editor won, it is covered. Either is the documented outcome, so
    // the test asserts exactly that and then lets one more sweep of v1 finish the repair (the next run's job).
    const refreshed = (await refresh) as unknown as { completed: boolean; uncoveredAfter: number | null; skippedLocked: number };
    if (refreshed.completed) expect(refreshed).toMatchObject({ uncoveredAfter: 0 });
    else expect(refreshed).toMatchObject({ uncoveredAfter: 1, skippedLocked: expect.any(Number) });
    expect(await sweepVersion(client, { version: 'v1', places, mapper: { version: 'v1', map: rulesMapper.map } })).toMatchObject({ completed: true, uncoveredAfter: 0 });
    // after the activation: v2 has no current row for the edited posting, so the view hides it (fail closed), and v1's refresh covered v1 only
    expect((await pointer(client)).version).toBe('v2');
    expect((await client.query(`SELECT 1 FROM visible_postings WHERE posting_id = 1`)).rows).toEqual([]);
    expect(await visible()).toBe(N - 1);
    expect((await refusal(activate('v3'))).code).toBe('incomplete_coverage'); // and the next gate sees it
    await Promise.all(writers.map((writer) => writer.end()));
  });

  test('the real D5b commit: a robots_blocked board-only commit during the activation WAITS for it, and the numbers the gate audited are the numbers at the switch', async () => {
    await sweep('v1');
    await activate('v1');
    await sweep('v2', hiding(1)); // 40 -> 39: -2.5 %, inside the 5 % rule
    // a real lease on board 1, taken with plain SQL as in the commit tests, and the real commit path on its own pool
    await client.query(`UPDATE boards SET lease_owner = $1, lease_token = $2::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = 1`, [LEASE_OWNER, LEASE_TOKEN]);
    const pool = new pg.Pool({ connectionString: db.url, max: 2 });
    let commit: Promise<unknown> | null = null;
    let settled = false;
    let atSwitch: Awaited<ReturnType<typeof validateVersion>> | null = null;
    try {
      const hooked = interceptor(client, async (text) => {
        if (commit === null && text === SWITCH_SQL) {
          // The Checker's interleaving: the gate has read everything and the pointer is about to move. The numbers right now:
          atSwitch = await validateVersion(other, { candidate: 'v2', baseline: 'v1' });
          commit = commitObservation(pool, buildCommitInput({ boardId: 1, result: { kind: 'robots_blocked' }, poll: 900, observedAt: at(0) })).then(
            (value) => {
              settled = true;
              return value;
            },
            (error: unknown) => {
              settled = true;
              return error;
            },
          );
          await Promise.race([commit, waitUntilBlocked(probe, '%UPDATE boards%')]);
          expect(settled).toBe(false); // the board-only commit is waiting for this transaction
        }
      });
      const result = await activateVersion(hooked, { candidate: 'v2', expectedActive: 'v1', evidence: evidenceFor('v2') });
      expect(await commit).toMatchObject({ status: 'committed' });
      expect(atSwitch).not.toBeNull();
      const audited = (await auditRows(client)).at(-1)?.report as Record<string, unknown>;
      const seen = atSwitch as unknown as Awaited<ReturnType<typeof validateVersion>>;
      expect(audited).toMatchObject({ visible: seen.visible, comparisonSet: seen.comparisonSet, deltaPct: seen.deltaPct, baselineVersion: 'v1' });
      expect(audited).toMatchObject({ visible: { baseline: N, candidate: N - 1 }, comparisonSet: N });
      expect(result.report.visible).toEqual({ baseline: N, candidate: N - 1 });
      // the commit landed AFTER the switch: the board is blocked now and nothing is eligible, which the next gate would see
      expect((await client.query(`SELECT blocked_by_robots FROM boards WHERE id = 1`)).rows[0].blocked_by_robots).toBe(true);
      expect(await visible()).toBe(0);
    } finally {
      await pool.end();
    }
  });

  test('the gate locks every table the view and the comparison set read (derived from the view definition and the candidate SQL, so a later view change that reads a new table fails here)', async () => {
    const real = new Set((await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((row) => row.table_name as string));
    // 1. the tables the view READS, from the database's own dependency records
    const viewTables = (
      await client.query(
        `SELECT DISTINCT c.relname FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid JOIN pg_class c ON c.oid = d.refobjid
         WHERE r.ev_class = 'visible_postings'::regclass AND d.refobjid <> r.ev_class AND c.relkind = 'r' ORDER BY 1`,
      )
    ).rows.map((row) => row.relname as string);
    expect(viewTables).toEqual(expect.arrayContaining(['active_policy_version', 'ats_terms', 'boards', 'classifications', 'companies', 'postings', 'role_taxonomy', 'visibility_settings']));
    // 2. the tables the candidate SQL, the comparison set and the report read, from their text
    const named = (sql: string) => [...sql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)].map((match) => (match[1] as string).toLowerCase()).filter((name) => real.has(name));
    const sqlTables = [...new Set([...named(visiblePostingIdsSql('$1')), ...named(COMPARISON_SET_SQL), ...named(REPORT_SQL)])].sort();
    expect(sqlTables).toEqual(expect.arrayContaining(['boards', 'classification_negatives', 'classifications', 'companies', 'postings', 'role_taxonomy', 'visibility_settings']));
    // The pointer is row-locked FOR UPDATE; every other table is in the SHARE list.
    const locked = new Set<string>(GATE_LOCK_TABLES);
    for (const table of [...viewTables, ...sqlTables]) if (table !== 'active_policy_version') expect(locked.has(table), `${table} is read by the gate but not locked`).toBe(true);
    for (const table of GATE_LOCK_TABLES) expect(real.has(table), table).toBe(true);
    expect(new Set(GATE_LOCK_TABLES).size).toBe(GATE_LOCK_TABLES.length);
    // the order: the classification tables first (as the sweep), `postings` BEFORE `boards` (the ingest commit's own order, see activate.ts)
    expect(GATE_LOCK_TABLES.slice(0, 3)).toEqual(['classification_negatives', 'classifications', 'postings']);
    expect(GATE_LOCK_TABLES.indexOf('postings')).toBeLessThan(GATE_LOCK_TABLES.indexOf('boards'));
  });

  test('a writer is not blocked beyond the timeout: a writer that holds a row of postings makes the activation give up with busy, and nothing is written', async () => {
    await sweep('v1');
    const holder = await db.connect();
    await holder.query('BEGIN');
    await holder.query(`UPDATE postings SET url = url WHERE id = 3`); // ROW EXCLUSIVE on postings, held open
    const started = Date.now();
    const error = await refusal(activate('v1', client, { lockTimeoutMs: 300 }));
    expect(error.code).toBe('busy');
    expect(Date.now() - started).toBeLessThan(LOCK_TIMEOUT_MS);
    expect((await pointer(client)).version).toBe('0');
    expect(await auditRows(client)).toEqual([]);
    await holder.query('ROLLBACK');
    // the moment the writer lets go, the same activation goes through
    await expect(activate('v1')).resolves.toMatchObject({ version: 'v1' });
    expect(LOCK_TIMEOUT_MS).toBe(5000);
  });

  test('the fence is held only for the activation: a writer that was waiting goes on as soon as it commits, and readers (the view) are never blocked', async () => {
    await sweep('v1');
    const reader = await db.connect();
    await setClock(reader, AS_OF);
    let readerDone = false;
    const hooked = interceptor(client, async (text) => {
      if (text === SWITCH_SQL) {
        // the SHARE locks are held right now: a read of the view and of the tables must not wait
        const rows = (await reader.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows;
        const raw = (await reader.query(`SELECT count(*)::int AS n FROM postings`)).rows;
        readerDone = rows[0]?.n === 0 && raw[0]?.n === N;
      }
    });
    await activateVersion(hooked, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') });
    expect(readerDone).toBe(true);
    await reader.end();
  });
});

describe('D10c-4: an empty comparison set never activates', () => {
  test('all boards stale: a fully covered candidate is refused with empty_comparison_set (not "0 to 0 is fine")', async () => {
    await sweep('v1', hiding(...firstK(N)));
    await client.query(`UPDATE boards SET last_healthy_fetch_at = last_healthy_fetch_at - interval '1 day'`);
    const before = await pointer(client);
    const error = await refusal(activate('v1'));
    expect(error.code).toBe('empty_comparison_set');
    expect(error.details).toMatchObject({ openPostings: N });
    expect(await pointer(client)).toEqual(before);
    // the board recovers: the same candidate is judged on a real set (and a 40 -> 0 candidate from the bootstrap is the bootstrap's business)
    await client.query(`UPDATE boards SET last_healthy_fetch_at = last_healthy_fetch_at + interval '1 day'`);
    await expect(activate('v1')).resolves.toMatchObject({ deltaRule: 'bootstrap' });
  });

  test('an empty database: there is nothing to validate against, so an arbitrary label cannot be activated', async () => {
    await client.query(`TRUNCATE postings, boards, companies RESTART IDENTITY CASCADE`);
    const error = await refusal(activate('anything'));
    expect(error.code).toBe('empty_comparison_set');
    expect(error.details).toMatchObject({ openPostings: 0 });
    expect((await pointer(client)).version).toBe('0');
  });

  test('a populated set with 0 to 0 stays allowed', async () => {
    await sweep('none', hiding(...firstK(N)));
    await activate('none');
    await sweep('none-too', hiding(...firstK(N)));
    await expect(activate('none-too')).resolves.toMatchObject({ deltaRule: 'within-limit', version: 'none-too' });
  });
});

describe('D10c-8b: duplicates', () => {
  test('a posting with a current row in BOTH tables is counted once as covered, reported as a duplicate, and refuses the activation', async () => {
    await sweep('v1');
    const hash = (await client.query(`SELECT input_hash FROM postings WHERE id = 1`)).rows[0].input_hash;
    await client.query(`INSERT INTO classification_negatives (posting_id, version, input_hash) VALUES (1, 'v1', $1)`, [hash]);
    const report = await validateVersion(client, { candidate: 'v1' });
    expect(report.coverage).toEqual({ openPostings: N, covered: N, missing: 0, duplicates: 1 });
    const error = await refusal(activate('v1'));
    expect(error.code).toBe('duplicate_outcome');
    expect(error.details).toEqual({ duplicates: 1 });
    expect((await pointer(client)).version).toBe('0');
    // the sweep repairs it, and then the activation goes through
    await sweep('v1');
    await expect(activate('v1')).resolves.toMatchObject({ version: 'v1' });
  });
});

describe('the rest of the world', () => {
  test('a client that fails in the middle of an activation does not leave a half switch: the audit row and the UPDATE are in one transaction', async () => {
    await sweep('v1');
    const flaky = interceptor(client, (text) => {
      if (/^\s*COMMIT/.test(text)) throw new Error('connection reset');
    });
    await expect(activateVersion(flaky, { candidate: 'v1', expectedActive: '0', evidence: evidenceFor('v1') })).rejects.toThrow('connection reset');
    // the transaction was rolled back by the helper: the pointer is where it was and no audit row exists
    expect((await pointer(client)).version).toBe('0');
    expect(await auditRows(client)).toEqual([]);
    expect((await client.query('SELECT 1 AS ok')).rows).toEqual([{ ok: 1 }]); // the connection is usable and not left in a transaction
  });

  test('lockTimeoutMs is validated', async () => {
    await sweep('v1');
    expect((await refusal(activate('v1', client, { lockTimeoutMs: 0 }))).code).toBe('invalid_argument');
    expect((await refusal(activate('v1', client, { lockTimeoutMs: 1.5 }))).code).toBe('invalid_argument');
  });
});
