// `npm run gold:candidates` (row D11a, AC-Q3): samples gold-set CANDIDATES from the postings of the database named by DATABASE_URL (and ALLOW_REMOTE_DB=1), with `eval/gold/sample.ts`, and prints the
// stats as JSON. It WRITES NOTHING unless `--out <path>` is given, and it never writes a file named `dev.jsonl` or `test.jsonl` in any directory (compared on the resolved real path, case-insensitively): the
// candidates have all labels null, and a person moves them into the set. It reads no `.env*` file, makes no network request and calls no model; the database must be on this machine
// (the guard of scripts/ingest.ts and scripts/purge.ts: Track D is local-only until L1).
//
//   DATABASE_URL=postgres://… npm run gold:candidates -- --source recorded-corpus [--seed 1] [--size 300] [--min-per-language 5] [--out candidates.jsonl] [--gold-dir eval/gold]
//
// `--source` is required: `recorded-corpus` marks every candidate contaminated (the rules were written while looking at it, so it can only be dev). `fresh` marks none ITSELF, but contamination is a
// property of the posting (D11a-1): a candidate whose id or title key is in `<gold-dir>/contaminated.json` (npm run gold:contaminated) is marked contaminated whatever `--source` says, and the stats count them.

import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchClient } from '../pipeline/core/checkout.ts';
import { parseContaminated } from '../eval/gold/contaminated.ts';
import { parseRecords } from '../eval/gold/jsonl.ts';
import { sampleCandidates, candidatesText, statsText, type CandidateRow, type SampleResult } from '../eval/gold/sample.ts';
import { MAX_DEV, MAX_TEST, SOURCES, type GoldRecord, type Source } from '../eval/gold/schema.ts';
import { checkHost } from './ingest.ts';
import { GOLD_DIR } from './gold-check.ts';

export interface CandidatesIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** Loads the postings from the database. The process reads them with `pg`; the tests inject rows. */
  readonly load?: (databaseUrl: string, source: Source) => Promise<CandidateRow[]>;
  readonly readFile?: (file: string) => string;
  readonly writeFile?: (file: string, text: string) => void;
}

/** The open postings of the database with the board's ATS and slug: the columns the rules read and the posting's id in its ATS. Read-only. */
export async function loadRows(databaseUrl: string, source: Source): Promise<CandidateRow[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  // A backend killed under the read would emit an unhandled `error`: the listener records it, and the query that was running (or the next) rejects into the caller's error path.
  watchClient(client);
  await client.connect();
  try {
    const result = await client.query<{
      ats: string;
      board: string;
      external_id: string;
      title_raw: string;
      department_raw: string | null;
      team_raw: string | null;
      location_raw: string | null;
      locations_raw: string[] | null;
      workplace_raw: string | null;
    }>(
      `SELECT b.ats, b.slug AS board, p.external_id, p.title_raw, p.department_raw, p.team_raw, p.location_raw, p.locations_raw, p.workplace_raw
       FROM postings p JOIN boards b ON b.id = p.board_id
       WHERE p.lifecycle = 'open'
       ORDER BY b.ats, b.slug, p.external_id`,
    );
    return result.rows.map((row) => ({
      ats: row.ats,
      board: row.board,
      externalId: row.external_id,
      titleRaw: row.title_raw,
      departmentRaw: row.department_raw,
      teamRaw: row.team_raw,
      locationRaw: row.location_raw,
      locationsRaw: row.locations_raw ?? [],
      workplaceRaw: row.workplace_raw,
      source,
      contaminated: source === 'recorded-corpus',
    }));
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** True for a path that is, or resolves to, a file called dev.jsonl or test.jsonl, in any directory and in any letter case. */
export function isGoldDataFile(file: string): boolean {
  const names = new Set(['dev.jsonl', 'test.jsonl']);
  let real = file;
  try {
    real = realpathSync(file);
  } catch {
    // the file does not exist yet: judge the path as given
  }
  return [file, real].some((candidate) => names.has(path.basename(candidate).toLowerCase()));
}

const readOrEmpty = (read: (file: string) => string, file: string): string => {
  try {
    return read(file);
  } catch {
    return '';
  }
};

/** Runs one sampling. Returns the exit code and the result. Never throws: a run that could not start is exit code 1 with one line on stderr. */
export async function goldCandidates(argv: readonly string[], env: Readonly<Record<string, string | undefined>>, io: CandidatesIo = {}): Promise<{ code: number; result: SampleResult | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const read = io.readFile ?? ((file: string) => readFileSync(file, 'utf8'));
  const write = io.writeFile ?? ((file: string, text: string) => writeFileSync(file, text));
  const load = io.load ?? loadRows;
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: { source: { type: 'string' }, seed: { type: 'string' }, size: { type: 'string' }, 'min-per-language': { type: 'string' }, out: { type: 'string' }, 'gold-dir': { type: 'string' } },
      strict: true,
    });
    if (values.source === undefined || !(SOURCES as readonly string[]).includes(values.source)) throw new Error(`pass --source ${SOURCES.join(' | ')}`);
    const source = values.source as Source;
    const integer = (name: string, raw: string | undefined, fallback: number): number => {
      if (raw === undefined) return fallback;
      if (!/^\d+$/.test(raw)) throw new Error(`--${name} must be a non-negative integer`);
      return Number(raw);
    };
    const seed = integer('seed', values.seed, 1);
    const size = integer('size', values.size, 300);
    const minPerLanguage = integer('min-per-language', values['min-per-language'], 5);
    const goldDir = values['gold-dir'] === undefined ? GOLD_DIR : path.resolve(values['gold-dir']);
    const out = values.out === undefined ? null : path.resolve(values.out);
    if (out !== null && isGoldDataFile(out)) throw new Error('refusing to write a file called dev.jsonl or test.jsonl: candidates go to another file and a person moves them into the set');

    const databaseUrl = env.DATABASE_URL;
    if (databaseUrl === undefined || databaseUrl === '') throw new Error('DATABASE_URL is not set');
    checkHost(databaseUrl, env.ALLOW_REMOTE_DB === '1');

    // The set as it stands: its refs are never drawn again, its highest id is never reused and its free room limits each split.
    const existing: GoldRecord[] = [];
    for (const file of ['dev', 'test'] as const) {
      const parsed = parseRecords(readOrEmpty(read, path.join(goldDir, `${file}.jsonl`)), `${file}.jsonl`);
      if (parsed.problems.length > 0) throw new Error(`${file}.jsonl is not valid: run npm run gold:check`);
      existing.push(...parsed.items.map((item) => item.value));
    }
    const contaminated = parseContaminated(readOrEmpty(read, path.join(goldDir, 'contaminated.json')));
    if (!contaminated.ok) throw new Error(`contaminated.json is missing or invalid (${contaminated.reason}): run npm run gold:contaminated`);
    const highest = existing.reduce((max, record) => Math.max(max, Number(record.id.slice(1))), 0);
    const rows = await load(databaseUrl, source);
    const result = sampleCandidates(rows, {
      seed,
      size,
      minPerLanguage,
      existingRefs: existing.map((record) => record.ref),
      existingRecords: existing.map((record) => ({ ref: record.ref, title: record.title })),
      contaminatedKeys: contaminated.entries,
      firstId: highest + 1,
      capacity: { dev: MAX_DEV - existing.filter((record) => record.split === 'dev').length, test: MAX_TEST - existing.filter((record) => record.split === 'test').length },
    });
    stdout.write(`${statsText(result.stats)}\n`);
    if (out !== null) {
      write(out, candidatesText(result.records));
      stderr.write(`gold:candidates: ${result.records.length} candidate(s) written\n`);
    }
    return { code: 0, result };
  } catch (error) {
    stderr.write(`gold:candidates could not run: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, result: null };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  goldCandidates(process.argv.slice(2), process.env).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
