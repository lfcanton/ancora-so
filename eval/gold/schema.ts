/**
 * The public data model of the gold set (row D11a, AC-Q3 / AC-Q3b, contracts C6 "Gold set (GB-24)"). PURE: zod and the closed value lists of the
 * classifier and fields packages, nothing else (no I/O, no clock, no environment, no randomness).
 *
 * One JSON object per line in `eval/gold/dev.jsonl` and `eval/gold/test.jsonl`. A record is PUBLIC: a pointer to the posting (`ref`, never a URL), the raw
 * strings the rules read, and the labels. The description excerpt of a posting never appears here: it lives in the private `gold_excerpts` table (J3).
 *
 * Every label is nullable: `null` means "not labelled yet". Where a posting really states nothing, the label is the explicit sentinel `not_stated` (seniority, work mode,
 * remote region) or `none` (role: not a role of the taxonomy), so that "the rules said nothing and nothing was there" can be measured (principle 1).
 */
import { z } from 'zod';
import { ROLES } from '../../lib/taxonomy.ts';
import { LANGUAGES } from '../../pipeline/classifier/types.ts';
import { REMOTE_REGIONS, SENIORITIES, TRACKS, WORK_MODES } from '../../pipeline/fields/types.ts';

/** The held-out test split is exactly 100 and the dev split 200 (AC-Q3, J7): these are ceilings, a smaller set is a set still being built. */
export const MAX_DEV = 200;
export const MAX_TEST = 100;
/** The longest `notes` text: a label remark, never a copy of a posting. */
export const MAX_NOTES_CHARS = 200;
/** D11a-2: no description text in a public file. Every free label string is at most 80 characters, an array holds at most 12 items, the whole serialised `label` (and each pre-label) at most 600 characters, and a whole record line at most 4,000. */
export const MAX_LABEL_STRING_CHARS = 80;
export const MAX_LABEL_ITEMS = 12;
export const MAX_LABEL_CHARS = 600;
export const MAX_LINE_CHARS = 4000;

export const SPLITS = ['dev', 'test'] as const;
export const SOURCES = ['recorded-corpus', 'fresh'] as const;
export type Split = (typeof SPLITS)[number];
export type Source = (typeof SOURCES)[number];

/** `none`: a posting that is no role of the taxonomy. `not_stated`: the posting says nothing for this field. Neither is "not labelled yet" (that is `null`). */
export const NONE_ROLE = 'none';
export const NOT_STATED = 'not_stated';
export const ROLE_KEYS: readonly string[] = ROLES.map((role) => role.key);

/** The label fields in a fixed order (the order merge, check and the files use). The first four are AC-Q3; the rest are the optional AC-Q3b fields. */
export const CORE_LABEL_KEYS = ['role', 'seniority', 'workMode', 'remoteRegion'] as const;
export const EXTRA_LABEL_KEYS = ['track', 'industry', 'facts', 'tags', 'remoteCountries'] as const;
export const LABEL_KEYS = [...CORE_LABEL_KEYS, ...EXTRA_LABEL_KEYS] as const;
export type LabelKey = (typeof LABEL_KEYS)[number];

/** A URL or a link in disguise: a scheme with `//`, `www.`, `mailto:`, or a bare domain followed by a path. Public records hold none (principle 2, J3). */
const URL_PATTERN = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\bmailto:|\b[a-z0-9-]+\.(?:com|io|net|org|co|eu|de|fr|es|it|nl|pl|se|so|ai|dev|app)\/\S)/i;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** True when `text` holds something that looks like a URL. */
export const looksLikeUrl = (text: string): boolean => URL_PATTERN.test(text);

const text = (max: number) => z.string().max(max).refine((value) => !CONTROL_CHARACTERS.test(value), 'control characters are not allowed');
const rawText = (max: number) => text(max);

const roleLabel = z.string().refine((value) => value === NONE_ROLE || ROLE_KEYS.includes(value), 'not a role key of lib/taxonomy.ts and not "none"');
const seniorityLabel = z.enum([...SENIORITIES, NOT_STATED]);
const workModeLabel = z.enum([...WORK_MODES, NOT_STATED]);
const remoteRegionLabel = z.enum([...REMOTE_REGIONS, NOT_STATED]);
const trackLabel = z.enum(TRACKS);
const countryCode = z.string().regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2, upper case');
const factValue = z.union([text(MAX_LABEL_STRING_CHARS), z.number().finite(), z.boolean(), z.array(text(MAX_LABEL_STRING_CHARS)).max(MAX_LABEL_ITEMS)]);

const labelShape = {
  role: roleLabel.nullable(),
  seniority: seniorityLabel.nullable(),
  workMode: workModeLabel.nullable(),
  remoteRegion: remoteRegionLabel.nullable(),
  track: trackLabel.nullable().optional(),
  industry: text(MAX_LABEL_STRING_CHARS).min(1).nullable().optional(),
  facts: z
    .record(z.string().min(1).max(40), factValue)
    .refine((facts) => Object.keys(facts).length <= MAX_LABEL_ITEMS, `at most ${MAX_LABEL_ITEMS} facts`)
    .nullable()
    .optional(),
  tags: z.array(text(MAX_LABEL_STRING_CHARS).min(1)).max(MAX_LABEL_ITEMS).nullable().optional(),
  remoteCountries: z.array(countryCode).max(MAX_LABEL_ITEMS).nullable().optional(),
};

/** What a whole label (a record's, or one pre-label's) may not be: a URL anywhere in it, or larger than 600 serialised characters. The same function bounds both, so a pre-label cannot carry what a label may not. */
function labelBounds(label: unknown, context: z.RefinementCtx): void {
  for (const value of stringsOf(label)) {
    if (looksLikeUrl(value)) {
      context.addIssue({ code: 'custom', path: [], message: 'a field holds a URL (a record points to a posting, it never links to it)' });
      break;
    }
  }
  if (canonicalJson(label).length > MAX_LABEL_CHARS) context.addIssue({ code: 'custom', path: [], message: `the serialised label is longer than ${MAX_LABEL_CHARS} characters` });
}

/** The labels of one record: the four of AC-Q3 must be present (null = not labelled yet); the AC-Q3b ones may stay absent. */
export const labelSchema = z.strictObject(labelShape).superRefine(labelBounds);
/** What a pre-labeller may send: any subset of the label fields, under the SAME bounds. An absent field is `null`. */
export const partialLabelSchema = z.strictObject(labelShape).partial().superRefine(labelBounds);
export type GoldLabel = z.infer<typeof labelSchema>;
export type PartialLabel = z.infer<typeof partialLabelSchema>;

const by = text(60).refine((value) => value.trim() !== '', 'a labeller name is not blank');
export const prelabelSchema = z.strictObject({ by, label: partialLabelSchema });
export type Prelabel = z.infer<typeof prelabelSchema>;

/** A line of a pre-label file (what a labelling agent writes): the id of the record it labels, who it is, and its label. */
export const prelabelLineSchema = z.strictObject({ id: z.string().regex(/^g\d{4}$/), by, label: partialLabelSchema });
export type PrelabelLine = z.infer<typeof prelabelLineSchema>;

/** A pointer to a posting: the ATS, the board slug and the posting's id in that ATS. Never a URL. */
export const refSchema = z.strictObject({
  ats: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  board: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/),
  externalId: z.string().min(1).max(200).regex(/^\S+$/, 'no whitespace'),
});
export type GoldRef = z.infer<typeof refSchema>;

export const REF_KINDS = ['real', 'synthetic'] as const;
export type RefKind = (typeof REF_KINDS)[number];

/**
 * D11a-4: a ref made by a test fixture points to no posting: an external id of the form `title-N` (the recorded title-only samples) or the fixture's board slug `<ats>-board`. Such a ref is
 * `synthetic`; it can be dev, never test, and a fresh candidate never carries one.
 */
export const isSyntheticRef = (ref: GoldRef): boolean => /^title-\d+$/.test(ref.externalId) || ref.board === `${ref.ats}-board`;
export const refKindOf = (ref: GoldRef): RefKind => (isSyntheticRef(ref) ? 'synthetic' : 'real');

/** The one canonical string of a ref: the input of the split hash and of the test digest. Unambiguous (a JSON array), identical everywhere. */
export const refKey = (ref: GoldRef): string => JSON.stringify([ref.ats, ref.board, ref.externalId]);

/** Every string value of a JSON-like value, depth first. */
function* stringsOf(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const item of value) yield* stringsOf(item);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) yield* stringsOf(item);
}

export const recordSchema = z
  .strictObject({
    /** `g` and four digits, assigned once and never reused. */
    id: z.string().regex(/^g\d{4}$/, '"g" and four digits'),
    ref: refSchema,
    /** `synthetic` when the ref points to no posting (a fixture-made id or board slug); always the value `refKindOf(ref)` gives. */
    refKind: z.enum(REF_KINDS),
    // The raw strings the rules read (`RoleInput`, `FieldInput`): the posting's own text, kept verbatim.
    title: rawText(300).min(1),
    department: rawText(300).nullable(),
    team: rawText(300).nullable(),
    location: rawText(500).nullable(),
    /** Every listed location in feed order, when the posting has more than one (the field rules read the list as well as `location`). */
    locations: z.array(rawText(500)).max(50).optional(),
    workplace: rawText(100).nullable(),
    /**
     * A WEAK HINT of the title's language (D11a-5): a script and function-word heuristic that defaults to `en` and misses most Dutch, Portuguese and German titles. It is a stratum key for the sampler,
     * never a label and never a fact: D11b replaces it (a detector, or the language of the posting page) before it reports any per-language number.
     */
    languageHint: z.enum(LANGUAGES),
    source: z.enum(SOURCES),
    /** True for every record of the recorded corpus: the rules were written while looking at it, so it can never be held out. */
    contaminated: z.boolean(),
    split: z.enum(SPLITS),
    label: labelSchema,
    prelabels: z.array(prelabelSchema).max(10),
    /** A human confirmed the final label. Only a human sets this (merge never does). */
    reviewed: z.boolean(),
    /** A short remark on the label. Never a copy of the posting (at most 200 characters). */
    notes: text(MAX_NOTES_CHARS),
  })
  .superRefine((record, context) => {
    if (record.source === 'recorded-corpus' && !record.contaminated) context.addIssue({ code: 'custom', path: ['contaminated'], message: 'every record of the recorded corpus is contaminated' });
    if (record.split === 'test' && record.contaminated) context.addIssue({ code: 'custom', path: ['split'], message: 'a contaminated record may only be in dev, never in test' });
    if (record.split === 'test' && record.source !== 'fresh') context.addIssue({ code: 'custom', path: ['split'], message: 'the held-out test split may only hold fresh postings' });
    if (record.refKind !== refKindOf(record.ref)) context.addIssue({ code: 'custom', path: ['refKind'], message: 'refKind does not match the ref' });
    if (record.refKind === 'synthetic' && record.split === 'test') context.addIssue({ code: 'custom', path: ['split'], message: 'a synthetic ref points to no posting and cannot be in the held-out test split' });
    for (const value of stringsOf(record)) {
      if (looksLikeUrl(value)) {
        context.addIssue({ code: 'custom', path: [], message: 'a field holds a URL (a record points to a posting, it never links to it)' });
        break;
      }
    }
    if (JSON.stringify(record).length > MAX_LINE_CHARS) context.addIssue({ code: 'custom', path: [], message: `the serialised record is longer than ${MAX_LINE_CHARS} characters` });
  });
export type GoldRecord = z.infer<typeof recordSchema>;

/** The label with every field `null`: what a candidate starts with. */
export const emptyLabel = (): GoldLabel => ({ role: null, seniority: null, workMode: null, remoteRegion: null });

/** A value as canonical JSON: object keys sorted, arrays in order, no whitespace. Byte-identical for equal values on every machine. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

/** One record as one line of a `.jsonl` file (keys in schema order, so a diff reads naturally; no trailing newline). */
export function recordLine(record: GoldRecord): string {
  const parsed = recordSchema.parse(record);
  return JSON.stringify(parsed);
}
