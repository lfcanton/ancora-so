/**
 * The environment of one ingest shard (row D15a): pure parsing of an object (the CLI hands it `process.env`), so the rules are testable and the runner itself never reads
 * the environment. `DATABASE_URL` (the DIRECT connection: the sweep needs a session advisory lock), `RUN_ID` (becomes `boards.lease_owner` and `fetches.run_id`),
 * `SHARD_INDEX` and `SHARD_COUNT` (this job's slot of the matrix, D15b), and `ALLOW_REMOTE_DB=1` (the one switch that lets a non-local database be used: Track D is
 * local-only until L1). A value that is missing or malformed throws a `RangeError` that names the VARIABLE and never echoes its value (a URL may hold a password).
 */
import { MAX_RUN_ID_LENGTH_CHARS } from './constants.ts';

export interface IngestEnv {
  readonly databaseUrl: string;
  readonly runId: string;
  readonly shardIndex: number;
  readonly shardCount: number;
  readonly allowRemote: boolean;
}

type Source = Readonly<Record<string, string | undefined>>;

function integer(source: Source, name: string, min: number, max: number): number {
  const raw = source[name];
  if (raw === undefined || !/^[0-9]{1,6}$/.test(raw.trim())) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  const value = Number(raw.trim());
  if (value < min || value > max) throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

export function parseIngestEnv(source: Source): IngestEnv {
  const databaseUrl = source.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
  const runId = source.RUN_ID?.trim();
  if (runId === undefined || runId === '' || runId.length > MAX_RUN_ID_LENGTH_CHARS) throw new RangeError(`RUN_ID must be a non-empty text of at most ${MAX_RUN_ID_LENGTH_CHARS} characters`);
  const shardCount = integer(source, 'SHARD_COUNT', 1, 1024);
  const shardIndex = integer(source, 'SHARD_INDEX', 0, shardCount - 1);
  const allow = source.ALLOW_REMOTE_DB;
  if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');
  return { databaseUrl: databaseUrl.trim(), runId, shardIndex, shardCount, allowRemote: allow === '1' };
}
