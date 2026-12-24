/** Test support for the gold set (row D11a): a tiny hand-made fixture set, never the real `eval/gold` files. */
import { contaminatedText } from '../contaminated.ts';
import { emptyLabel, type GoldRecord, type GoldRef, type Split } from '../schema.ts';
import { assignSplit } from '../split.ts';
import type { CandidateRow } from '../sample.ts';

/** The `n`-th ref (n = 1, 2, ...) of a board whose pinned split is `split`, found by walking external ids. Deterministic. */
export function refWithSplit(split: Split, n: number, board = 'acme'): GoldRef {
  let found = 0;
  for (let id = 1; id < 100_000; id += 1) {
    const ref = { ats: 'greenhouse', board, externalId: String(1_000_000 + id) };
    if (assignSplit(ref) === split) {
      found += 1;
      if (found === n) return ref;
    }
  }
  throw new Error('no ref found');
}

const idOf = (number: number): string => `g${String(number).padStart(4, '0')}`;

/** A valid record number `number` in `split` (`recorded-corpus` and contaminated for dev unless overridden). */
export function makeRecord(number: number, split: Split = 'dev', overrides: Partial<GoldRecord> = {}): GoldRecord {
  const record: GoldRecord = {
    id: idOf(number),
    ref: refWithSplit(split, number),
    refKind: 'real',
    title: `Senior Product Designer ${number} (m/f/d)`,
    department: 'Design',
    team: null,
    location: 'Berlin, Germany',
    workplace: null,
    languageHint: 'en',
    source: split === 'dev' ? 'recorded-corpus' : 'fresh',
    contaminated: split === 'dev',
    split,
    label: emptyLabel(),
    prelabels: [],
    reviewed: false,
    notes: '',
    ...overrides,
  };
  return record;
}

/** The record as a line of a `.jsonl` file. */
/** No validation here on purpose: the tests write invalid records to see the check refuse them. */
export const lineOf = (record: GoldRecord): string => JSON.stringify(record);
export const textOf = (records: readonly GoldRecord[]): string => (records.length === 0 ? '' : `${records.map(lineOf).join('\n')}\n`);

export const EMPTY_LOCK = `${JSON.stringify(
  {
    constant: '1da03f8409c5c39dcca634769304aaca6d2c675b3559def98254420e7bcc6063',
    devBelow: 171,
    rule: 'sha256(bytes(constant) || utf8(refKey))[0] < 171 ? dev : test; refKey = JSON.stringify([ats, board, externalId])',
    testDigest: null,
    testCount: null,
  },
  null,
  2,
)}\n`;

/** An empty contamination list, as the file would read. */
export const EMPTY_CONTAMINATED = contaminatedText([]);

/** A synthetic candidate row. */
export function row(n: number, titleRaw: string, overrides: Partial<CandidateRow> = {}): CandidateRow {
  return {
    ats: 'greenhouse',
    board: 'acme',
    externalId: `row-${n}`,
    titleRaw,
    departmentRaw: null,
    teamRaw: null,
    locationRaw: null,
    locationsRaw: [],
    workplaceRaw: null,
    source: 'fresh',
    contaminated: false,
    ...overrides,
  };
}
