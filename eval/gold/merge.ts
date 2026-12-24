/**
 * Merge of pre-labels into the candidate records (row D11a). PURE. Several labelling agents (distinct `by`) each label the candidates; a label field of a record is set ONLY where at least two
 * distinct labellers agree on it AND the field is still `null`. A field with no agreement stays `null`. `reviewed` is never set here (only a human confirms a label).
 *
 * Rules, all deterministic and idempotent:
 * - A pre-label line is `{ id, by, label }`. `by` is trimmed and lower-cased before anything is counted (`Agent` and `agent ` are one labeller). A labeller has ONE pre-label per record: a later
 *   line of the same `by` replaces its earlier one (so it can correct itself). The `prelabels` of a record are kept sorted by `by`, so the order of the input files changes nothing for a labeller
 *   that is in one file. Merging the same input twice changes nothing; a labeller added later re-evaluates every field.
 * - A field agrees when exactly one value has at least two distinct labellers behind it. A field where two or more labellers gave values and no value has two (all differ), or two values tie at two
 *   each, has NO agreement: it stays `null` and is listed in `needsHuman` (a field only one labeller filled is waiting for a second one and is not listed). A 2-1 split resolves to the pair;
 *   a 3-2 split among five labellers is a disagreement (conservative on purpose).
 * - The merge NEVER overwrites or clears a non-null label field (D11a-7: a human may have set it): when the agreement differs from the existing value the field goes to `needsHuman` and the label
 *   stays as it is. A `reviewed` record keeps its whole label and is never listed; its `prelabels` still take the new lines.
 * - A line for an unknown id and a line that is not a valid pre-label are reported in `rejected` and change nothing. A pre-label is held to the SAME bounds as a label (strings of at most 80
 *   characters, at most 12 items, 600 serialised characters, no URL): a labeller cannot carry description text into a public file. A rejected line names the line, the id and the FIELDS that broke
 *   a bound, never a value.
 * `needsHuman` lists the id and the disagreeing field names only: no title, no text.
 */
import { canonicalJson, labelSchema, LABEL_KEYS, partialLabelSchema, prelabelLineSchema, type GoldRecord, type LabelKey, type Prelabel } from './schema.ts';

export interface NeedsHuman {
  readonly id: string;
  readonly fields: LabelKey[];
}

export interface Rejected {
  /** 1-based index of the line in the order the lines were given. */
  readonly line: number;
  readonly reason: 'invalid_line' | 'unknown_id';
  /** Only an id of the shape `g` and four digits is ever echoed. */
  readonly id?: string;
  /** For an invalid line: the fields that broke a rule (`facts`, `label`, `by`, ...), never their values. */
  readonly fields?: string[];
}

export interface MergeResult {
  readonly records: GoldRecord[];
  readonly needsHuman: NeedsHuman[];
  readonly rejected: Rejected[];
  /** Records that changed, for the report. */
  readonly changedRecords: number;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The agreed value of one field among the labellers' values, or `none` when no value has two distinct labellers. `tie` when two values both have two or more. */
function agreement(values: readonly { by: string; value: unknown }[]): { kind: 'agreed'; value: unknown } | { kind: 'waiting' } | { kind: 'disagree' } {
  const present = values.filter((entry) => entry.value !== null && entry.value !== undefined);
  if (present.length < 2) return { kind: 'waiting' };
  const groups = new Map<string, { value: unknown; by: Set<string> }>();
  for (const entry of present) {
    const key = canonicalJson(entry.value);
    const group = groups.get(key) ?? { value: entry.value, by: new Set<string>() };
    group.by.add(entry.by);
    groups.set(key, group);
  }
  const agreeing = [...groups.values()].filter((group) => group.by.size >= 2);
  if (agreeing.length === 1) return { kind: 'agreed', value: (agreeing[0] as { value: unknown }).value };
  return { kind: 'disagree' };
}

/** The labeller name every count uses: trimmed and lower-cased. */
export const labellerName = (by: string): string => by.trim().toLowerCase();

const isSet = (value: unknown): boolean => value !== null && value !== undefined;

/** Fields (never values) a failed pre-label line broke. */
function brokenFields(issues: readonly { path: readonly PropertyKey[] }[]): string[] {
  const fields = new Set<string>();
  for (const issue of issues) {
    const [first, second] = issue.path;
    fields.add(first === 'label' ? (second === undefined ? 'label' : String(second)) : first === undefined ? 'line' : String(first));
  }
  return [...fields].sort(compare);
}

export function mergePrelabels(records: readonly GoldRecord[], lines: readonly unknown[]): MergeResult {
  const rejected: Rejected[] = [];
  const known = new Set(records.map((record) => record.id));
  const incoming = new Map<string, Map<string, Prelabel>>();
  lines.forEach((raw, index) => {
    const parsed = prelabelLineSchema.safeParse(raw);
    if (!parsed.success) {
      const rawId = (raw as { id?: unknown } | null)?.id;
      rejected.push({ line: index + 1, reason: 'invalid_line', ...(typeof rawId === 'string' && /^g\d{4}$/.test(rawId) ? { id: rawId } : {}), fields: brokenFields(parsed.error.issues) });
      return;
    }
    const { id, label } = parsed.data;
    if (!known.has(id)) {
      rejected.push({ line: index + 1, reason: 'unknown_id', id });
      return;
    }
    const by = labellerName(parsed.data.by);
    const perRecord = incoming.get(id) ?? new Map<string, Prelabel>();
    perRecord.set(by, { by, label: partialLabelSchema.parse(label) });
    incoming.set(id, perRecord);
  });

  const needsHuman: NeedsHuman[] = [];
  let changedRecords = 0;
  const out = records.map((record) => {
    const added = incoming.get(record.id);
    const byLabeller = new Map<string, Prelabel>(record.prelabels.map((prelabel) => [labellerName(prelabel.by), { ...prelabel, by: labellerName(prelabel.by) }]));
    for (const [by, prelabel] of added ?? []) byLabeller.set(by, prelabel);
    const prelabels = [...byLabeller.values()].sort((a, b) => compare(a.by, b.by));
    if (record.reviewed) {
      const next: GoldRecord = { ...record, prelabels };
      if (canonicalJson(next) !== canonicalJson(record)) changedRecords += 1;
      return next;
    }
    // A field is set only when it is null and two distinct labellers agree; a non-null field is never touched, and an agreement that differs from it is a human's question.
    const label: Record<string, unknown> = { ...record.label };
    const flagged: LabelKey[] = [];
    for (const key of LABEL_KEYS) {
      const result = agreement(prelabels.map((prelabel) => ({ by: prelabel.by, value: (prelabel.label as Record<string, unknown>)[key] })));
      const existing = (record.label as Record<string, unknown>)[key];
      if (isSet(existing)) {
        if (result.kind === 'agreed' && canonicalJson(result.value) !== canonicalJson(existing)) flagged.push(key);
      } else if (result.kind === 'agreed') label[key] = result.value;
      else if (result.kind === 'disagree') flagged.push(key);
    }
    const next: GoldRecord = { ...record, prelabels, label: labelSchema.parse(label) };
    if (flagged.length > 0) needsHuman.push({ id: record.id, fields: flagged });
    if (canonicalJson(next) !== canonicalJson(record)) changedRecords += 1;
    return next;
  });
  return { records: out, needsHuman, rejected, changedRecords };
}
