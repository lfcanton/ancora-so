// `npm run rollout -- <command>` (row L1-ACT, J184 O1): the command line of the version rollout of C6 (`pipeline/rollout/`): it runs `sweepVersion`, `validateVersion`, `activateVersion`,
// `rollbackVersion` and `setFieldPolicy` for the version this tree ships (`RULES_VERSION`, the mapper `rulesMapper`). It makes NO network request other than the database and calls no model.
//
//   status                                   the active version, whether it went live on a staging waiver, the field policy
//   sweep [--batch-size <n>] [--max-passes <n>]
//                                            write the candidate version alongside the active one; ONE JSON line, counts only
//   validate                                 the validation report of the candidate (numbers only, no posting text)
//   activate [--expected-active <label>] (--eval-evidence-file <json> | --staging-waiver "<reason>")
//   rollback --to <label> --expected-active <label>
//   field-policy --field <name> (--on | --off)
//
// THE DATABASE comes ONLY through the D29/D30 rules of `db/databaseUrl.ts`: the URL in `DATABASE_URL` with `ALLOW_REMOTE_DB=1`, a DIRECT host (the sweep holds a session advisory lock; a
// `-pooler` host is refused for every command), TLS asked in the URL; without `DATABASE_URL` the local server; `--url` is local only. No message, log line or error ever holds the URL,
// the user or the password (`redactSecrets`). It never reads `.env*` files: the environment is the caller's.
//
// THE STAGING WAIVER (J184 O1) is granted by THIS command line only, and only when the environment variable `ALLOW_STAGING_ACTIVATION` is exactly `1` AND the flag `--staging-waiver "<reason>"`
// is given. Without both, `activate` needs `--eval-evidence-file <json>` (the D11b evaluation object; it does not exist yet, so today nothing else can activate). A waived activation prints
// `waiver: yes` and `public launch blocked until real evidence (D11b, L4)`. It never skips a gate: coverage, duplicates, the comparison set, the 5 % delta, the lock fence, the baseline.
//
// JSON CONSUMERS: run it as `npm run --silent rollout -- <command>` (or `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/rollout.ts <command>`): npm's default wrapper prints two banner
// lines (`> job-board@… rollout`) before the command's own output, so stdout is not one JSON line without `--silent`.
//
// Exit code 0: done. Exit code 1: a typed rollout error (its code and message are printed, and they hold no value), bad arguments or environment, a database that is refused or cannot be reached.
// stdout carries ONE JSON line per run; everything else goes to stderr, and every error is exactly ONE physical line that holds nothing the caller typed (no URL, user, password, token,
// reason, label, field or file name): the messages are fixed text, and anything else is redacted and flattened first.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { redactSecrets, resolveRemoteAwareUrl } from '../db/databaseUrl.ts';
import { loadPlaceIndex } from '../pipeline/classifier-guard/placeIndex.ts';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import type { PlaceIndex } from '../pipeline/fields/places/index.ts';
import {
  FIELD_POLICY_FIELDS,
  MAX_WAIVER_REASON,
  RULES_VERSION,
  RolloutError,
  activateVersion,
  activeWaiver,
  isFieldPolicyField,
  rollbackVersion,
  rulesMapper,
  setFieldPolicy,
  sweepVersion,
  validateVersion,
  waiverReasonProblem,
  type ActivationEvidence,
  type RolloutClient,
  type SweepResult,
} from '../pipeline/rollout/index.ts';

export const COMMANDS = ['status', 'sweep', 'validate', 'activate', 'rollback', 'field-policy'] as const;
export type RolloutCommand = (typeof COMMANDS)[number];

/** The sentence a waived activation prints (J184 O1): the public launch is not opened by a staging activation. */
export const LAUNCH_BLOCKED = 'public launch blocked until real evidence (D11b, L4)';
/** What `status` says when the active version's evidence is neither exactly a waiver nor an evaluation (L1ACT-4): nothing is claimed. */
export const LAUNCH_UNVERIFIED = 'public launch not allowed: the evidence of the active version is not recognised';
export const MAX_PASSES_LIMIT = 10;
const MAX_BATCH_SIZE = 5000;
/** An evaluation file is a small JSON object, not a dump. */
const MAX_EVIDENCE_BYTES = 64 * 1024;

/** The options each command takes: `value` options need a value, `flag` options are switches. */
const OPTIONS: Readonly<Record<RolloutCommand, Readonly<Record<string, 'value' | 'flag'>>>> = {
  status: { '--url': 'value' },
  sweep: { '--url': 'value', '--batch-size': 'value', '--max-passes': 'value' },
  validate: { '--url': 'value' },
  activate: { '--url': 'value', '--expected-active': 'value', '--eval-evidence-file': 'value', '--staging-waiver': 'value' },
  rollback: { '--url': 'value', '--to': 'value', '--expected-active': 'value' },
  'field-policy': { '--url': 'value', '--field': 'value', '--on': 'flag', '--off': 'flag' },
};

export interface RolloutArgs {
  readonly command: RolloutCommand;
  readonly url?: string;
  readonly batchSize?: number;
  readonly maxPasses: number;
  readonly expectedActive?: string;
  readonly evalEvidenceFile?: string;
  readonly stagingWaiver?: string;
  readonly to?: string;
  readonly field?: string;
  readonly enabled?: boolean;
}

/** The part of an argument before `=` when it looks like an option name; anything else is not echoed (a positional could be a URL or a password). */
const optionName = (argument: string): string => (/^--[a-z][a-z-]{0,30}(=|$)/.test(argument) ? argument.split('=')[0]! : '');

/**
 * Parses the arguments (after `node scripts/rollout.ts`). Strict: an unknown command or option, a valueless option, an option given twice, a mix that cannot work. Throws a `RangeError`
 * that names the OPTION and never a value (a value can be a secret, a reason or a path).
 */
export function parseRolloutArgs(argv: readonly string[]): RolloutArgs {
  const command = argv[0];
  if (command === undefined || !(COMMANDS as readonly string[]).includes(command)) {
    // The text is never echoed: a mistyped value (a URL, a password) is not printed back.
    throw new RangeError(`unknown command (use ${COMMANDS.join(', ')})`);
  }
  const allowed = OPTIONS[command as RolloutCommand];
  const given = new Map<string, string | true>();
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index]!;
    const name = optionName(argument);
    const kind = Object.hasOwn(allowed, name) ? allowed[name] : undefined;
    if (kind === undefined) throw new RangeError(`unknown option or argument for ${command} (use ${Object.keys(allowed).join(', ')})`);
    if (given.has(name)) throw new RangeError(`${name} is given twice`);
    if (kind === 'flag') {
      if (argument.includes('=')) throw new RangeError(`${name} takes no value`);
      given.set(name, true);
      continue;
    }
    const value = argument.includes('=') ? argument.slice(argument.indexOf('=') + 1) : argv[(index += 1)];
    if (value === undefined || value === '' || (!argument.includes('=') && value.startsWith('--'))) throw new RangeError(`${name} needs a value`);
    given.set(name, value);
  }
  const text = (name: string): string | undefined => given.get(name) as string | undefined;
  const whole = (name: string, min: number, max: number): number | undefined => {
    const raw = text(name);
    if (raw === undefined) return undefined;
    if (!/^[0-9]{1,6}$/.test(raw) || Number(raw) < min || Number(raw) > max) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
    return Number(raw);
  };
  const args: RolloutArgs = {
    command: command as RolloutCommand,
    url: text('--url'),
    batchSize: whole('--batch-size', 1, MAX_BATCH_SIZE),
    maxPasses: whole('--max-passes', 1, MAX_PASSES_LIMIT) ?? 1,
    expectedActive: text('--expected-active'),
    evalEvidenceFile: text('--eval-evidence-file'),
    stagingWaiver: text('--staging-waiver'),
    to: text('--to'),
    field: text('--field'),
    enabled: given.has('--on') ? true : given.has('--off') ? false : undefined,
  };
  if (given.has('--on') && given.has('--off')) throw new RangeError('--on and --off exclude each other');
  if (command === 'activate') {
    if (args.evalEvidenceFile !== undefined && args.stagingWaiver !== undefined) throw new RangeError('--eval-evidence-file and --staging-waiver exclude each other: give one kind of evidence');
    if (args.stagingWaiver !== undefined) checkReason(args.stagingWaiver);
  }
  if (command === 'rollback') {
    if (args.to === undefined) throw new RangeError('rollback needs --to <label>');
    if (args.expectedActive === undefined) throw new RangeError('rollback needs --expected-active <label> (read it from status)');
  }
  if (command === 'field-policy') {
    if (args.field === undefined) throw new RangeError('field-policy needs --field <name>');
    if (!isFieldPolicyField(args.field)) throw new RangeError(`--field must be one of ${FIELD_POLICY_FIELDS.join(', ')}`);
    if (args.enabled === undefined) throw new RangeError('field-policy needs --on or --off');
  }
  return args;
}

/** A waiver reason is judged by the SAME validator as the library (`waiverReasonProblem`); the message is fixed and never echoes the reason. It is never altered, only refused. */
function checkReason(reason: string): void {
  const problem = waiverReasonProblem(reason);
  if (problem === null) return;
  if (problem === 'too_long') throw new RangeError(`--staging-waiver reason is longer than ${MAX_WAIVER_REASON} characters`);
  if (problem === 'control_characters') throw new RangeError('--staging-waiver reason must be one line of plain text (no control or line-separator characters)');
  throw new RangeError('--staging-waiver needs a reason (text)');
}

/** The evidence the command line may hand to `activateVersion`, and whether it also grants the waiver option. Reads the evaluation file; never echoes its content. */
export function buildActivationEvidence(args: RolloutArgs, env: Readonly<Record<string, string | undefined>>): { evidence: ActivationEvidence; allowStagingWaiver: boolean } {
  if (args.stagingWaiver !== undefined) {
    if (env.ALLOW_STAGING_ACTIVATION !== '1') throw new RangeError('--staging-waiver needs ALLOW_STAGING_ACTIVATION=1 in the environment');
    return { evidence: { waiver: { kind: 'staging_waiver', reason: args.stagingWaiver, by: 'founder' } }, allowStagingWaiver: true };
  }
  if (args.evalEvidenceFile === undefined) {
    throw new RolloutError('missing_evidence', 'activation needs --eval-evidence-file <json> (the held-out evaluation of D11b, AC-Q3), or --staging-waiver "<reason>" with ALLOW_STAGING_ACTIVATION=1');
  }
  const file = path.resolve(args.evalEvidenceFile);
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    throw new RangeError('cannot read the evidence file');
  }
  if (size > MAX_EVIDENCE_BYTES) throw new RangeError(`the evidence file is larger than ${MAX_EVIDENCE_BYTES} bytes`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new RangeError('the evidence file is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new RangeError('the evidence file must hold one JSON object (the evaluation)');
  // The file holds the evaluation object ITSELF: it can never carry a waiver. `activateVersion` validates it (the existing function), no second check here.
  return { evidence: { eval: parsed as NonNullable<ActivationEvidence['eval']> }, allowStagingWaiver: false };
}

/** What the command line needs of a connection (a `pg.Client`, or a test double). */
export interface RolloutCliClient extends RolloutClient {
  connect(): Promise<unknown>;
  end(): Promise<unknown>;
  on?(event: 'error', listener: (error: Error) => void): unknown;
}
export type RolloutConnector = (url: string) => RolloutCliClient;

export interface RolloutIo {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly connector?: RolloutConnector;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  /** An external abort (SIGINT, SIGTERM): the sweep stops after the batch in flight. */
  readonly signal?: AbortSignal;
  /** The place index of the rules mapper (a test may pass a small one); default: the real one. */
  readonly places?: PlaceIndex;
}

export type SweepCountsLine = Omit<SweepResult, 'skipped'>;

/** The counts of two runs added; the end state (completed, passes, uncoveredAfter, deadlineReached) is the later run's. */
export function mergeSweeps(earlier: SweepCountsLine, later: SweepCountsLine): SweepCountsLine {
  const role: Record<string, number> = { ...earlier.role };
  for (const [name, n] of Object.entries(later.role)) role[name] = (role[name] ?? 0) + n;
  return {
    seen: earlier.seen + later.seen,
    classified: earlier.classified + later.classified,
    pending: earlier.pending + later.pending,
    negative: earlier.negative + later.negative,
    unchanged: earlier.unchanged + later.unchanged,
    vanished: earlier.vanished + later.vanished,
    skippedLocked: earlier.skippedLocked + later.skippedLocked,
    retries: earlier.retries + later.retries,
    role,
    completed: later.completed,
    passes: later.passes,
    uncoveredAfter: later.uncoveredAfter,
    deadlineReached: later.deadlineReached,
  };
}

/** Runs the sweep up to `maxPasses` times while it is not complete (each run is idempotent and picks up what the last one left behind); the counts are summed, the end state is the last run's. */
async function runSweeps(client: RolloutClient, args: RolloutArgs, io: RolloutIo, places: PlaceIndex): Promise<{ runs: number; total: SweepCountsLine } | { skipped: 'busy' }> {
  let total: SweepCountsLine | undefined;
  let runs = 0;
  for (let run = 0; run < args.maxPasses; run += 1) {
    const result = await sweepVersion(client, {
      version: RULES_VERSION,
      places,
      mapper: rulesMapper,
      ...(args.batchSize === undefined ? {} : { batchSize: args.batchSize }),
      ...(io.signal === undefined ? {} : { signal: io.signal }),
    });
    if (result.skipped === 'busy') return { skipped: 'busy' };
    runs += 1;
    total = total === undefined ? { ...result, role: { ...result.role } } : mergeSweeps(total, result);
    if (result.completed || io.signal?.aborted === true) break;
  }
  return { runs, total: total as SweepCountsLine };
}

/** Which fields are on or off, as the snapshot builder reads the flags (C6): an absent flag is ON for the rules fields and OFF for `summary`; anything but `true` is off. */
export function effectiveFieldPolicy(fieldPolicy: Readonly<Record<string, unknown>>): Record<string, boolean> {
  return Object.fromEntries(FIELD_POLICY_FIELDS.map((field) => [field, Object.hasOwn(fieldPolicy, field) ? fieldPolicy[field] === true : field !== 'summary']));
}

/** One physical line: every control character, line or paragraph separator becomes a space. */
export const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');

/**
 * Defence in depth: the messages are fixed text, but anything that reaches stderr is also stripped of every value the caller typed (an option value of 4 or more characters, and the
 * evidence file path with its name), so a driver or library message that echoes one cannot print it.
 */
export function scrubCaller(message: string, argv: readonly string[]): string {
  const texts = new Set<string>();
  const add = (value: string): void => {
    if (value.length >= 4 && !value.startsWith('--')) texts.add(value);
  };
  for (const argument of argv.slice(1)) {
    add(argument.startsWith('--') && argument.includes('=') ? argument.slice(argument.indexOf('=') + 1) : argument);
    add(path.basename(argument));
    if (!argument.startsWith('--')) add(path.resolve(argument));
  }
  let safe = message;
  for (const text of [...texts].sort((left, right) => right.length - left.length)) safe = safe.split(text).join('[redacted]');
  return safe;
}

/** Runs one command line. Returns the exit code, never throws: stdout gets ONE JSON line, a failure is ONE line on stderr. */
export async function runRollout(argv: readonly string[], io: RolloutIo = {}): Promise<number> {
  const env = io.env ?? process.env;
  const stdout = io.stdout ?? ((line: string) => console.log(line));
  const stderr = io.stderr ?? ((line: string) => console.error(line));
  const connector = io.connector ?? ((url: string) => new pg.Client({ connectionString: url }) as unknown as RolloutCliClient);
  let client: RolloutCliClient | null = null;
  let attemptedUrl: string | null = null;
  let label = 'rollout';
  resetConnectionErrorStats();
  try {
    const args = parseRolloutArgs(argv);
    label = `rollout ${args.command}`;
    const fromEnv = env.DATABASE_URL !== undefined && env.DATABASE_URL !== '' ? env.DATABASE_URL : env.JB_DATABASE_URL;
    attemptedUrl = args.url ?? fromEnv ?? null;
    const resolved = resolveRemoteAwareUrl(args.url, env, { holder: 'the rollout', directReason: 'holds a session advisory lock (the sweep) and needs a direct DATABASE_URL' });
    attemptedUrl = resolved;
    // The evidence is read (and refused) BEFORE any connection: a bad file or a missing grant never reaches the database.
    const activation = args.command === 'activate' ? buildActivationEvidence(args, env) : null;
    client = connector(resolved);
    if (typeof client.on === 'function') watchClient(client as { on(event: 'error', listener: (error: Error) => void): unknown });
    await client.connect();
    const live = client;

    switch (args.command) {
      case 'status': {
        const state = await activeWaiver(live);
        stdout(
          JSON.stringify({
            command: 'status',
            active: state.active,
            candidate: RULES_VERSION,
            waiver: state.waiver,
            waiverKind: state.waived ? 'staging_waiver' : null,
            evidence: state.evidence,
            liveKind: state.kind,
            activatedAt: state.activatedAt,
            fieldPolicy: state.fieldPolicy,
            fieldEffective: effectiveFieldPolicy(state.fieldPolicy),
            ...(state.waiver === 'yes' ? { publicLaunch: LAUNCH_BLOCKED } : state.waiver === 'unknown' ? { publicLaunch: LAUNCH_UNVERIFIED } : {}),
          }),
        );
        return 0;
      }
      case 'sweep': {
        const places = io.places ?? loadPlaceIndex();
        const outcome = await runSweeps(live, args, io, places);
        if ('skipped' in outcome) {
          stdout(JSON.stringify({ command: 'sweep', version: RULES_VERSION, skipped: 'busy' }));
          stderr('rollout sweep: another sweep of this version is running (skipped, nothing written)');
          return 1;
        }
        stdout(JSON.stringify({ command: 'sweep', version: RULES_VERSION, runs: outcome.runs, ...outcome.total }));
        return 0;
      }
      case 'validate': {
        const report = await validateVersion(live, { candidate: RULES_VERSION });
        stdout(JSON.stringify({ command: 'validate', ...report }));
        return 0;
      }
      case 'activate': {
        const active = (await activeWaiver(live)).active;
        const expectedActive = args.expectedActive ?? active;
        const { evidence, allowStagingWaiver } = activation as NonNullable<typeof activation>;
        const result = await activateVersion(live, { candidate: RULES_VERSION, expectedActive, evidence, allowStagingWaiver });
        // The note about the defaulted baseline is written only after a success, so a REFUSED activation says exactly one thing on stderr.
        if (args.expectedActive === undefined) stderr(oneLine(`rollout activate: the active version was ${active}; it was used as --expected-active`));
        const waiver = result.waived ? 'yes' : 'no';
        const summary = `activated ${result.version} (was ${result.previous}); waiver: ${waiver}${result.waived ? `; ${LAUNCH_BLOCKED}` : ''}`;
        stdout(
          JSON.stringify({
            command: 'activate',
            summary,
            version: result.version,
            previous: result.previous,
            waiver,
            ...(result.waived ? { publicLaunch: LAUNCH_BLOCKED } : {}),
            deltaRule: result.report.deltaRule,
            coverage: result.report.coverage,
            visible: result.report.visible,
            comparisonSet: result.report.comparisonSet,
            deltaPct: result.report.deltaPct,
          }),
        );
        return 0;
      }
      case 'rollback': {
        const result = await rollbackVersion(live, { to: args.to as string, expectedActive: args.expectedActive as string });
        stdout(JSON.stringify({ command: 'rollback', summary: `rolled back to ${result.version} (was ${result.previous})`, version: result.version, previous: result.previous, visible: result.report.visible, coverage: result.report.coverage }));
        return 0;
      }
      case 'field-policy': {
        const result = await setFieldPolicy(live, { field: args.field as string, enabled: args.enabled as boolean });
        const state = await activeWaiver(live);
        stdout(JSON.stringify({ command: 'field-policy', field: result.field, enabled: result.enabled, changed: result.changed, fieldPolicy: state.fieldPolicy, fieldEffective: effectiveFieldPolicy(state.fieldPolicy) }));
        return 0;
      }
      default: {
        const unreachable: never = args.command;
        throw new RangeError(`unknown command ${String(unreachable)}`);
      }
    }
  } catch (error) {
    const code = error instanceof RolloutError ? `${error.code}: ` : '';
    // Redact the URL, its user and password, then whatever the caller typed on the command line, then flatten to ONE physical line.
    const message = scrubCaller(redactSecrets(error instanceof Error ? error.message : String(error), attemptedUrl), argv);
    stderr(oneLine(`${label}: ${code}${message}`));
    return 1;
  } finally {
    if (client !== null) {
      try {
        await client.end();
      } catch {
        // closing a failed connection must not hide the real error or change the exit code
      }
    }
    const line = connectionErrorLine();
    if (line !== null) stderr(oneLine(scrubCaller(redactSecrets(line, attemptedUrl), argv)));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort());
  runRollout(process.argv.slice(2), { signal: controller.signal }).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
