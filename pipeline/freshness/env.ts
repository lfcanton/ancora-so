/**
 * The environment and arguments of one freshness run (row D22): pure parsing of an object and an argument list (the CLI hands it `process.env` and `process.argv.slice(2)`).
 * `DATABASE_URL` is required (the database is only READ), `ALLOW_REMOTE_DB=1` is the one switch that lets a non-local database be used (Track D is local-only until L1; the designed
 * D17/L1 switch, shared with `scripts/ingest.ts`, `purge.ts` and `report.ts`), `FRESHNESS_NOW` pins the clock and `FRESHNESS_SEED` the seed (tests). `--live` is the explicit flag
 * that lets the CLI use the real network: without it the CLI only prints the plan. A value that is missing or malformed throws a `RangeError` that names the VARIABLE or flag and
 * never echoes its value (a URL may hold a password).
 */
export interface FreshnessEnv {
  readonly databaseUrl: string;
  readonly allowRemote: boolean;
  /** null: use the system clock. */
  readonly now: Date | null;
  /** null: the ISO week of the sample's instant. */
  readonly seed: string | null;
  /** `--live`: the real network may be used. */
  readonly live: boolean;
  /** `--out <file>`: where the JSON result goes (null: stdout). */
  readonly out: string | null;
  /** `--markdown <file>`: also write the Markdown of the result there. */
  readonly markdown: string | null;
  /** `--checklist <file>`: the human checklist (default `freshness-checklist.md`). */
  readonly checklist: string;
}

type Source = Readonly<Record<string, string | undefined>>;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const SEED = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
export const DEFAULT_CHECKLIST_FILE = 'freshness-checklist.md';

export function parseFreshnessEnv(source: Source, args: readonly string[] = []): FreshnessEnv {
  const databaseUrl = source.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
  const allow = source.ALLOW_REMOTE_DB;
  if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');

  let now: Date | null = null;
  const rawNow = source.FRESHNESS_NOW;
  if (rawNow !== undefined && rawNow.trim() !== '') {
    const value = rawNow.trim();
    if (!ISO.test(value) || Number.isNaN(Date.parse(value))) throw new RangeError('FRESHNESS_NOW must be an ISO 8601 instant with a UTC offset');
    now = new Date(value);
  }

  let seed: string | null = null;
  const rawSeed = source.FRESHNESS_SEED;
  if (rawSeed !== undefined && rawSeed.trim() !== '') {
    if (!SEED.test(rawSeed.trim())) throw new RangeError('FRESHNESS_SEED must be 1 to 64 letters, digits, ".", "_", ":" or "-"');
    seed = rawSeed.trim();
  }

  let live = false;
  const files: Record<'--out' | '--markdown' | '--checklist', string | null> = { '--out': null, '--markdown': null, '--checklist': null };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] as string;
    if (arg === '--live') live = true;
    else if (arg === '--out' || arg === '--markdown' || arg === '--checklist') {
      const value = args[index + 1];
      if (value === undefined || value === '' || value.startsWith('--')) throw new RangeError(`${arg} needs a file path`);
      if (files[arg] !== null) throw new RangeError(`${arg} is given twice`);
      files[arg] = value;
      index += 1;
    } else throw new RangeError('the arguments are --live, --out <file>, --markdown <file> and --checklist <file>');
  }

  return { databaseUrl: databaseUrl.trim(), allowRemote: allow === '1', now, seed, live, out: files['--out'], markdown: files['--markdown'], checklist: files['--checklist'] ?? DEFAULT_CHECKLIST_FILE };
}
