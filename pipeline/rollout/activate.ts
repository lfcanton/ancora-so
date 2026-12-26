/**
 * `activateVersion`, `rollbackVersion`, `setFieldPolicy` (row D10c, contract C6, AC-Q3, AC-Q6): the only writers of `active_policy_version` after
 * its seed. Each is ONE transaction that first `SELECT ... FOR UPDATE`s the single pointer row, so two of them never interleave: the second waits for
 * the first to commit and then reads what the first wrote. A refusal is a typed `RolloutError` thrown BEFORE anything is written (the transaction
 * is rolled back untouched). Nothing here rewrites a classification: currentness is DERIVED from the pointer (D1a-1), so activation and rollback
 * are O(1) and atomic.
 *
 * THE POLICY (settled in the D10c fix round): a version flips only on facts that are still true at commit.
 *   - ONE BASELINE, ONE WINNER (D10c-2). `expectedActive` is REQUIRED: the label the caller validated against (`validateVersion` returns it as `baselineVersion`).
 *     Under the pointer lock a pointer that holds another label gives `stale_baseline` and writes nothing, so two requests that were both validated against v1 can
 *     never both succeed (v1 to v2 to v3). The evidence is bound to the candidate: `evidence.eval.version === candidate`.
 *   - THE GATE IS FENCED THROUGH THE COMMIT (D10c-1). After the pointer lock the transaction takes `LOCK TABLE <GATE_LOCK_TABLES> IN SHARE MODE` (with `SET LOCAL
 *     lock_timeout`, `LOCK_TIMEOUT_MS`): every writer of EVERY table the gate reads waits until this transaction ends, while readers and the view are unaffected.
 *     That is the three tables of the answers (`classification_negatives`, `classifications`, `postings`) AND every table `visible_postings` and the comparison set
 *     read (`boards`, `companies`, `ats_terms`, `role_taxonomy`, `visibility_settings`; the pointer is row-locked): a board-only ingest commit (robots_blocked, tier,
 *     last_healthy_fetch_at) changes eligibility and so the delta. `activate.db.test.ts` derives the view's tables from `pg_depend` and the candidate SQL's tables
 *     from its text, so a later view change that reads a new table fails a test until the list follows. Only then are coverage, the comparison set and the delta
 *     computed, and the pointer written, so nothing the gate read can change between the gate and the switch. A lock that is not granted in time is a typed `busy`
 *     error with nothing written.
 *     HOW LONG INGEST WAITS. An ingest commit (or a claim) that touches one of these tables waits for the activation's DURATION once the activation holds the locks:
 *     the gate's own queries and one UPDATE, measured at about half a second on 99,534 postings (README of this row). The `lock_timeout` bounds how long the activation
 *     waits to GET the locks, not how long it holds them; while it waits (at most `LOCK_TIMEOUT_MS`) a SHARE request queues in front of newer writers, so ingest
 *     commits that arrive during that wait queue behind it for the same bounded time. Activation is rare and manual (after a validated sweep), so this is accepted.
 *     LOCK ORDER: pointer row, then the tables in `GATE_LOCK_TABLES` order. It is NOT alphabetical on purpose: the ingest commit takes `boards` (ROW SHARE, the board
 *     `FOR UPDATE`), then `postings` (ROW EXCLUSIVE), then `boards` again (ROW EXCLUSIVE, the board update). A SHARE lock on `boards` taken BEFORE `postings` would
 *     cross that order (activation holds `boards`, waits for `postings`; ingest holds `postings`, waits for `boards`: a deadlock Postgres could resolve against the
 *     ingest). With `postings` first and `boards` after, an activation that holds `postings` waits for `boards` only behind an ingest that has finished its posting
 *     writes, and that ingest needs nothing the activation holds. The classification tables come first, as in the sweep, which takes them in ROW EXCLUSIVE mode in the same
 *     order before any row lock. The ingest commit never touches the pointer or the classification tables. A rare cycle that remains would be broken by Postgres
 *     (40P01) and is mapped to `busy`.
 *   - ROLLBACK ONLY TO A LABEL THAT WAS LIVE (D10c-3). `policy_activations` is the append-only audit trail (one row per switch, written in the pointer's own
 *     transaction, with the evidence as given and the numbers the decision read). A rollback target needs an earlier `bootstrap` or `activate` row; a label that was
 *     only staged is not one, and `'0'` never is. The delta exemption of a rollback stays (it is the escape hatch), the coverage requirement stays.
 *   - AN EMPTY COMPARISON SET NEVER ACTIVATES (D10c-4), the bootstrap case included: activation happens after the first healthy ingest. A populated set with 0 to 0
 *     is allowed. A rollback is exempt from this one (and from the delta) but still needs 100 % coverage.
 *
 *   - THE STAGING WAIVER IS AN EVIDENCE KIND, NOT A LOOPHOLE (row L1-ACT, J184 O1, context J178). `evidence.waiver = { kind: 'staging_waiver', reason, by: 'founder' }` replaces
 *     `evidence.eval` ONLY, and only when the caller passes `allowStagingWaiver: true` (the CLI grants it under `ALLOW_STAGING_ACTIVATION=1` and an explicit flag, nothing else
 *     does). Without the option a waiver is `missing_evidence`, exactly like no evidence. A waiver NEVER skips another gate: coverage, duplicates, the empty comparison set,
 *     the 5 % delta (waived only when the active version is the bootstrap '0', as for an evaluation), the lock fence and `expectedActive` all run as before. The evidence is stored
 *     as given in `policy_activations.evidence`, so the audit trail shows the waiver and the `kind` column keeps its three values. A waiver and an evaluation together are ambiguous
 *     and refused (`invalid_argument`). The staging activation does NOT open the public launch: that stays blocked until real evidence (D11b, L4) or a rollback.
 *
 * WHAT A READER MUST WATCH (D14a snapshot builder, D15a): ONE value, `active_policy_version.activated_at`. It changes on activation, on rollback AND on
 * every change of `field_policy` (the same UPDATE sets both; `field_policy` has no timestamp of its own), and it is written with `clock_timestamp()`
 * while the row lock is held, so it is strictly increasing across writers. A snapshot built under an older `activated_at` than the pointer now holds
 * is stale and must be rebuilt (compare it at MICROSECOND precision, as text or with SQL: a JS `Date` keeps milliseconds, so two writes in one millisecond look
 * equal; C6: "triggers a rebuild so snapshots drop the field to Not stated within one run"). A no-op write (a field policy that already has the value, a refused
 * activation) changes nothing and does NOT move it.
 *
 * A client that is NOT in a transaction. Postgres keeps the whole of it inside; a throw rolls back.
 */
import { RolloutError } from './errors.ts';
import { isFieldPolicyField } from './fieldPolicy.ts';
import { buildReport, type DeltaRule, type ValidationReport } from './validate.ts';
import { BOOTSTRAP_VERSION, MAX_VISIBLE_DELTA, type RolloutClient } from './types.ts';

/** How long an activation waits for the table locks (and for the pointer row) before it gives up with `busy`. */
export const LOCK_TIMEOUT_MS = 5000;

/** The longest reason a waiver may carry (characters). */
export const MAX_WAIVER_REASON = 300;

/** The one waiver kind: a staging activation behind the site's SSO, with the public launch still blocked (J184 O1). */
export interface StagingWaiver {
  readonly kind: 'staging_waiver';
  /** Why, in the founder's words: non-empty text up to `MAX_WAIVER_REASON` characters. */
  readonly reason: string;
  readonly by: 'founder';
}

/**
 * The evaluation evidence an activation needs (AC-Q3): the paired held-out evaluation of D11b passed, on THIS candidate. The harness does not exist yet (D11b), so in
 * production no real activation can happen until it does: BY DESIGN. Tests pass a synthetic object.
 */
export interface ActivationEvidence {
  /** A staging waiver (J184 O1): accepted INSTEAD of `eval`, only with the `allowStagingWaiver` option. */
  readonly waiver?: StagingWaiver;
  readonly eval?: {
    readonly passed: boolean;
    /** The id of the gold set (D11a) the evaluation ran on. */
    readonly goldSet: string;
    readonly split: 'held-out';
    /** The version the evaluation measured: it must be the candidate. */
    readonly version: string;
    readonly [detail: string]: unknown;
  };
}

export interface ActivationResult {
  /** The version the pointer held before: the rollback target (and `expectedActive`). */
  readonly previous: string;
  readonly version: string;
  readonly activatedAt: Date;
  readonly report: ValidationReport;
  /** True when the activation went through on a staging waiver instead of the held-out evaluation. */
  readonly waived: boolean;
  /** Which delta rule applied: `bootstrap` (nothing was ever visible, so the 5 % rule does not apply) or `within-limit`. */
  readonly deltaRule: DeltaRule;
}

export interface RollbackResult {
  readonly previous: string;
  readonly version: string;
  readonly activatedAt: Date;
  readonly report: ValidationReport;
}

export interface FieldPolicyResult {
  readonly field: string;
  readonly enabled: boolean;
  /** False when the flag already had the value: nothing was written and `activated_at` did not move. */
  readonly changed: boolean;
  readonly activatedAt: Date;
}

export const LOCK_POINTER_SQL = `SELECT version, field_policy, activated_at FROM active_policy_version FOR UPDATE`;
/** The fence of the gate: every writer of what the gate reads waits for this transaction. Alphabetical order, see the header. */
export const GATE_LOCK_TABLES = ['classification_negatives', 'classifications', 'postings', 'boards', 'companies', 'ats_terms', 'role_taxonomy', 'visibility_settings'] as const;
export const LOCK_GATE_TABLES_SQL = `LOCK TABLE ${GATE_LOCK_TABLES.join(', ')} IN SHARE MODE`;
/**
 * THE WRITE of a switch: the pointer UPDATE and the audit row in ONE statement, so the audit row carries the very instant the pointer got (`clock_timestamp()` once)
 * and the two cannot disagree. `$1` the label switched to, `$2` the one it replaces, `$3` the kind, `$4` the evidence (or null), `$5` the numbers the decision read.
 */
export const SWITCH_SQL = `
  WITH switched AS (UPDATE active_policy_version SET version = $1::text, activated_at = clock_timestamp() RETURNING activated_at)
  INSERT INTO policy_activations (version, previous_version, kind, evidence, report, activated_at)
  SELECT $1::text, $2::text, $3::text, $4::jsonb, $5::jsonb, switched.activated_at FROM switched
  RETURNING activated_at`;
export const WAS_LIVE_SQL = `SELECT 1 FROM policy_activations WHERE version = $1::text AND kind IN ('bootstrap', 'activate') LIMIT 1`;
export const SET_FIELD_SQL = `
  UPDATE active_policy_version
  SET field_policy = field_policy || jsonb_build_object($1::text, $2::boolean), activated_at = clock_timestamp()
  WHERE (field_policy ->> $1::text)::boolean IS DISTINCT FROM $2::boolean
  RETURNING activated_at`;

const sqlState = (error: unknown): string | undefined => (typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined);

async function inTransaction<T>(client: RolloutClient, lockTimeoutMs: number, work: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    // `SET LOCAL` cannot take a parameter: the value is a validated integer.
    await client.query(`SET LOCAL lock_timeout = ${Math.trunc(lockTimeoutMs)}`);
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    // 55P03 lock_not_available (lock_timeout) and 40P01 deadlock_detected: nothing was written, the caller may try again.
    const code = sqlState(error);
    if (code === '55P03' || code === '40P01') throw new RolloutError('busy', `the table locks of the switch were not granted (SQLSTATE ${code}): nothing was written, try again`, { sqlState: code });
    throw error;
  }
}

const label = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || value === '') throw new RolloutError('invalid_argument', `${what} must be a non-empty version label`);
  return value;
};

const timeoutOf = (value: number | undefined): number => {
  const ms = value ?? LOCK_TIMEOUT_MS;
  if (!Number.isInteger(ms) || ms < 1 || ms > 600_000) throw new RolloutError('invalid_argument', 'lockTimeoutMs must be an integer number of milliseconds from 1 to 600000');
  return ms;
};

/**
 * ONE validator of a waiver reason, for the library AND the command line (L1ACT-5): a text of 1 to `MAX_WAIVER_REASON` characters that is not blank and holds no control character
 * (C0, DEL, C1) and no line or paragraph separator, so it is ONE line wherever it is shown. It never alters the text: a reason with spaces around it is valid and is stored as written.
 * Returns the problem, or null when the reason is fine.
 */
export function waiverReasonProblem(reason: unknown): 'not_text' | 'blank' | 'too_long' | 'control_characters' | null {
  if (typeof reason !== 'string') return 'not_text';
  if (reason.trim() === '') return 'blank';
  if (reason.length > MAX_WAIVER_REASON) return 'too_long';
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(reason)) return 'control_characters';
  return null;
}

const MALFORMED = 'the evidence must be plain JSON data: own, enumerable, data properties of plain objects, arrays, strings, finite numbers, booleans and null';
const malformed = (): RolloutError => new RolloutError('missing_evidence', MALFORMED);

/**
 * A strict, DEEP copy of a JSON-like value (L1ACT-1): only OWN, enumerable DATA properties of plain objects (prototype `Object.prototype` or null) and arrays, strings, finite numbers,
 * booleans and null. A getter, an inherited property, a symbol key, a class instance, a Date, a function, `undefined`, a BigInt or NaN is refused, so nothing that passes the check can
 * vanish or change between the check and the audit row. The copy is built from the property DESCRIPTORS (never through `get`, so a Proxy's `get` trap cannot change what is stored).
 */
function strictCopy(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw malformed();
    return value;
  }
  if (typeof value !== 'object' || depth > 6) throw malformed();
  const keys = Reflect.ownKeys(value);
  const dataOf = (key: string | symbol): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) throw malformed();
    return strictCopy(descriptor.value, depth + 1);
  };
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || keys.length !== value.length + 1) throw malformed();
    return Array.from({ length: value.length }, (_, index) => dataOf(String(index)));
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw malformed();
  const copy: Record<string, unknown> = {};
  for (const key of keys) {
    if (typeof key !== 'string') throw malformed();
    // defineProperty, not assignment: a key named `__proto__` is data here, never a prototype change.
    Object.defineProperty(copy, key, { value: dataOf(key), enumerable: true, writable: true, configurable: true });
  }
  return copy;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What the evidence allows and what will be STORED. */
export interface CheckedEvidence {
  readonly waived: boolean;
  /** The value written to `policy_activations.evidence`: built from the validated copy only (a waiver as `{ kind, reason, by }`, field by field). */
  readonly stored: { readonly eval: NonNullable<ActivationEvidence['eval']> } | { readonly waiver: StagingWaiver };
}

/**
 * What the evidence allows: the held-out evaluation of D11b (as before), or a staging waiver when, and only when, `allowStagingWaiver` is the boolean true. Throws a typed error
 * BEFORE anything is read or written. It never echoes the reason text or a caller's version label. The result's `stored` is the ONLY thing an activation may write as evidence.
 */
export function checkEvidence(evidence: ActivationEvidence | undefined, candidate: string, allowStagingWaiver?: boolean): CheckedEvidence {
  const copy = strictCopy(evidence ?? {});
  if (!isRecord(copy)) throw malformed();
  const unknownKeys = Object.keys(copy).filter((key) => key !== 'eval' && key !== 'waiver');
  if (unknownKeys.length > 0) throw new RolloutError('missing_evidence', 'the evidence holds only an evaluation (eval) or a staging waiver (waiver) and nothing else');
  if (Object.hasOwn(copy, 'waiver')) {
    if (allowStagingWaiver !== true) {
      throw new RolloutError('missing_evidence', 'a staging waiver is refused here: this caller did not allow one (allowStagingWaiver). Activation needs evidence.eval = { passed: true, goldSet: <id>, split: "held-out", version: <candidate> }');
    }
    const waiver = copy.waiver;
    const keys = isRecord(waiver) ? Object.keys(waiver).sort() : [];
    const valid = isRecord(waiver) && keys.length === 3 && keys.join(',') === 'by,kind,reason' && waiver.kind === 'staging_waiver' && waiver.by === 'founder' && waiverReasonProblem(waiver.reason) === null;
    if (!valid) {
      throw new RolloutError('missing_evidence', `a staging waiver is { kind: "staging_waiver", reason: <one line of text, 1 to ${MAX_WAIVER_REASON} characters>, by: "founder" } and nothing else`);
    }
    if (Object.hasOwn(copy, 'eval')) throw new RolloutError('invalid_argument', 'the evidence holds both a staging waiver and an evaluation: give one of them');
    const checked = waiver as Record<string, unknown>;
    return { waived: true, stored: { waiver: { kind: 'staging_waiver', reason: checked.reason as string, by: 'founder' } } };
  }
  const evaluation = copy.eval;
  const ok = isRecord(evaluation) && evaluation.passed === true && typeof evaluation.goldSet === 'string' && evaluation.goldSet !== '' && evaluation.split === 'held-out';
  if (!ok) throw new RolloutError('missing_evidence', 'activation needs evidence.eval = { passed: true, goldSet: <id>, split: "held-out", version: <candidate> } (the held-out evaluation of D11b, AC-Q3)');
  if (evaluation.version !== candidate) throw new RolloutError('evidence_mismatch', 'the evidence was not produced for the candidate version', { evidenceVersion: evaluation.version, candidate });
  return { waived: false, stored: { eval: evaluation as NonNullable<ActivationEvidence['eval']> } };
}

/** The numbers the decision read, as the audit row keeps them. */
const reportNumbers = (report: ValidationReport): Record<string, unknown> => ({
  baselineVersion: report.baselineVersion,
  coverage: report.coverage,
  classes: report.classes,
  visible: report.visible,
  comparisonSet: report.comparisonSet,
  delta: report.delta,
  deltaPct: report.deltaPct,
  deltaRule: report.deltaRule,
});

async function lockPointer(client: RolloutClient, expectedActive: string): Promise<{ version: string }> {
  const locked = (await client.query(LOCK_POINTER_SQL)).rows[0] as { version: string } | undefined;
  if (locked === undefined) throw new RolloutError('invalid_argument', 'active_policy_version has no row');
  if (locked.version !== expectedActive) {
    throw new RolloutError('stale_baseline', 'the active version is not the one the caller validated against: another switch happened since the validation, validate again', { expectedActive, active: locked.version });
  }
  return locked;
}

export async function activateVersion(
  client: RolloutClient,
  options: { candidate: string; expectedActive: string; evidence?: ActivationEvidence; /** Accept `evidence.waiver` (J184 O1). Only the staging CLI sets it. */ allowStagingWaiver?: boolean; lockTimeoutMs?: number },
): Promise<ActivationResult> {
  const candidate = label(options?.candidate, 'candidate');
  const expectedActive = label(options?.expectedActive, 'expectedActive');
  const lockTimeoutMs = timeoutOf(options.lockTimeoutMs);
  if (candidate === BOOTSTRAP_VERSION) throw new RolloutError('bootstrap_label', `the bootstrap label '${BOOTSTRAP_VERSION}' is the state before any version, never a candidate`);
  const checked = checkEvidence(options.evidence, candidate, options.allowStagingWaiver);
  return inTransaction(client, lockTimeoutMs, async () => {
    const locked = await lockPointer(client, expectedActive);
    if (locked.version === candidate) throw new RolloutError('already_active', 'the candidate version is already the active one: a no-op is an error', { version: candidate });
    // The fence: from here to the COMMIT no writer of postings or classifications gets in, so every number below is still true when the pointer moves.
    await client.query(LOCK_GATE_TABLES_SQL);
    const report = await buildReport(client, candidate, locked.version);
    if (report.coverage.missing !== 0) {
      throw new RolloutError('incomplete_coverage', `${report.coverage.missing} open posting(s) have no current answer of the candidate version: sweep it first`, { missing: report.coverage.missing, openPostings: report.coverage.openPostings });
    }
    if (report.coverage.duplicates !== 0) {
      throw new RolloutError('duplicate_outcome', `${report.coverage.duplicates} open posting(s) have a current answer of the candidate version in BOTH tables: sweep it again to repair them`, { duplicates: report.coverage.duplicates });
    }
    if (report.comparisonSet === 0) {
      throw new RolloutError('empty_comparison_set', 'no open posting sits on a board that satisfies the view\'s board conditions: there is nothing to validate a delta against (activate after the first healthy ingest)', { openPostings: report.coverage.openPostings });
    }
    if (report.deltaRule === 'exceeds-limit') {
      throw new RolloutError('delta_too_large', `the visible count would move by ${(report.deltaPct * 100).toFixed(2)} % (${report.visible.baseline} -> ${report.visible.candidate}), above the ${MAX_VISIBLE_DELTA * 100} % limit (the 5 % rule applies: the active version is ${locked.version}, not the bootstrap)`, {
        deltaPct: report.deltaPct,
        baseline: report.visible.baseline,
        candidate: report.visible.candidate,
        deltaRule: report.deltaRule,
      });
    }
    const kind = locked.version === BOOTSTRAP_VERSION ? 'bootstrap' : 'activate';
    const updated = (await client.query(SWITCH_SQL, [candidate, locked.version, kind, JSON.stringify(checked.stored), JSON.stringify(reportNumbers(report))])).rows[0] as { activated_at: Date };
    return { previous: locked.version, version: candidate, activatedAt: updated.activated_at, report, waived: checked.waived, deltaRule: report.deltaRule };
  });
}

export async function rollbackVersion(client: RolloutClient, options: { to: string; expectedActive: string; lockTimeoutMs?: number }): Promise<RollbackResult> {
  const to = label(options?.to, 'to');
  const expectedActive = label(options?.expectedActive, 'expectedActive');
  const lockTimeoutMs = timeoutOf(options.lockTimeoutMs);
  if (to === BOOTSTRAP_VERSION) throw new RolloutError('bootstrap_label', `the bootstrap label '${BOOTSTRAP_VERSION}' is not a version to roll back to (hide a family with role_taxonomy.enabled instead)`);
  return inTransaction(client, lockTimeoutMs, async () => {
    const locked = await lockPointer(client, expectedActive);
    if (locked.version === to) throw new RolloutError('already_active', 'the target version is already the active one', { version: to });
    // Only a label that was LIVE: an earlier bootstrap or activation row. A label that was only staged (swept, never activated) has none.
    if ((await client.query(WAS_LIVE_SQL, [to])).rows.length === 0) throw new RolloutError('not_live', 'the target version was never the active version: a rollback only goes back to a label that was live', { to });
    await client.query(LOCK_GATE_TABLES_SQL);
    const report = await buildReport(client, to, locked.version);
    // A rollback is the escape hatch: NO delta rule and no empty-set rule. It still needs the target to answer for every open posting, or some of them would vanish.
    if (report.coverage.missing !== 0) {
      throw new RolloutError('incomplete_coverage', `${report.coverage.missing} open posting(s) have no current answer of the target version: it cannot be the active version`, { missing: report.coverage.missing });
    }
    const updated = (await client.query(SWITCH_SQL, [to, locked.version, 'rollback', null, JSON.stringify(reportNumbers(report))])).rows[0] as { activated_at: Date };
    return { previous: locked.version, version: to, activatedAt: updated.activated_at, report };
  });
}

export async function setFieldPolicy(client: RolloutClient, options: { field: string; enabled: boolean; lockTimeoutMs?: number }): Promise<FieldPolicyResult> {
  const { field, enabled } = options ?? ({} as never);
  if (!isFieldPolicyField(field)) throw new RolloutError('unknown_field', 'that is not a field with a policy', { field });
  if (typeof enabled !== 'boolean') throw new RolloutError('invalid_argument', 'enabled must be a boolean');
  const lockTimeoutMs = timeoutOf(options.lockTimeoutMs);
  return inTransaction(client, lockTimeoutMs, async () => {
    const locked = (await client.query(LOCK_POINTER_SQL)).rows[0] as { activated_at: Date } | undefined;
    if (locked === undefined) throw new RolloutError('invalid_argument', 'active_policy_version has no row');
    const updated = (await client.query(SET_FIELD_SQL, [field, enabled])).rows[0] as { activated_at: Date } | undefined;
    return { field, enabled, changed: updated !== undefined, activatedAt: updated?.activated_at ?? locked.activated_at };
  });
}
