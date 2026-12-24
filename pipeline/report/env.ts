/**
 * The environment of one report run (row D20): pure parsing of an object and an argument list (the CLI hands it `process.env` and `process.argv.slice(2)`). `DATABASE_URL` is required,
 * `ALLOW_REMOTE_DB=1` is the one switch that lets a non-local database be used (Track D is local-only until L1; the designed D17/L1 switch, shared with `scripts/ingest.ts` and
 * `scripts/purge.ts`), `REPORT_NOW` pins the clock (tests), `REPORT_MONTHLY_COST_EUR` gives the monthly cost the cost per view divides. A value that is missing or malformed throws a
 * `RangeError` that names the VARIABLE and never echoes its value (a URL may hold a password).
 */
export interface ReportEnv {
  readonly databaseUrl: string;
  readonly allowRemote: boolean;
  /** null: use the system clock. */
  readonly now: Date | null;
  readonly monthlyCostEur: number | null;
  readonly json: boolean;
  /** `--freshness <file>` (row D22): the JSON result of `npm run freshness`; null when none is given. */
  readonly freshnessFile: string | null;
}

type Source = Readonly<Record<string, string | undefined>>;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const COST = /^\d{1,6}(?:\.\d{1,4})?$/;

export function parseReportEnv(source: Source, args: readonly string[] = []): ReportEnv {
  const databaseUrl = source.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
  const allow = source.ALLOW_REMOTE_DB;
  if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');

  let now: Date | null = null;
  const rawNow = source.REPORT_NOW;
  if (rawNow !== undefined && rawNow.trim() !== '') {
    const value = rawNow.trim();
    if (!ISO.test(value) || Number.isNaN(Date.parse(value))) throw new RangeError('REPORT_NOW must be an ISO 8601 instant with a UTC offset');
    now = new Date(value);
  }

  let monthlyCostEur: number | null = null;
  const rawCost = source.REPORT_MONTHLY_COST_EUR;
  if (rawCost !== undefined && rawCost.trim() !== '') {
    if (!COST.test(rawCost.trim())) throw new RangeError('REPORT_MONTHLY_COST_EUR must be a decimal amount of euros');
    monthlyCostEur = Number(rawCost.trim());
  }

  let json = false;
  let freshnessFile: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') json = true;
    else if (arg === '--freshness') {
      const value = args[index + 1];
      if (value === undefined || value === '' || value.startsWith('--')) throw new RangeError('--freshness needs a file path');
      if (freshnessFile !== null) throw new RangeError('--freshness is given twice');
      freshnessFile = value;
      index += 1;
    } else throw new RangeError('the arguments are --json and --freshness <file>');
  }

  return { databaseUrl: databaseUrl.trim(), allowRemote: allow === '1', now, monthlyCostEur, json, freshnessFile };
}
