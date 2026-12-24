/**
 * The environment of one purge run (row D19): pure parsing of an object (the CLI hands it `process.env`). `DATABASE_URL` is the DIRECT connection of one session (a batch is one
 * transaction on one connection), `ALLOW_REMOTE_DB=1` the one switch that lets a non-local database be used (Track D is local-only until L1), and three optional limits. A value that
 * is missing or malformed throws a `RangeError` that names the VARIABLE and never echoes its value (a URL may hold a password).
 */
export interface PurgeEnv {
  readonly databaseUrl: string;
  readonly allowRemote: boolean;
  readonly batchSize?: number;
  readonly maxBatches?: number;
  /** The whole run's budget in ms (`PURGE_BUDGET_MS`); the CLI defaults it, see `DEFAULT_CLI_BUDGET_MS`. */
  readonly budgetMs: number;
}

/** What `scripts/purge.ts` allows a run to take when `PURGE_BUDGET_MS` is absent: ten minutes (a workflow job, D17, sets its own timeout above it). */
export const DEFAULT_CLI_BUDGET_MS = 10 * 60_000;

type Source = Readonly<Record<string, string | undefined>>;

function optional(source: Source, name: string, min: number, max: number): number | undefined {
  const raw = source[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  if (!/^[0-9]{1,9}$/.test(raw.trim())) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  const value = Number(raw.trim());
  if (value < min || value > max) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

export function parsePurgeEnv(source: Source): PurgeEnv {
  const databaseUrl = source.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
  const allow = source.ALLOW_REMOTE_DB;
  if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');
  const batchSize = optional(source, 'PURGE_BATCH_SIZE', 1, 5000);
  const maxBatches = optional(source, 'PURGE_MAX_BATCHES', 1, 100_000);
  return {
    databaseUrl: databaseUrl.trim(),
    allowRemote: allow === '1',
    ...(batchSize === undefined ? {} : { batchSize }),
    ...(maxBatches === undefined ? {} : { maxBatches }),
    budgetMs: optional(source, 'PURGE_BUDGET_MS', 1_000, 3_600_000) ?? DEFAULT_CLI_BUDGET_MS,
  };
}
