/**
 * The candidate sampler of the gold set (row D11a). PURE and deterministic: the same rows, the same options and the same seed give byte-identical output (a seeded PRNG implemented below,
 * never `Math.random`; the rows are sorted by their canonical ref before anything is drawn, so the order of the input does not matter either). It writes NO label: every candidate has all labels
 * `null`, `prelabels: []` and `reviewed: false`. The role rules are read only to STRATIFY (`classifyRole`, imported read-only): the labellers never see their output (docs LABELING).
 *
 * Draw: every row the rules read as `in_scope` or `uncertain` (the positives; if they exceed `size`, a seeded draw of `size` of them and a count), then `out_of_scope` rows (the negatives) to
 * fill `size`, in rounds of one per language so that every language with rows reaches `minPerLanguage` (counting the positives it already has) before the rest is filled at random.
 * Never drawn: a ref already in `existingRefs`; a repeat of a ref in the rows; a second row for the SAME POSTING (the same `id:` key or `title:` key, see `contaminated.ts`, whatever board slug it
 * carries) as an existing record or an earlier row; a `fresh` row with a synthetic ref (a fixture id or slug points to no posting); a `contaminated` row whose pinned split is `test` (skipped and
 * counted, never re-assigned: the held-out set may only hold fresh postings); a row whose candidate is not a valid record (for example a field that holds a URL); a row that would put its split
 * over `capacity`. Contamination is a property of the posting (D11a-1): a row whose key is in `contaminatedKeys` is marked contaminated whatever the row says, and the sampler counts how many
 * rows it flagged that the row had not.
 */
import { classifyRole } from '../../pipeline/classifier/index.ts';
import { LANGUAGES, type Language, type RoleDecision } from '../../pipeline/classifier/types.ts';
import { postingKeys } from './contaminated.ts';
import { languageHint } from './language.ts';
import { canonicalJson, emptyLabel, isSyntheticRef, MAX_DEV, MAX_TEST, recordSchema, refKey, refKindOf, type GoldRecord, type GoldRef, type Source, type Split } from './schema.ts';
import { assignSplit } from './split.ts';

/** One posting as the sampler reads it: the columns of `postings` the rules read, the board's ATS and slug, and the posting's id in that ATS. */
export interface CandidateRow {
  readonly ats: string;
  readonly board: string;
  readonly externalId: string;
  readonly titleRaw: string;
  readonly departmentRaw: string | null;
  readonly teamRaw: string | null;
  readonly locationRaw: string | null;
  readonly locationsRaw: readonly string[];
  readonly workplaceRaw: string | null;
  /** Where the row comes from. `recorded-corpus` rows are contaminated by definition. */
  readonly source: Source;
  readonly contaminated: boolean;
}

export interface SampleOptions {
  /** An unsigned 32-bit integer. */
  readonly seed: number;
  /** How many candidates to draw in all (positives plus negatives). */
  readonly size: number;
  /** Refs already in the set (dev and test): never drawn again. */
  readonly existingRefs: readonly GoldRef[];
  /** The records already in the set, when the caller has them: their posting keys (id and title) are never drawn again under another slug. */
  readonly existingRecords?: readonly { readonly ref: GoldRef; readonly title: string }[];
  /** The keys of `eval/gold/contaminated.json`. */
  readonly contaminatedKeys: ReadonlySet<string>;
  /** The number of the first id to assign (`g0001` is 1). Default 1. Ids are never reused: the caller passes the highest id in the set plus one. */
  readonly firstId?: number;
  /** Every language with rows reaches at least this many candidates (positives included) when it has the rows. Default 5. */
  readonly minPerLanguage?: number;
  /** How many records each split may still take. Default: the whole of dev (200) and test (100). */
  readonly capacity?: { readonly dev: number; readonly test: number };
}

export interface Counts {
  readonly [key: string]: number;
}

export interface SampleStats {
  readonly seed: number;
  readonly size: number;
  readonly rowsSeen: number;
  /** The rows that could be drawn (not existing, not repeated, not skipped, valid). */
  readonly eligible: { readonly total: number; readonly byDecision: Counts; readonly byLanguageHint: Counts; readonly byAts: Counts };
  readonly selected: { readonly total: number; readonly byDecision: Counts; readonly byLanguageHint: Counts; readonly byAts: Counts; readonly bySplit: Counts; readonly byRefKind: Counts };
  readonly skipped: {
    readonly existingRef: number;
    readonly duplicateRef: number;
    /** A second row for a posting already in the set or already drawn (same id or title key). */
    readonly duplicatePosting: number;
    /** A `fresh` row whose ref is a fixture's. */
    readonly syntheticFresh: number;
    readonly contaminatedTestSplit: number;
    readonly invalid: number;
    /** Distinct candidates left out because their split had no room. */
    readonly overCapacity: number;
  };
  /** Rows the contamination list flagged that the row itself had not flagged (a `fresh` row that is a recorded posting). */
  readonly contaminatedByList: number;
  /** Positives that did not fit in `size` and were left out by the seeded draw. */
  readonly positivesLeftOut: number;
  /** `size` minus the candidates drawn (0 when the rows were enough). */
  readonly shortfall: number;
}

export interface SampleResult {
  readonly records: GoldRecord[];
  readonly stats: SampleStats;
}

/** mulberry32: a 32-bit seeded generator, returns numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A Fisher-Yates shuffle of a copy. */
function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [out[index], out[other]] = [out[other] as T, out[index] as T];
  }
  return out;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
interface Candidate {
  readonly key: string;
  readonly row: CandidateRow;
  readonly decision: RoleDecision;
  readonly languageHint: Language;
  readonly contaminated: boolean;
  readonly split: Split;
}

const count = <T,>(items: readonly T[], keyOf: (item: T) => string): Counts => {
  const out: Record<string, number> = {};
  for (const item of items) out[keyOf(item)] = (out[keyOf(item)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => compare(a, b)));
};

export function sampleCandidates(rows: readonly CandidateRow[], options: SampleOptions): SampleResult {
  const { seed, size } = options;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('seed must be an unsigned 32-bit integer');
  if (!Number.isInteger(size) || size < 0) throw new RangeError('size must be a non-negative integer');
  const firstId = options.firstId ?? 1;
  const minPerLanguage = options.minPerLanguage ?? 5;
  if (!Number.isInteger(firstId) || firstId < 1 || firstId + size > 10_000) throw new RangeError('ids run from g0001 to g9999');
  const remaining = { dev: options.capacity?.dev ?? MAX_DEV, test: options.capacity?.test ?? MAX_TEST };
  const random = seededRandom(seed);

  const existing = new Set([...options.existingRefs, ...(options.existingRecords ?? []).map((record) => record.ref)].map(refKey));
  const skipped = { existingRef: 0, duplicateRef: 0, duplicatePosting: 0, syntheticFresh: 0, contaminatedTestSplit: 0, invalid: 0, overCapacity: 0 };
  let contaminatedByList = 0;
  const seen = new Set<string>();
  // The posting keys of the set as it stands and of every row drawn so far: a posting is in the set once, whatever slug a loader gave it.
  const postings = new Set<string>();
  for (const record of options.existingRecords ?? []) for (const key of postingKeys(record.ref.ats, record.ref.externalId, record.title)) postings.add(key);
  for (const ref of options.existingRefs) postings.add(postingKeys(ref.ats, ref.externalId, '')[0]);
  const eligible: Candidate[] = [];
  const ordered = rows
    .map((row) => ({ row, key: refKey({ ats: row.ats, board: row.board, externalId: row.externalId }) }))
    .sort((a, b) => compare(a.key, b.key) || compare(a.row.titleRaw, b.row.titleRaw));
  for (const { row, key } of ordered) {
    if (existing.has(key)) {
      skipped.existingRef += 1;
      continue;
    }
    if (seen.has(key)) {
      skipped.duplicateRef += 1;
      continue;
    }
    seen.add(key);
    const ref = { ats: row.ats, board: row.board, externalId: row.externalId };
    if (row.source === 'fresh' && isSyntheticRef(ref)) {
      skipped.syntheticFresh += 1;
      continue;
    }
    const keys = postingKeys(row.ats, row.externalId, row.titleRaw);
    const listed = keys.some((posting) => options.contaminatedKeys.has(posting));
    if (listed && !row.contaminated) contaminatedByList += 1;
    const contaminated = row.contaminated || listed;
    const split = assignSplit(ref);
    if (contaminated && split === 'test') {
      skipped.contaminatedTestSplit += 1;
      continue;
    }
    const decision = classifyRole({ titleRaw: row.titleRaw, departmentRaw: row.departmentRaw, teamRaw: row.teamRaw }).decision;
    const candidate: Candidate = { key, row, decision, languageHint: languageHint(row.titleRaw), contaminated, split };
    if (!recordSchema.safeParse(toRecord(candidate, 1)).success) {
      skipped.invalid += 1;
      continue;
    }
    if (keys.some((posting) => postings.has(posting))) {
      skipped.duplicatePosting += 1;
      continue;
    }
    for (const posting of keys) postings.add(posting);
    eligible.push(candidate);
  }

  const selected: Candidate[] = [];
  const turnedAway = new Set<Candidate>();
  const take = (candidate: Candidate): boolean => {
    if (remaining[candidate.split] <= 0) {
      turnedAway.add(candidate);
      return false;
    }
    remaining[candidate.split] -= 1;
    selected.push(candidate);
    return true;
  };

  // Positives: every in_scope and uncertain row, up to `size`.
  const positives = shuffled(eligible.filter((candidate) => candidate.decision !== 'out_of_scope'), random);
  let positivesLeftOut = 0;
  for (const candidate of positives) {
    if (selected.length >= size) {
      positivesLeftOut += 1;
      continue;
    }
    take(candidate);
  }

  // Negatives: rounds of one per language until each reaches its minimum (positives counted), then the rest at random.
  const negatives = shuffled(eligible.filter((candidate) => candidate.decision === 'out_of_scope'), random);
  const pool = new Map<Language, Candidate[]>(LANGUAGES.map((language) => [language, negatives.filter((candidate) => candidate.languageHint === language)]));
  const have = (language: Language): number => selected.filter((candidate) => candidate.languageHint === language).length;
  const taken = new Set<Candidate>();
  let progressed = true;
  while (progressed && selected.length < size) {
    progressed = false;
    for (const language of LANGUAGES) {
      if (selected.length >= size) break;
      if (have(language) >= minPerLanguage) continue;
      const list = pool.get(language) as Candidate[];
      while (list.length > 0) {
        const next = list.shift() as Candidate;
        if (take(next)) {
          taken.add(next);
          progressed = true;
          break;
        }
      }
    }
  }
  for (const candidate of negatives) {
    if (selected.length >= size) break;
    if (taken.has(candidate) || selected.includes(candidate)) continue;
    take(candidate);
  }

  skipped.overCapacity = [...turnedAway].filter((candidate) => !selected.includes(candidate)).length;
  selected.sort((a, b) => compare(a.key, b.key));
  const records = selected.map((candidate, index) => toRecord(candidate, firstId + index));
  const stats: SampleStats = {
    seed,
    size,
    rowsSeen: rows.length,
    eligible: { total: eligible.length, byDecision: count(eligible, (c) => c.decision), byLanguageHint: count(eligible, (c) => c.languageHint), byAts: count(eligible, (c) => c.row.ats) },
    selected: { total: selected.length, byDecision: count(selected, (c) => c.decision), byLanguageHint: count(selected, (c) => c.languageHint), byAts: count(selected, (c) => c.row.ats), bySplit: count(selected, (c) => c.split), byRefKind: count(selected, (c) => refKindOf({ ats: c.row.ats, board: c.row.board, externalId: c.row.externalId })) },
    skipped,
    contaminatedByList,
    positivesLeftOut,
    shortfall: Math.max(0, size - selected.length),
  };
  return { records, stats };
}

function toRecord(candidate: Candidate, number: number): GoldRecord {
  const { row } = candidate;
  return {
    id: `g${String(number).padStart(4, '0')}`,
    ref: { ats: row.ats, board: row.board, externalId: row.externalId },
    refKind: refKindOf({ ats: row.ats, board: row.board, externalId: row.externalId }),
    title: row.titleRaw,
    department: row.departmentRaw,
    team: row.teamRaw,
    location: row.locationRaw,
    ...(row.locationsRaw.length > 0 ? { locations: [...row.locationsRaw] } : {}),
    workplace: row.workplaceRaw,
    languageHint: candidate.languageHint,
    source: row.source,
    contaminated: candidate.contaminated,
    split: candidate.split,
    label: emptyLabel(),
    prelabels: [],
    reviewed: false,
    notes: '',
  };
}

/** The candidates as the text of a `.jsonl` file (one record per line, a final line feed). */
export const candidatesText = (records: readonly GoldRecord[]): string => (records.length === 0 ? '' : `${records.map((record) => JSON.stringify(record)).join('\n')}\n`);

/** The stats as canonical JSON (what the CLI prints). */
export const statsText = (stats: SampleStats): string => canonicalJson(stats);
