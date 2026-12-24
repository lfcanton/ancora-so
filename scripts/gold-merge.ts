// `npm run gold:merge` (row D11a, AC-Q3): merges pre-label files into a candidates (or records) file with `eval/gold/merge.ts`. A label field is set only where at least two distinct labellers
// agree; `reviewed` is never set. Reads the files named on the command line, writes ONLY `--out` (when given), touches no database and no network. Prints one JSON report on stdout: counts, the
// `needsHuman` list (ids and disagreeing field names, no text) and the rejected lines. Idempotent: merging the same input twice changes nothing.
//
//   npm run gold:merge -- --records candidates.jsonl --prelabels a.jsonl --prelabels b.jsonl --out merged.jsonl
//
// A pre-label line is `{ "id": "g0001", "by": "labeller-a", "label": { "role": "product", "seniority": "senior" } }` (an absent field is not labelled by that labeller).

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseRecords, serializeRecords } from '../eval/gold/jsonl.ts';
import { mergePrelabels } from '../eval/gold/merge.ts';
import { canonicalJson } from '../eval/gold/schema.ts';

export interface MergeIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  readonly readFile?: (file: string) => string;
  readonly writeFile?: (file: string, text: string) => void;
}

export function goldMerge(argv: readonly string[], io: MergeIo = {}): number {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const read = io.readFile ?? ((file: string) => readFileSync(file, 'utf8'));
  const write = io.writeFile ?? ((file: string, text: string) => writeFileSync(file, text));
  try {
    const { values } = parseArgs({ args: [...argv], options: { records: { type: 'string' }, prelabels: { type: 'string', multiple: true }, out: { type: 'string' } }, strict: true });
    if (values.records === undefined) throw new Error('pass --records <file>');
    if (values.prelabels === undefined || values.prelabels.length === 0) throw new Error('pass at least one --prelabels <file>');
    const parsed = parseRecords(read(path.resolve(values.records)), 'records');
    if (parsed.problems.length > 0) throw new Error(`the records file is not valid (${parsed.problems.length} problem(s), first: line ${parsed.problems[0]?.line ?? '?'} ${parsed.problems[0]?.message ?? ''})`);
    const lines: unknown[] = [];
    const origins: { file: string; line: number }[] = [];
    for (const file of values.prelabels) {
      for (const [index, text] of read(path.resolve(file)).split('\n').entries()) {
        if (text.trim() === '') continue;
        origins.push({ file: path.basename(file), line: index + 1 });
        try {
          lines.push(JSON.parse(text));
        } catch {
          lines.push(null); // a line that is not JSON is reported as an invalid line
        }
      }
    }
    const merged = mergePrelabels(parsed.items.map((item) => item.value), lines);
    const rejected = merged.rejected.map((item) => ({ file: origins[item.line - 1]?.file, line: origins[item.line - 1]?.line, reason: item.reason, ...(item.id === undefined ? {} : { id: item.id }), ...(item.fields === undefined ? {} : { fields: item.fields }) }));
    stdout.write(`${canonicalJson({ records: merged.records.length, changedRecords: merged.changedRecords, needsHuman: merged.needsHuman, rejected })}\n`);
    if (values.out !== undefined) write(path.resolve(values.out), serializeRecords(merged.records));
    return 0;
  } catch (error) {
    stderr.write(`gold:merge could not run: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = goldMerge(process.argv.slice(2));
}
