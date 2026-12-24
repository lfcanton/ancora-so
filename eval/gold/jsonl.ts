/** Reading and writing the `.jsonl` files of the gold set (row D11a). PURE: strings in, strings out; the scripts do the file I/O. */
import type { z } from 'zod';
import { recordSchema, type GoldRecord } from './schema.ts';

export interface Problem {
  readonly file: string;
  /** 1-based line of the file, when the problem belongs to one. */
  readonly line?: number;
  readonly id?: string;
  readonly code: string;
  /** Never holds a field value: a path, a rule and counts only. */
  readonly message: string;
}

export interface ParsedLine<T> {
  readonly line: number;
  readonly value: T;
}

/** The code a schema issue is reported under, so a failure of the brief's list is named. */
export function issueCode(issue: { path: readonly PropertyKey[]; message: string }): string {
  const first = issue.path[0];
  if (issue.message.includes('URL')) return 'url';
  if (issue.message.includes('contaminated') && first === 'split') return 'contaminated_in_test';
  if (issue.message.includes('synthetic ref')) return 'synthetic_in_test';
  if (issue.message.includes('held-out')) return 'test_not_fresh';
  if (issue.message.includes('serialised')) return 'too_large';
  if (first === 'notes') return 'notes_too_long';
  if (first === 'label' && issue.path[1] === 'role') return 'unknown_role';
  if (first === 'id') return 'bad_id';
  return 'schema';
}

const pathText = (path: readonly PropertyKey[]): string => (path.length === 0 ? 'record' : path.map(String).join('.'));

/** Parses a `.jsonl` text with one schema. A blank line inside the file, invalid JSON or a schema failure is a problem (the message names the path, never the value). */
export function parseJsonl<T>(source: string, file: string, schema: z.ZodType<T>): { items: ParsedLine<T>[]; problems: Problem[] } {
  const items: ParsedLine<T>[] = [];
  const problems: Problem[] = [];
  if (source === '') return { items, problems };
  const lines = source.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  lines.forEach((text, index) => {
    const line = index + 1;
    if (text.trim() === '') {
      problems.push({ file, line, code: 'blank_line', message: 'a blank line' });
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      problems.push({ file, line, code: 'parse', message: 'not valid JSON' });
      return;
    }
    const result = schema.safeParse(json);
    if (result.success) {
      items.push({ line, value: result.data });
      return;
    }
    const id = typeof (json as { id?: unknown })?.id === 'string' ? (json as { id: string }).id : undefined;
    for (const issue of result.error.issues) {
      problems.push({ file, line, ...(id === undefined ? {} : { id }), code: issueCode(issue), message: `${pathText(issue.path)}: ${issue.message}` });
    }
  });
  return { items, problems };
}

export const parseRecords = (source: string, file: string) => parseJsonl<GoldRecord>(source, file, recordSchema);

/** Records as the text of a `.jsonl` file: one line each, a final line feed, an empty text for no record. */
export function serializeRecords(records: readonly GoldRecord[]): string {
  return records.length === 0 ? '' : `${records.map((record) => JSON.stringify(recordSchema.parse(record))).join('\n')}\n`;
}
