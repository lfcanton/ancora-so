/**
 * The ONE reader of the internship table (`internshipData.ts`), used by `employment.ts` and `seniority.ts` (row D10b, fix round D10b-7 and D10b-8). Pure and total.
 * It takes the SEGMENTS of a title (`splitSegments`, gender markers already removed) and says whether any of them is an internship by its kind: a `word` form anywhere in a segment,
 * a `start` form only at the start of one, a `segment` form only as a whole one. The inert phrases are consumed first.
 */
import { wordsOf } from './normalise.ts';
import { INTERNSHIP_INERT, INTERNSHIP_ROWS } from './internshipData.ts';

interface Form {
  readonly tokens: readonly string[];
  readonly id: string;
}

const WORD = new Map<string, Form[]>();
const START: Form[] = [];
const SEGMENT: Form[] = [];
for (const row of INTERNSHIP_ROWS) {
  for (const phrase of row.phrases) {
    const tokens = wordsOf(phrase);
    if (tokens.length === 0) continue;
    const form = { tokens, id: row.id };
    if (row.kind === 'word') WORD.set(tokens[0], [...(WORD.get(tokens[0]) ?? []), form]);
    else if (row.kind === 'start') START.push(form);
    else SEGMENT.push(form);
  }
}
const INERT = INTERNSHIP_INERT.map((phrase) => wordsOf(phrase));

const at = (tokens: readonly string[], index: number, form: readonly string[]): boolean => form.every((token, offset) => tokens[index + offset] === token);

/** The id of the first internship form a segment holds, or null. */
export function internshipFormOf(segment: string): string | null {
  const tokens = wordsOf(segment);
  if (tokens.length === 0) return null;
  for (const form of SEGMENT) if (tokens.length === form.tokens.length && at(tokens, 0, form.tokens)) return form.id;
  for (const form of START) if (at(tokens, 0, form.tokens)) return form.id;
  let index = 0;
  while (index < tokens.length) {
    const inert = INERT.find((phrase) => at(tokens, index, phrase));
    if (inert !== undefined) {
      index += inert.length;
      continue;
    }
    const forms = WORD.get(tokens[index]);
    const found = forms?.find((form) => at(tokens, index, form.tokens));
    if (found !== undefined) return found.id;
    index += 1;
  }
  return null;
}

/** The id of the first internship form any of the segments holds, or null. */
export function internshipIn(segments: readonly string[]): string | null {
  for (const segment of segments) {
    const found = internshipFormOf(segment);
    if (found !== null) return found;
  }
  return null;
}
