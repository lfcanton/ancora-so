/**
 * Employment type (row D10b): `full_time`, `part_time`, `contract` or `internship`, or nothing. Pure and total. Tables: `employmentData.ts` (policy in its header).
 *
 * The structured `employmentTypeRaw` (confidence 0.95) is read word by word through the closed table; a title form of the shared internship table (`internshipData.ts`) gives `internship` at 0.9, but only
 * when the structured field is null or says nothing: a structured value always wins and a title that disagrees is recorded as `conflict.employment.title`. Unknown strings are no signal.
 */
import { CONFIDENCE_STRUCTURED, CONFIDENCE_TITLE } from './confidence.ts';
import { EMPLOYMENT_ROWS } from './employmentData.ts';
import { internshipIn } from './internship.ts';
import { foldText, readable, splitSegments, stripGenderMarkers } from './normalise.ts';
import type { EmploymentType, Fact } from './types.ts';

const TABLE = new Map<string, EmploymentType | 'none'>(EMPLOYMENT_ROWS);

/** Lower case, diacritics folded, letters only. */
function squash(text: string): string {
  return foldText(text).replace(/[^a-z]+/gu, '');
}

/** The values the pieces of one structured string name, and whether any piece was unknown. */
function readStructured(text: string): { values: EmploymentType[]; none: boolean; unknown: boolean } {
  const values: EmploymentType[] = [];
  let none = false;
  let unknown = false;
  for (const piece of text.split(/[|,;/]/u)) {
    const key = squash(piece);
    if (key === '') continue;
    const value = TABLE.get(key);
    if (value === undefined) unknown = true;
    else if (value === 'none') none = true;
    else if (!values.includes(value)) values.push(value);
  }
  return { values, none, unknown };
}

/** The title says internship by the shared table (`internshipData.ts`): a word of the posting's nature, never a word inside a name. */
export function titleSaysInternship(titleRaw: unknown): boolean {
  if (!readable(titleRaw)) return false;
  return internshipIn(splitSegments(stripGenderMarkers(titleRaw)).map((segment) => segment.text)) !== null;
}

export interface EmploymentResult {
  readonly fact: Fact<EmploymentType> | null;
  readonly rules: readonly string[];
}

/** The employment type of a posting: the structured value first, then the title word. */
export function classifyEmployment(employmentTypeRaw: unknown, titleRaw: unknown): EmploymentResult {
  const rules: string[] = [];
  let structured: EmploymentType | null = null;
  let said = false;
  if (readable(employmentTypeRaw)) {
    const read = readStructured(employmentTypeRaw);
    if (read.values.length === 1) {
      structured = read.values[0];
      said = true;
      rules.push('employment.structured');
    } else if (read.values.length > 1) {
      said = true;
      if (read.values.includes('internship')) structured = 'internship';
      else if (read.values.includes('contract')) structured = 'contract';
      if (structured !== null) rules.push('employment.structured');
      else rules.push('employment.structured.conflict');
    } else rules.push(read.unknown ? 'employment.structured.unknown' : 'employment.structured.none');
  }
  const title = titleSaysInternship(titleRaw);
  if (structured !== null) {
    if (title && structured !== 'internship') rules.push('conflict.employment.title');
    return { fact: { value: structured, confidence: CONFIDENCE_STRUCTURED, source: 'structured' }, rules };
  }
  if (said) return { fact: null, rules };
  if (title) {
    rules.push('employment.title.internship');
    return { fact: { value: 'internship', confidence: CONFIDENCE_TITLE, source: 'title' }, rules };
  }
  return { fact: null, rules };
}
