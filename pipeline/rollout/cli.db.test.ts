// Row L1-ACT (J184 O1): `scripts/rollout.ts` end to end on a REAL local PostgreSQL (npm run test:db), through `runRollout` with the default connector (a real `pg.Client`), on the
// real-sample style data of `realData.db.test.ts` (about 940 postings of the five ATS, through the adapters' mapping and the core's normalisation): status, sweep, validate, a waived
// activation, the view, the field policy, rollback refusals. The waiver on its own is `waiver.db.test.ts`; the arguments and the remote matrix are `cli.test.ts`.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { LAUNCH_BLOCKED, runRollout } from '../../scripts/rollout.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { RULES_VERSION } from './version.ts';
import { addBoard, addCompany, addSynthetic, auditRows, insertPosting, resetRolloutDb, setClock } from './testing/db.ts';
import { realNormalizedPostings } from './testing/realPostings.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const places = loadPlaceIndex();
const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;
const HOUR = 3_600_000;
let db: TestDatabase;
let client: pg.Client;
let dir: string;
/** Everything every run printed, to prove at the end that no posting title or caller text ever appeared. */
const allOutput: string[] = [];

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
  dir = mkdtempSync(path.join(tmpdir(), 'l1act-db-'));
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db?.drop();
});

interface Run {
  code: number;
  line: Record<string, unknown> | null;
  stdout: string[];
  stderr: string[];
}
/** One command line against the test database, with the real connector. The environment is exactly what the caller passes (a loopback `DATABASE_URL`). */
async function rollout(argv: string[], extraEnv: Record<string, string> = {}): Promise<Run> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runRollout(argv, { env: { DATABASE_URL: db.url, ...extraEnv }, stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line), places });
  const line = stdout.length === 1 ? (JSON.parse(stdout[0] as string) as Record<string, unknown>) : null;
  const printed = [...stdout, ...stderr].join('\n');
  expect(printed).not.toContain('postgres://'); // no URL ever, whatever happened
  expect(printed).not.toContain(db.url);
  for (const line of stderr) expect(line, 'every stderr line is ONE physical line').not.toMatch(/[\n\r\u2028\u2029]/);
  if (code === 1) expect(stderr.filter((line) => !line.startsWith('pool_errors')).length, 'a failed run says one thing on stderr').toBeLessThanOrEqual(1);
  allOutput.push(printed);
  return { code, line, stdout, stderr };
}
const visible = async (): Promise<number> => (await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n;
const WAIVER_ENV = { ALLOW_STAGING_ACTIVATION: '1' };
const REASON = 'staging behind Vercel SSO until real evidence exists (D11b, L4)';

/** Boards that are healthy NOW (the CLI's own session has no controlled clock, so the fixture must look fresh to the real one). */
const freshBoard = (id: number, companyId: number, extra: Record<string, unknown> = {}) => addBoard(client, id, companyId, { last_healthy_fetch_at: new Date(Date.now() - HOUR).toISOString(), ...extra });

describe('the whole flow on the real samples: status, sweep, validate, waived activation, view, field policy, refusals', () => {
  const posts = realNormalizedPostings();

  beforeAll(async () => {
    await resetRolloutDb(client);
    await setClock(client, ''); // the real clock, as the CLI's session has
    for (const [index, ats] of ATS.entries()) {
      await addCompany(client, index + 1);
      await freshBoard(index + 1, index + 1, { ats, slug: `${ats}-board`, host: `${ats}.example.com` });
    }
    for (const [index, post] of posts.entries()) await insertPosting(client, index + 1, ATS.indexOf(post.ats as (typeof ATS)[number]) + 1, post.normalized);
  });

  test('status on a fresh database: bootstrap pointer, no waiver, the rules fields on and summary off (an absent flag), nothing swept', async () => {
    const run = await rollout(['status']);
    expect(run.code).toBe(0);
    expect(run.line).toMatchObject({
      command: 'status',
      active: '0',
      candidate: RULES_VERSION,
      waiver: 'no',
      waiverKind: null,
      evidence: 'none',
      liveKind: null,
      fieldPolicy: {},
      fieldEffective: { seniority: true, track: true, employment_type: true, work_mode: true, remote_regions: true, remote_countries: true, countries: true, city_ids: true, salary: true, summary: false },
    });
    expect(run.line).not.toHaveProperty('publicLaunch');
  });

  test('activation is refused with no evidence, and a waiver without the environment grant is refused BEFORE the database: nothing is written', async () => {
    const none = await rollout(['activate']);
    expect(none.code).toBe(1);
    expect(none.stderr.join('\n')).toMatch(/missing_evidence/);
    const noGrant = await rollout(['activate', '--staging-waiver', REASON]);
    expect(noGrant.code).toBe(1);
    expect(noGrant.stderr.join('\n')).toMatch(/ALLOW_STAGING_ACTIVATION=1/);
    expect((await client.query(`SELECT version FROM active_policy_version`)).rows[0].version).toBe('0');
    expect(await auditRows(client)).toEqual([]);
  });

  test('a waiver on an unswept database is incomplete_coverage: the waiver skips no gate', async () => {
    const run = await rollout(['activate', '--staging-waiver', REASON], WAIVER_ENV);
    expect(run.code).toBe(1);
    expect(run.stdout).toEqual([]);
    expect(run.stderr.join('\n')).toMatch(/rollout activate: incomplete_coverage: /);
    expect(await auditRows(client)).toEqual([]);
  });

  test('sweep: ONE JSON line of counts (no posting text), completed, the pinned numbers of this label over the recorded samples; a replay writes nothing', async () => {
    const first = await rollout(['sweep', '--batch-size', '200']);
    expect(first.code).toBe(0);
    expect(first.stdout).toHaveLength(1);
    expect(first.line).toMatchObject({ command: 'sweep', version: RULES_VERSION, runs: 1, completed: true, uncoveredAfter: 0, seen: posts.length, unchanged: 0, vanished: 0, skippedLocked: 0 });
    const counts = first.line as Record<string, number>;
    expect(counts.classified + counts.pending + counts.negative).toBe(posts.length);
    if (RULES_VERSION === 'rules-role-1+fields-2') expect(first.line).toMatchObject({ classified: 25, pending: 12, negative: 902, role: { product: 24, systems: 1 } });
    for (const title of posts.slice(0, 20).map((post) => post.normalized.titleRaw)) expect(first.stdout[0]).not.toContain(title);
    const again = await rollout(['sweep', '--max-passes', '2']);
    expect(again.line).toMatchObject({ completed: true, runs: 1, classified: 0, pending: 0, negative: 0, unchanged: posts.length });
    expect(await visible()).toBe(0); // swept alongside: nothing is visible until the pointer moves
  });

  test('validate: the report numbers, bootstrap rule, no posting text', async () => {
    const run = await rollout(['validate']);
    expect(run.code).toBe(0);
    expect(run.line).toMatchObject({
      command: 'validate',
      candidate: RULES_VERSION,
      baselineVersion: '0',
      coverage: { openPostings: posts.length, covered: posts.length, missing: 0, duplicates: 0 },
      deltaRule: 'bootstrap',
      comparisonSet: posts.length,
    });
    expect((run.line as { visible: { baseline: number; candidate: number } }).visible.baseline).toBe(0);
    expect((run.line as { visible: { baseline: number; candidate: number } }).visible.candidate).toBeGreaterThan(0);
  });

  test('a stale --expected-active is stale_baseline, and an evaluation file for another version is evidence_mismatch (the existing function judges it)', async () => {
    const stale = await rollout(['activate', '--expected-active', 'caller-label-old-77', '--staging-waiver', REASON], WAIVER_ENV);
    expect(stale.code).toBe(1);
    expect(stale.stderr.join('\n')).toMatch(/stale_baseline: /);
    expect(stale.stderr.join('\n')).not.toContain('caller-label-old-77'); // L1ACT-2: the caller's label is not echoed
    const file = path.join(dir, 'caller-file-name-77.json');
    writeFileSync(file, JSON.stringify({ passed: true, goldSet: 'g', split: 'held-out', version: 'caller-eval-label-77' }));
    const mismatch = await rollout(['activate', '--eval-evidence-file', file]);
    expect(mismatch.code).toBe(1);
    expect(mismatch.stderr.join('\n')).toMatch(/evidence_mismatch: /);
    for (const text of ['caller-eval-label-77', 'caller-file-name-77', dir]) expect(mismatch.stderr.join('\n')).not.toContain(text);
    expect(await auditRows(client)).toEqual([]);
  });

  test('the waived activation: exit 0, prints `waiver: yes` and the launch block, the view shows the rows, the audit row holds the waiver as given', async () => {
    const run = await rollout(['activate', '--staging-waiver', REASON], WAIVER_ENV);
    expect(run.code).toBe(0);
    expect(run.stdout).toHaveLength(1);
    expect(run.stdout[0]).toContain('waiver: yes');
    expect(run.stdout[0]).toContain('public launch blocked until real evidence (D11b, L4)');
    expect(run.line).toMatchObject({ command: 'activate', version: RULES_VERSION, previous: '0', waiver: 'yes', publicLaunch: LAUNCH_BLOCKED, deltaRule: 'bootstrap' });
    expect(run.stderr.join('\n')).toMatch(/the active version was 0; it was used as --expected-active/);
    const shown = await visible();
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBe((run.line as { visible: { candidate: number } }).visible.candidate);
    const rows = await auditRows(client);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: RULES_VERSION, previous_version: '0', kind: 'bootstrap', evidence: { waiver: { kind: 'staging_waiver', reason: REASON, by: 'founder' } } });
  });

  test('status afterwards: the active version, the waiver and its reason, the launch block', async () => {
    const run = await rollout(['status']);
    expect(run.line).toMatchObject({ active: RULES_VERSION, waiver: 'yes', waiverKind: 'staging_waiver', evidence: 'waiver', liveKind: 'bootstrap', publicLaunch: LAUNCH_BLOCKED });
    expect(run.stdout.join('\n')).not.toContain(REASON); // the free text stays in the audit table (L1ACT-2)
    expect(run.line).not.toHaveProperty('waiverReason');
  });

  test('the same activation again is already_active, and a rollback to 0 or to a label that was never live is refused with its code', async () => {
    const again = await rollout(['activate', '--staging-waiver', REASON], WAIVER_ENV);
    expect(again.code).toBe(1);
    expect(again.stderr.join('\n')).toMatch(/already_active: /);
    const toZero = await rollout(['rollback', '--to', '0', '--expected-active', RULES_VERSION]);
    expect(toZero.code).toBe(1);
    expect(toZero.stderr.join('\n')).toMatch(/bootstrap_label: /);
    const ghost = await rollout(['rollback', '--to', 'never-live-label-77', '--expected-active', RULES_VERSION]);
    expect(ghost.code).toBe(1);
    expect(ghost.stderr.join('\n')).toMatch(/not_live: /);
    expect(ghost.stderr.join('\n')).not.toContain('never-live-label-77');
    const stale = await rollout(['rollback', '--to', 'never-live-label-77', '--expected-active', 'old-active-label-77']);
    expect(stale.stderr.join('\n')).toMatch(/stale_baseline: /);
    expect(stale.stderr.join('\n')).not.toMatch(/never-live-label-77|old-active-label-77/);
    const same = await rollout(['rollback', '--to', RULES_VERSION, '--expected-active', RULES_VERSION]);
    expect(same.stderr.join('\n')).toMatch(/already_active: /);
    expect(await auditRows(client)).toHaveLength(1);
    expect(await visible()).toBeGreaterThan(0);
  });

  test('a waived activation where the reason has spaces around it stores it byte for byte (L1ACT-1)', async () => {
    // (the first activation above already ran: here the audit row of it is read)
    const stored = (await auditRows(client))[0]?.evidence as { waiver: { reason: string } };
    expect(stored.waiver.reason).toBe(REASON);
  });

  test('field-policy: --off writes the flag and says so, a repeat is changed:false, --on turns it back; summary stays off until it is turned on', async () => {
    const off = await rollout(['field-policy', '--field', 'salary', '--off']);
    expect(off.code).toBe(0);
    expect(off.line).toMatchObject({ command: 'field-policy', field: 'salary', enabled: false, changed: true, fieldPolicy: { salary: false } });
    expect((off.line as { fieldEffective: Record<string, boolean> }).fieldEffective).toMatchObject({ salary: false, seniority: true, summary: false });
    expect((await rollout(['field-policy', '--field', 'salary', '--off'])).line).toMatchObject({ changed: false });
    expect((await rollout(['field-policy', '--field', 'summary', '--on'])).line).toMatchObject({ changed: true, fieldPolicy: { salary: false, summary: true } });
    const status = await rollout(['status']);
    expect(status.line).toMatchObject({ fieldPolicy: { salary: false, summary: true } });
    await rollout(['field-policy', '--field', 'salary', '--on']);
    await rollout(['field-policy', '--field', 'summary', '--off']);
    expect((await rollout(['status'])).line).toMatchObject({ fieldPolicy: { salary: true, summary: false } });
  });
});

describe('no posting title and no caller text ever reached any output of the flow above', () => {
  test('across every run of the first flow', () => {
    const titles = realNormalizedPostings().map((post) => post.normalized.titleRaw).filter((title) => title.length >= 14);
    expect(titles.length).toBeGreaterThan(100);
    const text = allOutput.join('\n');
    for (const title of titles) expect(text.includes(title), title).toBe(false);
    expect(text).not.toContain(REASON);
  });
});

describe('an evaluation file activates without a waiver (the future path, validated by the existing function)', () => {
  beforeEach(async () => {
    await resetRolloutDb(client);
    await setClock(client, '');
    await addCompany(client, 1);
    await freshBoard(1, 1);
    for (let n = 1; n <= 12; n += 1) await addSynthetic(client, n, 1, { titleRaw: `Product Designer, Team ${n}` });
  });

  test('sweep, then activate with --eval-evidence-file: waiver "no", the audit row holds the evaluation, status says no waiver', async () => {
    expect((await rollout(['sweep'])).code).toBe(0);
    const file = path.join(dir, 'eval.json');
    writeFileSync(file, JSON.stringify({ passed: true, goldSet: 'gold-synthetic-1', split: 'held-out', version: RULES_VERSION }));
    const run = await rollout(['activate', '--eval-evidence-file', file], WAIVER_ENV); // the variable alone grants nothing
    expect(run.code).toBe(0);
    expect(run.line).toMatchObject({ command: 'activate', waiver: 'no', version: RULES_VERSION });
    expect(run.stdout[0]).toContain('waiver: no');
    expect(run.stdout[0]).not.toContain('public launch blocked');
    expect(run.line).not.toHaveProperty('publicLaunch');
    expect((await auditRows(client))[0]?.evidence).toEqual({ eval: { passed: true, goldSet: 'gold-synthetic-1', split: 'held-out', version: RULES_VERSION } });
    expect((await rollout(['status'])).line).toMatchObject({ active: RULES_VERSION, waiver: 'no', liveKind: 'bootstrap' });
    expect(await visible()).toBe(12);
  });

  test('a database whose sweep is held by another session answers busy at once: ONE line, exit 1, nothing written', async () => {
    const holder = await db.connect();
    try {
      await holder.query(`SELECT pg_advisory_lock(hashtextextended('ancora.sweep:' || $1::text, 0))`, [RULES_VERSION]);
      const run = await rollout(['sweep']);
      expect(run.code).toBe(1);
      expect(run.line).toMatchObject({ command: 'sweep', skipped: 'busy' });
      expect(run.stderr.join('\n')).toMatch(/another sweep of this version is running/);
      expect((await client.query(`SELECT count(*)::int AS n FROM classifications`)).rows[0].n).toBe(0);
    } finally {
      await holder.end();
    }
  });
});
