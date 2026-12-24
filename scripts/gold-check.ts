// `npm run gold:check` (row D11a, AC-Q3): checks the public gold set (`eval/gold/dev.jsonl`, `eval/gold/test.jsonl`, `eval/gold/split.lock.json`) with `eval/gold/check.ts`. Reads three files,
// writes nothing, touches no database and no network. Exit code 0 when the set is valid (an EMPTY set is valid), 1 with one line per problem otherwise. A problem line names the file, the line,
// the id and the rule: never a field value.
//
//   npm run gold:check
//   npm run gold:check -- --dir <directory>   judge another directory (the tests use a temporary one)
//   npm run gold:check -- --freeze             write testDigest and testCount into the lock once the 100 held-out records are final (refused when already frozen or when a check fails)

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { checkGold, freezeLock, type GoldFiles } from '../eval/gold/check.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const GOLD_DIR = path.join(ROOT, 'eval', 'gold');

export interface GoldCheckIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  readonly readFile?: (file: string) => string;
  readonly writeFile?: (file: string, text: string) => void;
}

const readOrEmpty = (read: (file: string) => string, file: string): string => {
  try {
    return read(file);
  } catch {
    return '';
  }
};

/** Runs the check. Returns the exit code. Never throws. */
export function goldCheck(argv: readonly string[], io: GoldCheckIo = {}): number {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const read = io.readFile ?? ((file: string) => readFileSync(file, 'utf8'));
  const write = io.writeFile ?? ((file: string, text: string) => writeFileSync(file, text));
  let values: { dir?: string; freeze?: boolean };
  try {
    values = parseArgs({ args: [...argv], options: { dir: { type: 'string' }, freeze: { type: 'boolean' } }, strict: true }).values;
  } catch (error) {
    stderr.write(`gold:check: ${error instanceof Error ? error.message : 'bad arguments'}\n`);
    return 1;
  }
  const dir = values.dir === undefined ? GOLD_DIR : path.resolve(values.dir);
  const files: GoldFiles = { dev: readOrEmpty(read, path.join(dir, 'dev.jsonl')), test: readOrEmpty(read, path.join(dir, 'test.jsonl')), lock: readOrEmpty(read, path.join(dir, 'split.lock.json')), contaminated: readOrEmpty(read, path.join(dir, 'contaminated.json')) };

  if (values.freeze === true) {
    const frozen = freezeLock(files);
    if (!frozen.ok) {
      for (const reason of frozen.reasons) stderr.write(`gold:check --freeze refused: ${reason}\n`);
      return 1;
    }
    write(path.join(dir, 'split.lock.json'), frozen.lock);
    stdout.write(`gold:check: test set frozen (${frozen.testCount} refs)\n`);
    return 0;
  }

  const result = checkGold(files);
  for (const problem of result.problems) {
    stderr.write(`${problem.file}${problem.line === undefined ? '' : `:${problem.line}`}${problem.id === undefined ? '' : ` ${problem.id}`} [${problem.code}] ${problem.message}\n`);
  }
  if (result.problems.length > 0) {
    stderr.write(`gold:check failed: ${result.problems.length} problem(s)\n`);
    return 1;
  }
  stdout.write(`gold:check ok: dev ${result.dev}/200, test ${result.test}/100${result.frozen ? ', test set frozen' : ', test set not frozen'}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = goldCheck(process.argv.slice(2));
}
