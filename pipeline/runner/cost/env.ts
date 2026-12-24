/**
 * The environment of one shard plan (row D15b): pure parsing of an object (the CLI hands it `process.env`). `DATABASE_URL` is required, `ALLOW_REMOTE_DB=1` is the one switch that lets a
 * non-local database be used (Track D is local-only until L1; shared with `scripts/ingest.ts`, `scripts/purge.ts` and `scripts/report.ts`), `PLAN_NOW` pins the clock (tests), and
 * `PLAN_WORKERS` and `PLAN_BUDGET_MS` say what the shard jobs will use (the runner's own defaults: 4 workers, 15 minutes). A value that is missing or malformed throws a `RangeError`
 * that names the VARIABLE and never echoes its value (a URL may hold a password).
 */
import { DEFAULT_WORKERS, MAX_SHARD_BUDGET_MS, MAX_WORKERS, SHARD_BUDGET_MS } from '../constants.ts';

export interface PlanEnv {
  readonly databaseUrl: string;
  readonly allowRemote: boolean;
  /** null: use the system clock. */
  readonly now: Date | null;
  readonly workers: number;
  readonly budgetMs: number;
}

type Source = Readonly<Record<string, string | undefined>>;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function integer(source: Source, name: string, min: number, max: number, fallback: number): number {
  const raw = source[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^[0-9]{1,9}$/.test(raw.trim())) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  const value = Number(raw.trim());
  if (value < min || value > max) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

export function parsePlanEnv(source: Source): PlanEnv {
  const databaseUrl = source.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
  const allow = source.ALLOW_REMOTE_DB;
  if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');
  let now: Date | null = null;
  const rawNow = source.PLAN_NOW;
  if (rawNow !== undefined && rawNow.trim() !== '') {
    const value = rawNow.trim();
    if (!ISO.test(value) || Number.isNaN(Date.parse(value))) throw new RangeError('PLAN_NOW must be an ISO 8601 instant with a UTC offset');
    now = new Date(value);
  }
  return {
    databaseUrl: databaseUrl.trim(),
    allowRemote: allow === '1',
    now,
    workers: integer(source, 'PLAN_WORKERS', 1, MAX_WORKERS, DEFAULT_WORKERS),
    budgetMs: integer(source, 'PLAN_BUDGET_MS', 1, MAX_SHARD_BUDGET_MS, SHARD_BUDGET_MS),
  };
}
