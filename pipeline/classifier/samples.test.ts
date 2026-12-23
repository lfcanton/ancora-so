/** The real sample titles (row D10a): every case marked `real` is in a sample, and every sample title satisfies the invariants. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import { invariantProblems } from './testing/invariants.ts';
import { LANGUAGE_CASES, REAL_IN_SCOPE_CASES, TRAP_CASES } from './testing/cases.ts';

/**
 * The recorded title samples of rows D7 to D8d (`docs/briefs/row-d*-samples/`): about 950 real titles of every kind of job,
 * mostly NOT design. Only the Personio sample carries a department in these files; the others carry the title only.
 */
interface SampleTitle {
  readonly ats: 'greenhouse' | 'lever' | 'ashby' | 'recruitee' | 'personio';
  readonly title: string;
  readonly department: string | null;
}

const BRIEFS = fileURLToPath(new URL('../../docs/briefs/', import.meta.url));
const read = (path: string): string => readFileSync(`${BRIEFS}${path}`, 'utf8');

function loadSampleTitles(): SampleTitle[] {
  const json = <T>(path: string): T[] => JSON.parse(read(path)) as T[];
  const out: SampleTitle[] = [];
  for (const row of json<{ title: string }>('row-d7-samples/titles.sample.json')) out.push({ ats: 'greenhouse', title: row.title, department: null });
  for (const row of json<{ text: string }>('row-d8a-samples/titles.sample.json')) out.push({ ats: 'lever', title: row.text, department: null });
  for (const row of json<{ title: string }>('row-d8b-samples/titles.sample.json')) out.push({ ats: 'ashby', title: row.title, department: null });
  for (const row of json<{ title: string }>('row-d8c-samples/titles.sample.json')) out.push({ ats: 'recruitee', title: row.title, department: null });
  const xml = read('row-d8d-samples/list.sample.xml');
  for (const match of xml.matchAll(/<position>[\s\S]*?<department>(.*?)<\/department>[\s\S]*?<name>(.*?)<\/name>/g)) {
    out.push({ ats: 'personio', title: match[2].replace(/&amp;/g, '&'), department: match[1] });
  }
  return out;
}

const samples = loadSampleTitles();

describe('recorded samples', () => {
  test('there are about 950 of them, in five ATS', () => {
    expect(samples.length).toBeGreaterThan(900);
    expect(new Set(samples.map((sample) => sample.ats))).toEqual(new Set(['greenhouse', 'lever', 'ashby', 'recruitee', 'personio']));
  });

  test('every case marked real is a title of a sample (trimmed, as the adapters store it)', () => {
    const titles = new Set(samples.map((sample) => sample.title.trim()));
    const real = [...LANGUAGE_CASES.flatMap((item) => [...item.in, ...item.out, ...item.uncertain]).filter((item) => item.real).map((item) => item.title), ...TRAP_CASES.filter((item) => item.why.includes('real title')).map((item) => item.title)];
    expect(real.length).toBeGreaterThan(10);
    for (const title of real) expect(titles.has(title.trim()), `"${title}" is not in the samples`).toBe(true);
  });

  test('every sample title satisfies the invariants, and the result does not depend on a call being repeated', () => {
    for (const sample of samples) {
      const input = { titleRaw: sample.title, departmentRaw: sample.department, teamRaw: null };
      const result = classifyRole(input);
      expect(invariantProblems(result), sample.title).toEqual([]);
      expect(classifyRole(input)).toEqual(result);
    }
  });

  test('most sample titles are not design roles (the corpus is a realistic negative set)', () => {
    const counts = { in_scope: 0, out_of_scope: 0, uncertain: 0 };
    for (const sample of samples) counts[classifyRole({ titleRaw: sample.title, departmentRaw: sample.department, teamRaw: null }).decision] += 1;
    expect(counts.out_of_scope).toBeGreaterThan(samples.length * 0.9);
  });

  test('the 25 real in-scope records stay in scope with the same role, and no other record becomes in scope (D10a fix round)', () => {
    const expected = new Map(REAL_IN_SCOPE_CASES.map((item) => [item.title, item]));
    expect(REAL_IN_SCOPE_CASES.reduce((sum, item) => sum + item.records, 0)).toBe(25);
    let inScope = 0;
    for (const sample of samples) {
      const result = classifyRole({ titleRaw: sample.title, departmentRaw: sample.department, teamRaw: null });
      const known = expected.get(sample.title.trim());
      if (known) expect(result, sample.title).toMatchObject({ decision: 'in_scope', role: known.role });
      if (result.decision === 'in_scope') {
        inScope += 1;
        expect(known, `"${sample.title}" is in scope but not in the pinned list`).toBeDefined();
      }
    }
    expect(inScope).toBe(25);
  });
});
