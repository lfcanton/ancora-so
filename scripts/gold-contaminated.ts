// `npm run gold:contaminated` (row D11a fix round, D11a-1): regenerates `eval/gold/contaminated.json` from the recorded samples under `docs/briefs/row-d*-samples/`, loaded through the adapters'
// own mapping (the loader of the rollout tests, `pipeline/rollout/testing/realPostings.ts`). Deterministic: the same samples give the same bytes. Reads only files of this repository, writes ONLY
// that one file (or `--out <path>`), touches no database and no network. `--check` writes nothing and exits 1 when the committed file differs from what the samples give.
//
//   npm run gold:contaminated
//   npm run gold:contaminated -- --check

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { contaminatedEntries, contaminatedText, type RecordedSample } from '../eval/gold/contaminated.ts';
import { realNormalizedPostings } from '../pipeline/rollout/testing/realPostings.ts';
import { GOLD_DIR } from './gold-check.ts';

export const CONTAMINATED_FILE = path.join(GOLD_DIR, 'contaminated.json');

/** The recorded samples as the list reads them: the full postings carry their own id in the ATS, the title-only pairs carry the fixture's. */
export function recordedSamples(): RecordedSample[] {
  return realNormalizedPostings().map((post) => ({ ats: post.ats, externalId: post.normalized.externalId, titleRaw: post.normalized.titleRaw, realId: post.full }));
}

/** The text the committed file must hold. */
export const expectedText = (): string => contaminatedText(contaminatedEntries(recordedSamples()));

export interface ContaminatedIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  readonly readFile?: (file: string) => string;
  readonly writeFile?: (file: string, text: string) => void;
}

export function goldContaminated(argv: readonly string[], io: ContaminatedIo = {}): number {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const read = io.readFile ?? ((file: string) => readFileSync(file, 'utf8'));
  const write = io.writeFile ?? ((file: string, text: string) => writeFileSync(file, text));
  try {
    const { values } = parseArgs({ args: [...argv], options: { check: { type: 'boolean' }, out: { type: 'string' } }, strict: true });
    const text = expectedText();
    const target = values.out === undefined ? CONTAMINATED_FILE : path.resolve(values.out);
    if (values.check === true) {
      let current = '';
      try {
        current = read(target);
      } catch {
        // a missing file differs
      }
      if (current !== text) {
        stderr.write('gold:contaminated --check: contaminated.json differs from the recorded samples: run npm run gold:contaminated\n');
        return 1;
      }
      stdout.write('gold:contaminated --check ok\n');
      return 0;
    }
    write(target, text);
    stdout.write(`gold:contaminated: ${JSON.parse(text).entries.length} entries written\n`);
    return 0;
  } catch (error) {
    stderr.write(`gold:contaminated could not run: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = goldContaminated(process.argv.slice(2));
}
